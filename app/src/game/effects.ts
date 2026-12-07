/**
 * Small composable effects that make a prize feel alive: sparkles, perching
 * birds, a night glow, breathing, falling leaves, steam, water spray,
 * fireflies, bees, snow sliding off, a tiny vehicle doing laps, fluttering
 * paper, a light pulse. All tweens and tiny generated textures, no art.
 * Each Friday landmark has a signature set (FRIDAY_EFFECTS) plus one random
 * extra per plot, seeded by the wallet, so no two plots move the same way.
 */
import Phaser from "phaser";
import { glowTexture } from "./dressing";
import { Bird } from "./wander";

export type EffectName = "sparkles" | "birds" | "glow" | "breathe" | "leaves" | "steam" | "spray" | "fireflies" | "bees" | "snowslide" | "laps" | "paper" | "pulse";
export const EFFECTS: EffectName[] = ["sparkles", "birds", "glow", "breathe", "leaves", "steam", "spray", "fireflies", "bees", "snowslide", "laps", "paper", "pulse"];

/** Each landmark's signature effects, in character. */
export const FRIDAY_EFFECTS: Record<number, EffectName[]> = {
  1: ["leaves", "glow", "birds"], // the Great Elder Tree
  2: ["sparkles", "glow", "bees"], // the Grand Botanical Conservatory
  3: ["birds", "bees", "snowslide"], // the Great Bottoms Agricultural Complex
  101: ["pulse", "breathe", "steam"], // the Tomorrow Spire
  102: ["spray", "sparkles", "glow"], // the Pavilion of Unnecessary Splendor
  103: ["paper", "snowslide"], // the Municipal Compliance Center
  201: ["sparkles", "birds", "laps"], // the Grand Doodad Collection
  202: ["steam", "laps", "pulse"], // the Torqueasaurus
  203: ["fireflies", "pulse", "breathe"], // the Abernathy Institute
};

/** A quiet effect an everyday prize may borrow now and then. */
export const QUIET: EffectName[] = ["sparkles", "breathe", "fireflies", "leaves"];

function textures(scene: Phaser.Scene) {
  const once = (key: string, w: number, h: number, draw: (g: Phaser.GameObjects.Graphics) => void) => {
    if (scene.textures.exists(key)) return;
    const g = scene.add.graphics();
    draw(g);
    g.generateTexture(key, w, h);
    g.destroy();
  };
  once("fx-dot", 2, 2, (g) => g.fillStyle(0xffffff, 1).fillRect(0, 0, 2, 2));
  once("fx-leaf", 3, 3, (g) => { g.fillStyle(0xffffff, 1).fillRect(0, 1, 3, 1); g.fillRect(1, 0, 1, 3); });
  once("fx-ring", 24, 24, (g) => g.lineStyle(2, 0xffffff, 1).strokeCircle(12, 12, 10));
  once("fx-paper", 4, 3, (g) => g.fillStyle(0xffffff, 1).fillRect(0, 0, 4, 3));
  once("fx-car", 6, 4, (g) => { g.fillStyle(0xffffff, 1).fillRect(0, 0, 6, 4); g.fillStyle(0x000000, 1).fillRect(0, 3, 2, 1).fillRect(4, 3, 2, 1); });
}

export type Rand = () => number;

/** The box a sprite (origin bottom-centre) occupies, in world pixels. */
function box(t: Phaser.GameObjects.Image) {
  const w = t.displayWidth, h = t.displayHeight;
  return { left: t.x - w / 2, right: t.x + w / 2, top: t.y - h, bottom: t.y, cx: t.x, cy: t.y - h / 2, w, h };
}

/**
 * Attach effects to a sprite. Returns a function that removes them all; call
 * it before moving the sprite and attach again after, since effects are placed
 * around where the sprite stood.
 */
export function attachEffects(scene: Phaser.Scene, target: Phaser.GameObjects.Image, names: EffectName[], rand: Rand): () => void {
  textures(scene);
  const made: Phaser.GameObjects.GameObject[] = [];
  const tweens: Phaser.Tweens.Tween[] = [];
  const timers: Phaser.Time.TimerEvent[] = [];
  const birds: Bird[] = [];
  const b = box(target);
  const depth = target.depth;
  // The size the thing is drawn at now (a prize may be shown at double size): effects work from it and give it back.
  const base = { x: target.scaleX, y: target.scaleY };
  const img = (key: string, x: number, y: number, d = depth + 0.4) => { const i = scene.add.image(x, y, key).setDepth(d); made.push(i); return i; };
  const tw = (cfg: Phaser.Types.Tweens.TweenBuilderConfig) => { const t = scene.tweens.add(cfg); tweens.push(t); return t; };
  const every = (ms: number, fn: () => void, jitter = 0.5) => { const ev = scene.time.addEvent({ delay: ms * (1 - jitter / 2 + rand() * jitter), loop: true, callback: fn }); timers.push(ev); };
  const jitter = (base: number, pct = 0.3) => base * (1 - pct / 2 + rand() * pct);

  for (const name of names) {
    switch (name) {
      case "sparkles": {
        const n = 3 + Math.floor(rand() * 3);
        for (let i = 0; i < n; i++) {
          const s = img("sparkle", b.left + rand() * b.w, b.top + rand() * b.h * 0.8, depth + 0.6).setScale(0.6 + rand() * 0.4).setAlpha(0);
          tw({ targets: s, angle: 360, duration: jitter(2200), repeat: -1 });
          tw({ targets: s, alpha: { from: 0, to: 0.9 }, duration: jitter(700), yoyo: true, repeat: -1, delay: rand() * 1400, hold: jitter(300), repeatDelay: jitter(900, 0.8),
            onRepeat: () => s.setPosition(b.left + rand() * b.w, b.top + rand() * b.h * 0.8) });
        }
        break;
      }
      case "birds": {
        const perches = [
          { x: b.left + 6, y: b.top + 6 }, { x: b.cx, y: b.top + 4 }, { x: b.right - 6, y: b.top + 8 },
          { x: b.left - 10, y: b.bottom }, { x: b.right + 10, y: b.bottom },
        ];
        const n = 1 + Math.floor(rand() * 2);
        for (let i = 0; i < n; i++) {
          const key = scene.textures.exists(`art-bird-${i % 2}`) ? `art-bird-${i % 2}` : "fx-dot";
          const bird = new Bird(scene, key, perches, rand);
          bird.image.setDepth(depth + 0.7);
          birds.push(bird);
          made.push(bird.image);
        }
        break;
      }
      case "glow": {
        const g = img(glowTexture(scene), b.cx, b.cy + b.h * 0.1, depth - 0.3).setBlendMode(Phaser.BlendModes.ADD).setScale(b.w / 90).setAlpha(0.22);
        tw({ targets: g, alpha: 0.4, scale: (b.w / 90) * 1.08, duration: jitter(1800), yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
        break;
      }
      case "breathe": {
        tw({ targets: target, scaleY: base.y * 1.015, scaleX: base.x * 0.995, duration: jitter(2400), yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
        break;
      }
      case "leaves": {
        const n = 3 + Math.floor(rand() * 3);
        for (let i = 0; i < n; i++) {
          const l = img("fx-leaf", b.left + rand() * b.w, b.top + rand() * 10, depth + 0.5).setTint([0x7a8a3a, 0xa86b43, 0xc9b27c][i % 3]).setAlpha(0);
          const fall = () => {
            l.setPosition(b.left + rand() * b.w, b.top + rand() * 10).setAlpha(0.9);
            tw({ targets: l, y: b.bottom + 6, x: l.x + (rand() - 0.5) * 24, angle: 180 + rand() * 180, alpha: 0, duration: jitter(2600), ease: "Sine.easeIn" });
          };
          every(3200, fall, 0.9);
        }
        break;
      }
      case "steam": {
        every(900, () => {
          const s = img(glowTexture(scene), b.cx + (rand() - 0.5) * b.w * 0.3, b.top + 4, depth + 0.6).setScale(0.08).setAlpha(0.35).setTint(0xdde6ee);
          tw({ targets: s, y: b.top - 26 - rand() * 10, scale: 0.22, alpha: 0, duration: jitter(1800), ease: "Sine.easeOut", onComplete: () => s.destroy() });
        }, 0.6);
        break;
      }
      case "spray": {
        every(140, () => {
          const d = img("fx-dot", b.cx + (rand() - 0.5) * 6, b.top + b.h * 0.35, depth + 0.6).setTint(0xcfe8ff).setAlpha(0.9);
          const dx = (rand() - 0.5) * 30;
          tw({ targets: d, x: d.x + dx, y: d.y - 14 - rand() * 8, duration: 260, ease: "Quad.easeOut", onComplete: () => tw({ targets: d, y: d.y + 22, alpha: 0, duration: 300, ease: "Quad.easeIn", onComplete: () => d.destroy() }) });
        }, 0.5);
        break;
      }
      case "fireflies": {
        const n = 4 + Math.floor(rand() * 3);
        for (let i = 0; i < n; i++) {
          const f = img("fx-dot", b.left + rand() * b.w, b.top + rand() * b.h, depth + 0.6).setTint(0xf2e394).setAlpha(0);
          const drift = () => {
            tw({ targets: f, x: b.left - 8 + rand() * (b.w + 16), y: b.top - 6 + rand() * (b.h + 12), duration: jitter(2600), ease: "Sine.easeInOut", onComplete: drift });
          };
          drift();
          tw({ targets: f, alpha: { from: 0, to: 0.95 }, duration: jitter(500), yoyo: true, repeat: -1, delay: rand() * 1500, repeatDelay: jitter(1200, 0.9) });
        }
        break;
      }
      case "bees": {
        const n = 2 + Math.floor(rand() * 2);
        for (let i = 0; i < n; i++) {
          const bee = img("fx-dot", b.cx, b.top + 10, depth + 0.6).setTint(0xe9c46a);
          const orbit = { t: rand() * Math.PI * 2 };
          const rx = 10 + rand() * b.w * 0.3, ry = 5 + rand() * 6, cy = b.top + 8 + rand() * b.h * 0.3, cx = b.cx + (rand() - 0.5) * b.w * 0.4;
          tw({ targets: orbit, t: orbit.t + Math.PI * 2, duration: jitter(1500), repeat: -1, onUpdate: () => bee.setPosition(cx + Math.cos(orbit.t) * rx, cy + Math.sin(orbit.t) * ry) });
        }
        break;
      }
      case "snowslide": {
        every(5200, () => {
          const s = img("fx-paper", b.left + 8 + rand() * (b.w - 16), b.top + 4, depth + 0.6).setTint(0xffffff).setScale(2, 1).setAlpha(0.9);
          tw({ targets: s, y: b.top + 16 + rand() * 10, alpha: 0, scaleX: 3, duration: jitter(700), ease: "Quad.easeIn", onComplete: () => s.destroy() });
        }, 0.8);
        break;
      }
      case "laps": {
        const car = img("fx-car", b.left - 6, b.bottom + 4, depth + 0.8).setTint([0xd45a5a, 0x3b7bff, 0xe9c46a][Math.floor(rand() * 3)]);
        const pts = [
          { x: b.right + 6, y: b.bottom + 4 }, { x: b.right + 6, y: b.top - 2 }, { x: b.left - 6, y: b.top - 2 }, { x: b.left - 6, y: b.bottom + 4 },
        ];
        const speed = jitter(90);
        let i = 0;
        const go = () => {
          const p = pts[i % pts.length];
          i++;
          const d = Math.hypot(p.x - car.x, p.y - car.y);
          car.setFlipX(p.x < car.x);
          tw({ targets: car, x: p.x, y: p.y, duration: (d / speed) * 1000, onComplete: () => { if (car.active) go(); } });
        };
        go();
        break;
      }
      case "paper": {
        every(2600, () => {
          const s = img("fx-paper", b.left + rand() * b.w, b.top + b.h * 0.5, depth + 0.6).setTint(0xf1e6c8).setAlpha(0.95);
          tw({ targets: s, y: b.top - 20 - rand() * 14, x: s.x + (rand() - 0.5) * 40, angle: (rand() - 0.5) * 240, alpha: 0, duration: jitter(2200), ease: "Sine.easeOut", onComplete: () => s.destroy() });
        }, 0.8);
        break;
      }
      case "pulse": {
        every(2500, () => {
          const r = img("fx-ring", b.cx, b.cy, depth + 0.5).setTint(0x9fe8ff).setAlpha(0.6).setScale(0.6);
          tw({ targets: r, scale: (b.w / 24) * 1.1, alpha: 0, duration: jitter(1400), ease: "Sine.easeOut", onComplete: () => r.destroy() });
        }, 0.4);
        break;
      }
    }
  }
  return () => {
    for (const t of tweens) t.stop();
    for (const ev of timers) ev.remove(false);
    for (const o of made) o.destroy();
    target.setScale(base.x, base.y);
  };
}

/** A deterministic extra effect for this prize on this plot. */
export function extraEffect(seed: number, exclude: EffectName[]): EffectName {
  const pool = EFFECTS.filter((e) => !exclude.includes(e));
  return pool[seed % pool.length];
}
