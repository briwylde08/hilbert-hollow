/**
 * Life in the square: townsfolk who amble between spots and butterflies that
 * drift between flowers. Townsfolk are random citizens drawn from the same
 * base figures and recolour as the player's look, so they cost no art.
 */
import Phaser from "phaser";
import { PARTS, SPECIES, type Look, lookTexture } from "../look";

/** A small deterministic PRNG so the square looks the same every visit. */
export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1_000_000) / 1_000_000;
  };
}

/** A random look: people twice as common as each other kind. */
export function randomLook(rand: () => number): Look {
  const pool = [SPECIES[0], ...SPECIES];
  const sp = pool[Math.floor(rand() * pool.length)];
  const base = sp.bases[Math.floor(rand() * sp.bases.length)].id;
  const look = { species: sp.id, base } as Look;
  for (const part of PARTS) look[part] = sp.choices[part][Math.floor(rand() * sp.choices[part].length)];
  return look;
}

export type Spot = { x: number; y: number };

export class Wanderer {
  readonly sprite: Phaser.Physics.Arcade.Sprite;
  private target: Spot | null = null;
  private wait = 0;
  private stuck = 0;
  private lastD = Infinity;
  private bubble: { plate: Phaser.GameObjects.Graphics; text: Phaser.GameObjects.Text; close: Phaser.GameObjects.Text; until: number } | null = null;
  private said = 0; // how many times this one has been stopped, to cycle through the lines
  /** Guide mode: following a planned path to a goal instead of wandering. */
  private guide: { path: Spot[]; idx: number; goal: Spot; plan: (from: Spot, to: Spot, avoid: Spot[]) => Spot[]; replans: number } | null = null;
  private held = false; // standing still on purpose (a guide waiting for you)
  private paused = false; // a guide waiting for you to catch up
  private guideSpeed = 56;

  /** Walk to `goal` along a planned path (guide mode). Call `arrived()` to know when there. */
  lead(goal: Spot, plan: (from: Spot, to: Spot, avoid: Spot[]) => Spot[]) {
    this.held = false;
    this.paused = false;
    this.target = null;
    const path = plan({ x: this.sprite.x, y: this.sprite.y }, goal, []);
    this.guide = { path: path.length ? path : [goal], idx: 0, goal, plan, replans: 0 }; // no route: walk straight and let physics argue
    this.lastD = Infinity;
    this.stuck = 0;
  }
  /** Stand still here until released or led elsewhere. */
  hold() {
    this.held = true;
    this.guide = null;
    this.target = null;
    (this.sprite.body as Phaser.Physics.Arcade.Body).setVelocity(0, 0);
  }
  /** Back to wandering. */
  release() {
    this.held = false;
    this.paused = false;
    this.guide = null;
    this.target = null;
    this.wait = 800;
  }
  /** Pause or resume a guide on the way (waiting for a straggler). */
  setPaused(on: boolean) {
    this.paused = on;
    if (on) (this.sprite.body as Phaser.Physics.Arcade.Body).setVelocity(0, 0);
  }
  /** True when guide mode reached its goal (and is now holding there). */
  arrived(): boolean {
    return this.held && !this.guide;
  }
  get guiding(): boolean {
    return !!this.guide || this.held;
  }
  /** Say something now, without the wander pause that `say` adds (guides keep their footing). */
  speak(line: string) {
    const wasGuide = this.guide, wasHeld = this.held;
    this.say([line]);
    this.guide = wasGuide;
    this.held = wasHeld;
  }

  /** Stop and say something: a small speech bubble above the head for a few seconds, then wander on. */
  say(lines: string[]) {
    if (!lines.length) return;
    this.clearBubble();
    const line = lines[(this.seed * 5 + this.said * 11) % lines.length]; // each villager walks the pool from its own start
    this.said++;
    this.target = null;
    const hold = Math.max(4000, line.length * 60); // long lines stay up long enough to read
    this.wait = hold + 200;
    // A plain sans-serif at a readable size (system fonts only: nothing to license or load).
    const text = this.scene.add.text(0, 0, line, { fontFamily: 'Verdana, Geneva, "Segoe UI", sans-serif', fontSize: "12px", color: "#2e2015", wordWrap: { width: 200 }, align: "center", lineSpacing: 2 }).setOrigin(0.5, 1).setDepth(46).setResolution(3);
    const plate = this.scene.add.graphics().setDepth(45);
    // Three ways out: the little × in the corner, a click anywhere on the words, or Esc.
    const close = this.scene.add.text(0, 0, "×", { fontFamily: 'Verdana, Geneva, "Segoe UI", sans-serif', fontSize: "12px", color: "#7a5a2a", padding: { x: 4, y: 2 } }).setOrigin(0.5, 0.5).setDepth(47).setResolution(3);
    const shut = (_p: unknown, _x: unknown, _y: unknown, ev?: { stopPropagation(): void }) => { ev?.stopPropagation(); this.dismiss(); }; // do not also walk the player there
    close.setInteractive({ useHandCursor: true }).on("pointerdown", shut);
    text.setInteractive({ useHandCursor: true }).on("pointerdown", shut);
    this.scene.input.keyboard?.on("keydown-ESC", this.dismiss, this);
    this.bubble = { plate, text, close, until: this.scene.time.now + hold };
    this.placeBubble();
  }

  private placeBubble() {
    if (!this.bubble) return;
    const { plate, text, close } = this.bubble;
    const x = Phaser.Math.Clamp(this.sprite.x, 120, this.scene.scale.width - 120), y = this.sprite.y - this.sprite.height / 2 - 6;
    text.setPosition(x, y);
    const w = text.width + 30, h = text.height + 8; // a gutter each side; the right one holds the ×
    close.setPosition(x + w / 2 - 8, y - h + 10);
    plate.clear();
    plate.fillStyle(0xf1e6c8, 0.96).fillRoundedRect(x - w / 2, y - h + 2, w, h, 5);
    plate.fillTriangle(this.sprite.x - 4, y + 2, this.sprite.x + 4, y + 2, this.sprite.x, y + 8);
    plate.lineStyle(1, 0x7a5a2a, 1).strokeRoundedRect(x - w / 2 + 0.5, y - h + 2.5, w - 1, h - 1, 5);
  }

  private clearBubble() {
    if (!this.bubble) return;
    this.bubble.plate.destroy();
    this.bubble.text.destroy();
    this.bubble.close.destroy();
    this.bubble = null;
    this.scene.input.keyboard?.off("keydown-ESC", this.dismiss, this);
  }

  /** The player closed the bubble: put it away and (unless guiding) get moving again. */
  dismiss() {
    if (!this.bubble) return;
    this.clearBubble();
    if (!this.guide && !this.held) this.wait = Math.min(this.wait, 300);
  }

  /** Close enough to stop for a word. */
  near(x: number, y: number, within = 40): boolean {
    return Math.hypot(this.sprite.x - x, this.sprite.y - y) < within;
  }

  constructor(
    private scene: Phaser.Scene,
    x: number,
    y: number,
    look: Look | { texture: string },
    private spots: Spot[],
    private open: (x: number, y: number) => boolean,
    private rand: () => number,
    private speed = 40,
    private seed = 0
  ) {
    // A recoloured citizen, or a finished sprite already loaded under its own texture key.
    const key = "texture" in look ? (scene.textures.exists(look.texture) ? look.texture : "__DEFAULT") : lookTexture(scene, look) ?? "__DEFAULT";
    this.sprite = scene.physics.add.sprite(x, y, key);
    this.sprite.setPushable(false);
    const w = this.sprite.width, h = this.sprite.height;
    this.sprite.body!.setSize(16, 10).setOffset(w / 2 - 8, h - 12);
    this.wait = 500 + rand() * 3000;
  }

  private pick(): Spot {
    // Half the time head for somewhere interesting, otherwise anywhere open.
    if (this.spots.length && this.rand() < 0.5) {
      const s = this.spots[Math.floor(this.rand() * this.spots.length)];
      return { x: s.x + (this.rand() - 0.5) * 40, y: s.y + (this.rand() - 0.5) * 24 };
    }
    for (let i = 0; i < 20; i++) {
      const p = { x: 40 + this.rand() * (this.scene.scale.width - 80), y: 60 + this.rand() * (this.scene.scale.height - 100) };
      if (this.open(p.x, p.y)) return p;
    }
    return { x: this.sprite.x, y: this.sprite.y };
  }

  update(delta: number) {
    const body = this.sprite.body as Phaser.Physics.Arcade.Body;
    if (this.bubble) {
      if (this.scene.time.now > this.bubble.until) this.clearBubble();
      else this.placeBubble();
    }
    if (this.guide) {
      // Follow the planned path waypoint by waypoint; re-plan when something is in the way.
      if (this.paused) { body.setVelocity(0, 0); this.sprite.setDepth(10 + this.sprite.y / 1000); return; }
      const g = this.guide;
      const wp = g.path[g.idx];
      if (!wp) { this.hold(); this.sprite.setDepth(10 + this.sprite.y / 1000); return; }
      const dx = wp.x - this.sprite.x, dy = wp.y - this.sprite.y;
      const d = Math.hypot(dx, dy);
      if (d < 5) {
        g.idx++;
        this.lastD = Infinity;
        this.stuck = 0;
        if (g.idx >= g.path.length) { this.hold(); }
      } else {
        body.setVelocity((dx / d) * this.guideSpeed, (dy / d) * this.guideSpeed);
        this.stuck = d < this.lastD - 0.01 ? 0 : this.stuck + delta;
        this.lastD = Math.min(this.lastD, d);
        if (this.stuck > 600) {
          // Something is in the way (a villager, the player, a corner). Close to the goal: stop here and call it arrived.
          g.replans++;
          if (Math.hypot(g.goal.x - this.sprite.x, g.goal.y - this.sprite.y) < 40) { this.hold(); this.sprite.setDepth(10 + this.sprite.y / 1000); return; }
          // Otherwise plan again from here, steering round whatever stands just ahead; with no route, walk straight and let physics argue.
          const ahead = { x: this.sprite.x + (dx / d) * 24, y: this.sprite.y + (dy / d) * 24 };
          const again = g.plan({ x: this.sprite.x, y: this.sprite.y }, g.goal, g.replans % 3 ? [ahead] : []);
          g.path = again.length ? again : [g.goal];
          g.idx = 0;
          this.lastD = Infinity;
          this.stuck = 0;
        }
      }
      this.sprite.setDepth(10 + this.sprite.y / 1000);
      return;
    }
    if (this.held) {
      body.setVelocity(0, 0);
      this.sprite.setDepth(10 + this.sprite.y / 1000);
      return;
    }
    if (!this.target) {
      this.wait -= delta;
      body.setVelocity(0, 0);
      if (this.wait <= 0) {
        this.target = this.pick();
        this.lastD = Infinity;
        this.stuck = 0;
      }
    } else {
      const dx = this.target.x - this.sprite.x, dy = this.target.y - this.sprite.y;
      const d = Math.hypot(dx, dy);
      // Arrived, or walked into something: stand a while, then go somewhere else.
      if (d < 4 || this.stuck > 700) {
        this.target = null;
        this.wait = 1000 + this.rand() * 4000;
        body.setVelocity(0, 0);
      } else {
        body.setVelocity((dx / d) * this.speed, (dy / d) * this.speed);
        this.stuck = d < this.lastD - 0.01 ? 0 : this.stuck + delta;
        this.lastD = Math.min(this.lastD, d);
      }
    }
    this.sprite.setDepth(10 + this.sprite.y / 1000);
  }
}

export class Butterfly {
  /** The container travels; the wings inside it flap and bob, so the tweens never fight. */
  readonly root: Phaser.GameObjects.Container;
  private wings: Phaser.GameObjects.Image;

  constructor(private scene: Phaser.Scene, key: string, private flowers: Spot[], private rand: () => number) {
    const start = flowers[Math.floor(rand() * flowers.length)];
    this.wings = scene.add.image(0, 0, key).setScale(0.5);
    this.root = scene.add.container(start.x, start.y - 6, [this.wings]).setDepth(40);
    // Flap: squash the wings seen from above.
    scene.tweens.add({ targets: this.wings, scaleX: 0.12, duration: 90 + rand() * 60, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
    this.rest();
  }

  private rest() {
    this.scene.time.delayedCall(800 + this.rand() * 3000, () => this.fly());
  }

  private fly() {
    // Mostly flower to flower, sometimes a loop over the lawn.
    const to = this.rand() < 0.7
      ? this.flowers[Math.floor(this.rand() * this.flowers.length)]
      : { x: 40 + this.rand() * (this.scene.scale.width - 80), y: 60 + this.rand() * (this.scene.scale.height - 120) };
    const tx = to.x + (this.rand() - 0.5) * 16, ty = to.y - 6 + (this.rand() - 0.5) * 10;
    const d = Math.hypot(tx - this.root.x, ty - this.root.y);
    const duration = (d / 35) * 1000 + 400;
    this.scene.tweens.add({ targets: this.root, x: tx, y: ty, duration, ease: "Sine.easeInOut", onComplete: () => this.rest() });
    // A wobbly path: bob up and down a few times on the way.
    const bobs = Math.max(1, Math.round(duration / 700));
    this.scene.tweens.add({ targets: this.wings, y: -8, duration: duration / (bobs * 2), yoyo: true, repeat: bobs - 1, ease: "Sine.easeInOut" });
  }
}

/** A small bird that hops along the paths and flies off when the player comes close. */
export class Bird {
  readonly image: Phaser.GameObjects.Image;
  private busy = false;
  private shy = 48;

  constructor(private scene: Phaser.Scene, key: string, private perches: Spot[], private rand: () => number) {
    const at = perches[Math.floor(rand() * perches.length)];
    this.image = scene.add.image(at.x, at.y, key).setScale(0.5).setOrigin(0.5, 1).setDepth(8);
    this.rest();
  }

  private rest() {
    this.busy = false;
    this.scene.time.delayedCall(600 + this.rand() * 2600, () => {
      if (this.busy) return;
      this.rand() < 0.75 ? this.hop() : this.flyTo(this.perches[Math.floor(this.rand() * this.perches.length)]);
    });
  }

  /** A couple of short hops nearby. */
  private hop() {
    this.busy = true;
    const dx = (this.rand() - 0.5) * 28, dy = (this.rand() - 0.5) * 16;
    this.image.setFlipX(dx < 0);
    this.scene.tweens.add({ targets: this.image, x: this.image.x + dx, y: this.image.y + dy, duration: 260, ease: "Sine.easeInOut" });
    this.scene.tweens.add({ targets: this.image, y: "-=5", duration: 130, yoyo: true, ease: "Quad.easeOut", onComplete: () => this.rest() });
  }

  private flyTo(to: Spot) {
    this.busy = true;
    const d = Math.hypot(to.x - this.image.x, to.y - this.image.y);
    this.image.setFlipX(to.x < this.image.x);
    const duration = (d / 160) * 1000 + 300;
    this.scene.tweens.add({ targets: this.image, x: to.x, y: to.y, duration, ease: "Sine.easeInOut", onComplete: () => this.rest() });
    // Flap by squashing on the way.
    this.scene.tweens.add({ targets: this.image, scaleY: 0.25, duration: 90, yoyo: true, repeat: Math.floor(duration / 180), ease: "Sine.easeInOut" });
  }

  update(px: number, py: number) {
    if (this.busy) return;
    if (Math.hypot(px - this.image.x, py - this.image.y) < this.shy) {
      // Startled: off to somewhere far from the player.
      const far = this.perches.filter((p) => Math.hypot(p.x - px, p.y - py) > 200);
      this.flyTo(far[Math.floor(this.rand() * far.length)] ?? this.perches[0]);
    }
  }
}
