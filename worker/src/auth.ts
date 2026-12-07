/**
 * Signed writes. A citizen proves they hold the wallet by signing a nonce
 * with the wallet's passkey (a plain WebAuthn assertion). The Worker checks
 * the signature against the passkey public key it reads from the smart
 * wallet contract itself (context rule 0, the admin signers), then issues a
 * short-lived bearer token so later writes in the session do not prompt.
 * Nothing here can move coins; it only says who is asking.
 */
import { Account, Operation, TransactionBuilder, nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
import type { Config, Env } from "./env";
import { Rpc } from "./rpc";

const READ_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const NONCE_TTL_MS = 5 * 60_000;
/** How long a passkey read from a wallet contract is trusted before it is read again (a removed passkey stops working after this). */
const KEY_TTL_MS = 10 * 60_000;
/** The shortest credential id accepted. WebAuthn ids are at least 16 bytes; a shorter one could match the tail of another. */
const MIN_CREDENTIAL_BYTES = 16;
const TOKEN_TTL_MS = 7 * 24 * 3600_000; // a week: the token only lets a wallet save its own name, look, plot and seat, so arranging the plot does not keep asking for the passkey

export type Assertion = { credentialId: string; authenticatorData: string; clientDataJSON: string; signature: string };

const b64u = {
  decode: (s: string): Uint8Array => {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "="));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  },
  encode: (b: Uint8Array): string => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
};
const bytesEqual = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

export async function issueNonce(db: D1Database, wallet: string): Promise<{ nonce: string; expires: string }> {
  if (!/^C[A-Z2-7]{55}$/.test(wallet)) throw new Error("that is not a wallet address");
  const nonce = b64u.encode(crypto.getRandomValues(new Uint8Array(32)));
  const expires = new Date(Date.now() + NONCE_TTL_MS).toISOString();
  await db.prepare("DELETE FROM nonces WHERE expires < ?").bind(new Date().toISOString()).run();
  await db.prepare("INSERT INTO nonces (nonce, wallet, expires) VALUES (?, ?, ?)").bind(nonce, wallet, expires).run();
  return { nonce, expires };
}

/** The passkey public key for (wallet, credentialId), from the wallet contract's admin context rule, cached. */
async function passkeyFor(cfg: Config, rpc: Rpc, db: D1Database, wallet: string, credentialId: string): Promise<Uint8Array> {
  const wanted = b64u.decode(credentialId);
  if (wanted.length < MIN_CREDENTIAL_BYTES) throw new Error("that is not a passkey credential id");
  const cached = await db.prepare("SELECT public_key, fetched FROM wallet_keys WHERE wallet = ? AND credential_id = ?").bind(wallet, credentialId).first<{ public_key: string; fetched: string }>();
  if (cached && Date.now() - Date.parse(cached.fetched) < KEY_TTL_MS) return new Uint8Array(b64u.decode(cached.public_key));
  const tx = new TransactionBuilder(new Account(READ_ACCOUNT, "0"), { fee: "100", networkPassphrase: cfg.passphrase })
    .addOperation(Operation.invokeContractFunction({ contract: wallet, function: "get_context_rule", args: [nativeToScVal(0, { type: "u32" })] }))
    .setTimeout(30)
    .build();
  const sim = await rpc.simulate(tx);
  if (!("result" in sim) || !sim.result) throw new Error("could not read the wallet's signers");
  const rule = scValToNative(sim.result.retval) as { signers?: unknown[] };
  for (const s of rule.signers ?? []) {
    // An enum comes back as ["External", verifier, keyData] or { tag, values }.
    const arr = Array.isArray(s) ? s : (s as { tag?: string; values?: unknown[] }).values ? [(s as { tag: string }).tag, ...((s as { values: unknown[] }).values)] : null;
    if (!arr || arr[0] !== "External") continue;
    const keyData = new Uint8Array(arr[2] as ArrayLike<number>);
    // Key data is the 65-byte public key followed by the whole credential id: match all of it, not a suffix.
    if (keyData.length !== 65 + wanted.length) continue;
    if (!bytesEqual(keyData.subarray(65), wanted)) continue;
    const pub = keyData.subarray(0, 65);
    await db.prepare("INSERT OR REPLACE INTO wallet_keys (wallet, credential_id, public_key, fetched) VALUES (?, ?, ?, ?)").bind(wallet, credentialId, b64u.encode(pub), new Date().toISOString()).run();
    return new Uint8Array(pub);
  }
  // Not (or no longer) a signer: forget any copy kept from before.
  await db.prepare("DELETE FROM wallet_keys WHERE wallet = ? AND credential_id = ?").bind(wallet, credentialId).run();
  throw new Error("that passkey is not a signer of that wallet");
}

/** DER ECDSA signature → raw r||s (64 bytes) for WebCrypto. */
function derToRaw(der: Uint8Array): Uint8Array {
  if (der[0] !== 0x30) throw new Error("bad signature");
  let i = 2;
  const read = () => {
    if (der[i++] !== 0x02) throw new Error("bad signature");
    const len = der[i++];
    let v = der.subarray(i, i + len);
    i += len;
    while (v.length > 32 && v[0] === 0) v = v.subarray(1);
    const out = new Uint8Array(32);
    out.set(v, 32 - v.length);
    return out;
  };
  const r = read(), s = read();
  const raw = new Uint8Array(64);
  raw.set(r, 0);
  raw.set(s, 32);
  return raw;
}

/** Check a WebAuthn assertion over one of this wallet's nonces. Consumes the nonce. */
export async function verifyAssertion(cfg: Config, rpc: Rpc, db: D1Database, wallet: string, a: Assertion): Promise<void> {
  const clientData = JSON.parse(new TextDecoder().decode(b64u.decode(a.clientDataJSON))) as { type?: string; challenge?: string; origin?: string };
  if (clientData.type !== "webauthn.get") throw new Error("not a WebAuthn assertion");
  // The passkey must have been used on the town's own page, for the town's own site, with the person present.
  const origin = clientData.origin ?? "";
  if (!cfg.allowedOrigins.has(origin)) throw new Error("that passkey was not used on this town's page");
  const authData = b64u.decode(a.authenticatorData);
  if (authData.length < 37) throw new Error("bad authenticator data");
  const rpIdHash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(new URL(origin).hostname)));
  if (!bytesEqual(authData.subarray(0, 32), rpIdHash)) throw new Error("that passkey belongs to another site");
  if ((authData[32] & 0x01) === 0) throw new Error("the passkey did not confirm you were there");
  const challenge = clientData.challenge ?? "";
  const row = await db.prepare("SELECT wallet, expires FROM nonces WHERE nonce = ?").bind(challenge).first<{ wallet: string; expires: string }>();
  await db.prepare("DELETE FROM nonces WHERE nonce = ?").bind(challenge).run();
  if (!row || row.wallet !== wallet) throw new Error("that nonce was not issued for this wallet");
  if (Date.parse(row.expires) < Date.now()) throw new Error("that nonce has expired; try again");
  const pub = await passkeyFor(cfg, rpc, db, wallet, a.credentialId);
  const key = await crypto.subtle.importKey("raw", pub, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", b64u.decode(a.clientDataJSON)));
  const signed = new Uint8Array(authData.length + hash.length);
  signed.set(authData, 0);
  signed.set(hash, authData.length);
  const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, derToRaw(b64u.decode(a.signature)), signed);
  if (!ok) throw new Error("the passkey signature does not check out");
}

async function hmacKey(env: Env) {
  // Sign-in tokens have their own secret, never the operator's Stellar key, so either can be changed alone.
  // Without one, nobody can sign in (and nothing that needs signing in works) rather than falling back.
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) throw new AuthError("sign-in is not set up on this town (SESSION_SECRET)");
  const secret = new TextEncoder().encode(`townhall-session-v2:${env.SESSION_SECRET}`);
  const raw = await crypto.subtle.digest("SHA-256", secret);
  return crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

/** A bearer token: wallet.expiry.signature. Stateless; SESSION_SECRET keys it. */
export async function issueToken(env: Env, wallet: string): Promise<{ token: string; expires: string }> {
  const exp = Date.now() + TOKEN_TTL_MS;
  const payload = `${wallet}.${exp}`;
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(env), new TextEncoder().encode(payload));
  return { token: `${payload}.${b64u.encode(new Uint8Array(sig))}`, expires: new Date(exp).toISOString() };
}

/** The wallet a request is signed in as, or null. */
export async function walletFromRequest(env: Env, req: Request): Promise<string | null> {
  const h = req.headers.get("authorization") ?? "";
  const m = h.match(/^Bearer (C[A-Z2-7]{55})\.(\d+)\.([A-Za-z0-9_-]+)$/);
  if (!m) return null;
  const [, wallet, exp, sig] = m;
  if (Number(exp) < Date.now()) return null;
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(env), b64u.decode(sig), new TextEncoder().encode(`${wallet}.${exp}`));
  return ok ? wallet : null;
}

/** Throw unless the request is signed in as `wallet`. */
export async function requireWallet(env: Env, req: Request, wallet: string): Promise<void> {
  const signed = await walletFromRequest(env, req);
  if (!signed) throw new AuthError("sign in with your passkey first");
  if (signed !== wallet) throw new AuthError("that is not your wallet");
}

export class AuthError extends Error {}

/** Which wallets this request may write for, and who the operator is (for the vacate route). */
export function isOperator(env: Env, req: Request): boolean {
  // The password is its own secret. The operator's Stellar key holds the treasury and pays the fees; it is never
  // sent over HTTP and is not accepted here. With no password configured, operator-only routes stay closed.
  const want = env.OPERATOR_API_TOKEN ?? "";
  if (want.length < 16) return false;
  return sameText(req.headers.get("x-operator") ?? "", want);
}

/** Compare two strings in time that does not depend on where they first differ. */
function sameText(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < y.length; i++) diff |= (x[i] ?? 0) ^ y[i];
  return diff === 0;
}
