/**
 * The day's allowance for fees the town pays on citizens' behalf (migration 0012). The per-transaction ceiling
 * stops one expensive call; this stops many cheap ones. When the day's allowance is used up the sponsor pauses
 * until the day turns, and says so loudly in the log and on /health.
 */
import type { Config } from "./env";
import { currentCycle } from "./env";
import { type FeeBudget, FeeBudgetError } from "./sponsor";

export type FeeStatus = { cycle: number; spent: string; budget: string; sends: number; paused: boolean };

export async function feeStatus(cfg: Config, db: D1Database): Promise<FeeStatus> {
  const cycle = currentCycle(cfg);
  const row = await db.prepare("SELECT stroops, sends FROM fee_spend WHERE cycle = ?").bind(cycle).first<{ stroops: number; sends: number }>();
  const spent = BigInt(row?.stroops ?? 0);
  return { cycle, spent: spent.toString(), budget: cfg.feeBudgetStroops.toString(), sends: row?.sends ?? 0, paused: spent >= cfg.feeBudgetStroops };
}

export function feeBudget(cfg: Config, db: D1Database): FeeBudget {
  return {
    async open() {
      // If the count cannot be read (the database is briefly away), the town keeps paying: a broken counter must not close the town.
      const s = await feeStatus(cfg, db).catch((e) => {
        console.warn(`fee budget unreadable: ${(e as Error).message}`);
        return null;
      });
      if (!s?.paused) return;
      console.error(`ALERT fee budget used up for day ${s.cycle + 1}: ${s.spent} of ${s.budget} stroops over ${s.sends} transactions. Sponsoring is paused until the day turns.`);
      throw new FeeBudgetError();
    },
    async spent(stroops: bigint) {
      await db
        .prepare("INSERT INTO fee_spend (cycle, stroops, sends) VALUES (?, ?, 1) ON CONFLICT(cycle) DO UPDATE SET stroops = stroops + excluded.stroops, sends = sends + 1")
        .bind(currentCycle(cfg), Number(stroops))
        .run();
    },
  };
}
