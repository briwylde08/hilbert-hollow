/**
 * The noises a daily item can make when a citizen walks up and tries it. The writer picks one for an item only when
 * its description says or plainly implies that noise; most items are silent. Each is a short clip in
 * app/public/audio/item-<name>.mp3 (docs/ART-PROVENANCE.md).
 */
export const ITEM_SOUNDS = {
  rev: "an engine revving",
  horn: "a loud horn",
  hum: "an electric machine humming",
  bubble: "water bubbling, as in a hot tub or a cauldron",
  splash: "a fountain or running water",
  buzz: "bees buzzing",
  cluck: "a chicken clucking",
  creak: "old wood or branches creaking",
  chime: "a crystal or a bell ringing",
  whirr: "a propeller, fan or small motor whirring",
  squeak: "a rubber toy squeaking",
  twinkle: "a glittery, magical sparkle",
} as const;
export type ItemSound = keyof typeof ITEM_SOUNDS;
export const isItemSound = (s: unknown): s is ItemSound => typeof s === "string" && Object.prototype.hasOwnProperty.call(ITEM_SOUNDS, s);
