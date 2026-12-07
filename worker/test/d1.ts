/**
 * A stand-in for D1 in tests: an in-memory SQLite database with the real migrations applied,
 * wearing just enough of D1's interface (prepare / bind / first / all / run / batch) for the register's queries.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Config } from "../src/env";

const MIGRATIONS = join(import.meta.dirname, "..", "migrations");

export function testDb(): D1Database {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync(MIGRATIONS).sort()) db.exec(readFileSync(join(MIGRATIONS, f), "utf8"));
  const prepare = (sql: string) => {
    let args: unknown[] = [];
    const st = {
      bind: (...a: unknown[]) => { args = a; return st; },
      // node:sqlite hands back rows with no prototype; D1 hands back plain objects.
      first: async () => { const row = db.prepare(sql).get(...(args as never[])); return row ? { ...row } : null; },
      all: async () => ({ results: db.prepare(sql).all(...(args as never[])).map((row) => ({ ...row })) }),
      run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...(args as never[])).changes) } }),
    };
    return st;
  };
  return { prepare, batch: async (sts: { run: () => Promise<unknown> }[]) => { for (const s of sts) await s.run(); } } as unknown as D1Database;
}

export const TOWN_HALL = "CA523UYE44DYA3OXPODQ2KLWDUNKV2HYZ6XCQHBWKHRJ733YZLVJ3NUO";
export const ALICE = "CABI4COFR4C4WES3QSZWLA6VK2KZ7SHS5QWSAAM7ZBOSRH3DY3RWGC4U";
export const BOB = "CDNMCO365WPJ6XFEAAFL4RXQWFFVIU7KR2BLVHM5VN5MSUEEAZYOGZOY";
export const CAROL = "CABCIJXS3KE62HOWZYRA7WMIDPKPOUAAF7DLP2C22PMCCHIPB5JNYZDE";
export const XLM = 10_000_000;

/** A town whose clock says it is the middle of cycle `nowCycle`: ten-minute cycles, twelve to a week. */
export function testConfig(nowCycle = 100, over: Partial<Config> = {}): Config {
  const cycleLen = 600;
  return {
    rpcUrl: "http://rpc.invalid",
    passphrase: "Test SDF Network ; September 2015",
    townHall: TOWN_HALL,
    nativeSac: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    allowedOrigins: new Set(),
    stipendStroops: BigInt(10 * XLM),
    maxFeeStroops: 50_000_000n,
    ministrySize: 100,
    ministries: 3,
    cycleStart: Math.floor(Date.now() / 1000) - nowCycle * cycleLen - cycleLen / 2,
    cycleLen,
    policyEvery: 36,
    weekEvery: 12,
    stipendMaxPerCycle: 500,
    accountWasmHash: "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
    feeBudgetStroops: 500_000_000n,
    lowBalanceStroops: 10_000_000_000n,
    ...over,
  };
}

let seq = 0;
/** An event id as the RPC writes it: "<ledger, transaction, operation>-<index>", zero-padded so it sorts as text. */
export const eventId = (ledger: number, tx: number, index = 1) => `${String((BigInt(ledger) << 32n) | (BigInt(tx) << 12n)).padStart(19, "0")}-${String(index).padStart(10, "0")}`;
/**
 * A counted donation as the indexer would file it. Later calls get later ledgers, unless `ledger` puts several in
 * the same one, where they keep the order they were made in.
 */
export async function donate(db: D1Database, cycle: number, citizen: string, politician: number, xlm: number, ledger?: number) {
  seq++;
  await db
    .prepare("INSERT INTO donate_events (id, tx_hash, ledger, cycle, citizen, politician, ministry, amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(eventId(ledger ?? 1000 + seq, seq), `tx${seq}`, ledger ?? 1000 + seq, cycle, citizen, politician, Math.floor(politician / 100), String(xlm * XLM))
    .run();
}

export async function seat(db: D1Database, cfg: Config, week: number, ministry: number, wallet: string) {
  const politician = ministry * cfg.ministrySize + 50 + (week % 10);
  await db
    .prepare("INSERT INTO seats (week, ministry, politician, wallet, name, platform, claimed_at, first_cycle, last_cycle) VALUES (?, ?, ?, ?, 'A Citizen', 'More pumpkins', ?, ?, ?)")
    .bind(week, ministry, politician, wallet, new Date().toISOString(), week * cfg.weekEvery, (week + 1) * cfg.weekEvery - 1)
    .run();
  return politician;
}
