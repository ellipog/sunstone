// Going to another moment of the world's history. What the view needs is asked for in one request, with
// the tags of what the page has, so only tiles that look different are sent. They're made ready out of
// sight, and then the whole view turns at once: there's never one day beside another on the screen.
//
// While a hand drags through the days there's one request under way at a time. When it's done its moment
// shows, and the next is for wherever the hand is by then. So a quick line shows every step and a slow
// one skips some, and neither falls behind. On a slow one the tiles are coarser until the hand rests.

import { pauseBefore } from "./again";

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

/** What the map does for this. `Made` is a tile that's ready to be drawn, or `null` for one with nothing in it. */
export interface Stage<Made> {
  dimension(): number;
  /** The tiles the view needs, each `coarser` levels up. */
  needed(coarser: number): Place[];
  /** The overviews that are in, the nearest first. */
  land(): Place[];
  /** Has a worker unpack and mesh a tile. The answer comes to `hear`, with the same number. */
  unpack(id: number, at: Place, packed: ArrayBuffer): void;
  make(at: Place, answer: unknown): Made | null;
  scrap(made: Made): void;
  /** Shows a moment, with these tiles and no others. */
  turn(moment: number, parts: Part<Made>[]): void;
  paint(x: number, z: number, overview: ArrayBuffer | null, tag: string): void;
  wake(): void;
}

export interface Part<Made> {
  at: Place;
  /** The version it's to be, or nothing if the server couldn't say, and then what's there stays. */
  tag?: string;
  /** The tile, if it's another version than the page had. */
  made?: Made | null;
}

/** One tile's part of an answer. docs/tiles.md has its layout. */
export interface Record {
  index: number;
  status: number;
  tag: string;
  body: Uint8Array<ArrayBuffer>;
}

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

interface Goal {
  moment: number;
  /** Whether a hand is still on its way, so that it's more a glimpse than a stop. */
  moving: boolean;
  /** Not to be shown before this, by `performance.now`. */
  after: number;
}

interface Frame<Made> {
  goal: Goal;
  coarser: number;
  parts: Part<Made>[];
  /** How many answers are still to come, whether the stream has ended, and what's still to be made ready. */
  waiting: number;
  ended: boolean;
  answers: { part: Part<Made>; answer: unknown }[];
  began: number;
  /** How long all of it took to come, once it has. */
  took?: number;
  abort: AbortController;
}

/** How long a glimpse may take before the next is coarser, and before it's given up for where the hand is now. */
const SLOW = 600;
const QUICK = 220;
const TOO_LONG = 2500;
const COARSEST = 2;
/** The most tiles in one list, as the server has it. */
const LISTED = 1024;

export class Reel<Made> {
  /** The moment that's shown, in milliseconds since 1970, or 0 for now. */
  shown = 0;
  /** Called when a moment has come to the screen. */
  onshown?: (moment: number) => void;
  private goal: Goal | null = null;
  private frame: Frame<Made> | null = null;
  /** How coarse what's shown is, and how coarse a glimpse is to be. */
  private grain = 0;
  private glimpse = 0;
  private landAt = 0;
  private landing: AbortController | null = null;
  private counted = 0;
  private readonly flying = new Map<number, { frame: Frame<Made>; part: Part<Made> }>();
  private tries = 0;
  private timer = 0;

  constructor(private readonly stage: Stage<Made>) {}

  /** Whether it's on its way to a moment, and since when. */
  get since(): number | null {
    return this.frame ? this.frame.began : this.goal ? performance.now() : null;
  }

  /** Whether there's something to do in the next frame. */
  get stirs(): boolean {
    const f = this.frame;
    return f !== null && (f.answers.length > 0 || (this.whole(f) && performance.now() >= f.goal.after));
  }

  /** Goes to a moment, 0 for now. A newer call takes the place of the last. */
  go(moment: number, moving = false, after = 0) {
    this.goal = { moment, moving, after };
    this.next();
  }

  /**
   * Lets go of all that's under way, as when the dimension changes. What's shown is asked for by the map itself
   * then, and where it was going is asked for anew.
   */
  drop() {
    this.stop();
    if (this.goal) {
      this.goal = { moment: this.goal.moment, moving: false, after: 0 };
      this.timer = window.setTimeout(() => this.next(), 60);
    }
    this.landing?.abort();
    this.landing = null;
    this.landAt = this.shown;
  }

  private stop() {
    clearTimeout(this.timer);
    const f = this.frame;
    if (!f) return;
    this.frame = null;
    f.abort.abort();
    for (const [id, job] of this.flying) if (job.frame === f) this.flying.delete(id);
    for (const p of f.parts) if (p.made) this.stage.scrap(p.made);
  }

  private next() {
    const { goal, frame } = this;
    if (!goal) return;
    if (frame) {
      if (frame.goal.moment === goal.moment && (goal.moving || frame.coarser === 0)) {
        frame.goal = goal;
        this.stage.wake();
        return;
      }
      // What's under way for where the hand was a moment ago still shows, so that something always does.
      if (goal.moving && performance.now() - frame.began < TOO_LONG) return;
      this.stop();
    }
    if (this.shown === goal.moment && (goal.moving || this.grain === 0)) {
      this.goal = null;
      if (!goal.moving) void this.follow();
      this.onshown?.(this.shown);
      return;
    }
    void this.ask(goal);
  }

  private async ask(goal: Goal) {
    this.landing?.abort();
    this.landing = null;
    const coarser = goal.moving ? this.glimpse : 0;
    const parts = this.stage.needed(coarser).slice(0, LISTED).map((at): Part<Made> => ({ at }));
    const f: Frame<Made> = { goal, coarser, parts, waiting: 0, ended: parts.length === 0, answers: [], began: performance.now(), abort: new AbortController() };
    this.frame = f;
    this.stage.wake();
    if (!parts.length) return;
    try {
      for await (const r of this.list(goal.moment, parts.map((p) => p.at), f.abort.signal)) {
        const part = parts[r.index];
        if (!part) continue;
        if (r.status === 304) part.tag = part.at.tag;
        else if (r.status === 204) {
          part.tag = NOTHING_THERE;
          part.made = null;
        } else if (r.status === 200) {
          part.tag = r.tag;
          const id = -++this.counted;
          f.waiting++;
          this.flying.set(id, { frame: f, part });
          this.stage.unpack(id, part.at, r.body.buffer);
        }
      }
      if (this.frame !== f) return;
      f.ended = true;
      this.tries = 0;
      this.stage.wake();
    } catch (e) {
      if (f.abort.signal.aborted || this.frame !== f) return;
      // The server's away, or has enough to do. What's shown stays, and this is tried again.
      this.stop();
      this.timer = window.setTimeout(() => this.next(), pauseBefore(++this.tries));
      if (this.tries === 1) console.warn(`The past: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private async *list(moment: number, places: Place[], signal: AbortSignal): AsyncGenerator<Record> {
    const d = this.stage.dimension();
    const body = JSON.stringify(places.map((p) => (p.tag && p.tag !== NOTHING_THERE ? [d, p.level, p.x, p.z, p.tag] : [d, p.level, p.x, p.z])));
    const res = await fetch(`/tiles${moment ? `?at=${moment}` : ""}`, { method: "POST", body, headers: { "Content-Type": "application/json" }, signal });
    if (!res.ok || !res.body) throw new Error(`the server answered ${res.status}`);
    const records = new Records();
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield* records.add(value);
    }
  }

  /** Takes a worker's answer. Says whether it was one of these. */
  hear(id: number, answer: { failed?: string }): boolean {
    if (id >= 0) return false;
    const job = this.flying.get(id);
    this.flying.delete(id);
    if (!job) return true;
    job.frame.waiting--;
    // One that can't be read is left as it is.
    if (answer.failed) job.part.tag = undefined;
    else job.frame.answers.push({ part: job.part, answer });
    this.stage.wake();
    return true;
  }

  private whole(f: Frame<Made>): boolean {
    return f.ended && f.waiting === 0 && f.answers.length === 0;
  }

  /** Makes tiles ready until a time, and turns to their moment once all are. Called for each frame. */
  work(until: number) {
    const f = this.frame;
    if (!f) return;
    while (f.answers.length && performance.now() < until) {
      const { part, answer } = f.answers.shift()!;
      part.made = this.stage.make(part.at, answer);
    }
    if (!this.whole(f)) return;
    const now = performance.now();
    f.took ??= now - f.began;
    if (now < f.goal.after) {
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.stage.wake(), f.goal.after - now);
      return;
    }
    this.frame = null;
    this.shown = f.goal.moment;
    this.grain = f.coarser;
    this.stage.turn(f.goal.moment, f.parts);
    if (f.goal.moving) {
      const { took } = f;
      if (took > SLOW) this.glimpse = Math.min(COARSEST, this.glimpse + 1);
      else if (took < QUICK) this.glimpse = Math.max(0, this.glimpse - 1);
    }
    if (this.goal && this.goal.moment === f.goal.moment && (this.goal.moving || f.coarser === 0)) {
      const { moving } = this.goal;
      this.goal = null;
      if (!moving) void this.follow();
    }
    this.onshown?.(this.shown);
    this.next();
  }

  // Once the tiles are there, the land further off is brought to the same moment. Nobody waits for it.
  private async follow() {
    if (this.landAt === this.shown) return;
    const moment = this.shown;
    const places = this.stage.land().slice(0, LISTED);
    const abort = new AbortController();
    this.landing?.abort();
    this.landing = abort;
    if (!places.length) return;
    try {
      for await (const r of this.list(moment, places, abort.signal)) {
        const at = places[r.index];
        if (!at || (r.status !== 200 && r.status !== 204)) continue;
        const buffer = r.status === 200 ? await unpacked(r.body) : null;
        if (abort.signal.aborted) return;
        this.stage.paint(at.x, at.z, buffer, r.tag);
      }
      this.landAt = moment;
    } catch (e) {
      if (!abort.signal.aborted) console.warn(`The land of the past: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

export function unpacked(bytes: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}
