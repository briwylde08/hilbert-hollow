/**
 * The request board in the square (migration 0013): citizens write what they would like the town to do next,
 * and second the requests they agree with. Everything on it was typed by a stranger and is shown to everyone,
 * so each request passes the same check as a name or a platform before it is kept, the board shows only the
 * names citizens registered (already checked), and a request can be taken down by its author or the operator.
 */
import type { Config, Env } from "./env";
import { currentCycle } from "./env";
import { moderate } from "./policies";

const WALLET = /^C[A-Z2-7]{55}$/;
export const REQUEST_MIN = 8, REQUEST_MAX = 200;
/** How many requests one citizen may post in a day, and how many the board shows. */
export const REQUESTS_PER_DAY = 3, BOARD_SIZE = 100;

export class RequestError extends Error {}
export type RequestView = { id: number; text: string; by: string; mine: boolean; seconds: number; seconded: boolean; day: number; created: string };

/** The board: most seconded first, then newest. `wallet` marks which are the reader's own and which they have seconded. */
export async function listRequests(db: D1Database, wallet: string | null): Promise<{ requests: RequestView[] }> {
  const me = wallet && WALLET.test(wallet) ? wallet : "";
  const rows = await db
    .prepare(
      `SELECT r.id, r.text, r.wallet, r.cycle, r.created, c.name,
              (SELECT COUNT(*) FROM request_seconds s WHERE s.request_id = r.id) AS seconds,
              EXISTS (SELECT 1 FROM request_seconds s WHERE s.request_id = r.id AND s.wallet = ?) AS seconded
       FROM requests r LEFT JOIN citizens c ON c.wallet = r.wallet
       WHERE r.removed_at IS NULL ORDER BY seconds DESC, r.id DESC LIMIT ?`
    )
    .bind(me, BOARD_SIZE)
    .all<{ id: number; text: string; wallet: string; cycle: number; created: string; name: string | null; seconds: number; seconded: number }>();
  return {
    requests: rows.results.map((r) => ({ id: r.id, text: r.text, by: r.name || "a citizen", mine: r.wallet === me, seconds: r.seconds, seconded: !!r.seconded, day: r.cycle + 1, created: r.created })),
  };
}

/** Pin a request to the board. The caller has checked the signature. `check` is the text filter (the model's, unless a test supplies its own). */
export async function postRequest(env: Env, cfg: Config, db: D1Database, wallet: string, raw: unknown, check: typeof moderate = moderate): Promise<{ id: number }> {
  if (!WALLET.test(wallet)) throw new RequestError("that is not a wallet address");
  const text = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (text.length < REQUEST_MIN) throw new RequestError("A request needs a few more words.");
  if (text.length > REQUEST_MAX) throw new RequestError(`A request fits on one card: ${REQUEST_MAX} characters at most.`);
  if (/[<>]/.test(text)) throw new RequestError("A request cannot contain < or >.");
  const cycle = currentCycle(cfg);
  const today = await db.prepare("SELECT COUNT(*) AS n FROM requests WHERE wallet = ? AND cycle = ?").bind(wallet, cycle).first<{ n: number }>();
  if ((today?.n ?? 0) >= REQUESTS_PER_DAY) throw new RequestError(`The board takes ${REQUESTS_PER_DAY} requests a day from each citizen. Come back after the day closes.`);
  const same = await db.prepare("SELECT 1 AS ok FROM requests WHERE wallet = ? AND text = ? AND removed_at IS NULL").bind(wallet, text).first<{ ok: number }>();
  if (same) throw new RequestError("You have already pinned that one.");
  const verdict = await check(env, "request", text);
  if (!verdict.ok) throw new RequestError(verdict.reason || "Edmund will not pin that to the board. Try another.");
  const put = await db.prepare("INSERT INTO requests (wallet, text, cycle, created) VALUES (?, ?, ?, ?) RETURNING id").bind(wallet, text, cycle, new Date().toISOString()).first<{ id: number }>();
  return { id: put?.id ?? 0 };
}

/** Second a request, or take the second back. Nobody seconds their own: writing it already said so. */
export async function secondRequest(db: D1Database, wallet: string, id: number, on: boolean): Promise<{ seconds: number; seconded: boolean }> {
  if (!WALLET.test(wallet)) throw new RequestError("that is not a wallet address");
  const r = await db.prepare("SELECT wallet FROM requests WHERE id = ? AND removed_at IS NULL").bind(id).first<{ wallet: string }>();
  if (!r) throw new RequestError("That request is no longer on the board.");
  if (r.wallet === wallet) throw new RequestError("That one is yours already.");
  if (on) await db.prepare("INSERT OR IGNORE INTO request_seconds (request_id, wallet, created) VALUES (?, ?, ?)").bind(id, wallet, new Date().toISOString()).run();
  else await db.prepare("DELETE FROM request_seconds WHERE request_id = ? AND wallet = ?").bind(id, wallet).run();
  const n = await db.prepare("SELECT COUNT(*) AS n FROM request_seconds WHERE request_id = ?").bind(id).first<{ n: number }>();
  return { seconds: n?.n ?? 0, seconded: on };
}

/** Take a request down: its author may, and so may the operator (`wallet` null). */
export async function removeRequest(db: D1Database, id: number, wallet: string | null): Promise<boolean> {
  const done = wallet
    ? await db.prepare("UPDATE requests SET removed_at = ? WHERE id = ? AND wallet = ? AND removed_at IS NULL").bind(new Date().toISOString(), id, wallet).run()
    : await db.prepare("UPDATE requests SET removed_at = ? WHERE id = ? AND removed_at IS NULL").bind(new Date().toISOString(), id).run();
  return done.meta.changes > 0;
}
