/**
 * The town roll: every citizen who has chosen a name, with their look, when they were last in town and whether
 * they are running for office this week. Public, like the plots it leads to. It shows only what a citizen chose to
 * put on the register (a name, a character); wallets are already public on the chain.
 *
 * Stars are a citizen's own marks on the roll. One-way and private to the wallet that made them.
 */
import type { Config } from "./env";
import { currentCycle } from "./env";
import { weekOf } from "./weeks";

const WALLET = /^C[A-Z2-7]{55}$/;
const SEEN_EVERY_MS = 5 * 60_000;
const MAX_ROLL = 300;
const MAX_STARS = 200;

export type RollEntry = { wallet: string; name: string; look: unknown | null; lastSeen: string | null; since: string; hasPlot: boolean; office: { ministry: number; politician: number } | null };

export async function roll(cfg: Config, db: D1Database): Promise<{ citizens: RollEntry[] }> {
  const week = weekOf(cfg, currentCycle(cfg));
  const rows = await db
    .prepare(
      `SELECT c.wallet, c.name, c.look, c.last_seen, c.first_seen, c.plot IS NOT NULL AS has_plot, s.ministry, s.politician
       FROM citizens c LEFT JOIN seats s ON s.wallet = c.wallet AND s.week = ? AND s.vacated_at IS NULL
       WHERE c.name IS NOT NULL AND c.name != '' AND c.verified_at IS NOT NULL
       ORDER BY c.last_seen DESC LIMIT ?`
    )
    .bind(week, MAX_ROLL)
    .all<{ wallet: string; name: string; look: string | null; last_seen: string | null; first_seen: string; has_plot: number; ministry: number | null; politician: number | null }>();
  return {
    citizens: rows.results.map((r) => ({
      wallet: r.wallet,
      name: r.name,
      look: r.look ? JSON.parse(r.look) : null,
      lastSeen: r.last_seen,
      since: r.first_seen,
      hasPlot: !!r.has_plot,
      office: r.ministry != null && r.politician != null ? { ministry: r.ministry, politician: r.politician } : null,
    })),
  };
}

/** Note that a citizen is in town now. Written at most every few minutes; a wallet the register has never met is left alone. */
export async function seen(db: D1Database, wallet: string): Promise<void> {
  if (!WALLET.test(wallet)) return;
  const now = Date.now();
  await db
    .prepare("UPDATE citizens SET last_seen = ? WHERE wallet = ? AND (last_seen IS NULL OR last_seen < ?)")
    .bind(new Date(now).toISOString(), wallet, new Date(now - SEEN_EVERY_MS).toISOString())
    .run();
}

export async function starsOf(db: D1Database, wallet: string): Promise<string[]> {
  const rows = await db.prepare("SELECT starred FROM stars WHERE wallet = ? ORDER BY created").bind(wallet).all<{ starred: string }>();
  return rows.results.map((r) => r.starred);
}

/** Star or unstar a citizen, and answer with the wallet's stars. With no `star`, only reads them. The caller has checked the signature. */
export async function setStar(db: D1Database, wallet: string, star: unknown, on: unknown): Promise<{ stars: string[] }> {
  if (star != null) {
    const whom = String(star);
    if (!WALLET.test(whom)) throw new Error("that is not a citizen's address");
    if (whom === wallet) throw new Error("you cannot star yourself");
    if (on === false) {
      await db.prepare("DELETE FROM stars WHERE wallet = ? AND starred = ?").bind(wallet, whom).run();
    } else {
      const known = await db.prepare("SELECT 1 AS ok FROM citizens WHERE wallet = ? AND name IS NOT NULL").bind(whom).first<{ ok: number }>();
      if (!known) throw new Error("that citizen is not on the roll");
      const have = await db.prepare("SELECT COUNT(*) AS n FROM stars WHERE wallet = ?").bind(wallet).first<{ n: number }>();
      if ((have?.n ?? 0) >= MAX_STARS) throw new Error(`you can star up to ${MAX_STARS} citizens`);
      await db.prepare("INSERT OR IGNORE INTO stars (wallet, starred, created) VALUES (?, ?, ?)").bind(wallet, whom, new Date().toISOString()).run();
    }
  }
  return { stars: await starsOf(db, wallet) };
}
