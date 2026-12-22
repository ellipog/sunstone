// What the server worked out about blocks once for everyone (server/ready.calx): their textures, their
// quads by state, their colours from far off and the biomes' colours. Nothing in it is unpacked ahead
// of time: each table is read where it lies, and only what's drawn is ever looked up. The page and its
// workers share this.
import type { State } from "./look";
import type { BiomeColors, Rgb } from "./tint";

/** A biome's colours, and whether its grass is a swamp's, which changes from place to place. */
export interface Biome extends BiomeColors {
  swamp: boolean;
}

const MARK = 0x314e5553;
/** The tint of a quad that has its own `color`. */
export const OWN = -2;
/** The way up, in the order of the server's face bits: down, up, north, south, west, east. */
export const UP = 1;

export interface Quad {
  /** Four corners, x, y and z each, in blocks. */
  at: Float32Array;
  /** Four corners, u and v each, 0 to 16. */
  uv: Float32Array;
  layer: number;
  /** Which of the block's tints it takes, -1 for none, or `OWN`. */
  tint: number;
  color?: Rgb;
  /** The way it looks, and the side of the block it lies on, or -1. */
  dir: number;
  cull: number;
  /** Whether it's darkened by the way it looks. */
  shade: boolean;
  /** Whether it shines by itself, though the block may not. */
  glow: boolean;
  pass: number;
}

/** The looks a state can have, one of which its place picks. One that's likelier is in it more than once. */
export type Baked = Quad[][];


/** The parts of a file, in the order ready.calx writes them. */
export function partsOf(buffer: ArrayBuffer): { at: number; length: number }[] {
  const head = new Uint32Array(buffer, 0, 2);
  if (head[0] !== MARK) throw new Error("This page and its server aren't the same version. Reload the page.");
  const list = new Uint32Array(buffer, 8, head[1] * 2);
  return Array.from({ length: head[1] }, (_, i) => ({ at: list[i * 2], length: list[i * 2 + 1] }));
}

/** The parts written as how far each number is from the one before it, those of four bytes and those of two. */
const LONG_STEPS = [2, 12, 14, 17];
const SHORT_STEPS = [6, 8, 10, 13, 15, 16, 18, 19, 20];

/** Adds up a file of tables where it lies, once, and gives it back. `Blocks` reads it, here or in a worker. */
export function tablesOf(out: ArrayBuffer): ArrayBuffer {
  const parts = partsOf(out);
  const wide = new Uint32Array(out, parts[0].at, 1)[0] === 1;
  const add = (n: Uint16Array | Uint32Array) => {
    let last = 0;
    for (let i = 0; i < n.length; i++) n[i] = last = last + n[i];
  };
  for (const i of LONG_STEPS) add(new Uint32Array(out, parts[i].at, parts[i].length / 4));
  for (const i of SHORT_STEPS) add(wide ? new Uint32Array(out, parts[i].at, parts[i].length / 4) : new Uint16Array(out, parts[i].at, parts[i].length / 2));
  return out;
}

const rgb = (n: number): Rgb => [(n >> 16) & 255, (n >> 8) & 255, n & 255];

export class Blocks {
  /** What's known of each state: air, fluid or solid, and from the fifth bit how much it glows. */
  readonly flags: Uint8Array;
  /** The layers of still water and lava, of their flow on a side, straight and askew, and of water behind glass. */
  readonly still: [number, number];
  readonly flows: [number[], number[]];
  readonly overlay: number;
  /** Each state's number in `colors`, which has four numbers each: see ready.calx. */
  readonly tops: Uint16Array | Uint32Array;
  readonly colors: Float32Array;

  private readonly ends: Uint32Array;
  private readonly text: Uint8Array;
  private readonly blocks: Uint32Array;
  private readonly props: Uint32Array;
  private readonly values: Uint16Array | Uint32Array;
  private readonly points: Float32Array;
  private readonly places: Uint16Array | Uint32Array;
  private readonly spots: Float32Array;
  private readonly quads: Uint16Array | Uint32Array;
  private readonly paints: Uint32Array;
  private readonly shapeStarts: Uint32Array;
  private readonly members: Uint16Array | Uint32Array;
  private readonly coatStarts: Uint32Array;
  private readonly coats: Uint16Array | Uint32Array;
  private readonly looks: Uint16Array | Uint32Array;
  private readonly setStarts: Uint32Array;
  private readonly choices: Uint16Array | Uint32Array;
  private readonly sets: Uint16Array | Uint32Array;
  private readonly biomes: Uint32Array;

  private readonly utf8 = new TextDecoder();
  private readonly words: string[] = [];
  private readonly states = new Map<number, State>();
  private readonly made = new Map<number, Quad>();
  private readonly baked = new Map<number, Baked>();
  private readonly tints = new Map<string, Biome>();
  private names: Map<string, number> | undefined;

  constructor(tables: ArrayBuffer) {
    const parts = partsOf(tables);
    const numbers = (i: number) => new Uint32Array(tables, parts[i].at, parts[i].length / 4);
    const floats = (i: number) => new Float32Array(tables, parts[i].at, parts[i].length / 4);
    const bytes = (i: number) => new Uint8Array(tables, parts[i].at, parts[i].length);
    const facts = new Int32Array(tables, parts[0].at, parts[0].length / 4);
    const small = (i: number) => (facts[0] ? numbers(i) : new Uint16Array(tables, parts[i].at, parts[i].length / 2));
    this.still = [facts[1], facts[5]];
    this.flows = [[...facts.subarray(2, 5)], [...facts.subarray(6, 9)]];
    this.overlay = facts[9];
    this.flags = bytes(1);
    this.ends = numbers(2);
    this.text = bytes(3);
    this.blocks = numbers(4);
    this.props = numbers(5);
    this.values = small(6);
    this.points = floats(7);
    this.places = small(8);
    this.spots = floats(9);
    this.quads = small(10);
    this.paints = numbers(11);
    this.shapeStarts = numbers(12);
    this.members = small(13);
    this.coatStarts = numbers(14);
    this.coats = small(15);
    this.looks = small(16);
    this.setStarts = numbers(17);
    this.choices = small(18);
    this.sets = small(19);
    this.tops = small(20);
    this.colors = floats(21);
    this.biomes = numbers(22);
  }

  private word(n: number): string {
    return (this.words[n] ??= this.utf8.decode(this.text.subarray(this.ends[n], this.ends[n + 1])));
  }

  /** What a state number means. */
  get(id: number): State {
    let state = this.states.get(id);
    if (state) return state;
    const { blocks, props, values } = this;
    let low = 0;
    let high = blocks.length / 5 - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (blocks[middle * 5] <= id) low = middle;
      else high = middle - 1;
    }
    const [first, , name, start, count] = blocks.subarray(low * 5, low * 5 + 5);
    state = { name: this.word(name), props: {} };
    for (let p = start * 4; p < (start + count) * 4; p += 4) {
      state.props[this.word(props[p])] = this.word(values[props[p + 2] + (Math.floor((id - first) / props[p + 1]) % props[p + 3])]);
    }
    this.states.set(id, state);
    return state;
  }

  /** The state a name and some properties stand for, with the block's own for the rest, or `null` for no block. */
  find(name: string, want: Record<string, string> = {}): number | null {
    const { blocks, props, values } = this;
    if (!this.names) {
      this.names = new Map();
      for (let b = 0; b < blocks.length; b += 5) this.names.set(this.word(blocks[b + 2]), b);
    }
    const b = this.names.get(name);
    if (b === undefined) return null;
    let id = blocks[b + 1];
    for (let p = blocks[b + 3] * 4; p < (blocks[b + 3] + blocks[b + 4]) * 4; p += 4) {
      const value = want[this.word(props[p])];
      if (value === undefined) continue;
      for (let k = 0; k < props[p + 3]; k++) {
        if (this.word(values[props[p + 2] + k]) === value) id += (k - (Math.floor((id - blocks[b]) / props[p + 1]) % props[p + 3])) * props[p + 1];
      }
    }
    return id;
  }

  // A quad with the paint its look gives it. Looks that share both share it.
  private quad(n: number, coat: number): Quad {
    const { quads, places, points } = this;
    const count = quads.length / 4;
    const paint = this.coats[this.coatStarts[coat] + quads[count * 2 + n]];
    const key = n * 65536 + paint;
    let q = this.made.get(key);
    if (q) return q;
    const each = places.length / 4;
    const at = new Float32Array(12);
    for (let i = 0; i < 4; i++) {
      const p = places[each * i + quads[n]] * 3;
      at[i * 3] = points[p];
      at[i * 3 + 1] = points[p + 1];
      at[i * 3 + 2] = points[p + 2];
    }
    const spot = quads[count + n] * 8;
    const bits = quads[count * 3 + n];
    const color = this.paints[paint * 2 + 1];
    const tint = (color >>> 24) - 2;
    q = {
      at,
      uv: this.spots.subarray(spot, spot + 8),
      layer: this.paints[paint * 2],
      tint,
      color: tint === OWN ? [color & 255, (color >> 8) & 255, (color >> 16) & 255] : undefined,
      dir: bits & 7,
      cull: ((bits >> 3) & 7) - 1,
      shade: (bits & 64) !== 0,
      glow: (bits & 128) !== 0,
      pass: (bits >> 8) & 3,
    };
    this.made.set(key, q);
    return q;
  }

  /** Each look a state can have, one of which its place picks, as lists of quads. States share what's the same. */
  bake(id: number): Baked {
    const set = this.sets[id];
    let out = this.baked.get(set);
    if (out) return out;
    out = [];
    for (let i = this.setStarts[set]; i < this.setStarts[set + 1]; i++) {
      const look = this.choices[i];
      const shape = this.looks[look];
      const coat = this.looks[this.looks.length / 2 + look];
      const quads: Quad[] = [];
      for (let k = this.shapeStarts[shape]; k < this.shapeStarts[shape + 1]; k++) quads.push(this.quad(this.members[k], coat));
      out.push(quads);
    }
    this.baked.set(set, out);
    return out;
  }

  /** A biome's colours. One the jar and packs don't have, such as a datapack's, gets the usual ones. */
  biome(name: string): Biome {
    let c = this.tints.get(name);
    if (c) return c;
    let at = 0;
    for (let b = 5; b < this.biomes.length; b += 5) if (this.word(this.biomes[b]) === name) at = b;
    const [grass, foliage, dry, water] = [...this.biomes.subarray(at + 1, at + 5)].map(rgb);
    c = { grass, foliage, dry, water, swamp: this.biomes[at + 4] >>> 24 === 1 };
    this.tints.set(name, c);
    return c;
  }
}
