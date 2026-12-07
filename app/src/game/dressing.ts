/**
 * What stands in the square, per season. Positions are the bottom-centre of
 * each prop, in world pixels. Solid props get an invisible wall. `glow`
 * marks lit things that get a warm halo.
 */
import Phaser from "phaser";
import { block } from "./art";
import type { Spot } from "./wander";

export type Prop = {
  key: string;
  x: number;
  y: number;
  solid?: [number, number]; // wall width and height at the base
  glow?: number; // halo height above the base, for lit things
  under?: boolean; // flat on the ground, drawn beneath everything that stands
};

/**
 * Winter: a memorial plaza under the Town Hall framed
 * by a symmetrical pair of evergreens, bare trees at the corners, shrubs at the
 * doors, lanterns at the plaza corners and the steps, benches facing the statue.
 */
export const WINTER_PROPS: Prop[] = [
  { key: "evergreen-l", x: 352, y: 214, solid: [20, 10] },
  { key: "evergreen-l", x: 608, y: 214, solid: [20, 10] },
  { key: "evergreen-m", x: 290, y: 120, solid: [16, 8] },
  { key: "evergreen-m", x: 680, y: 120, solid: [16, 8] },
  { key: "evergreen-m", x: 40, y: 522, solid: [16, 8] },
  { key: "evergreen-m", x: 640, y: 432, solid: [16, 8] },
  { key: "evergreen-m", x: 300, y: 412, solid: [16, 8] },
  { key: "bare-tree", x: 60, y: 250, solid: [14, 8] },
  { key: "bare-tree", x: 930, y: 300, solid: [14, 8] },
  { key: "bare-tree", x: 250, y: 500, solid: [14, 8] },
  { key: "bare-tree", x: 720, y: 500, solid: [14, 8] },
  { key: "shrub", x: 104, y: 170, solid: [22, 10] },
  { key: "shrub", x: 196, y: 170, solid: [22, 10] },
  { key: "shrub", x: 104, y: 452, solid: [22, 10] },
  { key: "shrub", x: 196, y: 452, solid: [22, 10] },
  { key: "shrub", x: 764, y: 172, solid: [22, 10] },
  { key: "shrub", x: 856, y: 172, solid: [22, 10] },
  { key: "shrub", x: 372, y: 300, solid: [22, 10] },
  { key: "shrub", x: 588, y: 300, solid: [22, 10] },
  { key: "shrub", x: 236, y: 236, solid: [22, 10] },
  { key: "shrub", x: 724, y: 236, solid: [22, 10] },
  { key: "shrub", x: 820, y: 420, solid: [22, 10] },
  { key: "snowbank", x: 300, y: 188 },
  { key: "snowbank", x: 660, y: 188 },
  { key: "snowbank", x: 90, y: 190 },
  { key: "snowbank", x: 870, y: 190 },
  { key: "snowbank", x: 210, y: 470 },
  { key: "snowbank", x: 60, y: 470 },
  { key: "snowbank", x: 930, y: 486 },
  { key: "lantern", x: 432, y: 198, solid: [8, 6], glow: 36 },
  { key: "lantern", x: 528, y: 198, solid: [8, 6], glow: 36 },
  { key: "lantern", x: 348, y: 262, solid: [8, 6], glow: 36 },
  { key: "lantern", x: 612, y: 262, solid: [8, 6], glow: 36 },
  { key: "lantern", x: 348, y: 394, solid: [8, 6], glow: 36 },
  { key: "lantern", x: 612, y: 394, solid: [8, 6], glow: 36 },
  { key: "lantern", x: 120, y: 160, solid: [8, 6], glow: 36 },
  { key: "lantern", x: 120, y: 446, solid: [8, 6], glow: 36 },
  { key: "lantern", x: 780, y: 166, solid: [8, 6], glow: 36 },
  { key: "lantern", x: 846, y: 488, solid: [8, 6], glow: 36 },
  { key: "bench", x: 420, y: 398, solid: [44, 12] },
  { key: "bench", x: 540, y: 398, solid: [44, 12] },
  { key: "bench", x: 280, y: 282, solid: [44, 12] },
  // The memorial: a stone kerb under the pedestal and two shrubs either side of it.
  { key: "kerb", x: 480, y: 372, under: true },
  { key: "shrub", x: 440, y: 362, solid: [22, 10] },
  { key: "shrub", x: 520, y: 362, solid: [22, 10] },
  // Thresholds at the doors, so the entrances read.
  { key: "threshold", x: 150, y: 178, under: true },
  { key: "threshold", x: 150, y: 462, under: true },
  { key: "threshold", x: 810, y: 184, under: true },
  // A low stone wall by the plot gate.
  { key: "stone-wall", x: 784, y: 478, solid: [60, 12] },
  { key: "stone-wall", x: 848, y: 496, solid: [60, 12] },
];

/** Autumn, as built on 2026-11-05 for the old big plaza: overgrown, pumpkins on the cobbles. */
export const AUTUMN_PROPS: Prop[] = [
  // Pumpkin patches, spilling off the lawn onto the plaza.
  { key: "pumpkin-patch", x: 262, y: 196 },
  { key: "pumpkin-patch", x: 692, y: 216 },
  { key: "pumpkin-patch", x: 122, y: 526 },
  { key: "pumpkin-patch", x: 908, y: 252 },
  // Vines and stray pumpkins on the cobbles.
  { key: "pumpkin-vine", x: 252, y: 304 },
  { key: "pumpkin-vine", x: 704, y: 266 },
  { key: "pumpkin-vine", x: 612, y: 444 },
  { key: "pumpkin-vine", x: 336, y: 454 },
  { key: "pumpkin", x: 468, y: 232 },
  { key: "pumpkin", x: 642, y: 352 },
  { key: "pumpkin", x: 292, y: 402 },
  { key: "pumpkin", x: 522, y: 458 },
  { key: "pumpkin", x: 764, y: 484 },
  { key: "pumpkin-pale", x: 382, y: 332 },
  { key: "pumpkin-pale", x: 722, y: 422 },
  { key: "pumpkin-pale", x: 192, y: 272 },
  // The hedge nobody trims: between the buildings up top, and along the bottom.
  { key: "hedge", x: 262, y: 92, solid: [60, 18] },
  { key: "hedge-pumpkin", x: 326, y: 92, solid: [60, 18] },
  { key: "hedge", x: 612, y: 92, solid: [60, 18] },
  { key: "hedge", x: 676, y: 92, solid: [60, 18] },
  { key: "hedge", x: 416, y: 534, solid: [60, 18] },
  { key: "hedge-pumpkin", x: 480, y: 534, solid: [60, 18] },
  { key: "hedge", x: 544, y: 534, solid: [60, 18] },
  { key: "hedge", x: 608, y: 534, solid: [60, 18] },
  { key: "hedge-pumpkin", x: 672, y: 534, solid: [60, 18] },
  // The catapult, roped off, beside the Town Hall.
  { key: "catapult", x: 630, y: 152, solid: [56, 24] },
  // Civic furniture, losing to the vines.
  { key: "bench", x: 420, y: 512, solid: [44, 14] },
  { key: "bench", x: 792, y: 302, solid: [44, 14] },
  { key: "lamp", x: 240, y: 206, solid: [10, 8] },
  { key: "lamp", x: 720, y: 206, solid: [10, 8] },
  { key: "lamp", x: 240, y: 492, solid: [10, 8] },
  { key: "lamp", x: 720, y: 492, solid: [10, 8] },
  { key: "well", x: 60, y: 272, solid: [40, 22] },
  { key: "signpost", x: 212, y: 312, solid: [10, 8] },
  { key: "cart", x: 850, y: 334, solid: [56, 20] },
  // Small growth on the lawn.
  { key: "mushrooms", x: 54, y: 208 },
  { key: "mushrooms", x: 372, y: 62 },
  { key: "mushrooms", x: 598, y: 56 },
  { key: "mushrooms", x: 904, y: 424 },
  { key: "mushrooms", x: 310, y: 520 },
  { key: "grass-tuft", x: 250, y: 60 },
  { key: "grass-tuft", x: 352, y: 130 },
  { key: "grass-tuft", x: 650, y: 60 },
  { key: "grass-tuft", x: 716, y: 140 },
  { key: "grass-tuft", x: 30, y: 320 },
  { key: "grass-tuft", x: 790, y: 230 },
  { key: "grass-tuft", x: 940, y: 350 },
  { key: "grass-tuft", x: 60, y: 480 },
  { key: "grass-tuft", x: 200, y: 500 },
  { key: "grass-tuft", x: 760, y: 530 },
  { key: "grass-tuft", x: 930, y: 520 },
  { key: "wildflowers", x: 300, y: 56 },
  { key: "wildflowers", x: 690, y: 64 },
  { key: "wildflowers", x: 100, y: 230 },
  { key: "wildflowers", x: 160, y: 300 },
  { key: "wildflowers", x: 820, y: 240 },
  { key: "wildflowers", x: 900, y: 470 },
  { key: "wildflowers", x: 350, y: 500 },
  { key: "wildflowers", x: 740, y: 500 },
];

/** Where the butterflies like to land (autumn). */
export function flowerSpots(props: Prop[]): Spot[] {
  return props.filter((p) => p.key === "wildflowers" || p.key.startsWith("pumpkin")).map((p) => ({ x: p.x, y: p.y - 8 }));
}

/** A soft warm halo texture for lit things, drawn once at runtime. */
export function glowTexture(scene: Phaser.Scene): string {
  const key = "glow";
  if (scene.textures.exists(key)) return key;
  const size = 96;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255, 196, 96, 0.55)");
  g.addColorStop(0.5, "rgba(255, 170, 60, 0.18)");
  g.addColorStop(1, "rgba(255, 150, 40, 0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  scene.textures.addCanvas(key, canvas);
  return key;
}

export function dressSquare(scene: Phaser.Scene, walls: Phaser.Physics.Arcade.StaticGroup, props: Prop[]) {
  for (const p of props) {
    if (!scene.textures.exists(`art-${p.key}`)) continue; // a season's prop not drawn yet
    scene.add.image(p.x, p.y, `art-${p.key}`).setOrigin(0.5, 1).setDepth(p.under ? 1 : 3 + p.y / 1000);
    if (p.solid) block(scene, walls, p.x - p.solid[0] / 2, p.y - p.solid[1], p.solid[0], p.solid[1]);
    if (p.glow) {
      const halo = scene.add.image(p.x, p.y - p.glow, glowTexture(scene)).setBlendMode(Phaser.BlendModes.ADD).setDepth(2.9).setAlpha(0.8);
      // A gentle, uneven flicker: a slow breathe plus a faster shimmer, offset per lantern.
      scene.tweens.add({ targets: halo, alpha: 0.62, duration: 900 + (p.x % 7) * 80, yoyo: true, repeat: -1, ease: "Sine.easeInOut", delay: (p.x * 3) % 700 });
      scene.tweens.add({ targets: halo, scale: 1.06, duration: 2300 + (p.y % 5) * 150, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
    }
  }
}
