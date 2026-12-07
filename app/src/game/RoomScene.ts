/**
 * Inside a ministry. One painted room, three politicians at their lecterns,
 * a door back to the square. Press Enter at a politician to hear the pitch
 * and give. The ministry is a department of the Town Hall: its politicians
 * are numbers on the one contract.
 */
import Phaser from "phaser";
import { byMinistry, ministryOf } from "../content";
import { EV, bus, state } from "../state";
import { wAddress } from "../chain";
import { copyAddress } from "../ui";
import { activeSeat, allSeats, loadSeats, seatLook, titledName } from "../seats";
import { lookTexture, normalizeLook } from "../look";
import { Player, nearest, type Hotspot } from "./Player";
import { ARRIVE, DOORWAY, LAYOUTS, ROOM, WALKABLE, type RoomProp } from "./rooms";
import { block, preloadArt } from "./art";
import { glowTexture } from "./dressing";
import { completeStop, currentStop, tourActive } from "../tutorial";
import { Footsteps, preloadAudio, setAmbience, setMusic, sfx } from "./audio";
import { makeAvatar, makeTextures } from "./textures";

const ZOOM = 2;

/** Widest a nameplate may be before it wraps; stations sit 64px apart. */
const NAME_LANE = 54;

/** Split a name into the two lines whose longer line is shortest, breaking only at spaces. */
function wrapName(name: string): string {
  const words = name.split(" ");
  if (words.length < 2) return name;
  let best = name, bestLen = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(" "), b = words.slice(i).join(" ");
    const len = Math.max(a.length, b.length);
    if (len <= bestLen) { bestLen = len; best = `${a}\n${b}`; } // ties break later, so an initial stays with the first name
  }
  return best;
}

export class RoomScene extends Phaser.Scene {
  private ministry = 0;
  private player!: Player;
  private hotspots: Hotspot[] = [];
  private prompt!: Phaser.GameObjects.Text;
  private marker!: Phaser.GameObjects.Image;
  private leaving = false;
  private steps!: Footsteps;
  private seatSig = "";

  constructor() {
    super("Room");
  }

  init(data: { ministry?: number }) {
    this.ministry = data.ministry ?? 0;
    this.hotspots = [];
    this.leaving = false;
  }

  preload() {
    preloadArt(this);
    preloadAudio(this);
  }

  create() {
    makeTextures(this);
    const m = ministryOf(this.ministry);
    const layout = LAYOUTS[this.ministry];
    this.cameras.main.setBackgroundColor("#120f0c");
    this.cameras.main.setZoom(ZOOM).centerOn(ROOM.w / 2, ROOM.h / 2);
    this.physics.world.setBounds(0, 0, ROOM.w, ROOM.h);

    this.add.image(0, 0, "art-room-shell").setOrigin(0).setDepth(0);

    // Walls: everything outside the walkable floor, except the doorway.
    const walls = this.physics.add.staticGroup();
    const wx = WALKABLE.x, wy = WALKABLE.y, wr = WALKABLE.x + WALKABLE.w, wb = WALKABLE.y + WALKABLE.h;
    block(this, walls, 0, 0, ROOM.w, wy); // back wall
    block(this, walls, 0, 0, wx, ROOM.h); // left
    block(this, walls, wr, 0, ROOM.w - wr, ROOM.h); // right
    block(this, walls, 0, wb, DOORWAY.x, ROOM.h - wb); // bottom left of the door
    block(this, walls, DOORWAY.x + DOORWAY.w, wb, ROOM.w - DOORWAY.x - DOORWAY.w, ROOM.h - wb); // bottom right

    const prop = (p: RoomProp) => {
      if (!this.textures.exists(`art-${p.key}`)) return; // not drawn yet
      const depth = p.wall || p.key === "office-rug" ? 1 : 5 + p.y / 1000;
      const img = this.add.image(p.x, p.y, `art-${p.key}`).setOrigin(0.5, 1).setDepth(depth);
      if (p.key === "office-rug") img.setTint(0x9a7060).setAlpha(0.85); // the runner came out brighter than "faded"
      if (p.solid) block(this, walls, p.x - p.solid[0] / 2, p.y - p.solid[1], p.solid[0], p.solid[1]);
    };
    for (const f of layout.furniture) prop(f);

    // The three stations: politician behind the lectern, props beside, nameplate in front.
    byMinistry(this.ministry).forEach((p, i) => {
      const st = layout.stations[i];
      const key = this.textures.exists(`art-politician-${p.id}`) ? `art-politician-${p.id}` : makeAvatar(this, `politician-${p.id}`);
      this.add.image(st.x, st.y, key).setOrigin(0.5, 1).setDepth(5 + st.y / 1000);
      const ly = st.y + 18;
      if (this.textures.exists(`art-${st.lectern}`)) {
        this.add.image(st.x, ly, `art-${st.lectern}`).setOrigin(0.5, 1).setDepth(5 + ly / 1000);
        block(this, walls, st.x - 12, ly - 12, 24, 12);
      }
      for (const pr of st.props) prop(pr);
      const plateBottom = this.nameplate(st.x, ly + 3, p.name);
      this.addressPlate(st.x, plateBottom + 1, p.id);
      this.hotspots.push({ x: st.x, y: ly + 10, radius: 24, label: `Enter: hear ${p.name}`, act: () => bus.emit(EV.openDonate, p.id) });
    });

    // The people's lectern, by the right wall: a citizen's seat this week, or an invitation to take it.
    this.peoplesLectern(walls);

    // The ministry's name on a brass plaque along the lintel, above the windows.
    this.signboard(ROOM.w / 2, 1, m.name.toUpperCase());

    // A soft amber marker over whatever you could press Enter on.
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
  }

  /** The fourth lectern. Whoever holds the seat stands at it in their own look; empty, its plate reads "Run for Office". */
  private peoplesLectern(walls: Phaser.Physics.Arcade.StaticGroup) {
    // In the open floor on the right, clear of the third station's plates above and the wall beside.
    const px = 192, py = 190, ly = py + 18;
    const lectern = this.textures.exists("art-lectern-people") ? "art-lectern-people" : "art-lectern-plain";
    this.add.image(px, ly, `${lectern}`).setOrigin(0.5, 1).setDepth(5 + ly / 1000);
    block(this, walls, px - 12, ly - 12, 24, 12);
    const seat = activeSeat(this.ministry);
    this.seatSig = seat ? `${seat.politician}:${seat.wallet}:${seat.wins ?? 0}:${JSON.stringify(seat.look ?? null)}` : "empty";
    if (seat) {
      const look = seatLook(seat);
      const key = (look ? lookTexture(this, normalizeLook(look)) : null) ?? makeAvatar(this, `seat-${seat.politician}`);
      this.add.image(px, py, key).setOrigin(0.5, 1).setDepth(5 + py / 1000);
      const plateBottom = this.nameplate(px, ly + 3, titledName(seat));
      this.addressPlate(px, plateBottom + 1, seat.politician);
      const mine = state.session?.wallet === seat.wallet;
      this.hotspots.push({
        x: px, y: ly + 10, radius: 24,
        label: mine ? "This is you · Enter: your campaign" : `Enter: hear ${titledName(seat)}`,
        act: () => (mine ? bus.emit(EV.openRun, this.ministry) : bus.emit(EV.openDonate, seat.politician)),
      });
    } else {
      this.nameplate(px, ly + 3, "Run for Office");
      this.hotspots.push({ x: px, y: ly + 10, radius: 24, label: "Enter: run for office", act: () => bus.emit(EV.openRun, this.ministry) });
    }
    // The registry may not have loaded yet, or may change while you stand here: redraw when it does.
    const onSeats = () => {
      const s = activeSeat(this.ministry);
      const sig = s ? `${s.politician}:${s.wallet}:${s.wins ?? 0}:${JSON.stringify(s.look ?? null)}` : "empty"; // a candidate who changes their look is redrawn
      if (sig !== this.seatSig && this.scene.isActive()) this.scene.restart({ ministry: this.ministry });
    };
    bus.on(EV.seats, onSeats);
    this.events.once("shutdown", () => bus.off(EV.seats, onSeats));
    void loadSeats(); // every visit: who holds the lectern, and how they look today
  }

  /** A small brass nameplate on the floor in front of a lectern. A name too wide for its lane wraps onto two balanced lines. */
  private nameplate(x: number, y: number, name: string): number {
    const t = this.add.text(x, y, name, { fontFamily: "monospace", fontSize: "6px", color: "#2e2015", align: "center", lineSpacing: -1 }).setOrigin(0.5, 0).setDepth(20).setResolution(ZOOM * 2);
    if (t.width > NAME_LANE) t.setText(wrapName(name));
    const w = t.width + 6, h = t.height + 2;
    const g = this.add.graphics().setDepth(19);
    g.fillStyle(0xd9b36a, 1).fillRoundedRect(x - w / 2, y - 1, w, h, 1);
    g.lineStyle(1, 0x7a5a2a, 1).strokeRoundedRect(x - w / 2 + 0.5, y - 0.5, w - 1, h - 1, 1);
    return y - 1 + h;
  }

  /**
   * The politician's W address on a smaller plate under the name: the Town Hall's
   * address with their number on the end. Click to copy; anyone can pay it from
   * anywhere, and the notice board will say what the Town Hall made of that.
   */
  private addressPlate(x: number, y: number, politician: number) {
    const w = wAddress(politician);
    const t = this.add
      .text(x, y, `${w.slice(0, 5)}…${w.slice(-4)}  copy`, { fontFamily: "monospace", fontSize: "5px", color: "#3a2a18" })
      .setOrigin(0.5, 0)
      .setDepth(20)
      .setResolution(ZOOM * 2)
      .setInteractive({ useHandCursor: true });
    const pw = t.width + 6, ph = t.height + 2;
    const g = this.add.graphics().setDepth(19);
    g.fillStyle(0xc9b27c, 1).fillRoundedRect(x - pw / 2, y - 1, pw, ph, 1);
    g.lineStyle(1, 0x7a5a2a, 1).strokeRoundedRect(x - pw / 2 + 0.5, y - 0.5, pw - 1, ph - 1, 1);
    t.on("pointerdown", () => copyAddress(politician));
  }

  /** The ministry's name on a brass plaque along the lintel, where it hides nothing. */
  private signboard(x: number, y: number, title: string) {
    const t = this.add.text(x, y + 1, title, { fontFamily: "monospace", fontSize: "6px", color: "#2e2015" }).setOrigin(0.5, 0).setDepth(20).setResolution(ZOOM * 2);
    const w = t.width + 10, h = 9;
    const g = this.add.graphics().setDepth(19);
    g.fillStyle(0xd9b36a, 1).fillRoundedRect(x - w / 2, y, w, h, 1);
    g.lineStyle(1, 0x7a5a2a, 1).strokeRoundedRect(x - w / 2 + 0.5, y + 0.5, w - 1, h - 1, 1);
  }

  private interact() {
    if (state.busy) return;
    const h = nearest(this.hotspots, this.player.x, this.player.y);
    h?.act();
  }

  update() {
    if (state.busy) {
      this.player.sprite.setVelocity(0, 0);
      return;
    }
    this.player.update();
    this.steps.update(this.game.loop.delta);
    // Step into the doorway to leave.
    // The sprite's centre cannot pass the world bound, so the trigger line sits just inside the doorway cell.
    if (!this.leaving && this.player.y > DOORWAY.y - 8 && this.player.x >= DOORWAY.x && this.player.x <= DOORWAY.x + DOORWAY.w) {
      this.leaving = true;
      sfx(this, "door");
      this.cameras.main.fadeOut(200, 0, 0, 0);
      this.cameras.main.once("camerafadeoutcomplete", () => this.scene.start("Square", { from: this.ministry }));
      return;
    }
    const h = nearest(this.hotspots, this.player.x, this.player.y);
    if (h && /^Enter: hear /.test(h.label)) completeStop("lectern");
    const stop = tourActive() ? currentStop() : null;
    this.prompt.setText(h ? h.label : stop ? `Tour: ${stop.prompt}` : "walk to a lectern · step out the door to leave");
    this.marker.setVisible(!!h);
    if (h) this.marker.setPosition(h.x, h.y - 6); // on the nameplate
  }
}
