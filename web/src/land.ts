// The land past the blocks, and under those still loading: each region's overview as pictures of its
// heights, colours and slopes, the shadow it casts, and the mist over what nobody has explored.
import { passes, pauseBefore, spread } from "./again";
import { inView, type Mat4, type Vec3 } from "./math";
import { type Around, Brush, CELLS, type Ground, NOWHERE, type Pictures, ROCKY } from "./paint";
import { OVERVIEW } from "./lists";
import type { Blocks } from "./ready";
import { FIRST_FAR, HALVE_FRAGMENT, landVertex, LAND_FRAGMENT, link, OVER, type Program, SHADE_FRAGMENT, UNITS, WHOLE_VERTEX } from "./shaders";
import { REGION, readOverview, TILE } from "./tile";

const CHUNKS = 32;
const COARSE = 4;

export const keyOf = (x: number, z: number) => (x + 2097152) * 4194304 + z + 2097152;
const inside = (v: number, n: number) => ((v % n) + n) % n;

export interface Region {
  x: number;
  z: number;
  ground: Ground;
  low: number;
  top: number;
  /** The lowest and highest ground of each of its 8 × 8 tiles, and whether every column is there. */
  lows: Int16Array;
  tops: Int16Array;
  whole: Uint8Array;
  /** Which of its 32 × 32 chunks are there. */
  chunks: Uint8Array;
  /** Under a roof: what's known of its ground for cutting it open, and the surface it's cut at. */
  rough: Rough | null;
  carved: Float32Array | null;
  /** Which of its tiles have some of the mist over them. */
  misty: Uint8Array;
  /** How much of each of its tiles has blocks drawn instead of land, 0 to 1. */
  shown: Float32Array;
  painted: number;
  /** Which of the regions around it were there when it was painted, a bit each. */
  beside: number;
}

/** How much land is kept and how finely it's drawn. */
export interface LandLimits {
  /** How many regions have a picture with every column in it, and how many have one at all. */
  full: number;
  coarse: number;
  /** How far off columns are drawn as blocks are, with flat tops and walls. */
  steps: number;
  /** How far off the smooth land is drawn with every column, and half as far again and so on after. */
  smooth: number;
  /** How many steps a column looks for shade in, and how many regions are shaded in a frame. */
  shade: number;
  shadeEach: number;
}

function thin(g: Ground): Ground {
  if (g.grain !== 1) return g;
  const side = REGION / COARSE;
  const out: Ground = { grain: COARSE, side, tops: new Uint16Array(side * side), heights: new Int16Array(side * side), depths: new Uint8Array(side * side), cells: g.cells.slice(), biomeNames: g.biomeNames };
  for (let z = 0; z < side; z++) {
    for (let x = 0; x < side; x++) {
      const from = (z * COARSE + 2) * REGION + x * COARSE + 2;
      const to = z * side + x;
      out.tops[to] = g.tops[from];
      out.heights[to] = g.heights[from];
      out.depths[to] = g.depths[from];
    }
  }
  return out;
}

/** A region's open ground in squares of 4 × 4 columns: how many are open, and how high they are in all. */
interface Rough {
  open: Uint8Array;
  sum: Float32Array;
}

/** How many steps the ground's heights are counted in. */
const BINS = 48;
/** How many squares the surface a region is cut at has along a side, with one of the next region's at each end. */
export const CARVED = CELLS + 2;
/** How many squares around a region count for it. */
const PAD = 12;
/** How far over a room's edge its rock starts, and how steeply it rises from there. */
const LIP = 4;
const RISE = 0.85;

const rough = (): Rough => ({ open: new Uint8Array(CELLS * CELLS), sum: new Float32Array(CELLS * CELLS) });

// Counts a column, at its share of the way across the region.
function count(r: Rough, z: number, x: number, h: number) {
  const c = Math.floor(z * CELLS) * CELLS + Math.floor(x * CELLS);
  r.open[c]++;
  r.sum[c] += h;
}

/**
 * How high rock is where a region under a roof is cut open. It starts a little over the ground at a
 * room's edge and rises from there, so rooms lie in bowls and their floors can be seen from the side,
 * though no higher than most of the ground around, so nothing lies at the bottom of a shaft.
 */
function carve(at: (dx: number, dz: number) => Rough | null | undefined): Float32Array {
  const wide = CELLS + PAD * 2;
  const n = wide * wide;
  const each = at(0, 0)!.open.reduce((a, b) => Math.max(a, b), 1);
  const open = new Uint8Array(n);
  const ground = new Float32Array(n);
  for (let rz = -1; rz <= 1; rz++) for (let rx = -1; rx <= 1; rx++) {
    const r = at(rx, rz);
    if (!r) continue;
    const [left, up] = [rx * CELLS + PAD, rz * CELLS + PAD];
    for (let z = Math.max(0, up); z < Math.min(wide, up + CELLS); z++) {
      for (let x = Math.max(0, left); x < Math.min(wide, left + CELLS); x++) {
        const c = (z - up) * CELLS + x - left;
        if (!r.open[c]) continue;
        ground[z * wide + x] = r.sum[c] / r.open[c];
        if (r.open[c] * 2 >= each) open[z * wide + x] = 1;
      }
    }
  }
  // How far each square is from where rock and rooms meet, and the ground at the nearest room's edge.
  // Twice over the grid, once each way, finds the nearest by way of its neighbours.
  const off = new Float32Array(n).fill(1e4);
  const edge = new Float32Array(n);
  for (let z = 1; z < wide - 1; z++) {
    for (let x = 1; x < wide - 1; x++) {
      const i = z * wide + x;
      if (open[i] === open[i - 1] && open[i] === open[i + 1] && open[i] === open[i - wide] && open[i] === open[i + wide]) continue;
      off[i] = 0.5;
      let [sum, many] = [0, 0];
      for (const j of [i, i - 1, i + 1, i - wide, i + wide]) if (open[j]) {
        sum += ground[j];
        many++;
      }
      edge[i] = sum / many;
    }
  }
  const reach = (i: number, j: number, far: number) => {
    if (off[j] + far >= off[i]) return;
    off[i] = off[j] + far;
    edge[i] = edge[j];
  };
  for (let z = 1; z < wide - 1; z++) for (let x = 1; x < wide - 1; x++) {
    const i = z * wide + x;
    reach(i, i - 1, 1);
    reach(i, i - wide - 1, 1.414);
    reach(i, i - wide, 1);
    reach(i, i - wide + 1, 1.414);
  }
  for (let z = wide - 2; z > 0; z--) for (let x = wide - 2; x > 0; x--) {
    const i = z * wide + x;
    reach(i, i + 1, 1);
    reach(i, i + wide + 1, 1.414);
    reach(i, i + wide, 1);
    reach(i, i + wide - 1, 1.414);
  }
  // Eased across, since two places side by side may have different edges nearest.
  const near = (i: number) => off[i] < 1e4;
  const low = soften(soften(edge, wide, 4, near), wide, 3, near);
  // A lone pillar or a lava fall in a room is only a stump, however far it is from the room's edge.
  const floor = soften(ground, wide, 1, (i) => open[i] === 1);
  const lid = lidOf(at);
  const raw = new Float32Array(n);
  for (let z = 0; z < wide; z++) {
    for (let x = 0; x < wide; x++) {
      const i = z * wide + x;
      const high = lid((x - PAD + 0.5) / 4, (z - PAD + 0.5) / 4);
      // It falls away the same from a room that's higher than most.
      const slope = off[i] * 4 * RISE;
      raw[i] = off[i] < 1e4 ? Math.min(low[i] + LIP + slope, Math.max(high, low[i] + LIP - slope)) : high;
      if (open[i]) {
        const deep = Math.min(1, Math.max(0, (off[i] - 1) / 3));
        raw[i] += (floor[i] + 1 - raw[i]) * deep;
      }
    }
  }
  const smooth = soften(raw, wide, 2, () => true);
  const out = new Float32Array(CARVED * CARVED);
  for (let z = 0; z < CARVED; z++) for (let x = 0; x < CARVED; x++) out[z * CARVED + x] = smooth[(z + PAD - 1) * wide + x + PAD - 1];
  return out;
}

// The average around each square, `far` squares each way, of those that count.
function soften(from: Float32Array, wide: number, far: number, counts: (i: number) => boolean): Float32Array {
  let now = new Float32Array(from.length);
  let many = new Float32Array(from.length);
  for (let i = 0; i < from.length; i++) if (counts(i)) {
    now[i] = from[i];
    many[i] = 1;
  }
  // Along each line, what comes in at one end of the stretch is added and what goes out at the other taken off.
  for (const [step, line] of [[1, wide], [wide, 1]]) {
    const next = new Float32Array(now.length);
    const count = new Float32Array(now.length);
    for (let l = 0; l < wide; l++) {
      let [sum, all] = [0, 0];
      for (let k = -far; k < wide; k++) {
        const [comes, goes, i] = [l * line + (k + far) * step, l * line + (k - far - 1) * step, l * line + k * step];
        if (k + far < wide) {
          sum += now[comes];
          all += many[comes];
        }
        if (k - far - 1 >= 0) {
          sum -= now[goes];
          all -= many[goes];
        }
        if (k < 0) continue;
        next[i] = sum;
        count[i] = all;
      }
    }
    [now, many] = [next, count];
  }
  for (let i = 0; i < now.length; i++) now[i] = many[i] ? now[i] / many[i] : from[i];
  return now;
}

// The highest the world is cut at over each place, given in chunks: over most of the ground around.
function lidOf(at: (dx: number, dz: number) => Rough | null | undefined): (x: number, z: number) => number {
  const pad = 5;
  const wide = CHUNKS + pad * 2;
  const heights = new Float32Array(wide * wide);
  const known = new Uint8Array(wide * wide);
  // How high each square's ground is, and which chunk it's in. Chunks two further out count for those
  // at the edge.
  const each = CELLS / CHUNKS;
  const more = pad + 2;
  const all = CHUNKS + more * 2;
  const across = all * each;
  const ground = new Float32Array(across * across);
  const count = new Uint8Array(across * across);
  let low = Infinity;
  let top = -Infinity;
  for (let rz = -1; rz <= 1; rz++) for (let rx = -1; rx <= 1; rx++) {
    const r = at(rx, rz);
    if (!r) continue;
    const [left, up] = [(rx * CHUNKS + more) * each, (rz * CHUNKS + more) * each];
    for (let z = Math.max(0, up); z < Math.min(across, up + CELLS); z++) {
      for (let x = Math.max(0, left); x < Math.min(across, left + CELLS); x++) {
        const c = (z - up) * CELLS + x - left;
        if (!r.open[c]) continue;
        const h = r.sum[c] / r.open[c];
        ground[z * across + x] = h;
        count[z * across + x] = r.open[c];
        if (h < low) low = h;
        if (h > top) top = h;
      }
    }
  }
  // How many columns of each chunk have their ground at each height, from the lowest of all to the highest.
  const step = Math.max(1, (top - low + 1) / BINS);
  const bins = new Float32Array(all * all * BINS);
  for (let z = 0; z < across; z++) for (let x = 0; x < across; x++) {
    const i = z * across + x;
    if (count[i]) bins[(Math.floor(z / each) * all + Math.floor(x / each)) * BINS + Math.min(BINS - 1, Math.floor((ground[i] - low) / step))] += count[i];
  }
  // With those around it, the further off the less, first along one way and then the other.
  const gather = (from: Float32Array, width: number, height: number, stride: number, along: number) => {
    const out = new Float32Array(width * height * BINS);
    for (let z = 0; z < height; z++) for (let x = 0; x < width; x++) {
      const to = (z * width + x) * BINS;
      for (let k = 0; k <= 4; k++) {
        const at = (z * stride + x + k * along) * BINS;
        const weight = 3 - Math.abs(k - 2);
        for (let b = 0; b < BINS; b++) out[to + b] += from[at + b] * weight;
      }
    }
    return out;
  };
  const sums = gather(gather(bins, wide, all, all, 1), wide, wide, wide, wide);
  for (let z = 0; z < wide; z++) {
    for (let x = 0; x < wide; x++) {
      const from = (z * wide + x) * BINS;
      let total = 0;
      for (let b = 0; b < BINS; b++) total += sums[from + b];
      if (total <= 0) continue;
      const share = (part: number) => {
        let left = total * part;
        for (let b = 0; b < BINS; b++) {
          const v = sums[from + b];
          if (v >= left) return low + (b + left / v) * step;
          left -= v;
        }
        return top;
      };
      heights[z * wide + x] = Math.max(share(0.85) + 8, share(0.5) + 16);
      known[z * wide + x] = 1;
    }
  }
  const even = soften(heights, wide, 2, (i) => known[i] === 1);
  let [total, many] = [0, 0];
  for (let i = 0; i < even.length; i++) if (even[i]) {
    total += even[i];
    many++;
  }
  const usual = many ? total / many : 90;
  return (x, z) => {
    const [cx, cz] = [x + pad - 0.5, z + pad - 0.5];
    const [x0, z0] = [Math.min(wide - 2, Math.max(0, Math.floor(cx))), Math.min(wide - 2, Math.max(0, Math.floor(cz)))];
    const [wx, wz] = [Math.min(1, Math.max(0, cx - x0)), Math.min(1, Math.max(0, cz - z0))];
    const h = (i: number, j: number) => even[(z0 + j) * wide + x0 + i] || usual;
    return (h(0, 0) * (1 - wx) + h(1, 0) * wx) * (1 - wz) + (h(0, 1) * (1 - wx) + h(1, 1) * wx) * wz;
  };
}

// How low and high the ground is in each of a region's tiles, and which of its chunks are there.
// `level` is how high the mist lies.
function measure(r: Region, g: Ground, level: number) {
  const { side, heights, tops } = g;
  const wide = side / 8;
  const each = side / CHUNKS;
  r.low = 2048;
  r.top = -2048;
  r.whole.fill(1);
  r.chunks.fill(0);
  for (let t = 0; t < 64; t++) {
    let low = 2048;
    let top = -2048;
    const x0 = (t & 7) * wide;
    const z0 = (t >> 3) * wide;
    for (let z = z0; z < z0 + wide; z++) {
      for (let i = z * side + x0; i < z * side + x0 + wide; i++) {
        const h = heights[i];
        if (h <= ROCKY) {
          r.whole[t] = 0;
          continue;
        }
        if (tops[i] === 0) continue;
        if (r.rough) count(r.rough, z / side, (i % side) / side, h);
        if (h < low) low = h;
        if (h > top) top = h;
      }
    }
    // The mist, or what's under a hole, shows where there's nothing.
    if (!r.whole[t] || low > top) {
      low = Math.min(low, level - 1);
      top = Math.max(top, level);
    }
    r.lows[t] = low;
    r.tops[t] = top;
    r.low = Math.min(r.low, low);
    r.top = Math.max(r.top, top);
  }
  // A chunk is there if anything in it is.
  for (let z = 0; z < side; z++) for (let x = 0; x < side; x++) if (heights[z * side + x] !== NOWHERE) r.chunks[Math.floor(z / each) * CHUNKS + Math.floor(x / each)] = 1;
}

/** Pictures of the same size, a layer for each region. */
class Sheet implements Pictures {
  readonly heights: WebGLTexture;
  readonly colors: WebGLTexture;
  readonly slopes: WebGLTexture;
  readonly shade: WebGLTexture;
  readonly levels: number;
  readonly bytes: number;
  readonly places = new Map<number, number>();
  /** What each layer's shade was worked out from. */
  readonly shaded: string[] = [];
  private readonly free: number[] = [];

  constructor(private readonly gl: WebGL2RenderingContext, readonly side: number, readonly cell: number, readonly layers: number, sharp: number) {
    this.levels = Math.log2(side) - 2;
    for (let i = layers - 1; i >= 0; i--) this.free.push(i);
    const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
    const make = (format: number, near: number) => {
      const t = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE0 + UNITS.uHeights);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, this.levels, format, side, side, layers);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, near);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (aniso && format !== gl.R16F) gl.texParameterf(gl.TEXTURE_2D_ARRAY, aniso.TEXTURE_MAX_ANISOTROPY_EXT, sharp);
      return t;
    };
    this.heights = make(gl.R16F, gl.LINEAR);
    this.colors = make(gl.RGBA8, gl.NEAREST);
    this.slopes = make(gl.RG8, gl.NEAREST);
    this.shade = make(gl.RG8, gl.LINEAR);
    this.bytes = Math.round(side * side * 10 * 1.333) * layers;
  }

  take(key: number): number {
    const had = this.places.get(key);
    if (had !== undefined) return had;
    const layer = this.free.pop();
    if (layer === undefined) return -1;
    this.places.set(key, layer);
    this.shaded[layer] = "";
    return layer;
  }

  give(key: number) {
    const layer = this.places.get(key);
    if (layer === undefined) return;
    this.places.delete(key);
    this.free.push(layer);
  }

  get room(): boolean {
    return this.free.length > 0;
  }

  bind() {
    const { gl } = this;
    for (const [unit, t] of [[UNITS.uHeights, this.heights], [UNITS.uColors, this.colors], [UNITS.uNormals, this.slopes], [UNITS.uShade, this.shade]] as const) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    }
  }

  end() {
    for (const t of [this.heights, this.colors, this.slopes, this.shade]) this.gl.deleteTexture(t);
  }
}

// How far in from the unexplored each chunk is, on a sheet 1,024 chunks wide that the world wraps
// around. Changes ease in, so the mist lifts off what has loaded.
const MIST = 1024;
const FULL_DEPTH = 4;
class Mist {
  readonly texture: WebGLTexture;
  private readonly now = new Uint8Array(MIST * MIST);
  private readonly goal = new Uint8Array(MIST * MIST);

  /** Which layer each region's best picture is in, and its small one, plus one. */
  private readonly layers = new Uint8Array((MIST / CHUNKS) ** 2);
  private readonly smalls = new Uint8Array((MIST / CHUNKS) ** 2);
  private readonly easing = new Map<number, [number, number]>();

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.texture = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0 + UNITS.uMist);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, MIST, MIST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, MIST, MIST, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(MIST * MIST * 4));
  }

  /** Says which layer a region's best picture is in, or -1. The next easing takes it to the card, so this asks for one. */
  place(x: number, z: number, layer: number, small: number) {
    const at = inside(z, MIST / CHUNKS) * (MIST / CHUNKS) + inside(x, MIST / CHUNKS);
    this.layers[at] = layer + 1;
    this.smalls[at] = small + 1;
    this.easing.set(keyOf(x, z), [x, z]);
  }

  get busy(): boolean {
    return this.easing.size > 0;
  }

  isEasing(x: number, z: number): boolean {
    return this.easing.has(keyOf(x, z));
  }

  /** Gives a region's 32 × 32 chunks new depths to ease to, or none where it's gone. */
  set(x: number, z: number, depths: Uint8Array | null) {
    const x0 = inside(x, MIST / CHUNKS) * CHUNKS;
    const z0 = inside(z, MIST / CHUNKS) * CHUNKS;
    let differs = false;
    for (let cz = 0; cz < CHUNKS; cz++) {
      for (let cx = 0; cx < CHUNKS; cx++) {
        const i = (z0 + cz) * MIST + x0 + cx;
        this.goal[i] = depths ? depths[cz * CHUNKS + cx] : 0;
        if (this.goal[i] !== this.now[i]) differs = true;
      }
    }
    if (differs) this.easing.set(keyOf(x, z), [x, z]);
  }

  ease(gone: number) {
    if (!this.easing.size) return;
    const { gl } = this;
    const step = Math.max(1, Math.round(gone * 0.36));
    const part = new Uint8Array(CHUNKS * CHUNKS * 4);

    gl.activeTexture(gl.TEXTURE0 + UNITS.uMist);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    for (const [key, [x, z]] of this.easing) {
      const x0 = inside(x, MIST / CHUNKS) * CHUNKS;
      const z0 = inside(z, MIST / CHUNKS) * CHUNKS;
      let left = false;
      const layer = this.layers[(z0 / CHUNKS) * (MIST / CHUNKS) + x0 / CHUNKS];
      const small = this.smalls[(z0 / CHUNKS) * (MIST / CHUNKS) + x0 / CHUNKS];
      for (let cz = 0; cz < CHUNKS; cz++) {
        for (let cx = 0; cx < CHUNKS; cx++) {
          const i = (z0 + cz) * MIST + x0 + cx;
          const off = this.goal[i] - this.now[i];
          this.now[i] += Math.max(-step, Math.min(step, off));
          if (this.now[i] !== this.goal[i]) left = true;
          const to = (cz * CHUNKS + cx) * 4;
          part[to] = this.now[i];
          part[to + 1] = layer;
          part[to + 2] = small;
        }
      }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, z0, CHUNKS, CHUNKS, gl.RGBA, gl.UNSIGNED_BYTE, part);
      if (!left) this.easing.delete(key);
    }
  }

  end() {
    this.gl.deleteTexture(this.texture);
  }
}

/** An overview that's here and is to be painted, for the region it's in then. */
interface Job {
  region: Region;
  ground: Ground;
}

interface Patches {
  steps: boolean;
  side: number;
  list: number[];
}

/** What the land is drawn for: the way it's looked at, and from where. */
export interface Looking {
  matrix: Mat4;
  eye: Vec3;
}

export class Land {
  readonly regions = new Map<number, Region>();
  /** How high the mist over the unexplored lies. */
  level = 62;
  /** Whether this dimension has a roof, so that it's cut open to look into. */
  roofed = false;
  /** The surfaces regions are cut open at, by the layers of their small pictures. */
  private carved: WebGLTexture | null = null;
  /** Whether the last answer was no answer at all. */
  away = false;
  /** What paints it, once it's known what blocks look like. Overviews that come before then wait. */
  private readonly brush: Brush;
  private readonly full: Sheet;
  private readonly coarse: Sheet;
  private readonly mist: Mist;
  private readonly programs: { steps: Program; smooth: Program; shade: Program; halve: Program };
  private readonly grids = new Map<string, { array: WebGLVertexArrayObject; indexes: WebGLBuffer; count: number; bytes: number }>();
  private readonly target: WebGLFramebuffer;
  private readonly jobs: Job[] = [];
  private readonly flying = new Map<number, AbortController>();
  private readonly stale = new Set<number>();
  private readonly failed = new Map<number, { tries: number; again: number }>();
  private readonly empty = new Set<number>();
  private path = (x: number, z: number) => `/overview/${x}/${z}`;
  /** The tags of the versions that are in. */
  private readonly tags = new Map<number, string>();
  private counted = 0;
  private wantedAt = -1e9;
  private missing = 0;
  private sun = "";
  private toSun: Vec3 = [0, 1, 0];

  constructor(private readonly gl: WebGL2RenderingContext, private readonly limits: LandLimits, regions: number, sharp: number, private readonly wake: () => void) {
    this.full = new Sheet(gl, REGION, 1, Math.max(1, Math.min(limits.full, regions + 2)), sharp);
    this.coarse = new Sheet(gl, REGION / COARSE, COARSE, Math.max(1, Math.min(limits.coarse, regions + 8, 254 - FIRST_FAR)), sharp);
    this.mist = new Mist(gl);
    this.target = gl.createFramebuffer()!;
    this.brush = new Brush(gl);
    this.programs = {
      steps: link(gl, landVertex(true), LAND_FRAGMENT),
      smooth: link(gl, landVertex(false), LAND_FRAGMENT),
      shade: link(gl, WHOLE_VERTEX, SHADE_FRAGMENT),
      halve: link(gl, WHOLE_VERTEX, HALVE_FRAGMENT),
    };
  }

  /** Says what blocks look like, so that what has come can be painted. */
  equip(blocks: Blocks) {
    this.brush.equip(blocks);
    this.wake();
  }

  /** Whether it can be drawn without waiting for its shaders. */
  get ready(): boolean {
    return Object.values(this.programs).every((p) => p.ready);
  }

  get bytes(): number {
    let grids = 0;
    for (const g of this.grids.values()) grids += g.bytes;
    return this.full.bytes + this.coarse.bytes + MIST * MIST * 2 + grids;
  }

  get busy(): boolean {
    return this.jobs.length > 0 || this.mist.busy;
  }

  /** How many regions near are still on their way. */
  get waiting(): number {
    return this.missing + this.jobs.length;
  }

  /** The earliest time one that failed is to be asked for again, or none. */
  get again(): number {
    let first = Infinity;
    for (const f of this.failed.values()) first = Math.min(first, f.again);
    return first;
  }

  /** Starts over with another dimension's land, where overviews come from `path`. */
  enter(path: (x: number, z: number) => string, level: number, roofed: boolean) {
    for (const f of this.flying.values()) f.abort();
    this.flying.clear();
    this.jobs.length = 0;
    this.stale.clear();
    this.failed.clear();
    this.empty.clear();
    for (const [key, r] of this.regions) this.drop(key, r);
    this.path = path;
    this.level = level;
    this.roofed = roofed;
    this.wantedAt = -1e9;
  }

  end() {
    for (const f of this.flying.values()) f.abort();
    this.brush.end();
    this.full.end();
    this.coarse.end();
    this.mist.end();
    const { gl } = this;
    gl.deleteTexture(this.carved);
    for (const g of this.grids.values()) {
      gl.deleteVertexArray(g.array);
      gl.deleteBuffer(g.indexes);
    }
    for (const p of Object.values(this.programs)) gl.deleteProgram(p.program);
    gl.deleteFramebuffer(this.target);
  }

  /** Takes over what another holds of the world, to paint it anew with other limits. */
  takeFrom(other: Land) {
    this.path = other.path;
    for (const [key, tag] of other.tags) this.tags.set(key, tag);
    this.level = other.level;
    this.roofed = other.roofed;
    for (const r of other.regions.values()) this.paint({ ...blank(r.x, r.z, r.ground), shown: r.shown }, r.ground);
  }

  /** Whether a region's overview is here, or at least isn't to be waited for. */
  knows(key: number): boolean {
    return this.regions.has(key) || this.empty.has(key) || (this.failed.get(key)?.tries ?? 0) > 0;
  }

  // What's asked about the ground.

  /** The lowest and the highest any of the land that's in goes. */
  span(): [number, number] {
    let low = Infinity;
    let top = -Infinity;
    for (const r of this.regions.values()) {
      low = Math.min(low, r.low);
      top = Math.max(top, r.top);
    }
    return [low, top];
  }

  region(x: number, z: number): Region | undefined {
    return this.regions.get(keyOf(Math.floor(x / REGION), Math.floor(z / REGION)));
  }

  private column(r: Region, x: number, z: number): number {
    const { grain, side } = r.ground;
    return Math.floor((Math.floor(z) - r.z * REGION) / grain) * side + Math.floor((Math.floor(x) - r.x * REGION) / grain);
  }

  /** The height of the top block at a place, or `null` where it isn't known. Rock is as high as the world is cut open there. */
  height(x: number, z: number): number | null {
    const r = this.region(x, z);
    if (!r) return null;
    const at = this.column(r, x, z);
    const h = r.ground.heights[at];
    if (h === ROCKY) return Math.floor(this.rockAt(x, z)) - 1;
    return h === NOWHERE || r.ground.tops[at] === 0 ? null : h;
  }

  /** Whether a block shows where the world is cut open under a roof, as `planed` in shaders.ts has it. */
  shows(x: number, y: number, z: number): boolean {
    const r = this.region(x, z);
    if (!this.roofed || !r) return true;
    const h = r.ground.heights[this.column(r, x, z)];
    return y <= (h <= ROCKY ? this.rockAt(x, z) : h + OVER);
  }

  /** How high rock is where the world is cut open under a roof, as `rockAt` in shaders.ts has it. */
  rockAt(x: number, z: number): number {
    const r = this.region(x, z);
    if (!r?.carved) return Infinity;
    const [cx, cz] = [inside(x, REGION) / 4 + 0.5, inside(z, REGION) / 4 + 0.5];
    const [x0, z0] = [Math.floor(cx), Math.floor(cz)];
    const [wx, wz] = [cx - x0, cz - z0];
    const at = (i: number, j: number) => r.carved![(z0 + j) * CARVED + x0 + i];
    return (at(0, 0) * (1 - wx) + at(1, 0) * wx) * (1 - wz) + (at(0, 1) * (1 - wx) + at(1, 1) * wx) * wz;
  }

  /** Whether a column is there, and more than rock as far as anyone's told. Until its region has come, it's taken to be. */
  isOpen(x: number, z: number): boolean {
    const r = this.region(x, z);
    return !r || r.ground.heights[this.column(r, x, z)] > ROCKY;
  }

  /** The state of the top block at a place, and its biome. Both need a height there. */
  topAt(x: number, z: number): number {
    const r = this.region(x, z);
    return r ? r.ground.tops[this.column(r, x, z)] : 0;
  }

  biomeAt(x: number, z: number): string {
    const r = this.region(x, z);
    return r ? (r.ground.biomeNames[r.ground.cells[(inside(Math.floor(z), REGION) >> 2) * CELLS + (inside(Math.floor(x), REGION) >> 2)]] ?? "") : "";
  }

  /** Whether any of some tiles of a region have mist over them. */
  misty(x: number, z: number, tx: number, tz: number, across: number): boolean {
    const r = this.regions.get(keyOf(x, z));
    if (!r || this.mist.isEasing(x, z)) return true;
    for (let j = 0; j < across; j++) for (let i = 0; i < across; i++) if (r.misty[(tz + j) * 8 + tx + i]) return true;
    return false;
  }

  /** Puts the pictures blocks and layers take shade and water's colour from in their places. */
  bind() {
    const { gl } = this;
    this.full.bind();
    for (const [unit, t] of [[UNITS.uFarHeights, this.coarse.heights], [UNITS.uFarColors, this.coarse.colors], [UNITS.uFarShade, this.coarse.shade]] as const) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    }
    this.bindMist();
  }


  private bindMist() {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + UNITS.uCarved);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.carved);
    gl.activeTexture(gl.TEXTURE0 + UNITS.uMist);
    gl.bindTexture(gl.TEXTURE_2D, this.mist.texture);
  }

  // Loading.

  /** The regions whose overviews are in, the nearest to a place first, with the tag of each. */
  held(x: number, z: number): { level: number; x: number; z: number; tag?: string }[] {
    const off = (r: Region) => Math.hypot((r.x + 0.5) * REGION - x, (r.z + 0.5) * REGION - z);
    return [...this.regions].sort((a, b) => off(a[1]) - off(b[1])).map(([key, r]) => ({ level: OVERVIEW, x: r.x, z: r.z, tag: this.tags.get(key) }));
  }

  /** Takes in a region's overview, or that there's nothing of it, and swaps it in once it's painted. */
  give(x: number, z: number, buffer: ArrayBuffer | null, tag: string) {
    const key = keyOf(x, z);
    // One on its way from before would come after this one, and be older.
    this.flying.get(key)?.abort();
    this.flying.delete(key);
    this.stale.delete(key);
    this.settle(key, x, z, buffer, tag);
    this.wantedAt = -1e9;
    this.wake();
  }

  private settle(key: number, x: number, z: number, buffer: ArrayBuffer | null, tag: string | undefined) {
    this.failed.delete(key);
    this.empty.delete(key);
    const had = this.regions.get(key);
    if (!buffer) {
      this.empty.add(key);
      if (had) this.drop(key, had);
      return;
    }
    const { biomes, ...o } = readOverview(buffer);
    const cells = Uint8Array.from({ length: CELLS * CELLS }, (_, i) => biomes[(i >> 7) * 4 * REGION + (i & 127) * 4]);
    const ground: Ground = { grain: 1, side: REGION, ...o, cells };
    // One that hasn't been painted yet is out of date by now.
    const waits = this.jobs.findIndex((j) => keyOf(j.region.x, j.region.z) === key);
    if (waits >= 0) this.jobs.splice(waits, 1);
    if (tag) this.tags.set(key, tag);
    else this.tags.delete(key);
    this.paint(had ?? blank(x, z, ground), ground);
  }

  /** Fetches those overviews again, and swaps each in once it's painted. */
  refresh(regions: [number, number][]) {
    for (const [x, z] of regions) {
      const key = keyOf(x, z);
      this.empty.delete(key);
      this.failed.delete(key);
      if (this.regions.has(key) || this.flying.has(key)) this.stale.add(key);
    }
    this.wantedAt = -1e9;
  }

  /** Fetches what's near and missing, and lets go of what's far. `there` lists the regions the world has. */
  want(now: number, x: number, z: number, far: number, there: [number, number][]) {
    if (now - this.wantedAt < 120) return;
    this.wantedAt = now;
    // Far enough for a low view too, where the land goes on to the horizon however near its middle is.
    const reach = Math.min(Math.max(far * 3.4 + 1500, 5000), 7400);
    const list: [number, number, number, number][] = [];
    for (const [rx, rz] of there) {
      const dx = Math.max(0, Math.abs((rx + 0.5) * REGION - x) - REGION / 2);
      const dz = Math.max(0, Math.abs((rz + 0.5) * REGION - z) - REGION / 2);
      if (dx < reach && dz < reach) list.push([Math.hypot((rx + 0.5) * REGION - x, (rz + 0.5) * REGION - z), keyOf(rx, rz), rx, rz]);
    }
    list.sort((a, b) => a[0] - b[0]);
    list.length = Math.min(list.length, this.coarse.layers);
    const keep = new Set(list.map((l) => l[1]));
    const whole = new Set(list.slice(0, this.full.layers).map((l) => l[1]));
    for (const [key, r] of this.regions) {
      if (!keep.has(key)) {
        this.drop(key, r);
        continue;
      }
      if (this.full.places.has(key) && !whole.has(key)) this.lessen(key, r);
    }
    for (const [key, f] of this.flying) if (!keep.has(key)) {
      f.abort();
      this.flying.delete(key);
    }
    this.missing = 0;
    for (const [, key, rx, rz] of list) {
      const has = this.regions.get(key);
      const enough = has && !this.stale.has(key) && (has.ground.grain === 1 || !whole.has(key));
      if (enough || this.empty.has(key) || this.jobs.some((j) => keyOf(j.region.x, j.region.z) === key)) continue;
      if (!has) this.missing++;
      const f = this.failed.get(key);
      if (this.flying.has(key) || this.flying.size >= 3 || (f && now < f.again)) continue;
      void this.fetch(key, rx, rz);
    }
  }

  private async fetch(key: number, x: number, z: number) {
    const abort = new AbortController();
    this.flying.set(key, abort);
    this.stale.delete(key);
    try {
      const res = await fetch(this.path(x, z), { signal: abort.signal });
      if (passes(res.status)) {
        // The game is halfway through saving a chunk there, or the server is starting. What's drawn stays until it's done.
        this.stale.add(key);
        this.failed.set(key, { tries: 0, again: performance.now() + Math.min(5, Number(res.headers.get("retry-after")) || 1) * spread(1000) });
        return;
      }
      if (res.status !== 200 && res.status !== 204) throw new Error(`the server answered ${res.status}`);

      const buffer = res.status === 200 ? await res.arrayBuffer() : null;
      if (abort.signal.aborted) return;
      this.away = false;
      this.settle(key, x, z, buffer, /\d+/.exec(res.headers.get("etag") ?? "")?.[0]);
    } catch (e) {
      if (abort.signal.aborted) return;
      // No answer at all is a server that's gone away. Any other failure is this region's own.
      if (e instanceof TypeError) this.away = true;
      const tries = (this.failed.get(key)?.tries ?? 0) + 1;
      this.failed.set(key, { tries, again: performance.now() + pauseBefore(tries) });
      if (tries === 1) console.warn(`Overview ${x}, ${z}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (this.flying.get(key) === abort) this.flying.delete(key);
      this.wantedAt = -1e9;
      this.wake();
    }
  }

  private paint(region: Region, ground: Ground) {
    // Painted into a region of its own, so what's drawn now stays right until it's done.
    this.jobs.push({ region: { ...blank(region.x, region.z, ground), shown: region.shown, beside: this.beside(region) }, ground });
  }

  private beside(r: Region): number {
    let bits = 0;
    for (let i = 0; i < 9; i++) if (i !== 4 && this.regions.has(keyOf(r.x + (i % 3) - 1, r.z + Math.floor(i / 3) - 1))) bits |= 1 << i;
    return bits;
  }

  /** Paints for a few milliseconds, lifts the mist, and works out shade where it's old. */
  work(gone: number, x: number, z: number, toSun: Vec3 | null) {
    // Once all are in, those painted before one beside them are painted again, for their borders to match.
    // One seen from afar isn't: only every fourth of its columns is kept, and its border is a quarter of a pixel.
    if (!this.jobs.length && !this.missing && !this.flying.size) {
      for (const r of this.regions.values()) {
        if (r.ground.grain !== 1 || (this.beside(r) & ~r.beside) === 0) continue;
        this.paint(r, r.ground);
        break;
      }
    }
    // What's nearest first, and as many as don't hold up the frame.
    const until = performance.now() + 4;
    const off = (r: Region) => Math.hypot((r.x + 0.5) * REGION - x, (r.z + 0.5) * REGION - z);
    const ready = this.ready && this.brush.ready;
    if (ready && this.jobs.length > 1) this.jobs.sort((a, b) => off(a.region) - off(b.region));
    while (ready && this.jobs.length) {
      this.finish(this.brush, this.jobs.shift()!, x, z);
      if (performance.now() > until) break;
    }
    this.mist.ease(gone);
    if (toSun) {
      this.toSun = toSun;
      this.sun = toSun.map((v) => v.toFixed(3)).join();
    }
    this.shade(x, z, toSun !== null);
  }

  private finish(brush: Brush, { region: r, ground }: Job, x: number, z: number) {
    const key = keyOf(r.x, r.z);
    const coarse = this.coarse.take(key);
    if (coarse < 0) return;
    r.beside = this.beside(r);
    r.ground = ground;
    r.rough = this.roofed ? rough() : null;
    measure(r, ground, this.level);
    if (r.rough) this.cutOpen(r, coarse);
    const around: Around = Array.from({ length: 9 }, (_, i) => (i === 4 ? ground : this.regions.get(keyOf(r.x + (i % 3) - 1, r.z + Math.floor(i / 3) - 1))?.ground));
    if (ground.grain === 1) {
      if (!this.full.places.has(key) && !this.full.room) this.makeRoom(r, x, z);
      const layer = this.full.take(key);
      const to = layer < 0 ? brush.spare : this.full;
      brush.paint(to, Math.max(0, layer), around, this.level);
      brush.copy(to, Math.max(0, layer), this.coarse, coarse, ground, this.level);
      if (layer < 0) r.ground = thin(ground);
      this.full.shaded[layer] = "";
      this.mist.place(r.x, r.z, layer < 0 ? FIRST_FAR + coarse : layer, coarse);
    } else {
      brush.paint(this.coarse, coarse, around, this.level);
      this.mist.place(r.x, r.z, this.full.places.get(key) ?? FIRST_FAR + coarse, coarse);
    }
    this.coarse.shaded[coarse] = "";
    r.painted = ++this.counted;
    this.regions.set(key, r);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) this.measureMist(r.x + dx, r.z + dz);
  }

  // Lets the furthest region with every column go down to its small picture, if it's further than this one.
  private makeRoom(r: Region, x: number, z: number) {
    const off = (o: Region) => Math.hypot((o.x + 0.5) * REGION - x, (o.z + 0.5) * REGION - z);
    let most = off(r);
    let furthest: Region | undefined;
    for (const key of this.full.places.keys()) {
      const o = this.regions.get(key);
      if (o && off(o) > most) {
        most = off(o);
        furthest = o;
      }
    }
    if (furthest) this.lessen(keyOf(furthest.x, furthest.z), furthest);
  }

  // Leaves a region with its small picture alone.
  private lessen(key: number, r: Region) {
    this.full.give(key);
    const coarse = this.coarse.places.get(key)!;
    this.mist.place(r.x, r.z, FIRST_FAR + coarse, coarse);
    r.ground = thin(r.ground);
  }

  private drop(key: number, r: Region) {
    this.regions.delete(key);
    this.mist.place(r.x, r.z, -1, -1);
    this.full.give(key);
    this.coarse.give(key);
    this.stale.delete(key);
    this.tags.delete(key);
    this.mist.set(r.x, r.z, null);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (dx || dz) this.measureMist(r.x + dx, r.z + dz);
  }

  // How far each of a region's chunks is from the nearest one that isn't there.
  private measureMist(x: number, z: number) {
    const own = this.regions.get(keyOf(x, z));
    if (!own) return;
    const pad = FULL_DEPTH;
    const wide = CHUNKS + pad * 2;
    const there = new Uint8Array(wide * wide);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const r = this.regions.get(keyOf(x + dx, z + dz));
        if (!r) continue;
        for (let cz = Math.max(0, pad + dz * CHUNKS); cz < Math.min(wide, pad + (dz + 1) * CHUNKS); cz++) {
          for (let cx = Math.max(0, pad + dx * CHUNKS); cx < Math.min(wide, pad + (dx + 1) * CHUNKS); cx++) {
            there[cz * wide + cx] = r.chunks[(cz - pad - dz * CHUNKS) * CHUNKS + cx - pad - dx * CHUNKS];
          }
        }
      }
    }
    // How many are there up to each place, so that a square with none missing is told by its corners.
    const sums = new Uint16Array((wide + 1) ** 2);
    for (let z = 0; z < wide; z++) {
      let row = 0;
      for (let i = 0; i < wide; i++) {
        row += there[z * wide + i];
        sums[(z + 1) * (wide + 1) + i + 1] = sums[z * (wide + 1) + i + 1] + row;
      }
    }
    const across = pad * 2 + 1;
    const out = new Uint8Array(CHUNKS * CHUNKS);
    own.misty.fill(0);
    for (let cz = 0; cz < CHUNKS; cz++) {
      for (let cx = 0; cx < CHUNKS; cx++) {
        let near = FULL_DEPTH;
        const a = cz * (wide + 1) + cx;
        const b = a + across * (wide + 1);
        if (!there[(cz + pad) * wide + cx + pad]) near = 0;
        else if (sums[b + across] - sums[b] - sums[a + across] + sums[a] < across * across) {
          for (let j = 0; j <= pad * 2; j++) {
            for (let i = 0; i <= pad * 2; i++) {
              if (!there[(cz + j) * wide + cx + i]) near = Math.min(near, Math.hypot(i - pad, j - pad));
            }
          }
        }
        out[cz * CHUNKS + cx] = (near / FULL_DEPTH) * 255;
        if (near < 3.7) own.misty[(cz >> 2) * 8 + (cx >> 2)] = 1;
      }
    }
    this.mist.set(x, z, out);
  }

  // Works out the surface a region is cut open at, and takes it to its small picture's layer.
  private cutOpen(r: Region, layer: number) {
    const { gl } = this;
    r.carved = carve((dx, dz) => (dx || dz ? this.regions.get(keyOf(r.x + dx, r.z + dz)) : r)?.rough);
    // Rock and walls reach up to it, so a tile is as high as that at least.
    for (let z = 0; z < CELLS; z++) for (let x = 0; x < CELLS; x++) {
      const t = (z >> 4) * 8 + (x >> 4);
      r.tops[t] = Math.max(r.tops[t], Math.ceil(r.carved[(z + 1) * CARVED + x + 1]) + 1);
      r.top = Math.max(r.top, r.tops[t]);
    }
    gl.activeTexture(gl.TEXTURE0 + UNITS.uCarved);
    if (!this.carved) {
      this.carved = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.carved);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.R16F, CARVED, CARVED, this.coarse.layers);
      for (const side of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, side, gl.LINEAR);
      for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, side, gl.CLAMP_TO_EDGE);
    }
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.carved);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, CARVED, CARVED, 1, gl.RED, gl.FLOAT, r.carved);
  }

  // Shade.

  // Works out the shade of the regions where the sun or the land has changed, the nearest first. A
  // region with none yet gets it at once, since there's nothing to draw it with before.
  private shade(x: number, z: number, on: boolean) {
    if (!on) return;
    const { gl } = this;
    const old: { sheet: Sheet; layer: number; around: Int32Array; mark: string; off: number }[] = [];
    let first = 0;
    for (const sheet of [this.full, this.coarse]) {
      for (const [key, layer] of sheet.places) {
        const r = this.regions.get(key);
        if (!r || (sheet === this.coarse && this.full.places.has(key))) continue;
        let mark = this.sun;
        for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (dx * this.toSun[0] >= 0 && dz * this.toSun[2] >= 0) {
          const other = this.regions.get(keyOf(r.x + dx, r.z + dz));
          mark += other && sheet.places.has(keyOf(r.x + dx, r.z + dz)) ? ` ${other.painted}` : " -";
        }
        if (sheet.shaded[layer] === mark) continue;
        const off = Math.hypot((r.x + 0.5) * REGION - x, (r.z + 0.5) * REGION - z);
        if (!sheet.shaded[layer]) first++;
        old.push({ sheet, layer, around: this.around(sheet, r), mark, off: sheet.shaded[layer] ? off : -1 });
      }
    }
    this.left = old.length;
    if (!old.length) return;
    old.sort((a, b) => a.off - b.off);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    const { shade, halve } = this.programs;
    const across = Math.hypot(this.toSun[0], this.toSun[2]);
    for (const o of old.slice(0, Math.max(first, this.limits.shadeEach))) {
      o.sheet.bind();
      gl.useProgram(shade.program);
      gl.uniform3f(shade.at.uToward, this.toSun[0] / across, this.toSun[2] / across, this.toSun[1] / across);
      gl.uniform1i(shade.at.uSteps, this.limits.shade);
      gl.uniform1f(shade.at.uGrow, 6 / this.limits.shade);
      gl.uniform1f(shade.at.uCell, o.sheet.cell);
      gl.uniform1iv(shade.at.uAround, o.around);
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, o.sheet.shade, 0, o.layer);
      gl.viewport(0, 0, o.sheet.side, o.sheet.side);
      // It isn't read in this pass, but it mustn't be bound where it could be while it's drawn to.
      gl.activeTexture(gl.TEXTURE0 + UNITS.uShade);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, o.sheet.shade);
      gl.useProgram(halve.program);
      gl.uniform1i(halve.at.uLayer, o.layer);
      for (let l = 1; l < o.sheet.levels; l++) {
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_BASE_LEVEL, l - 1);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAX_LEVEL, l - 1);
        gl.uniform1i(halve.at.uLevel, 0);
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, o.sheet.shade, l, o.layer);
        gl.viewport(0, 0, o.sheet.side >> l, o.sheet.side >> l);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_BASE_LEVEL, 0);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAX_LEVEL, 1000);
      o.sheet.shaded[o.layer] = o.mark;
      this.left--;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** How many regions' shade is still old. */
  left = 0;

  private around(sheet: Sheet, r: Region): Int32Array {
    const out = new Int32Array(9);
    for (let i = 0; i < 9; i++) out[i] = sheet.places.get(keyOf(r.x + (i % 3) - 1, r.z + Math.floor(i / 3) - 1)) ?? -1;
    return out;
  }

  // Drawing.

  draw({ matrix, eye }: Looking) {
    const { gl, limits } = this;
    const groups: { region: Region; sheet: Sheet; patches: Patches[] }[] = [];
    for (const [key, r] of this.regions) {
      const x = r.x * REGION - eye[0];
      const z = r.z * REGION - eye[2];
      if (!inView(matrix, x, r.low - 8 - eye[1], z, x + REGION, r.top + 2 - eye[1], z + REGION)) continue;
      const sheet = this.full.places.has(key) ? this.full : this.coarse;
      const up = Math.max(0, eye[1] - r.top);
      const off = Math.hypot(Math.max(0, x, -x - REGION), up, Math.max(0, z, -z - REGION));
      const whole = r.shown.every((s) => s === 0);
      const patches: Patches[] = [];
      const add = (steps: boolean, side: number, tx: number, tz: number, shown: number, wide: number) => {
        let p = patches.find((q) => q.steps === steps && q.side === side && q.list[3] === wide);
        if (!p) patches.push((p = { steps, side, list: [] }));
        p.list.push(tx, tz, shown, wide);
      };
      if (whole && (sheet === this.coarse || off > limits.smooth * 2)) add(false, off < limits.smooth * 5 ? 128 : 64, 0, 0, 0, REGION);
      else {
        for (let i = 0; i < 64; i++) {
          const shown = r.shown[i];
          const steps = sheet === this.full;
          // Rock stays when a tile's blocks are in, since they have none of it.
          if (shown >= 1 && (r.whole[i] || (!steps && !this.roofed))) continue;
          const tx = (i & 7) * TILE;
          const tz = (i >> 3) * TILE;
          if (!inView(matrix, x + tx, r.lows[i] - 8 - eye[1], z + tz, x + tx + TILE, r.tops[i] + 2 - eye[1], z + tz + TILE)) continue;
          const d = Math.hypot(Math.max(0, x + tx, -x - tx - TILE), up, Math.max(0, z + tz, -z - tz - TILE));
          if (steps && d < limits.steps) add(true, 64, tx, tz, shown, TILE);
          else if (shown < 1 || this.roofed) add(false, !steps ? 16 : d < limits.smooth ? 64 : d < limits.smooth * 2 ? 32 : 16, tx, tz, shown, TILE);
        }
      }
      if (patches.length) groups.push({ region: r, sheet, patches });
    }
    let program: Program | undefined;
    let bound: Sheet | undefined;
    this.bindMist();
    if (this.roofed) {
      // The sides of the rock lie where the walls of rooms are, which go before them.
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1.5, 2);
    }
    for (const steps of [true, false]) {
      for (const { region: r, sheet, patches } of groups) {
        for (const p of patches) {
          if (p.steps !== steps) continue;
          if (bound !== sheet) sheet.bind();
          bound = sheet;
          const use = steps ? this.programs.steps : this.programs.smooth;
          if (program !== use) gl.useProgram(use.program);
          program = use;
          gl.uniform3f(use.at.uOrigin, r.x * REGION - eye[0], 0, r.z * REGION - eye[2]);
          gl.uniform1iv(use.at.uAround, this.around(sheet, r));
          gl.uniform1f(use.at.uCell, sheet.cell);
          gl.uniform1i(use.at.uLayer, sheet.places.get(keyOf(r.x, r.z))!);
          gl.uniform1i(use.at.uSide, p.side);
          gl.uniform1i(use.at.uFirst, 0);
          gl.uniform4fv(use.at.uPatches, p.list);
          const grid = this.grid(steps, p.side);
          gl.bindVertexArray(grid.array);
          gl.drawElementsInstanced(gl.TRIANGLES, grid.count, gl.UNSIGNED_INT, 0, p.list.length / 4);
        }
      }
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.bindVertexArray(null);
  }

  // The corners of a patch, which the shader puts in place by their numbers alone.
  private grid(steps: boolean, across: number) {
    const name = `${steps} ${across}`;
    let g = this.grids.get(name);
    if (g) return g;
    const { gl } = this;
    let out: Uint32Array;
    let n = 0;
    if (steps) {
      const side = across + 1;
      out = new Uint32Array(across * across * 6 + across * side * 12);
      const quad = (a: number) => {
        out[n++] = a;
        out[n++] = a + 1;
        out[n++] = a + 2;
        out[n++] = a;
        out[n++] = a + 2;
        out[n++] = a + 3;
      };
      for (let z = 0; z < side; z++) {
        for (let x = 0; x < side; x++) {
          const a = (z * side + x) * 12;
          if (x < across && z < across) quad(a);
          if (z < across) quad(a + 4);
          if (x < across) quad(a + 8);
        }
      }
    } else {
      const side = across + 4;
      out = new Uint32Array((side - 1) * (side - 1) * 6);
      for (let z = 0; z < side - 1; z++) {
        for (let x = 0; x < side - 1; x++) {
          const a = z * side + x;
          out[n++] = a;
          out[n++] = a + side;
          out[n++] = a + 1;
          out[n++] = a + 1;
          out[n++] = a + side;
          out[n++] = a + side + 1;
        }
      }
    }
    g = { array: gl.createVertexArray()!, indexes: gl.createBuffer()!, count: n, bytes: out.byteLength };
    gl.bindVertexArray(g.array);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.indexes);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, out, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.grids.set(name, g);
    return g;
  }
}

function blank(x: number, z: number, ground: Ground): Region {
  return {
    x, z, ground, low: 0, top: 0, lows: new Int16Array(64), tops: new Int16Array(64), whole: new Uint8Array(64),
    chunks: new Uint8Array(CHUNKS * CHUNKS), rough: null, carved: null, misty: new Uint8Array(64), shown: new Float32Array(64), painted: 0, beside: 0,

  };
}
