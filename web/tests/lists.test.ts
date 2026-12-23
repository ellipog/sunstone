// Asking for many tiles in one request, with a made-up server: what becomes of each when the answer is whole, when
// something's missing in it, when it breaks off, and when there's no list to be had at all.
import { expect, test } from "bun:test";
import { Lists, NoList, type Place, type Record } from "../src/lists";

const place = (x: number): Place => ({ level: 0, x, z: 0 });
const record = (index: number, status = 200): Record => ({ index, status, tag: "1", body: new Uint8Array(1) });
const soon = (ms = 5) => new Promise((r) => setTimeout(r, ms));

// Lists of letters, and a server that says what the test tells it to.
function world(patience?: number) {
  const said: string[] = [];
  const open: { send(...r: Record[]): void; end(): void; fail(e: Error): void; stopped: boolean }[] = [];
  const lists = new Lists<string>(async function* (_, signal) {
    let wake = () => {};
    const waiting: (Record | Error | null)[] = [];
    const put = (...all: (Record | Error | null)[]) => {
      waiting.push(...all);
      wake();
    };
    const one = { send: (...r: Record[]) => put(...r), end: () => put(null), fail: (e: Error) => put(e), stopped: false };
    open.push(one);
    signal.addEventListener("abort", () => {
      one.stopped = true;
      put(signal.reason as Error);
    });
    for (;;) {
      while (!waiting.length) await new Promise<void>((r) => (wake = r));
      const next = waiting.shift()!;
      if (next === null) return;
      if (next instanceof Error) throw next;
      yield next;
    }
  }, {
    came: (one, r) => said.push(`${one} ${r.status}`),
    shed: (at) => said.push(`${at.x} to spare`),
    left: (one, wait) => said.push(`${one} alone ${wait === 0 ? "now" : "soon"}`),
    failed: (one, why) => said.push(`${one} failed: ${why}`),
    back: (one) => said.push(`${one} back`),
    free: () => said.push("free"),
  }, patience);
  const ask = (names: string) => lists.ask([...names].map((one, i) => ({ one, place: place(i) })));
  const take = () => said.splice(0);
  return { lists, open, ask, take };
}

test("each comes to whoever asked, in whatever order", async () => {
  const { lists, open, ask, take } = world();
  ask("abc");
  expect(lists.has("b")).toBe(true);
  open[0].send(record(2), record(0, 204));
  await soon();
  expect(take()).toEqual(["c 200", "a 204"]);
  expect([lists.has("a"), lists.has("b"), lists.count]).toEqual([false, true, 1]);
  open[0].send(record(1, 304));
  open[0].end();
  await soon();
  expect(take()).toEqual(["b 304", "free"]);
  expect([lists.count, lists.closed(performance.now())]).toEqual([0, false]);
});

test("what's missing in an answer is asked for alone at once", async () => {
  const { lists, open, ask, take } = world();
  ask("abc");
  open[0].send(record(1), record(7));
  open[0].end();
  await soon();
  expect(take()).toEqual(["b 200", "a alone now", "c alone now", "free"]);
  expect(lists.closed(performance.now())).toBe(false);
});

test("a list that breaks off leaves the rest to be asked for alone, and three in a row stop lists for a while", async () => {
  const { lists, open, ask, take } = world();
  for (let i = 0; i < 3; i++) {
    ask("abc");
    open[i].send(record(0));
    await soon();
    open[i].fail(new TypeError("network error"));
    await soon();
    expect(take()).toEqual(["a 200", "b alone soon", "c alone soon", "free"]);
    expect(lists.closed(performance.now())).toBe(true);
    expect(lists.closed(performance.now() + 2000)).toBe(i === 2);
  }
});

test("a list that goes silent is given up, even if its stream never ends", async () => {
  const said: string[] = [];
  const none = () => {};
  const lists = new Lists<string>(async function* () {
    yield record(0);
    await new Promise(() => {});
  }, { came: (one) => said.push(one), left: (one) => said.push(`${one} alone`), failed: none, shed: none, back: none, free: () => said.push("free") }, 20);
  lists.ask([..."abc"].map((one, i) => ({ one, place: place(i) })));
  await soon(60);
  expect(said).toEqual(["a", "b alone", "c alone", "free"]);
  expect([lists.count, lists.closed(performance.now() + 30000), lists.has("b")]).toEqual([0, true, false]);
});

test("a server that's away fails them all, and one that knows no lists is asked for single tiles", async () => {
  const { lists, open, ask, take } = world();
  ask("ab");
  open[0].fail(new TypeError("Failed to fetch"));
  await soon();
  expect(take()).toEqual(["a failed: Failed to fetch", "b failed: Failed to fetch", "free"]);
  for (const [status, wait, long] of [[405, "now", true], [404, "now", true], [429, "now", false], [503, "soon", false]] as const) {
    const { lists, open, ask, take } = world();
    ask("ab");
    open[0].fail(new NoList(status, 0));
    await soon();
    expect(take()).toEqual([`a alone ${wait}`, `b alone ${wait}`, "free"]);
    expect(lists.closed(performance.now())).toBe(true);
    expect(lists.closed(performance.now() + 100000)).toBe(long);
  }
});

test("a list goes on while most of it is wanted, and is stopped once it isn't", async () => {
  const { lists, open, ask, take } = world();
  ask("abcdef");
  for (const one of "abc") lists.drop(one);
  expect([open[0].stopped, take().length]).toEqual([false, 0]);
  // One nobody wants any more may still come, and then there's less of the list that's for nothing.
  open[0].send(record(0));
  await soon();
  expect(take()).toEqual(["0 to spare"]);
  lists.drop("d");
  expect(take()).toEqual(["e back", "f back"]);
  expect(open[0].stopped).toBe(true);
  expect(lists.count).toBe(0);
});
