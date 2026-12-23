// Every tile's faces on the graphics card, in a texture they share, and drawing many tiles at once.
import { END, FIRST, INNER, LEAVES, type Mesh, ODD, ROW, SQUARES, WAYS } from "./layout";
import { LEAFY, PART, QUADS, TILES } from "./shader";
import { type Ground, sizeOf, Skyline } from "./skyline";

/** The texture unit faces are read from. Only the vertex shaders do, so it's past those the others use. */
export const FACE_UNIT = 16;
/** How many rows the texture grows by when it's full: 16 MB. */
const HIGH = 2048;
const ROW_BYTES = ROW * 8;
/** How light what's between a tree's leaves is, next to the leaves themselves. */
const LEAF_DARK = 0.76;
/** The passes that draw the solid blocks once more, from their inside: the whole ones, and the one after it the rest. */
export const INSIDE = 3;

interface Page {
  texture: WebGLTexture;
  high: number;
  /** The rows nothing is in: where each stretch of them starts, and how many it has, in order. */
  free: [number, number][];
  /** What's waiting to be drawn from it. */
  batch: Batch;
}

/** Tiles to draw with one call: what the shaders read of each, and the parts their faces are cut into. */
class Batch {
  tiles = 0;
  parts = 0;
  readonly floats = new Float32Array(TILES * 16);
  readonly ints = new Int32Array(this.floats.buffer);
  list = new Uint32Array(2048);

  /** The faces from one texel to another, all of the last tile and one kind. */
  add(from: number, to: number, kind: number) {
    const need = (this.parts + Math.ceil((to - from) / PART)) * 2;
    if (need > this.list.length) {
      const bigger = new Uint32Array(Math.max(need, this.list.length * 2));
      bigger.set(this.list);
      this.list = bigger;
    }
    const { list } = this;
    const more = (kind << 8) | ((this.tiles - 1) << 16);
    let n = this.parts * 2;
    for (let at = from; at < to; at += PART) {
      list[n++] = at;
      list[n++] = (Math.min(PART, to - at) - 1) | more;
    }
    this.parts = n / 2;
  }
}

/** A tile's place on the graphics card. */
export interface Kept {
  page: Page;
  row: number;
  rows: number;
  starts: Uint32Array;
  faces: number;
  bytes: number;
  /** Whether it has any water, or anything else that's seen through. */
  clear: boolean;
  /** Which of its squares were in sight, a bit for each, and for which view that was. */
  sight: number;
  view: number;
  /** Which of them are behind hills, as the eye sees it. */
  behind: number;
}

/** A tile to draw. */
export interface Placed {
  /** Where its first cell is from the eye, and in the world, and how many blocks each is wide. */
  x: number;
  y: number;
  z: number;
  world: [number, number, number];
  cell: number;
  /** Whether any of it is near the unexplored. */
  edge: boolean;
  /** The ways that some of its sides can be seen from, a bit for each. */
  ways: number;
  /** How far off leaves have no holes any more, and whether all of the tile is as far as that. */
  leaves: number;
  far: boolean;
  /** How far finer tiles are in over each part of it, `cell` parts each way, or null when there are none. */
  cover: Float32Array | null;
}

interface Program {
  program: WebGLProgram;
  at: Record<string, WebGLUniformLocation | null>;
}

/** What one call reads: its parts, and its tiles. They're used again in the next frame. */
interface Buffers {
  array: WebGLVertexArrayObject;
  parts: WebGLBuffer;
  tiles: WebGLBuffer;
}

export class FaceStore {
  /** Faces sent to be drawn since `reset`, in how many stretches and calls. */
  sent = 0;
  draws = 0;
  calls = 0;
  /** How many squares were behind hills. */
  hidden = 0;

  private readonly skyline = new Skyline();
  private readonly pages: Page[] = [];
  private readonly corners: WebGLBuffer;
  /** How high a texture can be. */
  private readonly most: number;
  private readonly buffers: Buffers[] = [];
  private next = 0;
  private program: Program | null = null;
  // The sides of what's in view, as planes: a tile's square is out of sight if it's all behind one.
  private readonly planes = new Float32Array(20);
  private readonly matrix = new Float32Array(16);
  private view = 0;
  // The matrix has only the way it looks, so a new frame may be from another place with the same one.
  private moved = true;
  /** Whether it's seen from the eye, which is at 0, 0, 0, and not from as far off as the light is. */
  private near = true;

  constructor(private readonly gl: WebGL2RenderingContext) {
    // Two triangles for each face of a part, the same for every one.
    const list = new Uint16Array(PART * 6);
    for (let i = 0, a = 0; i < list.length; i += 6, a += 4) {
      list[i] = list[i + 3] = a;
      list[i + 1] = a + 1;
      list[i + 2] = list[i + 4] = a + 2;
      list[i + 5] = a + 3;
    }
    this.most = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    this.corners = gl.createBuffer()!;
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.corners);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, list, gl.STATIC_DRAW);
  }

  /** A vertex shader that reads faces, as it's to be compiled. */
  shader(source: string): string {
    return source;
  }

  /** Tells a program where to read from, once it's linked. */
  ready<P extends Program>(made: P): P {
    const { program, at } = made;
    const { gl } = this;
    gl.useProgram(program);
    gl.uniform1i(at.uFaces, FACE_UNIT);
    gl.uniformBlockBinding(program, gl.getUniformBlockIndex(program, "Draws"), 1);
    return made;
  }

  /** Bytes all of it takes on the graphics card. */
  get bytes(): number {
    return this.pages.reduce((n, p) => n + p.high * ROW_BYTES + p.batch.list.byteLength, 0) + this.buffers.length * TILES * 64;
  }

  put(mesh: Pick<Mesh, "faces" | "starts">): Kept {
    const { gl } = this;
    const rows = mesh.faces.byteLength / ROW_BYTES;
    const { page, row } = this.place(rows);
    if (rows) {
      gl.activeTexture(gl.TEXTURE0 + FACE_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, page.texture);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, row, ROW, rows, gl.RG_INTEGER, gl.UNSIGNED_INT, new Uint32Array(mesh.faces));
      gl.activeTexture(gl.TEXTURE0);
    }
    return { page, row, rows, starts: mesh.starts, faces: mesh.starts[END], bytes: rows * ROW_BYTES, clear: mesh.starts[END] > mesh.starts[FIRST[2] * SQUARES], sight: 0, view: 0, behind: 0 };
  }

  private place(rows: number): { page: Page; row: number } {
    for (const page of this.pages) {
      const i = page.free.findIndex((f) => f[1] >= rows);
      if (i < 0) continue;
      const [row, room] = page.free[i];
      if (room === rows) page.free.splice(i, 1);
      else page.free[i] = [row + rows, room - rows];
      return { page, row };
    }
    // The last one grows as long as the graphics card has textures that high, so that nearly always one
    // holds everything, and all tiles are drawn with one call.
    const last = this.pages[this.pages.length - 1];
    const more = Math.max(HIGH, rows);
    if (last && last.high + more <= this.most) {
      this.grow(last, last.high + more);
      return this.place(rows);
    }
    const page: Page = { texture: this.texture(more), high: more, free: [[0, more]], batch: new Batch() };
    this.pages.push(page);
    return this.place(rows);
  }

  private texture(high: number): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0 + FACE_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG32UI, ROW, high);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.activeTexture(gl.TEXTURE0);
    return texture;
  }

  // Makes a texture higher: a new one, with what the old one had copied over on the graphics card.
  private grow(page: Page, high: number) {
    const { gl } = this;
    const texture = this.texture(high);
    const from = gl.createFramebuffer();
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from);
    gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, page.texture, 0);
    gl.activeTexture(gl.TEXTURE0 + FACE_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, ROW, page.high);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.deleteFramebuffer(from);
    gl.deleteTexture(page.texture);
    const end = page.free[page.free.length - 1];
    if (end && end[0] + end[1] === page.high) end[1] += high - page.high;
    else page.free.push([page.high, high - page.high]);
    page.texture = texture;
    page.high = high;
  }

  drop({ page, row, rows }: Kept) {
    if (!rows) return;
    const { free } = page;
    let i = free.findIndex((f) => f[0] > row);
    if (i < 0) i = free.length;
    free.splice(i, 0, [row, rows]);
    if (i + 1 < free.length && free[i][0] + free[i][1] === free[i + 1][0]) free[i][1] += free.splice(i + 1, 1)[0][1];
    if (i > 0 && free[i - 1][0] + free[i - 1][1] === free[i][0]) free[i - 1][1] += free.splice(i, 1)[0][1];
    // An empty texture goes, unless it's the only one.
    if (this.pages.length > 1 && free.length === 1 && free[0][1] === page.high) {
      this.gl.deleteTexture(page.texture);
      this.pages.splice(this.pages.indexOf(page), 1);
    }
  }

  /**
   * Finds which squares are behind hills, for all the tiles in sight of the eye, before they're drawn.
   * `whole` says whether a tile is all there, since only then can its ground hide anything.
   */
  hide(tiles: { kept: Kept; whole: boolean; at: Ground }[], matrix: Float32Array, eye: number) {
    this.look(matrix);
    const { skyline } = this;
    skyline.start();
    tiles.forEach(({ kept, whole, at }, t) => {
      const seen = this.inSight(kept, at);
      kept.behind = 0;
      const size = sizeOf(at.cell);
      for (let s = 0; s < SQUARES; s++) {
        if (!(seen & (1 << s))) continue;
        const top = at.y + (kept.starts[END + 4 + SQUARES + s] + 1) * at.cell;
        skyline.add(t * SQUARES + s, at.x + (s & 3) * size, at.z + (s >> 2) * size, size, top, whole ? at.solid[s] - eye : -Infinity);
      }
    });
    this.hidden = 0;
    skyline.find((owner) => {
      tiles[owner >> 4].kept.behind |= 1 << (owner & 15);
      this.hidden++;
    });
  }

  /** Starts a frame. */
  reset() {
    this.sent = this.draws = this.calls = this.next = 0;
    this.moved = true;
  }

  /**
   * Starts drawing with a program, for what's in view through `matrix`, from the eye or from as far off
   * as the light. `add` what it draws, in order, and then `end`.
   */
  begin(program: Program, matrix: Float32Array, near: boolean) {
    this.program = program;
    this.near = near;
    this.gl.useProgram(program.program);
    this.look(matrix);
  }

  private look(matrix: Float32Array) {
    if (!this.moved && matrix.every((v, i) => v === this.matrix[i])) return;
    this.moved = false;
    this.view++;
    this.matrix.set(matrix);
    // Left, right, bottom, top and near.
    const m = this.matrix;
    for (let i = 0; i < 5; i++) {
      const row = i >> 1;
      const sign = i & 1 ? -1 : 1;
      for (let k = 0; k < 4; k++) this.planes[i * 4 + k] = m[k * 4 + 3] + sign * m[k * 4 + row];
    }
  }

  // Which of a tile's squares are in sight. It's the same for every pass, so it's worked out once a view.
  private inSight(kept: Kept, p: Pick<Placed, "x" | "y" | "z" | "cell">): number {
    if (kept.view === this.view) return kept.sight;
    const { planes } = this;
    const { starts } = kept;
    const half = 8 * p.cell;
    // What stands in a square can reach a little out of it.
    const wide = half + p.cell;
    let seen = 0;
    for (let s = 0; s < SQUARES; s++) {
      const low = starts[END + 4 + s];
      const high = starts[END + 4 + SQUARES + s];
      if (high === 0) continue;
      const tall = ((high - low) / 2 + 1) * p.cell;
      const x = p.x + ((s & 3) * 2 + 1) * half;
      const y = p.y + ((low + high) / 2) * p.cell;
      const z = p.z + ((s >> 2) * 2 + 1) * half;
      let inside = true;
      for (let i = 0; i < 20 && inside; i += 4) {
        const [a, b, c] = [planes[i], planes[i + 1], planes[i + 2]];
        inside = a * x + b * y + c * z + planes[i + 3] + (Math.abs(a) + Math.abs(c)) * wide + Math.abs(b) * tall > 0;
      }
      if (inside) seen |= 1 << s;
    }
    kept.view = this.view;
    kept.sight = seen;
    return seen;
  }

  add(kept: Kept, pass: number, p: Placed) {
    const { page, row, starts } = kept;
    let seen = this.inSight(kept, p);
    if (this.near) seen &= ~kept.behind;
    if (p.cover) seen &= ~covered(p.cover, p.cell);
    if (!seen) return;
    const { batch } = page;
    // Water is drawn from far to near, so what's in another texture can't wait. For the rest, any order will do.
    if (batch.tiles === TILES || (pass === 2 && this.pages.some((o) => o !== page && o.batch.tiles))) this.flush();
    const base = row * ROW;
    const { floats, ints } = batch;
    const w = batch.tiles++ * 16;
    floats[w] = p.x;
    floats[w + 1] = p.y;
    floats[w + 2] = p.z;
    floats[w + 3] = p.cell;
    ints[w + 4] = base + starts[END];
    ints[w + 5] = base + starts[END + 1];
    ints[w + 6] = base + starts[END + 2];
    ints[w + 7] = base + starts[END + 3];
    ints[w + 8] = p.world[0];
    ints[w + 9] = p.world[1];
    ints[w + 10] = p.world[2];
    ints[w + 11] = p.edge ? 2 : 0;
    floats[w + 12] = p.leaves;
    floats[w + 13] = LEAF_DARK;
    const had = batch.parts;
    let from = 0;
    let to = 0;
    const put = (kind: number) => {
      if (to === from) return;
      batch.add(base + from, base + to, kind);
      this.sent += to - from;
      this.draws++;
      from = to = 0;
    };
    // The squares of a group that are seen. Those that lie one after another go in one stretch.
    const squares = (group: number, of: number, kind: number) => {
      const first = group * SQUARES;
      for (let s = 0; s < SQUARES; s++) {
        if (!(of & (1 << s))) continue;
        const [a, b] = [starts[first + s], starts[first + s + 1]];
        if (a === b) continue;
        if (a !== to) {
          put(kind);
          from = a;
        }
        to = b;
      }
    };
    const sides = (first: number, kind = 0) => {
      for (let i = 0; i < 6; i++) if (p.ways & (1 << WAYS[i])) squares(first + i, seen & (this.near ? this.facing(WAYS[i], p) : 0xffff), kind);
      put(kind);
    };
    // The ground's inside: the whole blocks, and then what else is solid.
    if (pass === INSIDE) return void (sides(FIRST[0]), batch.parts === had && batch.tiles--);
    if (pass === INSIDE + 1) return void (squares(ODD[0], seen, QUADS), put(QUADS), batch.parts === had && batch.tiles--);
    sides(FIRST[pass]);
    // Leaves far off have no holes, so they're as solid as anything and nothing shows between them.
    if (pass === (p.far ? 0 : 1)) sides(LEAVES, LEAFY);
    if (pass === 1 && !p.far) sides(INNER, LEAFY);
    squares(ODD[pass], seen, QUADS);
    put(QUADS);
    // A tile with nothing in this pass needs no place.
    if (batch.parts === had) batch.tiles--;
  }

  // The squares whose sides that look one way can be seen from the eye: not those it's behind.
  private facing(way: number, p: Placed): number {
    if (way < 2) return 0xffff;
    const wide = 16 * p.cell;
    const from = way < 4 ? p.z : p.x;
    let out = 0;
    for (let i = 0; i < 4; i++) {
      const seen = way & 1 ? from + i * wide <= 0 : from + (i + 1) * wide >= 0;
      if (seen) out |= way < 4 ? 15 << (i * 4) : 0x1111 << i;
    }
    return out;
  }

  end() {
    this.flush();
    this.program = null;
  }

  /** Draws what's been added so far, before a uniform changes. */
  flush() {
    const { gl } = this;
    if (!this.program) return;
    for (const { texture, batch } of this.pages) {
      const { parts, tiles } = batch;
      if (!parts) continue;
      const to = (this.buffers[this.next] ??= this.make());
      this.next++;
      gl.bindBuffer(gl.UNIFORM_BUFFER, to.tiles);
      gl.bufferSubData(gl.UNIFORM_BUFFER, 0, batch.floats, 0, tiles * 16);
      gl.bindBufferBase(gl.UNIFORM_BUFFER, 1, to.tiles);
      gl.bindBuffer(gl.ARRAY_BUFFER, to.parts);
      gl.bufferData(gl.ARRAY_BUFFER, batch.list, gl.STREAM_DRAW, 0, parts * 2);
      gl.activeTexture(gl.TEXTURE0 + FACE_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindVertexArray(to.array);
      gl.drawElementsInstanced(gl.TRIANGLES, PART * 6, gl.UNSIGNED_SHORT, 0, parts);
      this.calls++;
      batch.parts = batch.tiles = 0;
    }
  }

  private make(): Buffers {
    const { gl } = this;
    const made = { array: gl.createVertexArray()!, parts: gl.createBuffer()!, tiles: gl.createBuffer()! };
    gl.bindBuffer(gl.UNIFORM_BUFFER, made.tiles);
    gl.bufferData(gl.UNIFORM_BUFFER, TILES * 64, gl.DYNAMIC_DRAW);
    gl.bindVertexArray(made.array);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.corners);
    gl.bindBuffer(gl.ARRAY_BUFFER, made.parts);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribIPointer(0, 2, gl.UNSIGNED_INT, 8, 0);
    gl.vertexAttribDivisor(0, 1);
    gl.bindVertexArray(null);
    return made;
  }
}

// The squares of a tile that finer ones are all in over, with those around them. Where one next to it isn't,
// a pixel on the border between them may still need it.
function covered(cover: Float32Array, cell: number): number {
  const over = (x: number, z: number): boolean => {
    // Each of the 4 squares each way is under one part of the cover, or a quarter of it, or over four.
    const each = cell / 4;
    for (let j = Math.floor(z * each); j < (z + 1) * each; j++) for (let i = Math.floor(x * each); i < (x + 1) * each; i++) if (cover[j * cell + i] < 1) return false;
    return true;
  };
  let out = 0;
  for (let z = 0; z < 4; z++) {
    for (let x = 0; x < 4; x++) {
      let all = true;
      for (let j = Math.max(0, z - 1); j <= Math.min(3, z + 1) && all; j++) for (let i = Math.max(0, x - 1); i <= Math.min(3, x + 1) && all; i++) all = over(i, j);
      if (all) out |= 1 << (z * 4 + x);
    }
  }
  return out;
}
