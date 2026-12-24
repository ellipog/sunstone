// The game's own models as the server read them from its jar (server/shapes.calx), and how their
// parts move. Everything here is in the game's model space: 16 to a block, y down.
import type { Json } from "../look";
import { type Mat4, multiply } from "../math";

export interface Part {
  name: string;
  /** The part it's in, by its place in the list, or -1. A part always comes after the one it's in. */
  in: number;
  at: [number, number, number];
  turn?: [number, number, number];
  scale?: [number, number, number];
  /** Each box: from x, y, z, across x, y, z, texture u, v, grown by x, y, z, mirrored, and which sides are there. */
  boxes?: number[][];
}

export interface Shape {
  size: [number, number];
  parts: Part[];
}

/** One of the models a mob is drawn with, standing still. */
export interface Draw {
  layer: string;
  texture: string;
  how: string;
  /** Where it's put, if it isn't as most are. */
  place?: number[];
}

/** Numbers in threes: a part, a channel, and what's added to it. */
type Moves = number[];
/** For each channel that changes in a loop: the part, the channel, and its value at each step. */
type Loop = number[][];

export interface Poses {
  stand: Moves;
  /** What a degree of the head's turn and tilt does, in 57ths, so it's about 1 for the head itself. */
  yaw?: Moves;
  pitch?: Moves;
  idle?: Loop;
  walk?: Loop;
  [stance: string]: Moves | Loop | undefined;
}

export interface MobShape {
  draws: Draw[];
  baby?: Draw[];
  /** Each model it may be drawn with, and which of the sets of poses it moves by. */
  models: Record<string, number>;
}

export interface Shapes {
  layers: Record<string, Shape>;
  mobs: Record<string, MobShape>;
  poses: Poses[];
}

/** How many ticks an idle loop lasts, and how far a walk's loop goes. */
export const IDLE_TICKS = 80;
export const WALK_LENGTH = 20 * 0.94314;

/** How a mob is standing or moving. */
export interface Stance {
  /** Which way of standing, in place of `stand`. */
  as?: string;
  /** How far its head is turned from its body, and tilted, in degrees. */
  yaw: number;
  pitch: number;
  /** Ticks, for the idle loop, or -1 to keep still. */
  idle: number;
  /** How far it has walked, and how fast, 0 to 1. */
  walked: number;
  speed: number;
  /** Turns, in degrees, that take the place of a part's own: an armor stand's. */
  turns?: Record<string, number[]>;
  /** Parts that aren't there. */
  hidden?: Set<string>;
  /** Parts moved by hand: a part's name and what's added to its channels. */
  moved?: [string, number, number][];
}

const CHANNELS = 10;
const HIDDEN = 9;

/**
 * What a table has under a name from the world. A mob or an item may be called `constructor`, which
 * every table seems to have.
 */
export const own = <T>(table: Record<string, T> | undefined, name: string): T | undefined => (table && Object.hasOwn(table, name) ? table[name] : undefined);

export const identity = (): Mat4 => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** A place, a turn in the game's order (z, y, then x), and a size, as one matrix. */
export function compose(x: number, y: number, z: number, rx: number, ry: number, rz: number, sx: number, sy: number, sz: number): Mat4 {
  const cx = Math.cos(rx), snx = Math.sin(rx);
  const cy = Math.cos(ry), sny = Math.sin(ry);
  const cz = Math.cos(rz), snz = Math.sin(rz);
  const m = new Float32Array(16);
  m[0] = cz * cy * sx;
  m[1] = snz * cy * sx;
  m[2] = -sny * sx;
  m[4] = (cz * sny * snx - snz * cx) * sy;
  m[5] = (snz * sny * snx + cz * cx) * sy;
  m[6] = cy * snx * sy;
  m[8] = (cz * sny * cx + snz * snx) * sz;
  m[9] = (snz * sny * cx - cz * snx) * sz;
  m[10] = cy * cx * sz;
  m[12] = x;
  m[13] = y;
  m[14] = z;
  m[15] = 1;
  return m;
}

export const move = (x: number, y: number, z: number) => compose(x, y, z, 0, 0, 0, 1, 1, 1);
export const grow = (x: number, y = x, z = x) => compose(0, 0, 0, 0, 0, 0, x, y, z);
const RAD = Math.PI / 180;
export const turnX = (degrees: number) => compose(0, 0, 0, degrees * RAD, 0, 0, 1, 1, 1);
export const turnY = (degrees: number) => compose(0, 0, 0, 0, degrees * RAD, 0, 1, 1, 1);
export const turnZ = (degrees: number) => compose(0, 0, 0, 0, 0, degrees * RAD, 1, 1, 1);
export const chain = (...all: Mat4[]): Mat4 => all.reduce((a, b) => multiply(a, b));

export function fromQuaternion([x, y, z, w]: number[]): Mat4 {
  const n = Math.hypot(x, y, z, w) || 1;
  [x, y, z, w] = [x / n, y / n, z / n, w / n];
  return new Float32Array([
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
    0, 0, 0, 1,
  ]);
}

/** Where a mob's model stands in the world when it faces south: turned right way up, feet on the ground. */
export const USUAL: Mat4 = new Float32Array([1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 1.501, 0, 1]);

function add(v: Float32Array, moves: Moves, by: number) {
  for (let i = 0; i < moves.length; i += 3) v[moves[i] * CHANNELS + moves[i + 1]] += moves[i + 2] * by;
}

function addLoop(v: Float32Array, loop: Loop, step: number, by: number) {
  for (const track of loop) {
    const count = track.length - 2;
    const s = ((step % count) + count) % count;
    const i = Math.floor(s);
    const a = track[2 + i];
    v[track[0] * CHANNELS + track[1]] += (a + (track[2 + ((i + 1) % count)] - a) * (s - i)) * by;
  }
}

/**
 * An arm's swing in the game, `share` of the way through it, for someone who looks `pitch` degrees down: what's added to
 * the channels of a player's parts.
 */
export function swinging(share: number, pitch: number): [string, number, number][] {
  const body = Math.sin(Math.sqrt(share) * Math.PI * 2) * 0.2;
  const half = Math.sin(share * Math.PI);
  const arm = Math.sin((1 - (1 - share) ** 4) * Math.PI) * 1.2 - half * (pitch * RAD - 0.7) * 0.75;
  const [out, ahead] = [5 - Math.cos(body) * 5, Math.sin(body) * 5];
  return [
    ["body", 4, body],
    ["right_arm", 0, out], ["right_arm", 2, ahead], ["right_arm", 3, -arm], ["right_arm", 4, body * 3], ["right_arm", 5, half * -0.4],
    ["left_arm", 0, -out], ["left_arm", 2, -ahead], ["left_arm", 3, body], ["left_arm", 4, body],
  ];
}

const scratch = new Float32Array(CHANNELS * 256);

/**
 * Works out where each part of a model is, in blocks, from the model's place: a matrix for each, one
 * after another in `out` from `at`. The place is in `from`, at `placed`, and may be in `out` too. A
 * hidden part is shrunk to nothing. Nothing new is made, since this runs for every mob that moves.
 */
export function pose(shape: Shape, poses: Poses | undefined, s: Stance, from: Float32Array, placed: number, out: Float32Array, at: number) {
  const v = scratch;
  const { parts } = shape;
  const count = parts.length;
  v.fill(0, 0, count * CHANNELS);
  for (let i = 0; i < count; i++) {
    const p = parts[i];
    const k = i * CHANNELS;
    v[k] = p.at[0];
    v[k + 1] = p.at[1];
    v[k + 2] = p.at[2];
    if (p.turn) {
      v[k + 3] = p.turn[0];
      v[k + 4] = p.turn[1];
      v[k + 5] = p.turn[2];
    }
    v[k + 6] = p.scale ? p.scale[0] : 1;
    v[k + 7] = p.scale ? p.scale[1] : 1;
    v[k + 8] = p.scale ? p.scale[2] : 1;
  }
  if (poses) {
    const base = (s.as && (poses[s.as] as Moves | undefined)) || poses.stand;
    add(v, base, 1);
    if (poses.yaw && s.yaw) add(v, poses.yaw, s.yaw * RAD);
    if (poses.pitch && s.pitch) add(v, poses.pitch, s.pitch * RAD);
    if (poses.idle && s.idle >= 0) addLoop(v, poses.idle, (s.idle / IDLE_TICKS) * (poses.idle[0].length - 2), 1);
    if (poses.walk && s.speed > 0) addLoop(v, poses.walk, (s.walked / WALK_LENGTH) * (poses.walk[0].length - 2), s.speed);
  }
  for (let i = 0; i < count; i++) {
    const p = parts[i];
    const k = i * CHANNELS;
    const turned = s.turns?.[p.name];
    if (turned) for (let a = 0; a < 3; a++) v[k + 3 + a] = turned[a] * RAD;
    if (s.moved) for (const [name, channel, by] of s.moved) if (name === p.name) v[k + channel] += by;
    // One that's been turned by hand is there: an armor stand's arms, which most stands haven't got.
    const gone = (!turned && v[k + HIDDEN] > 0.5) || (s.hidden !== undefined && s.hidden.has(p.name));
    const sx = gone ? 0 : v[k + 6];
    const sy = gone ? 0 : v[k + 7];
    const sz = gone ? 0 : v[k + 8];
    // The part's own matrix: its size, then its turn about x, y and z, then its place.
    const x = v[k] / 16, y = v[k + 1] / 16, z = v[k + 2] / 16;
    let a = sx, b = 0, c = 0, d = 0, e = sy, f = 0, g = 0, h = 0, j = sz;
    const rx = v[k + 3], ry = v[k + 4], rz = v[k + 5];
    if (rx !== 0 || ry !== 0 || rz !== 0) {
      const cx = Math.cos(rx), nx = Math.sin(rx), cy = Math.cos(ry), ny = Math.sin(ry), cz = Math.cos(rz), nz = Math.sin(rz);
      a = cz * cy * sx;
      b = nz * cy * sx;
      c = -ny * sx;
      d = (cz * ny * nx - nz * cx) * sy;
      e = (nz * ny * nx + cz * cx) * sy;
      f = cy * nx * sy;
      g = (cz * ny * cx + nz * nx) * sz;
      h = (nz * ny * cx - cz * nx) * sz;
      j = cy * cx * sz;
    }
    const m = p.in < 0 ? from : out;
    const q = p.in < 0 ? placed : at + p.in * 16;
    const o = at + i * 16;
    for (let r = 0; r < 3; r++) {
      const m0 = m[q + r], m1 = m[q + 4 + r], m2 = m[q + 8 + r];
      out[o + r] = m0 * a + m1 * b + m2 * c;
      out[o + 4 + r] = m0 * d + m1 * e + m2 * f;
      out[o + 8 + r] = m0 * g + m1 * h + m2 * j;
      out[o + 12 + r] = m0 * x + m1 * y + m2 * z + m[q + 12 + r];
    }
    out[o + 3] = out[o + 7] = out[o + 11] = 0;
    out[o + 15] = 1;
  }
}

/** What's drawn for a shape or a thing: its corners, with the part each goes with. */
export interface Solid {
  /**
   * For each corner: x, y, z, the way it faces x, y, z, u, v, the part, and the layer of the blocks'
   * textures it's on, or -1 when it's on the mobs' own sheet.
   */
  corners: Float32Array;
  indexes: Uint16Array;
  parts: number;
  /** The corners of a box around each part, in the part's own space. */
  bounds: Float32Array;
}

export const CORNER = 10;

/** Puts together what a solid is made of, a side at a time. */
export class Sides {
  private readonly out: number[] = [];
  private readonly index: number[] = [];
  private readonly boxes: number[];

  constructor(private readonly parts: number) {
    this.boxes = Array.from({ length: parts }, () => [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]).flat();
  }

  /** Four corners with their places on the texture, the part they go with, and the block texture they're on. */
  side(at: number[][], uv: number[][], part = 0, layer = -1) {
    const [a, b, c] = at;
    const p = [0, 1, 2].map((k) => b[k] - a[k]);
    const q = [0, 1, 2].map((k) => c[k] - b[k]);
    const n = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    const long = Math.hypot(...n) || 1;
    const first = this.out.length / CORNER;
    at.forEach((corner, i) => {
      this.out.push(...corner, n[0] / long, n[1] / long, n[2] / long, uv[i][0], uv[i][1], part, layer);
      for (let k = 0; k < 3; k++) {
        this.boxes[part * 6 + k] = Math.min(this.boxes[part * 6 + k], corner[k]);
        this.boxes[part * 6 + 3 + k] = Math.max(this.boxes[part * 6 + 3 + k], corner[k]);
      }
    });
    this.index.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }

  get empty() {
    return this.out.length === 0;
  }

  done(): Solid {
    return { corners: new Float32Array(this.out), indexes: new Uint16Array(this.index), parts: this.parts, bounds: new Float32Array(this.boxes) };
  }
}

/**
 * A model's boxes as the game cuts them: each side takes its part of a cross laid out from the
 * box's place on the texture. Places on the texture are 0 to 1 across the whole of it.
 */
export function solidOf(shape: Shape): Solid {
  const out = new Sides(shape.parts.length);
  shape.parts.forEach((part, index) => {
    for (const b of part.boxes ?? []) {
      const [fx, fy, fz, w, h, d, u, v, gx, gy, gz, mirrored, there, su = 1, sv = 1] = b;
      let x0 = (fx - gx) / 16;
      let x1 = (fx + w + gx) / 16;
      const y0 = (fy - gy) / 16;
      const y1 = (fy + h + gy) / 16;
      const z0 = (fz - gz) / 16;
      const z1 = (fz + d + gz) / 16;
      if (mirrored) [x0, x1] = [x1, x0];
      const U = shape.size[0] * su;
      const V = shape.size[1] * sv;
      const us = [u, u + d, u + d + w, u + d + w + w, u + d + w + d, u + d + w + d + w].map((n) => n / U);
      const vs = [v, v + d, v + d + h].map((n) => n / V);
      const side = (bit: number, at: number[][], ua: number, va: number, ub: number, vb: number) => {
        if (!((there >> bit) & 1)) return;
        const uv = [[ub, va], [ua, va], [ua, vb], [ub, vb]];
        // Mirrored, the corners go round the other way.
        out.side(mirrored ? at.reverse() : at, mirrored ? uv.reverse() : uv, index);
      };
      side(0, [[x1, y0, z1], [x0, y0, z1], [x0, y0, z0], [x1, y0, z0]], us[1], vs[0], us[2], vs[1]);
      side(1, [[x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]], us[2], vs[1], us[3], vs[0]);
      side(4, [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], us[0], vs[1], us[1], vs[2]);
      side(2, [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], us[1], vs[1], us[2], vs[2]);
      side(5, [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], us[2], vs[1], us[4], vs[2]);
      side(3, [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], us[4], vs[1], us[5], vs[2]);
    }
  });
  return out.done();
}

/** What `/entities` gives. */
export interface Mob {
  id: number;
  type: string;
  at: [number, number, number];
  turn: number;
  head: number;
  tilt: number;
  baby: boolean;
  /** How big it is next to others of its kind, if it isn't as big. */
  scale?: number;
  /** Its sky light in the four high bits, and its lamp light in the four low ones. */
  light?: number;
  name?: string;
  look?: Json;
  /** Whether it's a player whom others aren't told of. */
  hidden?: boolean;
}
