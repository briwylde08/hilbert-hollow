/**
 * Inside your house: one small, empty room. It opens to a citizen who has won a day in office in two
 * separate terms; until then the front door only offers the plot panel. Furnishing it comes later.
 */
import Phaser from "phaser";
import { state } from "../state";
import { Player } from "./Player";
import { DOORWAY, ROOM } from "./rooms";
import { block, preloadArt } from "./art";
import { Footsteps, preloadAudio, setAmbience, setMusic, sfx } from "./audio";
import { makeTextures } from "./textures";
import type { CitizenHistory } from "../api";

const ZOOM = 2;
/** The floor of the room as painted: five cells square, with the doorway cell below its middle. */
const FLOOR = { x: 48, y: 80, w: 160, h: 160 };
/**
 * Nothing stands in the room yet: it is bare, to be furnished by its owner later. The furniture the room was first
 * painted with is kept as separate pieces in docs/art-originals/home/ for when that is built.
 * [x, y, w, h] of anything solid goes here.
 */
const SOLID: [number, number, number, number][] = [];

/** Terms in which this citizen won at least one day while running for office. */
export function termsWon(history: CitizenHistory | null): number {
  return (history?.seats ?? []).filter((s) => (s.wins ?? 0) > 0).length;
}
/** The house opens once office has been won in two terms. */
export const TERMS_FOR_HOME = 2;
export const homeOpen = (history: CitizenHistory | null) => termsWon(history) >= TERMS_FOR_HOME;

export class HomeScene extends Phaser.Scene {
  private player!: Player;
  private prompt!: Phaser.GameObjects.Text;
  private steps!: Footsteps;
  private leaving = false;

  constructor() {
    super("Home");
  }

  init() {
    this.leaving = false;
  }

  preload() {
    preloadArt(this);
    preloadAudio(this);
  }

  create() {
    makeTextures(this);
    this.cameras.main.setBackgroundColor("#000000"); // the bare room is painted on black: match it, so no box shows round it
    this.cameras.main.setZoom(ZOOM).centerOn(ROOM.w / 2, ROOM.h / 2);
    this.physics.world.setBounds(0, 0, ROOM.w, ROOM.h);
    this.add.image(0, 0, "art-home-room").setOrigin(0).setDepth(0);

    // Walls: everything outside the floor, except the doorway.
    const walls = this.physics.add.staticGroup();
    const fr = FLOOR.x + FLOOR.w, fb = FLOOR.y + FLOOR.h;
    block(this, walls, 0, 0, ROOM.w, FLOOR.y);
    block(this, walls, 0, 0, FLOOR.x, ROOM.h);
    block(this, walls, fr, 0, ROOM.w - fr, ROOM.h);
    block(this, walls, 0, fb, DOORWAY.x, ROOM.h - fb);
    block(this, walls, DOORWAY.x + DOORWAY.w, fb, ROOM.w - DOORWAY.x - DOORWAY.w, ROOM.h - fb);
    for (const [x, y, w, h] of SOLID) block(this, walls, x, y, w, h);

    this.player = new Player(this, DOORWAY.x + DOORWAY.w / 2, fb - 18, state.session?.wallet ?? "visitor", 95);
    this.physics.add.collider(this.player.sprite, walls);
    this.steps = new Footsteps(this, this.player.sprite, () => "step-wood");
    setAmbience(this, "amb-office", 0.3);
    setMusic(this, "music-town", 0.3);

    this.prompt = this.add
      .text(ROOM.w / 2, ROOM.h - 4, "", { fontFamily: "monospace", fontSize: "7px", color: "#fff", backgroundColor: "#00000099", padding: { x: 4, y: 2 } })
      .setOrigin(0.5, 1)
      .setDepth(50)
      .setResolution(ZOOM * 2);
  }

  update() {
    if (state.busy) {
      this.player.sprite.setVelocity(0, 0);
      return;
    }
    this.player.update();
    this.steps.update(this.game.loop.delta);
    // Step into the doorway to go back out to the plot.
    if (!this.leaving && this.player.y > DOORWAY.y - 8 && this.player.x >= DOORWAY.x && this.player.x <= DOORWAY.x + DOORWAY.w) {
      this.leaving = true;
      sfx(this, "door");
      this.cameras.main.fadeOut(200, 0, 0, 0);
      this.cameras.main.once("camerafadeoutcomplete", () => this.scene.start("Plot", { visit: null, fromHome: true }));
      return;
    }
    this.prompt.setText("home · step out the door to go back to your plot");
  }
}
