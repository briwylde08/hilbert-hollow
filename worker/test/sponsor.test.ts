/**
 * The fee sponsor signs other people's calls with the operator's key, so it must never sign one that spends the
 * operator's own authority. Simulation records "source-account" auth for anything that needs the transaction's
 * source to agree; here the source is the operator.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Account, Address, Keypair, Operation, type Transaction, TransactionBuilder, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { Sponsor } from "../src/sponsor";
import type { Rpc } from "../src/rpc";
import { feeBudget, feeStatus } from "../src/fees";
import { muxedContractScAddress } from "../../shared/muxed";
import { ALICE, BOB, testConfig, testDb } from "./d1";

const cfg = testConfig(100);
const secret = Keypair.random().secret();
const operator = Keypair.fromSecret(secret).publicKey();

const invocation = (contract: string, fn: string, args: xdr.ScVal[]) =>
  new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: Address.fromString(contract).toScAddress(), functionName: fn, args })
    ),
    subInvocations: [],
  });
const sourceAuth = (contract: string, fn: string, args: xdr.ScVal[]) =>
  new xdr.SorobanAuthorizationEntry({ credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(), rootInvocation: invocation(contract, fn, args) });
const addressAuth = (who: string, contract: string, fn: string, args: xdr.ScVal[]) =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({ address: Address.fromString(who).toScAddress(), nonce: xdr.Int64.fromString("1"), signatureExpirationLedger: 100, signature: xdr.ScVal.scvVoid() })
    ),
    rootInvocation: invocation(contract, fn, args),
  });

/** A ledger whose simulation "records" the given auth when the caller sent none, as the real one does. */
function ledger(recorded: xdr.SorobanAuthorizationEntry[]) {
  const sent: Transaction[] = [];
  const rpc = {
    getAccount: async (pk: string) => new Account(pk, "1"),
    prepare: async (tx: Transaction) => {
      const op = tx.operations[0] as Operation.InvokeHostFunction;
      if (op.auth?.length) return tx;
      return new TransactionBuilder(new Account(tx.source, "1"), { fee: tx.fee, networkPassphrase: cfg.passphrase })
        .addOperation(Operation.invokeHostFunction({ func: op.func, auth: recorded }))
        .setTimeout(60)
        .build();
    },
    send: async (tx: Transaction) => { sent.push(tx); return { status: "PENDING" as const, hash: tx.hash().toString("hex") }; },
    waitForTransaction: async () => ({ status: "SUCCESS" as const }),
  } as unknown as Rpc;
  return { rpc, sent };
}
const call = (contract: string, fn: string, args: xdr.ScVal[]) =>
  xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({ contractAddress: Address.fromString(contract).toScAddress(), functionName: fn, args })).toXDR("base64");
const addr = (a: string) => xdr.ScVal.scvAddress(Address.fromString(a).toScAddress());
const amount = nativeToScVal(10_000_000n, { type: "i128" });

test("a transfer out of the operator's account is refused before anything is simulated", async () => {
  const { rpc, sent } = ledger([]);
  const args = [addr(operator), addr(ALICE), amount];
  await assert.rejects(new Sponsor(cfg, rpc, secret).sponsor({ func: call(cfg.nativeSac, "transfer", args), auth: [] }), /citizen's own wallet/);
  assert.equal(sent.length, 0);
});

test("a call with no auth whose simulation asks for the operator's authorization is not signed", async () => {
  // A donation that, simulated, turns round and asks the operator to authorize a payout.
  const args = [addr(ALICE), amount];
  const { rpc, sent } = ledger([sourceAuth(cfg.townHall, "payout", args)]);
  await assert.rejects(new Sponsor(cfg, rpc, secret).sponsor({ func: call(cfg.townHall, "donate", []), auth: [] }), /only pays fees/);
  assert.equal(sent.length, 0);
});

test("auth naming the operator as an address is refused too", async () => {
  const args = [addr(ALICE), amount];
  const { rpc, sent } = ledger([addressAuth(operator, cfg.townHall, "payout", args)]);
  await assert.rejects(new Sponsor(cfg, rpc, secret).sponsor({ func: call(cfg.townHall, "donate", []), auth: [] }), /only pays fees/);
  assert.equal(sent.length, 0);
});

test("a citizen's own donation, authorized by the citizen, is sponsored", async () => {
  const args = [addr(ALICE), addr(cfg.townHall), amount];
  const { rpc, sent } = ledger([]);
  const auth = addressAuth(ALICE, cfg.townHall, "donate", args).toXDR("base64");
  const out = await new Sponsor(cfg, rpc, secret).sponsor({ func: call(cfg.townHall, "donate", args), auth: [auth] });
  assert.equal(out.status, "PENDING");
  assert.equal(sent.length, 1);
});

/* ---------- what the town will pay fees for (#32) ---------- */

const deploy = (wasmHash: string) =>
  xdr.HostFunction.hostFunctionTypeCreateContractV2(
    new xdr.CreateContractArgsV2({
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({ address: Address.fromString(operator).toScAddress(), salt: Buffer.alloc(32, 7) })
      ),
      executable: xdr.ContractExecutable.contractExecutableWasm(Buffer.from(wasmHash, "hex")),
      constructorArgs: [],
    })
  ).toXDR("base64");

test("a new citizen's wallet is deployed at the town's expense only when it is the town's own wallet build", async () => {
  const { rpc, sent } = ledger([]);
  const sponsor = new Sponsor(cfg, rpc, secret);
  assert.equal((await sponsor.sponsor({ func: deploy(cfg.accountWasmHash), auth: [] })).status, "PENDING");
  await assert.rejects(sponsor.sponsor({ func: deploy("ab".repeat(32)), auth: [] }), /town's own wallet/);
  assert.equal(sent.length, 1);
});

test("a citizen's payment to the Town Hall is sponsored, with or without a number on the address; a payment to anyone else is not", async () => {
  const { rpc, sent } = ledger([]);
  const sponsor = new Sponsor(cfg, rpc, secret);
  const pay = (to: xdr.ScVal) => sponsor.sponsor({ func: call(cfg.nativeSac, "transfer", [addr(ALICE), to, amount]), auth: [] });
  await pay(addr(cfg.townHall));
  await pay(xdr.ScVal.scvAddress(muxedContractScAddress(cfg.townHall, 1_000_005_050n)));
  assert.equal(sent.length, 2);
  await assert.rejects(pay(addr(BOB)), /payment to the Town Hall/);
  await assert.rejects(pay(xdr.ScVal.scvAddress(muxedContractScAddress(BOB, 7n))), /payment to the Town Hall/);
  await assert.rejects(pay(addr(operator)), /payment to the Town Hall/);
  assert.equal(sent.length, 2);
});

test("calls the game never makes are refused: a wallet's execute, another function on the Town Hall, another contract", async () => {
  const { rpc, sent } = ledger([]);
  const sponsor = new Sponsor(cfg, rpc, secret);
  for (const func of [call(ALICE, "execute", []), call(cfg.townHall, "init", []), call(BOB, "donate", []), call(cfg.nativeSac, "approve", [addr(ALICE), addr(BOB), amount])]) {
    await assert.rejects(sponsor.sponsor({ func, auth: [] }), /is not sponsored/);
  }
  assert.equal(sent.length, 0);
});

test("the town stops paying fees for the day once the day's allowance is used up, and starts again the next day", async () => {
  const db = testDb();
  const today = testConfig(100, { feeBudgetStroops: 250n });
  const { rpc, sent } = ledger([]);
  const args = [addr(ALICE), addr(today.townHall), amount];
  const donate = (c = today) => new Sponsor(c, rpc, secret, undefined, feeBudget(c, db)).sponsor({ func: call(c.townHall, "donate", args), auth: [addressAuth(ALICE, c.townHall, "donate", args).toXDR("base64")] });
  await donate(); // each costs the 1000 stroops the transaction offers
  assert.deepEqual(await feeStatus(today, db), { cycle: 100, spent: "1000", budget: "250", sends: 1, paused: true });
  await assert.rejects(donate(), /paid all the fees it can for today/);
  assert.equal(sent.length, 1);
  await donate(testConfig(101, { feeBudgetStroops: 250n }));
  assert.equal(sent.length, 2);
});
