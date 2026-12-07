/**
 * The people's seats: citizens running for office.
 * A seat is a politician number in a ministry's range, so everything that
 * names a politician by id (board rows, drops, finalists, the donate panel)
 * can meet a seat id. `personOf(id)` answers for both the nine and the seats.
 */
import { api, type NamedSeat, type SeatView } from "./api";
import { EV, bus, state } from "./state";
import { MINISTRIES, type Politician, byId } from "./content";
import type { Look } from "./look";

let seats: SeatView[] = [];
let week = -1;
let loading: Promise<void> | null = null;

/** Refresh the registry from the Worker (cheap; called on refresh and before anything that may meet a seat id). */
export function loadSeats(): Promise<void> {
  if (loading) return loading;
  loading = api
    .seats()
    .then((r) => {
      seats = r.seats;
      week = r.week;
      bus.emit(EV.seats);
    })
    .catch(() => {})
    .finally(() => {
      loading = null;
    });
  return loading;
}

export const currentWeek = () => week;
export const isSeatId = (id: number) => id % 100 >= 50 && id % 100 < 60;
/** The seat for an id (latest term first). */
export const seatOf = (id: number): SeatView | undefined => seats.find((s) => s.politician === id);
/** The active seat in a ministry this week, if someone holds it. */
export const activeSeat = (ministry: number): SeatView | undefined => seats.find((s) => s.ministry === ministry && s.active);
/** The seat the signed-in citizen holds this week, if any. */
export const mySeat = (): SeatView | undefined => (state.session ? seats.find((s) => s.active && s.wallet === state.session!.wallet) : undefined);
export const allSeats = () => seats;

/** "Minister" goes in front of a seat holder's name once they have won a cycle in office. */
export function titledName(s: SeatView): string {
  return (s.wins ?? 0) > 0 ? `Minister ${s.name}` : s.name;
}

/** A seat as the rest of the app expects a politician to look. */
export function candidateAsPolitician(s: SeatView): Politician {
  const peers = byId(s.ministry * 100 + 1);
  return {
    id: s.politician,
    ministry: s.ministry,
    name: titledName(s),
    title: (s.wins ?? 0) > 0 ? `office holder, ${MINISTRIES[s.ministry]?.short ?? ""}` : `candidate for office, ${MINISTRIES[s.ministry]?.short ?? ""}`,
    type: "a citizen",
    quote: s.platform,
    wants: s.platform,
    personality: ["sincere"],
    opposes: [],
    voice: [],
    pitches: [`"${s.platform}" That is the whole platform. I am not a politician. I am your neighbour.`],
    categories: peers?.categories ?? [],
    fridayPrize: s.landmark ? { name: s.landmark.label, description: s.landmark.description } : { name: "a landmark still being drawn", description: "Edmund is writing it from their platform." },
    visual: "",
    runningJoke: "",
    item: { key: "parcel", label: "a parcel from the Run for Office lectern", color: "#c9a060", shape: "square" },
  };
}

/** Whoever an id names: one of the nine, or a citizen at a people's lectern. */
export function personOf(id: number): Politician | undefined {
  const p = byId(id);
  if (p) return p;
  const s = seatOf(id);
  return s ? candidateAsPolitician(s) : undefined;
}

/**
 * Whoever an id named on a given day or in a given week. Seat numbers come round again every ten weeks and the
 * town's list of seats only reaches back a few, so a prize from a citizen candidate is named from the seats the
 * citizen's own record carries (`history.named`), whatever their age.
 */
export function seatAt(id: number, when: { cycle?: number; week?: number }, history?: { named?: NamedSeat[] } | null): SeatView | undefined {
  if (!isSeatId(id)) return undefined;
  const named = (history?.named ?? []).find((s) => s.politician === id && (when.week != null ? s.week === when.week : when.cycle != null && when.cycle >= s.firstCycle && when.cycle <= s.lastCycle));
  if (named) return named;
  return when.week != null ? seats.find((s) => s.politician === id && s.week === when.week) ?? seatOf(id) : seatOf(id);
}
export function personAt(id: number, when: { cycle?: number; week?: number }, history?: { named?: NamedSeat[] } | null): Politician | undefined {
  const p = byId(id);
  if (p) return p;
  const s = seatAt(id, when, history);
  return s ? candidateAsPolitician(s) : undefined;
}

export const seatLook = (s: SeatView): Look | null => (s.look && typeof s.look === "object" ? (s.look as Look) : null);
