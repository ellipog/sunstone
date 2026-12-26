// Asking again for what didn't come, with a made-up server that fails in every way there is.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { bytes, eachByItself, insist, json, pauseBefore, Refused, waiting } from "../src/again";

const real = { fetch: globalThis.fetch, setTimeout: globalThis.setTimeout, add: globalThis.addEventListener, remove: globalThis.removeEventListener };
let pauses: number[] = [];

beforeEach(() => {
  pauses = [];
  // No time passes, and what was to be waited is written down.
  globalThis.setTimeout = ((f: () => void, ms: number) => {
    pauses.push(ms);
    return real.setTimeout(f, 0);
  }) as unknown as typeof setTimeout;
  globalThis.addEventListener ??= (() => {}) as typeof addEventListener;
  globalThis.removeEventListener ??= (() => {}) as typeof removeEventListener;
});
afterEach(() => Object.assign(globalThis, { fetch: real.fetch, setTimeout: real.setTimeout }));

/** A server that gives these answers one after another, and then the last of them for ever. */
function serve(...answers: (() => Response | Promise<Response>)[]): { asked: number } {
  const seen = { asked: 0 };
  globalThis.fetch = (async () => answers[Math.min(seen.asked++, answers.length - 1)]()) as unknown as typeof fetch;
  return seen;
}
const good = () => new Response('{"a":1}', { headers: { "content-type": "application/json" } });
const busy = (after?: string) => () => new Response("no", { status: 503, headers: after ? { "retry-after": after } : {} });
const cut = () => new Response(new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode('{"a"')), c.error(new TypeError("network error"))) }));

test("whatever goes wrong for a while, it comes in the end", async () => {
  const away = () => Promise.reject(new TypeError("Failed to fetch"));
  const cafe = () => new Response("<!doctype html>Welcome", { headers: { "content-type": "text/html; charset=utf-8" } });
  const half = () => new Response('{"a":', { headers: { "content-type": "application/json" } });
  for (const wrong of [busy(), away, cut, cafe, half, () => new Response("", { status: 502 }), () => new Response("", { status: 429 })]) {
    for (const times of [1, 10]) {
      const seen = serve(...Array.from({ length: times }, () => wrong), good);
      expect(await insist("/x", json<{ a: number }>)).toEqual({ a: 1 });
      expect(seen.asked).toBe(times + 1);
    }
  }
  expect(waiting.count).toBe(0);
});

test("what there's none of isn't asked for again", async () => {
  const seen = serve(() => new Response("", { status: 404 }));
  const e = await insist("/x", bytes).catch((e) => e);
  expect(e).toBeInstanceOf(Refused);
  expect(e.status).toBe(404);
  expect(seen.asked).toBe(1);
});

test("a mistake of the page's own isn't taken for the server's", async () => {
  serve(good);
  await expect(insist("/x", async () => {
    throw new RangeError("ours");
  })).rejects.toThrow("ours");
});

test("someone is told while something is asked for again, and once it's here", async () => {
  const told: number[] = [];
  waiting.onchange = (n) => told.push(n);
  serve(busy(), busy(), good);
  await insist("/x", json);
  waiting.onchange = undefined;
  expect(told).toEqual([1, 0]);
});

test("each pause is longer than the last, to a point, and no less than the server asked for", async () => {
  serve(...Array.from({ length: 10 }, () => busy()), good);
  await insist("/x", json);
  expect(pauses.length).toBe(10);
  expect(pauses[0]).toBeLessThan(1300);
  expect(pauses.every((p) => p <= 14000)).toBe(true);
  expect(Math.min(...pauses.slice(6))).toBeGreaterThan(Math.max(...pauses.slice(0, 2)));
  for (let i = 0; i < 50; i++) expect(pauseBefore(1, busy("7")())).toBeGreaterThan(7000);
});

test("a hundred pages don't come back at the same moment", () => {
  for (const tries of [1, 4, 9]) {
    const back = Array.from({ length: 100 }, () => pauseBefore(tries)).sort((a, b) => a - b);
    // Of any tenth of the time they take in all, no more than a third of them.
    const wide = (back[99] - back[0]) / 10;
    for (const from of back) expect(back.filter((t) => t >= from && t < from + wide).length).toBeLessThan(34);
    expect(back[99] / back[0]).toBeGreaterThan(1.8);
  }
});

test("a session that ends while there's no past yet is noticed all the same", async () => {
  let who = "Ann";
  const seen: string[] = [];
  let asked = 0;
  let ready = () => {};
  const opened = eachByItself(
    async () => void seen.push(who),
    // As long as the map goes through its history this has no answer.
    () => new Promise<void>((done) => {
      asked++;
      ready = done;
    }),
  );
  const soon = () => new Promise((r) => real.setTimeout(r, 2));
  opened();
  await soon();
  who = "nobody";
  opened();
  await soon();
  expect(seen).toEqual(["Ann", "nobody"]);
  expect(asked).toBe(1);
  // The past is asked for once more when it's here, as it was called for meanwhile, and then no more.
  ready();
  await soon();
  expect(asked).toBe(2);
  ready();
  await soon();
  expect(asked).toBe(2);
});

test("one that ends while the question is on its way is asked about again, also if that failed", async () => {
  const answers: { done: (who: string) => void; fail: () => void }[] = [];
  const seen: string[] = [];
  const opened = eachByItself(() => new Promise<string>((done, stop) => answers.push({ done, fail: () => stop(new Error("away")) })).then((w) => void seen.push(w)));
  const soon = () => new Promise((r) => real.setTimeout(r, 2));
  opened();
  opened();
  opened();
  expect(answers.length).toBe(1);
  answers[0].done("Ann");
  await soon();
  expect(answers.length).toBe(2);
  opened();
  answers[1].fail();
  await soon();
  expect(answers.length).toBe(3);
  answers[2].done("nobody");
  await soon();
  expect(seen).toEqual(["Ann", "nobody"]);
  expect(answers.length).toBe(3);
});
