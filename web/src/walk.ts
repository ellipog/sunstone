// Someone who walks about in the world, as fast and as high as a player of the game: they're stopped by
// what stops a player, step up on slabs and stairs, jump, swim, climb and fly.
//
// Only what's near open sky is ever sent, so in a cave there's a place past which nobody's been told
// what's there. A walker can't go on from it, or they'd see the world from its hollow side.
import { FLUID, SOLID } from "./look";
import { clamp, type Vec3 } from "./math";
import type { Blocks } from "./ready";

/** A box in a cell: its low corner, then its high one. */
export type Box = readonly [number, number, number, number, number, number];

/** What a walker must know of the world. */
export interface Ground {
  boxes(x: number, y: number, z: number): readonly Box[];
  /** What's in a cell besides boxes: what to swim in, or to climb. */
  within(x: number, y: number, z: number): "water" | "lava" | "climb" | null;
  /** Whether the map knows what's around a cell, so that someone can look about from there. */
  known(x: number, y: number, z: number): boolean;
}

export interface Wish {
  /** From -1 to 1, by the way they look. */
  ahead: number;
  right: number;
  up: boolean;
  down: boolean;
  run: boolean;
  /** Whether they jump by themselves where a block is in the way, as they do on a phone. */
  hops: boolean;
}

// Metres and seconds, as the game's own ticks come out.
const HALF = 0.3;
const TALL = 1.8;
const LOW = 1.5;
const EYES = 1.62;
const LOW_EYES = 1.27;
const WALK = 4.317;
const RUN = 5.612;
const SNEAK = 1.31;
const SWIM = 2.6;
const FLY = 10.9;
const PULL = 32;
const JUMP = 8.95;
const STEP = 0.6;
const CLIMB = 2.6;
/** How much bigger than what it stands on something's box is counted, so nobody's caught on a seam. */
const HAIR = 1e-4;

export class Walker {
  /** The middle of their feet. */
  at: Vec3;
  turn: number;
  tilt: number;
  flying = false;
  /** How fast they fly, next to how fast a player does. */
  pace = 1;
  /** Called when they come to where the map ends. */
  onend?: () => void;

  private readonly speed: Vec3 = [0, 0, 0];
  private stands = false;
  private low = false;
  private eyes = EYES;
  /** How far the eye still is from where it should be after a step up or down. */
  private behind = 0;
  private gone = 0;
  private sway = 0;
  private safe: Vec3;

  constructor(private readonly ground: Ground, at: Vec3, turn: number, tilt: number) {
    this.at = [...at];
    this.safe = [...at];
    this.turn = turn;
    this.tilt = tilt;
  }

  /** Where the eye is. `calm` leaves out how it bobs along. */
  eye(calm: boolean): Vec3 {
    const bob = calm ? 0 : Math.sin(this.gone * 2.1) * 0.035 * this.sway;
    return [this.at[0], this.at[1] + this.eyes + this.behind + bob, this.at[2]];
  }

  get running(): boolean {
    return Math.hypot(this.speed[0], this.speed[2]) > WALK * 1.12;
  }

  get onGround(): boolean {
    return this.stands;
  }

  /** Lets go of all speed, as when they're put somewhere. */
  stop() {
    this.speed.fill(0);
  }

  /** Goes on by so many seconds. Says whether anything about them changed. */
  go(seconds: number, wish: Wish): boolean {
    const before = [...this.at, this.eyes, this.behind, this.sway];
    // Short steps, so nobody goes through anything however long a frame took.
    const n = Math.max(1, Math.ceil(clamp(seconds, 0, 0.1) * 120));
    for (let i = 0; i < n; i++) this.step(clamp(seconds, 0, 0.1) / n, wish);
    const now = [...this.at, this.eyes, this.behind, this.sway];
    return now.some((v, i) => Math.abs(v - before[i]) > 1e-5);
  }

  private step(t: number, wish: Wish) {
    const { speed, ground } = this;
    const cell = this.at.map(Math.floor);
    const feet = ground.within(cell[0], Math.floor(this.at[1] + 0.1), cell[2]);
    const chest = ground.within(cell[0], Math.floor(this.at[1] + 0.9), cell[2]);
    const wet = feet === "water" || feet === "lava" || chest === "water" || chest === "lava";
    const climbs = !this.flying && (feet === "climb" || chest === "climb");

    this.low = wish.down && !this.flying && !wet;
    // Nobody stands up into a ceiling.
    if (!this.low && this.stands && this.hits(this.at, TALL)) this.low = true;

    const long = Math.hypot(wish.ahead, wish.right);
    const share = Math.min(1, long);
    const most = this.flying ? FLY * this.pace * (wish.run ? 2 : 1) : wet ? SWIM * (wish.run ? 1.7 : 1) : this.low ? SNEAK : wish.run && wish.ahead > 0 ? RUN : WALK;
    const [s, c] = [Math.sin(this.turn), Math.cos(this.turn)];
    const [ahead, right] = long ? [(wish.ahead / long) * share * most, (wish.right / long) * share * most] : [0, 0];
    const grip = this.flying ? 7 : wet ? 5 : this.stands ? 16 : 3.5;
    const ease = 1 - Math.exp(-grip * t);
    speed[0] += (s * ahead + c * right - speed[0]) * ease;
    speed[2] += (-c * ahead + s * right - speed[2]) * ease;

    if (this.flying) speed[1] += (((wish.up ? 1 : 0) - (wish.down ? 1 : 0)) * FLY * 0.75 * this.pace * (wish.run ? 1.6 : 1) - speed[1]) * (1 - Math.exp(-9 * t));
    else if (wet) speed[1] += ((wish.up ? 3.4 : wish.down ? -3.4 : -0.7) - speed[1]) * (1 - Math.exp(-5 * t));
    else if (climbs) speed[1] = wish.up || wish.ahead > 0.1 ? CLIMB : wish.down ? 0 : Math.max(speed[1] - PULL * t, -3);
    else {
      if (wish.up && this.stands) {
        speed[1] = JUMP;
        this.stands = false;
      }
      speed[1] = Math.max(speed[1] - PULL * t, -78);
    }
    this.move(speed[0] * t, speed[1] * t, speed[2] * t, wish, wet);

    this.eyes += ((this.low ? LOW_EYES : EYES) - this.eyes) * (1 - Math.exp(-18 * t));
    this.behind *= Math.exp(-16 * t);
    if (Math.abs(this.behind) < 0.001) this.behind = 0;
    const pace = Math.hypot(speed[0], speed[2]);
    const steps = this.stands && !this.flying && !wet ? clamp(pace / WALK, 0, 1.2) : 0;
    this.gone += pace * t;
    this.sway += (steps - this.sway) * (1 - Math.exp(-10 * t));
    if (this.sway < 0.002) this.sway = 0;
    for (const k of [0, 2]) if (Math.abs(speed[k]) < 0.004) speed[k] = 0;
  }

  private move(dx: number, dy: number, dz: number, wish: Wish, wet: boolean) {
    const { speed } = this;
    const was: Vec3 = [...this.at];
    const stood = this.stands;
    const high = this.low ? LOW : TALL;

    const fell = this.slide(this.at, 1, dy, high);
    this.stands = dy < 0 && fell !== dy;
    if (fell !== dy) speed[1] = 0;
    // Someone who creeps doesn't walk over an edge.
    if (this.low && stood) {
      while (dx && !this.hits([this.at[0] + dx, this.at[1] - STEP, this.at[2]], high)) dx = Math.abs(dx) < 0.01 ? 0 : dx - Math.sign(dx) * 0.01;
      while (dz && !this.hits([this.at[0], this.at[1] - STEP, this.at[2] + dz], high)) dz = Math.abs(dz) < 0.01 ? 0 : dz - Math.sign(dz) * 0.01;
    }
    const from: Vec3 = [...this.at];
    const mx = this.slide(this.at, 0, dx, high);
    const mz = this.slide(this.at, 2, dz, high);
    if (mx !== dx || mz !== dz) {
      // Something's in the way: is it low enough to step up on?
      const up: Vec3 = [...from];
      const rise = this.stands || stood || wet ? this.slide(up, 1, STEP, high) : 0;
      if (rise > 0) {
        const ux = this.slide(up, 0, dx, high);
        const uz = this.slide(up, 2, dz, high);
        this.slide(up, 1, -rise, high);
        if (ux * ux + uz * uz > mx * mx + mz * mz + 1e-9) {
          this.behind = clamp(this.behind - (up[1] - this.at[1]), -1, 1);
          this.at = up;
          if (up[1] > from[1]) speed[1] = Math.max(0, speed[1]);
          this.stands = true;
        }
      }
      const stuck = Math.hypot(this.at[0] - from[0], this.at[2] - from[2]) < Math.hypot(dx, dz) * 0.5;
      if (stuck && this.stands && wish.hops && wish.ahead > 0.3 && !this.flying) {
        // A block that can be jumped on, with room over it.
        const over: Vec3 = [from[0] + Math.sign(dx) * Math.min(0.4, Math.abs(dx) * 40), from[1] + 1.05, from[2] + Math.sign(dz) * Math.min(0.4, Math.abs(dz) * 40)];
        if (!this.hits(over, high) && !this.hits([from[0], from[1] + 1.05, from[2]], high)) {
          speed[1] = JUMP;
          this.stands = false;
        }
      }
      if (Math.abs(this.at[0] - from[0]) < Math.abs(dx) * 0.5) speed[0] = 0;
      if (Math.abs(this.at[2] - from[2]) < Math.abs(dz) * 0.5) speed[2] = 0;
    } else if (stood && !this.stands && speed[1] <= 0 && !this.flying && !wet) {
      // Down a stair the feet stay on it.
      const down: Vec3 = [...this.at];
      const sunk = this.slide(down, 1, -STEP, high);
      if (sunk > -STEP) {
        this.behind = clamp(this.behind - sunk, -1, 1);
        this.at = down;
        this.stands = true;
        speed[1] = 0;
      }
    }

    // Where the map ends, they stay where they were, and don't fall either.
    const head = [Math.floor(this.at[0]), Math.floor(this.at[1] + this.eyes), Math.floor(this.at[2])] as const;
    const old = [Math.floor(was[0]), Math.floor(was[1] + this.eyes), Math.floor(was[2])];
    if (head.some((v, k) => v !== old[k]) && !this.ground.known(...head)) {
      this.at = was;
      speed.fill(0);
      this.stands = true;
      this.onend?.();
    } else if (this.stands) this.safe = [...this.at];
  }

  /** Puts them back where they last stood, as when they fall out of the world. */
  back() {
    this.at = [...this.safe];
    this.stop();
    this.flying = true;
  }

  // Moves a place along one axis until something's in the way, and says how far it came.
  private slide(at: Vec3, axis: 0 | 1 | 2, by: number, high: number): number {
    if (!by) return 0;
    const low: Vec3 = [at[0] - HALF, at[1], at[2] - HALF];
    const top: Vec3 = [at[0] + HALF, at[1] + high, at[2] + HALF];
    const from: Vec3 = [...low];
    const to: Vec3 = [...top];
    if (by > 0) to[axis] += by;
    else from[axis] += by;
    const [b, c] = axis === 0 ? [1, 2] : axis === 1 ? [0, 2] : [0, 1];
    let left = by;
    this.each(from, to, (box, cell) => {
      if (cell[b] + box[b] >= top[b] - HAIR || cell[b] + box[b + 3] <= low[b] + HAIR || cell[c] + box[c] >= top[c] - HAIR || cell[c] + box[c + 3] <= low[c] + HAIR) return;
      if (by > 0 && cell[axis] + box[axis] >= top[axis] - HAIR) left = Math.min(left, Math.max(0, cell[axis] + box[axis] - top[axis]));
      if (by < 0 && cell[axis] + box[axis + 3] <= low[axis] + HAIR) left = Math.max(left, Math.min(0, cell[axis] + box[axis + 3] - low[axis]));
    });
    at[axis] += left;
    return left;
  }

  /** Whether someone so tall at a place would be in something. */
  hits(at: Vec3, high = TALL): boolean {
    let any = false;
    const low: Vec3 = [at[0] - HALF + HAIR, at[1] + HAIR, at[2] - HALF + HAIR];
    const top: Vec3 = [at[0] + HALF - HAIR, at[1] + high - HAIR, at[2] + HALF - HAIR];
    this.each(low, top, (box, cell) => {
      any ||= [0, 1, 2].every((k) => cell[k] + box[k] < top[k] && cell[k] + box[k + 3] > low[k]);
    });
    return any;
  }

  // Every box in some cells. A fence stands higher than its own, so the cells below count too.
  private each(low: Vec3, top: Vec3, use: (box: Box, cell: Vec3) => void) {
    const cell: Vec3 = [0, 0, 0];
    for (cell[1] = Math.floor(low[1]) - 1; cell[1] <= Math.floor(top[1]); cell[1]++) {
      for (cell[2] = Math.floor(low[2]); cell[2] <= Math.floor(top[2]); cell[2]++) {
        for (cell[0] = Math.floor(low[0]); cell[0] <= Math.floor(top[0]); cell[0]++) {
          for (const box of this.ground.boxes(...cell)) use(box, cell);
        }
      }
    }
  }
}

const WHOLE: readonly Box[] = [[0, 0, 0, 1, 1, 1]];
const NONE: readonly Box[] = [];
/** What a player walks through, or opens without a thought. */
const THROUGH = /(^|_)(door|gate|sign|torch|button|banner|rail|plate|hook|tripwire|lever|fire|vines?|plant|fan|coral|portal|cobweb|sapling|wire|frame|light|rod|chain|candle|lichen|clump|roots|litter|petals|wildflowers)$/;
const CLIMBED = /(^|:)(ladder|scaffolding|vine|weeping_vines(_plant)?|twisting_vines(_plant)?|cave_vines(_plant)?)$/;
/** How many steps from open sky a place may be for the map to know all that's around it. Blocks are sent up to 12. */
const FAR = 11;
const WIDE = FAR * 2 + 1;

/** What the map must tell of its blocks. */
export interface Told {
  /** The state of a block, 0 for none, or `null` where single blocks aren't in. */
  blockAt(x: number, y: number, z: number): number | null;
  /** How high the topmost block of a column is, or `null` where there's none. */
  ground(x: number, z: number): number | null;
  /** Whether there's anything in a column that's known: not where the game has made none, nor in plain rock. */
  opens(x: number, z: number): boolean;
  /** Whether it has a roof, so there's no open sky to count from. */
  readonly covered: boolean;
}

/** The blocks of the map as a walker meets them. */
export class Blocked implements Ground {
  private readonly shapes = new Map<number, readonly Box[]>();
  private readonly seen = new Uint8Array(WIDE ** 3);

  constructor(private readonly map: Told, private readonly blocks: Blocks) {}

  boxes(x: number, y: number, z: number): readonly Box[] {
    const id = this.map.blockAt(x, y, z);
    if (id === null) {
      // Until the blocks are in, the land's as high as from far off.
      const h = this.map.ground(x, z);
      return h !== null && y <= h ? WHOLE : NONE;
    }
    return id === 0 ? NONE : this.shapeOf(id);
  }

  within(x: number, y: number, z: number): "water" | "lava" | "climb" | null {
    const id = this.map.blockAt(x, y, z);
    if (!id) return null;
    const { name, props } = this.blocks.get(id);
    if (name === "minecraft:lava") return "lava";
    if ((this.blocks.flags[id] ?? 0) & FLUID || props.waterlogged === "true") return "water";
    return CLIMBED.test(name) ? "climb" : null;
  }

  /** What stops someone at a block, from the shape it's drawn with: all that's under each of its tops. */
  shapeOf(id: number): readonly Box[] {
    let out = this.shapes.get(id);
    if (out) return out;
    const { name } = this.blocks.get(id);
    const flags = this.blocks.flags[id] ?? 0;
    if (flags & SOLID) out = WHOLE;
    else if (flags & FLUID || THROUGH.test(name)) out = NONE;
    else {
      const quads = this.blocks.bake(id)[0] ?? [];
      let low = 1;
      for (const q of quads) for (let i = 1; i < 12; i += 3) low = Math.min(low, q.at[i]);
      const boxes: Box[] = [];
      for (const q of quads) {
        const y = q.at[1];
        if (q.dir !== 1 || [4, 7, 10].some((i) => Math.abs(q.at[i] - y) > 0.01)) continue;
        const xs = [0, 3, 6, 9].map((i) => q.at[i]);
        const zs = [2, 5, 8, 11].map((i) => q.at[i]);
        const box: Box = [Math.max(0, Math.min(...xs)), Math.max(0, low), Math.max(0, Math.min(...zs)), Math.min(1, Math.max(...xs)), /(_fence|_wall)$/.test(name) ? 1.5 : y, Math.min(1, Math.max(...zs))];
        // A stalk or a stick doesn't stop anyone, and what's as flat as a carpet of dust doesn't lift them.
        if (Math.max(box[3] - box[0], box[5] - box[2]) > 0.2 && box[4] - box[1] > 0.02) boxes.push(box);
      }
      out = boxes.length ? boxes : NONE;
    }
    this.shapes.set(id, out);
    return out;
  }

  private shut(id: number): boolean {
    if ((this.blocks.flags[id] ?? 0) & SOLID) return true;
    const { name, props } = this.blocks.get(id);
    return /door$/.test(name) && props.open === "false";
  }

  // Goes outwards from a cell through what can be seen through, as the server does from the sky, until
  // it finds a place under open sky or has gone as far as blocks are sent.
  known(x: number, y: number, z: number): boolean {
    const { map, seen } = this;
    if (!map.opens(x, z)) return false;
    const top = map.ground(x, z);
    if (top === null || y > top || map.covered || map.blockAt(x, y, z) === null) return true;
    seen.fill(0);
    let edge: Vec3[] = [[x, y, z]];
    seen[((FAR * WIDE + FAR) * WIDE) + FAR] = 1;
    for (let step = 0; step < FAR; step++) {
      const next: Vec3[] = [];
      for (const [cx, cy, cz] of edge) {
        for (const [dx, dy, dz] of WAYS) {
          const [nx, ny, nz] = [cx + dx, cy + dy, cz + dz];
          const at = ((ny - y + FAR) * WIDE + (nz - z + FAR)) * WIDE + (nx - x + FAR);
          if (seen[at]) continue;
          seen[at] = 1;
          const id = map.blockAt(nx, ny, nz);
          if (id === null) return true;
          if (id && this.shut(id)) continue;
          const h = map.ground(nx, nz);
          if (h === null || ny > h) return true;
          next.push([nx, ny, nz]);
        }
      }
      edge = next;
    }
    return false;
  }
}

const WAYS = [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0]] as const;
