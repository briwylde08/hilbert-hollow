/**
 * The town's fee sponsor and stipend desk.
 *
 * Speaks Smart Account Kit's relayer protocol: `POST { func, auth }` with
 * base64 XDR, answers `{ success, hash, status }`. The operator account
 * wraps the citizen's signed host function in a transaction and pays the
 * fee. Guardrails are deliberately narrow; widen them on purpose, in code.
 */
import { type Account, Address, Keypair, Operation, StrKey, type Transaction, TransactionBuilder, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import type { Config } from "./env";
import { Rpc, SimulationError } from "./rpc";
import { BusyError, type Turn, noTurn } from "./turn";

export type SponsorBody = { func?: string; auth?: string[]; xdr?: string };

/** The day's allowance for fees paid on citizens' behalf. `open` refuses once it is used up; `spent` adds to the count. */
export type FeeBudget = { open(): Promise<void>; spent(stroops: bigint): Promise<void> };
export class FeeBudgetError extends Error {
  constructor() {
    super("The Town Hall has paid all the fees it can for today. It opens again when the day turns.");
  }
}

export class Sponsor {
  readonly operator: Keypair;
  constructor(private readonly cfg: Config, private readonly rpc: Rpc, secret: string, private readonly turn: Turn = noTurn, private readonly fees?: FeeBudget) {
    this.operator = Keypair.fromSecret(secret);
  }

  /**
   * Send one transaction from the operator account, in its turn. The turn is kept until the ledger has the
   * transaction (or plainly will not), so the next sender reads a sequence number that is already past this one.
   * `build` is given the operator's account as the ledger has it now; `check` sees the prepared transaction before
   * it is signed and may refuse it by throwing.
   */
  private send(build: (account: Account) => Transaction, check?: (prepared: Transaction) => void): Promise<{ hash: string; status: string; final: "SUCCESS" | "FAILED" | "NOT_FOUND"; fee: bigint }> {
    return this.turn(async () => {
      for (let attempt = 0; ; attempt++) {
        const prepared = await this.rpc.prepare(build(await this.rpc.getAccount(this.operator.publicKey())));
        check?.(prepared);
        prepared.sign(this.operator);
        let sent = await this.rpc.send(prepared);
        // The network is still holding the operator's previous transaction: the same one is welcome a moment later.
        for (let i = 0; sent.status === "TRY_AGAIN_LATER" && i < 4; i++) {
          await new Promise((r) => setTimeout(r, 1500));
          sent = await this.rpc.send(prepared);
        }
        if (sent.status === "TRY_AGAIN_LATER") throw new BusyError();
        if (sent.status === "ERROR") {
          // Someone outside the queue used the sequence number first: read it again and go once more.
          if (attempt === 0 && badSequence(sent.errorResultXdr)) continue;
          console.warn(`operator send failed: ${sent.errorResultXdr ?? sent.status}`);
          throw new Error("The Town Hall could not send that just now. Try again in a moment.");
        }
        const final = await this.rpc.waitForTransaction(sent.hash, 16, 1500);
        return { hash: sent.hash, status: sent.status, final: final.status, fee: BigInt(prepared.fee) };
      }
    });
  }

  /** Sponsor a citizen's `{ func, auth }`. */
  async sponsor(body: SponsorBody): Promise<{ hash: string; status: string }> {
    if (body.xdr) throw new Error("signed-envelope submissions are not sponsored");
    if (!body.func || !Array.isArray(body.auth)) throw new Error("expected { func, auth }");

    const func = xdr.HostFunction.fromXDR(body.func, "base64");
    this.checkHostFunction(func);
    await this.fees?.open();
    const auth = body.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXDR(a, "base64"));
    for (const entry of auth) {
      if (entry.credentials().switch().name === "sorobanCredentialsSourceAccount") {
        throw new Error("source-account auth would make the operator the authorizer; refused");
      }
    }

    const out = await this.send(
      (account) =>
        new TransactionBuilder(account, { fee: "1000", networkPassphrase: this.cfg.passphrase })
          .addOperation(Operation.invokeHostFunction({ func, auth }))
          .setTimeout(60)
          .build(),
      (prepared) => {
        // When the caller sends no auth, preparing fills it in from simulation. Anything that needs the operator's own
        // say-so is recorded there as source-account auth, which the operator's signature on the transaction would then
        // grant. The operator only ever pays the fee: refuse to sign if the prepared transaction asks for more than that.
        this.refuseOperatorAuth(prepared);
        if (BigInt(prepared.fee) > this.cfg.maxFeeStroops) throw new Error(`fee ${prepared.fee} exceeds ceiling ${this.cfg.maxFeeStroops}`);
      }
    );
    // Counted at the fee the transaction offered, which is the most it can have cost.
    await this.fees?.spent(out.fee).catch((e) => console.warn(`fee count failed: ${(e as Error).message}`));
    // The citizen's own side watches the hash for the outcome, as it always has.
    return { hash: out.hash, status: out.status };
  }

  /** The transaction about to be signed must not carry the operator's authorization for anything, by either route. */
  private refuseOperatorAuth(tx: Transaction) {
    const me = this.operator.publicKey();
    for (const op of tx.operations) {
      if (op.type !== "invokeHostFunction") throw new Error(`operation ${op.type} is not sponsored`);
      for (const entry of op.auth ?? []) {
        const creds = entry.credentials();
        if (creds.switch().name === "sorobanCredentialsSourceAccount") {
          throw new Error("that call needs the town operator's authorization; the operator only pays fees");
        }
        if (creds.switch().name === "sorobanCredentialsAddress" && Address.fromScAddress(creds.address().address()).toString() === me) {
          throw new Error("that call needs the town operator's authorization; the operator only pays fees");
        }
      }
    }
  }

  /**
   * The town pays fees for exactly what the game does, and nothing else:
   *  - deploying the game's own smart-wallet build (a new citizen);
   *  - the Town Hall's `donate`;
   *  - a citizen's own coins sent to the Town Hall, with or without a number on the address (coins on the steps,
   *    and the counter for missed prizes).
   * Anything else is refused before it is simulated. Widen this on purpose, here.
   */
  private checkHostFunction(func: xdr.HostFunction) {
    const kind = func.switch().name;
    if (kind === "hostFunctionTypeCreateContractV2") {
      const exe = func.createContractV2().executable();
      const hash = exe.switch().name === "contractExecutableWasm" ? Buffer.from(exe.wasmHash()).toString("hex") : "";
      if (!this.cfg.accountWasmHash || hash !== this.cfg.accountWasmHash) throw new Error("only the town's own wallet is deployed at the town's expense");
      return;
    }
    if (kind !== "hostFunctionTypeInvokeContract") throw new Error(`host function ${kind} is not sponsored`);
    const call = func.invokeContract();
    const target = Address.fromScAddress(call.contractAddress()).toString();
    const fn = call.functionName().toString();
    if (target === this.cfg.townHall && fn === "donate") return;
    if (target === this.cfg.nativeSac && fn === "transfer") {
      // A sponsored token transfer moves a citizen's own coins. Citizens are contracts (C…); a transfer out of an
      // account (G…), the operator's above all, is never sponsored.
      const [from, to] = call.args();
      const who = from?.switch().name === "scvAddress" ? Address.fromScAddress(from.address()).toString() : "";
      if (!who.startsWith("C")) throw new Error("only a transfer out of a citizen's own wallet is sponsored");
      if (this.payee(to) !== this.cfg.townHall) throw new Error("only a payment to the Town Hall is sponsored");
      return;
    }
    throw new Error(`invocation ${target.slice(0, 6)}….${fn} is not sponsored`);
  }

  /** The contract a transfer pays, whether its address is plain (C…) or carries a number (W…). */
  private payee(to: xdr.ScVal | undefined): string {
    if (to?.switch().name !== "scvAddress") return "";
    const a = to.address();
    const arm = a.switch().name;
    try {
      if (arm === "scAddressTypeContract") return Address.fromScAddress(a).toString();
      if (arm === "scAddressTypeMuxedContract") return StrKey.encodeContract(Buffer.from((a.value() as xdr.MuxedContract).contractId() as unknown as Uint8Array));
    } catch {
      /* not an address this town pays to */
    }
    return "";
  }

  /** The wallet's XLM balance, by simulating `balance` on the native SAC. */
  async xlmBalance(addr: string): Promise<bigint> {
    const account = await this.rpc.getAccount(this.operator.publicKey());
    const tx = new TransactionBuilder(account, { fee: "100", networkPassphrase: this.cfg.passphrase })
      .addOperation(
        Operation.invokeContractFunction({
          contract: this.cfg.nativeSac,
          function: "balance",
          args: [xdr.ScVal.scvAddress(Address.fromString(addr).toScAddress())],
        })
      )
      .setTimeout(30)
      .build();
    const sim = await this.rpc.simulate(tx);
    if ("error" in sim && typeof sim.error === "string") throw new SimulationError(sim.error);
    const retval = (sim as { result?: { retval: xdr.ScVal } }).result?.retval;
    if (!retval) throw new Error("balance simulation returned nothing");
    return scValToNative(retval) as bigint;
  }

  /** Top a citizen up to the stipend. Sends the difference, never a flat amount. */
  async stipend(wallet: string): Promise<{ sent: string; balance: string; hash?: string }> {
    if (!/^C[A-Z2-7]{55}$/.test(wallet)) throw new Error("wallet must be a C… address");
    const have = await this.xlmBalance(wallet);
    if (have >= this.cfg.stipendStroops) return { sent: "0", balance: have.toString() };
    const diff = this.cfg.stipendStroops - have;
    const out = await this.send((account) =>
      new TransactionBuilder(account, { fee: "1000", networkPassphrase: this.cfg.passphrase })
        .addOperation(
          Operation.invokeContractFunction({
            contract: this.cfg.nativeSac,
            function: "transfer",
            args: [
              xdr.ScVal.scvAddress(Address.fromString(this.operator.publicKey()).toScAddress()),
              xdr.ScVal.scvAddress(Address.fromString(wallet).toScAddress()),
              nativeToScVal(diff, { type: "i128" }),
            ],
          })
        )
        .setTimeout(60)
        .build()
    );
    if (out.final !== "SUCCESS") throw new Error(`stipend ${out.final}`);
    return { sent: diff.toString(), balance: (have + diff).toString(), hash: out.hash };
  }
}

/** Was a send refused because the sequence number had already been used? */
function badSequence(errorResultXdr?: string): boolean {
  if (!errorResultXdr) return false;
  try {
    return xdr.TransactionResult.fromXDR(errorResultXdr, "base64").result().switch().name === "txBadSeq";
  } catch {
    return false;
  }
}
