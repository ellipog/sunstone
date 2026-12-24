// Items and blocks as mobs hold them, frames show them and displays stand them in the world: an
// item's picture cut out and given a pixel's thickness, or a block's own model.
import type { Json, State } from "../look";
import { Models, type Quad } from "../models";
import type { Mat4 } from "../math";
import type { Blocks as Table } from "../ready";
import { type BiomeColors, tintOf } from "../tint";
import { chain, fromQuaternion, grow, identity, move, own, Sides, type Solid, turnX, turnY, turnZ } from "./shapes";
import type { Sheet, Spot } from "./sheet";

/** What the map knows of blocks, which `SunMap.blocks` gives. */
export interface Blocks {
  look: { models: Record<string, Json> };
  models: Models;
  states: Table;
}

/** An item, as the server says it. */
export interface Item {
  id: string;
  dye?: number;
  trim?: [string, string];
  model?: string;
  charged?: boolean;
  /** A banner's or a shield's patterns, each with its colour, and the colour under them. */
  patterns?: [string, string][];
  base?: string;
  /** What it looks like when it's worn, if that isn't what its kind says. */
  asset?: string;
  /** What a pack's items are told apart by. */
  custom?: { floats?: number[]; flags?: boolean[]; strings?: string[]; colors?: number[] };
}

/** One solid in one colour. */
export interface Thing {
  key: string;
  solid: Solid;
  tint?: [number, number, number];
  /** Where it goes, from where the whole thing is. */
  place?: Mat4;
  /** Whether light goes through it. */
  clear: boolean;
  /** Where its picture is, if its corners say where on that they are and not where on the whole sheet. */
  spot?: Spot;
}

export type Rgb = [number, number, number];
export const rgb = (n: number): Rgb => [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
export const spaced = (id: string) => (id.includes(":") ? id : `minecraft:${id}`);

/** One of an item's models, with its tints and where it's put. */
interface Choice {
  model: string;
  tints: Json[];
  place?: Mat4;
  special?: Json;
}

export class Things {
  private readonly made = new Map<string, Thing[]>();
  private readonly solids = new Map<string, Solid>();
  private readonly plains: BiomeColors;
  private items: Record<string, Json> = {};
  /** Items' models whose textures aren't any block's, and those textures by their number. */
  private others: Models | null = null;
  private names: string[] = [];

  constructor(private readonly blocks: Blocks, private readonly sheet: Sheet) {
    this.plains = blocks.states.biome("minecraft:plains");
  }

  take(items: Record<string, Json>, models: Record<string, Json>) {
    this.items = items;
    // Items' models have blocks' as parents, and the other way round for some.
    const { models: all } = this.blocks.look;
    for (const [id, m] of Object.entries(models)) if (!Object.hasOwn(all, id)) all[id] = m;
    this.names = this.sheet.names.filter((n) => this.blocks.models.layer(n) < 0);
    this.others = new Models(this.blocks.look, this.names, []);
  }

  // Blocks.

  /** A block, by its state as `name[key=value,...]`, a block across with its corner at the middle of nothing. */
  block(text: string): Thing[] {
    const key = `block ${text}`;
    let out = this.made.get(key);
    if (out) return out;
    const id = this.stateOf(text);
    out = id === null ? [] : this.fromQuads(key, this.blocks.states.bake(id)[0] ?? [], (i) => this.stateTint(this.blocks.states.get(id), i));
    this.made.set(key, out);
    return out;
  }

  private stateOf(text: string): number | null {
    const [name, rest] = text.replace("]", "").split("[");
    const want: Record<string, string> = Object.fromEntries((rest ?? "").split(",").filter(Boolean).map((p) => p.split("=")));
    return this.blocks.states.find(spaced(name), want);
  }

  private stateTint(state: State, index: number): Rgb | undefined {
    if (index < 0) return undefined;
    const t = tintOf(state);
    const c = typeof t === "string" ? this.plains[t] : t;
    return [c[0] / 255, c[1] / 255, c[2] / 255];
  }

  // Quads in one solid for each tint, since a solid is drawn in one colour.
  private fromQuads(key: string, quads: Quad[], tint: (index: number) => Rgb | undefined): Thing[] {
    const groups = new Map<string, { sides: Sides; tint?: Rgb; clear: boolean }>();
    for (const q of quads) {
      const color = (q as Quad & { color?: Rgb }).color;
      const own = color ? (color.map((v) => v / 255) as Rgb) : tint(q.tint);
      const clear = q.pass === 2;
      const name = `${own ?? ""}|${clear}`;
      let g = groups.get(name);
      if (!g) {
        g = { sides: new Sides(1), tint: own, clear };
        groups.set(name, g);
      }
      const at = [0, 1, 2, 3].map((i) => [q.at[i * 3], q.at[i * 3 + 1], q.at[i * 3 + 2]]);
      const uv = [0, 1, 2, 3].map((i) => [q.uv[i * 2] / 16, q.uv[i * 2 + 1] / 16]);
      g.sides.side(at, uv, 0, q.layer);
    }
    return [...groups].map(([name, g]) => ({ key: `${key} ${name}`, solid: g.sides.done(), tint: g.tint, clear: g.clear }));
  }

  /** One of the blocks' models by itself, such as an item frame's. */
  model(id: string): Thing[] {
    const key = `model ${id}`;
    let out = this.made.get(key);
    if (!out) {
      out = this.fromQuads(key, this.bakeModel(id), () => undefined);
      this.made.set(key, out);
    }
    return out;
  }

  private bakeModel(id: string): Quad[] {
    return this.blocks.models.quads({ model: id });
  }

  // Items.

  /**
   * What an item looks like, as it's shown: in a hand, on the ground, in a frame. `undefined` while
   * its picture is on the way. It's centred on its middle, as the game turns it about that.
   */
  item(item: Item, how: string): Thing[] | undefined {
    const key = `item ${JSON.stringify(item)} ${how}`;
    const done = this.made.get(key);
    if (done) return done;
    const file = own(this.items, spaced(item.model ?? item.id));
    if (!file) return [];
    const out: Thing[] = [];
    for (const choice of this.choose(file.model, item, how)) {
      if (choice.special) continue;
      const { textures, flat, display } = this.trace(choice.model);
      const shown = this.placed(display, how, choice);
      const tint = (i: number) => this.itemTint(choice.tints[i], item);
      let things: Thing[] = [];
      if (flat) {
        for (let i = 0; textures[`layer${i}`]; i++) {
          const texture = spaced(textures[`layer${i}`]);
          const solid = this.cut(texture);
          if (solid === undefined) return undefined;
          if (solid) things.push({ key: `cut ${texture}`, solid, tint: tint(i), clear: false });
        }
      } else {
        // The models of blocks are baked as a block state's are.
        const quads = this.bakeModel(choice.model);
        for (const q of this.others?.quads({ model: choice.model }) ?? []) {
          const s = this.sheet.spot(this.names[q.layer]);
          if (s === undefined) return undefined;
          // From 0 to 16 across its own texture to where that is on the sheet.
          if (s) quads.push({ ...q, layer: -1, uv: q.uv.map((v, i) => (i & 1 ? s.v * 16 + v * s.h : s.u * 16 + v * s.w)), pass: s.clear ? 2 : q.pass });
        }
        things = this.fromQuads(`model ${choice.model}`, quads, (i) => (i < 0 ? undefined : tint(i)));
      }
      for (const t of things) out.push({ ...t, place: shown });
    }
    this.made.set(key, out);
    return out;
  }

  /** The models drawn by code that an item is, such as a shield's, with where they go. */
  special(item: Item, how: string): { kind: string; place: Mat4; spec: Json }[] {
    const file = own(this.items, spaced(item.model ?? item.id));
    if (!file) return [];
    return this.choose(file.model, item, how)
      .filter((c) => c.special)
      .map((c) => ({ kind: String(c.special.type).replace("minecraft:", ""), spec: c.special, place: this.placed(this.trace(c.model).display, how, c) }));
  }

  // The game turns an item about its middle, and then does what the item's own file says.
  private placed(display: Record<string, Json>, how: string, { place }: Choice): Mat4 {
    const middle = chain(this.shown(display, how), move(-0.5, -0.5, -0.5));
    return place ? chain(middle, place) : middle;
  }

  // The models an item's file comes to for one that's just held or lying there.
  private choose(m: Json, item: Item, how: string, place?: Mat4): Choice[] {
    if (!m) return [];
    const t = m.transformation;
    if (t) {
      const own = Array.isArray(t)
        ? new Float32Array([0, 1, 2, 3].flatMap((c) => [0, 1, 2, 3].map((r) => t[r * 4 + c])))
        : chain(move(...(t.translation as [number, number, number])), fromQuaternion(t.left_rotation), grow(...(t.scale as [number, number, number])), fromQuaternion(t.right_rotation));
      place = place ? chain(place, own) : own;
    }
    const kind = String(m.type).replace("minecraft:", "");
    const property = String(m.property ?? "").replace("minecraft:", "");
    switch (kind) {
      case "model": return [{ model: spaced(m.model), tints: m.tints ?? [], place }];
      case "special": return [{ model: spaced(m.base), tints: [], place, special: m.model }];
      case "composite": return (m.models as Json[]).flatMap((c) => this.choose(c, item, how, place));
      case "condition": return this.choose((property === "charged" && item.charged) || (property === "custom_model_data" && item.custom?.flags?.[m.index ?? 0]) ? m.on_true : m.on_false, item, how, place);
      case "select": {
        const now = property === "display_context" ? how : property === "trim_material" ? item.trim?.[0] : property === "charge_type" ? (item.charged ? "arrow" : "none") : property === "context_dimension" ? "minecraft:overworld" : property === "custom_model_data" ? item.custom?.strings?.[m.index ?? 0] : undefined;
        const hit = (m.cases as Json[]).find((c) => [c.when].flat().some((w) => now !== undefined && spaced(String(w)) === spaced(now)));
        return this.choose(hit?.model ?? m.fallback, item, how, place);
      }
      case "range_dispatch": {
        const now = property === "custom_model_data" ? (item.custom?.floats?.[m.index ?? 0] ?? 0) * (m.scale ?? 1) : 0;
        const low = (m.entries as Json[]).filter((e) => e.threshold <= now).sort((a, b) => a.threshold - b.threshold);
        return this.choose(low.length ? low[low.length - 1].model : (m.fallback ?? m.entries[0]?.model), item, how, place);
      }
      default: return [];
    }
  }

  private itemTint(t: Json, item: Item): Rgb | undefined {
    if (!t) return undefined;
    switch (String(t.type).replace("minecraft:", "")) {
      case "dye": return rgb(item.dye ?? t.default);
      case "grass": return this.plains.grass.map((v) => v / 255) as Rgb;
      case "constant": return Array.isArray(t.value) ? t.value : rgb(t.value);
      case "potion": return rgb(t.default ?? 0x385dc6);
      case "custom_model_data": {
        const c = item.custom?.colors?.[t.index ?? 0] ?? t.default;
        return Array.isArray(c) ? (c as Rgb) : rgb(c ?? 0xffffff);
      }
      default: return t.default !== undefined ? rgb(t.default) : undefined;
    }
  }

  // A model's textures and how it's shown, from it and its parents, and whether it's cut from a picture.
  private trace(id: string) {
    // Tables with nothing in them but what's put there, since a pack may call a texture anything.
    const textures: Record<string, string> = Object.create(null);
    const display: Record<string, Json> = Object.create(null);
    let flat = false;
    let shaped = false;
    let at: string | undefined = spaced(id);
    for (let depth = 0; at && depth < 24; depth++) {
      const m: Json = own(this.blocks.look.models, at);
      if (!m) {
        flat = !shaped && at === "minecraft:builtin/generated";
        break;
      }
      for (const [k, v] of Object.entries<Json>(m.textures ?? {})) textures[k] ??= typeof v === "string" ? v : v.sprite;
      for (const [k, v] of Object.entries<Json>(m.display ?? {})) display[k] ??= v;
      // Its shape is that of the first with one. How it's held may be said further up, as `block/block` says it for all blocks.
      if (m.elements) shaped = true;
      at = m.parent && spaced(m.parent);
    }
    for (const k of Object.keys(textures)) for (let n = 0; n < 8 && typeof textures[k] === "string" && textures[k].startsWith("#"); n++) textures[k] = textures[textures[k].slice(1)];
    return { textures, display, flat };
  }

  private shown(display: Record<string, Json>, how: string): Mat4 {
    // In the left hand it's the other way round, also where the model says how it's held there.
    const flip = how.endsWith("lefthand") ? -1 : 1;
    const d = display[how] ?? (flip < 0 ? display[how.replace("left", "right")] : undefined);
    if (!d) return identity();
    const [rx, ry, rz] = d.rotation ?? [0, 0, 0];
    const [x, y, z] = d.translation ?? [0, 0, 0];
    const [sx, sy, sz] = d.scale ?? [1, 1, 1];
    return chain(move((x * flip) / 16, y / 16, z / 16), turnX(rx), turnY(ry * flip), turnZ(rz * flip), grow(sx, sy, sz));
  }

  // An item's picture as the game makes it solid: its front and back, and a side wherever a pixel
  // has nothing beside it.
  private cut(texture: string): Solid | null | undefined {
    const known = this.solids.get(texture);
    if (known) return known;
    const p = this.sheet.picture(texture);
    const spot = this.sheet.spot(texture);
    if (p === null || spot === null) return null;
    if (!p || !spot) return undefined;
    const { data, wide, high } = p;
    const out = new Sides(1);
    const there = (x: number, y: number) => x >= 0 && y >= 0 && x < wide && y < high && data[(y * wide + x) * 4 + 3] > 25;
    const u = (x: number) => spot.u + (x / wide) * spot.w;
    const v = (y: number) => spot.v + (y / high) * spot.h;
    const X = (x: number) => x / wide;
    const Y = (y: number) => 1 - y / high;
    const near = 8.5 / 16;
    const far = 7.5 / 16;
    out.side([[0, 1, near], [0, 0, near], [1, 0, near], [1, 1, near]], [[u(0), v(0)], [u(0), v(high)], [u(wide), v(high)], [u(wide), v(0)]]);
    out.side([[1, 1, far], [1, 0, far], [0, 0, far], [0, 1, far]], [[u(wide), v(0)], [u(wide), v(high)], [u(0), v(high)], [u(0), v(0)]]);
    for (let y = 0; y < high; y++) {
      for (const [dy, edge] of [[-1, y], [1, y + 1]]) {
        for (let x = 0; x < wide; x++) {
          if (!there(x, y) || there(x, y + dy)) continue;
          let end = x + 1;
          while (end < wide && there(end, y) && !there(end, y + dy)) end++;
          const m = v(y + 0.5);
          const at = [[X(x), Y(edge), far], [X(x), Y(edge), near], [X(end), Y(edge), near], [X(end), Y(edge), far]];
          const uv = [[u(x), m], [u(x), m], [u(end), m], [u(end), m]];
          out.side(dy < 0 ? at : at.reverse(), dy < 0 ? uv : uv.reverse());
          x = end - 1;
        }
      }
    }
    for (let x = 0; x < wide; x++) {
      for (const [dx, edge] of [[-1, x], [1, x + 1]]) {
        for (let y = 0; y < high; y++) {
          if (!there(x, y) || there(x + dx, y)) continue;
          let end = y + 1;
          while (end < high && there(x, end) && !there(x + dx, end)) end++;
          const m = u(x + 0.5);
          const at = [[X(edge), Y(y), far], [X(edge), Y(end), far], [X(edge), Y(end), near], [X(edge), Y(y), near]];
          const uv = [[m, v(y)], [m, v(end)], [m, v(end)], [m, v(y)]];
          out.side(dx < 0 ? at : at.reverse(), dx < 0 ? uv : uv.reverse());
          y = end - 1;
        }
      }
    }
    const solid = out.done();
    this.solids.set(texture, solid);
    return solid;
  }

  /** A flat picture facing north, a block across with its middle at nothing, `wide` by `high` blocks and as thick as a painting. */
  painting(texture: string, back: string, wide: number, high: number): Thing[] | undefined {
    const key = `painting ${texture}`;
    const done = this.made.get(key);
    if (done) return done;
    const front = this.sheet.spot(texture);
    const behind = this.sheet.spot(back);
    if (front === undefined || behind === undefined) return undefined;
    if (!front) return [];
    const b = behind ?? front;
    const out = new Sides(1);
    const [x, y] = [wide / 2, high / 2];
    const z = 1 / 32;
    const all = (s: typeof front, u0 = 0, v0 = 0, u1 = 1, v1 = 1) => [[s.u + u1 * s.w, s.v + v0 * s.h], [s.u + u1 * s.w, s.v + v1 * s.h], [s.u + u0 * s.w, s.v + v1 * s.h], [s.u + u0 * s.w, s.v + v0 * s.h]];
    // Seen from the south, where the wall isn't.
    out.side([[x, y, z], [-x, y, z], [-x, -y, z], [x, -y, z]].map((p) => p), [[front.u + front.w, front.v], [front.u, front.v], [front.u, front.v + front.h], [front.u + front.w, front.v + front.h]]);
    out.side([[-x, y, -z], [x, y, -z], [x, -y, -z], [-x, -y, -z]], all(b));
    const thin = 1 / 16;
    out.side([[-x, y, -z], [-x, y, z], [x, y, z], [x, y, -z]], all(b, 0, 0, 1, thin));
    out.side([[-x, -y, z], [-x, -y, -z], [x, -y, -z], [x, -y, z]], all(b, 0, 0, 1, thin));
    out.side([[-x, y, -z], [-x, -y, -z], [-x, -y, z], [-x, y, z]], all(b, 0, 0, thin, 1));
    out.side([[x, y, z], [x, -y, z], [x, -y, -z], [x, y, -z]], all(b, 0, 0, thin, 1));
    const made = [{ key, solid: out.done(), clear: false }];
    this.made.set(key, made);
    return made;
  }

  /** A flat square of a texture that faces south, its middle at nothing. */
  card(texture: string, u0 = 0, v0 = 0, u1 = 1, v1 = 1): Thing[] | undefined {
    const key = `card ${texture} ${u0} ${v0} ${u1} ${v1}`;
    const done = this.made.get(key);
    if (done) return done;
    const s = this.sheet.spot(texture);
    if (s === undefined) return undefined;
    if (!s) return [];
    const out = new Sides(1);
    const [a, b, c, d] = [s.u + u0 * s.w, s.v + v0 * s.h, s.u + u1 * s.w, s.v + v1 * s.h];
    out.side([[-0.5, 0.5, 0], [-0.5, -0.5, 0], [0.5, -0.5, 0], [0.5, 0.5, 0]], [[a, b], [a, d], [c, d], [c, b]]);
    const made = [{ key, solid: out.done(), clear: false }];
    this.made.set(key, made);
    return made;
  }
}

