// A tile's blocks turned into faces. Runs in workers, so the page never stops for it.
import {
  ACROSS, COLORS, CUT_PASS, DIM, FACING, FIRST, GLOWS, INNER, KIND, LEAVES, LOWERED, type Mesh, MORE, ODD, OPEN, OVER, PLACE_OF, SHADED, SIDES, SINK, SOLID_PASS, STEPS, TURN, TWIN, VARIED, WATER, WATER_PASS,
} from "./faces/layout";
import { Pile, Words } from "./faces/pile";
import { FLUID, OPAQUE, SOLID } from "./look";
import { type Baked, type Biome, type Blocks, OWN, type Quad, UP } from "./ready";
import { type Tile, readTile, TILE } from "./tile";
import { type BiomeColors, type Rgb, swampGrass, tintOf } from "./tint";

export type { Mesh };

const WHITE = 0xffffff;
const packed = (c: Rgb) => Math.round(c[0]) | (Math.round(c[1]) << 8) | (Math.round(c[2]) << 16);

/** One face of a state, with all that's the same wherever it's drawn worked out. */
interface Part {
  /** Its number among all the parts there are, for finding it among a tile's looks. */
  id: number;
  group: number;
  /** Whether it's a cube's whole side. Any other is a quad with its own corners. */
  cube: boolean;
  /** What the shaders read of it, but for the colour of its biome. A quad with a twin has both. */
  words: Uint32Array;
  /** The bit of the side it's hidden with, or 0, and the side whose light it has on a solid block. */
  bit: number;
  side: number;
  cull: number;
  glow: boolean;
  /** Which of the biome's colours it takes: a place in `KINDS`, or 0 for none. */
  tint: number;
  /** Where on its cell's side it lies, if it's no cube's but right on it, so that what's beside it may hide it. */
  wall: Wall | null;
}

const KINDS: (keyof BiomeColors | "")[] = ["", "grass", "foliage", "dry", "water"];

const NONE = 0;
const WATERY = 1;
const LAVA = 2;

/** What there is to know about a state to draw it. */
interface Known {
  solid: boolean;
  leaves: boolean;
  /** The fluid it is, or that it stands in, and how high that is, in ninths. */
  fluid: number;
  plain: boolean;
  amount: number;
  falls: boolean;
  glow: number;
  looks: Part[][];
  /** For a solid cube with one look: the part each side has. */
  sides: Part[] | null;
  /** The sides its own model covers whole, so water in it doesn't show there. */
  covers: number;
  /** Whether water runs round it rather than through it. */
  blocks: boolean;
  /** Whether water beside it is drawn as seen through glass. */
  clear: boolean;
  baked: Baked;
  /** Which of its biome's colours it takes, or its own. */
  tint: number;
  color: number;
  /** Above level 0: the part each side has. */
  far: (Part | null)[] | null;
  /** For each side, how much of it something solid covers in every look it can have. */
  walls: Wall[][] | null;
  /** The same with those that have holes. */
  alike: Wall[][] | null;
}

/** A part of a cell's side: from where to where, across it both ways. */
type Wall = [number, number, number, number];

// The blocks the game moves off the middle of their place, by up to a quarter of a block sideways,
// and those it also lowers. The shaders work out how far from where they are.
export const SWAY = /^minecraft:(mangrove_propagule|short_grass|fern|short_dry_grass|tall_dry_grass|tall_seagrass|dandelion|golden_dandelion|torchflower|poppy|blue_orchid|allium|azure_bluet|(red|orange|white|pink)_tulip|oxeye_daisy|cornflower|wither_rose|lily_of_the_valley|sunflower|lilac|rose_bush|peony|tall_grass|large_fern|pitcher_plant|bamboo_sapling|bamboo|warped_roots|nether_sprouts|crimson_roots|pointed_dripstone|sulfur_spike|small_dripleaf|hanging_roots|(open|closed)_eyeblossom)$/;
export const SINKS = /^minecraft:(short_grass|fern|short_dry_grass|tall_dry_grass|small_dripleaf)$/;

const STEP = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];

// The game picks a block's look by a number worked out from its place. It counts in 64 bits, which
// numbers here can't, so this does it in parts of 24. The shaders do the same for whole cubes.

const PART = 16777216;

/** The game's own choice among `n` looks for the block at `x`, `y`, `z`. */
export function pick(x: number, y: number, z: number, n: number): number {
  const a = Math.imul(x, 3129871);
  const b = z * 116129781;
  const low = a ^ (b | 0) ^ y;
  const high = (a >> 31) ^ Math.floor(b / 4294967296) ^ (y >> 31);
  const l0 = low & 0xffffff;
  const l1 = ((low >>> 24) | (high << 8)) & 0xffffff;
  const l2 = high >>> 16;
  // (l * 42317861 + 11) * l
  let t = l0 * 8763429 + 11;
  const m0 = t % PART;
  t = l1 * 8763429 + l0 * 2 + Math.floor(t / PART);
  const m1 = t % PART;
  const m2 = (l2 * 8763429 + l1 * 2 + Math.floor(t / PART)) % 65536;
  t = m0 * l0;
  const p0 = t % PART;
  t = m0 * l1 + m1 * l0 + Math.floor(t / PART);
  const p1 = t % PART;
  const p2 = (m0 * l2 + m1 * l1 + m2 * l0 + Math.floor(t / PART)) % 65536;
  // The top 48 bits seed the game's random numbers, and the first of them picks.
  const s0 = (((p0 >>> 16) | (p1 << 8)) & 0xffffff) ^ 0xece66d;
  const s1 = (((p1 >>> 16) | (p2 << 8)) & 0xffffff) ^ 0x5de;
  t = s0 * 0xece66d + 11;
  const n0 = t % PART;
  const n1 = (s1 * 0xece66d + s0 * 0x5de + Math.floor(t / PART)) % PART;
  const bits = n1 * 128 + (n0 >>> 17);
  return (n & (n - 1)) === 0 ? Math.floor((bits / 2147483648) * n) : bits % n;
}

/** What the game moves a plant at `x`, `z` by, in the low 12 bits: four each for x, down and z. */
export function shift(x: number, z: number): number {
  const l = Math.imul(x, 3129871) ^ Math.imul(z, 116129781);
  return ((Math.imul(Math.imul(l, l), 42317861) + Math.imul(l, 11)) >>> 16) & 0xfff;
}

/** What `mesh` works with while it does a tile. */
interface Work {
  tile: Tile;
  /** Where its first cell is in the world, and how many blocks wide each is. */
  x0: number;
  z0: number;
  size: number;
  known: Known[];
  /** Which layer each of the mesher's grids has, or -1. */
  has: Int32Array;
}

/** A biome's colour over a tile: one for all of it, or a grid of them and where it stays the same. */
interface Colors {
  one: number;
  grid: Int32Array;
  area: Int32Array;
}

export class Mesher {
  private readonly still: number[];
  private readonly flows: number[][];
  private readonly overlay: number;
  private readonly known: (Known | undefined)[] = [];
  private readonly grids = [0, 1, 2].map(() => new Int32Array(TILE * TILE));

  // The parts there are, by what's in them, and where each is among the tile's looks, or -1.
  private readonly parts = new Map<string, Part>();
  private slots = new Int32Array(1024).fill(-1);
  private readonly used: number[] = [];
  private readonly pile = new Pile();
  private readonly cubes = new Words();
  private readonly quads = new Words();
  /** For each cube's look in the tile, which of the biome's colours it takes. */
  private readonly tints = new Uint8Array(65536);
  private readonly colors: (Colors | null)[] = [null, null, null, null, null];
  // The quads made up for this tile's fluids, found by what's in them.
  private readonly made = new Int32Array(4096).fill(-1);
  private readonly madeAt: number[] = [];
  private readonly corners = new Uint32Array(10);
  private readonly fluids: Part[][] = [];

  constructor(private readonly blocks: Blocks) {
    this.still = [-1, ...blocks.still];
    this.flows = [[], ...blocks.flows];
    this.overlay = blocks.overlay;
    // A fluid's sides as whole cubes, for where it's calm, and for all of it from far off: six
    // that reach the top of their cell, and then the same with the surface where it is.
    for (const fluid of [WATERY, LAVA]) {
      const list: Part[] = [];
      const lava = fluid === LAVA;
      if (this.still[fluid] >= 0) {
        for (let i = 0; i < 12; i++) {
          const look = this.still[fluid] | ((i % 6) << FACING) | SHADED | (lava ? GLOWS : WATER);
          const pass = lava ? SOLID_PASS : WATER_PASS;
          const color = WHITE | (i % 6 === 0 ? 4 << TURN : 0) | (i > 5 ? LOWERED : 0);
          list.push(this.part(FIRST[pass] + PLACE_OF[i % 6], true, [look, color], i % 6, i % 6, false, lava ? 0 : 4));
        }
      }
      this.fluids[fluid] = list;
    }
  }

  private biome(name: string): Biome {
    return this.blocks.biome(name);
  }

  // The part with this in it, which many states can share.
  private part(group: number, cube: boolean, words: number[], cull: number, side: number, glow: boolean, tint: number, wall: Wall | null = null): Part {
    const key = `${group},${cull},${side},${glow},${tint},${words}`;
    let made = this.parts.get(key);
    if (!made) {
      made = { id: this.parts.size, group, cube, words: Uint32Array.from(words), bit: cull < 0 ? 0 : 1 << cull, side, cull, glow, tint, wall };
      this.parts.set(key, made);
      if (made.id >= this.slots.length) {
        const more = new Int32Array(this.slots.length * 2).fill(-1);
        more.set(this.slots);
        this.slots = more;
      }
    }
    return made;
  }

  private know(id: number): Known {
    const had = this.known[id];
    if (had) return had;
    const state = this.blocks.get(id);
    const flags = this.blocks.flags[id] ?? 0;
    const { name } = state;
    const baked: Baked = this.blocks.bake(id);
    const tint = tintOf(state);
    const plain = name === "minecraft:water" || name === "minecraft:lava" || name === "minecraft:bubble_column";
    const level = name === "minecraft:bubble_column" ? 0 : Number(state.props.level ?? 0);
    let covers = 0;
    for (const q of baked[0]) if (q.cull >= 0 && q.pass === OPAQUE && isWhole(q)) covers |= 1 << q.cull;
    const made: Known = {
      solid: (flags & SOLID) !== 0,
      leaves: name.endsWith("_leaves"),
      fluid: name === "minecraft:lava" ? LAVA : plain || flags & FLUID ? WATERY : NONE,
      plain,
      amount: plain && level > 0 && level < 8 ? 8 - level : 8,
      falls: plain && level >= 8,
      glow: flags >> 4,
      looks: [],
      sides: null,
      covers,
      blocks: baked[0].some((q) => q.cull >= 0),
      clear: /_leaves$|glass$|^minecraft:(\w*ice|slime_block|honey_block)$/.test(name),
      baked,
      tint: typeof tint === "string" ? KINDS.indexOf(tint) : 0,
      color: typeof tint === "string" ? WHITE : packed(tint),
      far: null,
      walls: null,
      alike: null,
    };
    const sway = !SWAY.test(name) ? 0 : /_dripstone$|_spike$/.test(name) ? 1 : 2;
    const sink = !SINKS.test(name) ? 0 : name.endsWith("dripleaf") ? 1 : 2;
    const looks = turning(baked);
    made.looks = looks.quads.map((quads) => this.compile(made, quads, looks.turns, (sway << MORE) | (sink << SINK)));
    if (made.solid && made.looks.length === 1) {
      const [only] = made.looks;
      const sides = [0, 1, 2, 3, 4, 5].map((d) => only.find((p) => p.cube && p.cull === d));
      if (only.length === 6 && sides.every((p) => p)) made.sides = sides as Part[];
    }
    this.known[id] = made;
    return made;
  }

  // The parts of one look of a state. `turns` has how its sides are turned when that's by their place.
  private compile(kind: Known, quads: Quad[], turns: (number[] | null)[], moved: number): Part[] {
    const out: Part[] = [];
    const done = new Set<Quad>();
    const tint = (q: Quad) => (q.tint >= 0 ? kind.tint : 0);
    const color = (q: Quad) => (q.tint === OWN ? (q.color ? packed(q.color) : WHITE) : q.tint < 0 ? WHITE : kind.color);
    const flags = (q: Quad) => q.layer | (q.dir << FACING) | (q.shade ? SHADED : 0) | (q.glow || kind.glow > 0 ? GLOWS : 0);
    for (const q of quads) {
      if (done.has(q)) continue;
      done.add(q);
      const turn = turnOf(q);
      if (turn >= 0) {
        let look = flags(q);
        let from = q;
        if (turns[q.cull]) look |= VARIED | (turns[q.cull]!.reduce((n, t, k) => n | (t << (k * 3)), 0) << MORE);
        else if (q.pass === OPAQUE && kind.solid) {
          // What's laid over a side is drawn with it, if it's lit the same.
          const over = quads.find((o) => o !== q && !done.has(o) && o.pass === CUT_PASS && o.cull === q.cull && turnOf(o) === turn && o.shade === q.shade && o.glow === q.glow);
          if (over && q.tint < 0 && q.tint !== OWN) {
            done.add(over);
            look |= OVER | (over.layer << MORE);
            from = over;
          }
        }
        const words = [look, color(from) | (turns[q.cull] ? 0 : turn << TURN)];
        out.push(this.part((kind.leaves && q.pass === CUT_PASS ? LEAVES : FIRST[q.pass]) + PLACE_OF[q.cull], true, words, q.cull, q.cull, q.glow, tint(from)));
        continue;
      }
      const words = [...cornersOf(q), (flags(q) | moved) >>> 0, color(q)];
      // The same quad from behind, as plants have, goes with it: only one of them can be seen.
      const twin = quads.find((o) => !done.has(o) && o.pass === q.pass && o.cull === q.cull && o.glow === q.glow && tint(o) === tint(q) && color(o) === color(q) && isBack(q, o));
      if (twin && (!kind.solid || q.cull >= 0 || twin.dir === q.dir)) {
        done.add(twin);
        words[8] |= TWIN;
        words.push(...cornersOf(twin), (flags(twin) | moved) >>> 0, color(twin));
      }
      // One that's seen from behind too shows from inside its own block, whatever's beside it.
      out.push(this.part(ODD[q.pass], false, words, q.cull, q.cull >= 0 ? q.cull : q.dir, q.glow, tint(q), twin ? null : wallOf(q, q.cull)));
    }
    return out;
  }

  // Where a part is among the tile's looks. It goes there the first time, with its biome's colour if
  // that's the same all over.
  private slot(work: Work, part: Part): number {
    const had = this.slots[part.id];
    if (had >= 0) return had;
    const { words, cube, tint } = part;
    const to = cube ? this.cubes : this.quads;
    const n = words.length;
    const slot = cube ? to.at >> 1 : to.at / 10;
    to.room(n);
    to.list.set(words, to.at);
    if (tint) {
      const { one } = this.colorsOf(work, tint);
      for (let i = cube ? 1 : 9; i < n; i += 10) {
        const w = to.at + i;
        to.list[w] = (words[i] & ~WHITE) | (one >= 0 ? one : tint << KIND);
      }
      if (cube) this.tints[slot] = one >= 0 ? 0 : tint;
    } else if (cube) this.tints[slot] = 0;
    to.at += n;
    this.slots[part.id] = slot;
    this.used.push(part.id);
    return slot;
  }

  /**
   * The tile's faces. Above `level` 0 its cells are 2, 4 or 8 blocks wide and only hold what's a
   * whole cube, and places in the mesh are in cells.
   */
  mesh(tile: Tile, tx: number, tz: number, level = 0): Mesh {
    const work: Work = {
      tile,
      x0: (tx * TILE) << level,
      z0: (tz * TILE) << level,
      size: 1 << level,
      known: Array.from(tile.palette, (id) => this.know(id)),
      has: new Int32Array([-1, -1, -1]),
    };
    for (const id of this.used) this.slots[id] = -1;
    this.used.length = 0;
    for (const at of this.madeAt) this.made[at] = -1;
    this.madeAt.length = 0;
    this.cubes.at = this.quads.at = 0;
    this.colors.fill(null);
    this.pile.start(level > 0);
    this.pile.high(tile.rows);
    const { low, top } = level > 0 ? this.coarse(work) : this.fine(work);
    // The biomes' colours go along only if they change within the tile.
    let grid: Uint32Array | null = null;
    for (let k = 1; k < 5; k++) {
      const c = this.colors[k];
      if (!c || c.one >= 0) continue;
      grid ??= new Uint32Array(COLORS * COLORS * 4);
      // Two of them to a texel: grass and foliage first, and then dry leaves and water.
      const from = k > 2 ? COLORS * COLORS * 2 : 0;
      for (let i = 0; i < COLORS * COLORS; i++) grid[from + i * 2 + ((k - 1) & 1)] = c.grid[i];
    }
    return { ...this.pile.whole(this.cubes, this.quads, grid), low, top };
  }

  // Which colour a cube's side has at each column, for joining it with others, or null if it's the
  // same all over.
  private readonly areaOf = (look: number): Int32Array | null => {
    const tint = this.tints[look];
    return tint ? this.colors[tint]!.area : null;
  };

  private fine(work: Work): { low: number; top: number } {
    const { tile, known, x0, z0 } = work;
    const { pile, slots, tints } = this;
    const { kinds, masks, spots, lights, corners, rows } = tile;
    const sides = new Int32Array(6);
    const shades = new Int32Array(6);
    let light = 0;
    let corner = 0;
    let low = Infinity;
    let top = 0;
    for (let y = 0; y < tile.high; y++) {
      const end = rows[y + 1];
      if (end === rows[y]) continue;
      low = Math.min(low, y);
      top = y + 1;
      for (let b = rows[y]; b < end; b++) {
        const kind = known[kinds[b]];
        const mask = masks[b];
        const spot = spots[b];
        const place = spot | (y << 12);
        if (kind.sides !== null && kind.glow === 0) {
          // A solid cube, as most are: the server wrote the light and corners of each side that shows.
          for (let d = 0; d < 6; d++) {
            if (!(mask & (1 << d))) continue;
            const part = kind.sides[d];
            let slot = slots[part.id];
            if (slot < 0) slot = this.slot(work, part);
            const lit = part.glow ? lights[light++] | 15 : lights[light++];
            const tint = tints[slot];
            pile.side(part.group, d, place, (slot | (lit << 16) | (corners[corner++] << 24)) >>> 0, tint ? this.colors[tint]!.area : null);
          }
          continue;
        }
        const { solid, glow } = kind;
        const x = spot & 63;
        const z = spot >> 6;
        let own = 0;
        if (solid) {
          for (let d = 0; d < 6; d++) {
            if (mask & (1 << d)) {
              sides[d] = lights[light++];
              shades[d] = corners[corner++];
            } else {
              sides[d] = 0;
            }
          }
        } else {
          own = lights[light++];
          if (kind.fluid !== NONE) {
            this.fluid(work, kind, b, x, y, z, mask, own);
            if (kind.plain) continue;
          }
        }
        const { looks } = kind;
        const parts = looks.length === 1 ? looks[0] : looks[pick(x0 + x, y + tile.floor, z0 + z, looks.length)];
        for (let i = 0; i < parts.length; i++) {
          const part = parts[i];
          if (part.bit !== 0 && !(mask & part.bit)) continue;
          if (part.wall !== null && this.isBehind(work, kind, part, x, y, z)) continue;
          let lit = solid ? sides[part.side] : own;
          if (glow || part.glow) lit |= part.glow ? 15 : Math.max(lit & 15, glow);
          let slot = slots[part.id];
          if (slot < 0) slot = this.slot(work, part);
          const shade = solid && part.cull >= 0 ? shades[part.cull] : 255;
          const look = (slot | (lit << 16) | (shade << 24)) >>> 0;
          if (!part.cube) pile.groups[part.group].pair(place, look);
          else if (part.group < FIRST[1] || part.group >= FIRST[2]) pile.side(part.group, part.cull, place, look, this.areaOf(slot));
          else if (kind.leaves && this.leafAt(work, x + STEP[part.cull][0], y + STEP[part.cull][1], z + STEP[part.cull][2])) pile.groups[INNER + PLACE_OF[part.cull]].pair(place, look);
          else pile.groups[part.group].pair(place, look);
        }
      }
      pile.layer(this.areaOf);
    }
    return { low: low === Infinity ? 0 : low, top };
  }

  // Whether the block beside a side covers all of it. The server only leaves out what a whole cube hides, so
  // paths, slabs and the like beside each other would each keep a wall that shows through the seam between them.
  // Two of the same block hide each other's even if their texture has holes somewhere, as a path's does.
  private isBehind(work: Work, own: Known, part: Part, x: number, y: number, z: number): boolean {
    const step = STEP[part.cull];
    const b = this.at(work, x + step[0], y + step[1], z + step[2]);
    if (b < 0) return false;
    const kind = work.known[work.tile.kinds[b]];
    kind.walls ??= wallsOf(kind.baked, false);
    kind.alike ??= wallsOf(kind.baked, true);
    const [a0, a1, b0, b1] = part.wall!;
    return (kind === own ? kind.alike : kind.walls)[part.cull ^ 1].some((w) => w[0] <= a0 && w[1] >= a1 && w[2] <= b0 && w[3] >= b1);
  }

  private leafAt(work: Work, x: number, y: number, z: number): boolean {
    const b = this.at(work, x, y, z);
    return b >= 0 && work.known[work.tile.kinds[b]].leaves;
  }

  // One of the biome's colours over the tile: eased from one cell of 4 × 4 columns to the next.
  private colorsOf({ tile, x0, z0, size }: Work, tint: number): Colors {
    const had = this.colors[tint];
    if (had) return had;
    const key = KINDS[tint] as keyof BiomeColors;
    const cells = tile.biomeNames.map((n) => packed(this.biome(n)[key]));
    const swamps = tile.biomeNames.map((n) => key === "grass" && this.biome(n).swamp);
    const grid = new Int32Array(COLORS * COLORS);
    for (let j = 0; j < COLORS; j++) {
      for (let i = 0; i < COLORS; i++) {
        const k = tile.biomes[(j + 3) * 24 + i + 3];
        grid[j * COLORS + i] = swamps[k] ? packed(swampGrass(x0 + (i * 4 - 2) * size, z0 + (j * 4 - 2) * size)) : (cells[k] ?? cells[0] ?? WHITE);
      }
    }
    const one = grid.every((c) => c === grid[0]) ? grid[0] : -1;
    const area = new Int32Array(17 * 17);
    if (one < 0) {
      for (let j = 0; j < 17; j++) {
        for (let i = 0; i < 17; i++) {
          const at = j * COLORS + i;
          const c = grid[at];
          area[j * 17 + i] = c === grid[at + 1] && c === grid[at + COLORS] && c === grid[at + COLORS + 1] ? c : -1;
        }
      }
    }
    const made = { one, grid, area };
    this.colors[tint] = made;
    return made;
  }

  // The block at a place in the tile, or -1 if the server sent none there.
  private at(work: Work, x: number, y: number, z: number): number {
    const { tile, has } = work;
    if (x < 0 || z < 0 || x >= TILE || z >= TILE || y < 0 || y >= tile.high) return -1;
    const k = y % 3;
    const { rows, spots } = tile;
    const grid = this.grids[k];
    if (has[k] !== y) {
      has[k] = y;
      for (let b = rows[y]; b < rows[y + 1]; b++) grid[spots[b]] = b;
    }
    // What's left there from another layer or tile isn't one of this layer's, or isn't at this place.
    const spot = z * TILE + x;
    const b = grid[spot];
    return b >= rows[y] && b < rows[y + 1] && spots[b] === spot ? b : -1;
  }

  // How high the fluid is in the block at `b`: 1 where there's more of it above.
  private height(work: Work, b: number, x: number, y: number, z: number): number {
    const kind = work.known[work.tile.kinds[b]];
    if (!(kind.plain ? work.tile.masks[b] & 2 : work.tile.masks[b] & 64)) {
      const over = this.at(work, x, y + 1, z);
      if (over < 0 || work.known[work.tile.kinds[over]].fluid === kind.fluid) return 1;
    }
    return kind.amount / 9;
  }

  // How high the fluid is beside one, as its corners count it: 0 for a place it could run into, and
  // -1 for one it couldn't. `open` says whether the server marked that side as open, which tells a
  // place with nothing in it from one deep in the same fluid.
  private beside(work: Work, fluid: number, own: number, open: boolean, x: number, y: number, z: number): number {
    const b = this.at(work, x, y, z);
    if (b >= 0) {
      const kind = work.known[work.tile.kinds[b]];
      if (kind.fluid === fluid) return this.height(work, b, x, y, z);
      return kind.solid || kind.blocks ? -1 : 0;
    }
    if (open) return 0;
    // The server doesn't say what's past the tile's edge, so the fluid goes on as it is.
    if (x < 0 || z < 0 || x >= TILE || z >= TILE) return own;
    const over = this.at(work, x, y + 1, z);
    return over >= 0 && work.known[work.tile.kinds[over]].solid ? 8 / 9 : 1;
  }

  // Water or lava, with its surface sloping to the levels around it and running the way it flows.
  private fluid(work: Work, kind: Known, b: number, x: number, y: number, z: number, mask: number, light: number) {
    const { fluid, plain } = kind;
    const still = this.still[fluid];
    if (still < 0) return;
    // The sides where it shows: not against its own kind, nor behind its own block's walls.
    let shows = mask & 63;
    if (!plain) {
      shows = mask & 64 ? 2 : 0;
      for (let d = 0; d < 6; d++) {
        if (d === 1 || !(mask & (1 << d)) || kind.covers & (1 << d)) continue;
        const n = this.at(work, x + STEP[d][0], y + STEP[d][1], z + STEP[d][2]);
        // Nothing was sent for a place that's empty or deep in the same fluid. With more of it above, it's deep.
        if (n < 0 ? mask & 64 : work.known[work.tile.kinds[n]].fluid !== fluid) shows |= 1 << d;
      }
      if (kind.covers & 2) shows &= ~2;
    }
    if (!shows) return;
    const own = this.height(work, b, x, y, z);
    // Water that comes short of the block above shows its top through the gap.
    if (own < 1 && !(shows & 2) && !(kind.covers & 2) && shows & 60) shows |= 2;

    let nw = 1;
    let ne = 1;
    let sw = 1;
    let se = 1;
    let fx = 0;
    let fz = 0;
    if (own < 1) {
      const n = this.beside(work, fluid, own, (mask & 4) !== 0, x, y, z - 1);
      const s = this.beside(work, fluid, own, (mask & 8) !== 0, x, y, z + 1);
      const w = this.beside(work, fluid, own, (mask & 16) !== 0, x - 1, y, z);
      const e = this.beside(work, fluid, own, (mask & 32) !== 0, x + 1, y, z);
      const calm = own > 0.88 && n === own && s === own && w === own && e === own;
      nw = calm ? own : this.average(work, fluid, own, n, w, x, y, z, -1, -1);
      ne = calm ? own : this.average(work, fluid, own, n, e, x, y, z, 1, -1);
      sw = calm ? own : this.average(work, fluid, own, s, w, x, y, z, -1, 1);
      se = calm ? own : this.average(work, fluid, own, s, e, x, y, z, 1, 1);
      if (!calm && shows & 2) {
        fz -= this.pull(work, fluid, own, n, x, y, z - 1);
        fz += this.pull(work, fluid, own, s, x, y, z + 1);
        fx -= this.pull(work, fluid, own, w, x - 1, y, z);
        fx += this.pull(work, fluid, own, e, x + 1, y, z);
      }
    }

    const lava = fluid === LAVA;
    const lit = lava ? light | 15 : light;
    const place = (z << 6) | x | (y << 12);
    const cubes = this.fluids[fluid];
    const whole = (part: Part) => {
      const slot = this.slot(work, part);
      this.pile.side(part.group, part.cull, place, (slot | (lit << 16) | 0xff000000) >>> 0, this.areaOf(slot));
    };
    const tall = (h: number) => Math.floor(h * STEPS);
    if (shows & 2) {
      const high = tall(nw);
      if (Math.abs(fx) + Math.abs(fz) > 1e-6) {
        // The texture turned to run the way the fluid does, on the part of it that has room for that.
        const long = Math.hypot(fx, fz);
        const sin = -fx / long;
        const cos = fz / long;
        const straight = Math.abs(sin * cos) < 1e-3;
        const r = straight ? 8 : (8 * 16) / 24;
        const uv = [-cos - sin, -cos + sin, -cos + sin, cos + sin, cos + sin, cos - sin, cos - sin, -cos - sin].map((n) => 8 + n * r);
        this.poured(work, lava, UP, this.flows[fluid][straight ? 1 : 2], [0, high, 0, 0, tall(sw), STEPS, STEPS, tall(se), STEPS, STEPS, tall(ne), 0], uv, place, lit);
      } else if (high === tall(sw) && high === tall(se) && high === tall(ne) && (high === STEPS || high === CALM)) whole(cubes[high === STEPS ? 1 : 7]);
      else this.poured(work, lava, UP, still, [0, high, 0, 0, tall(sw), STEPS, STEPS, tall(se), STEPS, STEPS, tall(ne), 0], [0, 0, 0, 16, 16, 16, 16, 0], place, lit);
    }
    if (shows & 1) whole(cubes[0]);
    if (!(shows & 60)) return;
    const [run] = this.flows[fluid];
    const side = (d: number, ax: number, az: number, ah: number, bx: number, bz: number, bh: number) => {
      let layer = run;
      if (!lava && this.overlay >= 0) {
        const n = this.at(work, x + STEP[d][0], y, z + STEP[d][2]);
        if (n >= 0 && work.known[work.tile.kinds[n]].clear) layer = this.overlay;
      }
      this.poured(work, lava, d, layer, [ax, tall(ah), az, ax, 0, az, bx, 0, bz, bx, tall(bh), bz], [0, 16 - ah * 16, 0, 16, 16, 16, 16, 16 - bh * 16], place, lit);
    };
    if (shows & 4) side(2, STEPS, 0, ne, 0, 0, nw);
    if (shows & 8) side(3, 0, STEPS, sw, STEPS, STEPS, se);
    if (shows & 16) side(4, 0, 0, nw, 0, STEPS, sw);
    if (shows & 32) side(5, STEPS, STEPS, se, STEPS, 0, ne);
  }

  // A fluid's face that's no whole cube's, with the same quad for all that slope the same.
  private poured(work: Work, lava: boolean, d: number, layer: number, at: number[], uv: number[], place: number, lit: number) {
    const { corners, quads, made } = this;
    let hash = layer * 31 + d;
    for (let i = 0; i < 4; i++) {
      corners[i * 2] = cornerAt(at[i * 3], at[i * 3 + 1], at[i * 3 + 2]);
      corners[i * 2 + 1] = Math.round(uv[i * 2] * 8) | (Math.round(uv[i * 2 + 1] * 8) << 8);
      hash = Math.imul(hash, 16777619) ^ corners[i * 2] ^ (corners[i * 2 + 1] << 7);
    }
    corners[8] = layer | (d << FACING) | SHADED | (lava ? GLOWS : WATER);
    const one = lava ? WHITE : this.colorsOf(work, 4).one;
    corners[9] = one >= 0 ? one : 4 << KIND;
    let n = ((hash >>> 0) ^ (hash >>> 15)) & (made.length - 1);
    let slot = -1;
    for (let tries = 0; tries < 64 && made[n] >= 0; tries++, n = (n + 1) & (made.length - 1)) {
      const from = made[n] * 10;
      let i = 0;
      while (i < 10 && quads.list[from + i] === corners[i]) i++;
      if (i === 10) {
        slot = made[n];
        break;
      }
    }
    if (slot < 0) {
      slot = quads.at / 10;
      quads.room(10);
      quads.list.set(corners, quads.at);
      quads.at += 10;
      if (made[n] < 0) {
        made[n] = slot;
        this.madeAt.push(n);
      }
    }
    this.pile.groups[ODD[lava ? SOLID_PASS : WATER_PASS]].pair(place, (slot | (lit << 16) | 0xff000000) >>> 0);
  }

  // The height of a corner, from the four places that meet there. Full ones count for ten.
  private average(work: Work, fluid: number, own: number, a: number, b: number, x: number, y: number, z: number, dx: number, dz: number): number {
    if (a >= 1 || b >= 1) return 1;
    let sum = 0;
    let count = 0;
    const add = (h: number) => {
      if (h >= 0.8) {
        sum += h * 10;
        count += 10;
      } else if (h >= 0) {
        sum += h;
        count++;
      }
    };
    if (a > 0 || b > 0) {
      // Whether the place across is open is on the mask of the fluid beside this one that touches it.
      const [px, pz, bit] = a > 0 ? [x, z + dz, dx < 0 ? 16 : 32] : [x + dx, z, dz < 0 ? 4 : 8];
      const next = this.at(work, px, y, pz);
      const open = next >= 0 && (work.tile.masks[next] & bit) !== 0;
      const across = this.beside(work, fluid, own, open, x + dx, y, z + dz);
      if (across >= 1) return 1;
      add(across);
    }
    add(own);
    add(a);
    add(b);
    return sum / count;
  }

  // How hard the fluid is drawn to one side: towards lower levels, and to where it can fall.
  private pull(work: Work, fluid: number, own: number, height: number, x: number, y: number, z: number): number {
    if (height > 0) return own - Math.min(height, 8 / 9);
    if (height < 0 || this.at(work, x, y, z) >= 0) return 0;
    const under = this.at(work, x, y - 1, z);
    if (under < 0) return 0;
    const kind = work.known[work.tile.kinds[under]];
    return kind.fluid === fluid ? own - (kind.amount / 9 - 8 / 9) : 0;
  }

  // The part each side of a whole cube has from far off: its first, without what's laid over it.
  private farOf(kind: Known): (Part | null)[] {
    if (kind.far) return kind.far;
    kind.far = [0, 1, 2, 3, 4, 5].map((d) => {
      const [first] = kind.baked;
      const q = first.find((o) => o.cull === d && isWhole(o)) ?? first.find((o) => o.dir === d);
      if (!q) return null;
      const look = q.layer | (d << FACING) | SHADED | (kind.glow ? GLOWS : 0);
      const color = (q.tint >= 0 ? kind.color : WHITE) | (kind.leaves ? DIM : 0);
      // Leaves are drawn as if they had no holes, so nothing behind them needs drawing.
      const pass = kind.leaves ? SOLID_PASS : q.pass;
      return this.part(FIRST[pass] + PLACE_OF[d], true, [look, color], d, d, false, q.tint >= 0 ? kind.tint : 0);
    });
    return kind.far;
  }

  // A coarser tile. Its sides are joined whatever their biome's colour, which is eased over them.
  private coarse(work: Work): { low: number; top: number } {
    const { tile, known } = work;
    const { pile } = this;
    const { kinds, masks, spots, lights, corners, rows } = tile;
    let light = 0;
    let corner = 0;
    let low = Infinity;
    let top = 0;
    for (let y = 0; y < tile.high; y++) {
      const end = rows[y + 1];
      if (end === rows[y]) continue;
      low = Math.min(low, y);
      top = y + 1;
      for (let b = rows[y]; b < end; b++) {
        const kind = known[kinds[b]];
        const mask = masks[b] & 63;
        const place = spots[b] | (y << 12);
        const { solid, glow } = kind;
        // The server writes a light for each side of what's solid, and one alone for leaves, glass and water.
        const own = solid ? 0 : lights[light++];
        // A fluid with its surface in this cell has it a bit lower than the cell's top.
        const far = kind.plain ? this.fluids[kind.fluid] : this.farOf(kind);
        const from = kind.plain && mask & 2 ? 6 : 0;
        for (let d = 0; d < 6; d++) {
          if (!(mask & (1 << d))) continue;
          let lit = solid ? lights[light++] : own;
          const shade = solid ? corners[corner++] : 255;
          const part = far[from + d];
          if (!part) continue;
          if (glow) lit = (lit & 0xf0) | Math.max(lit & 15, glow);
          let slot = this.slots[part.id];
          if (slot < 0) slot = this.slot(work, part);
          pile.side(part.group, d, place, (slot | (lit << 16) | (shade << 24)) >>> 0, null);
        }
      }
      pile.layer(() => null);
    }
    return { low: low === Infinity ? 0 : low, top };
  }
}

/** How high calm water is in its cell, in steps. */
const CALM = 56;

// Where on its cell's side a quad lies, if it lies right on it, in whole steps.
function wallOf(q: Quad, side: number): Wall | null {
  if (side < 0 || q.dir !== side) return null;
  const [a, b] = ACROSS[side];
  const k = 3 - a - b;
  const out: Wall = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(q.at[i * 3 + k] - (side & 1)) > 1e-4) return null;
    const [u, v] = [Math.round(q.at[i * 3 + a] * STEPS), Math.round(q.at[i * 3 + b] * STEPS)];
    out[0] = Math.min(out[0], u);
    out[1] = Math.max(out[1], u);
    out[2] = Math.min(out[2], v);
    out[3] = Math.max(out[3], v);
  }
  return out;
}

// What of each side a state's solid quads cover, or all of them, whichever of its looks a block has.
function wallsOf(baked: Baked, holes: boolean): Wall[][] {
  const all = baked.map((quads) => [0, 1, 2, 3, 4, 5].map((side) => quads.filter((q) => holes || q.pass === OPAQUE).map((q) => wallOf(q, side)).filter((w) => w !== null)));
  return [0, 1, 2, 3, 4, 5].map((side) => all[0][side].filter((w) => all.every((look) => look[side].some((o) => o.every((v, i) => v === w[i])))));
}

function isWhole(q: Quad): boolean {
  let least = 0;
  for (let k = 0; k < 3; k++) {
    let [low, high] = [2, -1];
    for (let i = 0; i < 4; i++) {
      low = Math.min(low, q.at[i * 3 + k]);
      high = Math.max(high, q.at[i * 3 + k]);
    }
    if (low < 0.01 && high > 0.99) least++;
  }
  return least === 2;
}

// How a cube's side has its texture turned: whether its two ways are swapped (1), and then each
// mirrored (2 and 4). It's -1 for a quad that isn't a whole side with the whole of its texture on it.
function turnOf(q: Quad): number {
  if (q.cull < 0 || q.dir !== q.cull) return -1;
  const side = SIDES[q.cull];
  const uv: number[] = [];
  for (let i = 0; i < 4; i++) {
    let found = -1;
    for (let j = 0; j < 4; j++) if ([0, 1, 2].every((k) => Math.round(q.at[j * 3 + k] * STEPS) === side[i * 3 + k] * STEPS)) found = j;
    if (found < 0) return -1;
    for (const v of [q.uv[found * 2], q.uv[found * 2 + 1]]) {
      const n = Math.round(v * 8);
      if (n !== 0 && n !== 128) return -1;
      uv.push(n / 128);
    }
  }
  // The corners go from the top left, down and round, so the second is straight under the first.
  const turn = (uv[2] !== uv[0] ? 1 : 0) | (uv[0] ? 2 : 0) | (uv[1] ? 4 : 0);
  for (let i = 0; i < 4; i++) {
    let [u, v] = [i > 1 ? 1 : 0, i === 1 || i === 2 ? 1 : 0];
    if (turn & 1) [u, v] = [v, u];
    if (turn & 2) u = 1 - u;
    if (turn & 4) v = 1 - v;
    if (u !== uv[i * 2] || v !== uv[i * 2 + 1]) return -1;
  }
  return turn;
}

// Four looks that are the same cube but for how its sides are turned are one, which the shaders turn
// by where each block is. That way blocks beside each other can be one face.
function turning(baked: Baked): { quads: Baked; turns: (number[] | null)[] } {
  const turns: (number[] | null)[] = [null, null, null, null, null, null];
  const [first] = baked;
  if (baked.length !== 4 || baked.some((b) => b.length !== first.length)) return { quads: baked, turns };
  for (const q of first) {
    const each: number[] = [];
    for (const look of baked) {
      const o = look.find((p) => p.cull === q.cull && p.layer === q.layer && p.pass === q.pass && p.tint === q.tint && p.shade === q.shade && p.glow === q.glow);
      const turn = o ? turnOf(o) : -1;
      if (turn < 0) return { quads: baked, turns: [null, null, null, null, null, null] };
      each.push(turn);
    }
    if (each.every((t) => t === each[0])) continue;
    if (first.some((o) => o !== q && o.cull === q.cull)) return { quads: baked, turns: [null, null, null, null, null, null] };
    turns[q.cull] = each;
  }
  return { quads: [first], turns };
}

// A corner's place, in steps from a few blocks before its cell, 10 bits each way.
const cornerAt = (x: number, y: number, z: number) => ((x + 256) & 1023) | (((y + 256) & 1023) << 10) | (((z + 256) & 1023) << 20);

// Where a flat quad lies, in steps. Flames, lichen and such are less than a step off the block beside
// them. Rounded onto its side they'd be in one plane with it and flicker, so they stay a step away.
function planeOf(v: number): number {
  const exact = v * STEPS;
  const n = Math.round(exact);
  return n % STEPS === 0 && Math.abs(exact - n) > 0.01 ? n + Math.sign(exact - n) : n;
}

// A quad's corners: the place of each, then its place on the texture in eighths of a pixel and which
// of its side's shades it takes.
function cornersOf(q: Quad): number[] {
  const [a, b] = ACROSS[q.cull >= 0 ? q.cull : UP];
  const flat = [0, 1, 2].map((k) => [1, 2, 3].every((i) => Math.abs(q.at[i * 3 + k] - q.at[k]) < 1e-5));
  const out: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y, z] = [0, 1, 2].map((k) => (flat[k] ? planeOf(q.at[i * 3 + k]) : Math.round(q.at[i * 3 + k] * STEPS)));
    const shade = (q.at[i * 3 + a] > 0.5 ? 1 : 0) + (q.at[i * 3 + b] > 0.5 ? 2 : 0);
    out.push(cornerAt(x, y, z), Math.round(q.uv[i * 2] * 8) | (Math.round(q.uv[i * 2 + 1] * 8) << 8) | (shade << 16));
  }
  return out;
}

const normalOf = ({ at }: Quad): number[] => {
  const a = [at[3] - at[0], at[4] - at[1], at[5] - at[2]];
  const b = [at[6] - at[0], at[7] - at[1], at[8] - at[2]];
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
};

// Whether two quads are the front and the back of the same one.
function isBack(q: Quad, o: Quad): boolean {
  const near = (i: number, j: number) => [0, 1, 2].every((k) => Math.abs(q.at[i * 3 + k] - o.at[j * 3 + k]) < 0.001);
  for (let i = 0; i < 4; i++) if (![0, 1, 2, 3].some((j) => near(i, j))) return false;
  const [a, b] = [normalOf(q), normalOf(o)];
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] < -1e-6;
}

export { OPEN, readTile };
