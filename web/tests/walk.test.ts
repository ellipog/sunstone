// How someone walks, on ground made up for it. From web/: bun test
import { describe, expect, test } from "bun:test";
import { type Box, type Ground, Walker, type Wish } from "../src/walk";

const WHOLE: Box = [0, 0, 0, 1, 1, 1];
const still: Wish = { ahead: 0, right: 0, up: false, down: false, run: false, hops: false };
const ahead: Wish = { ...still, ahead: 1 };

/** Flat ground with its top at 0, and what else stands on it by its place. */
function flat(more: Record<string, Box[]> = {}, other: Partial<Ground> = {}): Ground {
  return { boxes: (x, y, z) => more[`${x},${y},${z}`] ?? (y < 0 ? [WHOLE] : []), within: () => null, known: () => true, ...other };
}
/** Someone who looks south, so ahead is towards higher z. */
const someone = (g: Ground, at: [number, number, number] = [0.5, 0, 0.5]) => new Walker(g, at, Math.PI, 0);
const run = (w: Walker, seconds: number, wish: Wish, each?: () => void) => {
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    w.go(1 / 60, wish);
    each?.();
  }
};

describe("walking", () => {
  test("goes as fast as a player, and comes to rest", () => {
    const w = someone(flat());
    run(w, 1, ahead);
    const from = w.at[2];
    run(w, 2, ahead);
    expect((w.at[2] - from) / 2).toBeCloseTo(4.317, 2);
    run(w, 1, still);
    expect(w.go(1 / 60, still)).toBe(false);
    expect(w.at[1]).toBe(0);
  });
  test("is as far along however long the frames are", () => {
    const [a, b] = [someone(flat()), someone(flat())];
    for (let i = 0; i < 200; i++) a.go(0.01, ahead);
    for (let i = 0; i < 20; i++) b.go(0.1, ahead);
    expect(Math.abs(a.at[2] - b.at[2])).toBeLessThan(0.02);
  });
  test("runs when told to", () => {
    const w = someone(flat());
    run(w, 1, { ...ahead, run: true });
    const from = w.at[2];
    run(w, 1, { ...ahead, run: true });
    expect(w.at[2] - from).toBeCloseTo(5.612, 1);
  });
  test("is stopped by a wall, and slides along it", () => {
    const w = someone(flat(Object.fromEntries([...Array(40)].flatMap((_, i) => [0, 1].map((y) => [`${i - 20},${y},3`, [WHOLE]])))));
    w.turn = Math.PI * 0.75;
    run(w, 2, ahead);
    expect(w.at[2]).toBeCloseTo(2.7, 3);
    expect(w.at[0]).toBeGreaterThan(4);
  });
  test("doesn't go through a wall in a frame that took long", () => {
    const w = someone(flat({ "0,0,2": [WHOLE], "0,1,2": [WHOLE] }));
    w.flying = true;
    w.pace = 8;
    for (let i = 0; i < 20; i++) w.go(5, { ...ahead, run: true });
    expect(w.at[2]).toBeLessThan(1.71);
  });
});

describe("up and down", () => {
  test("jumps onto one block and not onto two", () => {
    for (const [high, z] of [[1, 2.4], [2, 1.7]] as const) {
      const more = Object.fromEntries([...Array(high)].flatMap((_, y) => [...Array(30)].map((_, i) => [`0,${y},${i + 2}`, [WHOLE]])));
      const w = someone(flat(more));
      let top = 0;
      run(w, 1.2, { ...ahead, up: true }, () => (top = Math.max(top, w.at[1])));
      if (high === 1) expect(w.at[2]).toBeGreaterThan(z);
      else expect(w.at[2]).toBeCloseTo(z, 2);
    }
  });
  test("a jump is 1.25 high", () => {
    const w = someone(flat());
    run(w, 0.1, still);
    let top = 0;
    run(w, 0.5, { ...still, up: true }, () => (top = Math.max(top, w.at[1])));
    expect(top).toBeGreaterThan(1.2);
    expect(top).toBeLessThan(1.27);
  });
  test("steps up on a slab and a stair, and down again, without a jump", () => {
    const slab: Box = [0, 0, 0, 1, 0.5, 1];
    const w = someone(flat({ "0,0,2": [slab], "0,0,3": [slab, [0, 0, 0.5, 1, 1, 1]], "0,0,4": [WHOLE], "0,0,5": [slab] }));
    let top = 0;
    let air = 0;
    run(w, 0.1, still);
    run(w, 2, ahead, () => {
      top = Math.max(top, w.at[1]);
      if (!w.onGround) air++;
    });
    expect(top).toBeCloseTo(1, 3);
    expect(w.at[2]).toBeGreaterThan(6.5);
    expect(w.at[1]).toBeCloseTo(0, 3);
    expect(air).toBeLessThan(3);
  });
  test("a fence is too high to jump", () => {
    const w = someone(flat({ "0,0,2": [[0, 0, 0.375, 1, 1.5, 0.625]] }));
    run(w, 1.5, { ...ahead, up: true });
    expect(w.at[2]).toBeLessThan(2.1);
  });
  test("hops up a block by themselves where that's asked for", () => {
    const more = Object.fromEntries([...Array(30)].map((_, i) => [`0,0,${i + 2}`, [WHOLE]]));
    const w = someone(flat(more));
    run(w, 1.5, { ...ahead, hops: true });
    expect(w.at[1]).toBeCloseTo(1, 2);
    expect(w.at[2]).toBeGreaterThan(3);
  });
  test("who creeps doesn't fall off an edge", () => {
    const w = someone({ ...flat(), boxes: (_x, y, z) => (y < 0 && z < 3 ? [WHOLE] : []) });
    run(w, 0.2, still);
    run(w, 4, { ...ahead, down: true });
    expect(w.at[1]).toBe(0);
    expect(w.at[2]).toBeLessThan(3.31);
    run(w, 1, ahead);
    expect(w.at[1]).toBeLessThan(-3);
  });
  test("doesn't stand up under a low ceiling", () => {
    const w = someone(flat(Object.fromEntries([...Array(12)].map((_, i) => [`0,1,${i + 1}`, [[0, 0.6, 0, 1, 1, 1] as Box]]))));
    run(w, 0.1, still);
    run(w, 1.5, { ...ahead, down: true });
    const low = w.eye(true)[1];
    run(w, 0.5, still);
    expect(w.eye(true)[1]).toBeCloseTo(low, 3);
  });
});

describe("elsewhere", () => {
  test("sinks slowly in water and swims up", () => {
    const w = someone({ ...flat(), boxes: (_x, y) => (y < -20 ? [WHOLE] : []), within: (_x, y) => (y < 0 ? "water" : null) }, [0.5, -3, 0.5]);
    run(w, 1, still);
    expect(w.at[1]).toBeGreaterThan(-4);
    run(w, 3, { ...still, up: true });
    expect(w.at[1]).toBeGreaterThan(-1.5);
    expect(w.at[1]).toBeLessThan(0.6);
  });
  test("climbs a ladder", () => {
    const w = someone({ ...flat({ "0,0,1": [WHOLE], "0,1,1": [WHOLE], "0,2,1": [WHOLE] }), within: (_x, y, z) => (z === 0 && y >= 0 && y < 4 ? "climb" : null) });
    let top = 0;
    run(w, 2, ahead, () => (top = Math.max(top, w.at[1])));
    expect(top).toBeGreaterThan(2.9);
    // And over it, down on the other side.
    expect(w.at[2]).toBeGreaterThan(1.5);
  });
  test("flies, and hangs still in the air", () => {
    const w = someone(flat());
    w.flying = true;
    run(w, 1, { ...still, up: true });
    run(w, 1, still);
    const at = w.at[1];
    run(w, 1, still);
    expect(w.at[1]).toBeCloseTo(at, 2);
    expect(at).toBeGreaterThan(5);
  });
  test("stops where the map ends, stays there, and can go back", () => {
    let told = 0;
    const w = someone(flat({}, { known: (_x, _y, z) => z < 4 }));
    w.onend = () => told++;
    run(w, 3, ahead);
    expect(w.at[2]).toBeLessThan(4);
    expect(told).toBeGreaterThan(0);
    expect(w.at[1]).toBe(0);
    run(w, 1, { ...still, ahead: -1 });
    expect(w.at[2]).toBeLessThan(1);
  });
  test("doesn't fall down a hole nobody's told of", () => {
    const w = someone({ ...flat({}, { known: (_x, y) => y > -5 }), boxes: () => [] });
    run(w, 3, still);
    expect(w.at[1]).toBeGreaterThan(-6.7);
    expect(w.onGround).toBe(true);
  });
});
