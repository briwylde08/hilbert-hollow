/**
 * Your plot. Built entirely from the register: every winning politician you
 * backed dropped their item here; every loser left you a sticker. Walk over
 * a new arrival to collect it.
 */
import Phaser from "phaser";
import { byId } from "../content";
import { earnedDrops, type DropKind } from "../drops";
import { personAt } from "../seats";
import { EFFECTS, FRIDAY_EFFECTS, QUIET, attachEffects, extraEffect } from "./effects";
import { EV, bus, state } from "../state";
import { Doorways, Player, nearest, type Hotspot } from "./Player";
import { homeOpen } from "./HomeScene";
import type { ItemSound } from "../../../shared/sounds";
import { makeTextures } from "./textures";
import { TILE, block, paintWang, paintWangWhere, preloadArt } from "./art";
import { SEASON } from "./season";
import { Footsteps, preloadAudio, setAmbience, setMusic, playClip, sfx } from "./audio";
import { rng } from "./wander";
import { H, W } from "./SquareScene";
import { type Cell, COLS, DEFAULT_RECORD, FENCE, GATE, HOUSE_DEFAULT, HOUSE_FOOT, type PlotRecord, ROWS, type Rect, STEP, STICKERS, BIG, canGrow, canTurn, fitsRect, pileLayers, footprintOf, freeCells, houseFits, houseRect, pathVertex, rectOf } from "./plot";
import { cachedPlot, copyRecord, savePlot, savesHeld, syncPlot } from "../plotstore";
import { promiseOf } from "../policies";
import { api, type CitizenHistory } from "../api";
import type { Look } from "../look";

type Drop = { id: string; kind: DropKind; politician: number; key: string; label: string; x: number; y: number; cell: Cell; foot: { w: number; h: number }; url?: string; sound?: ItemSound | null; soundClip?: string | null };

/** The name of the house's sprite: it is dragged like a prize, but it is not one. */
const HOUSE_NAME = "house";
const isTurned = (rec: PlotRecord, id: string) => rec.turned?.includes(id) === true;
/** The ground a drop covers with its corner at `at`, given how the record has it turned. */
const isBig = (rec: PlotRecord, id: string) => rec.big?.includes(id) === true;
/** How a thing is shown: turned, mirrored, doubled. Turning and doubling change the ground it covers. */
type Shape = { turned: boolean; flipped: boolean; big: boolean };
const rectFor = (rec: PlotRecord, id: string, at: Cell): Rect => rectOf(id, at, isTurned(rec, id), isBig(rec, id));
const centreOfRect = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
/** The corner (in steps) that puts a footprint of that size with its middle nearest (cx, cy). */
const cornerFor = (w: number, h: number, cx: number, cy: number): Cell => ({ col: Math.round((cx - w / 2) / STEP), row: Math.round((cy - h / 2) / STEP) });

/**
 * The sticker pile's picture for a count: the one sticker drawn in layers, each a little up and to the right of the
 * last, with the count on the front. Drawn here from the sticker's own picture, so no new art is needed.
 */
function pileTexture(scene: Phaser.Scene, count: number): string {
  const key = `sticker-pile-${count}`;
  if (scene.textures.exists(key)) return key;
  if (count < 2 || !scene.textures.exists("art-item-sticker")) return "art-item-sticker";
  const src = scene.textures.get("art-item-sticker").getSourceImage() as HTMLImageElement;
  const layers = pileLayers(count), dx = 2, dy = 3;
  const tex = scene.textures.createCanvas(key, src.width + dx * (layers - 1), src.height + dy * (layers - 1));
  if (!tex) return "art-item-sticker";
  const ctx = tex.getContext();
  ctx.imageSmoothingEnabled = false;
  for (let i = 0; i < layers; i++) ctx.drawImage(src, dx * i, dy * (layers - 1 - i));
  const text = `×${count}`;
  ctx.font = "bold 10px monospace";
  const tw = Math.ceil(ctx.measureText(text).width) + 4;
  ctx.fillStyle = "#2b1d12";
  ctx.fillRect(tex.width - tw, tex.height - 12, tw, 12);
  ctx.fillStyle = "#f1e6c8";
  ctx.textBaseline = "middle";
  ctx.fillText(text, tex.width - tw + 2, tex.height - 6);
  tex.refresh();
  return key;
}

/**
 * Everything the register says you earned (app/src/drops.ts), with each
 * cycle's generated object filled in from the policy of that cycle (its
 * PixelLab sprite from the Worker, or a parcel when none exists).
 */
async function dropsFor(wallet: string, rec: PlotRecord, visit: Visiting | null): Promise<Drop[]> {
  const out: Drop[] = [];
  for (const e of visit ? earnedDrops(visit.history, { species: visit.look?.species, name: visit.name }) : earnedDrops(state.history)) {
    let key = e.key, label = e.label, url: string | undefined = e.url, sound: ItemSound | null = null, soundClip: string | null = null;
    if (e.kind === "object") {
      const p = personAt(e.politician, { cycle: e.cycle }, visit ? visit.history : state.history)!;
      const pr = await promiseOf(p, e.cycle!);
      key = pr.sprite ? `policy-${e.cycle}-${p.id}` : "art-item-parcel";
      label = `${pr.item.label} (from ${p.name})`;
      url = pr.sprite ?? undefined;
      sound = pr.sound ?? null;
      soundClip = pr.soundClip ?? null;
    }
    out.push({ id: e.id, kind: e.kind, politician: e.politician, key, label, x: 0, y: 0, cell: { col: 0, row: 0 }, foot: footprintOf(e.id), url, sound, soundClip });
  }
  void wallet;
  void rec;
  return out;
}

/**
 * Every drop gets an anchor cell: the one you put it on if the record has it
 * and it still fits, else a deterministic free spot from the drop id (stepping
 * past taken ones), so a plot looks the same every visit until rearranged.
 * Big things are placed first so they find room. Returns the ids that found
 * no room at all.
 */
function assignCells(drops: Drop[], wallet: string, rec: PlotRecord): string[] {
  const overflow: string[] = [];
  const free = freeCells();
  const home = houseRect(rec.houseAt ?? HOUSE_DEFAULT);
  const taken: Rect[] = [];
  const layout = rec.placed;
  const placedHere = new Set<string>();
  const order = [...drops].sort((a, b) => b.foot.w * b.foot.h - a.foot.w * a.foot.h);
  const tryAt = (d: Drop, at: Cell) => {
    const r = rectFor(rec, d.id, at);
    if (!fitsRect(r, home, taken)) return false;
    d.cell = at;
    taken.push(r);
    return true;
  };
  for (const d of order) {
    const at = layout[d.id];
    if (at && tryAt(d, at)) placedHere.add(d.id);
    else if (at) delete layout[d.id]; // it no longer fits where the record has it: the record must not go on claiming that spot
  }
  for (const d of order) {
    if (placedHere.has(d.id)) continue;
    let h = 7;
    for (const ch of d.id + wallet) h = (h * 33 + ch.charCodeAt(0)) >>> 0;
    let found = false;
    for (let i = 0; i < free.length && !found; i++) found = tryAt(d, free[(h + i * 7) % free.length]);
    if (!found) overflow.push(d.id); // the lawn is full: this one goes into storage
  }
  for (const d of drops) { const p = centreOfRect(rectFor(rec, d.id, d.cell)); d.x = p.x; d.y = p.y; }
  return overflow;
}

/** Another citizen's plot, fetched for a visit: what they have earned and how they have arranged it. Read-only. */
type Visiting = { wallet: string; name: string; look: Look | null; rec: PlotRecord; history: CitizenHistory };
const visits = new Map<string, Visiting>();

function collectedKey(wallet: string) {
  return `townhall:collected:${wallet}`;
}

export class PlotScene extends Phaser.Scene {
  private player!: Player;
  private hotspots: Hotspot[] = [];
  private prompt!: Phaser.GameObjects.Text;
  private steps!: Footsteps;
  private doorways = new Doorways();
  private fromHome = false; // back out of the house: you arrive at its door
  private doorAt: { x: number; y: number } | null = null; // the middle of your own front doorstep
  private arrive: { x: number; y: number } | null = null;
  private hover: string | null = null; // the collected item under the pointer, for the prompt
  private dragging = false;
  private cursor!: Phaser.GameObjects.Rectangle; // the ground under a dragged thing, green or red
  private house: Cell = HOUSE_DEFAULT; // where the house stands this visit
  private held: { x: number; y: number } | null = null; // the middle of what the pointer is dragging
  private warned = false; // the "could not fetch your plot" notice has been shown

  /** Fetch this wallet's saved plot; on network trouble keep trying while the scene is open. */
  private bring(wallet: string) {
    void syncPlot(wallet)
      .then((got) => {
        if (!got || !this.scene.isActive() || state.session?.wallet !== wallet || this.wanted) return;
        if (this.warned) bus.emit(EV.toast, "Your plot is here. Changes are kept from now on.", "ok");
        this.warned = false;
        if (got === "changed") this.scene.restart();
        else if (got === "first") {
          savePlot(wallet, copyRecord(DEFAULT_RECORD));
          bus.emit(EV.openPlot, true);
        }
      })
      .catch(() => {
        if (!this.scene.isActive() || state.session?.wallet !== wallet) return;
        if (savesHeld(wallet) && !this.warned) {
          this.warned = true;
          bus.emit(EV.toast, "Could not fetch your plot just now. Still trying; changes made before it arrives will not be kept.", "err");
        }
        this.time.delayedCall(5000, () => { if (state.session?.wallet === wallet && !this.wanted) this.bring(wallet); });
      });
  }
  private tip!: Phaser.GameObjects.Text; // what the pointer is over
  private labels = new Map<string, string>(); // drop id → what it is
  private sounds = new Map<string, { clip: string | null; standing: ItemSound | null }>(); // drop id → its noise, for the few that make one: its own clip, else a standing one
  private fx = new Map<string, () => void>(); // drop id → remove its effects
  private seed = 0; // per-wallet seed for the random extra effect
  private cells = new Map<string, Cell>(); // where every drop currently sits
  private rec: PlotRecord = DEFAULT_RECORD; // this visit's copy of the plot record
  private dragWas: Shape | null = null; // how the thing being dragged was shown when the drag began
  private carrying: { id: string; sprite: Phaser.GameObjects.Image; from: Cell; at: Cell; was: Shape } | null = null; // picked up with the keyboard
  private pending = new Map<string, { sprite: Phaser.GameObjects.Image; sparkle: Phaser.GameObjects.Image; drop: Drop }>();
  private wanted: { wallet: string; name: string; look: Look | null } | null = null; // whose plot to show, when not your own
  private visit: Visiting | null = null; // their plot, once fetched

  constructor() {
    super("Plot");
  }

  /** Always told whose plot: `{ visit: null }` for your own (Phaser otherwise remembers the last visit). */
  init(data?: { visit?: { wallet: string; name: string; look: Look | null } | null; fromHome?: boolean }) {
    this.doorways = new Doorways(); // arriving at the gate does not send you back out
    this.fromHome = data?.fromHome === true;
    this.doorAt = null;
    if (data && "visit" in data) this.wanted = data.visit ?? null;
  }

  preload() {
    preloadArt(this);
    preloadAudio(this);
  }

  create() {
    makeTextures(this);
    this.hotspots = [];
    this.pending.clear();
    this.cameras.main.setBackgroundColor(SEASON.sky);
    this.cameras.main.fadeIn(250, 0, 0, 0);
    this.physics.world.setBounds(48, 56, W - 96, H - 112);

    // Visiting: fetch their record and history once, then draw. Until they arrive the yard is bare.
    this.visit = this.wanted ? visits.get(this.wanted.wallet) ?? null : null;
    state.visiting = this.wanted?.wallet ?? null;
    if (this.wanted && !this.visit) {
      const w = this.wanted;
      void Promise.all([api.plot(w.wallet), api.citizen(w.wallet)])
        .then(([p, history]) => {
          visits.set(w.wallet, { ...w, rec: copyRecord(p.plot ?? DEFAULT_RECORD), history });
          setTimeout(() => visits.delete(w.wallet), 60_000); // a later visit reads it fresh
          if (this.scene.isActive() && this.wanted?.wallet === w.wallet) this.scene.restart();
        })
        .catch(() => bus.emit(EV.toast, `Could not find the way to ${w.name}'s plot. Try again in a moment.`, "err"));
    }
    const mine = !this.wanted;
    const wallet = this.wanted?.wallet ?? state.session?.wallet ?? "visitor";
    const cached = mine ? cachedPlot(wallet) : this.visit?.rec ?? null;
    this.rec = copyRecord(cached ?? DEFAULT_RECORD);
    const rec = this.rec;
    this.house = rec.houseAt && houseFits(rec.houseAt) ? rec.houseAt : HOUSE_DEFAULT;
    const house = this.house, home = houseRect(house);
    const onPath = (vx: number, vy: number) => pathVertex(vx, vy, house);
    this.fx.clear();
    this.seed = [...wallet].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 17);
    const cols = Math.ceil(W / TILE), rows = Math.ceil(H / TILE);

    // The Worker's copy wins over the cache; a first visit (no copy anywhere) opens the customize panel.
    // Once per wallet per page load. Until the register answers, a device with nothing cached saves nothing.
    if (mine && state.session) this.bring(wallet);

    // Ground: the yard recipe over the cell grid. Grassy: sage grass, patchy snow banked
    // against the fence and never touching the path, a few small soil patches, snow outside.
    // Rocky swaps the soil for gravel in bigger patches with less snow; woodland for moss in soft patches.
    const recipe = {
      grassy: { sheet: SEASON.dirt, patches: 4, radius: 1.05, snow: 0.9 },
      rocky: { sheet: "tiles-winter-gravel", patches: 3, radius: 1.7, snow: 0.7 },
      woodland: { sheet: "tiles-winter-moss", patches: 5, radius: 1.4, snow: 0.8 },
    }[rec.yard];
    const seed = [...wallet].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 11);
    const nz = rng(seed);
    const noise: number[][] = [];
    for (let y = 0; y <= rows; y++) noise.push(Array.from({ length: cols + 1 }, () => nz()));
    const smooth = (vx: number, vy: number) => {
      let t = 0, n = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const r = noise[vy + dy]?.[vx + dx]; if (r != null) { const w = 3 - Math.max(Math.abs(dx), Math.abs(dy)); t += r * w; n += w; } }
      return t / n;
    };
    const nearPath = (vx: number, vy: number) => {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (onPath(vx + dx, vy + dy)) return true;
      return false;
    };
    const underHouse = (vx: number, vy: number) => vx * TILE >= home.x - TILE && vx * TILE <= home.x + home.w + TILE && vy * TILE >= home.y - TILE && vy * TILE <= home.y + home.h + TILE;
    // Soil: three or four small patches from the same seed, kept off the path and the house.
    const soilSeeds: { x: number; y: number }[] = [];
    const sr = rng(seed ^ 0x5eed);
    while (soilSeeds.length < recipe.patches) {
      const c = { x: 8 + Math.floor(sr() * 18), y: 3 + Math.floor(sr() * 10) };
      if (!nearPath(c.x, c.y) && !underHouse(c.x, c.y) && soilSeeds.every((o) => Math.hypot(o.x - c.x, o.y - c.y) > 5)) soilSeeds.push(c);
    }
    // Small patches: one or two tiles across, soft edges from the Wang fringe.
    const soil = (vx: number, vy: number) => !nearPath(vx, vy) && !underHouse(vx, vy) && soilSeeds.some((c) => Math.hypot(c.x - vx, (c.y - vy) * 1.3) <= recipe.radius);
    const outsideFence = (vx: number, vy: number) => vx <= 1 || vx >= cols - 1 || vy <= 1 || vy >= rows - 1;
    const cover = (vx: number, vy: number) => {
      if (SEASON.cover == null) return false;
      if (nearPath(vx, vy) || soil(vx, vy)) return false;
      if (outsideFence(vx, vy)) return true; // drifts against the fence
      return smooth(vx, vy) > 1 - SEASON.coverAmount * recipe.snow;
    };
    if (SEASON.cover) paintWang(this, SEASON.cover, cols, rows, cover, 0);
    else this.add.rectangle(0, 0, W, H, 0x6f8a4a).setOrigin(0);
    paintWangWhere(this, this.textures.exists(recipe.sheet) ? recipe.sheet : SEASON.dirt, soil, () => true, 0.4);
    paintWangWhere(this, SEASON.paving, onPath, () => true, 0.5);

    // The picket fence, with the gate gap at the bottom centre.
    const walls = this.physics.add.staticGroup();
    const { top, bottom, left, right } = FENCE;
    const gateL = GATE.c0 * TILE, gateR = (GATE.c1 + 1) * TILE;
    for (let x = left; x <= right; x += TILE) {
      this.add.image(x, top, "art-fence").setDepth(2);
      if (x + 12 < gateL || x - 12 > gateR) this.add.image(x, bottom, "art-fence").setDepth(2 + bottom / 1000);
    }
    for (let y = top + TILE; y < bottom; y += TILE) {
      this.add.image(left, y, "art-fence").setAngle(90).setDepth(2 + y / 1000);
      this.add.image(right, y, "art-fence").setAngle(90).setDepth(2 + y / 1000);
    }
    block(this, walls, left - 8, top - 6, right - left + 16, 12);
    block(this, walls, left - 8, bottom - 6, gateL - 8 - (left - 8), 12);
    block(this, walls, gateR + 8, bottom - 6, right + 8 - (gateR + 8), 12);
    block(this, walls, left - 6, top, 12, bottom - top);
    block(this, walls, right - 6, top, 12, bottom - top);

    // The house: a facade on its footprint, its doorway left open so you can stand on the step. It can be dragged
    // to another spot like a prize; the path is laid to its door wherever it goes.
    const houseKey = rec.grand && this.textures.exists(`art-house-${rec.house}-grand`) ? `art-house-${rec.house}-grand` : `art-house-${rec.house}`;
    const hx = home.x + home.w / 2, hy = home.y + home.h;
    if (this.textures.exists(houseKey)) {
      const facade = this.add.image(hx, hy, houseKey).setOrigin(0.5, 1).setDepth(3 + hy / 1000).setName(HOUSE_NAME);
      if (mine && state.session) {
        facade.setInteractive({ useHandCursor: true });
        this.input.setDraggable(facade, true);
      }
    }
    block(this, walls, home.x + 4, home.y + 24, home.w - 8, home.h - 28);
    if (mine) {
      // The front door: Enter opens the plot panel. Once office has been won in two terms, walking in goes inside.
      const door: Hotspot = { x: hx, y: hy + 10, radius: 26, label: "", act: () => bus.emit(EV.openPlot, false) };
      const name = () => { door.label = homeOpen(state.history) ? "walk in to go inside  ·  Enter: customize your plot" : "Enter: customize your plot"; };
      name();
      bus.on(EV.history, name);
      this.events.once("shutdown", () => bus.off(EV.history, name));
      this.hotspots.push(door);
      this.doorAt = { x: hx, y: hy };
      if (this.fromHome) this.arrive = { x: hx, y: hy + 22 };
    }

    // The plot's name on a small plate, readable over snow or grass.
    this.add
      .text(left + 10, top, `${mine ? "your plot" : `${this.wanted!.name}'s plot`}  ·  ${wallet.slice(0, 4)}…${wallet.slice(-4)}`, { fontFamily: "monospace", fontSize: "13px", color: "#f1e6c8", backgroundColor: "#2b1d12dd", padding: { x: 8, y: 3 } })
      .setOrigin(0, 0.5)
      .setDepth(5);

    // Gate back to the square
    // Its sign sits on the fence beside the opening, clear of the prompt bar that runs along the bottom.
    this.add.text(gateR + 12, bottom, "← the square", { fontFamily: "monospace", fontSize: "12px", color: "#f1e6c8", backgroundColor: "#2b1d12dd", padding: { x: 6, y: 2 } }).setOrigin(0, 0.5).setDepth(5);
    this.hotspots.push({ x: W / 2, y: bottom, radius: 44, walk: 24, label: "walk out the gate to go back to the square", act: () => this.scene.start("Square", { fromPlot: true }) });

    this.player = new Player(this, this.arrive?.x ?? W / 2, this.arrive?.y ?? bottom - 36, state.session?.wallet ?? "visitor");
    this.arrive = null;
    this.physics.add.collider(this.player.sprite, walls);
    this.steps = new Footsteps(this, this.player.sprite, () => (SEASON.cover ? "step-snow" : "step-cobble"));
    setAmbience(this, "amb-square");
    setMusic(this, "music-town");
    this.prompt = this.add
      .text(W / 2, H - 16, "", { fontFamily: "monospace", fontSize: "14px", color: "#fff", backgroundColor: "#00000099", padding: { x: 8, y: 4 } })
      .setOrigin(0.5, 1)
      .setDepth(50);
    this.input.keyboard!.on("keydown-ENTER", () => this.interact());
    this.input.keyboard!.on("keydown-E", () => this.interact(false)); // E sits beside the walking keys: it never picks a thing up by accident
    // Holding a thing with the keyboard stops the citizen walking, so make it easy to let go: a click anywhere sets it down.
    this.input.on("pointerdown", () => { if (this.carrying && !state.busy) this.setDown(wallet, false); });
    // Keyboard arranging: Enter beside a collected prize lifts it, arrows move it a cell, Enter sets it down, Esc puts it back.
    this.input.keyboard!.on("keydown-ESC", () => !state.busy && this.carrying && this.setDown(wallet, true));
    this.input.keyboard!.on("keydown-R", () => this.turn(wallet));
    this.input.keyboard!.on("keydown-B", () => this.grow(wallet));
    this.input.keyboard!.on("keydown-P", () => this.putAway(wallet));
    this.input.keyboard!.on("keydown-SPACE", () => this.tryIt());
    for (const [key, dc, dr] of [["LEFT", -1, 0], ["RIGHT", 1, 0], ["UP", 0, -1], ["DOWN", 0, 1]] as const) {
      this.input.keyboard!.on(`keydown-${key}`, () => this.nudge(dc, dr));
    }

    // Collected things, and the house, can be dragged around the plot; the arrangement is remembered per wallet.
    this.input.on("dragstart", (_p: Phaser.Input.Pointer, obj: Phaser.GameObjects.Image) => {
      this.dragging = true;
      this.held = null;
      this.tip.setVisible(false);
      this.fx.get(obj.name)?.();
      this.fx.delete(obj.name);
      obj.setDepth(45);
      if (obj.name !== HOUSE_NAME) {
        this.dragWas = this.shapeOf(obj.name);
        obj.setScale(this.scaleOf(obj.name) * 1.1);
      }
      sfx(this, "tick", 0.4);
    });
    this.input.on("drag", (_p: Phaser.Input.Pointer, obj: Phaser.GameObjects.Image, x: number, y: number) => {
      // Phaser hands over where the sprite's origin would go; work from the middle of the footprint instead.
      const size = this.sizeOf(obj.name);
      const mid = { x: Phaser.Math.Clamp(x, TILE, W - TILE), y: Phaser.Math.Clamp(this.originToMid(obj.name, y, size.h), TILE, H - TILE) };
      this.held = mid;
      this.poseAt(obj, mid.x, mid.y);
      const corner = cornerFor(size.w, size.h, mid.x, mid.y);
      const ok = this.fitsAt(obj.name, corner);
      this.cursor.setPosition(corner.col * STEP + size.w / 2, corner.row * STEP + size.h / 2).setSize(size.w, size.h).setVisible(true).setFillStyle(ok ? 0x7bd47b : 0xd45a5a, 0.35);
    });
    this.input.on("dragend", (_p: Phaser.Input.Pointer, obj: Phaser.GameObjects.Image) => {
      this.dragging = false;
      this.cursor.setVisible(false);
      const size = this.sizeOf(obj.name);
      const mid = this.held;
      this.held = null;
      const want = mid ? cornerFor(size.w, size.h, mid.x, mid.y) : null;
      const good = !!want && this.fitsAt(obj.name, want);
      if (obj.name === HOUSE_NAME) {
        sfx(this, good ? "paper" : "tick", 0.35);
        if (good && (want!.col !== this.house.col || want!.row !== this.house.row)) {
          this.rec.houseAt = want!;
          savePlot(wallet, this.rec);
        }
        return void this.scene.restart(); // the path, the ground and the walls are laid again around it
      }
      const target = good ? want! : this.backTo(obj, this.cells.get(obj.name)!, this.dragWas ?? this.shapeOf(obj.name));
      this.dragWas = null;
      this.settle(obj, target);
      this.rec.placed[obj.name] = target;
      savePlot(wallet, this.rec);
      sfx(this, good ? "paper" : "tick", 0.35);
    });
    this.cursor = this.add.rectangle(0, 0, TILE, TILE, 0x7bd47b, 0.35).setVisible(false).setDepth(44);
    this.input.on("gameobjectover", (_p: Phaser.Input.Pointer, obj: Phaser.GameObjects.GameObject) => {
      this.hover = obj.name;
      const img = obj as Phaser.GameObjects.Image;
      const label = obj.name === HOUSE_NAME ? "your house" : this.labels.get(obj.name);
      if (label && !this.dragging) this.tip.setText(label).setPosition(img.x, img.getTopCenter().y - 6).setVisible(true);
    });
    this.input.on("gameobjectout", () => { this.hover = null; this.tip.setVisible(false); });
    this.tip = this.add
      .text(0, 0, "", { fontFamily: "monospace", fontSize: "12px", color: "#f1e6c8", backgroundColor: "#2b1d12dd", padding: { x: 6, y: 3 } })
      .setOrigin(0.5, 1)
      .setDepth(48)
      .setVisible(false);

    this.layout(wallet);
    if (mine) bus.on(EV.history, () => this.layout(wallet), this);
    const redraw = () => this.scene.isActive() && this.scene.restart();
    bus.on(EV.plotChanged, redraw);
    this.events.once("shutdown", () => { bus.off(EV.history, undefined, this); bus.off(EV.plotChanged, redraw); });
  }

  private layout(wallet: string) {
    if (this.wanted && !this.visit) return; // still on the way to their plot
    void dropsFor(wallet, this.rec, this.visit).then((drops) => {
      drops = drops.filter((d) => !this.rec.stored.includes(d.id)); // put away: not on the lawn
      const overflow = assignCells(drops, wallet, this.rec);
      if (overflow.length && this.wanted) drops = drops.filter((d) => !overflow.includes(d.id)); // not ours to put away
      else if (overflow.length) {
        // No room left: the newest arrivals wait in storage rather than vanish. Nothing is lost.
        this.rec.stored.push(...overflow.filter((id) => !this.rec.stored.includes(id)));
        savePlot(wallet, this.rec);
        drops = drops.filter((d) => !overflow.includes(d.id));
        bus.emit(EV.toast, `Your lawn is full. ${overflow.length} new ${overflow.length === 1 ? "thing went" : "things went"} into storage; place them from the plot panel.`, "ok");
      }
      if (!this.scene.isActive()) return;
      // Policy sprites come from the Worker; load the ones this plot needs, then place.
      const missing = drops.filter((d) => d.url && !this.textures.exists(d.key));
      if (!missing.length) return this.place(wallet, drops);
      for (const d of missing) this.load.image(d.key, d.url!);
      this.load.once(Phaser.Loader.Events.COMPLETE, () => this.scene.isActive() && this.place(wallet, drops));
      this.load.start();
    });
  }

  private place(wallet: string, drops: Drop[]) {
    const collected = new Set<string>(JSON.parse(localStorage.getItem(collectedKey(wallet)) ?? "[]"));
    this.cells.clear();
    this.labels.clear();
    this.sounds.clear();
    for (const d of drops) { this.cells.set(d.id, d.cell); this.labels.set(d.id, d.label); if (d.sound || d.soundClip) this.sounds.set(d.id, { clip: d.soundClip ?? null, standing: d.sound ?? null }); }
    // A sprite that failed to load shows the standing shape instead.
    // The sticker pile is drawn here, for however many it holds today.
    for (const d of drops) if (d.id === STICKERS) d.key = pileTexture(this, Number(d.key.split("-").pop()) || 1);
    for (const d of drops) if (!this.textures.exists(d.key)) d.key = d.id === STICKERS ? "art-item-sticker" : "art-item-parcel";
    for (const [id, p] of this.pending) {
      if (!drops.find((d) => d.id === id)) {
        p.sprite.destroy();
        p.sparkle.destroy();
        this.pending.delete(id);
      }
    }
    for (const d of drops) {
      if (this.pending.has(d.id)) continue;
      const there = this.children.getByName(d.id) as Phaser.GameObjects.Image | null;
      if (there && d.id === STICKERS && there.texture.key !== d.key) there.setTexture(d.key); // another sticker joined the pile
      if (there) continue;
      const sprite = this.add.image(0, 0, d.key).setName(d.id).setScale(this.scaleOf(d.id));
      this.pose(sprite, d.cell);
      sprite.setFlipX(this.rec.flipped?.includes(d.id) === true);
      if (this.wanted) {
        // Someone else's yard: everything stands where they put it, names itself under the pointer, and cannot be moved.
        sprite.setInteractive();
        this.decorate(sprite);
        continue;
      }
      if (collected.has(d.id)) {
        this.makeMovable(sprite);
        this.decorate(sprite);
        continue;
      }
      sprite.setInteractive(); // hover names it; collecting makes it movable
      sprite.setAlpha(0.55);
      const sparkle = this.add.image(d.x + d.foot.w * 8, d.y - d.foot.h * 12, "sparkle").setDepth(40);
      this.tweens.add({ targets: sparkle, angle: 360, duration: 1800, repeat: -1 });
      this.tweens.add({ targets: sparkle, alpha: { from: 1, to: 0.3 }, duration: 600, yoyo: true, repeat: -1 });
      this.pending.set(d.id, { sprite, sparkle, drop: d });
    }
    const note = (this.children.getByName("empty-note") as Phaser.GameObjects.Text | null) ??
      this.add.text(W / 2, 70, "", { fontFamily: "monospace", fontSize: "12px", color: "#f1e6c8", backgroundColor: "#00000066", padding: { x: 4, y: 2 } }).setOrigin(0.5, 0).setDepth(5).setName("empty-note");
    note.setText(drops.length ? "" : this.wanted ? `${this.wanted.name} has not earned anything yet.` : "Nothing here yet. Back someone at a ministry and come back after the day closes.");
  }

  /** How much ground a thing covers, in pixels, as it is turned now. */
  private sizeOf(id: string): { w: number; h: number } {
    if (id === HOUSE_NAME) return { w: HOUSE_FOOT.w * TILE, h: HOUSE_FOOT.h * TILE };
    const r = rectFor(this.rec, id, { col: 0, row: 0 });
    return { w: r.w, h: r.h };
  }

  private shapeOf(id: string): Shape {
    return { turned: isTurned(this.rec, id), flipped: this.rec.flipped?.includes(id) === true, big: isBig(this.rec, id) };
  }

  private setShape(sprite: Phaser.GameObjects.Image, sh: Shape) {
    const id = sprite.name;
    const put = (list: string[] | undefined, on: boolean) => (on ? [...new Set([...(list ?? []), id])] : (list ?? []).filter((x) => x !== id));
    this.rec.turned = put(this.rec.turned, sh.turned);
    this.rec.flipped = put(this.rec.flipped, sh.flipped);
    this.rec.big = put(this.rec.big, sh.big);
    sprite.setFlipX(sh.flipped);
  }

  /**
   * Where a moved thing goes when it cannot stay where it was let go: back where it was lifted from. If it was turned
   * or sized while in the air and no longer fits there, it goes back the way it was when lifted.
   */
  private backTo(sprite: Phaser.GameObjects.Image, from: Cell, was: Shape): Cell {
    if (!this.fitsAt(sprite.name, from)) this.setShape(sprite, was);
    return from;
  }

  /** How many times its drawn size a thing is shown at: a day's prize the citizen has made bigger is doubled. */
  private scaleOf(id: string): number {
    return id !== HOUSE_NAME && isBig(this.rec, id) ? BIG : 1;
  }

  /** Flat ground pieces are drawn from their middle (so they can be turned); everything else stands on its feet. */
  private flat(id: string): boolean {
    return id !== HOUSE_NAME && id.endsWith(":ground");
  }

  /** From where Phaser would put a dragged sprite's origin to the middle of its footprint. */
  private originToMid(id: string, y: number, h: number): number {
    return this.flat(id) ? y : y - h / 2;
  }

  /** Draw a thing with the middle of its footprint at (cx, cy). */
  private poseAt(sprite: Phaser.GameObjects.Image, cx: number, cy: number) {
    const id = sprite.name;
    if (this.flat(id)) sprite.setOrigin(0.5, 0.5).setAngle(isTurned(this.rec, id) ? 90 : 0).setPosition(cx, cy);
    else sprite.setOrigin(0.5, 1).setPosition(cx, cy + this.sizeOf(id).h / 2);
  }

  /** Draw a thing on its corner cell, at the depth of its feet. */
  private pose(sprite: Phaser.GameObjects.Image, corner: Cell) {
    const size = this.sizeOf(sprite.name);
    this.poseAt(sprite, corner.col * STEP + size.w / 2, corner.row * STEP + size.h / 2);
    sprite.setDepth(this.depthFor(sprite.name, corner.row * STEP + size.h));
  }

  /** The ground every other placed thing covers. */
  private others(self: string): Rect[] {
    const out: Rect[] = [];
    for (const [id, at] of this.cells) if (id !== self) out.push(rectFor(this.rec, id, at));
    return out;
  }

  /** May this thing (a prize or the house) sit with its corner there: inside the fence and on nothing else. */
  private fitsAt(id: string, corner: Cell): boolean {
    if (id === HOUSE_NAME) return houseFits(corner, this.others(id));
    return fitsRect(rectFor(this.rec, id, corner), houseRect(this.house), this.others(id));
  }

  /** Ground pieces lie under everything else; objects and landmarks stack by their feet. */
  private depthFor(id: string, bottomY: number): number {
    return (id.endsWith(":ground") ? 2.2 : 3) + bottomY / 1000;
  }

  /** Put a sprite down on its corner cell and bring its effects back. */
  private settle(sprite: Phaser.GameObjects.Image, corner: Cell) {
    sprite.setScale(this.scaleOf(sprite.name));
    this.pose(sprite, corner);
    this.cells.set(sprite.name, corner);
    this.decorate(sprite);
  }

  /** Friday landmarks get their signature effects plus one random extra per plot; everyday objects now and then borrow a quiet one. */
  private decorate(sprite: Phaser.GameObjects.Image) {
    this.fx.get(sprite.name)?.();
    this.fx.delete(sprite.name);
    sprite.setScale(this.scaleOf(sprite.name)); // the old effects hand back the size they started from; this is its size now
    const parts = sprite.name.split(":");
    let h = this.seed;
    for (const ch of sprite.name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const rand = rng(h);
    let names: import("./effects").EffectName[] = [];
    if (parts[0] === "week" && parts[3] === "friday") {
      const sig = FRIDAY_EFFECTS[Number(parts[2])] ?? ["sparkles"];
      names = [...sig, extraEffect(h, sig)];
    } else if (parts[3] === "won" && parts.length === 4 && h % 3 === 0) {
      names = [QUIET[h % QUIET.length]];
    }
    if (!names.length) return;
    void EFFECTS;
    this.fx.set(sprite.name, attachEffects(this, sprite, names, rand));
  }

  /** A collected thing can be picked up with the mouse and put down on any free cell. */
  private makeMovable(sprite: Phaser.GameObjects.Image) {
    // The sprite may already be interactive (new arrivals are hoverable so they can name themselves), and
    // Phaser ignores a second setInteractive, so set the drag flag and the cursor explicitly.
    if (!sprite.input) sprite.setInteractive({ useHandCursor: true });
    this.input.setDraggable(sprite, true);
    if (sprite.input) sprite.input.cursor = "pointer";
  }

  private collect(id: string, wallet: string) {
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    p.sparkle.destroy();
    sfx(this, id === STICKERS ? "paper" : "chime", 0.7);
    this.tweens.add({ targets: p.sprite, alpha: 1, scale: { from: 1.4, to: 1 }, duration: 300, ease: "Back.Out", onComplete: () => { this.makeMovable(p.sprite); this.decorate(p.sprite); } });
    const key = collectedKey(wallet);
    const set = new Set<string>(JSON.parse(localStorage.getItem(key) ?? "[]"));
    set.add(id);
    localStorage.setItem(key, JSON.stringify([...set]));
    bus.emit(EV.toast, `You collected ${p.drop.label}.`, "ok");
  }

  private interact(pickUp = true) {
    if (state.busy) return; // a panel is open: Enter and E belong to it, not to the plot
    const wallet = state.session?.wallet ?? "visitor";
    if (this.carrying) return this.setDown(wallet, false);
    const h = nearest(this.hotspots, this.player.x, this.player.y);
    if (h) return h.act();
    if (this.wanted || !pickUp) return; // a guest does not pick things up, and neither does E
    // No hotspot: pick up the nearest collected prize within reach.
    let best: { id: string; sprite: Phaser.GameObjects.Image; d: number } | null = null;
    for (const [id, c] of this.cells) {
      if (this.pending.has(id)) continue;
      const sprite = this.children.getByName(id) as Phaser.GameObjects.Image | null;
      if (!sprite) continue;
      const d = Math.hypot(sprite.x - this.player.x, sprite.y - this.player.y);
      if (d < 40 && (!best || d < best.d)) best = { id, sprite, d };
    }
    if (!best) return;
    const at = this.cells.get(best.id)!;
    this.carrying = { id: best.id, sprite: best.sprite, from: at, at, was: this.shapeOf(best.id) };
    this.fx.get(best.id)?.();
    this.fx.delete(best.id);
    best.sprite.setDepth(45).setScale(this.scaleOf(best.id) * 1.1);
    this.cursor.setVisible(true);
    this.showCarry();
    sfx(this, "tick", 0.4);
  }

  /**
   * R turns a collected thing to face the other way: the one being carried or
   * dragged, else the one under the pointer, else the nearest within reach.
   * It is the same picture mirrored, remembered with the rest of the plot.
   */
  private turn(wallet: string) {
    if (state.busy || this.wanted) return;
    const sprite = this.target();
    if (!sprite) return;
    const id = sprite.name;
    const flipped = new Set(this.rec.flipped ?? []);
    const turned = new Set(this.rec.turned ?? []);
    // Most things have two faces: as drawn, and mirrored. Flat ground pieces have four, and the quarter turn comes
    // first (paving stones look the same mirrored, so a mirror first would look like nothing happened):
    // as drawn, a quarter turn, mirrored, mirrored with a quarter turn.
    const wasFlipped = flipped.has(id);
    let quarter = false;
    if (canTurn(id)) {
      quarter = true;
      const wasTurned = turned.has(id);
      if (wasTurned) turned.delete(id); else turned.add(id);
      if (wasTurned) { if (wasFlipped) flipped.delete(id); else flipped.add(id); }
    } else if (wasFlipped) flipped.delete(id); else flipped.add(id);
    const before = this.sizeOf(id);
    const corner = this.carrying?.id === id ? this.carrying.at : this.cells.get(id);
    this.rec.flipped = [...flipped];
    this.rec.turned = [...turned];
    sprite.setFlipX(flipped.has(id));
    if (quarter && corner) {
      // A quarter turn swaps its sides: keep its middle where it was. If it no longer fits there, it stays as it was.
      const after = this.sizeOf(id);
      const centred = cornerFor(after.w, after.h, corner.col * STEP + before.w / 2, corner.row * STEP + before.h / 2);
      const moving = this.carrying?.id === id || (this.dragging && this.held != null);
      // Beside a fence or another thing the turned piece may not fit on the same middle: shift it to the nearest spot where it does.
      let next = centred;
      if (!moving && !this.fitsAt(id, centred)) {
        let bestD = Infinity;
        for (let dr = -6; dr <= 6; dr++) for (let dc = -6; dc <= 6; dc++) {
          const c = { col: centred.col + dc, row: centred.row + dr };
          const d = dc * dc + dr * dr;
          if (d < bestD && this.fitsAt(id, c)) { bestD = d; next = c; }
        }
      }
      if (!moving && !this.fitsAt(id, next)) {
        if (turned.has(id)) turned.delete(id); else turned.add(id);
        this.rec.turned = [...turned];
        this.rec.flipped = wasFlipped ? [...new Set([...flipped, id])] : [...flipped].filter((x) => x !== id);
        sprite.setFlipX(wasFlipped);
        bus.emit(EV.toast, "No room to turn it there. Move it somewhere with more space first.", "");
        return;
      }
      if (this.carrying?.id === id) { this.carrying.at = next; this.showCarry(); }
      else if (this.dragging && this.held) this.poseAt(sprite, this.held.x, this.held.y);
      else { this.rec.placed[id] = next; this.settle(sprite, next); }
    }
    // A thing in the air is saved when it is set down: until then the record still has it where it was lifted from,
    // and a turned piece may not fit there.
    const inAir = this.carrying?.id === id || this.dragging;
    if (!inAir || !quarter) savePlot(wallet, this.rec);
    sfx(this, "tick", 0.4);
  }

  /** The thing a key acts on: the one being carried or dragged, else the one under the pointer, else the nearest within reach. */
  private target(): Phaser.GameObjects.Image | null {
    let sprite: Phaser.GameObjects.Image | null = this.carrying?.sprite ?? null;
    if (!sprite && this.hover && this.cells.has(this.hover) && !this.pending.has(this.hover)) sprite = this.children.getByName(this.hover) as Phaser.GameObjects.Image | null;
    if (!sprite) {
      let best = 40;
      for (const [id] of this.cells) {
        if (this.pending.has(id)) continue;
        const s = this.children.getByName(id) as Phaser.GameObjects.Image | null;
        const d = s ? Math.hypot(s.x - this.player.x, s.y - this.player.y) : Infinity;
        if (s && d < best) { best = d; sprite = s; }
      }
    }
    return sprite;
  }

  /**
   * B shows a day's prize at double size, or back at its drawn size. It is the same picture with each pixel doubled,
   * covers twice the ground each way, and is remembered with the rest of the plot.
   */
  private grow(wallet: string) {
    if (state.busy || this.wanted) return;
    const sprite = this.target();
    if (!sprite) return;
    const id = sprite.name;
    if (!canGrow(id)) return void bus.emit(EV.toast, "Only a day's prize, or the piece that came with it, can be made bigger.", "");
    const was = isBig(this.rec, id);
    const set = (on: boolean) => { this.rec.big = on ? [...new Set([...(this.rec.big ?? []), id])] : (this.rec.big ?? []).filter((x) => x !== id); };
    const before = this.sizeOf(id);
    const corner = this.carrying?.id === id ? this.carrying.at : this.cells.get(id);
    set(!was);
    const moving = this.carrying?.id === id || (this.dragging && this.held != null);
    if (corner) {
      // Keep its middle where it was. Beside a fence or another thing it may not fit there: shift it to the nearest spot where it does.
      const after = this.sizeOf(id);
      const centred = cornerFor(after.w, after.h, corner.col * STEP + before.w / 2, corner.row * STEP + before.h / 2);
      let next = centred;
      if (!moving && !this.fitsAt(id, centred)) {
        let bestD = Infinity;
        for (let dr = -8; dr <= 8; dr++) for (let dc = -8; dc <= 8; dc++) {
          const c = { col: centred.col + dc, row: centred.row + dr };
          const d = dc * dc + dr * dr;
          if (d < bestD && this.fitsAt(id, c)) { bestD = d; next = c; }
        }
      }
      if (!moving && !this.fitsAt(id, next)) {
        set(was);
        bus.emit(EV.toast, "No room to make it bigger there. Move it somewhere with more space first.", "");
        return;
      }
      if (this.carrying?.id === id) { this.carrying.at = next; sprite.setScale(this.scaleOf(id) * 1.1); this.showCarry(); }
      else if (this.dragging && this.held) { sprite.setScale(this.scaleOf(id) * 1.1); this.poseAt(sprite, this.held.x, this.held.y); }
      else { this.rec.placed[id] = next; this.settle(sprite, next); }
    }
    if (!moving) savePlot(wallet, this.rec); // a thing in the air is saved when it is set down
    sfx(this, "tick", 0.4);
  }

  /**
   * P puts a collected thing into storage: off the lawn, still yours, and placed again from the plot panel.
   * It acts on the same thing R and B do.
   */
  private putAway(wallet: string) {
    if (state.busy || this.wanted || this.dragging) return;
    const sprite = this.target();
    if (!sprite) return;
    const id = sprite.name;
    if (this.carrying?.id === id) {
      this.carrying = null;
      this.cursor.setVisible(false);
    }
    if (!this.rec.stored.includes(id)) this.rec.stored.push(id);
    delete this.rec.placed[id];
    savePlot(wallet, this.rec);
    const label = this.labels.get(id);
    this.fx.get(id)?.();
    this.fx.delete(id);
    this.cells.delete(id);
    this.labels.delete(id);
    if (this.hover === id) this.hover = null;
    this.tip.setVisible(false);
    sprite.destroy();
    sfx(this, "paper", 0.35);
    bus.emit(EV.toast, `Put away${label ? `: ${label}` : ""}. Place it again from the plot panel at your front door.`, "ok");
  }

  /**
   * Space tries the thing under the pointer, in hand, or nearest within reach: if its description says it makes a
   * noise, it makes it. Works on a visit too. Most things are silent and do nothing.
   */
  private tryIt() {
    if (state.busy) return;
    const sprite = this.target();
    const sound = sprite ? this.sounds.get(sprite.name) : undefined;
    if (!sprite || !sound) return;
    const now = this.time.now;
    if (now - this.triedAt < 700) return; // not a drum kit
    this.triedAt = now;
    // Its own clip when one has been made; the standing clip for that kind of noise otherwise.
    if (!(sound.clip && playClip(this, `clip:${sprite.name}`, sound.clip, 0.7)) && sound.standing) sfx(this, `item-${sound.standing}`, 0.7);
    const rest = sprite.angle; // a turned ground piece lies at a quarter turn: shake about that, and end on it
    this.tweens.add({ targets: sprite, angle: { from: rest - 4, to: rest + 4 }, duration: 70, yoyo: true, repeat: 3, onComplete: () => sprite.setAngle(rest) });
  }
  private triedAt = 0;

  /** The sound of the thing a key would act on now, if it makes one. */
  private targetSound(): { clip: string | null; standing: ItemSound | null } | undefined {
    const sprite = this.target();
    return sprite ? this.sounds.get(sprite.name) : undefined;
  }

  /** A collected prize within reach of the citizen. */
  private nearPrize(): boolean {
    for (const [id] of this.cells) {
      if (this.pending.has(id)) continue;
      const sprite = this.children.getByName(id) as Phaser.GameObjects.Image | null;
      if (sprite && Math.hypot(sprite.x - this.player.x, sprite.y - this.player.y) < 40) return true;
    }
    return false;
  }

  private showCarry() {
    if (!this.carrying) return;
    const size = this.sizeOf(this.carrying.id);
    const cx = this.carrying.at.col * STEP + size.w / 2, cy = this.carrying.at.row * STEP + size.h / 2;
    this.poseAt(this.carrying.sprite, cx, cy);
    this.cursor.setPosition(cx, cy).setSize(size.w, size.h).setFillStyle(this.fitsAt(this.carrying.id, this.carrying.at) ? 0x7bd47b : 0xd45a5a, 0.35);
  }

  /** An arrow key moves what you are carrying half a tile. */
  private nudge(dc: number, dr: number) {
    if (!this.carrying || state.busy) return;
    const next = { col: this.carrying.at.col + dc, row: this.carrying.at.row + dr };
    if (next.col < 2 || next.col > COLS * 2 - 4 || next.row < 2 || next.row > ROWS * 2 - 4) return;
    this.carrying.at = next;
    this.showCarry();
  }

  private setDown(wallet: string, cancel: boolean) {
    const c = this.carrying;
    if (!c) return;
    this.carrying = null;
    this.cursor.setVisible(false);
    const good = !cancel && this.fitsAt(c.id, c.at);
    if (cancel) this.setShape(c.sprite, c.was); // put back exactly as it was
    const target = good ? c.at : cancel ? c.from : this.backTo(c.sprite, c.from, c.was);
    this.settle(c.sprite, target);
    if (!cancel) {
      // Saved even when it went back where it was: it may have been turned or sized on the way.
      this.rec.placed[c.id] = target;
      savePlot(wallet, this.rec);
    }
    sfx(this, good ? "paper" : "tick", good ? 0.35 : 0.3);
  }

  update() {
    if (state.busy) return;
    if (this.carrying) {
      this.player.sprite.setVelocity(0, 0);
      this.prompt.setText(`holding it  ·  Enter or click: set down  ·  arrows: move  ·  R: turn${canGrow(this.carrying.id) ? "  ·  B: size" : ""}  ·  P: put away  ·  Esc: back`);
      return;
    }
    this.player.update();
    this.steps.update(this.game.loop.delta);
    // The front door, once it is open: walk up into it. Judged by pressing up against the house at the doorway, not by
    // how near the citizen's middle gets, because citizens are different heights and stop at different distances.
    const body = this.player.sprite.body as Phaser.Physics.Arcade.Body;
    if (this.doorAt && !this.wanted && !this.dragging && body.velocity.y < 0 && body.touching.up
      && Math.abs(this.player.x - this.doorAt.x) <= 12 && Math.abs(this.player.y - this.doorAt.y) <= 28 && homeOpen(state.history)) {
      sfx(this, "door");
      return void this.scene.start("Home");
    }
    // The gate opens by walking out through it (not while something is being dragged).
    const gate = this.dragging ? null : this.doorways.step(this.hotspots, this.player.x, this.player.y);
    if (gate) return void gate.act();
    const wallet = state.session?.wallet ?? "visitor";
    for (const [id, p] of this.pending) {
      if (Math.hypot(p.drop.x - this.player.x, p.drop.y - this.player.y) < 22 + Math.max(p.drop.foot.w, p.drop.foot.h) * 10) this.collect(id, wallet);
    }
    const h = nearest(this.hotspots, this.player.x, this.player.y);
    const noisy = this.targetSound() ? "Space: try it  ·  " : ""; // only beside the few things that make a noise
    if (this.wanted) {
      // A thing that makes a noise comes first: a guest arrives at the gate, and the gate's hint would hide it.
      this.prompt.setText(noisy ? `Space: try it${h ? `  ·  ${h.label}` : ""}` : h ? h.label : `You are visiting ${this.wanted.name}'s plot. Point at something to see what it is; the gate leads back to the square.`);
      return;
    }
    // What the pointer is over comes first: standing by the gate or the door should not hide how to move things.
    this.prompt.setText(
      this.dragging ? "drop it where you like  ·  R: turn it  ·  B: bigger or smaller" :
      this.hover === HOUSE_NAME ? "drag your house to move it" :
      this.hover && this.cells.has(this.hover) && !this.pending.has(this.hover) ? `${noisy}drag to move it  ·  R: ${canTurn(this.hover) ? "turn it a quarter" : "mirror it"}${canGrow(this.hover) ? "  ·  B: bigger or smaller" : ""}  ·  P: put it away` :
      h ? h.label :
      this.nearPrize() ? `${noisy}Enter: pick it up  ·  R: turn it  ·  B: bigger or smaller  ·  P: put it away  ·  or drag it` :
      this.pending.size ? "walk over the sparkles to collect" :
      "drag to rearrange  ·  point at a thing, then R: turn, B: bigger or smaller, P: put away"
    );
  }
}
