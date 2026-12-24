// The mobs and players that move: what the page makes of what the server tells it. From web/: bun test
import { describe, expect, test } from "bun:test";
import type { Stood } from "../src/mobs/index";
import type { Mob } from "../src/mobs/shapes";

(globalThis as unknown as { matchMedia: unknown }).matchMedia ??= () => ({ matches: false, addEventListener() {} });
(globalThis as unknown as { document: unknown }).document ??= { currentScript: null };
const { Live } = await import("../src/mobs/live");
const { Players } = await import("../src/mobs/players");
const { swinging } = await import("../src/mobs/shapes");

const stand = (mob: Mob): Stood => ({ mob, at: [...mob.at], turn: mob.turn, phase: 0, walked: 0, speed: 0, tried: -1, bones: -1, size: 0, off: 0, seen: true, faced: 0, lift: 0 });
const cow = (more: object = {}) => ({ id: 5e9, n: 0, type: "minecraft:cow", dimension: 0, at: [10, 64, 10] as [number, number, number], turn: 0, head: 0, tilt: 0, baby: false, ...more });
const ann = (more: object = {}) => ({ id: 1, name: "Ann", dimension: 0, at: [0, 64, 0] as [number, number, number], turn: 0, head: 0, tilt: 0, skin: "wide/steve", pose: "standing", ...more });

/** Draws a picture each 10 ms from one time to another. Says whether anything moved in the last. */
function draw(of: { step(now: number, dimension: number): boolean }, from: number, to: number): boolean {
  let moving = false;
  for (let now = from; now <= to; now += 10) moving = of.step(now, 0);
  return moving;
}

describe("a mob near someone", () => {
  const herd = () => ({ live: new Live(stand) });

  test("glides to where it's told to be, and comes to rest there", () => {
    const { live } = herd();
    live.take({ new: [cow()] }, 1000);
    for (let i = 0; i < 8; i++) {
      live.take({ go: [[0, 25, 0, 0]] }, 1000 + i * 250);
      draw(live, 1000 + i * 250, 1240 + i * 250);
      if (i === 5) expect(live.all[0].speed).toBeGreaterThan(0.15);
    }
    const before = live.all[0].at[0];
    expect(before).toBeGreaterThan(11.5);
    expect(before).toBeLessThan(12);
    expect(draw(live, 3000, 6000)).toBe(false);
    expect(live.all[0].at).toEqual([12, 64, 10]);
    expect(live.all[0].speed).toBe(0);
    expect(live.all[0].walked).toBeGreaterThan(1);
  });

  test("ends up exactly where many small steps lead", () => {
    const { live } = herd();
    live.take({ new: [cow({ at: [0.1, 64, 0.2] })] }, 0);
    for (let i = 0; i < 1000; i++) live.take({ go: [[0, 1, 0, -1]] }, i * 250);
    live.step(1e9, 0);
    expect(live.all[0].at).toEqual([10.1, 64, -9.8]);
  });

  test("turns the short way round", () => {
    const { live } = herd();
    live.take({ new: [cow({ turn: 170, head: 170 })] }, 0);
    live.take({ go: [[0, 0, 0, 0, -170, 0]] }, 1000);
    live.step(1150, 0);
    expect(live.all[0].turn).toBeGreaterThan(170);
    expect(live.all[0].turn).toBeLessThan(190);
  });

  test("stays where it was told to be last when nobody tells of it any more", () => {
    const { live } = herd();
    live.take({ new: [cow()], copy: [[0, 77]] }, 0);
    live.take({ go: [[0, 100, 0, 0]] }, 1000);
    live.step(1100, 0);
    live.take({ still: [0] }, 1120);
    expect(draw(live, 1130, 4000)).toBe(false);
    expect(live.all[0].at).toEqual([11, 64, 10]);
    // What the lists have of it is still left out, and it goes once somebody has seen that it isn't there.
    expect(live.hides(77)).toBe(true);
    live.take({ gone: [0] }, 5000);
    live.step(5010, 0);
    expect(live.all).toHaveLength(0);
    expect(live.hides(77)).toBe(true);
  });

  test("is what the lists have again once it was left and is too far off to be seen", () => {
    const { live } = herd();
    live.take({ new: [cow(), cow({ n: 1, id: 6e9, at: [500, 64, 0] })], copy: [[0, 77], [1, 78]], away: [79] }, 0);
    live.clear(() => true);
    live.take({ still: [0] }, 250);
    live.clear((_, x) => x < 100);
    live.step(260, 0);
    expect(live.all).toHaveLength(1);
    expect([77, 78, 79].map((id) => live.hides(id))).toEqual([false, true, true]);
    // Somebody comes by there later, and it isn't there.
    live.take({ gone: [0] }, 500);
    expect(live.hides(77)).toBe(true);
  });

  test("is taken off the map when it has gone, and isn't left standing once it has died", () => {
    const { live } = herd();
    live.take({ new: [cow(), cow({ n: 1, id: 6e9 })] }, 0);
    live.take({ gone: [0], dying: [1] }, 250);
    live.stop(300);
    live.step(310, 0);
    expect(live.all).toHaveLength(0);
  });

  test("stays while another stream begins, until that one has a word or has none for long", () => {
    const { live } = herd();
    live.take({ new: [cow()], copy: [[0, 77]] }, 0);
    live.stop(1000);
    live.step(3000, 0);
    expect([live.all.length, live.hides(77)]).toEqual([1, true]);
    // The next one counts from the start again.
    live.take({ new: [cow({ id: 7e9, at: [20, 64, 20] })] }, 3100);
    live.step(3110, 0);
    expect(live.all.map((s) => s.mob.id)).toEqual([7e9]);
    expect(live.hides(77)).toBe(false);
    live.stop(4000);
    live.step(13000, 0);
    expect(live.all).toHaveLength(0);
  });

  test("shows that it has been hurt, for half a second", () => {
    const { live } = herd();
    live.take({ new: [cow()] }, 0);
    live.take({ hurt: [0] }, 1000);
    expect(live.all.length).toBe(0);
    expect(live.step(1100, 0)).toBe(true);
    expect(live.all[0].hurt).toBe(1000);
    expect(live.step(1600, 0)).toBe(false);
  });

  test("keeps its place and its pace when it only looks otherwise", () => {
    const { live } = herd();
    live.take({ new: [cow()] }, 0);
    live.step(10, 0);
    const [one] = live.all;
    live.take({ new: [cow({ id: 8e9, look: { shorn: true } })] }, 250);
    live.step(260, 0);
    expect(live.all[0]).toBe(one);
    expect(one.changes).toBe(true);
    expect(one.mob.look).toEqual({ shorn: true });
  });

  test("isn't seen from another dimension, and a word about one nobody knows does nothing", () => {
    const { live } = herd();
    live.take({ new: [cow({ dimension: 1 })], go: [[7, 1, 1, 1]], hurt: [8], gone: [9], still: [10], dying: [11] }, 0);
    live.step(10, 0);
    expect(live.all).toHaveLength(0);
  });
});

describe("a player", () => {
  test("swings an arm once for one blow, and goes on while they mine", () => {
    const all = new Players();
    all.take([ann({ swing: 4 })], 0);
    all.step(10, 0);
    // What they did before anyone looked isn't shown.
    expect(all.all[0].swung).toBeUndefined();
    all.take([ann({ swing: 5 })], 250);
    draw(all, 260, 900);
    expect(all.all[0].swung).toBe(250);
    all.take([ann({ swing: 9 })], 1000);
    draw(all, 1010, 1240);
    all.take([ann({ swing: 13 })], 1250);
    draw(all, 1250, 1400);
    expect(all.all[0].swung).toBeGreaterThan(1250);
    draw(all, 1400, 2600);
    expect(all.step(2610, 0)).toBe(false);
  });

  test("falls over when they die, and stands when they're back", () => {
    const all = new Players();
    all.take([ann({ hurt: 1 })], 0);
    all.take([ann({ hurt: 2, dying: true })], 250);
    all.step(260, 0);
    expect([all.all[0].hurt, all.all[0].died]).toEqual([250, 250]);
    all.take([ann({ hurt: 2 })], 500);
    expect(all.all[0].died).toBeUndefined();
  });

  test("keeps walking while they take something else in their hand", () => {
    const all = new Players();
    for (let i = 0; i < 6; i++) {
      all.take([ann({ at: [i, 64, 0] })], i * 250);
      draw(all, i * 250, i * 250 + 240);
    }
    const [one] = all.all;
    const { speed } = one;
    all.take([ann({ at: [6, 64, 0], wears: { mainhand: { id: "minecraft:stick" } } })], 1500);
    draw(all, 1500, 1520);
    expect(all.all[0]).toBe(one);
    expect(one.changes).toBe(true);
    expect(one.speed).toBeGreaterThan(speed * 0.8);
    // Nothing more is said of it until it's another.
    one.changes = false;
    all.take([ann({ at: [7, 64, 0] })], 1750);
    expect(one.changes).toBe(false);
    expect(one.mob.look.wears.mainhand.id).toBe("minecraft:stick");
    all.take([ann({ at: [7, 64, 0], wears: {} })], 2000);
    expect(one.changes).toBe(true);
    expect(one.mob.look.wears).toEqual({});
  });

  test("turns their body the way they walk, and after their head", () => {
    const all = new Players();
    // East is -90.
    for (let i = 0; i < 12; i++) {
      all.take([ann({ at: [i, 64, 0], turn: -60, head: -60 })], i * 250);
      draw(all, i * 250, i * 250 + 240);
    }
    expect(all.all[0].turn).toBeCloseTo(-90, 0);
    expect(all.all[0].mob.head).toBeCloseTo(-60, 0);
    all.take([ann({ at: [11, 64, 0], turn: 60, head: 60 })], 3000);
    draw(all, 3000, 5000);
    expect(all.all[0].turn).toBeCloseTo(10, 0);
  });
});

test("a swing begins and ends with the arm where it was", () => {
  for (const share of [0, 1]) for (const [, , by] of swinging(share, 0)) expect(Math.abs(by)).toBeLessThan(1e-6);
  const up = swinging(0.3, 0).find(([part, channel]) => part === "right_arm" && channel === 3)!;
  expect(up[2]).toBeLessThan(-1);
});
