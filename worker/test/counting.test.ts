/** The register's arithmetic: who wins a cycle, who wins the week, and what a candidate's chest is. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Env } from "../src/env";
import { closeCycles } from "../src/indexer";
import { SeatError, claimSeat, earlierLandmarks, listSeats, seatChest, vacateSeat } from "../src/seats";
import { citizenWeeks, closeWeeks, tallyWeek } from "../src/weeks";
import { landmarkAsk, policiesForCycle, recentItems, saysVote, withoutVote } from "../src/policies";
import { ALICE, BOB, CAROL, XLM, donate, seat, testConfig, testDb } from "./d1";

const winnerOf = async (db: D1Database, cycle: number, ministry: number) =>
  (await db.prepare("SELECT politician, total FROM results WHERE cycle = ? AND ministry = ?").bind(cycle, ministry).first<{ politician: number | null; total: string }>())!;

test("a gift to a number nobody holds cannot win a day; a removed seat cannot either", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  const week = Math.floor(99 / cfg.weekEvery);
  await donate(db, 99, ALICE, 77, 9); // no politician and no seat has this number
  await donate(db, 99, BOB, 1, 2);
  const seated = await seat(db, cfg, week, 1, CAROL);
  await donate(db, 99, ALICE, seated, 5);
  await donate(db, 99, BOB, 101, 1);
  await db.prepare("UPDATE seats SET vacated_at = ? WHERE week = ? AND ministry = 1").bind(new Date().toISOString(), week).run();
  await closeCycles(cfg, db);
  assert.deepEqual(await winnerOf(db, 99, 0), { politician: 1, total: String(2 * XLM) });
  assert.deepEqual(await winnerOf(db, 99, 1), { politician: 101, total: String(1 * XLM) });
});

test("claims made at the same moment: one wallet gets one seat, and one seat goes to one wallet", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  const env = {} as Env; // no model configured: names pass, the landmark is left for later
  const claim = (wallet: string, ministry: number) => claimSeat(env, cfg, db, wallet, ministry, "A Citizen", "More pumpkins for all");
  // One wallet, two ministries at once.
  const twice = await Promise.allSettled([claim(ALICE, 0), claim(ALICE, 1)]);
  assert.equal(twice.filter((r) => r.status === "fulfilled").length, 1);
  const refused = twice.find((r) => r.status === "rejected") as PromiseRejectedResult;
  assert.ok(refused.reason instanceof SeatError);
  assert.match(refused.reason.message, /you already hold the seat in/);
  // Two wallets, the same seat at once.
  const race = await Promise.allSettled([claim(BOB, 2), claim(CAROL, 2)]);
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  const lost = race.find((r) => r.status === "rejected") as PromiseRejectedResult;
  assert.ok(lost.reason instanceof SeatError);
  assert.match(lost.reason.message, /someone claimed that seat first/);
  const seats = await db.prepare("SELECT COUNT(*) AS n FROM seats").first<{ n: number }>();
  assert.equal(seats!.n, 2);
});

test("a cycle goes to the biggest total in each ministry, and an empty ministry has no winner", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  await donate(db, 99, ALICE, 1, 3);
  await donate(db, 99, BOB, 2, 2);
  await donate(db, 99, CAROL, 2, 2); // 2 overtakes 1 with two smaller gifts
  await donate(db, 99, ALICE, 101, 1);
  await closeCycles(cfg, db);
  assert.deepEqual(await winnerOf(db, 99, 0), { politician: 2, total: String(4 * XLM) });
  assert.deepEqual(await winnerOf(db, 99, 1), { politician: 101, total: String(1 * XLM) });
  assert.deepEqual(await winnerOf(db, 99, 2), { politician: null, total: "0" });
});

test("a tied cycle goes to whoever reached the total first", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  await donate(db, 99, ALICE, 3, 5); // first to 5
  await donate(db, 99, BOB, 1, 5);
  await closeCycles(cfg, db);
  assert.equal((await winnerOf(db, 99, 0)).politician, 3);
});

test("the open cycle is not closed, and a closed cycle is never rewritten", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  await donate(db, 99, ALICE, 1, 1);
  await donate(db, 100, ALICE, 2, 9); // still open
  await closeCycles(cfg, db);
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM results WHERE cycle = 100").first<{ n: number }>().then((r) => r!.n), 0);
  await donate(db, 99, BOB, 2, 50); // a late arrival after the close
  await closeCycles(cfg, db);
  assert.equal((await winnerOf(db, 99, 0)).politician, 1);
});

test("a candidate's gifts to their own seat are not counted, in the cycle or in their chest", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  const week = 7; // cycles 84 to 95
  const id = await seat(db, cfg, week, 0, ALICE);
  await donate(db, 90, ALICE, id, 8); // to herself
  await donate(db, 90, BOB, id, 2);
  await donate(db, 90, CAROL, 1, 3);
  await closeCycles(cfg, db);
  assert.deepEqual(await winnerOf(db, 90, 0), { politician: 1, total: String(3 * XLM) });
  assert.equal(await seatChest(db, { politician: id, first_cycle: 84, last_cycle: 95 }), BigInt(2 * XLM));
});

test("the general election: a champion per ministry, wildcards by chest, and the biggest chest wins", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  // Week 7 is cycles 84 to 95.
  await donate(db, 84, ALICE, 1, 2); // 1 wins cycle 84 in ministry 0
  await donate(db, 85, ALICE, 1, 2); // and 85
  await donate(db, 86, BOB, 2, 9); // 2 wins only cycle 86, with the bigger chest
  await donate(db, 84, CAROL, 101, 1); // 101 wins ministry 1
  await donate(db, 83, BOB, 3, 99); // the week before: not this week's business
  await closeCycles(cfg, db);
  const t = await tallyWeek(cfg, db, 7);
  assert.deepEqual(t.finalists.map((f) => [f.politician, f.role]), [[1, "champion"], [101, "champion"], [2, "wildcard"]]);
  assert.equal(t.finalists[0].wins, 2);
  assert.equal(t.winner, 2); // most XLM, though 1 won more cycles
  assert.equal(t.byChest[2], String(9 * XLM));
  assert.deepEqual(t.champions, { [ALICE]: 1, [BOB]: 2, [CAROL]: 101 });
});

test("a citizen's champion is whoever they gave the most to; a tie goes to the one they backed first", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  await donate(db, 84, ALICE, 201, 3);
  await donate(db, 85, ALICE, 1, 2);
  await donate(db, 86, ALICE, 1, 2); // 4 to politician 1 beats 3 to 201
  await donate(db, 84, BOB, 102, 5);
  await donate(db, 85, BOB, 3, 5); // tie: 102 was first
  const t = await tallyWeek(cfg, db, 7);
  assert.equal(t.champions[ALICE], 1);
  assert.equal(t.champions[BOB], 102);
});

test("a week is closed once, only when it is over, and the record is kept", async () => {
  const db = testDb();
  const cfg = testConfig(100); // week 8 is open
  await donate(db, 90, ALICE, 1, 4);
  await donate(db, 97, ALICE, 2, 9);
  await closeCycles(cfg, db);
  assert.equal(await closeWeeks(cfg, db), 1);
  assert.equal(await closeWeeks(cfg, db), 0);
  const rows = await db.prepare("SELECT week, winner FROM weeks").all<{ week: number; winner: number }>();
  assert.deepEqual(rows.results, [{ week: 7, winner: 1 }]);
});

test("a seat the operator removed does not stand in the general election, however much it was given", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  const id = await seat(db, cfg, 7, 0, ALICE); // week 7, ministry 0
  await donate(db, 84, BOB, id, 9); // the candidate has the biggest chest of the week
  await donate(db, 84, CAROL, 101, 1);
  await closeCycles(cfg, db);
  assert.equal((await tallyWeek(cfg, db, 7)).winner, id);
  await vacateSeat(db, 7, 0);
  const t = await tallyWeek(cfg, db, 7);
  assert.deepEqual(t.finalists.map((f) => f.politician), [101]);
  assert.equal(t.winner, 101);
});

test("a candidate who claims midweek gets only what was given after the claim", async () => {
  const db = testDb();
  const env = {} as Env;
  const id = 57; // ministry 0, week 7 (cycles 84 to 95)
  await donate(db, 90, CAROL, id, 4); // sent to the number before anyone held it
  const claimed = await claimSeat(env, testConfig(90), db, ALICE, 0, "A Citizen", "More pumpkins for all");
  assert.equal(claimed.politician, id);
  await donate(db, 90, BOB, id, 2); // given to the candidate
  const cfg = testConfig(100);
  await closeCycles(cfg, db);
  assert.deepEqual(await winnerOf(db, 90, 0), { politician: id, total: String(2 * XLM) });
  assert.equal(await seatChest(db, { politician: id, first_cycle: 84, last_cycle: 95 }), BigInt(2 * XLM));
  assert.equal((await tallyWeek(cfg, db, 7)).byChest[id], String(2 * XLM));
});

test("the chain's own ledger marks where a term starts, when it can be asked", async () => {
  const db = testDb();
  await donate(db, 90, CAROL, 57, 4); // ledger 1000-and-something
  await claimSeat({} as Env, testConfig(90), db, ALICE, 0, "A Citizen", "More pumpkins for all", async () => 5);
  // The chain says the claim came at ledger 5, so the gift (a later ledger) is the candidate's.
  assert.equal(await seatChest(db, { politician: 57, first_cycle: 84, last_cycle: 95 }), BigInt(4 * XLM));
});

test("a seat taken over after a removal starts clean: no chest and no day wins from the earlier holder", async () => {
  const db = testDb();
  const env = {} as Env;
  const id = await seat(db, testConfig(85), 7, 0, ALICE);
  await donate(db, 84, BOB, id, 5);
  await closeCycles(testConfig(85), db); // Alice's seat wins day 84
  assert.equal((await winnerOf(db, 84, 0)).politician, id);
  await vacateSeat(db, 7, 0);
  await claimSeat(env, testConfig(90), db, CAROL, 0, "A Citizen", "Fewer pumpkins, better ones");
  await donate(db, 90, BOB, id, 1);
  const cfg = testConfig(100);
  await closeCycles(cfg, db);
  assert.equal(await seatChest(db, { politician: id, first_cycle: 84, last_cycle: 95 }), BigInt(1 * XLM));
  const t = await tallyWeek(cfg, db, 7);
  assert.equal(t.byChest[id], String(1 * XLM));
  assert.equal(t.finalists.find((f) => f.politician === id)?.wins, 1);
  const listed = (await listSeats(testConfig(90), db)).seats.find((s) => s.politician === id);
  assert.equal(listed?.wallet, CAROL);
  assert.equal(listed?.wins, 1);
});

test("gifts in the same ledger keep their order: the day's tie and the week's champion go to the earlier one", async () => {
  const db = testDb();
  const cfg = testConfig(100); // week 7 is cycles 84 to 95
  // One ledger, three gifts, in this order.
  await donate(db, 90, ALICE, 103, 1, 5000);
  await donate(db, 90, BOB, 101, 1, 5000);
  await donate(db, 90, ALICE, 1, 1, 5000);
  await closeCycles(cfg, db);
  assert.equal((await winnerOf(db, 90, 1)).politician, 103); // 103 reached 1 XLM before 101 did
  assert.equal((await tallyWeek(cfg, db, 7)).champions[ALICE], 103); // Alice backed 103 before she backed 1
  assert.equal((await citizenWeeks(cfg, db, ALICE)).find((w) => w.week === 7)?.champion, 103);
});

test("a citizen who gave the week's winner as much as anyone backed the winner, whoever they backed first", async () => {
  const db = testDb();
  const cfg = testConfig(100); // week 7 is cycles 84 to 95
  await donate(db, 88, ALICE, 1, 10); // Alice backs 1 first
  await donate(db, 89, ALICE, 202, 10); // then gives 202 the same
  await donate(db, 89, BOB, 202, 10);
  await donate(db, 88, CAROL, 1, 10); // Carol gave the winner less than her largest
  await donate(db, 89, CAROL, 202, 4);
  // While the week is open, the champion is the one backed first.
  assert.equal((await tallyWeek(cfg, db, 7)).champions[ALICE], 1);
  await closeCycles(cfg, db);
  assert.equal(await closeWeeks(cfg, db), 1);
  const mine = async (w: string) => (await citizenWeeks(cfg, db, w)).find((x) => x.week === 7)!;
  assert.equal((await mine(BOB)).status, "won");
  assert.deepEqual([(await mine(ALICE)).champion, (await mine(ALICE)).status], [202, "won"]);
  assert.deepEqual([(await mine(CAROL)).champion, (await mine(CAROL)).status], [1, "lost"]);
});

test("the town has donations, not votes: a line that says otherwise is caught and trimmed", () => {
  assert.equal(saysVote("A fine oak.", "Please vote for me."), true);
  assert.equal(saysVote("A devoted gardener pivots the hedge."), false); // 'devoted' and 'pivots' are not votes
  assert.equal(withoutVote("An enormous wild oak. Bri says, \"That's my whole platform, and please vote.\""), "An enormous wild oak.");
  assert.equal(withoutVote("Vote early and often."), "back early and often.");
  assert.equal(withoutVote("Nothing to see."), "Nothing to see.");
});

test("a citizen who runs again is asked for a new landmark, told what they had before", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  const week = Math.floor(100 / cfg.weekEvery);
  await seat(db, cfg, week - 2, 0, ALICE);
  await seat(db, cfg, week - 1, 1, ALICE);
  await seat(db, cfg, week - 1, 2, BOB);
  await db.prepare("UPDATE seats SET landmark_label = 'The First Oak', landmark_description = 'An oak.' WHERE week = ?").bind(week - 2).run();
  await db.prepare("UPDATE seats SET landmark_label = 'The Second Pond' WHERE week = ? AND wallet = ?").bind(week - 1, ALICE).run();
  await db.prepare("UPDATE seats SET landmark_label = 'Not Hers' WHERE wallet = ?").bind(BOB).run();
  const earlier = await earlierLandmarks(db, ALICE, week);
  assert.deepEqual(earlier, ["The Second Pond", "The First Oak: An oak."]);
  assert.deepEqual(await earlierLandmarks(db, ALICE, week - 2), []); // nothing before the first term
  const profile = { id: 50, ministry: 0, name: "Alice" } as never;
  assert.match(landmarkAsk(profile, earlier), /run for office before[\s\S]*The Second Pond[\s\S]*The First Oak/);
  assert.doesNotMatch(landmarkAsk(profile), /before/);
});

test("a returning candidate's earlier items count as already given, whatever number their new seat has", async () => {
  const db = testDb();
  const cfg = testConfig(100); // week 7 is days 84 to 95, week 8 is days 96 to 107
  const before = await seat(db, cfg, 7, 2, ALICE);
  const other = await seat(db, cfg, 7, 1, BOB);
  await db.prepare("UPDATE seats SET politician = ? WHERE week = 7 AND ministry = 2").bind(before + 3).run(); // last week she held another number
  const now = await seat(db, cfg, 8, 2, ALICE);
  assert.notEqual(before + 3, now);
  const put = (epoch: number, politician: number, label: string) =>
    db.prepare("INSERT INTO policies (epoch, politician, status, item_label, created, updated) VALUES (?, ?, 'ready', ?, 't', 't')").bind(epoch, politician, label).run();
  await put(90, before + 3, "a sequin-covered mechanical bull");
  await put(96, now, "a glitter geode hot tub");
  await put(90, other, "a private jet");
  await put(40, now, "something from whoever held this number long ago");
  await put(90, 202, "a jet ski");
  assert.deepEqual(await recentItems(db, now, 97), ["a glitter geode hot tub", "a sequin-covered mechanical bull"]);
  assert.deepEqual(await recentItems(db, 202, 97), ["a jet ski"]); // a politician is still followed by number
});

test("an item's noise reaches the game only when it is one of the known sounds", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  const { epoch } = await policiesForCycle(cfg, db, 90);
  const put = (politician: number, sound: string | null) =>
    db.prepare("INSERT INTO policies (epoch, politician, status, item_key, item_label, description, pitch, sound, created, updated) VALUES (?, ?, 'ready', 'k', 'a thing', 'd', 'p', ?, 't', 't')").bind(epoch, politician, sound).run();
  await put(202, "rev");
  await put(1, null); // silent, like most
  await put(2, "kazoo"); // not a sound the game has
  const out = await policiesForCycle(cfg, db, 90);
  assert.deepEqual(out.policies.map((p) => [p.politician, p.sound]), [[1, null], [2, null], [202, "rev"]]);
});
