/**
 * A citizen's look: a species, one of that species' base figures (PixelLab,
 * drawn to a fixed palette) and four colours. The base PNGs use four reserved
 * colour ramps; `recolor` swaps each ramp for one derived from the chosen
 * colour, so every direction stays consistent. What the four slots mean
 * depends on the species (a bird's "skin" slot is its plumage), so each
 * species carries its own labels and colour choices.
 */
import Phaser from "phaser";

export type Part = "skin" | "hair" | "top" | "bottom";
export const PARTS: Part[] = ["skin", "hair", "top", "bottom"];

export type Look = { species: string; base: number; skin: string; hair: string; top: string; bottom: string; backdrop?: string };

/** Backgrounds for the character portrait; cosmetic, saved with the look. */
export const BACKDROPS = ["#5b8c3a", "#8a9a78", "#2a9d8f", "#1f4fc2", "#6a4ca5", "#7a1f2b", "#e8873a", "#e9c46a", "#f1e6c8", "#4d4d4d"];
export const DEFAULT_BACKDROP = BACKDROPS[0];

export type Species = {
  id: string;
  label: string;
  /** Base figures in app/public/art/citizens/<species>/<n>/south.png. */
  bases: { id: number; label: string }[];
  /** What each reserved ramp colours on this species. */
  parts: Record<Part, string>;
  /** Colours the registrar offers for each slot. */
  choices: Record<Part, string[]>;
};

const SKIN = ["#f9dcc4", "#f1c27d", "#e0ac69", "#c68642", "#8d5524", "#5c3a1e"];
const HAIR = ["#1b1b1b", "#4a2c17", "#8b5a2b", "#d9a05b", "#f2e394", "#b22222", "#e8743b", "#9b9b9b", "#f5f5f5", "#6a4ca5", "#2e8b57", "#1f78b4"];
const CLOTH = ["#f1e6c8", "#d2402d", "#e8873a", "#e9c46a", "#5b8c3a", "#2a9d8f", "#1f78b4", "#6a4ca5", "#d16ba5", "#8d5524", "#4d4d4d", "#1b1b1b"];
const LEGS = ["#2b3a55", "#4d4d4d", "#8d5524", "#c9b27c", "#5b8c3a", "#7a2e2e", "#1f4fc2", "#6a4ca5", "#f1e6c8", "#1b1b1b"];
const BRIGHT = ["#f5f5f5", "#f2e394", "#e8743b", "#d2402d", "#d16ba5", "#6a4ca5", "#1f78b4", "#2a9d8f", "#5b8c3a", "#9b9b9b", "#1b1b1b"];

export const SPECIES: Species[] = [
  {
    id: "human",
    label: "person",
    bases: [
      { id: 1, label: "short messy hair, t-shirt" },
      { id: 2, label: "long hair, hooded sweater" },
      { id: 3, label: "big curls, cardigan and skirt" },
      { id: 4, label: "bob, collared shirt and shorts" },
      { id: 5, label: "ponytail, waistcoat" },
      { id: 6, label: "bald with a beard, work jacket" },
      { id: 7, label: "braids, dress and leggings" },
      { id: 8, label: "spiky hair, hoodie" },
    ],
    parts: { skin: "skin", hair: "hair", top: "top", bottom: "bottom" },
    choices: { skin: SKIN, hair: HAIR, top: CLOTH, bottom: LEGS },
  },
  {
    id: "bird",
    label: "big bird",
    bases: [
      { id: 1, label: "round, owlish" },
      { id: 2, label: "tall, heronish" },
      { id: 3, label: "scruffy, crowish" },
    ],
    parts: { skin: "feathers", hair: "crest", top: "beak and legs", bottom: "scarf" },
    choices: {
      skin: ["#f5f5f5", "#e9c46a", "#e8873a", "#d2402d", "#8b5a2b", "#5c3a1e", "#9b9b9b", "#4d4d4d", "#1b1b1b", "#1f78b4", "#2a9d8f", "#d16ba5"],
      hair: BRIGHT,
      top: ["#f2e394", "#e9c46a", "#e8873a", "#d2402d", "#9b9b9b", "#4d4d4d", "#1b1b1b", "#f5f5f5"],
      bottom: CLOTH,
    },
  },
  {
    id: "turtle",
    label: "turtle",
    bases: [
      { id: 1, label: "stout tortoise" },
      { id: 2, label: "slim and tall" },
      { id: 3, label: "small, big shell" },
    ],
    parts: { skin: "skin", hair: "shell", top: "shell pattern", bottom: "hat or scarf" },
    choices: {
      skin: ["#5b8c3a", "#2e8b57", "#2a9d8f", "#8d9a3a", "#c9b27c", "#8d5524", "#9b9b9b", "#e0ac69"],
      hair: ["#4a2c17", "#8b5a2b", "#5b8c3a", "#2e8b57", "#1b1b1b", "#7a2e2e", "#6a4ca5", "#1f4fc2", "#e8873a", "#9b9b9b"],
      top: ["#f2e394", "#e9c46a", "#e8873a", "#d2402d", "#1b1b1b", "#f5f5f5", "#2a9d8f", "#d16ba5"],
      bottom: CLOTH,
    },
  },
  {
    id: "unicorn",
    label: "unicorn",
    bases: [
      { id: 1, label: "sturdy" },
      { id: 2, label: "slender, long mane" },
      { id: 3, label: "chubby pony" },
    ],
    parts: { skin: "coat", hair: "mane and tail", top: "horn and hooves", bottom: "outfit" },
    choices: {
      skin: ["#f5f5f5", "#f1e6c8", "#f9dcc4", "#d16ba5", "#c9b7e8", "#a8d8ea", "#9b9b9b", "#4d4d4d", "#1b1b1b", "#e9c46a"],
      hair: ["#d16ba5", "#6a4ca5", "#1f78b4", "#2a9d8f", "#f2e394", "#e8743b", "#d2402d", "#f5f5f5", "#1b1b1b", "#9b9b9b"],
      top: ["#e9c46a", "#f2e394", "#c0c0c0", "#f5f5f5", "#d16ba5", "#1b1b1b", "#6a4ca5", "#2a9d8f"],
      bottom: CLOTH,
    },
  },
];

export function speciesOf(id: string): Species {
  return SPECIES.find((s) => s.id === id) ?? SPECIES[0];
}

/** The reserved ramps in the base PNGs: light, mid, dark. */
export const SOURCE_RAMPS: Record<Part, [string, string, string]> = {
  skin: ["#f6c9a0", "#d99a6c", "#a86b43"],
  hair: ["#ff3fd0", "#c21aa0", "#7a0d66"],
  top: ["#3ddc3d", "#1fa31f", "#0e6b0e"],
  bottom: ["#3b7bff", "#1f4fc2", "#10307a"],
};

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function shade(rgb: [number, number, number], k: number): [number, number, number] {
  return [Math.round(rgb[0] * k), Math.round(rgb[1] * k), Math.round(rgb[2] * k)];
}

/** Light, mid and dark shades from one chosen colour. */
export function rampFor(hex: string): [number, number, number][] {
  const c = hexToRgb(hex);
  return [c, shade(c, 0.78), shade(c, 0.55)];
}

/** Replace the reserved ramps in `img` with the look's colours. */
export function recolor(img: ImageData, look: Look): ImageData {
  const map = new Map<number, [number, number, number]>();
  for (const part of PARTS) {
    const to = rampFor(look[part]);
    SOURCE_RAMPS[part].forEach((src, i) => {
      const [r, g, b] = hexToRgb(src);
      map.set((r << 16) | (g << 8) | b, to[i]);
    });
  }
  const out = new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);
  const d = out.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const hit = map.get((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]) ?? nearest(map, d[i], d[i + 1], d[i + 2]);
    if (hit) {
      d[i] = hit[0];
      d[i + 1] = hit[1];
      d[i + 2] = hit[2];
    }
  }
  return out;
}

/** PNG encoders can nudge a value by a unit or two; accept a close match. */
function nearest(map: Map<number, [number, number, number]>, r: number, g: number, b: number): [number, number, number] | null {
  for (const [key, to] of map) {
    const kr = (key >> 16) & 255, kg = (key >> 8) & 255, kb = key & 255;
    if (Math.abs(kr - r) <= 6 && Math.abs(kg - g) <= 6 && Math.abs(kb - b) <= 6) return to;
  }
  return null;
}

/** A look as saved before species existed is a person; an unknown base falls back to the first. */
export function normalizeLook(look: Partial<Look> & Omit<Look, "species">): Look {
  const species = speciesOf(look.species ?? "human");
  const base = species.bases.some((b) => b.id === look.base) ? look.base : species.bases[0].id;
  return { ...look, species: species.id, base };
}

/** A stable default look from the wallet, for citizens who skip the registrar. */
export function defaultLook(wallet: string): Look {
  let h = 0;
  for (const ch of wallet) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const human = SPECIES[0];
  const pick = (arr: string[], shift: number) => arr[(h >>> shift) % arr.length];
  return {
    species: human.id,
    base: human.bases[h % human.bases.length].id,
    skin: pick(human.choices.skin, 4),
    hair: pick(human.choices.hair, 8),
    top: pick(human.choices.top, 12),
    bottom: pick(human.choices.bottom, 16),
  };
}

export function baseKey(species: string, base: number): string {
  return `citizen-${species}-${base}`;
}

export function basePath(species: string, base: number): string {
  return `art/citizens/${species}/${base}/south.png`;
}

export function lookKey(look: Look): string {
  return `look-${look.species}-${look.base}-${look.skin}-${look.hair}-${look.top}-${look.bottom}`.replace(/#/g, "");
}

/** Build (once) a Phaser texture for the look from the base's south sprite. Returns the key. */
export function lookTexture(scene: Phaser.Scene, raw: Look): string | null {
  const look = normalizeLook(raw);
  const key = lookKey(look);
  if (scene.textures.exists(key)) return key;
  const bk = baseKey(look.species, look.base);
  if (!scene.textures.exists(bk)) return null;
  const src = scene.textures.get(bk).getSourceImage() as HTMLImageElement;
  const canvas = document.createElement("canvas");
  canvas.width = src.width;
  canvas.height = src.height;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(src, 0, 0);
  ctx.putImageData(recolor(ctx.getImageData(0, 0, canvas.width, canvas.height), look), 0, 0);
  scene.textures.addCanvas(key, canvas);
  return key;
}

/** Draw a recoloured preview of a base into a plain canvas (for the registrar's HTML). */
export function drawPreview(target: HTMLCanvasElement, base: HTMLImageElement, look: Look, scale = 3) {
  const work = document.createElement("canvas");
  work.width = base.width;
  work.height = base.height;
  const wctx = work.getContext("2d")!;
  wctx.drawImage(base, 0, 0);
  wctx.putImageData(recolor(wctx.getImageData(0, 0, work.width, work.height), look), 0, 0);
  target.width = base.width * scale;
  target.height = base.height * scale;
  const ctx = target.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, target.width, target.height);
  ctx.drawImage(work, 0, 0, target.width, target.height);
}
