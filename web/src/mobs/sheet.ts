// One big texture for everything mobs are drawn with. A picture is put on it the first time something
// needs it, so a world with only cows never unpacks a dragon.
import { readLook, type TextureFile } from "../look";

export const SHEET = 2048;
/** How big a picture may be on it. A pack's may be far bigger, and a few of those would fill it. */
const BIGGEST = 256;
/** An item is cut out along its pixels, so one from a sharp pack would have thousands of sides. */
const BIGGEST_ITEM = 64;
/** Pictures start on whole steps of this, so the smaller sizes of the sheet never mix two of them. */
const STEP = 8;
const LEVELS = 3;

export interface Spot {
  /** Where it is on the sheet, 0 to 1 across, and how much of it it takes. */
  u: number;
  v: number;
  w: number;
  h: number;
  /** Its size in pixels. */
  wide: number;
  high: number;
  /** Its average colour, 0 to 1. */
  average: [number, number, number];
  /** Whether much of it is seen through, as slime is. */
  clear: boolean;
}

export class Sheet {
  private readonly files = new Map<string, TextureFile>();
  private readonly spots = new Map<string, Spot | null>();
  private readonly pixels = new Map<string, { data: Uint8ClampedArray; wide: number; high: number }>();
  private readonly coming = new Set<string>();
  private readonly placed: { x: number; y: number; wide: number; high: number; levels: Uint8Array[] }[] = [];
  private texture: WebGLTexture | null = null;
  private shelves: { y: number; high: number; x: number }[] = [];
  private foot = 0;
  /** Goes up each time a picture arrives, for what's waiting on one. */
  version = 0;
  full = false;

  /** `arrived` is told of each picture that has come. */
  constructor(private gl: WebGL2RenderingContext, private readonly arrived: () => void = () => {}) {}

  take(files: TextureFile[]) {
    for (const f of files) this.files.set(f.name, f);
    this.version++;
  }

  static read = readLook;

  /** All there are. */
  get names(): string[] {
    return [...this.files.keys()];
  }

  has(name: string): boolean {
    return this.files.has(name) || this.spots.has(name);
  }

  meta(name: string) {
    return this.files.get(name)?.meta ?? null;
  }

  /** Where a texture is on the sheet, `undefined` while it's on its way, or `null` if there's none. */
  spot(name: string): Spot | null | undefined {
    const known = this.spots.get(name);
    if (known !== undefined) return known;
    this.fetch(name);
    return this.files.has(name) ? undefined : null;
  }

  /** A texture's own pixels, for shaping an item from its picture. */
  picture(name: string): { data: Uint8ClampedArray; wide: number; high: number } | null | undefined {
    const p = this.pixels.get(name);
    if (p) return p;
    this.fetch(name);
    return this.files.has(name) ? undefined : null;
  }

  /** How much of it is taken, 0 to 1. */
  get filled(): number {
    return this.foot / SHEET;
  }

  /** Takes everything off it again. */
  clear() {
    this.spots.clear();
    this.pixels.clear();
    this.placed.length = 0;
    this.shelves = [];
    this.foot = 0;
    this.full = false;
    this.version++;
  }

  private fetch(name: string) {
    if (this.coming.has(name) || this.pixels.has(name)) return;
    const file = this.files.get(name);
    if (!file) return;
    this.coming.add(name);
    void createImageBitmap(new Blob([file.png as BlobPart], { type: "image/png" }), { premultiplyAlpha: "none", colorSpaceConversion: "none" }).then((b) => {
      // A picture that moves is a strip of frames. The first one stands for it.
      const tall = file.meta?.animation && b.height > b.width ? b.width : b.height;
      const by = Math.min(1, (/^[^:]*:(entity|painting|font|map)\//.test(name) ? BIGGEST : BIGGEST_ITEM) / Math.max(b.width, tall));
      const [wide, high] = [Math.max(1, Math.round(b.width * by)), Math.max(1, Math.round(tall * by))];
      const ctx = new OffscreenCanvas(wide, high).getContext("2d", { willReadFrequently: true })!;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(b, 0, 0, b.width, tall, 0, 0, wide, high);
      this.add(name, ctx.getImageData(0, 0, wide, high).data, wide, high);
      b.close();
    }).catch(() => {
      // One that's broken is as good as none.
      this.coming.delete(name);
      this.files.delete(name);
      this.spots.set(name, null);
      this.version++;
    }).then(this.arrived);
  }

  /** Puts pixels on the sheet under a name. */
  add(name: string, data: Uint8ClampedArray, wide: number, high: number): Spot | null {
    this.coming.delete(name);
    this.pixels.set(name, { data, wide, high });
    this.version++;
    const at = this.room(wide, high);
    if (!at) {
      this.full = true;
      this.spots.set(name, null);
      return null;
    }
    let r = 0, g = 0, b = 0, solid = 0, partly = 0;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      r += data[i] * a;
      g += data[i + 1] * a;
      b += data[i + 2] * a;
      solid += a;
      if (a > 25 && a < 230) partly++;
    }
    const share = solid || 1;
    const average: [number, number, number] = [r / share / 255, g / share / 255, b / share / 255];
    // What's clear takes the average colour, so an edge seen from far off isn't dark.
    const first = new Uint8Array(data);
    for (let i = 0; i < first.length; i += 4) if (first[i + 3] === 0) for (let k = 0; k < 3; k++) first[i + k] = average[k] * 255;
    const levels: Uint8Array<ArrayBufferLike>[] = [first];
    for (let level = 1; level < LEVELS; level++) levels.push(halve(levels[level - 1], wide >> (level - 1), high >> (level - 1)));
    const put = { x: at[0], y: at[1], wide, high, levels };
    this.placed.push(put);
    this.upload(put);
    const spot: Spot = { u: at[0] / SHEET, v: at[1] / SHEET, w: wide / SHEET, h: high / SHEET, wide, high, average, clear: partly > data.length / 4 / 20 };
    this.spots.set(name, spot);
    return spot;
  }

  // The first shelf it fits on without wasting much, or a new one under the last.
  private room(wide: number, high: number): [number, number] | null {
    const w = Math.ceil(wide / STEP) * STEP;
    const h = Math.ceil(high / STEP) * STEP;
    let shelf = this.shelves.find((s) => s.high >= h && s.high <= h * 1.5 && s.x + w <= SHEET);
    if (!shelf) {
      if (this.foot + h > SHEET || w > SHEET) return null;
      shelf = { y: this.foot, high: h, x: 0 };
      this.foot += h;
      this.shelves.push(shelf);
    }
    const x = shelf.x;
    shelf.x += w;
    return [x, shelf.y];
  }

  private upload(p: { x: number; y: number; wide: number; high: number; levels: Uint8Array[] }) {
    const { gl } = this;
    this.bind();
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    p.levels.forEach((data, level) => {
      const w = p.wide >> level;
      const h = p.high >> level;
      if (w && h) gl.texSubImage2D(gl.TEXTURE_2D, level, p.x >> level, p.y >> level, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data as Uint8Array<ArrayBuffer>);
    });
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  }

  /** Binds the sheet to the unit that's active. */
  bind() {
    const { gl } = this;
    if (this.texture) {
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      return;
    }
    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texStorage2D(gl.TEXTURE_2D, LEVELS, gl.RGBA8, SHEET, SHEET);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  restore(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.texture = null;
    for (const p of this.placed) this.upload(p);
  }
}

function halve(from: Uint8Array, wide: number, high: number): Uint8Array {
  const w = wide >> 1;
  const h = high >> 1;
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let a = 0;
      const c = [0, 0, 0];
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const i = ((y * 2 + dy) * wide + x * 2 + dx) * 4;
        const weight = from[i + 3] + 1;
        for (let k = 0; k < 3; k++) c[k] += from[i + k] * weight;
        a += weight;
      }
      const o = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) out[o + k] = c[k] / a;
      out[o + 3] = Math.min(255, a / 4);
    }
  }
  return out;
}
