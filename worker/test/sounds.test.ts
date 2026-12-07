/** Item sounds: which clips get made, and what bounds the spending. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Env } from "../src/env";
import { policiesForCycle } from "../src/policies";
import { generateSound, makeSounds, soundClip } from "../src/sounds";
import { testConfig, testDb } from "./d1";

const env = (over: Partial<Env> = {}) => ({ ELEVENLABS_API_KEY: "test-key", SOUND_MAX_PER_DAY: "3", ...over }) as Env;
const put = (db: D1Database, epoch: number, politician: number, prompt: string | null) =>
  db.prepare("INSERT INTO policies (epoch, politician, status, item_key, item_label, description, pitch, sound_prompt, created, updated) VALUES (?, ?, 'ready', 'k', 'a thing', 'd', 'p', ?, 't', 't')").bind(epoch, politician, prompt).run();
const clip = () => new Uint8Array(2000).fill(7);

test("only items whose writer described a noise get a clip, newest first, a few per run", async () => {
  const db = testDb();
  await put(db, 5, 1, null); // silent
  await put(db, 5, 202, "a V8 engine revving twice");
  await put(db, 6, 102, "a fountain splashing");
  await put(db, 7, 203, "a low electric hum");
  const asked: string[] = [];
  const make = async (p: string) => { asked.push(p); return clip(); };
  assert.equal(await makeSounds(env({ SOUND_MAX_PER_DAY: "10" }), db, make), 2);
  assert.deepEqual(asked, ["a low electric hum", "a fountain splashing"]);
  assert.equal(await makeSounds(env({ SOUND_MAX_PER_DAY: "10" }), db, make), 1);
  assert.equal(await makeSounds(env({ SOUND_MAX_PER_DAY: "10" }), db, make), 0); // nothing left waiting
  assert.equal((await soundClip(db, 5, 202))?.length, 2000);
  assert.equal(await soundClip(db, 5, 1), null);
});

test("no key, no clips; and the day's ceiling stops the spending", async () => {
  const db = testDb();
  for (let i = 0; i < 6; i++) await put(db, 10 + i, 202, `noise ${i}`);
  let calls = 0;
  const make = async () => { calls++; return clip(); };
  assert.equal(await makeSounds(env({ ELEVENLABS_API_KEY: undefined }), db, make), 0);
  assert.equal(calls, 0);
  assert.equal(await makeSounds(env(), db, make), 2);
  assert.equal(await makeSounds(env(), db, make), 1); // the ceiling is 3 a day
  assert.equal(await makeSounds(env(), db, make), 0);
  assert.equal(calls, 3);
});

test("a noise the generator keeps refusing is given up on after three tries", async () => {
  const db = testDb();
  await put(db, 5, 202, "something it will not make");
  let calls = 0;
  const make = async (): Promise<Uint8Array> => { calls++; throw new Error("refused"); };
  for (let i = 0; i < 5; i++) assert.equal(await makeSounds(env({ SOUND_MAX_PER_DAY: "50" }), db, make), 0);
  assert.equal(calls, 3);
});

test("the game is told where an item's own clip is, once there is one", async () => {
  const db = testDb();
  const cfg = testConfig(100);
  const { epoch } = await policiesForCycle(cfg, db, 90);
  await put(db, epoch, 202, "a V8 engine revving twice");
  assert.equal((await policiesForCycle(cfg, db, 90)).policies[0].soundClip, null);
  await makeSounds(env(), db, async () => clip());
  assert.equal((await policiesForCycle(cfg, db, 90)).policies[0].soundClip, `/policy-sound/${epoch}/202.mp3`);
});

test("the request to the generator carries the key and asks for a short clip; a bad answer is an error", async () => {
  let seen: { url: string; init: RequestInit } | null = null;
  const ok = (async (url: string, init: RequestInit) => { seen = { url, init }; return new Response(clip(), { status: 200 }); }) as unknown as typeof fetch;
  assert.equal((await generateSound(env(), "a horn", ok)).length, 2000);
  assert.match(seen!.url, /\/v1\/sound-generation\?output_format=mp3_44100_64$/);
  assert.equal((seen!.init.headers as Record<string, string>)["xi-api-key"], "test-key");
  const body = JSON.parse(seen!.init.body as string);
  assert.equal(body.duration_seconds, 2);
  assert.match(body.text, /^a horn/);
  const refused = (async () => new Response("no", { status: 401 })) as unknown as typeof fetch;
  await assert.rejects(generateSound(env(), "a horn", refused), /401/);
  const empty = (async () => new Response(new Uint8Array(10), { status: 200 })) as unknown as typeof fetch;
  await assert.rejects(generateSound(env(), "a horn", empty), /10 bytes/);
});
