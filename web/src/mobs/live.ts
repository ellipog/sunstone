// The mobs near players, which move as they do in the game. The server says what has changed since the last time: which are
// new, how far each has gone, and which it says no more of. It alone knows which may be shown: see docs/calcite.md. All
// others stand where the last save has them, and come with their tiles.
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
  /** Where a mob was at the last save that's known to be elsewhere now. */
  away?: [number, number, number][];
}

interface Track extends Glide {
  dimension: number;
  /** Where it was told to be, in hundredths of a block: sums of these come out even. */
  cents: number[];
}

export class Live {
  /** Those in the dimension that's shown. */
  readonly all: Stood[] = [];
  private readonly tracks = new Map<number, Track>();
  private readonly ids = new Set<number>();
  private readonly rhythm = new Rhythm(250);
  private stepped = 0;

  /** `stand` makes one ready to be drawn, and `leave` gets those that stay where they are from now on. */
  constructor(private readonly stand: (mob: Mob) => Stood, private readonly leave: (stood: Stood, dimension: number) => void) {}

  /** Whether one is live, by its own number, which it has in the lists of tiles too. */
  has(id: number): boolean {
    return this.ids.has(id);
  }

  near(x: number, z: number, reach: number): boolean {
    for (const t of this.tracks.values()) if (Math.hypot(t.to.at[0] - x, t.to.at[2] - z) < reach) return true;
    return false;
  }

  take(told: Told, now = performance.now()) {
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
        onwards(had, { at: mob.at, turn: mob.turn, head: mob.head, tilt: mob.tilt }, now, this.rhythm.every);
      } else {
        if (had) this.ids.delete(had.stood.mob.id);
        this.tracks.set(n, { ...standing(this.stand(mob), now), dimension, cents });
      }
      this.ids.add(mob.id);
      if (dying) this.tracks.get(n)!.stood.died ??= now;
    }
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
    for (const n of told.still ?? []) this.each(n, (t) => this.stay(n, t));
    for (const n of told.gone ?? []) {
      this.each(n, (t) => {
        this.ids.delete(t.stood.mob.id);
        this.tracks.delete(n);
      });
    }
    this.rhythm.heard(now);
  }

  /** Nothing more is said of any of them, so they stay where they are. */
  stop() {
    for (const [n, t] of [...this.tracks]) this.stay(n, t);
  }

  /** Moves all of them to where they are now. Says whether any that was in the last picture moves. */
  step(now: number, dimension: number): boolean {
    this.all.length = 0;
    let moving = false;
    const ticks = Math.min(20, Math.max(0.05, (now - this.stepped) / 50));
    for (const t of this.tracks.values()) {
      if (t.dimension !== dimension) continue;
      if (glide(t, now, ticks) && t.stood.seen) moving = true;
      this.all.push(t.stood);
    }
    this.stepped = now;
    return moving;
  }

  private each(n: number, what: (t: Track) => void) {
    const t = this.tracks.get(n);
    if (t) what(t);
  }

  private stay(n: number, t: Track) {
    this.tracks.delete(n);
    const { stood } = t;
    this.ids.delete(stood.mob.id);
    // One that had died is nowhere now, and the others are where they were told to be last.
    if (stood.died !== undefined) return;
    stood.at = [...t.to.at];
    stood.mob = { ...stood.mob, at: [...t.to.at], turn: t.to.turn, head: t.to.head, tilt: t.to.tilt };
    stood.turn = t.to.turn;
    stood.speed = 0;
    stood.hurt = undefined;
    this.leave(stood, t.dimension);
  }
}
