import { POLITICIANS, fridayArt, fridayKey } from "../content";
/**
 * The PixelLab art: how it is loaded and how the Wang tilesets are painted.
 * Provenance for every file lives in docs/ART-PROVENANCE.md.
 */
import Phaser from "phaser";

export const TILE = 32;

/** Image files under app/public/art, keyed by texture name. */
/** Where a built-in picture is kept, by its texture key (for the panels, which show pictures outside the game canvas). */
export const artPath = (key: string): string | undefined => IMAGES[key];

const IMAGES: Record<string, string> = {
  "art-statue": "art/square/statue.png",
  "art-board": "art/square/board.png",
  "art-requests": "art/square/requests.png",
  "art-plaque": "art/square/plaque.png",
  "art-podium": "art/square/podium.png",
  "art-counter": "art/square/counter.png",
  "art-fence": "art/plot/fence.png",
  "art-townhall": "art/buildings/townhall.png",
  "art-ministry-0": "art/buildings/ministry-outdoor.png",
  "art-ministry-1": "art/buildings/ministry-improvements.png",
  "art-ministry-2": "art/buildings/ministry-nonsense.png",
  "art-room-shell": "art/rooms/office-shell.png",
  "art-home-room": "art/rooms/home-living-room.png", // inside your house (HomeScene)
};

/** Inside the ministries: lecterns, station props and shared furniture (docs/ART-PROVENANCE.md, "Interiors"). */
export const INTERIOR = [
  "lectern-steel", "lectern-gilded", "lectern-plain", "civic-terminal", "ivy-fountain", "harold-cabinet", "harold-certificates", "office-rug", "office-bench", "lectern-rooted", "lectern-hedge", "lectern-barn", "lectern-pink", "lectern-tires", "lectern-crystal", "orren-pot", "orren-vines", "percival-topiary", "percival-plan", "barbara-sacks", "barbara-chart", "doris-flamingo", "doris-shelf", "tony-tires", "tony-chart", "astrid-crystals", "astrid-shelf",
];
for (const d of INTERIOR) IMAGES[`art-${d}`] = `art/rooms/${d}.png`;
const HOUSES = ["cottage", "townhouse", "oddity"];
for (const h of HOUSES) {
  IMAGES[`art-house-${h}`] = `art/houses/${h}.png`;
  IMAGES[`art-house-${h}-grand`] = `art/houses/${h}-grand.png`; // the Minister's residence, once you have won in office
}
/** Inside the Town Hall (docs/ART-PROVENANCE.md, "Town Hall interior"). */
IMAGES["art-hall-shell"] = "art/hall/shell.png";
for (const k of ["chest", "desk-reception", "desk-receipts", "desk-ambition", "cabinet", "shelf", "bell", "certificate", "crest", "forms", "clerk"]) IMAGES[`art-hall-${k}`] = `art/hall/${k}.png`;
IMAGES["art-ground-candidate"] = "art/ground/candidate.png";
IMAGES["art-lectern-people"] = "art/rooms/lectern-people.png";
for (const k of ["human", "bird", "turtle", "unicorn"]) IMAGES[`art-office-statue-${k}`] = `art/office/statue-${k}.png`;
IMAGES["art-office-sash"] = "art/office/sash.png";
IMAGES["art-office-pumpkin"] = "art/office/pumpkin-staff.png";
for (const it of ["parcel", "sticker"]) IMAGES[`art-item-${it}`] = `art/items/${it}.png`;
IMAGES["art-item-ribbon"] = "art/items/ribbon.png";
for (const id of [1, 2, 3, 101, 102, 103, 201, 202, 203]) {
  const pool = POLITICIANS.find((p) => p.id === id)?.fridayPool ?? [];
  for (let n = 0; n <= pool.length; n++) IMAGES[fridayKey(id, n)] = fridayArt(id, n);
  IMAGES[`art-ground-${id}`] = `art/ground/${id}.png`;
}

/** Square dressing: the overgrown props (docs/ART-PROVENANCE.md, "Square dressing"). */
export const DRESSING = ["pumpkin-patch", "pumpkin-vine", "pumpkin", "pumpkin-pale", "hedge", "hedge-pumpkin", "catapult", "bench", "lamp", "well", "signpost", "cart", "mushrooms", "grass-tuft", "wildflowers", "butterfly-0", "butterfly-1", "butterfly-2"];
for (const d of DRESSING) IMAGES[`art-${d}`] = `art/square/dressing/${d}.png`;
/** Winter dressing (docs/ART-PROVENANCE.md, "Winter"). */
export const WINTER = ["evergreen-l", "evergreen-m", "bare-tree", "shrub", "snowbank", "lantern", "bench", "bird-0", "bird-1", "threshold", "kerb", "stone-wall"];
for (const d of WINTER) IMAGES[`art-${d}`] = `art/square/winter/${d}.png`;

/** Politicians with a finished sprite in app/public/art/politicians/<id>/south.png. */
export const POLITICIAN_SPRITES: number[] = [1, 2, 3, 101, 102, 103, 201, 202, 203];
for (const id of POLITICIAN_SPRITES) IMAGES[`art-politician-${id}`] = `art/politicians/${id}/south.png`;

/** Citizen base figures (south view) for the registrar's looks. */
import { SPECIES, baseKey, basePath } from "../look";
import { TELLERS, tellerSprite, tellerTexture } from "../tutorial";
for (const sp of SPECIES) for (const b of sp.bases) IMAGES[baseKey(sp.id, b.id)] = basePath(sp.id, b.id);
// The tutorial's narrators, who also walk the square.
for (const key of Object.keys(TELLERS)) IMAGES[tellerTexture(key)] = tellerSprite(key);

/**
 * Wang tilesets: a 4x4 sheet of 32px tiles plus PixelLab's metadata. The two
 * autumn sheets came from PixelLab's classic model, whose metadata labels
 * corners the other way round from the sheet (verified by sampling pixels);
 * the winter sheets come from the newer pixen model and
 * are labelled correctly. `inverted` says which.
 */
const TILESETS: Record<string, { path: string; inverted: boolean }> = {
  "tiles-cobble": { path: "art/tiles/grass-cobble", inverted: true },
  "tiles-dirt": { path: "art/tiles/grass-dirt", inverted: true },
  // Winter: all three chained from one sage dormant-grass tile, so the grass matches exactly.
  "tiles-winter-ground": { path: "art/tiles/winter-grass-snow", inverted: false },
  "tiles-winter-cobble": { path: "art/tiles/winter-grass-cobble", inverted: false },
  "tiles-winter-dirt": { path: "art/tiles/winter-grass-dirt", inverted: false },
  "tiles-winter-gravel": { path: "art/tiles/winter-grass-gravel", inverted: false },
  "tiles-winter-moss": { path: "art/tiles/winter-grass-moss", inverted: false },
};

export function preloadArt(scene: Phaser.Scene) {
  for (const [key, path] of Object.entries(IMAGES)) if (!scene.textures.exists(key)) scene.load.image(key, path);
  for (const [key, { path }] of Object.entries(TILESETS)) {
    if (!scene.textures.exists(key)) scene.load.spritesheet(key, `${path}.png`, { frameWidth: TILE, frameHeight: TILE });
    if (!scene.cache.json.exists(`${key}-meta`)) scene.load.json(`${key}-meta`, `${path}.json`);
  }
}

type Corner = "NW" | "NE" | "SW" | "SE";
type TileMeta = { corners: Record<Corner, string>; bounding_box: { x: number; y: number } };

/** Frame index in the sheet for each corner combination, bit order NW NE SW SE (1 = upper terrain). */
function frameTable(scene: Phaser.Scene, key: string): number[] {
  const meta = scene.cache.json.get(`${key}-meta`) as { tileset_data: { tiles: TileMeta[] } };
  const table = new Array<number>(16).fill(0);
  const inverted = TILESETS[key]?.inverted ?? false;
  for (const t of meta.tileset_data.tiles) {
    const bit = (c: Corner) => (t.corners[c].startsWith(inverted ? "l" : "u") ? 1 : 0);
    const code = (bit("NW") << 3) | (bit("NE") << 2) | (bit("SW") << 1) | bit("SE");
    table[code] = (t.bounding_box.y / TILE) * 4 + t.bounding_box.x / TILE;
  }
  return table;
}

/**
 * Paint a Wang tileset over a grid. `upper(vx, vy)` says whether the vertex at
 * (vx, vy) is the upper terrain; a cell is drawn from its four corner vertices.
 */
export function paintWang(scene: Phaser.Scene, key: string, cols: number, rows: number, upper: (vx: number, vy: number) => boolean, depth = 0) {
  const table = frameTable(scene, key);
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      const code = ((upper(cx, cy) ? 1 : 0) << 3) | ((upper(cx + 1, cy) ? 1 : 0) << 2) | ((upper(cx, cy + 1) ? 1 : 0) << 1) | (upper(cx + 1, cy + 1) ? 1 : 0);
      scene.add.image(cx * TILE, cy * TILE, key, table[code]).setOrigin(0).setDepth(depth);
    }
  }
}

/** Paint a Wang tileset only on the cells whose four corners all pass `where`, so one layer can sit over another. */
export function paintWangWhere(scene: Phaser.Scene, key: string, upper: (vx: number, vy: number) => boolean, where: (vx: number, vy: number) => boolean, depth = 0) {
  const table = frameTable(scene, key);
  const cols = Math.ceil(scene.scale.width / TILE), rows = Math.ceil(scene.scale.height / TILE);
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      const corners: [number, number][] = [[cx, cy], [cx + 1, cy], [cx, cy + 1], [cx + 1, cy + 1]];
      if (!corners.some(([x, y]) => upper(x, y)) || !corners.every(([x, y]) => where(x, y))) continue;
      const code = corners.reduce((acc, [x, y], i) => acc | ((upper(x, y) ? 1 : 0) << (3 - i)), 0);
      scene.add.image(cx * TILE, cy * TILE, key, table[code]).setOrigin(0).setDepth(depth);
    }
  }
}

/** An invisible static body the player cannot walk through. */
export function block(scene: Phaser.Scene, group: Phaser.Physics.Arcade.StaticGroup, x: number, y: number, w: number, h: number) {
  const r = scene.add.rectangle(x + w / 2, y + h / 2, w, h).setVisible(false);
  scene.physics.add.existing(r, true);
  group.add(r);
  return r;
}
