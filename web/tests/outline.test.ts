// What a click meets and what the line goes round. From web/: bun test
import { describe, expect, test } from "bun:test";
import { CUTOUT, OPAQUE, SOLID } from "../src/look";
import type { Vec3 } from "../src/math";
import { BlockShapes, boxOf, cutTo, enters, meets, seenIn, type Side } from "../src/outline";
import type { Blocks } from "../src/ready";

const DOWN: Vec3 = [0, -1, 0];
const EAST: Vec3 = [1, 0, 0];

/** A picture 4 pixels wide and high, from rows where a dot is see-through. */
const picture = (...rows: string[]) => rows.flatMap((row) => [...row].flatMap((c) => [9, 9, 9, c === "." ? 0 : 255]));

/** Blocks made up of boxes, or of one upright side with a texture that has holes. */
function blocks(all: { name: string; flags?: number; sides?: Side[]; pass?: number }[]): Blocks {
  return {
    flags: all.map((b) => b.flags ?? 0),
    get: (id: number) => ({ name: `minecraft:${all[id].name}`, props: {} }),
    bake: (id: number) => [(all[id].sides ?? []).map((at) => ({ at: new Float32Array(at), uv: new Float32Array([0, 0, 0, 16, 16, 16, 16, 0]), layer: 0, pass: all[id].pass ?? OPAQUE }))],
  } as unknown as Blocks;
}
const all = blocks([
  { name: "stone", flags: SOLID },
  { name: "slab", sides: boxOf([0, 0, 0], [1, 0.5, 1]) },
  { name: "stairs", sides: [...boxOf([0, 0, 0], [1, 0.5, 1]), ...boxOf([0.5, 0.5, 0], [1, 1, 1])] },
  { name: "post", sides: boxOf([0.375, 0, 0.375], [0.625, 1, 0.625]) },
  { name: "flower", sides: [[0, 1, 0.5, 0, 0, 0.5, 1, 0, 0.5, 1, 1, 0.5]], pass: CUTOUT },
  { name: "barrier" },
]);
const [STONE, SLAB, STAIRS, POST, FLOWER, BARRIER] = [0, 1, 2, 3, 4, 5];
// A flower in the lower half of its picture, on the two middle columns.
const seen = seenIn(picture("....", "....", ".##.", "..#."), 4, 4);
const shapes = new BlockShapes(all, () => seen);
const from = (x: number, y: number, z: number): Vec3 => [x, y, z];

describe("what's clicked", () => {
  test("a ray meets a block where its shape is, and goes past where it isn't", () => {
    expect(shapes.hit(STONE, 0, 0, 0, from(0.5, 3, 0.5), DOWN, 0)).toBeCloseTo(2);
    expect(shapes.hit(SLAB, 0, 0, 0, from(0.5, 3, 0.5), DOWN, 0)).toBeCloseTo(2.5);
    expect(shapes.hit(SLAB, 0, 0, 0, from(-2, 0.75, 0.5), EAST, 0)).toBe(Infinity);
    // Over the low step of a stair, and into the high one behind it.
    expect(shapes.hit(STAIRS, 0, 0, 0, from(0.25, 3, 0.5), DOWN, 0)).toBeCloseTo(2.5);
    expect(shapes.hit(STAIRS, 0, 0, 0, from(-2, 0.75, 0.5), EAST, 0)).toBeCloseTo(2.5);
  });

  test("it's the same wherever the block is", () => {
    expect(shapes.hit(SLAB, -7, 64, 9, from(-6.5, 70, 9.5), DOWN, 0)).toBeCloseTo(5.5);
    const sides = shapes.sides(SLAB, -7, 64, 9);
    expect(Math.max(...sides.flatMap((s) => [s[1], s[4], s[7], s[10]]))).toBeCloseTo(64.5);
    expect(Math.min(...sides.flatMap((s) => [s[0], s[3], s[6], s[9]]))).toBeCloseTo(-7);
  });

  test("something thin may be missed by a little, and a slab may not", () => {
    expect(shapes.hit(POST, 0, 0, 0, from(-2, 0.5, 0.65), EAST, 0)).toBe(Infinity);
    expect(shapes.hit(POST, 0, 0, 0, from(-2, 0.5, 0.65), EAST, 0.05)).toBeCloseTo(2.325);
    expect(shapes.hit(SLAB, 0, 0, 0, from(-2, 0.52, 0.5), EAST, 0.05)).toBe(Infinity);
  });

  test("a flower is as big as what there is to see of it", () => {
    expect(seen).toEqual({ part: [0.25, 0.5, 0.75, 1], whole: false });
    const [side] = shapes.sides(FLOWER, 0, 0, 0);
    expect(Math.min(side[0], side[3], side[6], side[9])).toBeCloseTo(0.25);
    expect(Math.max(side[0], side[3], side[6], side[9])).toBeCloseTo(0.75);
    expect(Math.max(side[1], side[4], side[7], side[10])).toBeCloseTo(0.5);
    expect(shapes.hit(FLOWER, 0, 0, 0, from(0.5, 0.75, -2), [0, 0, 1], 0)).toBe(Infinity);
    expect(shapes.hit(FLOWER, 0, 0, 0, from(0.5, 0.25, -2), [0, 0, 1], 0)).toBeCloseTo(2.5);
  });

  test("a block with nothing to see is still one that can be clicked", () => {
    expect(shapes.hit(BARRIER, 0, 0, 0, from(0.5, 3, 0.5), DOWN, 0)).toBeCloseTo(2);
    expect(shapes.sides(BARRIER, 0, 0, 0).length).toBe(6);
  });
});

describe("textures", () => {
  test("one that's all see-through has nothing, and one with no hole is whole", () => {
    expect(seenIn(picture("....", "....", "....", "...."), 4, 4)).toBeNull();
    expect(seenIn(picture("####", "####", "####", "####"), 4, 4)).toEqual({ part: [0, 0, 1, 1], whole: true });
    // Only the part that's asked for counts, whichever way round it's given.
    expect(seenIn(picture("##..", "##..", "....", "...."), 4, 4, [0.5, 0.5, 0, 0])).toEqual({ part: [0, 0, 0.5, 0.5], whole: true });
  });

  test("a side is cut the way its texture lies on it, turned or not", () => {
    const side = [0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 1, 0];
    const upright = cutTo(side, [0, 0, 0, 1, 1, 1, 1, 0], [0, 0.5, 1, 1]);
    expect([Math.min(upright[1], upright[4], upright[7], upright[10]), Math.max(upright[1], upright[4], upright[7], upright[10])]).toEqual([0, 0.5]);
    // The same texture, turned a quarter: its lower half is on one side now.
    const turned = cutTo(side, [0, 1, 1, 1, 1, 0, 0, 0], [0, 0.5, 1, 1]);
    expect([Math.min(turned[0], turned[3], turned[6], turned[9]), Math.max(turned[0], turned[3], turned[6], turned[9])]).toEqual([0, 0.5]);
  });
});

test("rays and boxes", () => {
  expect(enters([0, 0, 0], [1, 1, 1], [-2, 0.5, 0.5], EAST)).toBeCloseTo(2);
  expect(enters([0, 0, 0], [1, 1, 1], [-2, 1.5, 0.5], EAST)).toBe(Infinity);
  expect(enters([0, 0, 0], [1, 1, 1], [3, 0.5, 0.5], EAST)).toBe(Infinity);
  // From within, it's there already.
  expect(enters([0, 0, 0], [1, 1, 1], [0.5, 0.5, 0.5], EAST)).toBe(0);
  // All six sides of a box are where they should be: from any way in, the ray meets one where it enters the box.
  const box = boxOf([0.2, 0, 0.3], [0.8, 0.6, 1]);
  const ways: [Vec3, Vec3][] = [[[-3, 0.31, 0.62], [1, 0, 0]], [[4, 0.31, 0.62], [-1, 0, 0]], [[0.51, 5, 0.62], [0, -1, 0]], [[0.51, -5, 0.62], [0, 1, 0]], [[0.51, 0.31, -4], [0, 0, 1]], [[0.51, 0.31, 4], [0, 0, -1]]];
  for (const [o, r] of ways) expect(Math.min(...box.map((s) => meets(s, o, r)))).toBeCloseTo(enters([0.2, 0, 0.3], [0.8, 0.6, 1], o, r));
});
