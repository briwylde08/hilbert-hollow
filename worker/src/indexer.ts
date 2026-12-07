/**
 * The register. Reads the chain's public record and keeps the books.
 *
 * Two event streams, both from RPC `getEvents`:
 *  - SAC `transfer` events whose `to` is the Town Hall: every coin that came
 *    in, with `to_muxed_id` when it was addressed to a politician.
 *  - The Town Hall's own `donate` receipts: proof a payment came through the
 *    front door (budget and lock-in enforced).
 *
 * A transfer with a matching receipt in the same transaction counts for the
 * race. A transfer with an id but no receipt is an uncounted payment: in the
 * treasury, not in the race. A transfer with no id at all is "plain".
 */
import { Address, scValToNative, xdr } from "@stellar/stellar-sdk";
import { type Config, currentCycle, ministryOf } from "./env";
import { closeWeeks } from "./weeks";
import content from "../../content/politicians.json";
import type { RawEvent, Rpc } from "./rpc";

const LOOKBACK_LEDGERS = 20_000; // first run only; RPC retains roughly 7 days
const PAGE = 100;

type TransferRow = {
  id: string;
  tx_hash: string;
  ledger: number;
  ledger_closed_at: string;
  sender: string;
  politician: number | null;
  amount: string;
};

type DonateRow = {
  id: string;
  tx_hash: string;
  ledger: number;
  cycle: number;
  citizen: string;
  politician: number;
  ministry: number;
  amount: string;
};

export async function runIndexer(cfg: Config, rpc: Pick<Rpc, "getLatestLedger" | "getEvents">, db: D1Database, settle?: () => Promise<unknown>): Promise<{ transfers: number; donates: number }> {
  const head = await rpc.getLatestLedger();
  const latest = head.sequence;
  const donates = await pullDonateEvents(cfg, rpc, db, latest);
  const transfers = await pullTransferEvents(cfg, rpc, db, latest);
  await reclassify(db);
  // A day is closed only once every ledger of that day has been read. See readThrough.
  const through = donates.caughtUp && transfers.caughtUp ? await readThrough(db, head) : await readThrough(db, null);
  await closeCycles(cfg, db, through);
  await closeWeeks(cfg, db, undefined, through); // the Friday reveal, once a week has fully closed
  if (settle) await settle().catch(() => {}); // candidates' chests paid out for every closed week still owed
  return { transfers: transfers.n, donates: donates.n };
}

/**
 * The time (unix seconds) up to which the register has certainly read every event: the close time of a ledger that
 * both event cursors have reached. The contract puts a donation in a day by its ledger's close time, so a day whose
 * end is at or before this moment has no receipt still to come.
 *
 * The cron fires on the minute, the same instant a day turns, and the RPC may not be serving the day's last ledgers
 * yet. So the answer comes from the chain's own clock, never the Worker's: this run's head when the cursors have
 * reached it, otherwise the head the previous run saw. Pass null for `head` when this run did not catch up.
 */
async function readThrough(db: D1Database, head: { sequence: number; closeTime?: string | number } | null): Promise<number> {
  const [hall, sac, prev] = await Promise.all([cursor(db, "hall"), cursor(db, "sac"), cursor(db, "head")]);
  const reached = Math.min(hall?.ledger ?? 0, sac?.ledger ?? 0);
  const headTime = head ? Number(head.closeTime ?? Math.floor(Date.now() / 1000) - 60) : NaN; // an RPC with no close time: allow a minute
  let through = 0;
  if (prev && reached >= prev.ledger) through = Number(prev.cursor ?? 0) || 0;
  if (head && Number.isFinite(headTime)) {
    if (reached >= head.sequence) through = Math.max(through, headTime);
    await saveCursor(db, "head", head.sequence, String(headTime));
  }
  return through;
}

async function cursor(db: D1Database, key: string): Promise<{ ledger: number; cursor: string | null } | null> {
  const row = await db.prepare("SELECT ledger, cursor FROM cursors WHERE key = ?").bind(key).first<{ ledger: number; cursor: string | null }>();
  return row ?? null;
}

async function saveCursor(db: D1Database, key: string, ledger: number, cur: string | null) {
  await db
    .prepare("INSERT INTO cursors (key, ledger, cursor) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET ledger = excluded.ledger, cursor = excluded.cursor")
    .bind(key, ledger, cur)
    .run();
}

/**
 * Ledger encoded in an RPC event cursor ("<toid>-<index>"; toid = ledger << 32 | ...). The toid is past what a
 * double holds exactly, and a cursor at the very end of a ledger would round up into the next one, so use BigInt.
 */
function cursorLedger(cur: string): number {
  try {
    return Number(BigInt(cur.split("-")[0]) >> 32n);
  } catch {
    return 0;
  }
}

/**
 * The RPC scans a bounded ledger window per call and returns a cursor even
 * when the page is empty, so keep paging until the cursor reaches the latest
 * ledger (or the per-run page budget runs out; the cursor is saved each page).
 */
async function* pages(rpc: Pick<Rpc, "getEvents">, key: string, db: D1Database, latest: number, filters: Parameters<Rpc["getEvents"]>[0]["filters"], state: { caughtUp: boolean }) {
  const saved = await cursor(db, key);
  let req: Parameters<Rpc["getEvents"]>[0] = saved?.cursor
    ? { cursor: saved.cursor, filters, limit: PAGE }
    : { startLedger: Math.max(1, saved?.ledger ?? latest - LOOKBACK_LEDGERS), filters, limit: PAGE };
  for (let i = 0; i < 40; i++) {
    const page = await rpc.getEvents(req);
    yield page;
    const last = page.events[page.events.length - 1];
    const next = page.cursor ?? last?.pagingToken ?? last?.id;
    if (!next) break;
    const reached = cursorLedger(next);
    await saveCursor(db, key, reached, next);
    if (page.events.length < PAGE && reached >= page.latestLedger - 1) {
      state.caughtUp = true; // a short page that ends at the chain's head: nothing earlier is left unread
      break;
    }
    req = { cursor: next, filters, limit: PAGE };
  }
}

function native(v: string): unknown {
  try {
    return scValToNative(xdr.ScVal.fromXDR(v, "base64"));
  } catch {
    return undefined;
  }
}

function addressTopic(v: string): string | null {
  try {
    const sc = xdr.ScVal.fromXDR(v, "base64");
    return Address.fromScVal(sc).toString();
  } catch {
    return null;
  }
}

async function pullDonateEvents(cfg: Config, rpc: Pick<Rpc, "getEvents">, db: D1Database, latest: number): Promise<{ n: number; caughtUp: boolean }> {
  const filters = [
    { type: "contract" as const, contractIds: [cfg.townHall], topics: [[xdr.ScVal.scvSymbol("donate").toXDR("base64"), "*", "*"]] },
  ];
  let n = 0;
  const state = { caughtUp: false };
  for await (const page of pages(rpc, "hall", db, latest, filters, state)) {
    const rows: DonateRow[] = [];
    for (const ev of page.events) {
      const row = parseDonate(ev);
      if (row) rows.push(row);
    }
    if (rows.length) {
      await db.batch(
        rows.map((r) =>
          db
            .prepare(
              "INSERT OR IGNORE INTO donate_events (id, tx_hash, ledger, cycle, citizen, politician, ministry, amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
            )
            .bind(r.id, r.tx_hash, r.ledger, r.cycle, r.citizen, r.politician, r.ministry, r.amount)
        )
      );
      n += rows.length;
    }
  }
  return { n, caughtUp: state.caughtUp };
}

function parseDonate(ev: RawEvent): DonateRow | null {
  // topics: ("donate", cycle: u64, citizen: Address); data: (politician: u64, ministry: u32, amount: i128)
  if (ev.topic.length !== 3) return null;
  const cycle = native(ev.topic[1]);
  const citizen = addressTopic(ev.topic[2]);
  const data = native(ev.value);
  if (typeof cycle !== "bigint" || !citizen || !Array.isArray(data) || data.length !== 3) return null;
  const [politician, ministry, amount] = data as [bigint, number, bigint];
  return {
    id: ev.id,
    tx_hash: ev.txHash,
    ledger: ev.ledger,
    cycle: Number(cycle),
    citizen,
    politician: Number(politician),
    ministry: Number(ministry),
    amount: amount.toString(),
  };
}

async function pullTransferEvents(cfg: Config, rpc: Pick<Rpc, "getEvents">, db: D1Database, latest: number): Promise<{ n: number; caughtUp: boolean }> {
  const toTopic = xdr.ScVal.scvAddress(Address.fromString(cfg.townHall).toScAddress()).toXDR("base64");
  const filters = [
    { type: "contract" as const, contractIds: [cfg.nativeSac], topics: [[xdr.ScVal.scvSymbol("transfer").toXDR("base64"), "*", toTopic, "*"]] },
  ];
  let n = 0;
  const state = { caughtUp: false };
  for await (const page of pages(rpc, "sac", db, latest, filters, state)) {
    const rows: TransferRow[] = [];
    for (const ev of page.events) {
      const row = parseTransfer(ev);
      if (row) rows.push(row);
    }
    if (rows.length) {
      await db.batch(
        rows.map((r) =>
          db
            .prepare(
              `INSERT OR IGNORE INTO transfers (id, tx_hash, ledger, ledger_closed_at, sender, politician, amount, kind, cycle, ministry)
               VALUES (?, ?, ?, ?, ?, ?, ?, CASE WHEN ? IS NULL THEN 'plain' ELSE 'steps' END, NULL, NULL)`
            )
            .bind(r.id, r.tx_hash, r.ledger, r.ledger_closed_at, r.sender, r.politician, r.amount, r.politician)
        )
      );
      n += rows.length;
    }
  }
  return { n, caughtUp: state.caughtUp };
}

function parseTransfer(ev: RawEvent): TransferRow | null {
  // topics: ("transfer", from, to, asset); data: amount: i128 | { amount, to_muxed_id }
  if (ev.topic.length < 3) return null;
  const sender = addressTopic(ev.topic[1]);
  if (!sender) return null;
  const data = native(ev.value);
  let amount: bigint | undefined;
  let politician: number | null = null;
  if (typeof data === "bigint") amount = data;
  else if (data && typeof data === "object" && "amount" in data) {
    amount = (data as { amount: bigint }).amount;
    const id = (data as { to_muxed_id?: bigint }).to_muxed_id;
    if (typeof id === "bigint") politician = Number(id);
  }
  if (amount === undefined) return null;
  return {
    id: ev.id,
    tx_hash: ev.txHash,
    ledger: ev.ledger,
    ledger_closed_at: ev.ledgerClosedAt,
    sender,
    politician,
    amount: amount.toString(),
  };
}

/** A steps transfer with a matching front-door receipt becomes a donation. */
async function reclassify(db: D1Database) {
  await db
    .prepare(
      `UPDATE transfers SET kind = 'donate',
         cycle = (SELECT d.cycle FROM donate_events d WHERE d.tx_hash = transfers.tx_hash AND d.politician = transfers.politician LIMIT 1),
         ministry = (SELECT d.ministry FROM donate_events d WHERE d.tx_hash = transfers.tx_hash AND d.politician = transfers.politician LIMIT 1)
       WHERE kind = 'steps'
         AND EXISTS (SELECT 1 FROM donate_events d WHERE d.tx_hash = transfers.tx_hash AND d.politician = transfers.politician)`
    )
    .run();
}

/**
 * Write results for every cycle that has ended and has none yet. A result is written once and never corrected, so
 * with `through` (unix seconds, from readThrough) a cycle waits until the register has read to its end.
 */
export async function closeCycles(cfg: Config, db: D1Database, through?: number) {
  const now = currentCycle(cfg);
  const first = await db.prepare("SELECT MIN(cycle) AS c FROM donate_events").first<{ c: number | null }>();
  const lastClosed = await db.prepare("SELECT MAX(cycle) AS c FROM results").first<{ c: number | null }>();
  const start = lastClosed?.c != null ? lastClosed.c + 1 : first?.c ?? now;
  for (let cycle = start; cycle < now; cycle++) {
    if (through != null && cfg.cycleStart + (cycle + 1) * cfg.cycleLen > through) break; // its last ledgers may be unread
    const totals = await db
      .prepare(
        `SELECT ministry, politician, SUM(CAST(amount AS INTEGER)) AS total, MAX(id) AS last_event
         FROM counted_donations WHERE cycle = ? GROUP BY ministry, politician`
      )
      .bind(cycle)
      .all<{ ministry: number; politician: number; total: number; last_event: string }>();
    // Only someone actually standing that day can win it: the nine politicians, and citizens whose seat covered the
    // day and was not removed. The contract accepts any number, so a gift to an unused one is on the record but out of the race.
    const seated = await db.prepare("SELECT politician FROM seats WHERE vacated_at IS NULL AND COALESCE(term_cycle, first_cycle) <= ? AND last_cycle >= ?").bind(cycle, cycle).all<{ politician: number }>();
    const standing = new Set<number>([...content.politicians.map((p) => p.id), ...seated.results.map((r) => r.politician)]);
    const winners = new Map<number, { politician: number | null; total: number; last_event: string }>();
    for (let m = 0; m < cfg.ministries; m++) winners.set(m, { politician: null, total: 0, last_event: "" });
    for (const row of totals.results) {
      const cur = winners.get(row.ministry);
      if (!cur || !standing.has(row.politician)) continue;
      // Highest total wins; ties go to whoever reached it first. "First" is the chain's own order: an event id is
      // "<ledger, transaction, operation>-<index>", zero-padded, so it sorts as text even within one ledger.
      if (row.total > cur.total || (row.total === cur.total && cur.politician != null && row.last_event < cur.last_event)) {
        winners.set(row.ministry, { politician: row.politician, total: row.total, last_event: row.last_event });
      }
    }
    const closedAt = new Date().toISOString();
    await db.batch(
      [...winners.entries()].map(([ministry, w]) =>
        db
          .prepare("INSERT OR IGNORE INTO results (cycle, ministry, politician, total, closed_at) VALUES (?, ?, ?, ?, ?)")
          .bind(cycle, ministry, w.politician, String(w.total), closedAt)
      )
    );
  }
  void ministryOf;
}
