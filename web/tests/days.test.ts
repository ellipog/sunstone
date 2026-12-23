// Where the slider stops and what it calls the days, for histories from a few minutes to years long.
import { expect, test } from "bun:test";
import { DAY, daysAgo, HOUR, layersOf, MINUTE, named, nearest, NOW, shareOf, stepOf, stopsOf, withStop } from "../src/ui/days";

process.env.TZ = "Europe/Oslo";
const at = (text: string) => new Date(text).getTime();
const to = at("2026-12-22T22:41:17+01:00");

test("stops are few enough to play and close enough to see a town grow", () => {
  for (const long of [3 * MINUTE, HOUR, 10 * HOUR, DAY, 5 * DAY, 30 * DAY, 129 * DAY]) {
    const stops = stopsOf(to - long, to);
    expect(stops.length).toBeLessThan(135);
    expect(stops.length).toBeGreaterThan(1);
    expect(stops.at(-1)).toBe(NOW);
    expect(stops.slice(0, -1).every((s, i) => s >= to - long && s < to && (i === 0 || s > stops[i - 1]) && s % MINUTE === 0)).toBe(true);
  }
  expect(stepOf(to - 30 * DAY, to)).toBe(6 * HOUR);
  expect(stepOf(to - 700 * DAY, to)).toBe(DAY);
});

test("in a long history each stop is the end of a day, over the days the clocks change too", () => {
  const stops = stopsOf(at("2026-03-01T09:12:44+01:00"), to);
  const days = stops.slice(1, -1);
  expect(days.every((s) => new Date(s).getHours() === 0 && new Date(s).getMinutes() === 0)).toBe(true);
  expect(new Set(days).size).toBe(days.length);
  // March's 31 days and October's 31, one of 23 hours and one of 25, are all there.
  for (const month of [2, 9]) expect(days.filter((s) => new Date(named(s, DAY)).getMonth() === month).length).toBe(31);
});

test("a day's end is called by that day", () => {
  const end = at("2026-12-16T00:00:00+01:00");
  expect(new Date(named(end, DAY)).getDate()).toBe(15);
  expect(named(end, 6 * HOUR)).toBe(end);
  expect(daysAgo(named(end, DAY), to)).toBe(7);
  expect(daysAgo(to - 23 * HOUR, to)).toBe(1);
  expect(daysAgo(to - 22 * HOUR, to)).toBe(0);
});

test("a hand anywhere on the slab stops at the nearest, and at now by its end", () => {
  const from = to - 30 * DAY;
  const stops = stopsOf(from, to);
  expect(nearest(stops, from, to, 0)).toBe(0);
  expect(nearest(stops, from, to, 1)).toBe(stops.length - 1);
  for (const i of [3, 40, 100]) expect(nearest(stops, from, to, shareOf(stops[i], from, to))).toBe(i);
});

test("layers are wide enough to see, whatever the history and the screen", () => {
  for (const long of [HOUR, 2 * DAY, 30 * DAY, 400 * DAY, 3000 * DAY]) {
    for (const wide of [250, 340, 900]) {
      const cuts = [0, ...layersOf(to - long, to, wide), 1];
      const inner = cuts.slice(2, -1).map((c, i) => (c - cuts[i + 1]) * wide);
      expect(cuts.length).toBeLessThan(wide / 5);
      expect(inner.every((w) => w > 5)).toBe(true);
    }
  }
});

test("a link's moment is a stop of its own, whatever the others are", () => {
  const to = at("2026-12-23T14:26:00+01:00");
  for (const long of [9 * MINUTE, 3 * DAY, 400 * DAY]) {
    const from = to - long;
    const stops = stopsOf(from, to);
    const moment = to - 2 * MINUTE;
    const more = withStop(stops, moment + 31000);
    expect(more.length).toBe(stops.length + 1);
    expect(more[more.length - 1]).toBe(NOW);
    expect(more.slice(0, -1)).toEqual([...more.slice(0, -1)].sort((a, b) => a - b));
    expect(more[nearest(more, from, to, shareOf(moment, from, to))]).toBe(moment);
    // One that's there already isn't there twice, and one from just before the first is the first.
    expect(withStop(more, moment)).toEqual(more);
    expect(withStop(stops, stops[0] - 30000)).toEqual(stops);
  }
});
