/**
 * Players running for office.
 *
 * One seat per ministry per week. A seat is a politician number in the
 * ministry's range, so the Town Hall's address with that number is the
 * candidate's W address and `donate` already accepts gifts to it. The
 * register treats the seat holder like any politician, except that their
 * own gifts to their own number are not counted (the `counted_donations`
 * view), and at the week's close their counted chest is paid to their C
 * wallet through the Town Hall's admin `payout`, the fourth beat of the
 * muxed-contract story that the nine NPCs never get.
 */
import { Address, Keypair, Operation, TransactionBuilder, nativeToScVal } from "@stellar/stellar-sdk";
import content from "../../content/politicians.json";
import { type Config, type Env, currentCycle } from "./env";
import { fetchSprite, moderate, type Profile, submitSprite, writeLandmark } from "./policies";
import { Rpc } from "./rpc";
import { operatorTurn } from "./turn";
import { weekOf, weekRange } from "./weeks";

export type SeatRow = {
  week: number; ministry: number; politician: number; wallet: string; name: string; platform: string; claimed_at: string; vacated_at: string | null;
  landmark_label: string | null; landmark_description: string | null; landmark_prompt: string | null; landmark_object: string | null; has_landmark: number;
  payout_hash: string | null; payout_amount: string | null; first_cycle: number; last_cycle: number;
  /** The last ledger closed before the claim, and the cycle the claim was made in (null on rows older than the column). */
  first_ledger: number; term_cycle: number | null;
};
export type SeatView = {
  week: number; ministry: number; politician: number; wallet: string; name: string; platform: string; claimedAt: string; active: boolean;
  landmark: { label: string; description: string; sprite: string | null } | null; payout: { hash: string; amount: string } | null;
  /** The candidate's chosen look (for their lectern) and cycle wins so far in the term (for the title). */
  look?: unknown; wins?: number;
};

const SEAT_COLS = "week, ministry, politician, wallet, name, platform, claimed_at, vacated_at, landmark_label, landmark_description, landmark_prompt, landmark_object, landmark IS NOT NULL AS has_landmark, payout_hash, payout_amount, first_cycle, last_cycle, first_ledger, term_cycle";

/** The seat id for a ministry in a week: ten numbers per ministry, rotating, so a number rests nine weeks before reuse. */
export function seatIdFor(cfg: Config, ministry: number, week: number): number {
  return ministry * cfg.ministrySize + 50 + (week % 10);
}
export const isSeatId = (cfg: Config, id: number) => id % cfg.ministrySize >= 50 && id % cfg.ministrySize < 60;

/** A payout that has been sent but not yet seen on the ledger: "pending:<tx hash>:<unix ms>". */
const PENDING = "pending:";
/** A payout transaction is valid for 60 seconds; well after that, one the ledger has not seen never will be. */
const PENDING_GIVE_UP_MS = 5 * 60_000;

export function seatView(r: SeatRow, nowWeek: number): SeatView {
  return {
    week: r.week, ministry: r.ministry, politician: r.politician, wallet: r.wallet, name: r.name, platform: r.platform, claimedAt: r.claimed_at,
    active: r.vacated_at == null && r.week === nowWeek,
    landmark: r.landmark_label ? { label: r.landmark_label, description: r.landmark_description ?? "", sprite: r.has_landmark ? `/seat-landmark/${r.week}/${r.politician}.png` : null } : null,
    payout: r.payout_hash && !r.payout_hash.startsWith(PENDING) ? { hash: r.payout_hash, amount: r.payout_amount ?? "0" } : null,
  };
}

/** Seats of the current week and the last few, so the client can name any seat id it meets. */
export async function listSeats(cfg: Config, db: D1Database, weeksBack = 12): Promise<{ week: number; seats: SeatView[] }> {
  const nowWeek = weekOf(cfg, currentCycle(cfg));
  const rows = await db
    .prepare(
      `SELECT ${SEAT_COLS.split(", ").map((c) => (c.includes(" AS ") || c.includes("(") ? c : `s.${c}`)).join(", ")}, c.look AS look_json,
              (SELECT COUNT(*) FROM results r WHERE r.politician = s.politician AND r.cycle BETWEEN COALESCE(s.term_cycle, s.first_cycle) AND s.last_cycle) AS wins
       FROM seats s LEFT JOIN citizens c ON c.wallet = s.wallet WHERE s.week >= ? AND s.vacated_at IS NULL ORDER BY s.week DESC, s.ministry`
    )
    .bind(nowWeek - weeksBack)
    .all<SeatRow & { look_json: string | null; wins: number }>();
  return {
    week: nowWeek,
    seats: rows.results.map((r) => {
      let look: unknown = undefined;
      try { look = r.look_json ? JSON.parse(r.look_json) : undefined; } catch { /* none */ }
      return { ...seatView(r, nowWeek), look, wins: r.wins };
    }),
  };
}

/** A seat a citizen's record refers to, with the days it covered. `removed` is a seat the operator took away. */
export type NamedSeat = SeatView & { firstCycle: number; lastCycle: number; removed: boolean };

/**
 * The seats a citizen's record names: by day for a daily prize, by week for a general. Whatever their age, and
 * including ones the operator removed, so a prize already earned can always be drawn (the public list keeps only
 * recent, standing seats). A removed seat keeps its place in the record and loses its words: the name and
 * platform it was removed for are not handed out again.
 */
export async function seatsNamed(cfg: Config, db: D1Database, refs: { politician: number; cycle?: number; week?: number }[]): Promise<NamedSeat[]> {
  const nowWeek = weekOf(cfg, currentCycle(cfg));
  const wanted = new Map<string, { politician: number; week: number }>();
  for (const r of refs) {
    if (!isSeatId(cfg, r.politician)) continue;
    const week = r.week ?? (r.cycle != null ? weekOf(cfg, r.cycle) : null);
    if (week != null) wanted.set(`${week}:${r.politician}`, { politician: r.politician, week });
  }
  const out: NamedSeat[] = [];
  for (const w of wanted.values()) {
    const row = await db.prepare(`SELECT ${SEAT_COLS} FROM seats WHERE week = ? AND politician = ?`).bind(w.week, w.politician).first<SeatRow>();
    if (!row) continue;
    const removed = row.vacated_at != null;
    const view = seatView(row, nowWeek);
    out.push({
      ...view,
      ...(removed ? { wallet: "", name: "a former candidate", platform: "", landmark: null, payout: null } : {}),
      firstCycle: row.first_cycle, lastCycle: row.last_cycle, removed,
    });
  }
  return out;
}

/** The landmarks a citizen was given in earlier terms, newest first, so a new term's landmark can be a new one. */
export async function earlierLandmarks(db: D1Database, wallet: string, week: number): Promise<string[]> {
  const rows = await db
    .prepare("SELECT landmark_label AS label, landmark_description AS description FROM seats WHERE wallet = ? AND week < ? AND landmark_label IS NOT NULL AND vacated_at IS NULL ORDER BY week DESC LIMIT 12")
    .bind(wallet, week)
    .all<{ label: string; description: string | null }>();
  return rows.results.map((r) => (r.description ? `${r.label}: ${r.description}` : r.label));
}

/** A seat row as the generator sees it: a sincere citizen with one platform. */
export function seatProfile(r: Pick<SeatRow, "politician" | "ministry" | "name" | "platform">): Profile {
  const m = content.ministries[r.ministry];
  const peers = content.politicians.filter((p) => p.ministry === r.ministry);
  const categories = [...new Set(peers.flatMap((p) => p.categories))];
  return {
    id: r.politician,
    ministry: r.ministry,
    name: r.name,
    title: `Candidate for the ${m?.short ?? "ministry"}`,
    type: "A citizen of the town, standing at the people's lectern. Describe them only as 'a citizen'; invent no appearance.",
    quote: r.platform,
    wants: `What their platform says: "${r.platform}". They mean it sincerely and want the whole town to see it done.`,
    personality: ["sincere", "hopeful", "a little nervous", "proud of the Hollow"],
    voice: ["Plain, warm, first person. A neighbour speaking up, not a politician. Short sentences."],
    categories,
    opposes: peers.map((p) => ({ id: p.id, why: `${p.name} has held this ministry's attention for too long; the platform is the citizen's answer to that.` })),
    runningJoke: "Keeps reminding everyone they are not a real politician, then campaigns exactly like one.",
  };
}

/** The candidate profiles whose terms cover this epoch's first cycle, for the policy generator. */
export async function seatProfilesForEpoch(cfg: Config, db: D1Database, epoch: number): Promise<Profile[]> {
  const first = epoch * cfg.policyEvery, last = (epoch + 1) * cfg.policyEvery - 1;
  const rows = await db.prepare(`SELECT ${SEAT_COLS} FROM seats WHERE vacated_at IS NULL AND first_cycle <= ? AND last_cycle >= ?`).bind(last, first).all<SeatRow>();
  return rows.results.map(seatProfile);
}

export class SeatError extends Error {}

/**
 * Take the empty seat in a ministry for the current week. The caller has already checked the signature.
 * `latestLedger` asks the chain where it is, so the term can start at this exact point: the contract accepts gifts
 * to a number nobody holds yet, and those are not the new candidate's.
 */
export async function claimSeat(env: Env, cfg: Config, db: D1Database, wallet: string, ministry: number, name: string, platform: string, latestLedger?: () => Promise<number>): Promise<SeatView> {
  if (!Number.isInteger(ministry) || ministry < 0 || ministry >= cfg.ministries) throw new SeatError("no such ministry");
  name = name.trim().slice(0, 24);
  platform = platform.trim().slice(0, 140);
  if (/[<>]/.test(name) || /[<>]/.test(platform)) throw new SeatError("names and platforms cannot contain < or >");
  if (name.length < 2) throw new SeatError("give yourself a name at the registrar first");
  if (platform.length < 6) throw new SeatError("a platform needs at least a few words");
  const cycle = currentCycle(cfg);
  const week = weekOf(cfg, cycle);
  const { first, last } = weekRange(cfg, week);
  const taken = await db.prepare("SELECT wallet, vacated_at FROM seats WHERE week = ? AND ministry = ?").bind(week, ministry).first<{ wallet: string; vacated_at: string | null }>();
  if (taken && taken.vacated_at == null) throw new SeatError(taken.wallet === wallet ? "you already hold this seat" : "someone claimed that seat first; try another ministry, or next week");
  const mine = await db.prepare("SELECT ministry FROM seats WHERE week = ? AND wallet = ? AND vacated_at IS NULL").bind(week, wallet).first<{ ministry: number }>();
  if (mine) throw new SeatError(`you already hold the seat in ${content.ministries[mine.ministry]?.name ?? "another ministry"} this week`);
  const [n, pl] = await Promise.all([moderate(env, "name", name), moderate(env, "platform", platform)]);
  if (!n.ok) throw new SeatError(`Your name: ${n.reason}`);
  if (!pl.ok) throw new SeatError(pl.reason || "Edmund will not print that line. Try another.");
  const politician = seatIdFor(cfg, ministry, week);
  const now = new Date().toISOString();
  // A vacated seat this week is re-used with the same number: remove its row first.
  await db.prepare("DELETE FROM seats WHERE week = ? AND ministry = ? AND vacated_at IS NOT NULL").bind(week, ministry).run();
  // The checks above read before this writes, and two model calls sit in between. If another claim got in first
  // (this seat, or this wallet in another ministry), the database refuses the row and the citizen gets a plain answer.
  const firstLedger = await termStart(db, latestLedger);
  const put = await db
    .prepare("INSERT INTO seats (week, ministry, politician, wallet, name, platform, claimed_at, first_cycle, last_cycle, first_ledger, term_cycle) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .bind(week, ministry, politician, wallet, name, platform, now, first, last, firstLedger, currentCycle(cfg))
    .run();
  if (!put.meta.changes) {
    const held = await db.prepare("SELECT ministry FROM seats WHERE week = ? AND wallet = ? AND vacated_at IS NULL").bind(week, wallet).first<{ ministry: number }>();
    if (held && held.ministry !== ministry) throw new SeatError(`you already hold the seat in ${content.ministries[held.ministry]?.name ?? "another ministry"} this week`);
    throw new SeatError(held ? "you already hold this seat" : "someone claimed that seat first; try another ministry, or next week");
  }
  // Hand out a landmark: written now, drawn in the background. Failures leave the seat standing; the poll retries.
  try {
    const lm = await writeLandmark(env, seatProfile({ politician, ministry, name, platform }), await earlierLandmarks(db, wallet, week));
    let object: string | null = null;
    if (env.PIXELLAB_API_KEY) object = await submitSprite(env, lm.sprite_prompt, { width: 96, height: 96 });
    await db
      .prepare("UPDATE seats SET landmark_label = ?, landmark_description = ?, landmark_prompt = ?, landmark_object = ? WHERE week = ? AND ministry = ?")
      .bind(lm.label, lm.description, lm.sprite_prompt, object, week, ministry)
      .run();
  } catch {
    /* the landmark can be written later by the poll */
  }
  const row = await db.prepare(`SELECT ${SEAT_COLS} FROM seats WHERE week = ? AND ministry = ?`).bind(week, ministry).first<SeatRow>();
  return seatView(row!, week);
}

/**
 * The last ledger closed before a claim. The chain's own answer when it can be had; otherwise the newest ledger the
 * register has filed, which the indexer keeps within a minute of the chain.
 */
async function termStart(db: D1Database, latestLedger?: () => Promise<number>): Promise<number> {
  try {
    const n = await latestLedger?.();
    if (typeof n === "number" && Number.isFinite(n) && n > 0) return n;
  } catch {
    /* fall back to the register */
  }
  const seen = await db.prepare("SELECT MAX(ledger) AS l FROM transfers").first<{ l: number | null }>();
  const filed = await db.prepare("SELECT MAX(ledger) AS l FROM donate_events").first<{ l: number | null }>();
  return Math.max(seen?.l ?? 0, filed?.l ?? 0);
}

/** The operator empties a seat. Its prizes stop being generated, it leaves the race, and its chest is not paid out. */
export async function vacateSeat(db: D1Database, week: number, ministry: number): Promise<boolean> {
  const r = await db.prepare("UPDATE seats SET vacated_at = ? WHERE week = ? AND ministry = ? AND vacated_at IS NULL").bind(new Date().toISOString(), week, ministry).run();
  return (r.meta.changes ?? 0) > 0;
}

/** Collect finished landmarks; write missing ones (if the claim-time attempt failed). */
export async function pollLandmarks(env: Env, db: D1Database): Promise<number> {
  let n = 0;
  const pending = await db.prepare(`SELECT ${SEAT_COLS} FROM seats WHERE landmark IS NULL AND vacated_at IS NULL`).all<SeatRow>();
  for (const r of pending.results) {
    try {
      if (!r.landmark_label) {
        const lm = await writeLandmark(env, seatProfile(r), await earlierLandmarks(db, r.wallet, r.week));
        const object = env.PIXELLAB_API_KEY ? await submitSprite(env, lm.sprite_prompt, { width: 96, height: 96 }) : null;
        await db.prepare("UPDATE seats SET landmark_label = ?, landmark_description = ?, landmark_prompt = ?, landmark_object = ? WHERE week = ? AND ministry = ?").bind(lm.label, lm.description, lm.sprite_prompt, object, r.week, r.ministry).run();
        continue;
      }
      if (!r.landmark_object || !env.PIXELLAB_API_KEY) continue;
      const png = await fetchSprite(env, r.landmark_object);
      if (!png) continue;
      await db.prepare("UPDATE seats SET landmark = ? WHERE week = ? AND ministry = ?").bind(png, r.week, r.ministry).run();
      n++;
    } catch {
      /* transient; next poll */
    }
  }
  return n;
}

export async function landmarkPng(db: D1Database, week: number, politician: number): Promise<Uint8Array | null> {
  const r = await db.prepare("SELECT landmark FROM seats WHERE week = ? AND politician = ? AND vacated_at IS NULL").bind(week, politician).first<{ landmark: ArrayBuffer | number[] | null }>();
  if (!r?.landmark) return null;
  return Array.isArray(r.landmark) ? new Uint8Array(r.landmark) : new Uint8Array(r.landmark);
}

/**
 * The counted chest for a seat: everything given to its number during its term, minus the candidate's own gifts.
 * Gifts sent to the number before the claim are already left out by the `counted_donations` view.
 */
export async function seatChest(db: D1Database, r: Pick<SeatRow, "politician" | "first_cycle" | "last_cycle">): Promise<bigint> {
  const row = await db
    .prepare("SELECT SUM(CAST(amount AS INTEGER)) AS total FROM counted_donations WHERE politician = ? AND cycle BETWEEN ? AND ?")
    .bind(r.politician, r.first_cycle, r.last_cycle)
    .first<{ total: number | null }>();
  return BigInt(row?.total ?? 0);
}

/**
 * The fourth beat: at a week's close, pay each candidate their counted chest from the treasury.
 * One `payout` per seat, from the operator, who is the contract's admin.
 *
 * A seat is paid exactly once. Its row is marked with the transaction's hash before the transaction is sent, and
 * only a row that was unmarked can be marked, so two runs at once cannot both pay. The mark becomes the final
 * hash when the ledger shows the payment succeeded, and is cleared (to be tried again) only when the ledger
 * shows it failed or its sixty-second validity is long past with no sign of it.
 */
export async function payoutSeats(env: Env, cfg: Config, rpc: Pick<Rpc, "getAccount" | "prepare" | "send" | "getTransaction" | "waitForTransaction">, db: D1Database, week: number): Promise<{ paid: number; errors: string[] }> {
  const rows = await db.prepare(`SELECT ${SEAT_COLS} FROM seats WHERE week = ? AND (payout_hash IS NULL OR payout_hash LIKE 'pending:%')`).bind(week).all<SeatRow>();
  const operator = Keypair.fromSecret(env.TOWN_OPERATOR_SECRET);
  const turn = operatorTurn(env);
  let paid = 0;
  const errors: string[] = [];
  const mark = (value: string | null, amount: string | null, r: SeatRow, was: string | null) =>
    db
      .prepare(`UPDATE seats SET payout_hash = ?, payout_amount = ? WHERE week = ? AND ministry = ? AND payout_hash ${was == null ? "IS NULL" : "= ?"}`)
      .bind(...(was == null ? [value, amount, week, r.ministry] : [value, amount, week, r.ministry, was]))
      .run();
  for (const r of rows.results) {
    try {
      if (r.payout_hash?.startsWith(PENDING)) {
        // An earlier run sent this one and did not see it land. Ask the ledger what became of it.
        const [, hash, sentAt] = r.payout_hash.split(":");
        const seen = await rpc.getTransaction(hash);
        if (seen.status === "SUCCESS") {
          await mark(hash, r.payout_amount, r, r.payout_hash);
          paid++;
        } else if (seen.status === "FAILED" || Date.now() - Number(sentAt) > PENDING_GIVE_UP_MS) {
          await mark(null, null, r, r.payout_hash); // not paid; the next tick tries again
        }
        continue;
      }
      // A seat the operator removed is not paid: the coins stay in the Town Hall.
      if (r.vacated_at != null) {
        await mark("none", "0", r, null);
        continue;
      }
      const chest = await seatChest(db, r);
      if (chest <= 0n) {
        await mark("none", "0", r, null);
        continue;
      }
      // One at a time with everything else the operator sends, and the turn is kept until the ledger has answered.
      await turn(async () => {
        const account = await rpc.getAccount(operator.publicKey());
        const tx = new TransactionBuilder(account, { fee: "1000", networkPassphrase: cfg.passphrase })
          .addOperation(
            Operation.invokeContractFunction({
              contract: cfg.townHall,
              function: "payout",
              args: [new Address(r.wallet).toScVal(), nativeToScVal(chest, { type: "i128" })],
            })
          )
          .setTimeout(60)
          .build();
        const prepared = await rpc.prepare(tx);
        prepared.sign(operator);
        const hash = prepared.hash().toString("hex");
        const pending = `${PENDING}${hash}:${Date.now()}`;
        const claim = await mark(pending, chest.toString(), r, null);
        if (claim.meta.changes !== 1) return; // another run got here first
        const sent = await rpc.send(prepared);
        if (sent.status === "ERROR") {
          await mark(null, null, r, pending); // refused outright, so nothing moved
          throw new Error(`payout send failed: ${sent.errorResultXdr ?? sent.status}`);
        }
        const final = await rpc.waitForTransaction(hash, 12, 1500);
        if (final.status === "SUCCESS") {
          await mark(hash, chest.toString(), r, pending);
          paid++;
        } else if (final.status === "FAILED") {
          await mark(null, null, r, pending);
          throw new Error("payout transaction failed on the ledger");
        } // otherwise still unseen: it stays pending and the next tick asks again
      });
    } catch (e) {
      errors.push(`seat ${r.politician} week ${week}: ${(e as Error).message.slice(0, 160)}`);
    }
  }
  return { paid, errors };
}

/** A citizen's seat history: every seat they held, with cycle wins, the chest and the payout. */
export async function citizenSeats(cfg: Config, db: D1Database, wallet: string) {
  const nowWeek = weekOf(cfg, currentCycle(cfg));
  const rows = await db.prepare(`SELECT ${SEAT_COLS} FROM seats WHERE wallet = ? ORDER BY week DESC`).bind(wallet).all<SeatRow>();
  const out = [];
  for (const r of rows.results) {
    const wins = await db.prepare("SELECT COUNT(*) AS n FROM results WHERE politician = ? AND cycle BETWEEN ? AND ?").bind(r.politician, r.term_cycle ?? r.first_cycle, r.last_cycle).first<{ n: number }>();
    const chest = await seatChest(db, r);
    out.push({ ...seatView(r, nowWeek), wins: wins?.n ?? 0, chest: chest.toString() });
  }
  const minister = out.find((s) => s.active && s.wins > 0) ?? null;
  return { seats: out, minister: minister ? { ministry: minister.ministry, politician: minister.politician } : null, everWon: out.some((s) => s.wins > 0) };
}

