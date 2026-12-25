// Going through the days, with a made-up server and map: what's asked for, when it shows, and what happens
// when the hand moves on before an answer has come.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { type Place, Records } from "../src/lists";
import { type Part, Reel, type Stage } from "../src/past";

const record = (index: number, status: number, tag: bigint, body: number[] = []) => {
  const out = new Uint8Array(20 + body.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, index, true);
  v.setUint32(4, status, true);
  v.setUint32(8, body.length, true);
  v.setBigUint64(12, tag, true);
  out.set(body, 20);
  return out;
};
const join = (parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => [...p]));

test("records come whole, however the stream is cut", () => {
  const all = join([record(0, 200, 18446744073709551615n, [1, 2, 3]), record(1, 304, 7n), record(2, 204, 0n), record(3, 200, 9n, Array(300).fill(5))]);
  for (const size of [1, 7, 19, 20, 21, 64, 1000]) {
    const records = new Records();
    const got = [];
    for (let i = 0; i < all.length; i += size) got.push(...records.add(all.slice(i, i + size)));
    expect(got.map((r) => [r.index, r.status, r.tag, r.body.length])).toEqual([[0, 200, "18446744073709551615", 3], [1, 304, "7", 0], [2, 204, "0", 0], [3, 200, "9", 300]]);
    expect([...got[0].body]).toEqual([1, 2, 3]);
  }
});

interface Ask {
  moment: number;
  places: (number | string)[][];
  answer(...parts: Uint8Array[]): void;
  fail(): void;
  stopped: boolean;
}
let asks: Ask[] = [];
const real = { fetch: globalThis.fetch, window: (globalThis as { window?: unknown }).window };

beforeEach(() => {
  asks = [];
  (globalThis as unknown as { window: unknown }).window = globalThis;
  globalThis.fetch = ((url: string, o: RequestInit) => new Promise((done, stop) => {
    const ask: Ask = {
      moment: Number(/at=(\d+)/.exec(url)?.[1] ?? 0), places: JSON.parse(o.body as string), stopped: false,
      answer: (...parts) => done(new Response(join(parts))),
      fail: () => stop(new TypeError("Failed to fetch")),
    };
    o.signal!.addEventListener("abort", () => {
      ask.stopped = true;
      stop(o.signal!.reason);
    });
    asks.push(ask);
  })) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = real.fetch;
  (globalThis as { window?: unknown }).window = real.window;
});

const soon = () => new Promise((r) => setTimeout(r, 5));

function make(places: Place[], land: Place[] = [], painted: string[] = []) {
  const turns: [number, (string | undefined)[], (string | null | undefined)[]][] = [];
  const scrapped: string[] = [];
  const asked: number[] = [];
  let reel: Reel<string>;
  const stage: Stage<string> = {
    dimension: () => 2,
    needed: (coarser) => {
      asked.push(coarser);
      return places.map((p) => ({ ...p }));
    },
    land: () => land.map((p) => ({ ...p })),
    unpack: (id, at) => queueMicrotask(() => reel.hear(id, { failed: undefined, ...at })),
    make: (at) => `tile ${at.x}`,
    scrap: (made) => scrapped.push(made),
    turn: (moment, parts: Part<string>[]) => turns.push([moment, parts.map((p) => p.tag), parts.map((p) => p.made)]),
    paint: (x, _z, _buffer, tag) => {
      painted.push(`${x} ${tag}`);
      land.find((p) => p.x === x)!.tag = tag;
    },
    wake: () => {},
  };
  reel = new Reel(stage);
  const frame = () => reel.work(performance.now() + 5);
  return { reel, turns, scrapped, asked, frame };
}

test("a moment shows once every tile of it is in, and only what looks different is sent", async () => {
  const { reel, turns, frame } = make([{ level: 0, x: 1, z: 1, tag: "11" }, { level: 0, x: 2, z: 1 }, { level: 1, x: 3, z: 0, tag: "13" }]);
  reel.go(60000);
  expect(asks[0].moment).toBe(60000);
  expect(asks[0].places).toEqual([[2, 0, 1, 1, "11"], [2, 0, 2, 1], [2, 1, 3, 0, "13"]]);
  frame();
  expect(turns).toEqual([]);
  asks[0].answer(record(1, 200, 22n, [1]), record(0, 304, 11n), record(2, 204, 0n));
  await soon();
  frame();
  expect(turns).toEqual([[60000, ["11", "22", "0"], [undefined, "tile 2", null]]]);
  expect(reel.shown).toBe(60000);
});

test("while the hand moves one is under way at a time, and the next is for where the hand is by then", async () => {
  const { reel, turns, frame } = make([{ level: 0, x: 1, z: 1, tag: "1" }]);
  for (const m of [1, 2, 3, 4, 5]) reel.go(m * 60000, true);
  expect(asks.length).toBe(1);
  asks[0].answer(record(0, 304, 1n));
  await soon();
  frame();
  expect(turns.map((t) => t[0])).toEqual([60000]);
  expect(asks.map((a) => a.moment)).toEqual([60000, 300000]);
});

test("when the hand rests, what was for another moment is dropped, and its tiles let go of", async () => {
  const { reel, turns, scrapped, frame } = make([{ level: 0, x: 1, z: 1 }, { level: 0, x: 2, z: 1 }]);
  reel.go(60000, true, performance.now() + 1e6);
  asks[0].answer(record(0, 200, 5n, [1]), record(1, 200, 6n, [1]));
  await soon();
  frame();
  expect(turns).toEqual([]);
  reel.go(120000);
  expect(scrapped).toEqual(["tile 1", "tile 2"]);
  expect(asks[1].moment).toBe(120000);
  expect(asks[0].stopped).toBe(true);
});

test("back to now asks without a moment", async () => {
  const { reel, frame } = make([{ level: 0, x: 1, z: 1, tag: "1" }]);
  reel.go(60000);
  asks[0].answer(record(0, 304, 1n));
  await soon();
  frame();
  reel.go(0);
  expect(asks[1].moment).toBe(0);
  asks[1].answer(record(0, 304, 1n));
  await soon();
  frame();
  expect(reel.shown).toBe(0);
});

test("a server that's away is asked again, and what's shown stays", async () => {
  const { reel, turns } = make([{ level: 0, x: 1, z: 1, tag: "1" }]);
  const warn = console.warn;
  console.warn = () => {};
  reel.go(60000);
  asks[0].fail();
  await new Promise((r) => setTimeout(r, 1400));
  console.warn = warn;
  expect(turns).toEqual([]);
  expect(asks.length).toBe(2);
  expect(asks[1].moment).toBe(60000);
});

test("another dimension on the way asks for the same moment there", async () => {
  const { reel, turns, scrapped, frame } = make([{ level: 0, x: 1, z: 1 }]);
  reel.go(60000, true, performance.now() + 1e6);
  asks[0].answer(record(0, 200, 5n, [1]));
  await soon();
  frame();
  reel.drop();
  expect(scrapped).toEqual(["tile 1"]);
  await new Promise((r) => setTimeout(r, 80));
  expect(asks.map((a) => a.moment)).toEqual([60000, 60000]);
  asks[1].answer(record(0, 200, 6n, [1]));
  await soon();
  frame();
  expect(turns.map((t) => t[0])).toEqual([60000]);
});

test("a moment kept back until a time shows then, and not before", async () => {
  const { reel, turns, frame } = make([{ level: 0, x: 1, z: 1, tag: "1" }]);
  reel.go(60000, false, performance.now() + 60);
  asks[0].answer(record(0, 304, 1n));
  await soon();
  frame();
  expect(turns).toEqual([]);
  await new Promise((r) => setTimeout(r, 70));
  frame();
  expect(turns.length).toBe(1);
});

test("land further off that's turned away or breaks off is asked for again, until all of it is there", async () => {
  const warn = console.warn;
  console.warn = () => {};
  const painted: string[] = [];
  const { reel, frame } = make([{ level: 0, x: 1, z: 1, tag: "1" }], [{ level: 4, x: 8, z: 0 }, { level: 4, x: 9, z: 0 }], painted);
  reel.go(60000);
  asks[0].answer(record(0, 304, 1n));
  await soon();
  frame();
  await soon();
  expect(asks.length).toBe(2);
  asks[1].fail();
  await new Promise((r) => setTimeout(r, 1400));
  expect(asks.length).toBe(3);
  // Only one of the two comes, as the server is just saving the other.
  asks[2].answer(record(0, 204, 0n), record(1, 503, 0n));
  await new Promise((r) => setTimeout(r, 2400));
  expect(asks.length).toBe(4);
  asks[3].answer(record(0, 304, 0n), record(1, 204, 0n));
  await new Promise((r) => setTimeout(r, 100));
  console.warn = warn;
  expect(painted).toEqual(["8 0", "9 0"]);
  // And then no more.
  await new Promise((r) => setTimeout(r, 1000));
  expect(asks.length).toBe(4);
});

test("after the server was away what's shown is asked about anew, and what it makes otherwise now is taken", async () => {
  const painted: string[] = [];
  const { reel, turns, asked, frame } = make([{ level: 0, x: 1, z: 1, tag: "1" }, { level: 0, x: 2, z: 1, tag: "2" }], [{ level: 4, x: 8, z: 0, tag: "7" }], painted);
  // Now is asked about by the map itself.
  reel.again();
  expect(asks.length).toBe(0);
  reel.go(60000);
  asks[0].answer(record(0, 304, 1n), record(1, 304, 2n));
  await soon();
  frame();
  await soon();
  asks[1].answer(record(0, 304, 7n));
  await soon();
  reel.again();
  expect(asks.length).toBe(3);
  expect(asks[2].moment).toBe(60000);
  expect(asks[2].places).toEqual([[2, 0, 1, 1, "1"], [2, 0, 2, 1, "2"]]);
  asks[2].answer(record(0, 304, 1n), record(1, 200, 3n, [1]));
  await soon();
  frame();
  expect(turns.at(-1)).toEqual([60000, ["1", "3"], [undefined, "tile 2"]]);
  expect(asked).toEqual([0, 0]);
  await soon();
  expect(asks.length).toBe(4);
  asks[3].answer(record(0, 200, 8n, [...new Uint8Array(await new Response(new Blob([new Uint8Array(1)]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer())]));
  await soon();
  expect(painted).toEqual(["8 8"]);
  // And then no more.
  reel.go(60000);
  await soon();
  expect(asks.length).toBe(4);
});
