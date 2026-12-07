/**
 * Placeholder art, generated at runtime so the slice needs no asset files.
 * Real sprites replace these by texture key; nothing else changes.
 */
import Phaser from "phaser";
import { POLITICIANS, STICKER, type Item } from "../content";
import { avatarFor } from "../state";

const TILE = 32;

function hex(c: string): number {
  return Phaser.Display.Color.HexStringToColor(c).color;
}

export function makeTextures(scene: Phaser.Scene) {
  const g = scene.make.graphics({ x: 0, y: 0 }, false);
  const tex = scene.textures;

  const once = (key: string, draw: () => void, w: number, h: number) => {
    if (tex.exists(key)) return;
    g.clear();
    draw();
    g.generateTexture(key, w, h);
  };

  // Ground tiles
  once("grass", () => {
    g.fillStyle(0x5b8c3a).fillRect(0, 0, TILE, TILE);
    g.fillStyle(0x639a40).fillRect(4, 6, 3, 3).fillRect(20, 18, 3, 3).fillRect(12, 24, 2, 2);
  }, TILE, TILE);
  once("cobble", () => {
    g.fillStyle(0x8a8a86).fillRect(0, 0, TILE, TILE);
    g.lineStyle(1, 0x6f6f6b).strokeRect(1, 1, 14, 14).strokeRect(17, 1, 14, 14).strokeRect(1, 17, 14, 14).strokeRect(17, 17, 14, 14);
  }, TILE, TILE);
  once("floor", () => {
    g.fillStyle(0xc9b27c).fillRect(0, 0, TILE, TILE);
    g.lineStyle(1, 0xb39d69).strokeRect(0, 0, TILE, TILE);
  }, TILE, TILE);
  once("fence", () => {
    g.fillStyle(0x7a5230).fillRect(0, 10, TILE, 6).fillRect(6, 0, 5, TILE).fillRect(21, 0, 5, TILE);
  }, TILE, TILE);
  once("wall", () => {
    g.fillStyle(0x3b2f2f).fillRect(0, 0, TILE, TILE);
    g.lineStyle(1, 0x5a4a4a).strokeRect(2, 2, 28, 12).strokeRect(2, 18, 28, 12);
  }, TILE, TILE);
  once("door", () => {
    g.fillStyle(0x7a5230).fillRect(4, 0, 24, TILE);
    g.fillStyle(0xe9c46a).fillCircle(22, 18, 2);
  }, TILE, TILE);

  // Furniture
  once("podium", () => {
    g.fillStyle(0x6b4f2a).fillRect(8, 10, 16, 22);
    g.fillStyle(0x8b6b3e).fillRect(4, 6, 24, 6);
  }, TILE, TILE);
  once("board", () => {
    g.fillStyle(0x5a3e1b).fillRect(0, 0, 64, 48);
    g.fillStyle(0xf1e6c8).fillRect(4, 4, 56, 32);
    g.fillStyle(0x333333).fillRect(8, 10, 40, 2).fillRect(8, 16, 30, 2).fillRect(8, 22, 44, 2).fillRect(8, 28, 20, 2);
    g.fillStyle(0x5a3e1b).fillRect(28, 36, 8, 12);
  }, 64, 48);
  once("plaque", () => {
    g.fillStyle(0xb08d57).fillRect(0, 0, 48, 28);
    g.lineStyle(2, 0x7a5c2e).strokeRect(2, 2, 44, 24);
    g.fillStyle(0x7a5c2e).fillRect(8, 9, 32, 3).fillRect(8, 16, 22, 3);
  }, 48, 28);
  // Founder's memorial (placeholder art): bronze Hilbert, heroic pose, pedestal,
  // and a bronze pumpkin suspended mid-flight toward his head.
  once("statue", () => {
    g.fillStyle(0x000000, 0.25).fillEllipse(32, 92, 56, 10);
    g.fillStyle(0x8c8c88).fillRect(8, 60, 48, 32); // pedestal
    g.lineStyle(1, 0x5f5f5c).strokeRect(8, 60, 48, 32);
    g.fillStyle(0xb08d57).fillRect(14, 80, 36, 8); // plaque on the pedestal
    const bronze = 0x8a6a3a, hi = 0xb08d57;
    g.fillStyle(bronze).fillRect(26, 30, 12, 30); // body
    g.fillStyle(bronze).fillRect(23, 18, 18, 14); // head
    g.fillStyle(hi).fillRect(26, 21, 4, 3).fillRect(34, 21, 4, 3); // eyes
    g.fillStyle(bronze).fillRect(38, 32, 14, 5).fillRect(48, 14, 5, 22); // raised arm
    g.fillStyle(bronze).fillRect(12, 36, 14, 5); // other arm
    g.fillStyle(bronze).fillRect(26, 58, 5, 4).fillRect(33, 58, 5, 4); // feet
    g.fillStyle(hi).fillRect(28, 32, 2, 26); // highlight
    // the pumpkin, bronze, alarmingly close
    g.fillStyle(0x9a7a44).fillCircle(10, 14, 8);
    g.lineStyle(1, 0x6f5428).strokeCircle(10, 14, 8).lineBetween(10, 6, 10, 22).lineBetween(5, 8, 5, 20).lineBetween(15, 8, 15, 20);
    g.fillStyle(0x5a4a2a).fillRect(9, 3, 3, 4); // stem
    g.lineStyle(1, 0xffffff, 0.35).lineBetween(2, 20, 6, 17).lineBetween(1, 15, 5, 13); // motion lines
  }, 64, 96);
  once("crest", () => {
    g.fillStyle(0xb08d57).fillTriangle(0, 0, 40, 0, 20, 36).fillRect(0, 0, 40, 14); // shield
    g.fillStyle(0x4a3418).fillTriangle(3, 3, 37, 3, 20, 32).fillRect(3, 3, 34, 12);
    g.lineStyle(2, 0xe9c46a).lineBetween(8, 26, 32, 6).lineBetween(32, 26, 8, 6); // crossed catapults (arms)
    g.fillStyle(0xe9c46a).fillRect(6, 24, 6, 3).fillRect(28, 24, 6, 3);
    g.fillStyle(0xe8873a).fillCircle(20, 15, 5); // pumpkin
    g.fillStyle(0x3f6b2d).fillRect(19, 9, 2, 3);
  }, 40, 36);
  once("memorial", () => {
    g.fillStyle(0x5f5f5c).fillRect(0, 0, 40, 26);
    g.fillStyle(0xb08d57).fillRect(3, 3, 34, 20);
    g.fillStyle(0x4a3418).fillRect(7, 8, 26, 2).fillRect(7, 14, 20, 2);
  }, 40, 26);
  once("sparkle", () => {
    g.fillStyle(0xffffff).fillRect(7, 0, 2, 16).fillRect(0, 7, 16, 2);
    g.fillStyle(0xfff3a0).fillRect(5, 5, 6, 6);
  }, 16, 16);

  // Items: one per politician plus the sticker
  for (const p of POLITICIANS) itemTexture(p.item);
  itemTexture(STICKER);

  function itemTexture(item: Item) {
    once(`item-${item.key}`, () => {
      const c = hex(item.color);
      g.fillStyle(0x000000, 0.25).fillEllipse(14, 25, 20, 6);
      g.fillStyle(c);
      if (item.shape === "circle") g.fillCircle(14, 13, 10);
      else if (item.shape === "square") g.fillRect(4, 4, 20, 20);
      else g.fillTriangle(14, 2, 2, 24, 26, 24);
      g.lineStyle(2, 0x222222, 0.6);
      if (item.shape === "circle") g.strokeCircle(14, 13, 10);
      else if (item.shape === "square") g.strokeRect(4, 4, 20, 20);
      else g.strokeTriangle(14, 2, 2, 24, 26, 24);
    }, 28, 28);
  }

  g.destroy();
}

/** A little person: body color from the wallet, one of four hats. */
export function makeAvatar(scene: Phaser.Scene, wallet: string): string {
  const { hue, hat, key } = avatarFor(wallet);
  if (scene.textures.exists(key)) return key;
  const body = Phaser.Display.Color.HSLToColor(hue / 360, 0.55, 0.5).color;
  const g = scene.make.graphics({ x: 0, y: 0 }, false);
  g.fillStyle(0x000000, 0.25).fillEllipse(12, 30, 18, 5);
  g.fillStyle(body).fillRect(6, 12, 12, 14); // body
  g.fillStyle(0xf1c27d).fillRect(7, 3, 10, 10); // face
  g.fillStyle(0x222222).fillRect(9, 7, 2, 2).fillRect(13, 7, 2, 2); // eyes
  g.fillStyle(0x333333).fillRect(7, 26, 4, 5).fillRect(13, 26, 4, 5); // legs
  g.fillStyle(0x222222);
  if (hat === 0) g.fillRect(5, 1, 14, 3).fillRect(8, -3, 8, 5); // top hat
  else if (hat === 1) g.fillRect(6, 1, 12, 3); // flat cap
  else if (hat === 2) g.fillTriangle(12, -4, 5, 3, 19, 3); // pointy
  else g.fillCircle(12, 2, 5); // round
  g.generateTexture(key, 24, 34);
  g.destroy();
  return key;
}

export { TILE };
