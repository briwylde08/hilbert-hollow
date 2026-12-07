/**
 * Everything that touches the chain from the browser: the passkey wallet,
 * the town's stipend, and the Town Hall's `donate`. The game scenes never
 * build XDR; they call these.
 */
import { Buffer } from "buffer";
(globalThis as any).Buffer ??= Buffer;

import { SmartAccountKit, IndexedDBStorage } from "smart-account-kit";
import {
  Account,
  Address,
  Operation,
  TransactionBuilder,
  contract,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { KIT, NATIVE_SAC, NETWORK, STROOPS_PER_XLM, TOWN_HALL } from "./config";
import { encodeMuxedContract, muxedContractScAddress } from "./muxed";
import { shopNumber } from "../../shared/shop";

const server = new rpc.Server(NETWORK.rpcUrl);
const READ_ACCOUNT = new Account("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", "0");

export const kit = new SmartAccountKit({
  rpcUrl: NETWORK.rpcUrl,
  networkPassphrase: NETWORK.passphrase,
  accountWasmHash: KIT.accountWasmHash,
  webauthnVerifierAddress: KIT.webauthnVerifierAddress,
  relayerUrl: KIT.relayerUrl,
  storage: new IndexedDBStorage(),
});

const CRED_KEY = "townhall:credential";
const WALLET_KEY = "townhall:wallet";

export type Session = { wallet: string; credentialId: string };

export function savedSession(): Session | null {
  const credentialId = localStorage.getItem(CRED_KEY);
  const wallet = localStorage.getItem(WALLET_KEY);
  return credentialId && wallet ? { wallet, credentialId } : null;
}

/** Restore a session without prompting, if the kit still has it. */
export async function restoreSession(): Promise<Session | null> {
  const saved = savedSession();
  if (!saved) return null;
  try {
    const r = await kit.connectWallet();
    if (r?.contractId === saved.wallet) return saved;
  } catch {
    /* fall through to a prompt later */
  }
  return null;
}

/**
 * Prompt for the passkey and connect a wallet. With a wallet remembered on this device the kit
 * reconnects it by credential id; otherwise (after a sign-out, or on a new device) the browser
 * shows every passkey it holds for this site and the citizen picks one. `fresh` forces the picker.
 */
export async function connectSession(fresh = false): Promise<Session> {
  const saved = savedSession();
  const r = !fresh && saved ? await kit.connectWallet({ credentialId: saved.credentialId }) : await kit.connectWallet({ fresh: true });
  if (!r) throw new Error("passkey not confirmed");
  localStorage.setItem(CRED_KEY, r.credentialId);
  localStorage.setItem(WALLET_KEY, r.contractId);
  return { wallet: r.contractId, credentialId: r.credentialId };
}

/** Create a passkey and deploy a smart wallet through the town's sponsor. */
export async function createSession(name: string): Promise<Session> {
  const r = await kit.createWallet("Hilbert Hollow", name, { autoSubmit: true });
  const submit = (r as any).submitResult as { success?: boolean; error?: { message?: string } } | undefined;
  if (submit && submit.success === false) {
    throw new Error(`wallet deployment failed: ${submit.error?.message ?? "sponsor refused"}`);
  }
  localStorage.setItem(CRED_KEY, r.credentialId);
  localStorage.setItem(WALLET_KEY, r.contractId);
  return { wallet: r.contractId, credentialId: r.credentialId };
}

export function forgetSession() {
  localStorage.removeItem(CRED_KEY);
  localStorage.removeItem(WALLET_KEY);
  for (const k of Object.keys(localStorage)) if (k.startsWith("townhall:token:")) localStorage.removeItem(k); // signing out ends the saved sign-in too
  void kit.disconnect();
}

/** Ask the town's sponsor for this cycle's stipend. */
export async function requestStipend(wallet: string): Promise<{ sent: bigint; balance: bigint; hash?: string }> {
  const res = await fetch(`${KIT.relayerUrl}/stipend`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet }),
  });
  const r = await res.json();
  if (!r.success) throw new Error(r.error ?? "stipend refused");
  return { sent: BigInt(r.sent), balance: BigInt(r.balance), hash: r.hash };
}

async function simulateRead(contractId: string, fn: string, args: xdr.ScVal[]): Promise<xdr.ScVal> {
  const tx = new TransactionBuilder(READ_ACCOUNT, { fee: "100", networkPassphrase: NETWORK.passphrase })
    .addOperation(Operation.invokeContractFunction({ contract: contractId, function: fn, args }))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  return sim.result!.retval;
}

export async function xlmBalance(addr: string): Promise<bigint> {
  const v = await simulateRead(NATIVE_SAC, "balance", [xdr.ScVal.scvAddress(Address.fromString(addr).toScAddress())]);
  return scValToNative(v) as bigint;
}

/** The one number the chain knows about the Town Hall. */
export async function townHallBalance(): Promise<bigint> {
  const v = await simulateRead(TOWN_HALL, "balance", []);
  return scValToNative(v) as bigint;
}

/** What this citizen has spent this cycle, and their pick in each ministry, straight from the contract. */
export async function citizenState(wallet: string, ministries: number): Promise<{ spent: bigint; picks: (number | null)[] }> {
  const addr = xdr.ScVal.scvAddress(Address.fromString(wallet).toScAddress());
  const [spentVal, ...pickVals] = await Promise.all([
    simulateRead(TOWN_HALL, "spent", [addr]),
    ...Array.from({ length: ministries }, (_, m) => simulateRead(TOWN_HALL, "pick", [addr, nativeToScVal(m, { type: "u32" })])),
  ]);
  const spent = scValToNative(spentVal) as bigint;
  const picks = pickVals.map((v) => {
    const n = scValToNative(v);
    return n == null ? null : Number(n);
  });
  return { spent, picks };
}

/**
 * Knock on the door: call the Town Hall's `standings`. Its only behaviour is
 * to fail with error #9, because the standings live in the event history,
 * not in the contract. The real simulated error comes back, not a paraphrase.
 */
export async function askStandings(): Promise<{ answered: boolean; raw: string; plain: string }> {
  try {
    await simulateRead(TOWN_HALL, "standings", []);
    return { answered: true, raw: "", plain: "the Town Hall answered, which it never should" };
  } catch (e) {
    const raw = (e as Error).message;
    return { answered: false, raw, plain: explainContractError(raw) };
  }
}

export const TOWN_HALL_ID = TOWN_HALL;

export function wAddress(politician: number): string {
  return encodeMuxedContract(TOWN_HALL, BigInt(politician));
}

export type DonateResult = { hash: string };

/** Where a donation is: simulating, waiting on the passkey, or waiting for the ledger to close. */
export type DonateStage = "checking" | "sign" | "ledger";

/**
 * The kit gives no progress callbacks, and the passkey prompt happens inside
 * `signAndSubmit`. Wrapping `navigator.credentials.get` is the one place we can
 * learn that the prompt was answered, so the panel can say "waiting for the ledger".
 */
let onPasskeyDone: (() => void) | null = null;
if (typeof navigator !== "undefined" && navigator.credentials) {
  const creds = navigator.credentials;
  const get = creds.get.bind(creds);
  creds.get = async (...args: Parameters<typeof get>) => {
    const r = await get(...args);
    onPasskeyDone?.();
    return r;
  };
}

/**
 * Call the Town Hall's `donate(citizen, W, amount)`. The contract enforces
 * the budget and the lock-in; a refusal surfaces as a named error before any
 * fee is paid.
 */
export async function donate(wallet: string, politician: number, amountXlm: number, onStage?: (stage: DonateStage) => void): Promise<DonateResult> {
  onStage?.("checking");
  const amount = BigInt(Math.round(amountXlm * Number(STROOPS_PER_XLM)));
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(TOWN_HALL).toScAddress(),
      functionName: "donate",
      args: [
        xdr.ScVal.scvAddress(Address.fromString(wallet).toScAddress()),
        xdr.ScVal.scvAddress(muxedContractScAddress(TOWN_HALL, BigInt(politician))),
        nativeToScVal(amount, { type: "i128" }),
      ],
    })
  );
  return submit(func, TOWN_HALL, "donate", onStage);
}

/** Simulate a call, have the passkey sign it, and send it through the town's sponsor. A refusal surfaces before any fee is paid. */
async function submit(func: xdr.HostFunction, contractId: string, method: string, onStage?: (stage: DonateStage) => void): Promise<DonateResult> {
  const tx = await contract.AssembledTransaction.buildWithOp(Operation.invokeHostFunction({ func, auth: [] }), {
    contractId,
    networkPassphrase: NETWORK.passphrase,
    rpcUrl: NETWORK.rpcUrl,
    server,
    timeoutInSeconds: 30,
    method,
    parseResultXdr: (v: xdr.ScVal) => v,
  });
  const sim = tx.simulation;
  if (sim && rpc.Api.isSimulationError(sim)) throw new Error(explainContractError(sim.error));
  onStage?.("sign");
  onPasskeyDone = () => onStage?.("ledger");
  let result;
  try {
    result = await kit.signAndSubmit(tx);
  } finally {
    onPasskeyDone = null;
  }
  if (!result.success) throw new Error(result.error?.message ?? "the town could not submit that");
  return { hash: (result as any).hash ?? "" };
}

/**
 * Buy a prize missed the day before (shared/shop.ts). No Town Hall function is called: the citizen's own coins go
 * straight to the Town Hall's address with the prize's number on the end, and the register reads the number.
 */
export async function buyPrize(wallet: string, cycle: number, politician: number, price: bigint, onStage?: (stage: DonateStage) => void): Promise<DonateResult> {
  onStage?.("checking");
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(NATIVE_SAC).toScAddress(),
      functionName: "transfer",
      args: [
        xdr.ScVal.scvAddress(Address.fromString(wallet).toScAddress()),
        xdr.ScVal.scvAddress(muxedContractScAddress(TOWN_HALL, BigInt(shopNumber(cycle, politician)))),
        nativeToScVal(price, { type: "i128" }),
      ],
    })
  );
  return submit(func, NATIVE_SAC, "transfer", onStage);
}

const CONTRACT_ERRORS: Record<number, string> = {
  2: "the Town Hall is not open yet",
  3: "that address is not the Town Hall",
  4: "no politician on that address",
  5: "no such politician",
  6: "that would go over your budget for today",
  7: "you already backed someone else in this ministry today",
  8: "amount must be positive",
  9: "the Town Hall does not know",
  10: "your wallet does not have that much testnet XLM. Reload the page to collect today's stipend, then try again", // the token contract's own error, not the Town Hall's
};

export function explainContractError(raw: string): string {
  const m = raw.match(/Error\(Contract, #(\d+)\)/);
  if (m) return CONTRACT_ERRORS[Number(m[1])] ?? `contract error #${m[1]}`;
  return raw.split("\n")[0].slice(0, 200);
}

export const explorer = NETWORK;
export { STROOPS_PER_XLM };
