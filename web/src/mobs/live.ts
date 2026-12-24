// The mobs near players, which move as they do in the game. The server says what has changed since the last time: which are
// new, how far each has gone, and which it says no more of. It alone knows which may be shown: see docs/calcite.md. All
// others stand where they're kept, and come with their tiles. Those lists are the same whether anything moves or not, so
// what they have of a mob that's shown here is left out, by its number there.
import { type Glide, glide, onwards, Rhythm, standing } from "./glide";
import type { Stood } from "./index";
import type { Mob } from "./shapes";

/** What `/events` sends as `mobs`. Each has a number, `n`, by which it's told of from then on. */
export interface Told {
  /** Those that weren't told of yet, or look otherwise now. */
  new?: (Mob & { n: number; dimension: number; dying?: boolean })[];
  /** How far each has gone, in hundredths of a block, and if it has turned, the way it faces now and its light. */
  go?: [n: number, x: number, y: number, z: number, turn?: number, tilt?: number, light?: number][];
  /** Those that stay where they were last, as nobody who's shown is near any more. */
  still?: number[];
  /** Those that aren't there any more. */
  gone?: number[];
  hurt?: number[];
  dying?: number[];
  /** Which mobs in the lists aren't there any more, by their numbers there. */
  away?: number[];
  /** Which mobs in the lists are ones that are told of here: `n`, and the number there. */
  copy?: [n: number, id: number][];
}

interface Track extends Glide {
  dimension: number;
  /** Where it was told to be, in hundredths of a block: sums of these come out even. */
  cents: number[];
  /** Whether nothing more is said of it for now, so it stays there. */
  left: boolean;
}

/** How long what an earlier stream told of is still shown, in milliseconds, if the next one doesn't say otherwise. */
const HOLDS = 8000;

export class Live {
  /** Those in the dimension that's shown. */
  readonly all: Stood[] = [];
  private tracks = new Map<number, Track>();
  /** What the lists have of each of them, also once it's too far off to be drawn. */
  private readonly copies = new Map<number, number[]>();
  /** Which mobs of the lists aren't to be shown. */
  private readonly hidden = new Set<number>();
  /** What the last stream told of, until this one has something to tell. */
  private old: Track[] = [];
  private oldAt = 0;
  private readonly rhythm = new Rhythm(250);
  private stepped = 0;

  /** `stand` makes one ready to be drawn. */
  constructor(private readonly stand: (mob: Mob) => Stood) {}

  /** Whether a mob in a list is shown here instead, or isn't there any more, by its number there. */
  hides(id: number): boolean {
    return this.hidden.has(id);
  }

  near(x: number, z: number, reach: number): boolean {
    for (const t of this.tracks.values()) if (!t.left && Math.hypot(t.to.at[0] - x, t.to.at[2] - z) < reach) return true;
    return false;
  }

  take(told: Told, now = performance.now()) {
    if (this.old.length) this.forgetOld();
    for (const one of told.new ?? []) {
      const { n, dimension, dying, ...mob } = one;
      const had = this.tracks.get(n);
      const cents = mob.at.map((v) => Math.round(v * 100));
      if (had && had.dimension === dimension && Math.hypot(...had.to.at.map((v, k) => v - mob.at[k])) < 12) {
        const { turn, head, tilt } = had.stood.mob;
        had.stood.mob = { ...mob, turn, head, tilt };
        had.stood.changes = true;
        had.stood.tried = -1;
        had.cents = cents;
        had.left = false;
        onwards(had, { at: mob.at, turn: mob.turn, head: mob.head, tilt: mob.tilt }, now, this.rhythm.every);
      } else {
        this.tracks.set(n, { ...standing(this.stand(mob), now), dimension, cents, left: false });
      }
      if (dying) this.tracks.get(n)!.stood.died ??= now;
    }
    for (const [n, id] of told.copy ?? []) {
      this.copies.set(n, [...(this.copies.get(n) ?? []), id]);
      if (this.tracks.has(n)) this.hidden.add(id);
    }
    for (const id of told.away ?? []) this.hidden.add(id);
    for (const [n, x, y, z, turn, tilt, light] of told.go ?? []) {
      const t = this.tracks.get(n);
      if (!t) continue;
      t.cents = [t.cents[0] + x, t.cents[1] + y, t.cents[2] + z];
      const at = t.cents.map((v) => v / 100) as [number, number, number];
      onwards(t, { at, turn: turn ?? t.to.turn, head: turn ?? t.to.head, tilt: tilt ?? t.to.tilt }, now, this.rhythm.every);
      if (light !== undefined) t.stood.mob.light = light;
    }
    for (const n of told.hurt ?? []) this.each(n, (t) => (t.stood.hurt = now));
    for (const n of told.dying ?? []) this.each(n, (t) => (t.stood.died ??= now));
    for (const n of told.still ?? []) {
      this.each(n, (t) => {
        t.left = true;
        // One that had died is nowhere now.
        if (t.stood.died !== undefined) this.tracks.delete(n);
      });
    }
    for (const n of told.gone ?? []) {
      this.tracks.delete(n);
      // It was seen that it isn't there, so what the lists have of it is out of date, also if it was too far off to be drawn.
      for (const id of this.copies.get(n) ?? []) this.hidden.add(id);
      this.copies.delete(n);
    }
    this.rhythm.heard(now);
  }

  /** Another stream begins, or there's none. Nothing more is said of any of them, and they stay until the next has a word. */
  stop(now = performance.now()) {
    for (const t of this.tracks.values()) if (t.stood.died === undefined) this.old.push(t);
    this.tracks = new Map();
    this.oldAt = now;
  }

  /** Lets go of those that stay where they were and that nobody could see. Then what the lists have of them counts again. */
  clear(isFar: (dimension: number, x: number, z: number) => boolean) {
    for (const [n, t] of this.tracks) {
      if (!t.left || !isFar(t.dimension, t.to.at[0], t.to.at[2])) continue;
      this.tracks.delete(n);
      for (const id of this.copies.get(n) ?? []) this.hidden.delete(id);
    }
  }

  /** Moves all of them to where they are now. Says whether any that was in the last picture moves. */
  step(now: number, dimension: number): boolean {
    this.all.length = 0;
    let moving = false;
    const ticks = Math.min(20, Math.max(0.05, (now - this.stepped) / 50));
    if (this.old.length && now - this.oldAt > HOLDS) {
      this.forgetOld();
      moving = true;
    }
    for (const list of [this.tracks.values(), this.old]) {
      for (const t of list) {
        if (t.dimension !== dimension) continue;
        if (glide(t, now, ticks) && t.stood.seen) moving = true;
        this.all.push(t.stood);
      }
    }
    this.stepped = now;
    return moving;
  }

  private forgetOld() {
    this.old = [];
    this.copies.clear();
    this.hidden.clear();
  }

  private each(n: number, what: (t: Track) => void) {
    const t = this.tracks.get(n);
    if (t) what(t);
  }
}
