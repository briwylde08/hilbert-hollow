/** Where the town's own coins move: the candidates' payouts and the stipend desk. Each must pay once, never twice. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Account, Keypair, type Transaction } from "@stellar/stellar-sdk";
import type { Env } from "../src/env";
import { grantStipend, markVerified } from "../src/index";
import { landmarkPng, listSeats, payoutSeats, vacateSeat } from "../src/seats";
import { ALICE, BOB, CAROL, XLM, donate, seat, testConfig, testDb } from "./d1";

const env = { TOWN_OPERATOR_SECRET: Keypair.random().secret() } as Env;

/** A ledger that does what it is told. `fate` decides what becomes of each transaction sent. */
function fakeLedger(fate: "SUCCESS" | "FAILED" | "NOT_FOUND" | "ERROR" = "SUCCESS") {
  const sent: string[] = [];
  const seen = new Map<string, "SUCCESS" | "FAILED" | "NOT_FOUND">();
  return {
    sent,
    seen,
    getAccount: async (pk: string) => new Account(pk, "1"),
    prepare: async (tx: Transaction) => tx,
    send: async (tx: Transaction) => {
      const hash = tx.hash().toString("hex");
      if (fate === "ERROR") return { status: "ERROR" as const, hash };
      sent.push(hash);
      seen.set(hash, fate);
      return { status: "PENDING" as const, hash };
    },
    getTransaction: async (hash: string) => ({ status: seen.get(hash) ?? ("NOT_FOUND" as const) }),
    waitForTransaction: async (hash: string) => ({ status: seen.get(hash) ?? ("NOT_FOUND" as const) }),
  };
}
const seatRow = (db: D1Database, week: number, ministry: number) =>
  db.prepare("SELECT payout_hash, payout_amount FROM seats WHERE week = ? AND ministry = ?").bind(week, ministry).first<{ payout_hash: string | null; payout_amount: string | null }>();

async function townWithACandidate() {
  const db = testDb();
  const cfg = testConfig(100);
  const id = await seat(db, cfg, 7, 0, ALICE);
  await donate(db, 90, BOB, id, 4);
  await donate(db, 91, CAROL, id, 3);
  await donate(db, 91, ALICE, id, 10); // her own gift: not hers to be paid back
  return { db, cfg };
}

test("a candidate is paid their counted chest, once", async () => {
  const { db, cfg } = await townWithACandidate();
  const ledger = fakeLedger();
  assert.deepEqual(await payoutSeats(env, cfg, ledger, db, 7), { paid: 1, errors: [] });
  assert.deepEqual(await seatRow(db, 7, 0), { payout_hash: ledger.sent[0], payout_amount: String(7 * XLM) });
  assert.deepEqual(await payoutSeats(env, cfg, ledger, db, 7), { paid: 0, errors: [] });
  assert.equal(ledger.sent.length, 1);
});

test("two payout runs at the same moment send one payment between them", async () => {
  const { db, cfg } = await townWithACandidate();
  const ledger = fakeLedger();
  const runs = await Promise.all([payoutSeats(env, cfg, ledger, db, 7), payoutSeats(env, cfg, ledger, db, 7)]);
  assert.equal(ledger.sent.length, 1);
  assert.equal(runs[0].paid + runs[1].paid, 1);
});

test("a payment the ledger has not shown yet stays pending and is not sent again; when it lands, it is recorded", async () => {
  const { db, cfg } = await townWithACandidate();
  const ledger = fakeLedger("NOT_FOUND");
  assert.equal((await payoutSeats(env, cfg, ledger, db, 7)).paid, 0);
  assert.match((await seatRow(db, 7, 0))!.payout_hash!, /^pending:/);
  assert.equal((await payoutSeats(env, cfg, ledger, db, 7)).paid, 0);
  assert.equal(ledger.sent.length, 1); // asked the ledger, did not pay twice
  ledger.seen.set(ledger.sent[0], "SUCCESS");
  assert.equal((await payoutSeats(env, cfg, ledger, db, 7)).paid, 1);
  assert.equal((await seatRow(db, 7, 0))!.payout_hash, ledger.sent[0]);
});

test("a payment that failed on the ledger, or was refused, is cleared and tried again", async () => {
  for (const fate of ["FAILED", "ERROR"] as const) {
    const { db, cfg } = await townWithACandidate();
    const r = await payoutSeats(env, cfg, fakeLedger(fate), db, 7);
    assert.equal(r.paid, 0);
    assert.equal(r.errors.length, 1);
    assert.equal((await seatRow(db, 7, 0))!.payout_hash, null);
    assert.equal((await payoutSeats(env, cfg, fakeLedger(), db, 7)).paid, 1);
  }
});

test("a seat the operator removed is not paid its chest", async () => {
  const { db, cfg } = await townWithACandidate();
  await vacateSeat(db, 7, 0);
  const ledger = fakeLedger();
  assert.deepEqual(await payoutSeats(env, cfg, ledger, db, 7), { paid: 0, errors: [] });
  assert.deepEqual(await seatRow(db, 7, 0), { payout_hash: "none", payout_amount: "0" });
  assert.equal(ledger.sent.length, 0);
});

test("a candidate nobody gave to is marked settled without a payment", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  await seat(db, cfg, 7, 1, ALICE);
  const ledger = fakeLedger();
  assert.deepEqual(await payoutSeats(env, cfg, ledger, db, 7), { paid: 0, errors: [] });
  assert.equal((await seatRow(db, 7, 1))!.payout_hash, "none");
  assert.equal(ledger.sent.length, 0);
});

/** A stipend desk that counts its payments. */
function fakeDesk(fail = false) {
  const desk = {
    paid: 0,
    xlmBalance: async () => BigInt(10 * XLM),
    stipend: async () => {
      if (fail) throw new Error("stipend send failed");
      desk.paid++;
      return { sent: String(10 * XLM), balance: String(10 * XLM), hash: "abc" };
    },
  };
  return desk;
}

/** A town where these wallets have signed in with their passkeys. */
async function townOf(...wallets: string[]) {
  const db = testDb();
  for (const w of wallets) await markVerified(db, w);
  return db;
}

test("a wallet that has never signed in is not paid, however often it is named", async () => {
  const db = testDb();
  const desk = fakeDesk();
  await assert.rejects(grantStipend(testConfig(100), db, desk, ALICE), /sign in with your passkey first/);
  assert.equal(desk.paid, 0);
  await markVerified(db, ALICE);
  assert.equal((await grantStipend(testConfig(100), db, desk, ALICE)).sent, String(10 * XLM));
});

test("the stipend is paid once per wallet per cycle, and again in the next cycle", async () => {
  const db = await townOf(ALICE);
  const desk = fakeDesk();
  assert.equal((await grantStipend(testConfig(100), db, desk, ALICE)).sent, String(10 * XLM));
  assert.deepEqual(await grantStipend(testConfig(100), db, desk, ALICE), { sent: "0", balance: String(10 * XLM), already: true });
  assert.equal(desk.paid, 1);
  await grantStipend(testConfig(101), db, desk, ALICE);
  assert.equal(desk.paid, 2);
});

test("two stipend requests at the same moment are paid once", async () => {
  const db = await townOf(ALICE);
  const desk = fakeDesk();
  await Promise.all([grantStipend(testConfig(100), db, desk, ALICE), grantStipend(testConfig(100), db, desk, ALICE)]);
  assert.equal(desk.paid, 1);
});

test("a stipend that failed to send can be asked for again", async () => {
  const db = await townOf(ALICE);
  await assert.rejects(grantStipend(testConfig(100), db, fakeDesk(true), ALICE), /stipend send failed/);
  const desk = fakeDesk();
  await grantStipend(testConfig(100), db, desk, ALICE);
  assert.equal(desk.paid, 1);
});

test("the stipend desk closes for the cycle once it has served its limit, and refuses anything that is not a wallet", async () => {
  const db = await townOf(ALICE, BOB, CAROL);
  const cfg = testConfig(100, { stipendMaxPerCycle: 2 });
  const desk = fakeDesk();
  await grantStipend(cfg, db, desk, ALICE);
  await grantStipend(cfg, db, desk, BOB);
  await assert.rejects(grantStipend(cfg, db, desk, CAROL), /closed for today/);
  await assert.rejects(grantStipend(cfg, db, desk, "GABC"), /must be a C/);
  assert.equal(desk.paid, 2);
});

test("a seat the operator removed is gone from the public list, along with its landmark", async () => {
  const { db, cfg } = await townWithACandidate();
  await db.prepare("UPDATE seats SET landmark = X'89504E47' WHERE week = 7 AND ministry = 0").run();
  const listed = async () => (await listSeats(cfg, db, 1e6)).seats.filter((s) => s.week === 7).length;
  assert.equal(await listed(), 1);
  assert.ok(await landmarkPng(db, 7, 57));
  assert.equal(await vacateSeat(db, 7, 0), true);
  assert.equal(await vacateSeat(db, 7, 0), false);
  assert.equal(await listed(), 0);
  assert.equal(await landmarkPng(db, 7, 57), null);
});
