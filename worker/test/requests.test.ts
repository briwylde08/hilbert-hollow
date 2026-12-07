/** The request board: what a citizen may pin, who may second it, and who may take it down. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Env } from "../src/env";
import { listRequests, postRequest, removeRequest, secondRequest } from "../src/requests";
import { ALICE, BOB, CAROL, testConfig, testDb } from "./d1";

const env = {} as Env;
const fine = async () => ({ ok: true, reason: "" });
const refuse = async () => ({ ok: false, reason: "Edmund will not pin that." });
const named = (db: D1Database, wallet: string, name: string) => db.prepare("INSERT INTO citizens (wallet, first_seen, name) VALUES (?, '2026-01-01', ?)").bind(wallet, name).run();

test("a request is pinned under the citizen's registered name, and the board marks which are the reader's own", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  await named(db, ALICE, "alice");
  await postRequest(env, cfg, db, ALICE, "  Let us see   other citizens in the square  ", fine);
  await postRequest(env, cfg, db, BOB, "A bench by the fountain", fine);
  const asAlice = (await listRequests(db, ALICE)).requests;
  assert.deepEqual(asAlice.map((r) => [r.text, r.by, r.mine, r.seconds, r.day]), [
    ["A bench by the fountain", "a citizen", false, 0, 101],
    ["Let us see other citizens in the square", "alice", true, 0, 101],
  ]);
  assert.equal((await listRequests(db, null)).requests.every((r) => !r.mine && !r.seconded), true);
});

test("what the filter refuses never reaches the board, and neither does anything too short, too long or with markup", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  await assert.rejects(postRequest(env, cfg, db, ALICE, "something unkind about a neighbour", refuse), /will not pin that/);
  await assert.rejects(postRequest(env, cfg, db, ALICE, "more", fine), /few more words/);
  await assert.rejects(postRequest(env, cfg, db, ALICE, "x".repeat(201), fine), /200 characters/);
  await assert.rejects(postRequest(env, cfg, db, ALICE, "a <b>bold</b> request", fine), /< or >/);
  await assert.rejects(postRequest(env, cfg, db, "GABC", "a perfectly good request", fine), /not a wallet/);
  assert.deepEqual((await listRequests(db, null)).requests, []);
});

test("a citizen may pin three requests a day, not the same one twice, and three more the next day", async () => {
  const db = testDb();
  const today = testConfig(100);
  await postRequest(env, today, db, ALICE, "request number one", fine);
  await assert.rejects(postRequest(env, today, db, ALICE, "request number one", fine), /already pinned/);
  await postRequest(env, today, db, ALICE, "request number two", fine);
  await postRequest(env, today, db, ALICE, "request number three", fine);
  await assert.rejects(postRequest(env, today, db, ALICE, "request number four", fine), /3 requests a day/);
  await postRequest(env, testConfig(101), db, ALICE, "request number four", fine);
  assert.equal((await listRequests(db, null)).requests.length, 4);
});

test("others second a request once each and may take it back; the most seconded rise to the top; nobody seconds their own", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  const first = (await postRequest(env, cfg, db, ALICE, "the first request", fine)).id;
  const second = (await postRequest(env, cfg, db, ALICE, "the second request", fine)).id;
  await secondRequest(db, BOB, first, true);
  await secondRequest(db, BOB, first, true);
  assert.deepEqual(await secondRequest(db, CAROL, first, true), { seconds: 2, seconded: true });
  await assert.rejects(secondRequest(db, ALICE, first, true), /yours already/);
  assert.deepEqual((await listRequests(db, BOB)).requests.map((r) => [r.id, r.seconds, r.seconded]), [[first, 2, true], [second, 0, false]]);
  assert.deepEqual(await secondRequest(db, BOB, first, false), { seconds: 1, seconded: false });
  await assert.rejects(secondRequest(db, BOB, 999, true), /no longer on the board/);
});

test("a request comes down for its author or the operator, and for nobody else", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  const a = (await postRequest(env, cfg, db, ALICE, "the first request", fine)).id;
  const b = (await postRequest(env, cfg, db, ALICE, "the second request", fine)).id;
  assert.equal(await removeRequest(db, a, BOB), false);
  assert.equal(await removeRequest(db, a, ALICE), true);
  assert.equal(await removeRequest(db, b, null), true); // the operator
  assert.deepEqual((await listRequests(db, null)).requests, []);
  await assert.rejects(secondRequest(db, BOB, a, true), /no longer on the board/);
});
