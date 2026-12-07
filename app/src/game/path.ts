/**
 * A small grid pathfinder for townsfolk who need to get somewhere on purpose
 * (the tour guide). Cells are 32px; a cell is blocked when any static body in
 * the scene's walls overlaps it (with a margin so sprites do not scrape
 * corners); cobbled cells cost less, so a guide walks the paths like anyone
 * else in town. A* with eight neighbours and no corner cutting.
 */
import Phaser from "phaser";
import { TILE } from "./art";

export type Pt = { x: number; y: number };

export class GridPath {
  private blocked: Uint8Array;
  constructor(
    private cols: number,
    private rows: number,
    walls: Phaser.Physics.Arcade.StaticGroup,
    private cheap: (cx: number, cy: number) => boolean,
    margin = 3,
    /** The walker's feet body, relative to its sprite position (townsfolk: 16x10, just below the middle). */
    feet: { dx: number; dy: number; w: number; h: number } = { dx: -8, dy: 12, w: 16, h: 10 }
  ) {
    this.blocked = new Uint8Array(cols * rows);
    const rects: Phaser.Geom.Rectangle[] = [];
    for (const child of walls.getChildren()) {
      const b = (child as Phaser.GameObjects.GameObject & { body?: Phaser.Physics.Arcade.StaticBody }).body;
      if (b) rects.push(new Phaser.Geom.Rectangle(b.x - margin, b.y - margin, b.width + margin * 2, b.height + margin * 2));
    }
    // A cell is open when a townsperson's feet (a 16x10 body) fit at its centre without touching a block.
    for (let cy = 0; cy < rows; cy++) {
      for (let cx = 0; cx < cols; cx++) {
        const at = new Phaser.Geom.Rectangle(cx * TILE + TILE / 2 + feet.dx, cy * TILE + TILE / 2 + feet.dy, feet.w, feet.h);
        if (cx === 0 || cy === 0 || cx === cols - 1 || cy === rows - 1 || rects.some((r) => Phaser.Geom.Intersects.RectangleToRectangle(r, at))) this.blocked[cy * cols + cx] = 1;
      }
    }
  }

  isBlocked(cx: number, cy: number): boolean {
    return cx < 0 || cy < 0 || cx >= this.cols || cy >= this.rows || this.blocked[cy * this.cols + cx] === 1;
  }

  /** The point itself when its cell is free, else the centre of the nearest free cell (for placing someone sensibly). */
  snap(p: Pt): Pt {
    const c = this.nearestFree(p);
    if (c.cx === Math.floor(p.x / TILE) && c.cy === Math.floor(p.y / TILE)) return p;
    return { x: c.cx * TILE + TILE / 2, y: c.cy * TILE + TILE / 2 };
  }

  /** Nearest unblocked cell to a point (the point's own cell when it is free). */
  private nearestFree(p: Pt): { cx: number; cy: number } {
    const cx0 = Math.floor(p.x / TILE), cy0 = Math.floor(p.y / TILE);
    if (!this.isBlocked(cx0, cy0)) return { cx: cx0, cy: cy0 };
    for (let r = 1; r < 6; r++) {
      let best: { cx: number; cy: number; d: number } | null = null;
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const cx = cx0 + dx, cy = cy0 + dy;
        if (this.isBlocked(cx, cy)) continue;
        const d = Math.hypot(cx * TILE + TILE / 2 - p.x, cy * TILE + TILE / 2 - p.y);
        if (!best || d < best.d) best = { cx, cy, d };
      }
      if (best) return best;
    }
    return { cx: cx0, cy: cy0 };
  }

  /**
   * Waypoints (cell centres) from `from` to `to`, ending on `to` itself when its cell is free. Empty when unreachable.
   * `avoid` marks extra points as blocked for this search only (something standing in the way right now).
   */
  find(from: Pt, to: Pt, avoid: Pt[] = []): Pt[] {
    const s = this.nearestFree(from), g = this.nearestFree(to);
    const key = (cx: number, cy: number) => cy * this.cols + cx;
    const avoidKeys = new Set(avoid.map((p) => key(Math.floor(p.x / TILE), Math.floor(p.y / TILE))));
    avoidKeys.delete(key(s.cx, s.cy));
    avoidKeys.delete(key(g.cx, g.cy));
    const isBlocked = (cx: number, cy: number) => this.isBlocked(cx, cy) || avoidKeys.has(key(cx, cy));
    const open = new Map<number, number>(); // key → f
    const gScore = new Map<number, number>();
    const came = new Map<number, number>();
    const h = (cx: number, cy: number) => { const dx = Math.abs(cx - g.cx), dy = Math.abs(cy - g.cy); return Math.max(dx, dy) + 0.41 * Math.min(dx, dy); };
    const sk = key(s.cx, s.cy), gk = key(g.cx, g.cy);
    gScore.set(sk, 0);
    open.set(sk, h(s.cx, s.cy));
    const closed = new Set<number>();
    while (open.size) {
      let cur = -1, curF = Infinity;
      for (const [k, f] of open) if (f < curF) { cur = k; curF = f; }
      if (cur === gk) break;
      open.delete(cur);
      closed.add(cur);
      const cx = cur % this.cols, cy = Math.floor(cur / this.cols);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = cx + dx, ny = cy + dy;
        if (isBlocked(nx, ny)) continue;
        if (dx && dy && (isBlocked(cx + dx, cy) || isBlocked(cx, cy + dy))) continue; // no corner cutting
        const nk = key(nx, ny);
        if (closed.has(nk)) continue;
        const step = (dx && dy ? 1.41 : 1) * (this.cheap(nx, ny) ? 1 : 1.8);
        const tentative = (gScore.get(cur) ?? Infinity) + step;
        if (tentative < (gScore.get(nk) ?? Infinity)) {
          came.set(nk, cur);
          gScore.set(nk, tentative);
          open.set(nk, tentative + h(nx, ny));
        }
      }
    }
    if (!came.has(gk) && sk !== gk) return [];
    const cells: number[] = [];
    for (let k = gk; k !== sk; k = came.get(k)!) cells.push(k);
    cells.reverse();
    const pts = cells.map((k) => ({ x: (k % this.cols) * TILE + TILE / 2, y: Math.floor(k / this.cols) * TILE + TILE / 2 }));
    // End exactly on the requested point when its own cell is free.
    const toFree = !this.isBlocked(Math.floor(to.x / TILE), Math.floor(to.y / TILE));
    if (toFree) { if (pts.length) pts[pts.length - 1] = { x: to.x, y: to.y }; else pts.push({ x: to.x, y: to.y }); }
    return pts;
  }
}
