/**
 * Everything a citizen has earned, as drops for the plot, from the register:
 * for each closed cycle they gave in, a generated object plus a fixed ground
 * piece if their politician won, or an "I Donated" sticker if not; for each
 * closed week, their champion's Friday landmark if that champion won the
 * general, or a sticker if not (its id still ends in "ribbon", the prize's old name). The record decides. The one
 * thing that can be bought is a prize from yesterday's races, for a whole day's stipend (shared/shop.ts); that
 * payment is on the record too.
 */
import { STICKER } from "./content";
import { BASE } from "./api";
import { isSeatId, personAt, seatAt } from "./seats";
import { state } from "./state";
import { MINISTRIES, fridayKey, fridayPrizeOf } from "./content";
import type { CitizenHistory } from "./api";
import { GROUND_LABEL } from "../../shared/ground";
import { boughtId } from "../../shared/shop";
import { STICKERS } from "../../shared/plot";

export type DropKind = "object" | "ground" | "sticker" | "friday" | "ribbon" | "statue" | "plaque";
export type EarnedDrop = { id: string; kind: DropKind; politician: number; cycle?: number; week?: number; /** how many stickers are in the pile */ count?: number; label: string; key: string; url?: string };

/** `owner` is whose plot this is when it is not the signed-in citizen's: their kind (for the statue) and name. */
export function earnedDrops(history: CitizenHistory | null, owner?: { species?: string; name: string }): EarnedDrop[] {
  const out: EarnedDrop[] = [];
  const lost: { name: string; cycle: number }[] = [];
  for (const d of history?.donations ?? []) {
    if (d.status !== "won" && d.status !== "lost") continue;
    const p = personAt(d.politician, { cycle: d.cycle }, history);
    if (!p) continue;
    const id = `${d.cycle}:${d.ministry}:${d.politician}:${d.status}`;
    if (d.status === "lost") {
      lost.push({ name: p.name, cycle: d.cycle }); // one more for the pile
      continue;
    }
    // The object's label and sprite come from the policy of that cycle; the scene fills them in.
    out.push({ id, kind: "object", politician: p.id, cycle: d.cycle, label: `${p.name}'s prize`, key: "art-item-parcel" });
    const groundKey = isSeatId(p.id) ? "art-ground-candidate" : `art-ground-${p.id}`;
    out.push({ id: `${id}:ground`, kind: "ground", politician: p.id, cycle: d.cycle, label: `${GROUND_LABEL[p.id] ?? (isSeatId(p.id) ? "a run of campaign bunting" : "a piece of ground")} (from ${p.name})`, key: groundKey });
  }
  // Every sticker is in one pile, with a count. Its label says how many, and names the latest few.
  if (lost.length) {
    lost.sort((a, b) => b.cycle - a.cycle);
    const latest = lost.slice(0, 3).map((l) => `${l.name} (day ${l.cycle + 1})`).join(", ");
    const label = lost.length === 1 ? `${STICKER.label}, for backing ${latest}` : `"I Donated" stickers ×${lost.length}. Latest: ${latest}`;
    out.push({ id: STICKERS, kind: "sticker", politician: 0, count: lost.length, label, key: `sticker-pile-${lost.length}` });
  }
  // A prize bought the day after its race: the object alone. The ground piece is only for backing a winner.
  for (const b of history?.purchases ?? []) {
    const p = personAt(b.politician, { cycle: b.cycle }, history);
    if (p) out.push({ id: boughtId(b.cycle, b.ministry, b.politician), kind: "object", politician: p.id, cycle: b.cycle, label: `${p.name}'s prize`, key: "art-item-parcel" });
  }
  for (const w of history?.weeks ?? []) {
    if (w.status !== "won" && w.status !== "lost") continue;
    const p = personAt(w.champion, { week: w.week }, history);
    if (!p) continue;
    if (w.status === "won") {
      const seat = seatAt(p.id, { week: w.week }, history);
      const prize = fridayPrizeOf(p, w.week); // the landmark that politician was offering that week
      const url = seat?.landmark?.sprite ? `${BASE}${seat.landmark.sprite}` : undefined;
      out.push({ id: `week:${w.week}:${p.id}:friday`, kind: "friday", politician: p.id, week: w.week, label: `${prize.name} (${p.name} won the general, week ${w.week})`, key: seat ? `seat-landmark-${w.week}-${p.id}` : fridayKey(p.id, prize.index), url });
    }
    else out.push({ id: `week:${w.week}:${p.id}:ribbon`, kind: "ribbon", politician: p.id, week: w.week, label: `${STICKER.label} (you backed ${p.name} in week ${w.week})`, key: "art-item-sticker" });
  }
  // Having won a cycle in office, permanently: a statue of your kind and a plaque, per term won.
  for (const s of history?.seats ?? []) {
    if (!(s.wins ?? 0)) continue;
    const kind = owner ? owner.species ?? "human" : state.look?.species ?? "human";
    const m = MINISTRIES[s.ministry]?.short ?? "a ministry";
    out.push({ id: `seat:${s.week}:${s.politician}:statue`, kind: "statue", politician: s.politician, week: s.week, label: `a statue of ${owner ? owner.name : "you"}, Minister of ${m} (week ${s.week})`, key: `art-office-statue-${kind}` });
    out.push({ id: `seat:${s.week}:${s.politician}:plaque`, kind: "plaque", politician: s.politician, week: s.week, label: `a plaque: ran for office in ${m}, week ${s.week}, won ${s.wins} day${s.wins === 1 ? "" : "s"}`, key: "art-plaque" });
  }
  return out;
}
