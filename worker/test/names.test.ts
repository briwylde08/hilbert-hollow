/** Names stay out of the outside tools' prompts, and a citizen's public name gets the same check as a candidate's. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Env } from "../src/env";
import { saveLook } from "../src/index";
import { withoutNames } from "../src/policies";
import { ALICE, testDb } from "./d1";

test("a candidate's full name, or a part of it used as a name, is cut from an image or sound prompt", () => {
  assert.equal(withoutNames("A bronze statue of Gus Bramble holding a spade, green patina", ["Gus Bramble"]), "A bronze statue of holding a spade, green patina");
  assert.equal(withoutNames("Bramble's tiny brass bell, polished", ["Gus Bramble"]), "tiny brass bell, polished");
  assert.equal(withoutNames("a wooden sign shaped like GUS BRAMBLE.", ["Gus Bramble"]), "a wooden sign shaped like.");
  // Plain words, title words and words inside other words stay.
  assert.equal(withoutNames("a mayor's chain on a gusty bramble bush", ["Mayor Gus Bramble"]), "a mayor's chain on a gusty bramble bush");
  assert.equal(withoutNames("a red wheelbarrow", ["Al"]), "a red wheelbarrow");
  assert.equal(withoutNames("a lamp (Dr. Fig's)", ["Dr. Fig"]), "a lamp ()");
});

const look = { species: "human", base: 0, skin: "#aa8866", hair: "#222222", top: "#3355aa", bottom: "#444444" };
const env = {} as Env;

test("a new name on the register is checked; an unchanged one is not checked again", async () => {
  const db = testDb();
  let calls = 0;
  const refuse = async () => (calls++, { ok: false, reason: "Edmund will not write that name." });
  const fine = async () => (calls++, { ok: true, reason: "" });
  await assert.rejects(saveLook(env, db, { wallet: ALICE, name: "A Real Senator", look }, refuse), /will not write that name/);
  assert.equal((await db.prepare("SELECT name FROM citizens WHERE wallet = ?").bind(ALICE).first<{ name: string }>())?.name ?? null, null);
  await saveLook(env, db, { wallet: ALICE, name: "Pip", look }, fine);
  calls = 0;
  await saveLook(env, db, { wallet: ALICE, name: "Pip", look: { ...look, hair: "#993300" } }, refuse);
  assert.equal(calls, 0);
});
