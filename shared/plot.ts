/**
 * The shape of a plot, shared by the app (which draws it) and the Worker
 * (which validates what a citizen may save about it). Pure data and maths;
 * no Phaser.
 *
 * A plot is 30x17 tiles of 32px inside a fence. Things sit on a grid of
 * half-tile steps (16px), so they can be nudged finely. The house can be moved
 * too; the cobble path runs from the gate to wherever its door is. Nothing may
 * overlap the house or another thing, or leave the fence.
 */
export const TILE = 32;
/** The placement grid: half a tile. A `Cell` is a position in steps. */
export const STEP = 16;
export const COLS = 30, ROWS = 17;
/** Tiles a prize may sit on: inside the fence ring. */
export const INSIDE = { c0: 2, c1: 27, r0: 2, r1: 14 };
/** The fence lines, in pixels, and the gate gap at the bottom centre. */
export const FENCE = { top: 40, bottom: ROWS * TILE - 60, left: 44, right: COLS * TILE - 44 };
export const GATE = { c0: 14, c1: 15, row: 14 };
/** The house: its footprint in tiles, where it stands by default (in steps), and the size of its facade in pixels. */
export const HOUSE_FOOT = { w: 4, h: 4 };
export const HOUSE_DEFAULT: Cell = { col: 6, row: 4 };
export const HOUSE_SIZE = { w: 128, h: 112 };

/** A position on the placement grid, in steps of 16px: the top-left corner of what sits there. */
export type Cell = { col: number; row: number };
export type Rect = { x: number; y: number; w: number; h: number };
export const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const within = (a: Rect, b: Rect) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
/** Everything inside the fence, in pixels. */
export const INSIDE_RECT: Rect = { x: INSIDE.c0 * TILE, y: INSIDE.r0 * TILE, w: (INSIDE.c1 - INSIDE.c0 + 1) * TILE, h: (INSIDE.r1 - INSIDE.r0 + 1) * TILE };
/** The ground just inside the gate, kept clear of the house so you can always walk in. */
export const GATE_KEEP: Rect = { x: (GATE.c0 - 1) * TILE, y: (GATE.row - 2) * TILE, w: 4 * TILE, h: 3 * TILE };

export type YardStyle = "grassy" | "rocky" | "woodland";
export type HouseStyle = "cottage" | "townhouse" | "oddity";
export const YARDS: YardStyle[] = ["grassy", "rocky", "woodland"];
export const HOUSES: HouseStyle[] = ["cottage", "townhouse", "oddity"];

/** The ground the house covers when it stands at `at`. */
export const houseRect = (at: Cell): Rect => ({ x: at.col * STEP, y: at.row * STEP, w: HOUSE_FOOT.w * TILE, h: HOUSE_FOOT.h * TILE });
/** May the house stand at `at`: inside the fence, clear of the gate, and not on any of `others`. */
export function houseFits(at: Cell, others: Rect[] = []): boolean {
  const r = houseRect(at);
  return within(r, INSIDE_RECT) && !overlaps(r, GATE_KEEP) && !others.some((o) => overlaps(r, o));
}

/**
 * The cobble path, as a predicate on tile VERTICES (for the Wang painter): from the gate up the middle to the
 * row below the house, then across to its door, wherever the house stands.
 */
export function pathVertex(vx: number, vy: number, house: Cell = HOUSE_DEFAULT): boolean {
  const doorC0 = Math.round((house.col * STEP) / TILE) + 1, doorC1 = doorC0 + 1;
  const below = Math.min(Math.round((house.row * STEP) / TILE) + HOUSE_FOOT.h, GATE.row);
  const vertical = vx >= GATE.c0 && vx <= GATE.c1 && vy >= below + 1 && vy <= GATE.row + 1;
  const horizontal = vx >= Math.min(doorC0, GATE.c0) && vx <= Math.max(doorC1, GATE.c1) && vy >= below && vy <= below + 1;
  return vertical || horizontal;
}

/* ---------- footprints: how many cells a drop covers ---------- */

/** Ground pieces per politician (cells wide x tall); every cycle win pays one beside the object. */
export const GROUND_FOOT: Record<number, { w: number; h: number }> = {
  1: { w: 1, h: 2 }, 2: { w: 3, h: 1 }, 3: { w: 3, h: 1 },
  101: { w: 3, h: 1 }, 102: { w: 2, h: 1 }, 103: { w: 3, h: 1 },
  201: { w: 3, h: 1 }, 202: { w: 3, h: 1 }, 203: { w: 2, h: 1 },
};
export const FRIDAY_FOOT = { w: 3, h: 3 };

/** Drop ids: "<cycle>:<ministry>:<politician>:won|lost" for the day, with ":ground" for the ground piece,
 *  and "<cycle>:<ministry>:<politician>:bought" for a prize bought the day after (shared/shop.ts);
 *  "week:<n>:<politician>:friday" for a landmark, "week:<n>:<politician>:ribbon" for a consolation ribbon. */
export function footprintOf(id: string): { w: number; h: number } {
  const parts = id.split(":");
  if (parts[0] === "week") return parts[3] === "friday" ? FRIDAY_FOOT : { w: 1, h: 1 };
  if (parts[4] === "ground") {
    const pol = Number(parts[2]);
    return GROUND_FOOT[pol] ?? (pol % 100 >= 50 && pol % 100 < 60 ? { w: 2, h: 1 } : { w: 1, h: 1 }); // a candidate's bunting is two cells wide
  }
  return { w: 1, h: 1 };
}
/**
 * Every "I Donated" sticker a citizen has is one thing on the plot: a pile, with a
 * count. One drop id stands for all of them, however many there are.
 */
export const STICKERS = "stickers";
const DAY_STICKER = /^\d+:\d+:\d+:lost$/;
/** How tall the pile is drawn for a count: one sticker, then two, three and four layers. */
export const pileLayers = (count: number) => (count >= 10 ? 4 : count >= 5 ? 3 : count >= 2 ? 2 : 1);

/**
 * Bring a record from before the pile up to date, in place: each day's sticker used to be its own thing. The pile
 * takes the spot of the first one that was out on the lawn (or goes into storage if they all were), and the rest
 * give their spots back. Returns whether anything changed.
 */
export function foldStickers(rec: PlotRecord): boolean {
  const out = Object.keys(rec.placed).filter((id) => DAY_STICKER.test(id));
  const away = rec.stored.filter((id) => DAY_STICKER.test(id));
  if (!out.length && !away.length && !(rec.flipped ?? []).some((id) => DAY_STICKER.test(id))) return false;
  const hasPile = rec.placed[STICKERS] != null || rec.stored.includes(STICKERS);
  if (!hasPile && out.length) rec.placed[STICKERS] = rec.placed[out[0]];
  else if (!hasPile && away.length) rec.stored.push(STICKERS);
  for (const id of out) delete rec.placed[id];
  rec.stored = rec.stored.filter((id) => !DAY_STICKER.test(id));
  if (rec.flipped) rec.flipped = rec.flipped.filter((id) => !DAY_STICKER.test(id));
  return true;
}

/** Ground pieces that lie flat, so they can also be given a quarter turn (paving, cobble, asphalt and the like). */
const FLAT_GROUND = new Set([3, 101, 102, 103, 202, 203]);
export function canTurn(id: string): boolean {
  const parts = id.split(":");
  return parts[0] !== "week" && parts[4] === "ground" && FLAT_GROUND.has(Number(parts[2]));
}
/**
 * What can be shown at double size: a day's prize, won or bought,
 * and the ground piece that came with a win (such as the young tree from Orren Ash). Stickers, landmarks, statues and plaques cannot.
 */
export function canGrow(id: string): boolean {
  const parts = id.split(":");
  if (!/^\d+$/.test(parts[0])) return false;
  if (parts.length === 4) return parts[3] === "won" || parts[3] === "bought";
  return parts.length === 5 && parts[3] === "won" && parts[4] === "ground";
}
/** How many times its drawn size a thing is shown at. */
export const BIG = 2;
/** The ground a drop covers, in pixels, with its top-left corner at `at`; a quarter turn swaps its sides, and a big one covers twice as much each way. */
export function rectOf(id: string, at: Cell, turned = false, big = false): Rect {
  const f = footprintOf(id);
  const k = big ? BIG : 1;
  return { x: at.col * STEP, y: at.row * STEP, w: (turned ? f.h : f.w) * TILE * k, h: (turned ? f.w : f.h) * TILE * k };
}
/** May something covering `r` sit there: inside the fence, off the house, and not on any of `others`. */
export function fitsRect(r: Rect, house: Rect, others: Rect[]): boolean {
  return within(r, INSIDE_RECT) && !overlaps(r, house) && !others.some((o) => overlaps(r, o));
}
/** Whole-tile positions inside the fence, in reading order: where a new arrival is first tried. */
export function freeCells(): Cell[] {
  const out: Cell[] = [];
  for (let row = INSIDE.r0; row <= INSIDE.r1; row++) for (let col = INSIDE.c0; col <= INSIDE.c1; col++) out.push({ col: col * 2, row: row * 2 });
  return out;
}

/**
 * What a citizen may say about their plot. Cosmetic only: the register decides
 * what they own; this only says where it sits, or that it is put away.
 */
export type PlotRecord = {
  house: HouseStyle; yard: YardStyle;
  /** Where each thing sits, in steps. */
  placed: Record<string, Cell>;
  stored: string[];
  /** Things drawn mirrored. */
  flipped?: string[];
  /** Flat ground pieces given a quarter turn. */
  turned?: string[];
  /** Day prizes and their ground pieces shown at double size. */
  big?: string[];
  /** Where the house stands, in steps. */
  houseAt?: Cell;
  /** 2 = positions are in half-tile steps. Records saved before that were in whole tiles and are doubled on reading. */
  grid?: number;
  grand?: boolean; regalia?: boolean;
};
export const DEFAULT_RECORD: PlotRecord = { house: "cottage", yard: "grassy", placed: {}, stored: [], grid: 2 };

/** Parse and check a record. `owned` is the set of drop ids the register grants; null means "do not check ownership". */
export function parsePlot(raw: unknown, owned: Set<string> | null): { ok: true; plot: PlotRecord } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "plot must be an object" };
  const r = raw as Record<string, unknown>;
  const scale = r.grid === 2 ? 1 : 2; // an older record counted whole tiles
  const house = HOUSES.includes(r.house as HouseStyle) ? (r.house as HouseStyle) : DEFAULT_RECORD.house;
  const yard = YARDS.includes(r.yard as YardStyle) ? (r.yard as YardStyle) : DEFAULT_RECORD.yard;
  const cellOf = (v: unknown): Cell | null => {
    const c = v as Partial<Cell> | null;
    return c && Number.isInteger(c.col) && Number.isInteger(c.row) ? { col: (c.col as number) * scale, row: (c.row as number) * scale } : null;
  };
  // The house: where it was put if that is a fair spot, else where houses stand by default.
  const wantHouse = r.grid === 2 ? cellOf(r.houseAt) : null;
  const houseAt = wantHouse && houseFits(wantHouse) ? wantHouse : HOUSE_DEFAULT;
  const home = houseRect(houseAt);
  // Things turned to face the other way (drawn mirrored), and flat ground pieces given a quarter turn.
  const list = (v: unknown, verb: string, allow: (id: string) => boolean = () => true): string[] | string => {
    const out: string[] = [];
    for (const id of Array.isArray(v) ? v : []) {
      if (typeof id !== "string" || !allow(id)) continue;
      if (owned && !owned.has(id)) return `not yours to ${verb}: ${id}`;
      if (!out.includes(id)) out.push(id);
    }
    return out;
  };
  const flipped = list(r.flipped, "turn");
  if (typeof flipped === "string") return { ok: false, error: flipped };
  const turned = list(r.turned, "turn", canTurn);
  if (typeof turned === "string") return { ok: false, error: turned };
  const big = list(r.big, "size", canGrow);
  if (typeof big === "string") return { ok: false, error: big };
  const placed: Record<string, Cell> = {};
  const used: Rect[] = [];
  const rawPlaced = (r.placed && typeof r.placed === "object" ? r.placed : {}) as Record<string, unknown>;
  for (const [id, v] of Object.entries(rawPlaced)) {
    if (owned && !owned.has(id)) return { ok: false, error: `not yours to place: ${id}` };
    const cell = cellOf(v);
    if (!cell) return { ok: false, error: `bad cell for ${id}` };
    const rect = rectOf(id, cell, turned.includes(id), big.includes(id));
    if (!fitsRect(rect, home, [])) return { ok: false, error: `${id} is on the house or outside the fence` };
    if (used.some((o) => overlaps(rect, o))) return { ok: false, error: `two things in the same place (${id})` };
    used.push(rect);
    placed[id] = cell;
  }
  const stored: string[] = [];
  for (const id of Array.isArray(r.stored) ? r.stored : []) {
    if (typeof id !== "string") continue;
    if (owned && !owned.has(id)) return { ok: false, error: `not yours to store: ${id}` };
    if (placed[id]) return { ok: false, error: `${id} is both placed and stored` };
    if (!stored.includes(id)) stored.push(id);
  }
  return { ok: true, plot: { house, yard, placed, stored, flipped, turned, big, houseAt, grid: 2, grand: r.grand === true, regalia: r.regalia === true } };
}
