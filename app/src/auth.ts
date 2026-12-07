/**
 * Signing in for writes. The Worker hands out a nonce; the wallet's passkey
 * signs it (a plain WebAuthn assertion, one prompt); the Worker checks the
 * signature against the key it reads from the wallet contract and returns a
 * bearer token good for the session. Writes carry the token. Coins never
 * move through any of this.
 */
import { BASE } from "./api";
import { savedSession } from "./chain";

const KEY = (wallet: string) => `townhall:token:${wallet}`;

const b64u = {
  decode: (s: string): Uint8Array<ArrayBuffer> => {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "="));
    const out = new Uint8Array(new ArrayBuffer(bin.length));
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  },
  encode: (b: ArrayBuffer | Uint8Array): string => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
};

let inFlight: Promise<string> | null = null;

/** Is there a saved sign-in for this wallet, so a signed request will not raise a passkey prompt? */
export function haveToken(wallet: string): boolean {
  try {
    const raw = localStorage.getItem(KEY(wallet));
    return !!raw && Date.parse((JSON.parse(raw) as { expires: string }).expires) - Date.now() > 60_000;
  } catch {
    return false;
  }
}

/** A bearer token for this wallet, prompting the passkey once if there is none yet. */
export async function sessionToken(wallet: string): Promise<string> {
  try {
    const raw = localStorage.getItem(KEY(wallet));
    if (raw) {
      const { token, expires } = JSON.parse(raw) as { token: string; expires: string };
      if (Date.parse(expires) - Date.now() > 60_000) return token;
    }
  } catch {
    /* fall through */
  }
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const saved = savedSession();
    if (!saved || saved.wallet !== wallet) throw new Error("no passkey on this device for that wallet");
    const n = (await (await fetch(`${BASE}/nonce?wallet=${wallet}`)).json()) as { nonce: string };
    const cred = (await navigator.credentials.get({
      publicKey: {
        challenge: b64u.decode(n.nonce),
        allowCredentials: [{ id: b64u.decode(saved.credentialId), type: "public-key" }],
        userVerification: "preferred",
        timeout: 60_000,
      },
    })) as PublicKeyCredential | null;
    if (!cred) throw new Error("passkey not confirmed");
    const r = cred.response as AuthenticatorAssertionResponse;
    const res = await fetch(`${BASE}/session`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        wallet,
        assertion: {
          credentialId: saved.credentialId,
          authenticatorData: b64u.encode(r.authenticatorData),
          clientDataJSON: b64u.encode(r.clientDataJSON),
          signature: b64u.encode(r.signature),
        },
      }),
    });
    const out = (await res.json()) as { success: boolean; token?: string; expires?: string; error?: string };
    if (!res.ok || !out.success || !out.token) throw new Error(out.error ?? "Edmund would not sign you in");
    localStorage.setItem(KEY(wallet), JSON.stringify({ token: out.token, expires: out.expires }));
    return out.token;
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

export function forgetToken(wallet: string) {
  localStorage.removeItem(KEY(wallet));
}
