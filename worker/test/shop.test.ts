/** The counter for missed prizes: a day's stipend, paid the day after to the prize's own number, buys that prize and nothing else. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Config } from "../src/env";
import { citizen, savePlot, standings } from "../src/index";
import { purchases } from "../src/shop";
import { boughtId, shopItem, shopNumber } from "../../shared/shop";
import { listSeats, vacateSeat } from "../src/seats";
import { ALICE, BOB, CAROL, XLM, donate, eventId, seat, testConfig, testDb } from "./d1";

let n = 0;
/** A payment straight to a numbered Town Hall address, as the indexer files it, on a ledger that closed in the middle of day `paidCycle`. */
async function pay(db: D1Database, cfg: Config, paidCycle: number, sender: string, number: number, xlm: number) {
  n++;
  const closed = new Date((cfg.cycleStart + paidCycle * cfg.cycleLen + cfg.cycleLen / 2) * 1000).toISOString();
  await db
    .prepare("INSERT INTO transfers (id, tx_hash, ledger, ledger_closed_at, sender, politician, amount, kind, cycle, ministry) VALUES (?, ?, ?, ?, ?, ?, ?, 'steps', NULL, NULL)")
    .bind(eventId(5000 + n, n), `shop${n}`, 5000 + n, closed, sender, number, String(xlm * XLM))
    .run();
}

test("a prize's number names its day and its politician, and no politician's own number is one", () => {
  assert.deepEqual(shopItem(shopNumber(5, 250)), { cycle: 5, politician: 250 });
  assert.equal(shopItem(250), null);
});

test("a full stipend paid the day after buys the prize, once", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  await pay(db, cfg, 99, ALICE, shopNumber(98, 102), 10);
  await pay(db, cfg, 99, ALICE, shopNumber(98, 102), 10);
  assert.deepEqual(await purchases(cfg, db, ALICE), [{ cycle: 98, ministry: 1, politician: 102, hash: "shop1" }]);
  assert.deepEqual(await purchases(cfg, db, BOB), []);
});

test("too little, too late, too early, or a number nobody stood under buys nothing", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  await pay(db, cfg, 99, ALICE, shopNumber(98, 1), 9); // short of a day's stipend
  await pay(db, cfg, 99, ALICE, shopNumber(97, 2), 10); // two days after
  await pay(db, cfg, 99, ALICE, shopNumber(99, 3), 10); // the race is still running
  await pay(db, cfg, 99, ALICE, shopNumber(98, 77), 10); // no such politician
  await pay(db, cfg, 99, ALICE, shopNumber(98, 50), 10); // a seat nobody held
  assert.deepEqual(await purchases(cfg, db, ALICE), []);
});

test("a candidate can buy the prize they offered themselves, and it counts toward nothing", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  const id = await seat(db, cfg, 8, 0, ALICE); // week 8 is days 96 to 107
  await donate(db, 98, BOB, id, 4);
  await pay(db, cfg, 99, ALICE, shopNumber(98, id), 10);
  assert.deepEqual((await purchases(cfg, db, ALICE)).map((p) => p.politician), [id]);
  const board = await standings(cfg, db, "98");
  assert.deepEqual(board.ministries[0], [{ politician: id, total: String(4 * XLM), backers: 1 }]);
  assert.deepEqual(board.steps, []); // not listed among the donations that did not count
  assert.deepEqual(board.selfGifts, []);
});

test("a bought prize is on the citizen's record and may be placed on their plot; one they did not buy may not", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  await pay(db, cfg, 99, ALICE, shopNumber(98, 102), 10);
  assert.equal((await citizen(cfg, db, ALICE)).purchases.length, 1);
  const plot = (id: string) => ({ grid: 2, placed: { [id]: { col: 5, row: 13 } } });
  const mine = await savePlot(cfg, db, { wallet: ALICE, plot: plot(boughtId(98, 1, 102)) });
  assert.deepEqual(Object.keys(mine.plot.placed), [boughtId(98, 1, 102)]);
  await assert.rejects(savePlot(cfg, db, { wallet: BOB, plot: plot(boughtId(98, 1, 102)) }), /not yours/);
});

/* ---------- prizes from citizen candidates stay nameable (#7) ---------- */

test("a citizen's record names the candidate it backed, however old the seat and even when its number has come round again", async () => {
  const db = testDb();
  const cfg = testConfig(400); // week 33: the public list of seats reaches back to week 21
  const then = await seat(db, cfg, 1, 0, ALICE); // week 1 is days 12 to 23
  const again = await seat(db, cfg, 11, 0, CAROL); // ten weeks on, the same number, someone else
  assert.equal(then, again);
  await db.prepare("UPDATE seats SET name = 'Alice of Old' WHERE week = 1").run();
  await db.prepare("UPDATE seats SET name = 'Carol, Later' WHERE week = 11").run();
  await donate(db, 15, BOB, then, 4);
  assert.equal((await listSeats(cfg, db)).seats.length, 0);
  const record = await citizen(cfg, db, BOB);
  assert.deepEqual(record.named.map((s) => [s.week, s.name, s.firstCycle, s.lastCycle, s.removed]), [[1, "Alice of Old", 12, 23, false]]);
});

test("a seat the operator removed still names the prize, without the name and platform it was removed for", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  const id = await seat(db, cfg, 7, 0, ALICE);
  await donate(db, 90, BOB, id, 4);
  await vacateSeat(db, 7, 0);
  const [s] = (await citizen(cfg, db, BOB)).named;
  assert.deepEqual([s.politician, s.week, s.name, s.platform, s.wallet, s.landmark, s.removed], [id, 7, "a former candidate", "", "", null, true]);
});

test("the sticker pile may be placed by a citizen who backed a loser, and by nobody else", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  await donate(db, 90, ALICE, 1, 2);
  await donate(db, 90, BOB, 2, 5); // politician 2 wins day 90 in ministry 0; Alice's pick lost
  await db.prepare("INSERT INTO results (cycle, ministry, politician, total, closed_at) VALUES (90, 0, 2, '50000000', '2026-01-01T00:00:00Z')").run();
  const plot = { grid: 2, placed: { stickers: { col: 5, row: 13 } } };
  assert.deepEqual(Object.keys((await savePlot(cfg, db, { wallet: ALICE, plot })).plot.placed), ["stickers"]);
  await assert.rejects(savePlot(cfg, db, { wallet: BOB, plot }), /not yours/);
});
