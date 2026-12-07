/**
 * The Friday general election, as a reveal of the week's record.
 *
 * A week is WEEK_EVERY cycles. Nothing new happens on chain: every daily gift
 * already landed in a politician's war chest (the sum of their donate receipts
 * that week). At the close of a week the Worker tallies the receipts it has
 * already indexed:
 *   - each ministry's champion: most daily cycles won that week
 *     (ties: larger chest, then lower id);
 *   - four wildcards: the largest chests among the remaining six;
 *   - each player's champion: who they gave the most to that week
 *     (ties: the one they backed first);
 *   - the winner among the seven, by WINNER_BY (see below).
 * Backers whose champion won get the Friday prize on their plot; everyone
 * else who gave that week gets a campaign ribbon. Mechanics untouched.
 */
import type { Config } from "./env";
import { currentCycle } from "./env";
import content from "../../content/politicians.json";

/** How the general is decided among the seven finalists. */
export const WINNER_BY: "champions" | "chest" = "chest"; // most XLM by the end of the week wins

export type Finalist = { politician: number; role: "champion" | "wildcard"; ministry?: number; wins: number; chest: string; champions: number };
export type WeekTally = {
  week: number;
  firstCycle: number;
  lastCycle: number;
  finalists: Finalist[];
  winner: number | null;
  byChest: Record<number, string>;
  byChampions: Record<number, number>;
  /** wallet → champion politician (whoever they gave most to that week) */
  champions: Record<string, number>;
};

export const weekOf = (cfg: Config, cycle: number) => Math.floor(cycle / cfg.weekEvery);
export const weekRange = (cfg: Config, week: number) => ({ first: week * cfg.weekEvery, last: (week + 1) * cfg.weekEvery - 1 });
/** Seconds until the current week closes. */
export function weekCloseTime(cfg: Config, week: number): number {
  return cfg.cycleStart + (week + 1) * cfg.weekEvery * cfg.cycleLen;
}

const ministryOfPolitician = (id: number) => content.politicians.find((p) => p.id === id)?.ministry ?? Math.floor(id / 100);

/** Tally a week from the register. Works for a closed week or the live one. */
export async function tallyWeek(cfg: Config, db: D1Database, week: number): Promise<WeekTally> {
  const { first, last } = weekRange(cfg, week);
  const chestRows = await db
    .prepare("SELECT politician, SUM(CAST(amount AS INTEGER)) AS total FROM counted_donations WHERE cycle BETWEEN ? AND ? GROUP BY politician")
    .bind(first, last)
    .all<{ politician: number; total: number }>();
  const byChest: Record<number, string> = {};
  const chest = (id: number) => BigInt(byChest[id] ?? "0");
  for (const r of chestRows.results) byChest[r.politician] = String(r.total);

  const winRows = await db
    .prepare("SELECT ministry, politician, COUNT(*) AS wins FROM results WHERE cycle BETWEEN ? AND ? AND politician IS NOT NULL GROUP BY ministry, politician")
    .bind(first, last)
    .all<{ ministry: number; politician: number; wins: number }>();
  const wins: Record<number, number> = {};
  for (const r of winRows.results) wins[r.politician] = r.wins;

  // Each player's champion: most XLM given that week, ties to the one backed first (by event id, the chain's own order).
  const perPlayer = await db
    .prepare(
      `SELECT citizen, politician, SUM(CAST(amount AS INTEGER)) AS total, MIN(id) AS first_event
       FROM counted_donations WHERE cycle BETWEEN ? AND ? GROUP BY citizen, politician`
    )
    .bind(first, last)
    .all<{ citizen: string; politician: number; total: number; first_event: string }>();
  const best = new Map<string, { politician: number; total: number; first: string }>();
  for (const r of perPlayer.results) {
    const cur = best.get(r.citizen);
    if (!cur || r.total > cur.total || (r.total === cur.total && r.first_event < cur.first)) best.set(r.citizen, { politician: r.politician, total: r.total, first: r.first_event });
  }
  const champions: Record<string, number> = {};
  const byChampions: Record<number, number> = {};
  for (const [wallet, b] of best) {
    champions[wallet] = b.politician;
    byChampions[b.politician] = (byChampions[b.politician] ?? 0) + 1;
  }

  // Finalists: a champion per ministry (most cycle wins; ties larger chest, lower id), then four wildcards by chest.
  // The people's seats of this week run alongside the nine. A seat the operator removed does not stand.
  const seatRows = await db
    .prepare(
      `SELECT s.ministry, s.politician,
              (SELECT COUNT(*) FROM results r WHERE r.politician = s.politician AND r.cycle BETWEEN COALESCE(s.term_cycle, s.first_cycle) AND s.last_cycle) AS wins
       FROM seats s WHERE s.week = ? AND s.vacated_at IS NULL`
    )
    .bind(week)
    .all<{ ministry: number; politician: number; wins: number }>();
  // A candidate's day wins are the ones since they claimed: a number someone else held earlier in the week brings none with it.
  for (const s of seatRows.results) {
    if (s.wins > 0) wins[s.politician] = s.wins;
    else delete wins[s.politician];
  }
  const field: { id: number; ministry: number }[] = [...content.politicians.map((p) => ({ id: p.id, ministry: p.ministry })), ...seatRows.results.map((s) => ({ id: s.politician, ministry: s.ministry }))];
  const finalists: Finalist[] = [];
  const taken = new Set<number>();
  for (let m = 0; m < cfg.ministries; m++) {
    const cands = field.filter((p) => p.ministry === m && (wins[p.id] ?? 0) > 0);
    cands.sort((a, b) => (wins[b.id] ?? 0) - (wins[a.id] ?? 0) || Number(chest(b.id) - chest(a.id)) || a.id - b.id);
    const c = cands[0];
    if (c) {
      finalists.push({ politician: c.id, role: "champion", ministry: m, wins: wins[c.id] ?? 0, chest: byChest[c.id] ?? "0", champions: byChampions[c.id] ?? 0 });
      taken.add(c.id);
    }
  }
  const rest = field.filter((p) => !taken.has(p.id) && chest(p.id) > 0n);
  rest.sort((a, b) => Number(chest(b.id) - chest(a.id)) || (wins[b.id] ?? 0) - (wins[a.id] ?? 0) || a.id - b.id);
  for (const p of rest.slice(0, 4)) finalists.push({ politician: p.id, role: "wildcard", ministry: ministryOfPolitician(p.id), wins: wins[p.id] ?? 0, chest: byChest[p.id] ?? "0", champions: byChampions[p.id] ?? 0 });

  // The winner among the seven.
  let winner: number | null = null;
  if (finalists.length) {
    const sorted = [...finalists].sort((a, b) =>
      WINNER_BY === "champions"
        ? b.champions - a.champions || Number(BigInt(b.chest) - BigInt(a.chest)) || a.politician - b.politician
        : Number(BigInt(b.chest) - BigInt(a.chest)) || b.champions - a.champions || a.politician - b.politician
    );
    winner = sorted[0].politician;
  }
  return { week, firstCycle: first, lastCycle: last, finalists, winner, byChest, byChampions, champions };
}

/** Write the reveal for every fully closed week that has no row yet. With `through`, a week waits until the register has read to its end. */
export async function closeWeeks(cfg: Config, db: D1Database, pay?: (week: number) => Promise<unknown>, through?: number): Promise<number> {
  const nowWeek = weekOf(cfg, currentCycle(cfg));
  const first = await db.prepare("SELECT MIN(cycle) AS c FROM donate_events").first<{ c: number | null }>();
  if (first?.c == null) return 0;
  const lastClosed = await db.prepare("SELECT MAX(week) AS w FROM weeks").first<{ w: number | null }>();
  const start = lastClosed?.w != null ? lastClosed.w + 1 : weekOf(cfg, first.c);
  let n = 0;
  for (let week = start; week < nowWeek; week++) {
    if (through != null && weekCloseTime(cfg, week) > through) break; // the register has not read to the end of this week yet
    const t = await tallyWeek(cfg, db, week);
    await db
      .prepare("INSERT OR IGNORE INTO weeks (week, first_cycle, last_cycle, closed_at, finalists, winner, by_chest, by_champions) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(week, t.firstCycle, t.lastCycle, new Date().toISOString(), JSON.stringify(t.finalists), t.winner, JSON.stringify(t.byChest), JSON.stringify(t.byChampions))
      .run();
    if (pay) await pay(week).catch(() => {}); // the candidates' chests go home; failures retry on the next tick
    n++;
  }
  return n;
}

export type WeekRow = { week: number; first_cycle: number; last_cycle: number; closed_at: string; finalists: string; winner: number | null; by_chest: string; by_champions: string };

/** Recent closed weeks, newest first, with the JSON opened. */
export async function recentWeeks(db: D1Database, limit = 8) {
  const rows = await db.prepare("SELECT * FROM weeks ORDER BY week DESC LIMIT ?").bind(limit).all<WeekRow>();
  return rows.results.map((r) => ({
    week: r.week,
    firstCycle: r.first_cycle,
    lastCycle: r.last_cycle,
    closedAt: r.closed_at,
    finalists: JSON.parse(r.finalists) as Finalist[],
    winner: r.winner,
    byChest: JSON.parse(r.by_chest) as Record<string, string>,
    byChampions: JSON.parse(r.by_champions) as Record<string, number>,
  }));
}

/** The live week: standings so far and when it closes. */
export async function currentWeek(cfg: Config, db: D1Database) {
  const cycle = currentCycle(cfg);
  const week = weekOf(cfg, cycle);
  const t = await tallyWeek(cfg, db, week);
  const closesAt = weekCloseTime(cfg, week);
  const { champions, ...pub } = t;
  void champions; // per-player champions are not published in bulk; ask /citizen for your own
  return { ...pub, weekEvery: cfg.weekEvery, closesAt: new Date(closesAt * 1000).toISOString(), secondsLeft: Math.max(0, closesAt - Math.floor(Date.now() / 1000)), winnerBy: WINNER_BY };
}

/**
 * A citizen's Friday record: for the live week their champion; for each closed week they gave in, champion + won/lost.
 * The champion is who they gave most to, ties to the one backed first, except that in a decided week a tie that
 * includes the winner goes to the winner.
 */
export async function citizenWeeks(cfg: Config, db: D1Database, wallet: string) {
  const rows = await db
    .prepare(
      `SELECT (cycle / CAST(? AS INTEGER)) AS week, politician, SUM(CAST(amount AS INTEGER)) AS total, MIN(id) AS first_event
       FROM counted_donations WHERE citizen = ? GROUP BY week, politician`
    )
    .bind(cfg.weekEvery, wallet)
    .all<{ week: number; politician: number; total: number; first_event: string }>();
  const best = new Map<number, { politician: number; total: number; first: string }>();
  for (const r of rows.results) {
    const cur = best.get(r.week);
    if (!cur || r.total > cur.total || (r.total === cur.total && r.first_event < cur.first)) best.set(r.week, { politician: r.politician, total: r.total, first: r.first_event });
  }
  const closed = await db.prepare("SELECT week, winner FROM weeks").all<{ week: number; winner: number | null }>();
  const winners = new Map(closed.results.map((w) => [w.week, w.winner]));
  // Once a week is decided, a citizen who gave the winner as much as they gave anyone backed the winner: a tie for
  // their largest gift is not lost to whoever they happened to back first.
  for (const r of rows.results) {
    const cur = best.get(r.week);
    if (cur && r.total === cur.total && winners.get(r.week) === r.politician) best.set(r.week, { politician: r.politician, total: r.total, first: r.first_event });
  }
  const nowWeek = weekOf(cfg, currentCycle(cfg));
  return [...best.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([week, b]) => ({
      week,
      champion: b.politician,
      status: week >= nowWeek ? ("open" as const) : !winners.has(week) ? ("pending" as const) : winners.get(week) === b.politician ? ("won" as const) : ("lost" as const),
      winner: winners.get(week) ?? null,
    }));
}
