/** Who may use operator-only routes, and what keys a citizen's sign-in token. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair } from "@stellar/stellar-sdk";
import type { Env } from "../src/env";
import { AuthError, isOperator, issueNonce, issueToken, verifyAssertion, walletFromRequest, type Assertion } from "../src/auth";
import type { Rpc } from "../src/rpc";
import { ALICE, testConfig, testDb } from "./d1";

const stellar = Keypair.random().secret();
const password = "a-long-password-that-moves-no-coins";
const asking = (headers: Record<string, string>) => new Request("https://town.invalid/seats/vacate", { method: "POST", headers });

test("operator-only routes open to their own password, and never to the operator's Stellar key", () => {
  const env = { TOWN_OPERATOR_SECRET: stellar, OPERATOR_API_TOKEN: password } as Env;
  assert.equal(isOperator(env, asking({ "x-operator": password })), true);
  assert.equal(isOperator(env, asking({ "x-operator": stellar })), false);
  assert.equal(isOperator(env, asking({ "x-operator": password.slice(0, -1) })), false);
  assert.equal(isOperator(env, asking({ "x-operator": `${password}x` })), false);
  assert.equal(isOperator(env, asking({})), false);
});

test("with no password set, or one too short to be a password, operator-only routes are closed to everyone", () => {
  assert.equal(isOperator({ TOWN_OPERATOR_SECRET: stellar } as Env, asking({ "x-operator": stellar })), false);
  assert.equal(isOperator({ TOWN_OPERATOR_SECRET: stellar } as Env, asking({ "x-operator": "" })), false);
  assert.equal(isOperator({ TOWN_OPERATOR_SECRET: stellar, OPERATOR_API_TOKEN: "short" } as Env, asking({ "x-operator": "short" })), false);
});

test("a sign-in token is good under the secret that made it and no other", async () => {
  const signedIn = (env: Env, token: string) => walletFromRequest(env, asking({ authorization: `Bearer ${token}` }));
  const env = { TOWN_OPERATOR_SECRET: stellar, SESSION_SECRET: "its-own-secret-for-sessions-32-chars-long" } as Env;
  const token = (await issueToken(env, ALICE)).token;
  assert.equal(await signedIn(env, token), ALICE);
  assert.equal(await signedIn({ ...env, SESSION_SECRET: "another-secret-for-sessions-32-chars-long" }, token), null);
  // Changing the operator's Stellar key does not touch sign-ins.
  assert.equal(await signedIn({ ...env, TOWN_OPERATOR_SECRET: Keypair.random().secret() }, token), ALICE);
});

test("without a session secret of its own, nobody can sign in: tokens never fall back to the operator's key", async () => {
  await assert.rejects(issueToken({ TOWN_OPERATOR_SECRET: stellar } as Env, ALICE), AuthError);
  await assert.rejects(issueToken({ TOWN_OPERATOR_SECRET: stellar, SESSION_SECRET: "too-short" } as Env, ALICE), AuthError);
});

// ---- Passkey assertions ----

const ORIGIN = "https://town.example";
const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const sha256 = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest("SHA-256", b));

/** Raw r||s → DER, as a browser's authenticator returns it. */
function rawToDer(raw: Uint8Array): Uint8Array {
  const int = (v: Uint8Array) => {
    let i = 0;
    while (i < v.length - 1 && v[i] === 0) i++;
    v = v.subarray(i);
    return v[0] & 0x80 ? [0x02, v.length + 1, 0, ...v] : [0x02, v.length, ...v];
  };
  const body = [...int(raw.subarray(0, 32)), ...int(raw.subarray(32))];
  return new Uint8Array([0x30, body.length, ...body]);
}

/** A passkey, a wallet that lists it (in the key cache), and a way to sign one of the wallet's nonces. */
async function setUp(opts: { fetched?: string } = {}) {
  const db = testDb();
  const cfg = testConfig(100, { allowedOrigins: new Set([ORIGIN]) });
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const credentialId = b64u(crypto.getRandomValues(new Uint8Array(20)));
  await db.prepare("INSERT INTO wallet_keys (wallet, credential_id, public_key, fetched) VALUES (?, ?, ?, ?)")
    .bind(ALICE, credentialId, b64u(pub), opts.fetched ?? new Date().toISOString()).run();
  const rpc = { simulate: async () => { throw new Error("the wallet contract was asked"); } } as unknown as Rpc;
  const sign = async (over: { origin?: string; rpId?: string; flags?: number; credentialId?: string } = {}): Promise<Assertion> => {
    const { nonce } = await issueNonce(db, ALICE);
    const clientDataJSON = new TextEncoder().encode(JSON.stringify({ type: "webauthn.get", challenge: nonce, origin: over.origin ?? ORIGIN }));
    const authData = new Uint8Array([...(await sha256(new TextEncoder().encode(over.rpId ?? new URL(ORIGIN).hostname))), over.flags ?? 0x05, 0, 0, 0, 1]);
    const msg = new Uint8Array([...authData, ...(await sha256(clientDataJSON))]);
    const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, msg));
    return { credentialId: over.credentialId ?? credentialId, authenticatorData: b64u(authData), clientDataJSON: b64u(clientDataJSON), signature: b64u(rawToDer(sig)) };
  };
  return { db, cfg, rpc, sign, credentialId };
}

test("a passkey signature made on the town's page, for its site, with the person present, signs in", async () => {
  const { db, cfg, rpc, sign } = await setUp();
  await verifyAssertion(cfg, rpc, db, ALICE, await sign());
});

test("a passkey signature made on another page is refused", async () => {
  const { db, cfg, rpc, sign } = await setUp();
  await assert.rejects(verifyAssertion(cfg, rpc, db, ALICE, await sign({ origin: "https://elsewhere.example" })), /this town's page/);
});

test("a passkey signature for another site is refused", async () => {
  const { db, cfg, rpc, sign } = await setUp();
  await assert.rejects(verifyAssertion(cfg, rpc, db, ALICE, await sign({ rpId: "elsewhere.example" })), /another site/);
});

test("a passkey signature without the person-present flag is refused", async () => {
  const { db, cfg, rpc, sign } = await setUp();
  await assert.rejects(verifyAssertion(cfg, rpc, db, ALICE, await sign({ flags: 0x04 })), /were there/);
});

test("a credential id too short to be one is refused before any lookup", async () => {
  const { db, cfg, rpc, sign } = await setUp();
  await assert.rejects(verifyAssertion(cfg, rpc, db, ALICE, await sign({ credentialId: b64u(new Uint8Array(4)) })), /credential id/);
});

test("a cached passkey is read from the wallet again once it is old, so a removed passkey stops working", async () => {
  const { db, cfg, rpc, sign } = await setUp({ fetched: new Date(Date.now() - 60 * 60_000).toISOString() });
  await assert.rejects(verifyAssertion(cfg, rpc, db, ALICE, await sign()), /wallet contract was asked/);
});
