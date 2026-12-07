/**
 * Inside the Town Hall: one room, one treasury, three desks. The chest at the
 * back is the contract's single balance; the desks are where a citizen asks
 * what the Town Hall knows (Edmund), reads the public record (receipts), and
 * runs for office. Everything shown comes from the chain or the register; the
 * room itself stores nothing. Layout in room pixels, like the ministries.
 */
import Phaser from "phaser";
import { EV, bus, state } from "../state";
import { Player, nearest, type Hotspot } from "./Player";
import { DOORWAY, ROOM, WALKABLE } from "./rooms";
import { block, preloadArt } from "./art";
import { glowTexture } from "./dressing";
import { currentStop, tellerTexture, tourActive } from "../tutorial";
import { Footsteps, preloadAudio, setAmbience, setMusic, sfx } from "./audio";
import { makeTextures } from "./textures";

const ZOOM = 2;
const ARRIVE = { x: 128, y: 222 };

/** Furniture: texture key (art-hall-<key>), bottom-centre, and the solid strip at its base. */
type Piece = { key: string; x: number; y: number; solid?: [number, number]; wall?: boolean };
const PIECES: Piece[] = [
  { key: "crest", x: 128, y: 48, wall: true },
  { key: "certificate", x: 228, y: 42, wall: true },
  { key: "chest", x: 128, y: 122, solid: [88, 30] },
  { key: "cabinet", x: 34, y: 104, solid: [26, 12] },
  { key: "shelf", x: 206, y: 104, solid: [44, 12] },
  { key: "desk-reception", x: 54, y: 170, solid: [76, 22] },
  { key: "desk-receipts", x: 202, y: 170, solid: [76, 22] },
  { key: "desk-ambition", x: 54, y: 228, solid: [76, 22] },
  { key: "bell", x: 226, y: 230, solid: [24, 10] },
  { key: "forms", x: 178, y: 236 },
];

export class HallScene extends Phaser.Scene {
  private player!: Player;
  private hotspots: Hotspot[] = [];
  private prompt!: Phaser.GameObjects.Text;
  private marker!: Phaser.GameObjects.Image;
  private leaving = false;
  private steps!: Footsteps;

  constructor() {
    super("Hall");
  }

  init() {
    this.hotspots = [];
    this.leaving = false;
  }

  preload() {
    preloadArt(this);
    preloadAudio(this);
  }

  create() {
    makeTextures(this);
    this.cameras.main.setBackgroundColor("#120f0c");
    this.cameras.main.setZoom(ZOOM).centerOn(ROOM.w / 2, ROOM.h / 2);
    this.cameras.main.fadeIn(200, 0, 0, 0);
    this.physics.world.setBounds(0, 0, ROOM.w, ROOM.h);

    this.add.image(0, 0, this.textures.exists("art-hall-shell") ? "art-hall-shell" : "art-room-shell").setOrigin(0).setDepth(0);

    // Walls: everything outside the walkable floor, except the doorway.
    const walls = this.physics.add.staticGroup();
    const wx = WALKABLE.x, wy = WALKABLE.y, wr = WALKABLE.x + WALKABLE.w, wb = WALKABLE.y + WALKABLE.h;
    block(this, walls, 0, 0, ROOM.w, wy);
    block(this, walls, 0, 0, wx, ROOM.h);
    block(this, walls, wr, 0, ROOM.w - wr, ROOM.h);
    block(this, walls, 0, wb, DOORWAY.x, ROOM.h - wb);
    block(this, walls, DOORWAY.x + DOORWAY.w, wb, ROOM.w - DOORWAY.x - DOORWAY.w, ROOM.h - wb);

    for (const p of PIECES) {
      const key = `art-hall-${p.key}`;
      if (!this.textures.exists(key)) continue; // not drawn yet
      this.add.image(p.x, p.y, key).setOrigin(0.5, 1).setDepth(p.wall ? 1 : 5 + p.y / 1000);
      if (p.solid) block(this, walls, p.x - p.solid[0] / 2, p.y - p.solid[1], p.solid[0], p.solid[1]);
    }

    // Edmund Whiskerby, behind the reception desk.
    const edmund = tellerTexture("edmund");
    if (this.textures.exists(edmund)) this.add.image(54, 150, edmund).setOrigin(0.5, 1).setDepth(5 + 150 / 1000);

    // Barnaby Croak, Returning Officer, behind the Ambition desk.
    if (this.textures.exists("art-hall-clerk")) {
      this.add.image(54, 212, "art-hall-clerk").setOrigin(0.5, 1).setDepth(5 + 212 / 1000);
      block(this, walls, 42, 190, 24, 16); // he does not step aside
    }

    // Nine numbered tags tied along the lid of the one chest.
    this.tags(128, 52);

    // Lamplight: two warm halos that breathe, either side of the treasury.
    for (const x of [64, 192]) {
      const halo = this.add.image(x, 30, glowTexture(this)).setBlendMode(Phaser.BlendModes.ADD).setDepth(2).setAlpha(0.7).setScale(0.8);
      this.tweens.add({ targets: halo, alpha: 0.5, duration: 900 + x * 3, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
      this.tweens.add({ targets: halo, scale: 0.86, duration: 2300 + x * 2, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
    }

    // Signs, as brass plates like the ministries' nameplates.
    this.plate(128, 110, "THE TREASURY"); // on the chest's plinth
    this.plate(54, 154, "Town Hall Clerk"); // on the desk fronts, so the gap below is clear for Mr Croak's face
    this.plate(202, 154, "Office of Receipts");
    this.plate(54, 231, "Political Ambition");

    // What you can press Enter on.
    this.hotspots.push({ x: 128, y: 138, radius: 28, label: "Enter: inspect the Treasury", act: () => bus.emit(EV.openTreasury) });
    this.hotspots.push({ x: 54, y: 186, radius: 26, label: "Enter: ask Edmund a question", act: () => bus.emit(EV.openTalk, "reception") });
    this.hotspots.push({ x: 190, y: 186, radius: 22, label: "Enter: visit the Office of Receipts", act: () => bus.emit(EV.openLedger) });
    this.hotspots.push({ x: 230, y: 186, radius: 14, label: "Enter: use the OFFICIALLY RECEIVED stamp", act: () => this.stamp() });
    this.hotspots.push({ x: 110, y: 214, radius: 26, label: "Enter: the Office of Political Ambition", act: () => bus.emit(EV.openTalk, "ambition") });
    this.hotspots.push({ x: 34, y: 114, radius: 18, label: "Enter: open the filing cabinet", act: () => bus.emit(EV.openTalk, "cabinet") });
    this.hotspots.push({ x: 228, y: 114, radius: 14, label: "Enter: read the certificate on the wall", act: () => bus.emit(EV.openTalk, "certificate") });
    this.hotspots.push({ x: 202, y: 226, radius: 18, label: "Enter: ring the bell", act: () => { sfx(this, "chime", 0.8); bus.emit(EV.openTalk, "bell"); } });
    this.hotspots.push({ x: 178, y: 226, radius: 16, label: "Enter: look through the rejected forms", act: () => bus.emit(EV.openTalk, "forms") });

    this.marker = this.add.image(0, 0, glowTexture(this)).setScale(0.4).setBlendMode(Phaser.BlendModes.ADD).setDepth(18).setVisible(false);
    this.tweens.add({ targets: this.marker, alpha: 0.5, scale: 0.48, duration: 700, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });

    this.player = new Player(this, ARRIVE.x, ARRIVE.y, state.session?.wallet ?? "visitor", 95);
    this.physics.add.collider(this.player.sprite, walls);
    this.steps = new Footsteps(this, this.player.sprite, () => "step-wood");
    setAmbience(this, "amb-office", 0.45);
    setMusic(this, "music-office", 0.35);

    this.prompt = this.add
      .text(ROOM.w / 2, ROOM.h - 4, "", { fontFamily: "monospace", fontSize: "7px", color: "#fff", backgroundColor: "#00000099", padding: { x: 4, y: 2 } })
      .setOrigin(0.5, 1)
      .setDepth(50)
      .setResolution(ZOOM * 2);

    this.input.keyboard!.on("keydown-ENTER", () => this.interact());
    this.input.keyboard!.on("keydown-E", () => this.interact());
    this.input.on("pointerdown", (p: Phaser.Input.Pointer) => {
      const h = nearest(this.hotspots, p.worldX, p.worldY);
      if (h && !state.busy && Math.hypot(h.x - this.player.x, h.y - this.player.y) <= h.radius + 24) h.act();
    });
  }

  /** THUNK. A harmless stamp: a sound, a little ink, and nothing on any ledger. */
  private stamp() {
    sfx(this, "paper", 0.8);
    const ink = this.add.text(226, 154, "RECEIVED", { fontFamily: "monospace", fontSize: "6px", color: "#a02a2a" }).setOrigin(0.5).setDepth(30).setResolution(ZOOM * 2).setAngle(-12);
    this.tweens.add({ targets: ink, y: 140, alpha: 0, duration: 1400, ease: "Sine.easeOut", onComplete: () => ink.destroy() });
    bus.emit(EV.toast, "THUNK. Receipt acknowledged. Meaning not guaranteed.", "");
  }

  /** Nine small numbered tags in a row: every politician's number, hung over the one chest. */
  private tags(cx: number, y: number) {
    const ids = [1, 2, 3, 101, 102, 103, 201, 202, 203];
    const gap = 11, x0 = cx - ((ids.length - 1) * gap) / 2;
    ids.forEach((id, i) => {
      const x = x0 + i * gap;
      const t = this.add.text(x, y, String(id), { fontFamily: "monospace", fontSize: "4px", color: "#2e2015" }).setOrigin(0.5, 0).setDepth(6.1).setResolution(ZOOM * 2);
      const w = Math.max(10, t.width + 2);
      const g = this.add.graphics().setDepth(6);
      g.fillStyle(0xd9b36a, 1).fillRoundedRect(x - w / 2, y - 1, w, 8, 1);
      g.lineStyle(1, 0x7a5a2a, 1).strokeRoundedRect(x - w / 2 + 0.5, y - 0.5, w - 1, 7, 1);
      g.lineStyle(1, 0x7a5a2a, 0.8).lineBetween(x, y - 1, x, y - 4); // the string that ties it to the lid
    });
  }

  /** A brass plate with dark lettering, centred on x with its top at y. */
  private plate(x: number, y: number, text: string, size = 6) {
    const t = this.add.text(x, y + 1, text, { fontFamily: "monospace", fontSize: `${size}px`, color: "#2e2015", align: "center" }).setOrigin(0.5, 0).setDepth(20).setResolution(ZOOM * 2);
    const w = t.width + 8, h = t.height + 2;
    const g = this.add.graphics().setDepth(19);
    g.fillStyle(0xd9b36a, 1).fillRoundedRect(x - w / 2, y, w, h, 1);
    g.lineStyle(1, 0x7a5a2a, 1).strokeRoundedRect(x - w / 2 + 0.5, y + 0.5, w - 1, h - 1, 1);
  }

  private interact() {
    if (state.busy) return;
    nearest(this.hotspots, this.player.x, this.player.y)?.act();
  }

  update() {
    if (state.busy) {
      this.player.sprite.setVelocity(0, 0);
      return;
    }
    this.player.update();
    this.steps.update(this.game.loop.delta);
    // Step into the doorway to leave, back to the Town Hall's own door.
    if (!this.leaving && this.player.y > DOORWAY.y - 8 && this.player.x >= DOORWAY.x && this.player.x <= DOORWAY.x + DOORWAY.w) {
      this.leaving = true;
      sfx(this, "door");
      this.cameras.main.fadeOut(200, 0, 0, 0);
      this.cameras.main.once("camerafadeoutcomplete", () => this.scene.start("Square", { fromHall: true }));
      return;
    }
    const h = nearest(this.hotspots, this.player.x, this.player.y);
    const stop = tourActive() ? currentStop() : null;
    this.prompt.setText(h ? h.label : stop ? `Tour: ${stop.prompt}` : "walk up to a desk · step out the door to leave");
    // The marker sits on what is near; while the tour is after a desk in here, it stays on that desk until you reach it.
    const want = stop?.id === "treasury" ? "Enter: inspect the Treasury" : stop?.id === "receipts" ? "Enter: visit the Office of Receipts" : null;
    const at = (want ? this.hotspots.find((s) => s.label === want) : undefined) ?? h;
    this.marker.setVisible(!!at);
    if (at) this.marker.setPosition(at.x, at.y - 8);
  }
}
