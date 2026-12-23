// The shapes of things as they're seen, for clicking them and for the line round what was clicked: a slab is half a
// block, a fence is thin, and grass is as high as its blades. They come from the models that are drawn, less what's
// see-through along the edges of their textures.
import type { Vec3 } from "./math";
import { pick, shift, SINKS, SWAY } from "./mesh";
import { OPAQUE, SOLID } from "./look";
import type { Blocks } from "./ready";

/** Four corners, x, y and z each. */
export type Side = Float32Array | number[];

/** Where a thing is, and its sides in the world. It has none when it's too far off to have a shape. */
export interface Outline {
  at: Vec3;
  sides: Side[];
}

/** Part of a texture, from its left and top to its right and bottom, 0 to 1 each. */
export type Part = [number, number, number, number];

/** The smallest part of a texture that has all there is to see of it, and whether nothing in it is see-through. */
export interface Seen {
  part: Part;
  whole: boolean;
}

/** What there is to see in a part of a texture, or `null` if it's all see-through. */
export function seenIn(data: ArrayLike<number>, wide: number, high: number, part: Part = [0, 0, 1, 1]): Seen | null {
  // A texture may be gone through backwards, and its edges may be a hair off.
  const [x0, x1] = [Math.min(part[0], part[2]), Math.max(part[0], part[2])].map((v) => v * wide);
  const [y0, y1] = [Math.min(part[1], part[3]), Math.max(part[1], part[3])].map((v) => v * high);
  const [left, top] = [Math.max(0, Math.floor(x0 + 0.01)), Math.max(0, Math.floor(y0 + 0.01))];
  const [right, foot] = [Math.min(wide, Math.max(left + 1, Math.ceil(x1 - 0.01))), Math.min(high, Math.max(top + 1, Math.ceil(y1 - 0.01)))];
  let [a, b, c, d] = [Infinity, Infinity, -Infinity, -Infinity];
  let whole = true;
  for (let y = top; y < foot; y++) {
    for (let x = left; x < right; x++) {
      if (data[(y * wide + x) * 4 + 3] < 26) {
        whole = false;
        continue;
      }
      a = Math.min(a, x);
      b = Math.min(b, y);
      c = Math.max(c, x + 1);
      d = Math.max(d, y + 1);
    }
  }
  if (a > c) return null;
  return { part: [Math.max(a, x0) / wide, Math.max(b, y0) / high, Math.min(c, x1) / wide, Math.min(d, y1) / high], whole };
}

/** The part of a side that a part of its texture is on. `uv` has where on the texture its corners are, 0 to 1. */
export function cutTo(at: Side, uv: ArrayLike<number>, part: Part): Side {
  // Along two of its edges the texture goes one way each, whichever way it's turned.
  const [ax, ay, bx, by] = [uv[2] - uv[0], uv[3] - uv[1], uv[6] - uv[0], uv[7] - uv[1]];
  const det = ax * by - ay * bx;
  if (Math.abs(det) < 1e-9) return at;
  let [s0, t0, s1, t1] = [1, 1, 0, 0];
  for (const [u, v] of [[part[0], part[1]], [part[2], part[3]]]) {
    const [x, y] = [u - uv[0], v - uv[1]];
    const s = (x * by - y * bx) / det;
    const t = (ax * y - ay * x) / det;
    s0 = Math.min(s0, s);
    s1 = Math.max(s1, s);
    t0 = Math.min(t0, t);
    t1 = Math.max(t1, t);
  }
  s0 = Math.max(0, s0);
  t0 = Math.max(0, t0);
  s1 = Math.min(1, s1);
  t1 = Math.min(1, t1);
  const out: number[] = [];
  for (const [s, t] of [[s0, t0], [s1, t0], [s1, t1], [s0, t1]]) {
    for (let k = 0; k < 3; k++) out.push(at[k] + (at[3 + k] - at[k]) * s + (at[9 + k] - at[k]) * t);
  }
  return out;
}

/** How far along a ray it meets a side, or Infinity if it doesn't. */
export function meets(side: Side, from: Vec3, ray: Vec3): number {
  let best = Infinity;
  for (const [i, j] of [[3, 6], [6, 9]]) {
    const e = [side[i] - side[0], side[i + 1] - side[1], side[i + 2] - side[2]];
    const f = [side[j] - side[0], side[j + 1] - side[1], side[j + 2] - side[2]];
    const p = [ray[1] * f[2] - ray[2] * f[1], ray[2] * f[0] - ray[0] * f[2], ray[0] * f[1] - ray[1] * f[0]];
    const det = e[0] * p[0] + e[1] * p[1] + e[2] * p[2];
    if (Math.abs(det) < 1e-9) continue;
    const o = [from[0] - side[0], from[1] - side[1], from[2] - side[2]];
    const u = (o[0] * p[0] + o[1] * p[1] + o[2] * p[2]) / det;
    const q = [o[1] * e[2] - o[2] * e[1], o[2] * e[0] - o[0] * e[2], o[0] * e[1] - o[1] * e[0]];
    const v = (ray[0] * q[0] + ray[1] * q[1] + ray[2] * q[2]) / det;
    const t = (f[0] * q[0] + f[1] * q[1] + f[2] * q[2]) / det;
    if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6 && t >= 0) best = Math.min(best, t);
  }
  return best;
}

/** How far along a ray it comes into a box, or Infinity if it never does. */
export function enters(low: ArrayLike<number>, high: ArrayLike<number>, from: ArrayLike<number>, ray: ArrayLike<number>, slack = 0): number {
  let near = 0;
  let far = Infinity;
  for (let k = 0; k < 3; k++) {
    const a = (low[k] - slack - from[k]) / (ray[k] || 1e-9);
    const b = (high[k] + slack - from[k]) / (ray[k] || 1e-9);
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
  }
  return near <= far ? near : Infinity;
}

/** The six sides of a box. */
export function boxOf(low: ArrayLike<number>, high: ArrayLike<number>): Side[] {
  const p = [low, high];
  const at = (n: number) => [p[n & 1][0], p[(n >> 1) & 1][1], p[n >> 2][2]];
  return [[0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6], [0, 4, 6, 2], [1, 3, 7, 5]].map((side) => side.flatMap(at));
}

/** One look of a block, in its own cell. */
interface Shape {
  sides: Side[];
  low: number[];
  high: number[];
  /** Whether a click anywhere in its box is one on it: it has gaps, as a flower has, or it's too thin to hit. */
  loose: boolean;
}

const CUBE: Shape = { sides: boxOf([0, 0, 0], [1, 1, 1]), low: [0, 0, 0], high: [1, 1, 1], loose: true };
/** What nothing's narrower than for a click to have to be right on it, in blocks. */
const THIN = 0.4;

/** The blocks' shapes, each worked out the first time it's asked for. */
export class BlockShapes {
  private readonly known = new Map<number, Shape[]>();

  /** `seen` says what there is to see of a texture by its layer. */
  constructor(private readonly blocks: Blocks, private readonly seen: (layer: number) => Seen | null) {}

  private shapes(id: number): Shape[] {
    let out = this.known.get(id);
    if (!out) this.known.set(id, (out = this.make(id)));
    return out;
  }

  private make(id: number): Shape[] {
    const flags = this.blocks.flags[id] ?? 0;
    const { name } = this.blocks.get(id);
    if (flags & SOLID) return [CUBE];
    if (/^minecraft:(water|lava|bubble_column)$/.test(name)) return [{ ...CUBE, sides: boxOf([0, 0, 0], [1, 8 / 9, 1]), high: [1, 8 / 9, 1] }];
    const looks = this.blocks.bake(id).map((quads): Shape => {
      const sides: Side[] = [];
      let loose = false;
      for (const q of quads) {
        const see = q.pass === OPAQUE ? { part: [0, 0, 1, 1] as Part, whole: true } : this.seen(q.layer);
        if (!see) continue;
        loose ||= !see.whole;
        const uv = Array.from(q.uv, (v) => v / 16);
        // Only as much of the texture as is on it.
        const [us, vs] = [[uv[0], uv[2], uv[4], uv[6]], [uv[1], uv[3], uv[5], uv[7]]];
        const part: Part = [Math.max(see.part[0], Math.min(...us)), Math.max(see.part[1], Math.min(...vs)), Math.min(see.part[2], Math.max(...us)), Math.min(see.part[3], Math.max(...vs))];
        if (part[0] >= part[2] || part[1] >= part[3]) continue;
        sides.push(see.whole ? q.at : cutTo(q.at, uv, part));
      }
      if (!sides.length) return CUBE;
      const low = [0, 1, 2].map((k) => Math.min(...sides.flatMap((s) => [s[k], s[3 + k], s[6 + k], s[9 + k]])));
      const high = [0, 1, 2].map((k) => Math.max(...sides.flatMap((s) => [s[k], s[3 + k], s[6 + k], s[9 + k]])));
      return { sides, low, high, loose: loose || Math.min(high[0] - low[0], high[2] - low[2]) < THIN };
    });
    return looks.length ? looks : [CUBE];
  }

  private at(id: number, x: number, y: number, z: number): { shape: Shape; by: Vec3 } {
    const all = this.shapes(id);
    const shape = all.length > 1 ? all[pick(x, y, z, all.length)] : all[0];
    const by: Vec3 = [x, y, z];
    const { name } = this.blocks.get(id);
    if (SWAY.test(name)) {
      // As the shaders move it.
      const s = shift(x, z);
      const most = /_dripstone$|_spike$/.test(name) ? 0.125 : 0.25;
      const across = (n: number) => Math.min(most, Math.max(-most, (n / 15 - 0.5) * 0.5));
      by[0] += across(s & 15);
      by[1] += ((((s >> 4) & 15) / 15 - 1) * (SINKS.test(name) ? (name.endsWith("dripleaf") ? 1 : 2) : 0)) / 10;
      by[2] += across(s >> 8);
    }
    return { shape, by };
  }

  /** How far along a ray it meets a block, or Infinity if it goes past it. `slack` is how far off is near enough. */
  hit(id: number, x: number, y: number, z: number, from: Vec3, ray: Vec3, slack: number): number {
    const { shape, by } = this.at(id, x, y, z);
    const o = from.map((v, k) => v - by[k]) as Vec3;
    if (shape.loose) return enters(shape.low, shape.high, o, ray, shape === CUBE ? 0 : slack);
    if (enters(shape.low, shape.high, o, ray) === Infinity) return Infinity;
    return Math.min(...shape.sides.map((s) => meets(s, o, ray)));
  }

  /** A block's sides where it stands. */
  sides(id: number, x: number, y: number, z: number): Side[] {
    const { shape, by } = this.at(id, x, y, z);
    return shape.sides.map((s) => Array.from(s, (v, i) => v + by[i % 3]));
  }
}
