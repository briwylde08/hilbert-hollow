/** Everything the operator account sends goes one at a time, so two senders never read the same sequence number. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Account, Address, Keypair, type Transaction, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import type { Env } from "../src/env";
import type { Rpc } from "../src/rpc";
import { Sponsor } from "../src/sponsor";
import { BusyError, OperatorTurn, operatorTurn } from "../src/turn";
import { ALICE, testConfig } from "./d1";

const cfg = testConfig(100);
const secret = Keypair.random().secret();
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The binding as the Worker sees it, backed by one turn-keeper in this process. */
function binding(keeper: OperatorTurn) {
  return { OPERATOR_TURN: { idFromName: () => "operator", get: () => ({ fetch: (url: string, init?: RequestInit) => keeper.fetch(new Request(url, init)) }) } } as unknown as Pick<Env, "OPERATOR_TURN">;
}

/**
 * A network that behaves like the real one about sequence numbers: it takes the operator's next number only, keeps
 * one pending transaction per account, and applies it a moment later.
 */
function network(applyMs = 20) {
  const net = {
    sequence: 100n,
    pending: null as string | null,
    applied: new Set<string>(),
    refused: [] as string[],
    getAccount: async (pk: string) => new Account(pk, net.sequence.toString()),
    prepare: async (tx: Transaction) => tx,
    send: async (tx: Transaction) => {
      const hash = tx.hash().toString("hex");
      if (net.pending) { net.refused.push("TRY_AGAIN_LATER"); return { status: "TRY_AGAIN_LATER" as const, hash }; }
      if (BigInt(tx.sequence) !== net.sequence + 1n) {
        net.refused.push("txBadSeq");
        const result = new xdr.TransactionResult({ feeCharged: xdr.Int64.fromString("0"), result: xdr.TransactionResultResult.txBadSeq(), ext: new xdr.TransactionResultExt(0) });
        return { status: "ERROR" as const, hash, errorResultXdr: result.toXDR("base64") };
      }
      net.pending = hash;
      setTimeout(() => { net.sequence += 1n; net.applied.add(hash); net.pending = null; }, applyMs);
      return { status: "PENDING" as const, hash };
    },
    waitForTransaction: async (hash: string) => {
      for (let i = 0; i < 200 && !net.applied.has(hash); i++) await nap(5);
      return { status: net.applied.has(hash) ? ("SUCCESS" as const) : ("NOT_FOUND" as const) };
    },
  };
  return net;
}

const addr = (a: string) => xdr.ScVal.scvAddress(Address.fromString(a).toScAddress());
const donation = () => {
  const args = [addr(ALICE), addr(cfg.townHall), nativeToScVal(10_000_000n, { type: "i128" })];
  const invoke = new xdr.InvokeContractArgs({ contractAddress: Address.fromString(cfg.townHall).toScAddress(), functionName: "donate", args });
  const auth = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({ address: Address.fromString(ALICE).toScAddress(), nonce: xdr.Int64.fromString(String(Math.floor(Math.random() * 1e9))), signatureExpirationLedger: 100, signature: xdr.ScVal.scvVoid() })
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(invoke), subInvocations: [] }),
  });
  return { func: xdr.HostFunction.hostFunctionTypeInvokeContract(invoke).toXDR("base64"), auth: [auth.toXDR("base64")] };
};

test("five donations sponsored at the same moment all go through, one after another, with nothing refused", async () => {
  const net = network();
  const sponsor = new Sponsor(cfg, net as unknown as Rpc, secret, operatorTurn(binding(new OperatorTurn())));
  const out = await Promise.all([1, 2, 3, 4, 5].map(() => sponsor.sponsor(donation())));
  assert.equal(new Set(out.map((o) => o.hash)).size, 5);
  assert.equal(net.applied.size, 5);
  assert.deepEqual(net.refused, []);
  assert.equal(net.sequence, 105n);
});

test("a sequence number used by someone outside the queue is read again and the send goes through", async () => {
  const net = network();
  const getAccount = net.getAccount;
  let first = true;
  net.getAccount = async (pk: string) => {
    const account = await getAccount(pk);
    if (first) { first = false; net.sequence += 1n; } // another sender got in after this read
    return account;
  };
  const out = await new Sponsor(cfg, net as unknown as Rpc, secret).sponsor(donation());
  assert.deepEqual(net.refused, ["txBadSeq"]);
  assert.ok(net.applied.has(out.hash));
});

test("turns are given in the order they were asked for, and a turn nobody gives back passes on", async () => {
  const keeper = new OperatorTurn(undefined, undefined, 60); // a 60 ms lease
  const turn = operatorTurn(binding(keeper));
  const order: string[] = [];
  const job = (name: string, ms: number) => turn(async () => { order.push(`${name} in`); await nap(ms); order.push(`${name} out`); });
  await Promise.all([job("a", 20), job("b", 5), job("c", 1)]);
  assert.deepEqual(order, ["a in", "a out", "b in", "b out", "c in", "c out"]);
  // A holder whose request died never releases: the next in line waits out the lease, no longer.
  await keeper.fetch(new Request("https://turn/acquire", { method: "POST" }));
  const began = Date.now();
  await turn(async () => {});
  const waited = Date.now() - began;
  assert.ok(waited >= 40 && waited < 1000, `waited ${waited} ms`);
});

test("past its limit the queue says it is busy rather than holding more requests open", async () => {
  const keeper = new OperatorTurn(undefined, undefined, 60, 2);
  const turn = operatorTurn(binding(keeper));
  const holding = turn(() => nap(40));
  await nap(5); // it has its turn now
  const slow = [holding, turn(() => nap(1)), turn(() => nap(1))]; // one holding, two waiting
  await nap(5);
  await assert.rejects(turn(async () => {}), BusyError);
  await Promise.all(slow);
});
