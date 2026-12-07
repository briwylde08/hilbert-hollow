/** When the register closes a day: only after it has read every ledger of that day. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { closeCycles, runIndexer } from "../src/indexer";
import { closeWeeks } from "../src/weeks";
import type { RawEvent } from "../src/rpc";
import { ALICE, BOB, TOWN_HALL, XLM, donate, testConfig, testDb } from "./d1";

type Gift = { ledger: number; cycle: number; citizen: string; politician: number; xlm: number };

const endOf = (ledger: number) => `${(BigInt(ledger + 1) << 32n) - 1n}-4294967295`;
const ledgerOf = (cursor: string) => Number(BigInt(cursor.split("-")[0]) >> 32n);

function receipt(g: Gift): RawEvent {
  const b64 = (v: xdr.ScVal) => v.toXDR("base64");
  return {
    type: "contract",
    ledger: g.ledger,
    ledgerClosedAt: new Date().toISOString(),
    contractId: TOWN_HALL,
    id: `${BigInt(g.ledger) << 32n}-0`,
    txHash: `tx-ledger-${g.ledger}`,
    topic: [b64(xdr.ScVal.scvSymbol("donate")), b64(nativeToScVal(BigInt(g.cycle), { type: "u64" })), b64(new Address(g.citizen).toScVal())],
    value: b64(xdr.ScVal.scvVec([nativeToScVal(BigInt(g.politician), { type: "u64" }), nativeToScVal(Math.floor(g.politician / 100), { type: "u32" }), nativeToScVal(BigInt(g.xlm * XLM), { type: "i128" })])),
  };
}

/** An RPC like the live one: it serves events up to the ledger before its head, and its cursor ends that ledger. */
function fakeChain(gifts: Gift[]) {
  const chain = {
    head: { sequence: 0, closeTime: "0" },
    getLatestLedger: async () => chain.head,
    getEvents: async (req: { startLedger?: number; cursor?: string; filters: { contractIds?: string[] }[] }) => {
      const after = req.cursor ? ledgerOf(req.cursor) : (req.startLedger ?? 1) - 1;
      const served = chain.head.sequence - 1;
      const events = req.filters[0].contractIds?.[0] === TOWN_HALL ? gifts.filter((g) => g.ledger > after && g.ledger <= served).map(receipt) : [];
      return { events, latestLedger: chain.head.sequence, cursor: endOf(Math.max(served, after)) };
    },
  };
  return chain;
}

const result = (db: D1Database, cycle: number, ministry: number) =>
  db.prepare("SELECT politician, total FROM results WHERE cycle = ? AND ministry = ?").bind(cycle, ministry).first<{ politician: number | null; total: string }>();

test("a donation in the day's last ledger is in that day's result, even when the RPC serves it late", async () => {
  const db = testDb();
  const cfg = testConfig(100); // the Worker's clock is already in day 100
  const end99 = cfg.cycleStart + 100 * cfg.cycleLen;
  const chain = fakeChain([
    { ledger: 10, cycle: 99, citizen: BOB, politician: 1, xlm: 1 },
    { ledger: 20, cycle: 99, citizen: ALICE, politician: 2, xlm: 5 }, // the last ledger of day 99
  ]);
  // The cron fires as the day turns: the RPC's head is still day 99's last ledger, and it serves up to the one before.
  chain.head = { sequence: 20, closeTime: String(end99 - 2) };
  await runIndexer(cfg, chain, db);
  assert.equal(await result(db, 99, 0), null);
  // A minute on, the late receipt has been read, but only the previous head (a day-99 ledger) is known to be behind us.
  chain.head = { sequence: 21, closeTime: String(end99 + 3) };
  await runIndexer(cfg, chain, db);
  assert.equal(await result(db, 99, 0), null);
  // Now the register has read past a ledger of day 100: day 99 is complete.
  chain.head = { sequence: 22, closeTime: String(end99 + 8) };
  await runIndexer(cfg, chain, db);
  assert.deepEqual(await result(db, 99, 0), { politician: 2, total: String(5 * XLM) });
});

test("a day and a week wait until the register has read to their end", async () => {
  const db = testDb();
  const cfg = testConfig(100); // week 7 is cycles 84 to 95
  await donate(db, 95, ALICE, 1, 2);
  const end95 = cfg.cycleStart + 96 * cfg.cycleLen;
  await closeCycles(cfg, db, end95 - 1);
  assert.equal(await result(db, 95, 0), null);
  assert.equal(await closeWeeks(cfg, db, undefined, end95 - 1), 0);
  await closeCycles(cfg, db, end95);
  assert.deepEqual(await result(db, 95, 0), { politician: 1, total: String(2 * XLM) });
  assert.equal(await closeWeeks(cfg, db, undefined, end95), 1);
});
