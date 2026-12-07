/** The notice board: what the town's register (the Worker) knows. */
import { KIT } from "./config";

export const BASE = KIT.relayerUrl;

export type CycleInfo = { cycle: number; closesAt: string; secondsLeft: number; cycleLen: number; budget: string };
export type Standing = { politician: number; total: string; backers: number };
export type SeatView = {
  week: number; ministry: number; politician: number; wallet: string; name: string; platform: string; claimedAt: string; active: boolean;
  landmark: { label: string; description: string; sprite: string | null } | null; payout: { hash: string; amount: string } | null;
  look?: unknown; wins?: number; chest?: string;
};
export type Receipt = {
  hash: string;
  transfers: { sender: string; politician: number | null; amount: string; kind: string; ledger: number; ledger_closed_at: string }[];
  donates: { cycle: number; citizen: string; politician: number; ministry: number; amount: string; ledger: number }[];
};
/** One payment into the Town Hall as the register filed it: a lectern donation, a direct W payment ("steps"), or a plain one. */
export type LedgerEntry = { tx_hash: string; ledger: number; ledger_closed_at: string; sender: string; politician: number | null; amount: string; kind: "donate" | "steps" | "plain" | string; cycle: number | null; ministry: number | null };
export type Standings = CycleInfo & {
  ministries: Record<string, Standing[]>;
  steps: { politician: number; total: string; payments: number }[];
  selfGifts?: { politician: number; total: string; payments: number }[];
  potSeenByIndexer: string;
};
export type Donation = {
  cycle: number;
  ministry: number;
  politician: number;
  total: string;
  status: "open" | "pending" | "won" | "lost" | "self";
};
export type WeekRecord = { week: number; champion: number; status: "open" | "pending" | "won" | "lost"; winner: number | null };
/** A prize bought the day after its race (shared/shop.ts). */
export type Purchase = { cycle: number; ministry: number; politician: number; hash: string };
/** A citizen candidate this record names, with the days the seat covered; `removed` when the operator took it away. */
export type NamedSeat = SeatView & { firstCycle: number; lastCycle: number; removed: boolean };
export type CitizenHistory = { wallet: string; cycle: number; donations: Donation[]; purchases?: Purchase[]; named?: NamedSeat[]; weeks?: WeekRecord[]; seats?: SeatView[]; minister?: { ministry: number; politician: number } | null; everWon?: boolean };
export type Finalist = { politician: number; role: "champion" | "wildcard"; ministry?: number; wins: number; chest: string; champions: number };
export type WeekStandings = {
  week: number; firstCycle: number; lastCycle: number; finalists: Finalist[]; winner: number | null;
  byChest: Record<string, string>; byChampions: Record<string, number>; weekEvery: number; closesAt: string; secondsLeft: number; winnerBy: "champions" | "chest";
};
export type WeekReveal = { week: number; firstCycle: number; lastCycle: number; closedAt: string; finalists: Finalist[]; winner: number | null; byChest: Record<string, string>; byChampions: Record<string, number> };
export type Policy = {
  politician: number;
  status: "drawing" | "ready";
  item: { key: string; label: string; description: string } | null;
  pitch: string | null;
  /** Worker path of the 32x32 PNG, or null while drawing / if drawing failed. */
  sprite: string | null;
  /** The noise it makes when tried (shared/sounds.ts), or null for a silent item. */
  sound?: import("../../shared/sounds").ItemSound | null;
  /** Worker path of the item's own MP3, once it is made, or null. */
  soundClip?: string | null;
};
/** One card on the request board in the square. */
export type RequestView = { id: number; text: string; by: string; mine: boolean; seconds: number; seconded: boolean; day: number; created: string };
export type PoliciesResponse = { cycle: number; epoch: number; policies: Policy[] };
export type RollEntry = { wallet: string; name: string; look: import("./look").Look | null; lastSeen: string | null; since: string; hasPlot: boolean; office: { ministry: number; politician: number } | null };
export type LookRecord = { wallet: string; name: string | null; look: import("./look").Look | null };

import { plain } from "./esc";

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) throw new Error(`notice board ${path}: HTTP ${res.status}`);
  return plain((await res.json()) as T);
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const out = plain((await res.json()) as T & { success?: boolean; error?: string });
  if (!res.ok || out.success === false) throw new Error(out.error ?? `registrar ${path}: HTTP ${res.status}`);
  return out;
}

/** A write the Worker only accepts from the wallet's passkey: carries the session token, signing in once if needed. */
async function signedPost<T>(path: string, wallet: string, body: unknown): Promise<T> {
  const { sessionToken, forgetToken } = await import("./auth");
  const send = async (token: string) =>
    fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  let res = await send(await sessionToken(wallet));
  if (res.status === 401) {
    forgetToken(wallet); // stale token: sign in again, once
    res = await send(await sessionToken(wallet));
  }
  const out = plain((await res.json()) as T & { success?: boolean; error?: string });
  if (!res.ok || out.success === false) throw new Error(out.error ?? `registrar ${path}: HTTP ${res.status}`);
  return out;
}

export const api = {
  plot: (wallet: string) => get<{ wallet: string; plot: import("../../shared/plot").PlotRecord | null }>(`/plot/${wallet}`),
  savePlot: (wallet: string, plot: import("../../shared/plot").PlotRecord) => signedPost<{ success: boolean; plot: import("../../shared/plot").PlotRecord }>("/plot", wallet, { wallet, plot }),
  look: (wallet: string) => get<LookRecord>(`/look/${wallet}`),
  saveLook: (wallet: string, look: import("./look").Look, name: string) => signedPost<LookRecord>("/look", wallet, { wallet, look, name }),
  cycle: () => get<CycleInfo>("/cycle"),
  standings: (cycle?: number) => get<Standings>(cycle == null ? "/standings" : `/standings?cycle=${cycle}`),
  /** `here` marks the citizen as in town now: pass it only for the signed-in wallet's own refresh. */
  citizen: (wallet: string, here = false) => get<CitizenHistory>(`/citizen/${wallet}${here ? "?here=1" : ""}`),
  roll: () => get<{ citizens: RollEntry[] }>("/roll"),
  /** Star or unstar a citizen (or, with no `star`, just read your stars). Answers with all of them. */
  requests: (wallet?: string | null) => get<{ requests: RequestView[] }>(`/requests${wallet ? `?wallet=${wallet}` : ""}`),
  postRequest: (wallet: string, text: string) => signedPost<{ success: boolean; id: number }>("/requests", wallet, { wallet, text }),
  secondRequest: (wallet: string, id: number, on: boolean) => signedPost<{ success: boolean; seconds: number; seconded: boolean }>("/requests/second", wallet, { wallet, id, on }),
  removeRequest: (wallet: string, id: number) => signedPost<{ success: boolean }>("/requests/remove", wallet, { wallet, id }),
  stars: (wallet: string, star?: string, on?: boolean) => signedPost<{ success: boolean; stars: string[] }>("/stars", wallet, { wallet, star, on }),
  indexNow: () => get<{ ok: boolean }>("/index-now"),
  receipt: (hash: string) => get<Receipt>(`/receipt/${hash}`),
  ledger: (limit = 40) => get<{ entries: LedgerEntry[] }>(`/ledger?limit=${limit}`),
  week: () => get<WeekStandings>("/week"),
  weeks: () => get<{ weeks: WeekReveal[] }>("/weeks"),
  seats: () => get<{ week: number; seats: SeatView[] }>("/seats"),
  claimSeat: (wallet: string, ministry: number, name: string, platform: string) => signedPost<{ success: boolean; seat: SeatView }>("/seats/claim", wallet, { wallet, ministry, name, platform }),
  results: (cycle?: number) => get<{ results: { cycle: number; ministry: number; politician: number | null; total: string; closed_at: string }[] }>(cycle == null ? "/results" : `/results?cycle=${cycle}`),
  policies: (cycle: number) => get<PoliciesResponse>(`/policies?cycle=${cycle}`),
};
