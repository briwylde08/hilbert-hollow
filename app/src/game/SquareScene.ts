/**
 * The square of Hilbert Hollow. The Town Hall (the one contract) at the top,
 * three Ministry buildings you can walk into, the founder's memorial, the
 * notice board, the treasury plaque, and the gate to your plot.
 */
import Phaser from "phaser";
import { MINISTRIES, TOWN, VILLAGER_LINES } from "../content";
import { GUIDE, GUIDE_HELLO, GUIDE_KEEP_UP, TELLERS, tellerTexture, completeStop, currentStop, hasSaid, sayStop, tourActive } from "../tutorial";
import { GridPath } from "./path";
import { allSeats } from "../seats";
import { EV, bus, state } from "../state";
import { Doorways, Player, nearest, type Hotspot } from "./Player";
import { TILE, block, paintWang, paintWangWhere, preloadArt } from "./art";
import { dressSquare, flowerSpots, glowTexture } from "./dressing";
import { SEASON } from "./season";
import { Footsteps, preloadAudio, setAmbience, setMusic, sfx } from "./audio";
import { makeTextures } from "./textures";
import { Bird, Butterfly, Wanderer, randomLook, rng } from "./wander";

export const W = 960;
export const H = 540;

/** Opaque bounds of each facade inside its PNG (measured), so collisions hug the building. */
const FACADE: Record<string, { w: number; h: number; x0: number; x1: number; y0: number; y1: number }> = {
  "art-townhall": { w: 192, h: 160, x0: 15, x1: 176, y0: 7, y1: 143 },
  "art-ministry-0": { w: 160, h: 128, x0: 18, x1: 137, y0: 22, y1: 108 },
  "art-ministry-1": { w: 160, h: 128, x0: 7, x1: 152, y0: 12, y1: 112 },
  "art-ministry-2": { w: 160, h: 128, x0: 13, x1: 146, y0: 8, y1: 114 },
};

/** Where each building stands: the PNG's top-centre. */
const PLACES = {
  townhall: { x: 480, y: 24 },
  ministries: [
    { x: 150, y: 50 },
    { x: 150, y: 330 },
    { x: 810, y: 50 },
  ],
};

export class SquareScene extends Phaser.Scene {
  private player!: Player;
  private hotspots: Hotspot[] = [];
  private prompt!: Phaser.GameObjects.Text;
  private walls!: Phaser.Physics.Arcade.StaticGroup;
  private from: number | null = null;
  private doorways = new Doorways();
  private fromPlot = false; // back from your plot: you arrive at its gate
  private fromHall = false; // arriving back out of the Town Hall
  private entering = false;
  private hallDoor = { x: 0, y: 0 };
  private folk: Wanderer[] = [];
  private birds: Bird[] = [];
  private signs: { x: number; y: number; plate: Phaser.GameObjects.Graphics; texts: Phaser.GameObjects.Text[] }[] = [];
  private marker!: Phaser.GameObjects.Image;
  private steps!: Footsteps;
  private tourTargets: Record<string, { x: number; y: number }> = {}; // where each tour stop points in this scene
  private tourDoors: { x: number; y: number }[] = [];
  private tellers = new Map<Wanderer, { name: string; panel: number; short: string; offeredAt: number }>();
  // The escorted tour: the guide (Mateo) leads, the player follows.
  private grid!: GridPath;
  private guide: Wanderer | null = null;
  private stopPoints: Record<string, { x: number; y: number }> = {}; // where the guide stands for each stop
  private escort: { phase: "idle" | "greet" | "lead" | "wait" | "said"; stopId: string | null; keepUp: boolean; resumeAt: number; setOff: boolean } = { phase: "idle", stopId: null, keepUp: false, resumeAt: 0, setOff: false };

  constructor() {
    super("Square");
  }

  init(data: { from?: number; fromHall?: boolean; fromPlot?: boolean }) {
    this.fromPlot = data.fromPlot === true;
    this.from = data.from ?? null;
    this.fromHall = !!data.fromHall;
    this.entering = false;
    this.doorways = new Doorways(); // arriving beside a door does not open it
    // Phaser reuses the scene object when you come back from a ministry, so every list of
    // objects made in create() starts empty here; the old ones went down with the last run.
    this.hotspots = [];
    this.folk = [];
    this.birds = [];
    this.signs = [];
    this.tellers = new Map();
  }

  preload() {
    preloadArt(this);
    preloadAudio(this);
  }

  create() {
    makeTextures(this);
    this.cameras.main.setBackgroundColor(SEASON.sky);
    this.cameras.main.fadeIn(250, 0, 0, 0);
    this.physics.world.setBounds(0, 0, W, H);
    this.walls = this.physics.add.staticGroup();

    // Ground: a small memorial plaza under the Town Hall,
    // a forecourt at the steps, and two-cell-wide stair-stepped paths to each door and
    // the plot gate. Vertex predicates on the 32px grid; the Wang tiles round the steps.
    const rect = (vx: number, vy: number, x0: number, x1: number, y0: number, y1: number) => vx >= x0 && vx <= x1 && vy >= y0 && vy <= y1;
    const cobble = (vx: number, vy: number) =>
      (rect(vx, vy, 11, 19, 8, 12) && !((vx === 11 || vx === 19) && (vy === 8 || vy === 12))) || // the memorial plaza
      rect(vx, vy, 12, 18, 5, 6) || // the Town Hall forecourt
      rect(vx, vy, 14, 16, 6, 8) || // steps down to the plaza
      rect(vx, vy, 9, 11, 8, 9) || rect(vx, vy, 7, 9, 7, 8) || rect(vx, vy, 5, 7, 6, 7) || rect(vx, vy, 4, 6, 5, 6) || // to Outdoor Things
      rect(vx, vy, 9, 11, 11, 12) || rect(vx, vy, 7, 9, 12, 13) || rect(vx, vy, 5, 7, 13, 14) || rect(vx, vy, 4, 6, 14, 15) || // to Dubious Improvements
      rect(vx, vy, 19, 21, 8, 9) || rect(vx, vy, 21, 23, 7, 8) || rect(vx, vy, 23, 25, 6, 7) || rect(vx, vy, 24, 26, 5, 6) || // to Nonsense
      rect(vx, vy, 19, 21, 11, 12) || rect(vx, vy, 21, 23, 12, 13) || rect(vx, vy, 23, 25, 13, 14) || rect(vx, vy, 25, 27, 14, 15) || rect(vx, vy, 27, 28, 15, 16); // to the plot gate
    const cols = Math.ceil(W / TILE), rows = Math.ceil(H / TILE);
    if (SEASON.cover) {
      // Patchy cover (snow): seeded value noise, banked against the edges, never touching
      // the paving, so a strip of exposed grass borders every path and no snow-to-cobble tile is needed.
      const nz = rng(7);
      const noise: number[][] = [];
      for (let y = 0; y <= rows; y++) noise.push(Array.from({ length: cols + 1 }, () => nz()));
      const smooth = (vx: number, vy: number) => {
        let t = 0, n = 0;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const r = noise[vy + dy]?.[vx + dx]; if (r != null) { const w = 3 - Math.max(Math.abs(dx), Math.abs(dy)); t += r * w; n += w; } }
        return t / n;
      };
      const nearCobble = (vx: number, vy: number) => {
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (cobble(vx + dx, vy + dy)) return true;
        return false;
      };
      const cover = (vx: number, vy: number) => {
        if (nearCobble(vx, vy)) return false;
        if (vx <= 0 || vx >= cols || vy <= 0 || vy >= rows) return true; // drifts at the very edge
        return smooth(vx, vy) > 1 - SEASON.coverAmount;
      };
      paintWang(this, SEASON.cover, cols, rows, cover, 0);
      paintWangWhere(this, SEASON.paving, cobble, () => true, 0.5);
    } else {
      paintWang(this, SEASON.paving, cols, rows, cobble, 0);
    }
    const onCobble = (x: number, y: number) => cobble(Math.round(x / TILE), Math.round(y / TILE));

    // The Town Hall: one building, one contract.
    this.building("art-townhall", PLACES.townhall.x, PLACES.townhall.y);
    const hallDoor = this.doorOf("art-townhall", PLACES.townhall.x, PLACES.townhall.y);
    if (SEASON.id === "winter") this.smoke(PLACES.townhall.x - 59, PLACES.townhall.y + 12); // the chimney on the winter facade
    this.sign(hallDoor.x, hallDoor.y + 22, `Town Hall of ${TOWN.name}`, TOWN.motto);
    // The first visit is a knock and a conversation through the hatch; after that the doors just open.
    const beenIn = () => { try { return localStorage.getItem("townhall:hall-visited") === "1"; } catch { return false; } };
    this.hotspots.push({ x: hallDoor.x, y: hallDoor.y + 14, radius: 40, walk: 10, label: beenIn() ? "walk in: the Town Hall" : "walk up to knock on the Town Hall door", act: () => (beenIn() ? this.enterHall() : bus.emit(EV.openDoor)) });
    const onEnterHall = () => this.enterHall();
    bus.on(EV.enterHall, onEnterHall);
    this.events.once("shutdown", () => bus.off(EV.enterHall, onEnterHall));
    this.hallDoor = hallDoor;

    // The treasury plaque, by the Town Hall steps.
    const plaque = { x: hallDoor.x + 104, y: hallDoor.y + 8 };
    this.add.image(plaque.x, plaque.y, "art-plaque").setOrigin(0.5, 1).setDepth(3 + plaque.y / 1000);
    block(this, this.walls, plaque.x - 12, plaque.y - 16, 24, 14);
    this.hotspots.push({ x: plaque.x, y: plaque.y + 6, radius: 34, label: "Enter: read the treasury plaque", act: () => bus.emit(EV.openPlaque) });

    // Three ministries, each a department of the Town Hall, each with a front door.
    MINISTRIES.forEach((m, i) => {
      const key = `art-ministry-${i}`;
      const at = PLACES.ministries[i];
      this.building(key, at.x, at.y);
      const door = this.doorOf(key, at.x, at.y);
      this.sign(door.x, door.y + 20, m.name); // on the step below the door; the marker sits on the threshold above it
      this.hotspots.push({ x: door.x, y: door.y + 14, radius: 40, walk: 10, label: `walk in: the ${m.name}`, act: () => this.enter(i) });
    });

    // The notice board, at the plaza's edge.
    const board = { x: 318, y: 262 };
    this.add.image(board.x, board.y, "art-board").setOrigin(0.5, 1).setDepth(3 + board.y / 1000);
    block(this, this.walls, board.x - 22, board.y - 14, 44, 10);
    this.hotspots.push({ x: board.x, y: board.y + 8, radius: 40, label: "Enter: read the notice board", act: () => bus.emit(EV.openBoard) });

    // The request board, across the plaza from the notice board: what citizens would like the town to do next.
    const requests = { x: W - board.x, y: board.y };
    this.add.image(requests.x, requests.y, "art-requests").setOrigin(0.5, 1).setDepth(3 + requests.y / 1000);
    block(this, this.walls, requests.x - 14, requests.y - 12, 28, 10);
    this.hotspots.push({ x: requests.x, y: requests.y + 8, radius: 38, label: "Enter: read the request board", act: () => bus.emit(EV.openRequests) });

    // The founder's memorial, in the middle of the plaza.
    const statue = { x: W / 2, y: 352 };
    this.add.image(statue.x, statue.y, "art-statue").setOrigin(0.5, 1).setDepth(3 + statue.y / 1000);
    block(this, this.walls, statue.x - 18, statue.y - 30, 36, 28);
    this.hotspots.push({ x: statue.x, y: statue.y + 10, radius: 44, label: "Enter: read the memorial", act: () => bus.emit(EV.openMemorial) });

    // Gate to your plot.
    const gate = { x: 880, y: 470 };
    for (let i = -1; i <= 1; i++) this.add.image(gate.x + i * TILE, gate.y, "art-fence").setDepth(3 + gate.y / 1000);
    this.add.text(gate.x, gate.y + 14, "your plot →", { fontFamily: "monospace", fontSize: "11px", color: "#f6f1e4" }).setOrigin(0.5, 0).setDepth(5).setShadow(1, 1, "#1a1a1a", 2, true, true);
    this.hotspots.push({ x: gate.x, y: gate.y, radius: 50, walk: 12, label: "walk through the gate to your plot", act: () => this.scene.start("Plot", { visit: null }) });
    // Where the tour's marker points for each stop (the lectern stop points at the nearest ministry door).
    const doors = PLACES.ministries.map((at, i) => this.doorOf(`art-ministry-${i}`, at.x, at.y));
    this.tourTargets = { treasury: { x: hallDoor.x, y: hallDoor.y + 14 }, receipts: { x: hallDoor.x, y: hallDoor.y + 14 }, plot: { x: gate.x, y: gate.y }, lectern: doors[1], give: doors[1] };
    this.tourDoors = doors.map((d) => ({ x: d.x, y: d.y + 14 }));
    // Where the guide stands at each stop: beside the thing, off the player's line to it.
    this.stopPoints = {
      square: { x: statue.x + 48, y: statue.y - 18 },
      board: { x: board.x + 44, y: board.y + 16 },
      treasury: { x: hallDoor.x + 44, y: hallDoor.y + 28 },
      receipts: { x: hallDoor.x + 44, y: hallDoor.y + 28 },
      lectern: { x: doors[1].x + 48, y: doors[1].y + 26 },
      plot: { x: gate.x - 60, y: gate.y - 6 },
    };

    // The season's dressing, and the folk who live among it.
    dressSquare(this, this.walls, SEASON.props);
    const rand = rng(7);
    const spots = [
      { x: board.x, y: board.y + 18 }, { x: statue.x - 60, y: statue.y + 10 }, { x: statue.x + 60, y: statue.y + 10 }, { x: W / 2, y: 300 },
      { x: hallDoor.x, y: hallDoor.y + 24 }, { x: plaque.x, y: plaque.y + 20 }, { x: 420, y: 378 }, { x: 540, y: 378 }, { x: 280, y: 300 },
      { x: 700, y: 250 }, { x: 260, y: 440 },
    ];
    const open = (x: number, y: number) => {
      for (const [key, at] of [["art-townhall", PLACES.townhall], ...PLACES.ministries.map((m, i) => [`art-ministry-${i}`, m] as const)] as const) {
        const f = FACADE[key];
        if (x > at.x - f.w / 2 + f.x0 - 12 && x < at.x - f.w / 2 + f.x1 + 12 && y > at.y + f.y0 && y < at.y + f.y1 + 16) return false;
      }
      return true;
    };
    const folkGroup = this.physics.add.group();
    // The tutorial's narrators who live in the square (Edmund keeps a desk in the Town Hall), then three random townsfolk.
    const tellerKeys = Object.keys(TELLERS).filter((k) => TELLERS[k].at !== "hall");
    for (let i = 0; i < tellerKeys.length + 3; i++) {
      const at = spots[i % spots.length];
      const key = i < tellerKeys.length ? tellerKeys[i] : null;
      const teller = key ? TELLERS[key] : null;
      const look = key ? { texture: tellerTexture(key) } : randomLook(rand);
      const w = new Wanderer(this, at.x + (rand() - 0.5) * 30, at.y, look, spots, open, rand, 36 + rand() * 16, i * 3);
      if (teller) this.tellers.set(w, { name: teller.name, panel: teller.panel, short: teller.short, offeredAt: 0 });
      if (key === GUIDE) this.guide = w;
      this.folk.push(w);
      folkGroup.add(w.sprite);
    }
    this.physics.add.collider(folkGroup, this.walls);
    this.physics.add.collider(folkGroup, folkGroup);
    if (SEASON.life === "butterflies") {
      const flowers = flowerSpots(SEASON.props);
      if (flowers.length) for (let i = 0; i < 4; i++) new Butterfly(this, `art-butterfly-${i % 3}`, flowers, rand);
    } else {
      this.snowfall();
      // Birds hop about on the paths and fly off when you get close.
      const perches: { x: number; y: number }[] = [];
      for (let cy = 1; cy < rows - 1; cy++) for (let cx = 1; cx < cols - 1; cx++) if (onCobble(cx * TILE + 16, cy * TILE + 16) && !(cy * TILE > 240 && cy * TILE < 400 && Math.abs(cx * TILE - W / 2) < 80)) perches.push({ x: cx * TILE + 16, y: cy * TILE + 16 });
      for (let i = 0; i < 3; i++) this.birds.push(new Bird(this, `art-bird-${i % 2}`, perches, rand));
    }

    // The citizen.
    const spawn = this.fromPlot ? { x: gate.x - 34, y: gate.y + 6 } : this.fromHall ? { x: this.hallDoor.x, y: this.hallDoor.y + 30 } : this.from == null ? { x: W / 2 - 70, y: 340 } : (() => {
      const d = this.doorOf(`art-ministry-${this.from}`, PLACES.ministries[this.from].x, PLACES.ministries[this.from].y);
      return { x: d.x, y: d.y + 26 };
    })();
    this.player = new Player(this, spawn.x, spawn.y, state.session?.wallet ?? "visitor");
    this.steps = new Footsteps(this, this.player.sprite, (x, y) => (onCobble(x, y) ? "step-cobble" : SEASON.cover ? "step-snow" : "step-cobble"));
    setAmbience(this, "amb-square");
    setMusic(this, "music-town");
    this.physics.add.collider(this.player.sprite, this.walls);
    this.physics.add.collider(this.player.sprite, folkGroup);

    this.prompt = this.add
      .text(W / 2, H - 16, "", { fontFamily: "monospace", fontSize: "14px", color: "#fff", backgroundColor: "#00000099", padding: { x: 8, y: 4 } })
      .setOrigin(0.5, 1)
      .setDepth(50);

    // A soft amber marker that hovers over whatever you could press Enter on.
    this.marker = this.add.image(0, 0, glowTexture(this)).setScale(0.42).setBlendMode(Phaser.BlendModes.ADD).setDepth(6).setVisible(false);
    this.tweens.add({ targets: this.marker, alpha: 0.55, scale: 0.5, duration: 700, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
    for (const sg of this.signs) { sg.plate.setAlpha(0.72); sg.texts.forEach((t) => t.setAlpha(0.8)); }

    // The guide's map of the square: built once everything that blocks is in place.
    // (The grid's feet rect is the townsfolk body from Wanderer: 16x10, 12px below the sprite's centre. Bodies are not
    // positioned until the first physics step, so it is not read off the guide here.)
    this.grid = new GridPath(cols, rows, this.walls, (cx, cy) => onCobble(cx * TILE + 16, cy * TILE + 16));
    for (const id of Object.keys(this.stopPoints)) this.stopPoints[id] = this.grid.snap(this.stopPoints[id]); // off the planters
    const onTutorial = () => this.syncEscort();
    bus.on(EV.tutorial, onTutorial);
    this.events.once("shutdown", () => bus.off(EV.tutorial, onTutorial));
    this.syncEscort();

    this.input.keyboard!.on("keydown-ENTER", () => this.interact());
    this.input.keyboard!.on("keydown-E", () => this.interact());
    this.input.on("pointerdown", (p: Phaser.Input.Pointer) => {
      const h = nearest(this.hotspots, p.worldX, p.worldY);
      if (h && Math.hypot(h.x - this.player.x, h.y - this.player.y) <= h.radius + 24) h.act();
    });
  }

  /** Draw a facade from its top-centre and block its footprint, leaving the bottom strip walkable so you can reach the door. */
  private building(key: string, cx: number, top: number) {
    const f = FACADE[key];
    const bottom = top + f.y1;
    this.add.image(cx, top, key).setOrigin(0.5, 0).setDepth(3 + bottom / 1000);
    const left = cx - f.w / 2 + f.x0;
    block(this, this.walls, left, top + f.y0, f.x1 - f.x0, f.y1 - f.y0 - 10);
  }

  /** The spot on the ground just in front of a facade's door. */
  private doorOf(key: string, cx: number, top: number) {
    return { x: cx, y: top + FACADE[key].y1 };
  }

  /**
   * A small signboard under a door: cream text on a dark walnut plate with a brass edge,
   * so it reads on snow and stone alike. Dim until the player comes near.
   */
  private sign(x: number, y: number, title: string, sub?: string) {
    const texts = [this.add.text(x, y, title, { fontFamily: "monospace", fontSize: "10px", color: "#f6f1e4" }).setOrigin(0.5, 0).setDepth(5.1)];
    if (sub) texts.push(this.add.text(x, y + 12, sub, { fontFamily: "monospace", fontSize: "10px", fontStyle: "italic", color: "#e9c46a" }).setOrigin(0.5, 0).setDepth(5.1));
    const w = Math.max(...texts.map((t) => t.width)) + 12, h = texts.length * 12 + 6;
    const plate = this.add.graphics().setDepth(5);
    plate.fillStyle(0x2e2015, 0.92).fillRoundedRect(x - w / 2, y - 3, w, h, 3);
    plate.lineStyle(1, 0x8a6a3a, 0.9).strokeRoundedRect(x - w / 2 + 0.5, y - 2.5, w - 1, h - 1, 3);
    // Two little nails.
    plate.fillStyle(0xb8955a, 1).fillRect(x - w / 2 + 3, y - 1, 1, 1).fillRect(x + w / 2 - 4, y - 1, 1, 1);
    this.signs.push({ x, y: y + h / 2, plate, texts });
  }

  /** Chimney smoke: a lazy plume of soft grey puffs. */
  private smoke(x: number, y: number) {
    if (!this.textures.exists("puff")) {
      const size = 12;
      const c = document.createElement("canvas");
      c.width = c.height = size;
      const ctx = c.getContext("2d")!;
      const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      g.addColorStop(0, "rgba(230, 230, 235, 0.9)");
      g.addColorStop(1, "rgba(230, 230, 235, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
      this.textures.addCanvas("puff", c);
    }
    this.add
      .particles(x, y, "puff", {
        lifespan: 4200,
        speedY: { min: -14, max: -8 },
        speedX: { min: 2, max: 7 },
        scale: { start: 0.5, end: 1.6 },
        alpha: { start: 0.55, end: 0 },
        frequency: 420,
        quantity: 1,
      })
      .setDepth(4);
  }

  /** Sparse, slow snow drifting down over everything. */
  private snowfall() {
    if (!this.textures.exists("flake")) {
      const c = document.createElement("canvas");
      c.width = c.height = 2;
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, 2, 2);
      this.textures.addCanvas("flake", c);
    }
    this.add
      .particles(0, 0, "flake", {
        x: { min: -20, max: W + 20 },
        y: -4,
        lifespan: 16000,
        speedY: { min: 14, max: 26 },
        speedX: { min: -6, max: 6 },
        alpha: { start: 0.85, end: 0.5 },
        scale: { min: 0.7, max: 1.3 },
        frequency: 140,
        quantity: 1,
      })
      .setDepth(45);
  }

  /** Through the Town Hall's double doors. */
  private enterHall() {
    if (this.entering) return;
    this.entering = true;
    try { localStorage.setItem("townhall:hall-visited", "1"); } catch { /* private window: the hatch will ask again */ }
    this.player.sprite.setVelocity(0, 0);
    sfx(this, "door");
    this.cameras.main.fadeOut(200, 0, 0, 0);
    this.cameras.main.once("camerafadeoutcomplete", () => this.scene.start("Hall"));
  }

  private enter(ministry: number) {
    if (state.busy) return;
    state.busy = true;
    this.player.sprite.setVelocity(0, 0);
    sfx(this, "door");
    this.cameras.main.fadeOut(200, 0, 0, 0);
    this.cameras.main.once("camerafadeoutcomplete", () => {
      state.busy = false;
      this.scene.start("Room", { ministry });
    });
  }

  private interact() {
    if (state.busy) return;
    const h = nearest(this.hotspots, this.player.x, this.player.y);
    if (h) return h.act();
    // Nobody official nearby: stop a villager for a word.
    const v = this.nearVillager();
    const teller = v ? this.tellers.get(v) : null;
    if (v && teller) {
      // A teller offers their chapter; a second Enter within a few seconds opens it.
      if (this.time.now - teller.offeredAt < 6000) { teller.offeredAt = 0; bus.emit(EV.openTutorial, teller.panel); return; }
      teller.offeredAt = this.time.now;
      v.say([`${teller.name} here. Shall I tell you again about ${teller.short}? Press Enter once more.`]);
      sfx(this, "tick", 0.3);
      return;
    }
    if (v) {
      v.say([
        ...VILLAGER_LINES,
        ...allSeats()
          .filter((s) => s.active)
          .flatMap((s) => [
            `${s.name} is running for office in ${MINISTRIES[s.ministry]?.short ?? "a ministry"}. "${s.platform}" Bold.`,
            `A citizen at a lectern! ${s.name}, they're called. Not a politician, they keep saying. We'll see.`,
          ]),
      ]);
      sfx(this, "tick", 0.3);
    }
  }

  /* ---------- the escorted tour ---------- */

  /** Bring the escort in line with the tour's progress: greet first, then lead to the current stop, or stand down. */
  private syncEscort() {
    const g = this.guide;
    if (!g) return;
    const stop = tourActive() ? currentStop() : null;
    if (!stop) {
      if (this.escort.phase !== "idle") g.release();
      this.escort = { phase: "idle", stopId: null, keepUp: false, resumeAt: 0, setOff: false };
      return;
    }
    const plan = (from: { x: number; y: number }, to: { x: number; y: number }, avoid: { x: number; y: number }[] = []) => this.grid.find(from, to, avoid);
    if (!hasSaid("hello")) {
      if (this.escort.phase !== "greet") {
        this.escort = { phase: "greet", stopId: null, keepUp: false, resumeAt: 0, setOff: true };
        g.lead({ x: this.player.x + 36, y: this.player.y + 4 }, plan);
      }
      return;
    }
    if (this.escort.stopId !== stop.id || this.escort.phase === "idle" || this.escort.phase === "greet") {
      // A new stop (or a return to the square): walk there. A short pause first so the last line can be read.
      this.escort = { phase: "lead", stopId: stop.id, keepUp: false, resumeAt: this.time.now + (this.escort.phase === "idle" ? 0 : 1500), setOff: false };
      g.hold();
    }
  }

  private updateEscort() {
    const g = this.guide;
    if (!g || this.escort.phase === "idle") return;
    const stop = currentStop();
    const near = Math.hypot(g.sprite.x - this.player.x, g.sprite.y - this.player.y);
    const plan = (from: { x: number; y: number }, to: { x: number; y: number }, avoid: { x: number; y: number }[] = []) => this.grid.find(from, to, avoid);
    switch (this.escort.phase) {
      case "greet":
        if (near < 56 || g.arrived()) {
          g.hold();
          g.speak(GUIDE_HELLO);
          sayStop("hello");
          sfx(this, "tick", 0.3);
          this.escort = { phase: "lead", stopId: stop?.id ?? null, keepUp: false, resumeAt: this.time.now + 1800, setOff: false };
        } else if (g.arrived()) g.lead({ x: this.player.x + 36, y: this.player.y + 4 }, plan);
        break;
      case "lead": {
        if (!stop) return;
        const point = this.stopPoints[stop.id];
        if (!point) return;
        if (this.time.now < this.escort.resumeAt) return; // a moment for the last line to be read (the guide is holding)
        if (!this.escort.setOff) {
          this.escort.setOff = true;
          if (Math.hypot(g.sprite.x - point.x, g.sprite.y - point.y) > 12) { g.lead(point, plan); return; }
          g.hold();
          this.escort.phase = "wait";
          return;
        }
        // Waiting for a straggler: pause when the player falls behind, resume when they catch up.
        if (near > 170) {
          if (!this.escort.keepUp) { this.escort.keepUp = true; g.speak(GUIDE_KEEP_UP); }
          g.setPaused(true);
        } else if (near < 120) g.setPaused(false);
        if (g.arrived()) this.escort.phase = "wait";
        break;
      }
      case "wait":
        if (!stop) return;
        if (near < 64) {
          sfx(this, "tick", 0.3);
          if (stop.id === "lectern" || stop.id === "treasury" || stop.id === "receipts") {
            // The guide says his piece and waits; the stop completes inside the ministry or the Town Hall.
            // The last stop, the gate of your plot, ends here in the square: nothing of the tour follows you onto the plot.
            sayStop(stop.id);
            this.escort.phase = "said";
          } else {
            completeStop(stop.id); // emits the card with the line, and EV.tutorial brings syncEscort to the next stop
          }
        }
        break;
      case "said":
        break; // holding at the stop until the tour marks it done (RoomScene / PlotScene), then syncEscort moves on
    }
  }

  /** The ministry door closest to the player, for tour stops that happen inside a ministry. */
  private nearestDoor(): { x: number; y: number } | null {
    let best: { x: number; y: number } | null = null, bestD = Infinity;
    for (const d of this.tourDoors) { const dist = Math.hypot(d.x - this.player.x, d.y - this.player.y); if (dist < bestD) { best = d; bestD = dist; } }
    return best;
  }

  /** The closest townsperson within talking distance. */
  private nearVillager(): Wanderer | null {
    let best: Wanderer | null = null, bestD = 40;
    for (const w of this.folk) {
      const d = Math.hypot(w.sprite.x - this.player.x, w.sprite.y - this.player.y);
      if (d < bestD) { best = w; bestD = d; }
    }
    return best;
  }

  update(_time: number, delta: number) {
    for (const w of this.folk) w.update(delta);
    for (const b of this.birds) b.update(this.player.x, this.player.y);
    if (state.busy) {
      this.player.sprite.setVelocity(0, 0);
      return;
    }
    this.player.update();
    this.steps.update(this.game.loop.delta);
    // Doors and the plot gate open by walking into them.
    const door = this.doorways.step(this.hotspots, this.player.x, this.player.y);
    if (door) return void door.act();
    this.updateEscort();
    const h = nearest(this.hotspots, this.player.x, this.player.y);
    const stop = tourActive() ? currentStop() : null;
    const nearV = this.nearVillager();
    const tellerNear = nearV ? this.tellers.get(nearV) : null;
    this.prompt
      .setText(h ? h.label : tellerNear ? `Enter: talk to ${tellerNear.name}` : nearV ? "Enter: say hello" : stop ? `Tour: ${stop.prompt}` : "arrows / WASD to walk")
      .setVisible(true);
    // The marker sits on the nearest hotspot, or, during the tour with nothing near, on the current stop's target.
    let target = h ? { x: h.x, y: h.y - 10 } : null;
    if (!target && stop) {
      // Escorted: the marker rides on the guide. Otherwise it points at the stop itself.
      if (this.guide && this.escort.phase !== "idle") target = { x: this.guide.sprite.x, y: this.guide.sprite.y - this.guide.sprite.height / 2 - 6 };
      else {
        const t = stop.id === "lectern" || stop.id === "give" ? this.nearestDoor() : this.tourTargets[stop.id];
        if (t) target = { x: t.x, y: t.y - 10 };
      }
    }
    this.marker.setVisible(!!target);
    if (target) this.marker.setPosition(target.x, target.y);
    for (const sg of this.signs) {
      const near = Math.hypot(sg.x - this.player.x, sg.y - this.player.y) < 110;
      sg.plate.setAlpha(near ? 1 : 0.72);
      sg.texts.forEach((t) => t.setAlpha(near ? 1 : 0.8));
    }
  }
}
