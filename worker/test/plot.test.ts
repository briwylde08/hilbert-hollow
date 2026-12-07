/** The plot record: older saves are read on the finer grid, the house can move, and flat ground can be turned. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_RECORD, HOUSE_DEFAULT, STICKERS, canTurn, foldStickers, parsePlot, pileLayers } from "../../shared/plot";

const ROAD = "3:2:202:won:ground"; // asphalt, three tiles by one
const HEDGE = "3:0:2:won:ground";
const ITEM = "3:1:102:won";

test("a plot saved in whole tiles is read in half-tile steps", () => {
  const r = parsePlot({ house: "cottage", yard: "grassy", placed: { [ITEM]: { col: 10, row: 8 } }, stored: [] }, null);
  assert.ok(r.ok);
  assert.deepEqual(r.plot.placed[ITEM], { col: 20, row: 16 });
  assert.deepEqual(r.plot.houseAt, HOUSE_DEFAULT);
  assert.equal(r.plot.grid, 2);
  // Reading it again changes nothing.
  const again = parsePlot(r.plot, null);
  assert.ok(again.ok);
  assert.deepEqual(again.plot, r.plot);
});

test("things can sit on half-tile positions, but not on the house, on each other, or outside the fence", () => {
  const ok = parsePlot({ grid: 2, placed: { [ITEM]: { col: 5, row: 13 } } }, null);
  assert.ok(ok.ok);
  const onHouse = parsePlot({ grid: 2, placed: { [ITEM]: { col: 7, row: 5 } } }, null);
  assert.equal(onHouse.ok, false);
  const stacked = parsePlot({ grid: 2, placed: { [ITEM]: { col: 30, row: 20 }, "2:0:3:lost": { col: 31, row: 21 } } }, null);
  assert.equal(stacked.ok, false);
  const outside = parsePlot({ grid: 2, placed: { [ITEM]: { col: 1, row: 20 } } }, null);
  assert.equal(outside.ok, false);
});

test("the house can be moved, which frees its old ground and takes the new", () => {
  const moved = parsePlot({ grid: 2, houseAt: { col: 26, row: 8 }, placed: { [ITEM]: { col: 7, row: 5 } } }, null);
  assert.ok(moved.ok);
  assert.deepEqual(moved.plot.houseAt, { col: 26, row: 8 });
  const under = parsePlot({ grid: 2, houseAt: { col: 26, row: 8 }, placed: { [ITEM]: { col: 28, row: 10 } } }, null);
  assert.equal(under.ok, false);
  // A house put across the gate or the fence goes back to where houses stand.
  const gate = parsePlot({ grid: 2, houseAt: { col: 26, row: 22 } }, null);
  assert.ok(gate.ok);
  assert.deepEqual(gate.plot.houseAt, HOUSE_DEFAULT);
});

test("flat ground can be given a quarter turn, which swaps the ground it covers; a hedge cannot", () => {
  assert.equal(canTurn(ROAD), true);
  assert.equal(canTurn(HEDGE), false);
  assert.equal(canTurn(ITEM), false);
  // Three tiles tall from row 20 would cross the bottom fence only if turned... here it fits lying down but not standing.
  const lying = parsePlot({ grid: 2, placed: { [ROAD]: { col: 30, row: 28 } } }, null);
  assert.ok(lying.ok);
  const standing = parsePlot({ grid: 2, turned: [ROAD], placed: { [ROAD]: { col: 30, row: 28 } } }, null);
  assert.equal(standing.ok, false);
  const hedge = parsePlot({ grid: 2, turned: [HEDGE], placed: { [HEDGE]: { col: 30, row: 20 } } }, null);
  assert.ok(hedge.ok);
  assert.deepEqual(hedge.plot.turned, []);
});

test("a day's prize, or the ground piece that came with it, can be saved at double size, where it then covers four times the ground; nothing else can", () => {
  const BOUGHT = "2:0:3:bought";
  const big = parsePlot({ grid: 2, placed: { [ITEM]: { col: 30, row: 20 }, [BOUGHT]: { col: 40, row: 20 } }, big: [ITEM, BOUGHT, "2:0:3:lost", "2:0:3:won:ground", "week:1:3:friday"] }, null);
  assert.ok(big.ok);
  assert.deepEqual(big.plot.big, [ITEM, BOUGHT, "2:0:3:won:ground"]);
  assert.deepEqual((parsePlot({ grid: 2, placed: {}, big: ["2:0:3:lost:ground", "2:0:3:bought:ground", "seat:1:50:statue"] }, null) as { plot: { big: string[] } }).plot.big, []);
  // Three steps to the right is clear of a prize at its drawn size, and under one at double size.
  const beside = (grown: boolean) => parsePlot({ grid: 2, placed: { [ITEM]: { col: 30, row: 20 }, "2:0:3:lost": { col: 33, row: 21 } }, big: grown ? [ITEM] : [] }, null);
  assert.ok(beside(false).ok);
  assert.ok(!beside(true).ok);
  // A big prize must still be inside the fence.
  assert.ok(parsePlot({ grid: 2, placed: { [ITEM]: { col: 54, row: 28 } } }, null).ok);
  assert.ok(!parsePlot({ grid: 2, placed: { [ITEM]: { col: 54, row: 28 } }, big: [ITEM] }, null).ok);
  // And it must be the citizen's own.
  assert.ok(!parsePlot({ grid: 2, placed: {}, big: [ITEM] }, new Set<string>()).ok);
});

test("a record from before the sticker pile folds its day stickers into one pile, where the first one stood", () => {
  const rec = { ...DEFAULT_RECORD, placed: { "2:0:3:lost": { col: 30, row: 20 }, [ITEM]: { col: 40, row: 20 }, "4:1:101:lost": { col: 44, row: 24 } }, stored: ["5:2:201:lost"], flipped: ["2:0:3:lost", ITEM] };
  assert.equal(foldStickers(rec), true);
  assert.deepEqual(rec.placed, { [ITEM]: { col: 40, row: 20 }, [STICKERS]: { col: 30, row: 20 } });
  assert.deepEqual(rec.stored, []);
  assert.deepEqual(rec.flipped, [ITEM]);
  assert.equal(foldStickers(rec), false); // nothing left to fold
  assert.ok(parsePlot(rec, new Set([ITEM, STICKERS])).ok);
  // All put away: the pile starts in storage. A weekly sticker is its own thing and is left alone.
  const away = { ...DEFAULT_RECORD, placed: { "week:1:3:ribbon": { col: 30, row: 20 } }, stored: ["2:0:3:lost", "4:1:101:lost"] };
  foldStickers(away);
  assert.deepEqual([away.placed, away.stored], [{ "week:1:3:ribbon": { col: 30, row: 20 } }, [STICKERS]]);
  assert.deepEqual([1, 2, 4, 5, 9, 10, 40].map(pileLayers), [1, 2, 2, 3, 3, 4, 4]);
});
