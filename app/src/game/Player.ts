import Phaser from "phaser";
import { makeAvatar } from "./textures";
import { EV, bus, state } from "../state";
import { defaultLook, lookTexture } from "../look";
import { cachedPlot } from "../plotstore";
import { MINISTRIES } from "../content";

const DEFAULT_SPEED = 170;

export class Player {
  readonly sprite: Phaser.Physics.Arcade.Sprite;
  private cursors: Phaser.Types.Input.Keyboard.CursorKeys;
  private wasd: Record<"W" | "A" | "S" | "D", Phaser.Input.Keyboard.Key>;
  private speed: number;
  private regalia: Phaser.GameObjects.Image[] = [];

  constructor(scene: Phaser.Scene, x: number, y: number, wallet: string, speed = DEFAULT_SPEED) {
    this.speed = speed;
    this.sprite = scene.physics.add.sprite(x, y, this.textureFor(scene, wallet)).setDepth(10);
    this.sprite.setCollideWorldBounds(true);
    this.fitBody();
    this.dress(scene, wallet);
    const onLook = () => {
      this.sprite.setTexture(this.textureFor(scene, wallet));
      this.fitBody();
      this.dress(scene, wallet);
    };
    bus.on(EV.look, onLook);
    scene.events.once("shutdown", () => bus.off(EV.look, onLook));
    const kb = scene.input.keyboard!;
    this.cursors = kb.createCursorKeys();
    this.wasd = kb.addKeys("W,A,S,D") as Player["wasd"];
  }

  /** The honours of office, if the record grants them and the citizen chose to wear them: a sash in their ministry's colour and the ceremonial pumpkin. */
  private dress(scene: Phaser.Scene, wallet: string) {
    for (const r of this.regalia) r.destroy();
    this.regalia = [];
    const rec = cachedPlot(wallet);
    const seats = (state.history as { seats?: { ministry: number; wins?: number }[] } | null)?.seats ?? [];
    const won = seats.find((s) => (s.wins ?? 0) > 0);
    if (!rec?.regalia || !won) return;
    const colour = Phaser.Display.Color.HexStringToColor(MINISTRIES[won.ministry]?.color ?? "#c9a060").color;
    if (scene.textures.exists("art-office-sash")) this.regalia.push(scene.add.image(0, 0, "art-office-sash").setTint(colour).setDepth(11));
    if (scene.textures.exists("art-office-pumpkin")) this.regalia.push(scene.add.image(0, 0, "art-office-pumpkin").setDepth(11).setScale(0.75));
    this.place();
  }

  private place() {
    if (!this.regalia.length) return;
    const [sash, pumpkin] = this.regalia;
    if (sash) sash.setPosition(this.sprite.x, this.sprite.y - 6).setDepth(this.sprite.depth + 0.001);
    if (pumpkin) pumpkin.setPosition(this.sprite.x + 14, this.sprite.y - 10).setDepth(this.sprite.depth + 0.002);
  }

  /** The citizen's chosen look if the base art is loaded, else the runtime placeholder. */
  private textureFor(scene: Phaser.Scene, wallet: string): string {
    const look = state.look ?? defaultLook(wallet);
    return lookTexture(scene, look) ?? makeAvatar(scene, wallet);
  }

  /** Feet-sized body at the bottom of whichever sprite is in use. */
  private fitBody() {
    const w = this.sprite.width, h = this.sprite.height;
    this.sprite.body!.setSize(16, 10).setOffset(w / 2 - 8, h - 12);
  }

  update() {
    const left = this.cursors.left.isDown || this.wasd.A.isDown;
    const right = this.cursors.right.isDown || this.wasd.D.isDown;
    const up = this.cursors.up.isDown || this.wasd.W.isDown;
    const down = this.cursors.down.isDown || this.wasd.S.isDown;
    const vx = (right ? 1 : 0) - (left ? 1 : 0);
    const vy = (down ? 1 : 0) - (up ? 1 : 0);
    const len = Math.hypot(vx, vy) || 1;
    this.sprite.setVelocity((vx / len) * this.speed, (vy / len) * this.speed);
    this.sprite.setDepth(10 + this.sprite.y / 1000);
    this.place();
  }

  get x() {
    return this.sprite.x;
  }
  get y() {
    return this.sprite.y;
  }
}

/** Something the player can stand near and press Enter on. A doorway also has `walk`: stepping that close is enough. */
export type Hotspot = { x: number; y: number; radius: number; label: string; act: () => void; walk?: number };

/**
 * Doors and gates open by walking into them. A doorway only fires once the citizen has stood clear of every doorway
 * since arriving or since the last one fired, so stepping out of a building does not send them straight back in.
 */
export class Doorways {
  private armed = false;
  step(hotspots: Hotspot[], x: number, y: number): Hotspot | null {
    const inside = hotspots.find((h) => h.walk != null && Math.hypot(h.x - x, h.y - y) <= h.walk) ?? null;
    if (!inside) this.armed = true;
    if (!inside || !this.armed) return null;
    this.armed = false;
    return inside;
  }
}

export function nearest(hotspots: Hotspot[], x: number, y: number): Hotspot | null {
  let best: Hotspot | null = null;
  let bestD = Infinity;
  for (const h of hotspots) {
    const d = Math.hypot(h.x - x, h.y - y);
    if (d <= h.radius && d < bestD) {
      best = h;
      bestD = d;
    }
  }
  return best;
}
