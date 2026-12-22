// Finds the squares of tiles that lie wholly behind nearer hills. Going outwards from the eye, solid
// ground raises the slope under which nothing can be seen, for the ways it covers whole. A square whose
// highest block is under that all the way across can't have a pixel on the screen. What's deep inside isn't
// sent, so a look under a ledge can go on through ground that seems solid. A few pixels there may change.
import { SQUARES } from "./layout";

/** How many ways round the eye the skyline is kept for. */
const WAYS = 1024;
const ROUND = Math.PI * 2;
/** How many blocks further each step of distance is. Squares are taken in steps, from near to far. */
const STEP = 8;

export class Skyline {
  private readonly slopes = new Float32Array(WAYS);
  /** The squares added so far: of which tile and which of its squares, and what's below for each. */
  private count = 0;
  private owner = new Int32Array(1024);
  // How near and far it is, which ways it covers, how high its top is, and its ground, all from the eye.
  private data = new Float32Array(1024 * 6);
  private next = new Int32Array(1024);
  private later = new Int32Array(1024);
  // The first of the squares at each step of distance, by how near they are and by how far they reach.
  private byNear = new Int32Array(512);
  private byFar = new Int32Array(512);

  start() {
    this.count = 0;
    this.byNear.fill(-1);
    this.byFar.fill(-1);
  }

  /**
   * A square from `x`, `z` and `size` blocks wide, with its `top` and how high its `ground` stands
   * everywhere in it, or -Infinity. All are from the eye.
   */
  add(owner: number, x: number, z: number, size: number, top: number, ground: number) {
    const [x1, z1] = [x + size, z + size];
    // Around the eye itself, nothing is behind anything.
    if (x <= 1 && x1 >= -1 && z <= 1 && z1 >= -1) return;
    const n = this.count++;
    if (n === this.owner.length) this.more();
    const near = Math.hypot(x > 0 ? x : x1 < 0 ? x1 : 0, z > 0 ? z : z1 < 0 ? z1 : 0);
    const far = Math.hypot(Math.max(-x, x1), Math.max(-z, z1));
    // The two corners at its edges, as the eye sees it, going round the same way.
    const [ax, az] = [z > 0 ? x1 : z1 < 0 ? x : x > 0 ? x : x1, x > 0 ? z : x1 < 0 ? z1 : z > 0 ? z : z1];
    const [bx, bz] = [z > 0 ? x : z1 < 0 ? x1 : x > 0 ? x : x1, x > 0 ? z1 : x1 < 0 ? z : z > 0 ? z : z1];
    const from = Math.atan2(az, ax);
    let to = Math.atan2(bz, bx);
    if (to < from) to += ROUND;
    const w = n * 6;
    const { data } = this;
    this.owner[n] = owner;
    data[w] = near;
    data[w + 1] = far;
    data[w + 2] = ((from + Math.PI) * WAYS) / ROUND;
    data[w + 3] = ((to + Math.PI) * WAYS) / ROUND;
    // The slope up to its top at its steepest, and that of its ground at its least.
    data[w + 4] = top / (top > 0 ? Math.max(1, near) : far);
    data[w + 5] = ground === -Infinity ? ground : ground / (ground > 0 ? far : Math.max(1, near));
    const step = Math.min(this.byNear.length - 1, Math.floor(near / STEP));
    this.next[n] = this.byNear[step];
    this.byNear[step] = n;
    if (ground === -Infinity) return;
    // It counts from the first step that lies wholly behind it.
    const past = Math.ceil(far / STEP);
    if (past >= this.byFar.length) return;
    this.later[n] = this.byFar[past];
    this.byFar[past] = n;
  }

  /** Calls `hide` for each square that's behind the ground before it. */
  find(hide: (owner: number) => void) {
    const { slopes, data, byNear, byFar, next, later } = this;
    slopes.fill(-Infinity);
    for (let step = 0; step < byNear.length; step++) {
      for (let g = byFar[step]; g >= 0; g = later[g]) {
        const slope = data[g * 6 + 5];
        // Only the ways it covers whole.
        const end = Math.floor(data[g * 6 + 3]);
        for (let i = Math.ceil(data[g * 6 + 2]); i < end; i++) {
          const way = i & (WAYS - 1);
          if (slope > slopes[way]) slopes[way] = slope;
        }
      }
      for (let n = byNear[step]; n >= 0; n = next[n]) {
        const slope = data[n * 6 + 4];
        const end = Math.floor(data[n * 6 + 3]);
        let i = Math.floor(data[n * 6 + 2]);
        while (i <= end && slope < slopes[i & (WAYS - 1)]) i++;
        if (i > end) hide(this.owner[n]);
      }
    }
  }

  private more() {
    const wider = <T extends Int32Array | Float32Array>(old: T, made: T): T => {
      made.set(old);
      return made;
    };
    const n = this.owner.length * 2;
    this.owner = wider(this.owner, new Int32Array(n));
    this.data = wider(this.data, new Float32Array(n * 6));
    this.next = wider(this.next, new Int32Array(n));
    this.later = wider(this.later, new Int32Array(n));
  }
}

/** A tile that may stand before others, or be behind them. */
export interface Ground {
  /** Where it starts, from the eye, and how many blocks a cell is wide. */
  x: number;
  y: number;
  z: number;
  cell: number;
  /** How high each square's ground stands with nothing hollow in it, in the world, or -Infinity. */
  solid: Float32Array;
}

/** The size of one of a tile's squares, in blocks. */
export const sizeOf = (cell: number) => (64 / Math.sqrt(SQUARES)) * cell;
