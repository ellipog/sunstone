// Names on the screen: none over another, the nearest person's lowest, and no jumping about while people walk.
import { expect, test } from "bun:test";
import { HIGH, type Label, Labels, type Layout } from "../src/ui/labels";

const screen = { wide: 1440, high: 900, most: 6 };
const label = (id: number, x: number, y: number, more: Partial<Label> = {}): Label => ({ id, x, y, wide: 80, ...more });
const overlaps = ({ placed }: Layout, all: Label[]) => {
  let n = 0;
  const wide = (id: number) => all.find((l) => l.id === id)!.wide;
  placed.forEach((a, i) => placed.slice(i + 1).forEach((b) => {
    if (Math.abs(a.x - b.x) < (wide(a.id) + wide(b.id)) / 2 - 0.01 && Math.abs(a.y - b.y) < HIGH) n++;
  }));
  return n;
};
/** Runs it at 60 pictures a second, and gives every layout. */
const film = (labels: Labels, seconds: number, at: (t: number) => Label[], from = 1000) =>
  Array.from({ length: Math.round(seconds * 60) }, (_, i) => labels.place(at(i / 60), screen, from + (i * 1000) / 60));

test("alone, a name is right over its person", () => {
  const { placed, rest, moving } = new Labels().place([label(1, 700, 400)], screen, 1000);
  expect(placed).toEqual([{ id: 1, x: 700, y: 400, aside: 0, raised: false }]);
  expect([rest, moving]).toEqual([[], false]);
});

test("five in a heap are stacked, the nearest at the bottom, with even gaps", () => {
  const all = [label(1, 700, 400), label(2, 705, 430), label(3, 690, 415), label(4, 710, 370), label(5, 700, 385)];
  const { placed, rest } = new Labels().place(all, screen, 1000);
  expect(overlaps({ placed, rest, moving: false }, all)).toBe(0);
  expect(placed.map((p) => p.id)).toEqual([2, 3, 1, 5, 4]);
  expect(placed.map((p) => p.y)).toEqual([430, 408, 386, 364, 342]);
  expect(rest).toEqual([]);
});

test("past a few the rest are counted, nearest first, and never someone who must have a name", () => {
  const all = Array.from({ length: 20 }, (_, i) => label(i, 700 + (i % 3), 400 - i, { must: i === 19 }));
  const { placed, rest } = new Labels().place(all, screen, 1000);
  expect(placed.map((p) => p.id)).toEqual([0, 1, 2, 3, 4, 5, 19]);
  expect(rest.length).toBe(1);
  expect(rest[0].count).toBe(13);
  expect(rest[0].y).toBeLessThan(Math.min(...placed.map((p) => p.y)));
});

test("while a heap sways, the gaps between its names stay the same to the pixel, but for when two change places", () => {
  const labels = new Labels();
  const at = (t: number) => Array.from({ length: 5 }, (_, i) => label(i, 700 + Math.sin(t * 0.5 + i) * 9, 400 - i * 7 + Math.cos(t * 0.4 + i * 2) * 5));
  const all = film(labels, 15, at).slice(120);
  const still = all.filter((l) => !l.moving);
  const gaps = still.flatMap(({ placed }) => {
    const ys = placed.map((p) => Math.round(p.y)).sort((a, b) => a - b);
    return ys.slice(1).map((y, i) => y - ys[i]);
  });
  expect(gaps.filter((g) => g !== HIGH + 2)).toEqual([]);
  expect(still.length / all.length).toBeGreaterThan(0.85);
});

test("a stack that has become too high for the window gives way, and has no holes in it", () => {
  const labels = new Labels();
  const high = Array.from({ length: 8 }, (_, i) => label(i, 200, 420 - i * 6));
  const low = high.map((l) => ({ ...l, x: 160, y: 300 - l.id * 4 }));
  film(labels, 1, () => high);
  let last: Layout | undefined;
  for (let i = 0; i < 90; i++) last = labels.place(low, { wide: 320, high: 568, most: 4 }, 2000 + (i * 1000) / 60);
  expect(last!.placed.length).toBe(4);
  expect(last!.rest.map((r) => r.count)).toEqual([4]);
  const ys = [...last!.placed.map((p) => p.y), last!.rest[0].y].map(Math.round);
  expect(ys.slice(1).map((y, i) => ys[i] - y)).toEqual([22, 22, 22, 22]);
});

test("in a crowd that's wider than a name, each count is over its own people", () => {
  // Two heaps, with a row of names between them that touch each other all the way.
  const heap = (from: number, x: number) => Array.from({ length: 9 }, (_, i) => label(from + i, x, 500 - i));
  const row = Array.from({ length: 6 }, (_, i) => label(50 + i, 330 + i * 78, 505 - i * 3));
  const { placed, rest } = new Labels().place([...heap(0, 260), ...row, ...heap(20, 800)], screen, 1000, true);
  expect(rest.length).toBe(2);
  for (const [i, x] of [260, 800].entries()) expect(Math.abs([...rest].sort((a, b) => a.x - b.x)[i].x - x)).toBeLessThan(60);
  expect(placed.length + rest[0].count + rest[1].count).toBe(24);
});

test("one that's left over is named and not counted, and two are counted", () => {
  const heap = (n: number) => Array.from({ length: n }, (_, i) => label(i, 700, 400 - i * 9));
  const seven = new Labels().place(heap(7), screen, 1000, true);
  expect(seven.placed.map((p) => p.id)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  expect(seven.rest).toEqual([]);
  expect(overlaps(seven, heap(7))).toBe(0);
  const eight = new Labels().place(heap(8), screen, 1000, true);
  expect(eight.placed.length).toBe(6);
  expect(eight.rest.map((r) => r.count)).toEqual([2]);
});

test("a count lies over no name of another stack", () => {
  const all = [...Array.from({ length: 9 }, (_, i) => label(i, 700, 500 - i)), ...Array.from({ length: 3 }, (_, i) => label(20 + i, 720, 372 - i))];
  const { placed, rest } = new Labels().place(all, screen, 1000, true);
  expect(rest.length).toBe(1);
  for (const p of placed) expect(Math.abs(p.x - rest[0].x) < 80 && Math.abs(p.y - rest[0].y) < HIGH).toBe(false);
});

test("two who walk through each other: names never lie over each other for long, and move twice at most", () => {
  const labels = new Labels();
  const all = film(labels, 6, (t) => [label(1, 600 + t * 33, 400), label(2, 800 - t * 33, 403)]);
  // While one makes way it may brush the other, for a moment.
  const both = (t: number) => [label(1, 600 + t * 33, 400), label(2, 800 - t * 33, 403)];
  expect(all.filter((l, i) => overlaps(l, both(i / 60)) > 0).length).toBeLessThan(18);
  for (const id of [1, 2]) {
    const raised = all.map((l) => l.placed.find((p) => p.id === id)!.raised);
    expect(raised.filter((r, i) => i > 0 && r !== raised[i - 1]).length).toBeLessThanOrEqual(2);
    // And there's no leap in between: the most a name moves from one picture to the next.
    const ys = all.map((l) => l.placed.find((p) => p.id === id)!.y);
    expect(Math.max(...ys.slice(1).map((y, i) => Math.abs(y - ys[i])))).toBeLessThan(8);
  }
  expect(all.at(-1)!.placed.every((p) => !p.raised)).toBe(true);
});

test("two side by side who sway don't take turns", () => {
  for (const sway of [3, 6, 9]) {
    const labels = new Labels();
    // Their names just touch, and each is now a little nearer and now a little further than the other.
    const all = film(labels, 12, (t) => [label(1, 660 + Math.sin(t * 3) * sway, 400 + Math.cos(t * 2) * 6), label(2, 740 + Math.sin(t * 2.3) * sway, 400 + Math.sin(t * 1.7) * 6)]);
    const flips = all.filter((l, i) => i > 0 && l.placed[0].id !== all[i - 1].placed[0].id).length;
    const raised = all.map((l) => l.placed.filter((p) => p.raised).length);
    expect(flips).toBe(0);
    // It comes down once at the most, and has learnt by then.
    expect(raised.filter((r, i) => i > 0 && r !== raised[i - 1]).length).toBeLessThan(5);
  }
});

test("when two in a stack change places, all are where they belong within half a second", () => {
  const labels = new Labels();
  // The second comes from behind the first to before them, with two more behind both.
  const at = (t: number) => [label(1, 700, 400), label(2, 700, 390 + Math.min(1, t) * 26), label(3, 700, 380), label(4, 700, 375)];
  const all = film(labels, 2.5, at);
  const end = all.at(-1)!;
  expect(end.placed.map((p) => [p.id, Math.round(p.y)])).toEqual([[2, 416], [1, 394], [3, 372], [4, 350]]);
  const swapped = all.findIndex((l) => l.placed[0].id === 2);
  expect(all.slice(swapped + 30).every((l) => l.placed.map((p) => p.id).join() === "2,1,3,4" && !l.moving)).toBe(true);
});

test("one who walks off for a moment and comes back finds nobody's name moved", () => {
  const labels = new Labels();
  // The one below is out from under the other for half a second, by far more than a name's room.
  const all = film(labels, 4, (t) => [label(1, t > 1 && t < 1.5 ? 500 : 700, 400), label(2, 700, 395)]);
  const ys = all.map((l) => l.placed.find((p) => p.id === 2)!.y);
  expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(0.01);
});

test("a crowd that mills about stays apart, and nobody's name leaps", () => {
  const labels = new Labels();
  const at = (t: number) => Array.from({ length: 24 }, (_, i) => label(i, 700 + Math.sin(t * (0.12 + (i % 5) * 0.03) + i) * 220, 420 + Math.cos(t * (0.1 + (i % 7) * 0.025) + i * 2) * 120, { wide: 50 + (i % 4) * 25 }));
  const all = film(labels, 20, at);
  // The places they're on their way to never meet. On the way they may, so that's counted.
  const met = all.reduce((n, l, i) => n + overlaps(l, at(i / 60)), 0) / all.length;
  expect(met).toBeLessThan(1.2);
  let most = 0;
  for (let i = 1; i < all.length; i++) {
    for (const p of all[i].placed) {
      const before = all[i - 1].placed.find((b) => b.id === p.id);
      if (before) most = Math.max(most, Math.abs(p.y - before.y));
    }
  }
  // However far it has to go, a name does so at a pace that can be followed.
  expect(most).toBeLessThan(18);
});

test("at the screen's edges names stay on it", () => {
  const all = [label(1, 5, 5), label(2, 8, 9), label(3, 1438, 899), label(4, 700, 2), label(5, 703, 6)];
  const { placed } = new Labels().place(all, screen, 1000);
  expect(placed.length).toBe(5);
  for (const p of placed) {
    expect(p.x - 40).toBeGreaterThanOrEqual(4);
    expect(p.x + 40).toBeLessThanOrEqual(1436);
    expect(p.y - HIGH).toBeGreaterThanOrEqual(3.5);
    expect(p.y).toBeLessThanOrEqual(896.5);
  }
  expect(overlaps({ placed, rest: [], moving: false }, all)).toBe(0);
  expect(placed.find((p) => p.id === 1)!.aside).toBe(5 - 44);
});

test("with less motion a name is where it's going at once", () => {
  const labels = new Labels();
  labels.place([label(1, 700, 400), label(2, 900, 400)], screen, 1000, true);
  const { placed, moving } = labels.place([label(1, 700, 400), label(2, 710, 400)], screen, 1016, true);
  expect(moving).toBe(false);
  expect(Math.abs(placed[0].y - placed[1].y)).toBe(HIGH + 2);
});

test("two hundred at once take no time to speak of", () => {
  const labels = new Labels();
  const at = (t: number) => Array.from({ length: 200 }, (_, i) => label(i, 700 + Math.sin(t + i) * 600, 450 + Math.cos(t * 0.7 + i * 2) * 400));
  const began = performance.now();
  film(labels, 1, at);
  expect((performance.now() - began) / 60).toBeLessThan(8);
});
