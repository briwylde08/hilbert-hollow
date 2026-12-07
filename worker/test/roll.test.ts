/** The town roll and a citizen's stars on it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { markVerified } from "../src/index";
import { roll, seen, setStar } from "../src/roll";
import { ALICE, BOB, CAROL, seat, testConfig, testDb } from "./d1";

async function named(db: D1Database, wallet: string, name: string | null) {
  await markVerified(db, wallet);
  await db.prepare("UPDATE citizens SET name = ?, look = ? WHERE wallet = ?").bind(name, name ? JSON.stringify({ species: "human", base: 1 }) : null, wallet).run();
}

test("the roll lists citizens who signed in and chose a name, most recently seen first, with their office", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  await named(db, ALICE, "alice");
  await named(db, BOB, "bob");
  await named(db, CAROL, null); // signed in, never chose a name: not listed
  await db.prepare("INSERT INTO citizens (wallet, first_seen, name) VALUES ('CUNVERIFIED', ?, 'ghost')").bind(new Date().toISOString()).run(); // named, never signed in
  await db.prepare("UPDATE citizens SET last_seen = '2026-01-01T00:00:00.000Z' WHERE wallet = ?").bind(ALICE).run();
  await db.prepare("UPDATE citizens SET last_seen = '2026-01-02T00:00:00.000Z' WHERE wallet = ?").bind(BOB).run();
  const week = Math.floor(100 / cfg.weekEvery);
  const politician = await seat(db, cfg, week, 2, ALICE);
  const out = await roll(cfg, db);
  assert.deepEqual(out.citizens.map((c) => c.name), ["bob", "alice"]);
  assert.deepEqual(out.citizens[1].office, { ministry: 2, politician });
  assert.equal(out.citizens[0].office, null);
  assert.deepEqual(out.citizens[0].look, { species: "human", base: 1 });
});

test("being seen is written at most every few minutes", async () => {
  const db = testDb();
  await named(db, ALICE, "alice");
  const at = async () => (await db.prepare("SELECT last_seen FROM citizens WHERE wallet = ?").bind(ALICE).first<{ last_seen: string | null }>())!.last_seen;
  await seen(db, ALICE);
  const first = await at();
  assert.ok(first);
  await seen(db, ALICE);
  assert.equal(await at(), first); // too soon: unchanged
  await db.prepare("UPDATE citizens SET last_seen = '2026-01-01T00:00:00.000Z' WHERE wallet = ?").bind(ALICE).run();
  await seen(db, ALICE);
  assert.notEqual(await at(), "2026-01-01T00:00:00.000Z");
});

test("a citizen can star and unstar others on the roll, and nobody else", async () => {
  const db = testDb();
  await named(db, ALICE, "alice");
  await named(db, BOB, "bob");
  assert.deepEqual(await setStar(db, ALICE, null, undefined), { stars: [] });
  assert.deepEqual(await setStar(db, ALICE, BOB, true), { stars: [BOB] });
  assert.deepEqual(await setStar(db, ALICE, BOB, true), { stars: [BOB] }); // twice is once
  assert.deepEqual(await setStar(db, BOB, null, undefined), { stars: [] }); // one-way
  await assert.rejects(setStar(db, ALICE, ALICE, true), /cannot star yourself/);
  await assert.rejects(setStar(db, ALICE, CAROL, true), /not on the roll/);
  await assert.rejects(setStar(db, ALICE, "<script>", true), /not a citizen's address/);
  assert.deepEqual(await setStar(db, ALICE, BOB, false), { stars: [] });
});
