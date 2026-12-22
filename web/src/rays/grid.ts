// The blocks around what's looked at as a grid on the graphics card, for rays to go through. Each cell has
// its colour and what it does to light. Where single blocks aren't in, it's made from coarser ones or
// from the land's heights, so nothing's ever missing. It covers 256 × 128 × 256 cells of one, two or
// four blocks, by how far off the view is.
import { FLUID, SOLID } from "../look";
import type { Vec3 } from "../math";
import type { Blocks } from "../ready";
import { TILE, type Tile } from "../tile";
import { Blocked } from "../walk";

export const WIDE = 256;
export const HIGH = 128;
/** A cell for each 4 × 4 × 4 of the others says whether there's anything in them at all. */
const BRICK = 4;
/** The most lamps that light things by themselves. */
export const LAMPS = 48;
/** More full blocks that glow than this in a tile are a sea of lava, which is found by chance often enough. */
const FEW = 40;

// What a cell does to light, in the last of its four bytes. Added to these, 64 has only its lower half
// stop light, and 128 its upper half.
export const PLANT = 1;
export const WET = 2;
export const GLASS = 3;
export const LEAVES = 4;
export const DULL = 10;
export const SMOOTH = 11;
export const METAL = 12;
export const ICE = 13;
/** From here on it glows, by its level: a whole block that's among the lamps, something small, or one of a sea. */
export const LAMP = 16;
export const FLAME = 32;
export const LAVA = 48;

const METALS = /(^|_)(gold|iron|copper|netherite)_block$|(^|_)(cut_copper|copper_bulb|copper_grate|chiseled_copper|copper)$/;
const SMOOTHS = /^(polished_|smooth_|quartz|chiseled_quartz|diamond_block|emerald_block|lapis_block|redstone_block|obsidian|crying_obsidian|amethyst_block|budding_amethyst|dark_prismarine|prismarine|black_glazed|sea_lantern)|_glazed_terracotta$|_concrete$/;


interface Kind {
  color: Vec3;
  /** Which of the biome's colours it takes: grass, foliage, dry leaves or water, or -1. */
  tint: number;
  does: number;
  /** Its light's colour, if it glows. */
  lamp: Vec3 | null;
}

export interface Lamp {
  at: Vec3;
  /** How bright, from 0 to 15, and whether it's a whole block. */
  level: number;
  whole: boolean;
  color: Vec3;
}

/** What the grid is made from, for a square of 64 blocks: a tile and what its cells are wide, if there's one. */
export interface Square {
  tile: Tile;
  cell: number;
  x: number;
  z: number;
  serial: number;
}

export interface Source {
  blocks: Blocks;
  square(tx: number, tz: number): Square | null;
  ground(x: number, z: number): number | null;
  topAt(x: number, z: number): number;
  biomeAt(x: number, z: number): string;
}

const bytes = (v: Vec3) => v.map((n) => Math.max(0, Math.min(255, Math.round(n)))) as Vec3;

export class Grid {
  /** Where its low corner is, in blocks, and how many a cell is wide. */
  low: Vec3 = [0, 0, 0];
  cell = 1;
  /** Counts up whenever something in it changes. */
  version = 0;
  lamps: Lamp[] = [];

  readonly cells: WebGLTexture;
  readonly bricks: WebGLTexture;
  private readonly kinds = new Map<number, Kind>();
  private slots = new Map<string, { from: string; lamps: Lamp[] }>();
  private readonly data: Uint8Array;
  private readonly rough: Uint8Array;
  private shapes: Blocked | null = null;
  private known: Blocks | null = null;

  constructor(private readonly gl: WebGL2RenderingContext, private readonly unit: number) {
    const make = (format: number, by: number) => {
      const t = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_3D, t);
      gl.texStorage3D(gl.TEXTURE_3D, 1, format, WIDE / by, HIGH / by, WIDE / by);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT], [gl.TEXTURE_WRAP_R, gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_3D, k, v);
      return t;
    };
    this.cells = make(gl.RGBA8, 1);
    this.bricks = make(gl.R8, BRICK);
    this.data = new Uint8Array(TILE * TILE * HIGH * 4);
    this.rough = new Uint8Array((TILE / BRICK) ** 2 * (HIGH / BRICK));
  }

  end() {
    this.gl.deleteTexture(this.cells);
    this.gl.deleteTexture(this.bricks);
  }

  get bytes(): number {
    return WIDE * WIDE * HIGH * 4;
  }

  /** What a kind of block does to light. Its colour is its top's, since that's what the sky lights. */
  private kindOf(blocks: Blocks, id: number, colors: Uint8Array): Kind {
    let k = this.kinds.get(id);
    if (k) return k;
    const { name } = blocks.get(id);
    const short = name.slice(name.indexOf(":") + 1);
    const flags = blocks.flags[id] ?? 0;
    const glow = flags >> 4;
    const quads = blocks.bake(id)[0] ?? [];
    const of = quads.filter((q) => q.dir === 1);
    const sum: Vec3 = [0, 0, 0];
    let tint = -1;
    const list = of.length ? of : quads;
    for (const q of list) {
      for (let i = 0; i < 3; i++) sum[i] += (colors[q.layer * 4 + i] * (q.color ? q.color[i] : 255)) / 255;
      tint = Math.max(tint, q.tint);
    }
    // Which of the biome's colours a tint stands for isn't kept in a quad, so it's told by the name.
    const takes = tint < 0 ? -1 : /leaves|vine/.test(short) ? 1 : short === "leaf_litter" ? 2 : 0;
    let color = sum.map((v) => v / Math.max(1, list.length)) as Vec3;
    let does = PLANT;
    const fluid = (flags & FLUID) !== 0 || short === "water" || short === "bubble_column";
    if (short === "lava") {
      color = [255, 110, 24];
      does = LAVA + 15;
    } else if (fluid) {
      does = WET;
      color = [60, 90, 160];
    } else if (/leaves$/.test(short)) does = LEAVES;
    else if (/glass$/.test(short)) {
      does = GLASS;
      // Clear glass takes next to nothing away, and a stained one all but its own colour.
      if (short === "glass") color = [245, 250, 250];
      else {
        const most = Math.max(...color, 1);
        color = color.map((v) => 255 * (v / most) ** 1.6) as Vec3;
      }
    } else if (/(^|_)ice$/.test(short)) does = ICE;
    else {
      const boxes = this.shapes!.shapeOf(id);
      const [low, top] = boxes.reduce(([a, b], box) => [Math.min(a, box[1]), Math.max(b, box[4])], [1, 0]);
      const whole = (flags & SOLID) !== 0 || boxes.some((b) => b[3] - b[0] > 0.8 && b[5] - b[2] > 0.8);
      const type = METALS.test(short) ? METAL : SMOOTHS.test(short) ? SMOOTH : DULL;
      if (whole && top - low > 0.2) {
        // Stairs count as their lower half, so light reaches the step.
        const part = boxes.length > 1 ? 64 : top < 0.7 ? 64 : low > 0.3 ? 128 : 0;
        does = glow ? LAMP + glow : type + part;
      } else if (glow) does = FLAME + glow;
    }
    const lamp: Vec3 | null = !glow && short !== "lava" ? null
      : /soul/.test(short) ? [0.25, 0.75, 1]
      : /redstone|crimson|nether_portal/.test(short) ? (short === "nether_portal" ? [0.6, 0.25, 1] : [1, 0.18, 0.08])
      : /sea_lantern|beacon|conduit|end_rod|prismarine/.test(short) ? [0.7, 0.92, 1]
      : /amethyst|crying|respawn|end_portal|ender/.test(short) ? [0.65, 0.4, 1]
      : /lichen|verdant|warped/.test(short) ? [0.45, 0.95, 0.75]
      : /ochre|froglight|shroomlight|glowstone/.test(short) ? [1, 0.72, 0.36]
      : /copper/.test(short) && /torch|lantern/.test(short) ? [0.45, 1, 0.6]
      : [1, 0.58, 0.24];
    k = { color: bytes(color), tint: takes, does, lamp };
    this.kinds.set(id, k);
    return k;
  }

  /**
   * Moves the grid so that a place is near its middle, and makes anew what's changed in it, for as
   * long as it's given. Says whether all of it is there.
   */
  follow(middle: Vec3, cell: number, source: Source, colors: Uint8Array, ms: number): boolean {
    const { gl } = this;
    if (this.known !== source.blocks) {
      this.known = source.blocks;
      this.kinds.clear();
      this.slots.clear();
      this.shapes = new Blocked({ blockAt: () => 0, ground: () => null, opens: () => true, covered: false }, source.blocks);
    }
    const wide = WIDE * cell;
    const low: Vec3 = [
      (Math.round(middle[0] / TILE) - wide / TILE / 2) * TILE,
      Math.floor((middle[1] / cell - HIGH / 2) / 16) * 16 * cell,
      (Math.round(middle[2] / TILE) - wide / TILE / 2) * TILE,
    ];
    if (cell !== this.cell || low[1] !== this.low[1]) {
      this.slots.clear();
      this.version++;
    }
    this.cell = cell;
    this.low = low;
    const across = wide / TILE;
    const [tx, tz] = [low[0] / TILE, low[2] / TILE];
    const start = performance.now();
    const next = new Map<string, { from: string; lamps: Lamp[] }>();
    const todo: { x: number; z: number; key: string; from: string; square: Square | null; far: number }[] = [];
    for (let z = tz; z < tz + across; z++) {
      for (let x = tx; x < tx + across; x++) {
        const key = `${x},${z}`;
        const square = source.square(x, z);
        const from = square ? `${square.cell} ${square.serial}` : source.ground(x * TILE + 32, z * TILE + 32) === null ? "none" : "land";
        const old = this.slots.get(key);
        if (old) next.set(key, old);
        if (old?.from !== from) todo.push({ x, z, key, from, square, far: Math.hypot((x + 0.5) * TILE - middle[0], (z + 0.5) * TILE - middle[2]) });
      }
    }
    this.slots = next;
    todo.sort((a, b) => a.far - b.far);
    let done = 0;
    for (const t of todo) {
      if (done && performance.now() - start > ms) break;
      const lamps = this.fill(t.x, t.z, t.square, source, colors);
      this.slots.set(t.key, { from: t.from, lamps });
      done++;
    }
    if (done) {
      this.version++;
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    }
    return done === todo.length;
  }

  /** The lamps that matter most at a place: the brightest and the nearest. */
  choose(at: Vec3) {
    const all: { lamp: Lamp; much: number }[] = [];
    for (const s of this.slots.values()) {
      for (const lamp of s.lamps) {
        const off = (lamp.at[0] - at[0]) ** 2 + (lamp.at[1] - at[1]) ** 2 + (lamp.at[2] - at[2]) ** 2;
        all.push({ lamp, much: lamp.level ** 2 / (off + 60) });
      }
    }
    all.sort((a, b) => b.much - a.much);
    this.lamps = all.slice(0, LAMPS).map((a) => a.lamp);
  }

  // Puts a square of 64 blocks in its place in the grid, and gives the lamps in it.
  private fill(tx: number, tz: number, square: Square | null, source: Source, colors: Uint8Array): Lamp[] {
    const { gl, data, rough, cell } = this;
    const side = TILE / cell;
    const bottom = this.low[1] / cell;
    data.fill(0, 0, side * side * HIGH * 4);
    rough.fill(0);
    const lamps: Lamp[] = [];
    const tints = new Map<string, Vec3[]>();
    const tintOf = (name: string) => {
      let t = tints.get(name);
      if (!t) {
        const b = source.blocks.biome(name);
        t = [b.grass, b.foliage, b.dry, b.water] as Vec3[];
        tints.set(name, t);
      }
      return t;
    };
    const wrapped = (y: number) => ((y % HIGH) + HIGH) % HIGH;
    // `x` and `z` in the square's cells, and `y` in the world's.
    const put = (x: number, y: number, z: number, k: Kind, biome: string) => {
      const row = wrapped(y);
      const at = (z * HIGH + row) * side + x;
      const o = at * 4;
      const t = k.tint >= 0 ? tintOf(biome)[k.tint] : null;
      for (let i = 0; i < 3; i++) data[o + i] = t ? (k.color[i] * t[i]) / 255 : k.color[i];
      data[o + 3] = k.does;
      if (k.does !== PLANT && k.does !== WET) rough[((z >> 2) * (HIGH / BRICK) + (row >> 2)) * (side / BRICK) + (x >> 2)] = 255;
    };
    const glows = (k: Kind, x: number, y: number, z: number) => {
      if (k.lamp && k.does < LAVA) lamps.push({ at: [x + 0.5, y + (k.does >= FLAME ? 0.6 : 0.5), z + 0.5], level: k.does & 15 || 15, whole: k.does < FLAME, color: k.lamp });
    };
    if (square) {
      const { tile, cell: big } = square;
      // Where the square lies in the tile, in the tile's cells.
      const x0 = (tx * TILE - square.x) / big;
      const z0 = (tz * TILE - square.z) / big;
      const part = TILE / big;
      for (let row = 0; row < tile.high; row++) {
        const y = Math.floor((tile.floor + row * big) / cell);
        const tall = Math.max(1, big / cell);
        if (y + tall <= bottom || y >= bottom + HIGH) continue;
        for (let b = tile.rows[row]; b < tile.rows[row + 1]; b++) {
          const spot = tile.spots[b];
          const x = (spot & (TILE - 1)) - x0;
          const z = (spot >> 6) - z0;
          if (x < 0 || z < 0 || x >= part || z >= part) continue;
          const k = this.kindOf(source.blocks, tile.palette[tile.kinds[b]], colors);
          if (cell > 1 && k.does === PLANT) continue;
          const biome = tile.biomeNames[tile.biomes[(((spot >> 6) >> 2) + 4) * 24 + ((spot & 63) >> 2) + 4]] ?? "";
          if (big <= cell) put(Math.floor((x * big) / cell), y, Math.floor((z * big) / cell), k, biome);
          else for (let j = 0; j < tall; j++) for (let c = 0; c < tall; c++) for (let a = 0; a < tall; a++) if (y + j >= bottom && y + j < bottom + HIGH) put(x * tall + a, y + j, z * tall + c, k, biome);
          if (big === 1) glows(k, square.x + (spot & 63), tile.floor + row, square.z + (spot >> 6));
        }
      }
    } else {
      for (let z = 0; z < side; z++) {
        for (let x = 0; x < side; x++) {
          const [wx, wz] = [tx * TILE + x * cell, tz * TILE + z * cell];
          const h = source.ground(wx, wz);
          const top = h === null ? 0 : source.topAt(wx, wz);
          if (h === null || !top) continue;
          const k = this.kindOf(source.blocks, top, colors);
          const solid = k.does === PLANT ? { ...k, does: DULL } : k;
          const y = Math.floor(h / cell);
          for (let d = 0; d < 10; d++) if (y - d >= bottom && y - d < bottom + HIGH) put(x, y - d, z, solid, source.biomeAt(wx, wz));
        }
      }
    }
    // Many whole ones are a sea, and light what's around them without being counted one by one.
    const whole = lamps.filter((l) => l.whole).length;
    if (whole > FEW) {
      for (let i = 3; i < side * side * HIGH * 4; i += 4) if ((data[i] & 63) >= LAMP && (data[i] & 63) < FLAME) data[i] += LAVA - LAMP;
    }
    gl.activeTexture(gl.TEXTURE0 + this.unit);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const at = (t: number) => ((((t * TILE) / cell) % WIDE) + WIDE) % WIDE;
    gl.bindTexture(gl.TEXTURE_3D, this.cells);
    gl.texSubImage3D(gl.TEXTURE_3D, 0, at(tx), 0, at(tz), side, HIGH, side, gl.RGBA, gl.UNSIGNED_BYTE, data.subarray(0, side * side * HIGH * 4));
    gl.bindTexture(gl.TEXTURE_3D, this.bricks);
    gl.texSubImage3D(gl.TEXTURE_3D, 0, at(tx) / BRICK, 0, at(tz) / BRICK, side / BRICK, HIGH / BRICK, side / BRICK, gl.RED, gl.UNSIGNED_BYTE, rough.subarray(0, (side / BRICK) ** 2 * (HIGH / BRICK)));
    return whole > FEW ? lamps.filter((l) => !l.whole) : lamps;
  }
}

/** A lamp's colour as light adds up, by its level. */
export const shining = (l: Lamp): Vec3 => l.color.map((c) => c * (l.level / 15) ** 2) as Vec3;
