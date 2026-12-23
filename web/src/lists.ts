// Many tiles in one request. A browser has six connections to a server over HTTP/1.1, so tiles asked for one by
// one wait for each other, and each waits for the whole way there and back. docs/tiles.md has how a list is asked
// for and what comes back.
import { passes, spread } from "./again";

/** A tile, or a region's overview at level 4, and the tag of the version the page has of it. */
export interface Place {
  level: number;
  x: number;
  z: number;
  tag?: string;
}

/** The level that stands for a region's overview in a list of tiles. */
export const OVERVIEW = 4;
/** The tag of a place with nothing in it. */
export const NOTHING_THERE = "0";
/** The most tiles in one list, as the server has it. */
export const LISTED = 1024;

/** One tile's part of an answer. */
export interface Record {
  index: number;
  status: number;
  tag: string;
  body: Uint8Array<ArrayBuffer>;
}

/** No tile is this large, so what says it is isn't a list of them. */
const TOO_LARGE = 1 << 26;

/** Puts records together from the pieces a stream comes in. */
export class Records {
  private readonly pieces: Uint8Array[] = [];
  private size = 0;
  private readonly head = new Uint8Array(20);

  *add(piece: Uint8Array): Generator<Record> {
    this.pieces.push(piece);
    this.size += piece.length;
    while (this.size >= 20) {
      this.copy(this.head, 20);
      const v = new DataView(this.head.buffer);
      const length = v.getUint32(8, true);
      if (length > TOO_LARGE) throw new Error("what came is no list of tiles");
      if (this.size < 20 + length) return;
      this.skip(20);
      const body = new Uint8Array(length);
      this.copy(body, length);
      this.skip(length);
      yield { index: v.getUint32(0, true), status: v.getUint32(4, true), tag: String(v.getBigUint64(12, true)), body };
    }
  }

  private copy(to: Uint8Array, count: number) {
    let done = 0;
    for (const p of this.pieces) {
      if (done >= count) return;
      const part = p.subarray(0, count - done);
      to.set(part, done);
      done += part.length;
    }
  }

  private skip(count: number) {
    this.size -= count;
    while (count > 0) {
      const p = this.pieces[0];
      if (p.length > count) {
        this.pieces[0] = p.subarray(count);
        return;
      }
      count -= p.length;
      this.pieces.shift();
    }
  }
}

/** The server, or something in front of it, gave no list. */
export class NoList extends Error {
  constructor(readonly status: number, readonly after: number) {
    super(`the server answered ${status}`);
  }
}

/** Asks for tiles of a dimension, as they are now or were at a moment, and gives each as it comes. */
export async function* tilesOf(dimension: number, places: Place[], moment: number, signal: AbortSignal, onbytes?: () => void): AsyncGenerator<Record> {
  const body = JSON.stringify(places.map((p) => (p.tag && p.tag !== NOTHING_THERE ? [dimension, p.level, p.x, p.z, p.tag] : [dimension, p.level, p.x, p.z])));
  const res = await fetch(`/tiles${moment ? `?at=${moment}` : ""}`, { method: "POST", body, headers: { "Content-Type": "application/json" }, signal });
  // A network that wants someone to sign in answers with a page of its own, and says that all is well.
  if (!res.ok || !res.body || /^text\//.test(res.headers.get("content-type") ?? "")) {
    void res.body?.cancel();
    throw new NoList(res.ok ? 404 : res.status, Number(res.headers.get("retry-after")) || 0);
  }
  const records = new Records();
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    onbytes?.();
    yield* records.add(value);
  }
}

export function unpacked(bytes: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

/** How many lists are open at once. The server lets everyone behind one address have four. */
const OPEN = 2;
/** How long nothing at all may come of a list before it's taken to be stuck, in milliseconds. */
const STUCK = 5000;
/** For how long no list is asked for where there's something in between that doesn't let them through. */
const NEVER = 600000;
/** How many lists in a row may break off before that's what it's taken for, for a while. */
const BREAKS = 3;
const A_WHILE = 60000;

interface List<T> {
  readonly abort: AbortController;
  /** What's still to come of it, by its place in it, and how much more that nobody wants any longer. */
  readonly left: Map<number, T>;
  readonly shed: Set<number>;
  readonly size: number;
  watch?: ReturnType<typeof setTimeout>;
}

/** What becomes of what's asked for. */
export interface Taker<T> {
  came(one: T, record: Record): void;
  /** One that was let go of came all the same. */
  shed(place: Place, record: Record): void;
  /** It didn't come with its list, and is to be asked for alone, once so many milliseconds have gone. */
  left(one: T, wait: number): void;
  /** The server is away. */
  failed(one: T, why: string): void;
  /** Its list was called off for the others in it, so it may go into the next one. */
  back(one: T): void;
  /** There's room for another list. */
  free(): void;
}

/** The lists that are under way, and what's to come of each. */
export class Lists<T> {
  private readonly open = new Set<List<T>>();
  private readonly where = new Map<T, { list: List<T>; index: number }>();
  private closedUntil = 0;
  private breaks = 0;

  constructor(
    private readonly fetch: (places: Place[], signal: AbortSignal, onbytes: () => void) => AsyncIterable<Record>,
    private readonly to: Taker<T>,
    private readonly patience = STUCK,
  ) {}

  /** Whether lists can't be asked for just now, so that tiles are asked for one by one. */
  closed(now: number): boolean {
    return now < this.closedUntil;
  }

  get count(): number {
    return this.open.size;
  }

  get full(): boolean {
    return this.open.size >= OPEN;
  }

  has(one: T): boolean {
    return this.where.has(one);
  }

  ask(order: { one: T; place: Place }[]) {
    const list: List<T> = { abort: new AbortController(), left: new Map(order.map((o, i) => [i, o.one])), shed: new Set(), size: order.length };
    order.forEach((o, index) => this.where.set(o.one, { list, index }));
    this.open.add(list);
    void this.run(list, order.map((o) => o.place));
  }

  /**
   * Lets go of one that isn't wanted any more. A list goes on while most of what's to come of it is wanted, since a
   * new one takes a while to get going, and is called off once it isn't.
   */
  drop(one: T) {
    const at = this.where.get(one);
    if (!at) return;
    const { list, index } = at;
    this.where.delete(one);
    list.left.delete(index);
    list.shed.add(index);
    if (list.left.size >= list.shed.size) return;
    clearTimeout(list.watch);
    this.open.delete(list);
    list.abort.abort();
    for (const other of this.rest(list)) this.to.back(other);
  }

  private rest(list: List<T>): T[] {
    const rest = [...list.left.values()];
    for (const one of rest) this.where.delete(one);
    list.left.clear();
    return rest;
  }

  private async run(list: List<T>, places: Place[]) {
    const alive = () => {
      clearTimeout(list.watch);
      // It's given up here and now, whether or not the stream ever says that it was stopped.
      list.watch = setTimeout(() => {
        list.abort.abort();
        this.end(list, null);
      }, this.patience);
    };
    alive();
    try {
      for await (const r of this.fetch(places, list.abort.signal, alive)) {
        if (!this.open.has(list)) return;
        const one = list.left.get(r.index);
        if (list.shed.delete(r.index)) this.to.shed(places[r.index], r);
        if (one === undefined) continue;
        list.left.delete(r.index);
        this.where.delete(one);
        this.to.came(one, r);
      }
      this.end(list);
    } catch (e) {
      this.end(list, e);
    }
  }

  // A list is over: whole if there's no reason, and stuck if that's `null`. What didn't come of it is to be asked for
  // in some other way.
  private end(list: List<T>, why?: unknown) {
    clearTimeout(list.watch);
    // One that was called off has been dealt with.
    if (!this.open.delete(list)) return;
    const now = performance.now();
    let wait = 0;
    let away = "";
    let closed = 0;
    if (why === undefined) this.breaks = 0;
    else if (why instanceof NoList) {
      if (why.status === 429) closed = Math.max(1, Math.min(60, why.after)) * spread(1000);
      else if (passes(why.status)) {
        closed = spread(3000);
        wait = spread(1000);
      } else closed = NEVER;
    } else if (why !== null && list.left.size + list.shed.size === list.size) {
      away = why instanceof Error ? why.message : String(why);
      closed = spread(2000);
    } else {
      // Waiting for one that went silent has cost enough already for the next not to do the same.
      wait = spread(200);
      closed = ++this.breaks < BREAKS && why !== null ? spread(1000) : A_WHILE;
    }
    // Another that was open beside it may have closed them for longer.
    this.closedUntil = Math.max(this.closedUntil, now + closed);
    for (const one of this.rest(list)) {
      if (away) this.to.failed(one, away);
      else this.to.left(one, wait);
    }
    this.to.free();
  }
}
