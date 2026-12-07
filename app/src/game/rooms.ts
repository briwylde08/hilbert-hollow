/**
 * Inside the ministries. One painted office shell (PixelLab create_room,
 * 256x256, 32px cells, empty floor) is shared by all three; each ministry's
 * identity comes from its three stations: a lectern of one shape in the
 * politician's material, the politician behind it, a signature prop or two
 * beside it, a nameplate in front. Positions are room pixels. See
 * docs/ART-PROVENANCE.md.
 */
export const ROOM = { w: 256, h: 256 };

/** Walkable floor plus the doorway cell at the bottom. */
export const WALKABLE = { x: 16, y: 48, w: 224, h: 192 };
export const DOORWAY = { x: 112, y: 240, w: 32, h: 16 };
export const ARRIVE = { x: 128, y: 222 };

export type RoomProp = {
  key: string; // texture key, art-<key>
  x: number;
  y: number; // bottom-centre
  solid?: [number, number]; // wall width and height at the base
  wall?: boolean; // hangs on the back wall: drawn flat, no wall
};

export type Station = {
  /** Where the politician's feet go. The lectern stands 18px in front. */
  x: number;
  y: number;
  lectern: string; // texture key, art-<key>
  props: RoomProp[];
};

export type RoomLayout = {
  /** Three stations in roster order. */
  stations: Station[];
  /** Shared furniture: the rug down the aisle, a bench by the left wall. The floor on the right is the people's lectern's (RoomScene). */
  furniture: RoomProp[];
};

/** The three stations sit across the back, the aisle from the door stays open. */
const BACK = { xs: [64, 128, 192], y: 96 };

export const LAYOUTS: Record<number, RoomLayout> = {
  // Outdoor Things: Orren's living wood and vines, Percival's clipped hedge and symmetry, Barbara's barn wood and crop charts.
  0: {
    stations: [
      {
        x: BACK.xs[0], y: BACK.y, lectern: "lectern-rooted",
        props: [
          { key: "orren-pot", x: 36, y: 102, solid: [28, 12] },
          { key: "orren-vines", x: 36, y: 46, wall: true },
        ],
      },
      {
        x: BACK.xs[1], y: BACK.y, lectern: "lectern-hedge",
        props: [
          { key: "percival-topiary", x: 164, y: 102, solid: [36, 12] },
          { key: "percival-plan", x: 128, y: 46, wall: true },
        ],
      },
      {
        x: BACK.xs[2], y: BACK.y, lectern: "lectern-barn",
        props: [
          { key: "barbara-sacks", x: 224, y: 102, solid: [28, 12] },
          { key: "barbara-chart", x: 216, y: 44, wall: true },
        ],
      },
    ],
    furniture: [
      { key: "office-rug", x: 128, y: 236 },
      { key: "office-bench", x: 60, y: 236, solid: [44, 12] },
    ],
  },
  // Dubious Improvements.
  1: {
    stations: [
      {
        x: BACK.xs[0], y: BACK.y, lectern: "lectern-steel",
        props: [{ key: "civic-terminal", x: 38, y: 92, solid: [40, 10] }],
      },
      {
        x: BACK.xs[1], y: BACK.y, lectern: "lectern-gilded",
        props: [{ key: "ivy-fountain", x: 164, y: 102, solid: [36, 16] }],
      },
      {
        x: BACK.xs[2], y: BACK.y, lectern: "lectern-plain",
        props: [
          { key: "harold-cabinet", x: 230, y: 100, solid: [26, 12] },
          { key: "harold-certificates", x: 216, y: 44, wall: true },
        ],
      },
    ],
    furniture: [
      { key: "office-rug", x: 128, y: 236 },
      { key: "office-bench", x: 60, y: 236, solid: [44, 12] },
    ],
  },
  // Nonsense: Doris's pink kitsch, Tony's tires and horsepower, Astrid's crystals and specimens.
  2: {
    stations: [
      {
        x: BACK.xs[0], y: BACK.y, lectern: "lectern-pink",
        props: [
          { key: "doris-flamingo", x: 36, y: 102, solid: [28, 12] },
          { key: "doris-shelf", x: 36, y: 46, wall: true },
        ],
      },
      {
        x: BACK.xs[1], y: BACK.y, lectern: "lectern-tires",
        props: [
          { key: "tony-tires", x: 164, y: 102, solid: [30, 14] },
          { key: "tony-chart", x: 128, y: 46, wall: true },
        ],
      },
      {
        x: BACK.xs[2], y: BACK.y, lectern: "lectern-crystal",
        props: [
          { key: "astrid-crystals", x: 224, y: 102, solid: [28, 12] },
          { key: "astrid-shelf", x: 216, y: 44, wall: true },
        ],
      },
    ],
    furniture: [
      { key: "office-rug", x: 128, y: 236 },
      { key: "office-bench", x: 60, y: 236, solid: [44, 12] },
    ],
  },
};
