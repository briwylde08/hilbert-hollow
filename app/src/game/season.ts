/**
 * The season the town is in. The layout of the square (paths, plaza, where
 * things stand) never changes with the season; what changes is the ground,
 * the dressing, the ambient life and the sky colour. Switch `SEASON` to
 * change it. Winter is the current art direction.
 */
import { AUTUMN_PROPS, WINTER_PROPS, type Prop } from "./dressing";

export type SeasonId = "winter" | "autumn";

export type Season = {
  id: SeasonId;
  /** Wang tileset painted everywhere first: lower = grass, upper = the cover (snow). null = none. */
  cover: string | null;
  /** Wang tileset for paving: lower = grass, upper = cobble. */
  paving: string;
  /** Wang tileset for the plot's bed: lower = grass, upper = dirt. */
  dirt: string;
  /** Camera background behind the tiles. */
  sky: string;
  /** Fraction of the lawn under cover, 0..1 (winter's patchy snow). */
  coverAmount: number;
  props: Prop[];
  life: "butterflies" | "snow-and-birds";
};

export const SEASONS: Record<SeasonId, Season> = {
  winter: {
    id: "winter",
    cover: "tiles-winter-ground",
    paving: "tiles-winter-cobble",
    dirt: "tiles-winter-dirt",
    sky: "#7f8666",
    coverAmount: 0.5,
    props: WINTER_PROPS,
    life: "snow-and-birds",
  },
  autumn: {
    id: "autumn",
    cover: null,
    paving: "tiles-cobble",
    dirt: "tiles-dirt",
    sky: "#3f6b2d",
    coverAmount: 0,
    props: AUTUMN_PROPS,
    life: "butterflies",
  },
};

export const SEASON: Season = SEASONS.winter;
