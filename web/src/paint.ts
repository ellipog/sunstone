// Turns a region's overview into the pictures the land is drawn from, on the graphics card: its heights,
// its colours and which way it slopes, each at every size. The overview's own numbers go up as they
// came, and a shader looks each column's colour up in small tables of block states and biomes.
import type { Blocks } from "./ready";
import { HIGHEST, link, type Program, WATER_LIGHT, WHOLE_VERTEX } from "./shaders";
import { REGION } from "./tile";

/** The height of a column that isn't there. */
export const NOWHERE = -32768;
/** The height of a column in a chunk that's there, with nothing in it but rock, as far as anyone is told. */
export const ROCKY = -32767;
/** What the height picture holds for a column that isn't there, and for one with nothing in it. */
const GONE = 4096;
const EMPTY = 8192;
/** And for one of rock. */
const ROCK = 5120;
/** How many squares of 4 × 4 columns with a biome each lie along a region's side. */
export const CELLS = 128;

/** What a region's overview says of each column, or of every fourth where it's only seen from afar. */
export interface Ground {
  grain: number;
  side: number;
  tops: Uint16Array;
  heights: Int16Array;
  depths: Uint8Array;
  /** The biome of each square of 4 × 4 columns. */
  cells: Uint8Array;
  biomeNames: string[];
}

/** Pictures of the same size, a layer for each region, with `levels` sizes each. */
export interface Pictures {
  heights: WebGLTexture;
  colors: WebGLTexture;
  slopes: WebGLTexture;
  side: number;
  levels: number;
}

// Units past those every program shares, a layer may use or the faces are on, so nothing else has to be bound again.
const OWN = { uStates: 17, uHigh: 18, uDepths: 19, uCells: 20, uTopOf: 21, uTops: 22, uTints: 23 } as const;
/** How many states there are in a row of their picture, and tops in theirs. */
const ROW = 256;
const TOP_ROW = 64;
/** The most biomes a region and those around it are painted with. The rest look as the first one does. */
const BIOMES = 256;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp isampler2D;
precision highp usampler2D;
precision highp sampler2DArray;
layout(location = 0) out vec4 oHeight;
layout(location = 1) out vec4 oColor;
layout(location = 2) out vec4 oSlope;
// Numbers from 0 to 255 as they're kept in bytes, with what's past the point cut off.
vec4 bytes(vec4 v) { return floor(v + 4e-5) / 255.0; }
// A height as near as the picture's half floats have it. Some cards cut the rest off, which adds up.
float near(float h) {
  float each = exp2(floor(log2(max(abs(h), 0.01))) - 10.0);
  return floor(h / each + 0.5) * each;
}
`;

const PAINT_FRAGMENT = `${HEAD}
uniform usampler2D uStates;   // each column's top block, how high it is, and how deep the water on it
uniform isampler2D uHigh;     // with a border of the regions beside this one
uniform usampler2D uDepths;
uniform usampler2D uCells;    // which row of uTints each square of 4 x 4 columns has, with a border too
uniform usampler2D uTopOf;    // which top each block state has
uniform sampler2D uTops;      // a top's colour, how high it lies in its block, and twice its kind of tint
uniform sampler2D uTints;     // a biome's grass, foliage, dry foliage and water, and what's under shallow water
uniform int uGrain;           // how many blocks a pixel is wide
uniform float uLevel;         // how high the mist lies
ivec2 c;
float own;
float at(int x, int z) {
  int h = texelFetch(uHigh, c + ivec2(x, z) + 1, 0).r;
  return h <= ${ROCKY} ? own : float(h);
}
vec3 tint(ivec2 cell, int kind) { return texelFetch(uTints, ivec2(kind, int(texelFetch(uCells, cell + 1, 0).r)), 0).rgb * 255.0; }
void main() {
  c = ivec2(gl_FragCoord.xy);
  int h = texelFetch(uHigh, c + 1, 0).r;
  oSlope = vec4(128.0 / 255.0);
  oColor = vec4(0.0);
  if (h == ${NOWHERE}) {
    oHeight = vec4(${GONE}.0);
    return;
  }
  if (h == ${ROCKY}) {
    oHeight = vec4(${ROCK}.0);
    oColor.a = 64.0 / 255.0;
    return;
  }
  int state = int(texelFetch(uStates, c, 0).r);
  if (state == 0) {
    oHeight = vec4(${EMPTY}.0);
    oColor.a = 64.0 / 255.0;
    return;
  }
  own = float(h);
  int n = int(texelFetch(uTopOf, ivec2(state % ${ROW}, state / ${ROW}), 0).r);
  vec4 top = texelFetch(uTops, ivec2(n % ${TOP_ROW}, n / ${TOP_ROW}), 0);
  int kind = int(top.a * 0.5 - 0.02);
  oHeight = vec4(near(own + top.a - float(kind) * 2.0));
  bool water = kind == 5;
  int across = 4 / uGrain;
  vec3 color = top.rgb;
  if (kind > 0) {
    // Eased from one biome to the next, as the blocks' colours are.
    int from = min(kind, 4) - 1;
    vec2 f = (vec2(c) + 0.5) / float(across) - 0.5;
    ivec2 a = ivec2(floor(f));
    vec2 w = f - vec2(a);
    vec3 t = (tint(a, from) * (1.0 - w.x) + tint(a + ivec2(1, 0), from) * w.x) * (1.0 - w.y)
      + (tint(a + ivec2(0, 1), from) * (1.0 - w.x) + tint(a + ivec2(1, 1), from) * w.x) * w.y;
    color = color * t / 255.0;
  }
  float west = at(-1, 0);
  float east = at(1, 0);
  float north = at(0, -1);
  float south = at(0, 1);
  float grain = float(uGrain);
  float alpha = 0.0;
  if (water) {
    // As the see-through water near looks: the floor under it gets darker with each block.
    float deep = float(texelFetch(uDepths, c, 0).r);
    float l = max(0.0, 15.0 - deep) / 15.0;
    float s = clamp((l - 0.25) / 0.5, 0.0, 1.0);
    float reach = 0.38 * (0.5 * (l / (4.0 - 3.0 * l)) + 0.5 * s * s * (3.0 - 2.0 * s));
    color = color * 0.62 * float(${WATER_LIGHT}) + tint(c / across, 4) * reach;
    color.b = min(255.0, color.b);
    alpha = 128.0 + min(127.0, deep * 8.0);
  } else {
    // A column lower than the ones beside it lies in their shade.
    float dip = max(0.0, (east + west + south + north) / 4.0 - own);
    color *= 1.0 - min(0.24, dip / grain * 0.07);
  }
  oColor = bytes(vec4(color, alpha));
  vec2 slope = vec2(west - east, north - south) * (0.35 / grain);
  oSlope = bytes(vec4(slope / length(vec3(slope, 1.0)) * 127.0 + 128.0, 0.0, 0.0));
}`;

// Each picture at half the size of the one before, every pixel the average of four. In the smaller
// ones, a column that isn't there or has nothing in it is as high as the mist.
const HALVE_FRAGMENT = `${HEAD}
uniform sampler2DArray uHeights;
uniform sampler2DArray uColors;
uniform sampler2DArray uNormals;
uniform int uLayer;
uniform float uLevel;
float high(ivec2 p) {
  float h = texelFetch(uHeights, ivec3(p, uLayer), 0).r;
  return h > ${HIGHEST} ? uLevel : h;
}
vec4 whole(vec4 v) { return floor(v * 255.0 + 0.5); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) * 2;
  const ivec2 X = ivec2(1, 0);
  const ivec2 Z = ivec2(0, 1);
  oHeight = vec4(near((high(p) + high(p + X) + high(p + Z) + high(p + X + Z)) / 4.0));
  oColor = bytes((whole(texelFetch(uColors, ivec3(p, uLayer), 0)) + whole(texelFetch(uColors, ivec3(p + X, uLayer), 0))
    + whole(texelFetch(uColors, ivec3(p + Z, uLayer), 0)) + whole(texelFetch(uColors, ivec3(p + X + Z, uLayer), 0)) + 2.0) / 4.0);
  oSlope = bytes((whole(texelFetch(uNormals, ivec3(p, uLayer), 0)) + whole(texelFetch(uNormals, ivec3(p + X, uLayer), 0))
    + whole(texelFetch(uNormals, ivec3(p + Z, uLayer), 0)) + whole(texelFetch(uNormals, ivec3(p + X + Z, uLayer), 0)) + 2.0) / 4.0);
}`;

/** What lies under shallow water, as far as anyone can tell from its biome. */
function floorOf(biome: string): [number, number, number] {
  if (/river|swamp/.test(biome)) return [128, 116, 96];
  if (/warm|beach|desert/.test(biome) && !/luke/.test(biome)) return [217, 205, 162];
  return /cold|frozen/.test(biome) ? [126, 122, 120] : [184, 174, 142];
}

/** The regions around one, in rows from the north-west, with itself in the middle and nothing where none is known. */
export type Around = (Ground | undefined)[];

export class Brush {
  private readonly paintIt: Program;
  private readonly halveIt: Program;
  private readonly target: WebGLFramebuffer;
  private readonly source: WebGLFramebuffer;
  private readonly states: WebGLTexture;
  private readonly high: WebGLTexture;
  private readonly depths: WebGLTexture;
  private readonly cells: WebGLTexture;
  private topOf: WebGLTexture | null = null;
  private tops: WebGLTexture | null = null;
  private readonly tints: WebGLTexture;
  private readonly cellBytes = new Uint8Array((CELLS + 2) ** 2);
  private readonly tintBytes = new Uint8Array(BIOMES * 5 * 4);
  /** Whether heights can be drawn. A few old cards can't, and then they're worked out here and sent. */
  private readonly drawsHeights: boolean;
  /** A place to paint a region that only its small pictures are kept of. */
  private aside: Pictures | null = null;

  private blocks: Blocks | null = null;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.drawsHeights = (gl.getExtension("EXT_color_buffer_float") ?? gl.getExtension("EXT_color_buffer_half_float")) !== null;
    this.paintIt = link(gl, WHOLE_VERTEX, PAINT_FRAGMENT);
    this.halveIt = link(gl, WHOLE_VERTEX, HALVE_FRAGMENT);
    this.target = gl.createFramebuffer()!;
    this.source = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target);
    gl.drawBuffers([this.drawsHeights ? gl.COLOR_ATTACHMENT0 : gl.NONE, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    this.states = this.make(OWN.uStates, gl.R16UI, REGION, REGION);
    this.high = this.make(OWN.uHigh, gl.R16I, REGION + 2, REGION + 2);
    this.depths = this.make(OWN.uDepths, gl.R8UI, REGION, REGION);
    this.cells = this.make(OWN.uCells, gl.R8UI, CELLS + 2, CELLS + 2);
    this.tints = this.make(OWN.uTints, gl.RGBA8, 5, BIOMES);
  }

  /** Whether it can paint without waiting for its shaders, or for what blocks look like. */
  get ready(): boolean {
    return this.blocks !== null && this.paintIt.ready && this.halveIt.ready;
  }

  /** Says what blocks look like. */
  equip(blocks: Blocks) {
    if (this.blocks) return;
    const { gl } = this;
    this.blocks = blocks;
    const wide = blocks.tops instanceof Uint32Array;
    const rows = Math.ceil(blocks.tops.length / ROW);
    this.topOf = this.make(OWN.uTopOf, wide ? gl.R32UI : gl.R16UI, ROW, rows);
    const padded = new (blocks.tops.constructor as { new (n: number): Uint16Array | Uint32Array })(ROW * rows);
    padded.set(blocks.tops);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, ROW, rows, gl.RED_INTEGER, wide ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, padded);
    const high = Math.ceil(blocks.colors.length / 4 / TOP_ROW);
    this.tops = this.make(OWN.uTops, gl.RGBA32F, TOP_ROW, high);
    const colors = new Float32Array(TOP_ROW * high * 4);
    colors.set(blocks.colors);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TOP_ROW, high, gl.RGBA, gl.FLOAT, colors);
  }

  private make(unit: number, format: number, wide: number, high: number): WebGLTexture {
    const { gl } = this;
    const t = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, wide, high);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return t;
  }

  end() {
    const { gl } = this;
    for (const t of [this.states, this.high, this.depths, this.cells, this.tints, this.topOf, this.tops]) gl.deleteTexture(t);
    if (this.aside) for (const t of [this.aside.heights, this.aside.colors, this.aside.slopes]) gl.deleteTexture(t);
    gl.deleteFramebuffer(this.target);
    gl.deleteFramebuffer(this.source);
    gl.deleteProgram(this.paintIt.program);
    gl.deleteProgram(this.halveIt.program);
  }

  /** Paints a region into a layer of some pictures of its own size. `level` is how high the mist lies. */
  paint(to: Pictures, layer: number, around: Around, level: number) {
    const { gl } = this;
    const g = around[4]!;
    this.send(g, around);
    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target);
    // None of these may be bound where a program could read it while it's drawn to.
    for (const unit of [2, 3, 4]) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    }
    gl.useProgram(this.paintIt.program);
    for (const [name, unit] of Object.entries(OWN)) gl.uniform1i(this.paintIt.at[name], unit);
    gl.uniform1i(this.paintIt.at.uGrain, g.grain);
    gl.uniform1f(this.paintIt.at.uLevel, level);
    this.aim(this.target, to, layer, 0);
    gl.viewport(0, 0, to.side, to.side);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.useProgram(this.halveIt.program);
    gl.uniform1i(this.halveIt.at.uLayer, layer);
    gl.uniform1f(this.halveIt.at.uLevel, level);
    const read = (low: number, high: number) => {
      for (const [unit, t] of [[2, to.heights], [3, to.colors], [4, to.slopes]] as const) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_BASE_LEVEL, low);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAX_LEVEL, high);
      }
    };
    for (let l = 1; l < to.levels; l++) {
      read(l - 1, l - 1);
      this.aim(this.target, to, layer, l);
      gl.viewport(0, 0, to.side >> l, to.side >> l);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    read(0, 1000);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!this.drawsHeights) this.sendHeights(to, layer, g, level);
  }

  /** Copies a layer's smaller sizes to one of some smaller pictures. It was painted from `g`, with the mist at `level`. */
  copy(from: Pictures, layer: number, to: Pictures, at: number, g: Ground, level: number) {
    const { gl } = this;
    const skip = Math.log2(from.side / to.side);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.source);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.target);
    for (let l = 0; l < to.levels; l++) {
      this.aim(this.source, from, layer, l + skip, gl.READ_FRAMEBUFFER);
      this.aim(this.target, to, at, l, gl.DRAW_FRAMEBUFFER);
      const side = to.side >> l;
      for (let i = this.drawsHeights ? 0 : 1; i < 3; i++) {
        gl.readBuffer(gl.COLOR_ATTACHMENT0 + i);
        gl.drawBuffers([0, 1, 2].map((k) => (k === i ? gl.COLOR_ATTACHMENT0 + k : gl.NONE)));
        gl.blitFramebuffer(0, 0, side, side, 0, 0, side, side, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      }
    }
    gl.drawBuffers([this.drawsHeights ? gl.COLOR_ATTACHMENT0 : gl.NONE, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!this.drawsHeights) this.sendHeights(to, at, g, level);
  }

  /** Pictures of one region by itself, for one that has no layer of its own at its full size. */
  get spare(): Pictures {
    if (this.aside) return this.aside;
    const { gl } = this;
    const levels = Math.log2(REGION) - 2;
    const make = (format: number) => {
      const t = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE0 + 2);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, format, REGION, REGION, 1);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_NEAREST);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      return t;
    };
    this.aside = { heights: make(gl.R16F), colors: make(gl.RGBA8), slopes: make(gl.RG8), side: REGION, levels };
    return this.aside;
  }

  private aim(buffer: WebGLFramebuffer, to: Pictures, layer: number, level: number, where: number = this.gl.FRAMEBUFFER) {
    const { gl } = this;
    gl.bindFramebuffer(where, buffer);
    if (this.drawsHeights) gl.framebufferTextureLayer(where, gl.COLOR_ATTACHMENT0, to.heights, level, layer);
    gl.framebufferTextureLayer(where, gl.COLOR_ATTACHMENT1, to.colors, level, layer);
    gl.framebufferTextureLayer(where, gl.COLOR_ATTACHMENT2, to.slopes, level, layer);
  }

  // Takes what a region's painted from to the graphics card.
  private send(g: Ground, around: Around) {
    const { gl } = this;
    const { side } = g;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const put = (unit: number, texture: WebGLTexture, x: number, y: number, wide: number, high: number, type: number, from: ArrayBufferView) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, wide, high, gl.RED_INTEGER, type, from);
    };
    put(OWN.uStates, this.states, 0, 0, side, side, gl.UNSIGNED_SHORT, g.tops);
    put(OWN.uDepths, this.depths, 0, 0, side, side, gl.UNSIGNED_BYTE, g.depths);
    put(OWN.uHigh, this.high, 1, 1, side, side, gl.SHORT, g.heights);
    for (const [i, dx, dz] of [[1, 0, -1], [3, -1, 0], [5, 1, 0], [7, 0, 1]] as const) {
      const from = around[i];
      const edge = new Int16Array(side).fill(NOWHERE);
      if (from) {
        const f = g.grain / from.grain;
        const near = Math.floor((side - 1) * f);
        for (let k = 0; k < side; k++) {
          const along = Math.floor(k * f);
          const x = dx < 0 ? near : dx > 0 ? 0 : along;
          const z = dz < 0 ? near : dz > 0 ? 0 : along;
          edge[k] = from.heights[z * from.side + x];
        }
      }
      if (dx) put(OWN.uHigh, this.high, dx < 0 ? 0 : side + 1, 1, 1, side, gl.SHORT, edge);
      else put(OWN.uHigh, this.high, 1, dz < 0 ? 0 : side + 1, side, 1, gl.SHORT, edge);
    }

    // The biomes of this region and the ones on its borders, each once.
    const rows = new Map<string, number>();
    const row = (name: string) => {
      let n = rows.get(name);
      if (n !== undefined) return n;
      n = rows.size < BIOMES ? rows.size : 0;
      if (rows.size < BIOMES) {
        const { grass, foliage, dry, water } = this.blocks!.biome(name);
        [grass, foliage, dry, water, floorOf(name)].forEach((c, k) => this.tintBytes.set(c, (n! * 5 + k) * 4));
      }
      rows.set(name, n);
      return n;
    };
    const wide = CELLS + 2;
    const mine = Uint8Array.from({ length: 256 }, (_, i) => row(g.biomeNames[i < g.biomeNames.length ? i : 0] ?? ""));
    const { cellBytes } = this;
    for (let z = 0; z < CELLS; z++) for (let x = 0; x < CELLS; x++) cellBytes[(z + 1) * wide + x + 1] = mine[g.cells[z * CELLS + x]];
    const border = (x: number, z: number) => {
      const ox = x === 0 ? -1 : x > CELLS ? 1 : 0;
      const oz = z === 0 ? -1 : z > CELLS ? 1 : 0;
      const from = around[(oz + 1) * 3 + ox + 1];
      if (from) return row(from.biomeNames[from.cells[(z - 1 - oz * CELLS) * CELLS + x - 1 - ox * CELLS]] ?? from.biomeNames[0] ?? "");
      return cellBytes[Math.min(CELLS, Math.max(1, z)) * wide + Math.min(CELLS, Math.max(1, x))];
    };
    for (let i = 0; i < wide; i++) {
      cellBytes[i] = border(i, 0);
      cellBytes[(wide - 1) * wide + i] = border(i, wide - 1);
      cellBytes[i * wide] = border(0, i);
      cellBytes[i * wide + wide - 1] = border(wide - 1, i);
    }
    put(OWN.uCells, this.cells, 0, 0, wide, wide, gl.UNSIGNED_BYTE, cellBytes);
    gl.activeTexture(gl.TEXTURE0 + OWN.uTints);
    gl.bindTexture(gl.TEXTURE_2D, this.tints);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 5, Math.min(BIOMES, rows.size), gl.RGBA, gl.UNSIGNED_BYTE, this.tintBytes);
    for (const [unit, t] of [[OWN.uTopOf, this.topOf], [OWN.uTops, this.tops]] as const) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
    }
  }

  // The heights at every size, where the graphics card can't draw them.
  private sendHeights(to: Pictures, layer: number, g: Ground, level: number) {
    const { gl } = this;
    const blocks = this.blocks!;
    gl.activeTexture(gl.TEXTURE0 + 2);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, to.heights);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    let heights = Float32Array.from(g.heights, (h, i) => {
      if (h === NOWHERE) return GONE;
      if (h === ROCKY) return ROCK;
      if (g.tops[i] === 0) return EMPTY;
      const n = blocks.colors[blocks.tops[g.tops[i]] * 4 + 3];
      return h + n - Math.floor(n * 0.5 - 0.02) * 2;
    });
    const last = to.side >> (to.levels - 1);
    for (let side = g.side; side >= last; side >>= 1) {
      const l = Math.log2(to.side / side);
      if (l >= 0) gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, l, 0, 0, layer, side, side, 1, gl.RED, gl.FLOAT, heights);
      if (side === g.side) heights = heights.map((h) => (h > 2000 ? level : h));
      const next = new Float32Array((side >> 1) ** 2);
      for (let i = 0; i < next.length; i++) {
        const a = (Math.floor(i / (side >> 1)) * side + (i % (side >> 1))) * 2;
        next[i] = (heights[a] + heights[a + 1] + heights[a + side] + heights[a + side + 1]) / 4;
      }
      heights = next;
    }
  }
}
