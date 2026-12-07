/**
 * The counter for missed prizes (shared/shop.ts has the numbering). The register decides what a payment bought by
 * reading the transfer itself: who paid, how much, the number on the address, and the day its ledger closed.
 * Nothing here moves a coin or touches a race.
 */
import content from "../../content/politicians.json";
import { SHOP_BASE, shopItem } from "../../shared/shop";
import type { Config } from "./env";
import { currentCycle } from "./env";

export type Purchase = { cycle: number; ministry: number; politician: number; hash: string };

/**
 * The prizes this wallet has bought. A payment buys a prize when it is at least a day's stipend, it reached the
 * ledger on the day after that prize's race, and the politician was standing that day. A payment that misses any
 * of these stays in the treasury and buys nothing, like any other coin left on the steps.
 */
export async function purchases(cfg: Config, db: D1Database, wallet: string): Promise<Purchase[]> {
  const rows = await db
    .prepare("SELECT politician AS number, amount, ledger_closed_at, tx_hash FROM transfers WHERE sender = ? AND kind = 'steps' AND politician >= ? ORDER BY id")
    .bind(wallet, SHOP_BASE)
    .all<{ number: number; amount: string; ledger_closed_at: string; tx_hash: string }>();
  const out: Purchase[] = [];
  for (const r of rows.results) {
    const item = shopItem(r.number);
    if (!item || BigInt(r.amount) < cfg.stipendStroops) continue;
    const paidAt = Math.floor(Date.parse(r.ledger_closed_at) / 1000);
    if (!Number.isFinite(paidAt) || paidAt < cfg.cycleStart || currentCycle(cfg, paidAt) !== item.cycle + 1) continue;
    if (out.some((p) => p.cycle === item.cycle && p.politician === item.politician)) continue;
    if (!(await stood(db, item.cycle, item.politician))) continue;
    out.push({ cycle: item.cycle, ministry: Math.floor(item.politician / cfg.ministrySize), politician: item.politician, hash: r.tx_hash });
  }
  return out;
}

/** Was this politician in a race that day: one of the town's own, or a citizen holding a seat by then. */
async function stood(db: D1Database, cycle: number, politician: number): Promise<boolean> {
  if (content.politicians.some((p) => p.id === politician)) return true;
  const seat = await db
    .prepare("SELECT 1 AS ok FROM seats WHERE politician = ? AND vacated_at IS NULL AND ? BETWEEN COALESCE(term_cycle, first_cycle) AND last_cycle")
    .bind(politician, cycle)
    .first<{ ok: number }>();
  return !!seat;
}
