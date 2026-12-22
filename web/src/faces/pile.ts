// Where a tile's faces are put as they're found, and joined where they look the same. Its lists stay
// from one tile to the next, so a tile takes no new memory but what it sends.
import { END, FIRST, GROUPS, MIXED, MOST, ROW, SQUARES, WAYS } from "./layout";

/** A list of numbers that grows. */
export class Words {
  list = new Uint32Array(4096);
  at = 0;

  room(n: number) {
    if (this.at + n <= this.list.length) return;
    const bigger = new Uint32Array(Math.max(this.at + n, this.list.length * 2));
    bigger.set(this.list);
    this.list = bigger;
  }

  pair(a: number, b: number) {
    if (this.at + 2 > this.list.length) this.room(2);
    this.list[this.at] = a;
    this.list[this.at + 1] = b;
    this.at += 2;
  }
}

// Whether a side's shades are the same at both ends of it, one way and the other.
const ALONG = Uint8Array.from({ length: 256 }, (_, s) => Number(((s >> 2) & 0x33) === (s & 0x33)));
const ASIDE = Uint8Array.from({ length: 256 }, (_, s) => Number(s >> 4 === (s & 15)));

const X = 63;
// Where these are 0, a cell is the first of its square that way.
const IN_X = 15;
const IN_Z = 15 << 6;
const Z = 63 << 6;
const PLACE = 0xffffff;
const HIGHER = 1 << 12;
const FURTHER = 1 << 6;
const LOOK = 0xffff;
const WIDER = 1 << 24;
const LONGER = 1 << 28;

/**
 * The faces of each group. A face is two numbers: its cell's x, z and layer in 6, 6 and 12 bits and
 * how many cells it goes over each way in 4 and 4, then its look in 16 bits, its light and its shades
 * in 8 each. `area` says what colour a cube's side has at a column, for those whose biome changes
 * within the tile, and -1 where it's between two.
 */
export class Pile {
  readonly groups = Array.from({ length: GROUPS }, () => new Words());
  // Where each group's faces of this layer start, and where a face that could go on was put last: for
  // each column of the layer, and for the one along z that's open at each x.
  private readonly from = new Int32Array(GROUPS);
  private readonly under = Array.from({ length: GROUPS }, () => new Int32Array(0));
  private readonly open = Array.from({ length: GROUPS }, () => new Int32Array(64));
  private readonly next = new Uint32Array(SQUARES);
  /** The groups that are joined. */
  private joined: number[] = [];
  // The light and shades of each side that may be joined, by the way it looks and its place from the
  // tile's lowest layer that has any.
  private readonly lit = Array.from({ length: 6 }, () => new Uint16Array(0));
  private lowest = 0;
  private readonly cells = new Words();
  private readonly twins = new Int32Array(65536).fill(-1);

  start(cut: boolean) {
    for (const g of this.groups) g.at = 0;
    this.from.fill(0);
    this.joined = [];
    for (const pass of cut ? [0, 1, 2] : [0, 2]) {
      for (let k = 0; k < 6; k++) {
        const g = FIRST[pass] + k;
        this.joined.push(g);
        if (!this.under[g].length) this.under[g] = new Int32Array(4096);
      }
    }
  }

  /** Makes room for the layers of a tile that have anything in them. `rows` is where each one's blocks start. */
  high(rows: Uint32Array) {
    let [low, top] = [0, rows.length - 1];
    while (low < top && rows[low + 1] === 0) low++;
    while (top > low && rows[top - 1] === rows[rows.length - 1]) top--;
    this.lowest = low << 12;
    const layers = top - low;
    if (this.lit[0].length >= layers * 4096) return;
    for (let d = 0; d < 6; d++) this.lit[d] = new Uint16Array(layers * 4096);
  }

  /** A side of a cube, joined with the one before it if they go on into each other. */
  side(group: number, d: number, place: number, look: number, area: Int32Array | null) {
    const words = this.groups[group];
    const { list } = words;
    this.lit[d][place - this.lowest] = look >>> 16;
    if (d < 4) {
      const i = words.at - 2;
      if (i >= this.from[group] && ((list[i + 1] ^ look) & LOOK) === 0) {
        const was = list[i];
        const wide = (was >>> 24) & 15;
        if ((was & PLACE) + wide + 1 === place && (place & IN_X) !== 0 && (!area || same(area, was, place))) {
          list[i] = was + WIDER;
          return;
        }
      }
    } else {
      const open = this.open[group];
      const x = place & X;
      const i = open[x];
      if (i >= this.from[group] && i < words.at && ((list[i + 1] ^ look) & LOOK) === 0) {
        const was = list[i];
        const wide = (was >>> 24) & 15;
        if ((was & PLACE) + (wide + 1) * FURTHER === place && (place & IN_Z) !== 0 && (!area || same(area, was, place))) {
          list[i] = was + WIDER;
          return;
        }
      }
      open[x] = words.at;
    }
    words.pair(place, look);
  }

  /**
   * Ends a layer. The rows in it that are as long and look the same become one, and so do the sides
   * right above those of the layer under it. `areas` has what `side` was given, by look.
   */
  layer(areas: (look: number) => Int32Array | null) {
    for (const group of this.joined) {
      const words = this.groups[group];
      const from = this.from[group];
      const end = words.at;
      if (end === from) continue;
      const { list } = words;
      const under = this.under[group];
      const d = WAYS[(group - (group >= FIRST[2] ? FIRST[2] : group >= FIRST[1] ? FIRST[1] : 0)) % 6];
      const step = d < 2 ? FURTHER : HIGHER;
      let to = from;
      for (let i = from; i < end; i += 2) {
        const place = list[i];
        const look = list[i + 1];
        const spot = d < 2 ? place & X : place & (X | Z);
        {
          const k = under[spot];
          if (k < to && ((list[k + 1] ^ look) & LOOK) === 0) {
            const was = list[k];
            const long = was >>> 28;
            if ((was & PLACE) + (long + 1) * step === (place & PLACE) && ((was ^ place) & 0xf000000) === 0 && long + 1 < MOST && (d > 1 || (place & IN_Z) !== 0)) {
              const area = d < 2 ? areas(look & LOOK) : null;
              if (!area || same(area, was, place)) {
                list[k] = was + LONGER;
                continue;
              }
            }
          }
          under[spot] = to;
        }
        list[to] = place;
        list[to + 1] = look;
        to += 2;
      }
      words.at = to;
      this.from[group] = to;
    }
  }

  // Gives each joined face whose cells aren't all lit the same a list of what each has, four to a texel,
  // and a look that says so.
  private mix(cubes: Words) {
    const { cells, twins } = this;
    cells.at = 0;
    const looks = cubes.at / 2;
    for (const group of this.joined) {
      const { list, at } = this.groups[group];
      const d = WAYS[(group - (group >= FIRST[2] ? FIRST[2] : group >= FIRST[1] ? FIRST[1] : 0)) % 6];
      const lit = this.lit[d];
      const [right, down] = [d < 4 ? 1 : FURTHER, d < 2 ? FURTHER : HIGHER];
      for (let i = 0; i < at; i += 2) {
        const size = list[i] >>> 24;
        if (size === 0) continue;
        const look = list[i + 1];
        const [wide, long] = [size & 15, size >>> 4];
        const place = (list[i] & PLACE) - this.lowest;
        const first = look >>> 16;
        let mixed = (wide > 0 && !ALONG[first >> 8]) || (long > 0 && !ASIDE[first >> 8]);
        for (let v = 0; v <= long && !mixed; v++) for (let u = 0; u <= wide; u++) if (lit[place + v * down + u * right] !== first) mixed = true;
        if (!mixed) continue;
        const from = cells.at / 2;
        // There's no pointing further than this. No tile comes near it, and then a face has one light.
        if (from > LOOK) continue;
        cells.room((Math.ceil(((wide + 1) * (long + 1)) / 4) + 1) * 2);
        let n = cells.at * 2;
        const halves = new Uint16Array(cells.list.buffer);
        for (let v = 0; v <= long; v++) for (let u = 0; u <= wide; u++) halves[n++] = lit[place + v * down + u * right];
        while (n & 3) halves[n++] = 0;
        cells.at = n / 2;
        const slot = look & LOOK;
        if (twins[slot] < 0) {
          twins[slot] = cubes.at / 2;
          cubes.pair((cubes.list[slot * 2] | MIXED) >>> 0, cubes.list[slot * 2 + 1]);
        }
        list[i + 1] = (twins[slot] | (from << 16)) >>> 0;
      }
    }
    twins.fill(-1, 0, looks);
  }

  /** All of it one after another, in whole rows, with the tables after the faces. */
  whole(cubes: Words, quads: Words, colors: Uint32Array | null): { faces: ArrayBuffer; starts: Uint32Array } {
    this.mix(cubes);
    const starts = new Uint32Array(END + 4 + SQUARES * 2);
    const lows = starts.subarray(END + 4, END + 4 + SQUARES).fill(4095);
    const highs = starts.subarray(END + 4 + SQUARES);
    // How many of each group's faces are in each square, and so where each square's start.
    let faces = 0;
    for (let g = 0; g < GROUPS; g++) {
      const { list, at } = this.groups[g];
      const first = g * SQUARES;
      for (let i = 0; i < at; i += 2) {
        const place = list[i];
        const s = squareOf(place);
        starts[first + s]++;
        const y = (place >>> 12) & 4095;
        if (y < lows[s]) lows[s] = y;
        // A face that goes on further up counts as high as it goes. One that lies flat is taken for higher than it is.
        const top = y + 1 + (place >>> 28);
        if (top > highs[s]) highs[s] = top;
      }
      for (let s = first; s < first + SQUARES; s++) {
        const n = starts[s];
        starts[s] = faces;
        faces += n;
      }
    }
    starts[END] = faces;
    starts[END + 1] = faces + cubes.at / 2;
    const colorsAt = starts[END + 1] + quads.at / 2;
    starts[END + 2] = colors ? colorsAt : 0;
    const cellsAt = colorsAt + (colors ? colors.length / 2 : 0);
    const all = cellsAt + this.cells.at / 2;
    starts[END + 3] = cellsAt;
    const out = new Uint32Array(Math.ceil(all / ROW) * ROW * 2);
    const next = this.next;
    for (let g = 0; g < GROUPS; g++) {
      const { list, at } = this.groups[g];
      if (!at) continue;
      for (let s = 0; s < SQUARES; s++) next[s] = starts[g * SQUARES + s] * 2;
      for (let i = 0; i < at; i += 2) {
        const s = squareOf(list[i]);
        const to = next[s];
        out[to] = list[i];
        out[to + 1] = list[i + 1];
        next[s] = to + 2;
      }
    }
    out.set(cubes.list.subarray(0, cubes.at), faces * 2);
    out.set(quads.list.subarray(0, quads.at), starts[END + 1] * 2);
    if (colors) out.set(colors, colorsAt * 2);
    out.set(this.cells.list.subarray(0, this.cells.at), cellsAt * 2);
    return { faces: out.buffer, starts };
  }
}

// Which square a face is in, from its place.
const squareOf = (place: number) => ((place >> 4) & 3) | ((place >> 8) & 12);

// Whether two columns, given as places, have the same colour, and one that doesn't change across them.
function same(area: Int32Array, a: number, b: number): boolean {
  const one = area[((((a >> 6) & 63) + 2) >> 2) * 17 + (((a & 63) + 2) >> 2)];
  return one >= 0 && one === area[((((b >> 6) & 63) + 2) >> 2) * 17 + (((b & 63) + 2) >> 2)];
}
