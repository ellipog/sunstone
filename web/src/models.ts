// Models turned into quads, as the game bakes them: parents and textures followed, and elements rotated.
// The server does this for every block state (server/bake.calx), so it's only here for models that
// aren't a state's, such as an item's or an item frame's.
import { CUTOUT, type Json, type Look } from "./look";
import type { Quad } from "./ready";

export type { Quad };

// Directions, in the order of the server's face bits.
const DOWN = 0;
const UP = 1;
const NORTH = 2;
const SOUTH = 3;
const WEST = 4;
const NAMES = ["down", "up", "north", "south", "west", "east"];
const NORMALS = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];



const CORNERS: Record<string, number[][]> = {
  // Which of from (0) and to (1) each corner takes for x, y and z.
  down: [[0, 0, 1], [0, 0, 0], [1, 0, 0], [1, 0, 1]],
  up: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]],
  north: [[1, 1, 0], [1, 0, 0], [0, 0, 0], [0, 1, 0]],
  south: [[0, 1, 1], [0, 0, 1], [1, 0, 1], [1, 1, 1]],
  west: [[0, 1, 0], [0, 0, 0], [0, 0, 1], [0, 1, 1]],
  east: [[1, 1, 1], [1, 0, 1], [1, 0, 0], [1, 1, 0]],
};

function defaultUv(face: string, f: number[], t: number[]): number[] {
  switch (face) {
    case "down": return [f[0], 16 - t[2], t[0], 16 - f[2]];
    case "up": return [f[0], f[2], t[0], t[2]];
    case "north": return [16 - t[0], 16 - t[1], 16 - f[0], 16 - f[1]];
    case "south": return [f[0], 16 - t[1], t[0], 16 - f[1]];
    case "west": return [f[2], 16 - t[1], t[2], 16 - f[1]];
    default: return [16 - t[2], 16 - t[1], 16 - f[2], 16 - f[1]];
  }
}

function turn(p: number[], axis: number, degrees: number, o: number[]): number[] {
  if (degrees === 0) return p;
  const r = (degrees * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const a = (axis + 1) % 3;
  const b = (axis + 2) % 3;
  const out = p.slice();
  const pa = p[a] - o[a];
  const pb = p[b] - o[b];
  out[a] = o[a] + pa * c - pb * s;
  out[b] = o[b] + pa * s + pb * c;
  return out;
}

function facing(n: number[]): number {
  let best = UP;
  let most = -Infinity;
  for (let d = 0; d < 6; d++) {
    const along = n[0] * NORMALS[d][0] + n[1] * NORMALS[d][1] + n[2] * NORMALS[d][2];
    if (along > most + 1e-4) {
      most = along;
      best = d;
    }
  }
  return best;
}

const spaced = (id: string) => (id.includes(":") ? id : `minecraft:${id}`);
const ZERO = [0, 0, 0];
const MIDDLE = [8, 8, 8];

// Textures wider than a block's 16 pixels. A layer of the array of textures only holds 16 × 16, so
// these are cut into windows, a layer each.

/**
 * A window on a texture, in the pixels of the game's own: its corner, how wide it is, and how far
 * to the right and down it's used. The rest of it is left clear.
 */
export type Window = [u: number, v: number, size: number, right: number, bottom: number];

export interface Windows {
  /** How many pixels wide the game's own texture is, whatever a pack's is. */
  wide: number;
  at: Window[];
}

const WIDE: [RegExp, number][] = [
  [/^minecraft:block\/\w+_(hanging_sign|sign|shelf|tentacles)$|^minecraft:block\/shelf_mushroom_stage\d$/, 32],
  [/^minecraft:block\/straw_bed$/, 64],
];
// Flowing water and lava: the sides' part, the top's where it runs straight, and where it runs askew.
const FLOWS: Window[] = [[0, 0, 16, 16, 16], [8, 8, 16, 24, 24], [4, 4, 24, 28, 28]];

/** The windows a texture is cut into, none for one that isn't used, or `null` for one that's kept whole. */
export function windows(texture: string): Windows | null {
  if (/^minecraft:block\/(water|lava)_flow$/.test(texture)) return { wide: 32, at: FLOWS };
  // The cracks of a block being broken, which a map never shows.
  if (/^minecraft:block\/(destroy_|debug)/.test(texture)) return { wide: 16, at: [] };
  if (texture.startsWith("minecraft:entity/")) return { wide: 16, at: [] };
  const wide = WIDE.find(([name]) => name.test(texture))?.[1];
  if (!wide) return null;
  const at: Window[] = [];
  for (let v = 0; v < wide; v += 16) for (let u = 0; u < wide; u += 16) at.push([u, v, 16, u + 16, v + 16]);
  return { wide, at };
}

/** The name of a window's layer. */
export const windowName = (texture: string, [u, v, size]: Window | [number, number, number]) => `${texture}#${u},${v},${size}`;

export class Models {
  /** The textures models name that aren't there, each with a model that does. */
  readonly missing = new Map<string, string>();
  private readonly layers = new Map<string, number>();
  private readonly flat = new Map<string, { textures: Record<string, string>; elements: Json[] }>();
  private readonly cuts = new Map<string, Windows | null>();

  constructor(
    private readonly look: Pick<Look, "models">,
    names: string[],
    private readonly kinds: ArrayLike<number>,
  ) {
    // Windows that look the same share a layer, which has all their names.
    names.forEach((all, i) => all.split("|").forEach((n) => this.layers.set(n, i)));
  }

  layer(texture: string): number {
    return this.layers.get(spaced(texture)) ?? -1;
  }

  private flatten(id: string) {
    const key = spaced(id);
    let made = this.flat.get(key);
    if (made) return made;
    made = { textures: {}, elements: [] };
    let at: string | undefined = key;
    for (let depth = 0; at && depth < 24; depth++) {
      const m: Json = this.look.models[at];
      if (!m) break;
      for (const [k, v] of Object.entries<Json>(m.textures ?? {})) {
        if (!(k in made.textures)) made.textures[k] = typeof v === "string" ? v : v.sprite;
      }
      if (!made.elements.length && m.elements) made.elements = m.elements;
      at = m.parent && spaced(m.parent);
    }
    this.flat.set(key, made);
    return made;
  }

  private resolve(textures: Record<string, string>, name: string): string | undefined {
    let at: string | undefined = name;
    for (let depth = 0; at?.startsWith("#") && depth < 12; depth++) at = textures[at.slice(1)];
    return at?.startsWith("#") ? undefined : at;
  }

  /** A model's quads. `choice` names it and how it's turned, as a block state's file does. */
  quads(choice: Json): Quad[] {
    const { textures, elements } = this.flatten(choice.model);
    return elements.flatMap((e) => this.element(e, textures, choice));
  }

  private element(e: Json, textures: Record<string, string>, choice: Json): Quad[] {
    const out: Quad[] = [];
    const x = choice.x ?? 0;
    const y = choice.y ?? 0;
    const z = choice.z ?? 0;
    // The game turns a variant by x, then y, then z, each the other way round from the usual.
    const whole = (p: number[], center: number[]) => turn(turn(turn(p, 0, -x, center), 1, -y, center), 2, -z, center);
    const r = e.rotation;
    const axis = r?.axis ? ["x", "y", "z"].indexOf(r.axis) : -1;
    const turns: [number, number][] = !r ? [] : axis >= 0 ? [[axis, r.angle ?? 0]] : [[0, r.x ?? 0], [1, r.y ?? 0], [2, r.z ?? 0]];
    const place = (p: number[], hinge: number[], center: number[]) => {
      let q = p;
      for (const [k, angle] of turns) q = turn(q, k, angle, hinge);
      return whole(q, center);
    };
    const stretch = r?.rescale && axis >= 0 ? 1 / Math.cos((Math.abs(r.angle) * Math.PI) / 180) : 1;
    for (const [face, f] of Object.entries<Json>(e.faces ?? {})) {
      const texture = this.resolve(textures, f.texture.startsWith("#") || f.texture.includes("/") ? f.texture : `#${f.texture}`);
      if (!texture) {
        this.missing.set(f.texture, choice.model);
        continue;
      }
      const box = f.uv ?? defaultUv(face, e.from, e.to);
      const spin = ((f.rotation ?? 0) / 90) | 0;
      const at = new Float32Array(12);
      const uv = new Float32Array(8);
      CORNERS[face].forEach((c, i) => {
        let p = [0, 1, 2].map((k) => (c[k] ? e.to[k] : e.from[k]));
        if (stretch !== 1) p = p.map((v, k) => (k === axis ? v : r.origin[k] + (v - r.origin[k]) * stretch));
        at.set(place(p, r?.origin ?? MIDDLE, MIDDLE).map((v) => v / 16), i * 3);
        const k = (i + spin) % 4;
        uv[i * 2] = k < 2 ? box[0] : box[2];
        uv[i * 2 + 1] = k === 0 || k === 3 ? box[1] : box[3];
      });
      const own = NAMES.indexOf(face);
      const dir = facing(place(NORMALS[own], ZERO, ZERO));
      if (choice.uvlock && (x || y || z)) {
        // A locked texture lies as if the block hadn't been turned: each point of it goes where
        // the turn takes its place on the face.
        const to = facing(whole(NORMALS[own], ZERO));
        for (let i = 0; i < 4; i++) {
          const [u, v] = flatOn(to, whole(pointOn(own, uv[i * 2], uv[i * 2 + 1]), MIDDLE));
          uv[i * 2] = Math.min(16, Math.max(0, u));
          uv[i * 2 + 1] = Math.min(16, Math.max(0, v));
        }
      }
      const side = NAMES.indexOf(f.cullface === "bottom" ? "down" : (f.cullface ?? ""));
      const cull = side < 0 ? -1 : facing(whole(NORMALS[side], ZERO));
      const flat = e.shade === false || e.shade_direction_override === "up";
      this.lay(out, spaced(texture), choice.model, {
        at, uv, layer: -1, tint: f.tintindex ?? -1, dir: flat ? UP : dir, cull, shade: !flat, glow: (e.light_emission ?? 0) > 0, pass: -1,
      });
    }
    return out;
  }

  // Puts a quad in the layer its texture is in, or in as many parts as it takes where the texture
  // is cut into windows. The quad's places on the texture are 0 to 16 across the whole of it.
  private lay(out: Quad[], texture: string, model: string, q: Quad) {
    let cut = this.cuts.get(texture);
    if (cut === undefined) {
      cut = windows(texture);
      this.cuts.set(texture, cut);
    }
    if (!cut) {
      q.layer = this.layer(texture);
      if (q.layer < 0) {
        this.missing.set(texture, model);
        return;
      }
      if (q.pass < 0) q.pass = this.kinds[q.layer] ?? CUTOUT;
      out.push(q);
      return;
    }
    const scale = cut.wide / 16;
    const us = [0, 2, 4, 6].map((i) => q.uv[i] * scale);
    const vs = [1, 3, 5, 7].map((i) => q.uv[i] * scale);
    const all = parts(cut.at, Math.min(...us), Math.min(...vs), Math.max(...us), Math.max(...vs));
    if (all.some((p) => this.layer(windowName(texture, p.window)) < 0)) {
      // One that wasn't cut is drawn squashed.
      this.missing.set(texture, model);
      q.layer = this.layer(texture);
      if (q.pass < 0) q.pass = this.kinds[q.layer] ?? CUTOUT;
      if (q.layer >= 0) out.push(q);
      return;
    }
    for (const part of all) {
      const layer = this.layer(windowName(texture, part.window));
      const at = new Float32Array(12);
      const uv = new Float32Array(8);
      const whole = part.whole;
      for (let i = 0; i < 4; i++) {
        const u = whole ? us[i] : us[i] === Math.min(...us) ? part.u0 : part.u1;
        const v = whole ? vs[i] : vs[i] === Math.min(...vs) ? part.v0 : part.v1;
        const [wu, wv, size] = part.window;
        // An eighth of a pixel in from an edge inside the window, so what's beside it never shows.
        uv[i * 2] = ((u - wu + edge(u, part.u0, part.u1, wu, size)) * 16) / size;
        uv[i * 2 + 1] = ((v - wv + edge(v, part.v0, part.v1, wv, size)) * 16) / size;
        const p = whole ? q.at.subarray(i * 3, i * 3 + 3) : within(q.at, us, vs, u, v);
        at.set(p, i * 3);
      }
      out.push({ ...q, at, uv, layer, pass: q.pass < 0 ? (this.kinds[layer] ?? CUTOUT) : q.pass });
    }
  }

}

// Where a point of a side's texture is on the block, when the texture lies as it does by default,
// and the other way round.
function pointOn(face: number, u: number, v: number): number[] {
  switch (face) {
    case DOWN: return [u, 0, 16 - v];
    case UP: return [u, 16, v];
    case NORTH: return [16 - u, 16 - v, 0];
    case SOUTH: return [u, 16 - v, 16];
    case WEST: return [0, 16 - v, u];
    default: return [16, 16 - v, 16 - u];
  }
}

function flatOn(face: number, [x, y, z]: number[]): [number, number] {
  switch (face) {
    case DOWN: return [x, 16 - z];
    case UP: return [x, z];
    case NORTH: return [16 - x, 16 - y];
    case SOUTH: return [x, 16 - y];
    case WEST: return [z, 16 - y];
    default: return [16 - z, 16 - y];
  }
}

interface Part {
  window: Window;
  whole: boolean;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

const inside = ([wu, wv, , right, bottom]: Window, u0: number, v0: number, u1: number, v1: number) => u0 >= wu - 0.01 && v0 >= wv - 0.01 && u1 <= right + 0.01 && v1 <= bottom + 0.01;

// The windows that cover a part of a texture, and what each has of it: one if there's one that has
// it all, or as many as it takes.
function parts(all: Window[], u0: number, v0: number, u1: number, v1: number): Part[] {
  const one = all.find((w) => inside(w, u0, v0, u1, v1));
  if (one) return [{ window: one, whole: true, u0, v0, u1, v1 }];
  const out: Part[] = [];
  let top = v0;
  while (top < v1 - 0.01) {
    let bottom = v1;
    let left = u0;
    while (left < u1 - 0.01) {
      // The window that has this corner and reaches furthest from it.
      let best: Window | undefined;
      for (const w of all) {
        if (!inside(w, left, top, left + 0.02, top + 0.02)) continue;
        if (!best || w[3] + w[4] > best[3] + best[4]) best = w;
      }
      if (!best) return out;
      const right = Math.min(u1, best[3]);
      bottom = Math.min(bottom, best[4]);
      out.push({ window: best, whole: false, u0: left, v0: top, u1: right, v1: bottom });
      left = right;
    }
    for (const p of out) if (p.v0 === top) p.v1 = bottom;
    top = bottom;
  }
  return out;
}

const edge = (n: number, low: number, high: number, start: number, size: number) =>
  high - low < 0.5 || n - start < 0.01 || start + size - n < 0.01 ? 0 : n - low < high - n ? 0.125 : -0.125;

// The place on a quad where its texture is at `u`, `v`.
function within(at: Float32Array, us: number[], vs: number[], u: number, v: number): number[] {
  const u0 = Math.min(...us);
  const v0 = Math.min(...vs);
  const corner = (right: boolean, low: boolean) => {
    for (let i = 0; i < 4; i++) if ((us[i] !== u0) === right && (vs[i] !== v0) === low) return i * 3;
    return 0;
  };
  const o = corner(false, false);
  const a = corner(true, false);
  const b = corner(false, true);
  const fu = (u - u0) / (Math.max(...us) - u0 || 1);
  const fv = (v - v0) / (Math.max(...vs) - v0 || 1);
  return [0, 1, 2].map((k) => at[o + k] + (at[a + k] - at[o + k]) * fu + (at[b + k] - at[o + k]) * fv);
}
