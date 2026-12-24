// The mobs and players on the map: a layer that loads those of the tiles near the view and draws
// them with the game's own models, in the same light and shade as the blocks.
import { bytes, insist, json, sleep, spread } from "../again";
import { type Json, plainName, readLook } from "../look";
import { Models } from "../models";
import type { LayerFrame, MapLayer, SunMap, World } from "../map";
import { clamp, multiply, type Vec3 } from "../math";
import { cutTo, enters, type Outline, type Part, seenIn, type Seen, type Side } from "../outline";
import { TILE } from "../tile";
import { dress, type How, type Outfit, type Piece } from "./dress";
import { FALL, RED, SWING } from "./glide";
import { Live, type Told } from "./live";
import { type Player, Players } from "./players";
import { link, type Program } from "../shaders";
import { BONES_UNIT, DOT_FRAGMENT, DOT_VERTEX, MOB_CAST, MOB_FRAGMENT, MOB_VERTEX, SHEET_UNIT, TEXT_UNIT } from "./shaders";
import { CORNER, grow, type Mob, move, own, pose, type Poses, type Shape, type Shapes, Sides, type Solid, solidOf, type Stance, swinging } from "./shapes";
import { Sheet, type Spot } from "./sheet";
import { Skins } from "./skins";
import { Letters, type Runs, type Style } from "./text";
import { type Blocks, Things } from "./things";

/** The map's field of view up and down, in radians, which says how big something is on the screen. */
const FOV = 0.82;
/** How far from the eye tiles' mobs are loaded, in tiles, and how far off they're let go again. */
const REACH = 5;
const KEEP = 7;
/** From this far off nothing's drawn at all: the view is of the land. */
const TOO_FAR = 520;
const AT_ONCE = 6;
/** How long a tile's mobs are good for, in milliseconds. Mobs move without anything telling of it. */
const AGAIN = 60000;
/** The numbers of mobs from the last save are lower than this, and those of mobs that are live, or were, higher. */
const SAVED = 2 ** 32;

/** Sizes on the screen, in pixels high: when a mob is a dot, when it's a model, and when it moves. */
const DOT = 1.6;
const MODEL = 8;
const MOVES = 34;
const TAG = 22;
/** The most mobs that move at once. The nearest do. */
const MOST_MOVING = 220;
const MOST_TAGS = 200;
/** How high a line of a text display must be to be worth writing, in pixels, and how high one is, in blocks. */
const READS = 1.5;
const LINE = 0.25;
/** How long a frame may spend on mobs that haven't been drawn before, in milliseconds. The rest wait for the next. */
const GETTING_READY = 10;
/** How long what's drawn is kept, in milliseconds, before it's let go of to make room for more. */
const ROOM_AGAIN = 10000;

/** The parts' matrices are kept in a picture this many pixels wide, three pixels to a matrix. */
const BONES_WIDE = 1024;
const STILL_ROWS = 160;
const MOVING_ROWS = 128;
const INSTANCE = 16;

interface Mesh {
  array: WebGLVertexArrayObject;
  count: number;
  solid: Solid;
}

interface DressedPiece {
  piece: Piece;
  mesh: Mesh;
  solid: Solid;
  spot: Spot | null;
  shape?: Shape;
  poses?: Poses;
  /** Where its first matrix is, from the mob's first. */
  bone: number;
  /** What it's drawn with, or nothing if it isn't seen, and whether it casts a shadow. */
  batch: Batch | null;
  casts: boolean;
  /** Which part of the piece it's on it's fixed to, once that's been looked up. */
  held?: number;
}

/** An outfit with everything it takes ready to be drawn. Mobs that look the same share one. */
interface Dressed {
  outfit: Outfit;
  pieces: DressedPiece[];
  bones: number;
  /** Where its matrices are for one that keeps still. */
  still: number;
  low: Vec3;
  high: Vec3;
  /** How far it reaches from its middle, whichever way it's turned, and how big it looks from far off. */
  wide: number;
  tall: number;
  color: [number, number, number];
  /** Whether it has anything that moves by itself. */
  lively: boolean;
}

/** A mob where it stands now. */
export interface Stood {
  mob: Mob;
  at: Vec3;
  turn: number;
  /** A number of its own, so that not all of them breathe together. */
  phase: number;
  walked: number;
  speed: number;
  dressed?: Dressed | null;
  /** The sheet's version it was last tried with, while something's missing. */
  tried: number;
  /** The furthest off its text is worth writing, if it's a text. */
  reads?: number;
  /** Where its matrices are this frame, and how big it is on the screen. */
  bones: number;
  size: number;
  off: number;
  /** Whether it was in sight when it was last drawn, and the way it faced and how high it hung then. */
  seen: boolean;
  faced: number;
  lift: number;
  /** Whether it has something else on by now, which it's drawn with once that's ready. */
  changes?: boolean;
  /** When it last swung an arm, when it was last hurt, and when it died. */
  swung?: number;
  hurt?: number;
  died?: number;
}

interface Slot {
  x: number;
  z: number;
  state: "waiting" | "ready" | "failed";
  mobs: Stood[];
  again: number;
  abort?: AbortController;
  /** Whether something has come to stay here since it was asked for. */
  late?: boolean;
}

/** All that's drawn at once: one model, however many mobs have it on. */
interface Batch {
  mesh: Mesh;
  how: How;
  order: number;
  /** Which gathering it was last in, how many are in it, where its first is, and how many are written. */
  round: number;
  count: number;
  first: number;
  done: number;
}

/** Text that's been written on its sheet, and how big it is, in blocks. */
interface Words {
  spot: Spot;
  wide: number;
  high: number;
}

const ORDER: Record<How, number> = { cut: 0, glow: 1, clear: 2, swirl: 3 };

export class MobLayer implements MapLayer {
  /** What was drawn last: models, moving ones, dots, and how long it took to get ready, in milliseconds. */
  readonly tally = { mobs: 0, models: 0, moving: 0, dots: 0, tags: 0, work: 0, batches: 0, bytes: 0 };
  /** Whether mobs are drawn, and players. */
  shown = true;
  readonly players: Players;
  private readonly live = new Live((mob) => this.stand(mob), (stood, dimension) => this.stays(stood, dimension));
  /** Which mobs aren't where the last save has them, and since when, for lists that were made before that. */
  private readonly over = new Map<string | number, number>();
  /** Called with where the players are, for each picture and now and then in between. The page writes their names. */
  onstep?: (players: readonly Stood[]) => void;
  private readonly skins: Skins;

  private gl!: WebGL2RenderingContext;
  private sheet!: Sheet;
  /** Text has a sheet of its own, that's wiped when it's full: there's no end to what people write. */
  private texts!: Sheet;
  private wiped = -1e9;
  private things!: Things;
  private letters!: Letters;
  private shapes: Shapes | null = null;
  private kinds: Record<string, Json> = {};

  private readonly slots = new Map<string, Slot>();
  private dimension = -1;
  private flying = 0;
  private lookedAt = -1e9;

  private readonly outfits = new Map<string, Dressed | null>();
  private readonly solids = new Map<string, Solid>();
  private readonly meshes = new Map<Solid, Mesh>();
  private readonly meshIds = new Map<Mesh, number>();
  private readonly batches = new Map<number, Batch>();
  private round = 0;
  private list: Batch[] = [];
  private inSight: Stood[] = [];
  private data = new Float32Array(INSTANCE * 1024);
  private dotData = new Float32Array(8 * 512);
  private parts = new Float32Array(16 * 256);
  private readonly stance: Stance = { yaw: 0, pitch: 0, idle: -1, walked: 0, speed: 0 };
  private program!: Program;
  private caster!: Program;
  private dotter!: Program;
  private bones: WebGLTexture | null = null;
  private readonly boneData = new Float32Array(BONES_WIDE * (STILL_ROWS + MOVING_ROWS) * 4);
  private stillEnd = 0;
  private stillSent = 0;
  private movingEnd = 0;
  private instances!: WebGLBuffer;
  private dotArray!: WebGLVertexArrayObject;
  private dotBuffer!: WebGLBuffer;
  private ready = false;
  private map: SunMap | null = null;

  private frameAt = -1;
  private models: Stood[] = [];
  private dots: Stood[] = [];
  private high = 800;
  /** How many pixels something a block high and a block off takes. */
  private perBlock = 900;
  private anyMoving = false;
  private fresh = false;
  private breath = 0;
  /** When this frame's time for mobs that are new runs out, and whether any had to wait for the next. */
  private until = 0;
  private late = false;
  /** Whether there's no room left for more kinds of outfit, and when there last wasn't. */
  private crowded = false;
  private forgot = -1e9;
  /** What's been said of mobs that can't be drawn, so it's said once. */
  private readonly said = new Set<string>();
  private readonly calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

  constructor(map: SunMap) {
    this.skins = new Skins(() => (this.shapes ? this.sheet : undefined), () => map.wake());
    this.players = new Players((skin) => this.skins.of(skin));
    addEventListener("players", (e) => {
      this.players.take((e as CustomEvent<Player[]>).detail);
      // Nobody in sight, nothing to draw.
      const { x, z, far } = map.view;
      if (this.shown && far <= TOO_FAR && this.players.near(x, z, far * 1.5 + 150)) map.wake();
    });
    addEventListener("mobs", (e) => {
      const told = (e as CustomEvent<Told | null>).detail;
      if (told) this.hear(told);
      else this.live.stop();
      const { x, z, far } = map.view;
      if (this.shown && far <= TOO_FAR && (told?.gone || told?.away || this.live.near(x, z, far * 1.5 + 150))) map.wake();
    });
    this.open(map).catch((e) => console.warn(`Mobs can't be drawn: ${e instanceof Error ? e.message : e}`));
  }

  // Gets what every mob is drawn with. The map is drawn meanwhile, and mobs come when it's here.
  private async open(map: SunMap) {
    this.map = map;
    this.sheet = new Sheet(map.gl, () => map.wake());
    this.texts = new Sheet(map.gl);
    this.letters = new Letters(this.sheet);
    // Nobody misses a cow for a moment, so the land comes first.
    await map.landed;
    this.build(map.gl);
    const at = await addresses(map);
    const [shapes, look, blocks] = await Promise.all([
      insist(at.shapes, json<Shapes>),
      insist(at.mobs, bytes).then(readLook),
      blocksOf(map),
    ]);
    const more = look as unknown as { items: Record<string, Json>; itemModels: Record<string, Json>; kinds: Record<string, Json> };
    this.sheet.take(look.textures);
    this.things = new Things(blocks, this.sheet);
    this.things.take(more.items, more.itemModels);
    this.kinds = more.kinds;
    this.shapes = shapes;
    this.skins.start();
    map.wake();
  }

  private build(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.program = link(gl, MOB_VERTEX, MOB_FRAGMENT);
    this.caster = link(gl, MOB_VERTEX, MOB_CAST);
    this.dotter = link(gl, DOT_VERTEX, DOT_FRAGMENT);
    this.instances = gl.createBuffer()!;
    this.dotArray = gl.createVertexArray()!;
    this.dotBuffer = gl.createBuffer()!;
    gl.bindVertexArray(this.dotArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dotBuffer);
    for (let i = 0; i < 2; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16);
    }
    gl.bindVertexArray(null);
    this.bones = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + BONES_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, this.bones);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, BONES_WIDE, STILL_ROWS + MOVING_ROWS);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.stillSent = 0;
    this.ready = true;
  }

  restore(gl: WebGL2RenderingContext) {
    this.meshes.clear();
    this.meshIds.clear();
    this.batches.clear();
    this.build(gl);
    this.sheet?.restore(gl);
    this.texts?.restore(gl);
    this.forget();
    this.wipe();
  }

  // Loading.

  update(map: SunMap, now: number): boolean {
    this.map = map;
    if (!this.shapes || !this.shown) {
      this.onstep?.([]);
      return false;
    }
    if (map.dimension !== this.dimension) {
      for (const s of this.slots.values()) s.abort?.abort();
      this.slots.clear();
      this.dimension = map.dimension;
      this.lookedAt = -1e9;
    }
    if (now - this.lookedAt > 120) {
      this.lookedAt = now;
      this.load(map, now);
    }
    const walking = [this.players.step(now, map.dimension), this.live.step(now, map.dimension)].some(Boolean);
    this.onstep?.(this.players.all);
    // Breathing and swaying are drawn half as often as someone walking, and leave the shadows as they are.
    if (this.anyMoving && !this.calm && !walking && !this.breath) {
      this.breath = window.setTimeout(() => {
        this.breath = 0;
        map.wake();
      }, 30);
    }
    // Those that have just come need shadows too, which are only drawn again when something moves.
    const fresh = this.fresh;
    this.fresh = false;
    return walking || fresh;
  }

  /** Draws a player's face on a canvas of 8 × 8 pixels, with what they wear over it. Says whether it's the one that stays. */
  face(skin: string, to: HTMLCanvasElement): boolean {
    if (!this.shapes) return false;
    const [, build, name] = /^(wide|slim)\/(.+)$/.exec(this.skins.of(skin)) ?? ["", "wide", "steve"];
    const p = this.sheet.picture(name.includes(":") ? name : `minecraft:entity/player/${build}/${name}`);
    if (!p) return p === null;
    const out = new ImageData(8, 8);
    const by = p.wide / 64;
    for (const from of [8, 40]) {
      for (let i = 0; i < 64; i++) {
        const o = (Math.floor((8 + (i >> 3)) * by) * p.wide + Math.floor((from + (i & 7)) * by)) * 4;
        if (p.data[o + 3] > 127) out.data.set(p.data.subarray(o, o + 4), i * 4);
      }
    }
    to.getContext("2d")!.putImageData(out, 0, 0);
    return !/^[^/]+\/[0-9a-f]{32,}$/i.test(skin) || name.includes(":");
  }

  /** Fetches some tiles' mobs again, keeping what's there until they come. */
  refresh(tiles: [number, number][]) {
    for (const [x, z] of tiles) {
      const s = this.slots.get(`${x},${z}`);
      if (s) s.again = 0;
    }
    this.lookedAt = -1e9;
  }

  /** Around which place mobs are wanted, and how far from it, or nothing while there are none to see. */
  looking(): { dimension: number; x: number; z: number; reach: number } | null {
    const { map } = this;
    if (!map || !this.shapes || !this.shown || map.view.far > TOO_FAR) return null;
    const { x, z, reach } = this.middle(map);
    return { dimension: map.dimension, x: x * TILE, z: z * TILE, reach: reach * TILE };
  }

  // In tiles, around a place a little nearer than what's looked at, since what's near the eye is biggest.
  private middle(map: SunMap): { x: number; z: number; reach: number } {
    const v = map.view;
    const back = Math.min(v.far * 0.35, 120) * Math.cos(v.tilt);
    return { x: (v.x - Math.sin(v.turn) * back) / TILE, z: (v.z + Math.cos(v.turn) * back) / TILE, reach: clamp((v.far + 130) / TILE, 2, REACH) };
  }

  // What the server says of the mobs that move. Whatever stands here from the last save and is known to be elsewhere goes.
  private hear(told: Told) {
    const now = performance.now();
    if (this.over.size > 5000) for (const [k, at] of this.over) if (now - at > 60000) this.over.delete(k);
    this.live.take(told, now);
    for (const at of told.away ?? []) this.over.set(at.join(), now);
    const drops = new Set((told.away ?? []).map((at) => at.join()));
    if (!drops.size && !told.new) return;
    for (const s of this.slots.values()) s.mobs = s.mobs.filter(({ mob }) => !this.live.has(mob.id) && !(mob.id < SAVED && drops.has(mob.at.join())));
  }

  // One that's told of no more stays where it was, with its tile's others.
  private stays(stood: Stood, dimension: number) {
    const slot = dimension === this.dimension && this.slots.get(`${Math.floor(stood.at[0] / TILE)},${Math.floor(stood.at[2] / TILE)}`);
    if (!slot) return;
    slot.mobs.push(stood);
    slot.late = true;
  }

  private load(map: SunMap, now: number) {
    if (map.view.far > TOO_FAR) return;
    const { x: cx, z: cz, reach } = this.middle(map);
    for (const [k, s] of this.slots) {
      if (Math.hypot(s.x + 0.5 - cx, s.z + 0.5 - cz) <= Math.max(KEEP, reach + 1)) continue;
      s.abort?.abort();
      this.slots.delete(k);
    }
    const wanted: [number, number, number][] = [];
    for (let z = Math.floor(cz - reach); z <= cz + reach; z++) {
      for (let x = Math.floor(cx - reach); x <= cx + reach; x++) {
        const off = Math.hypot(x + 0.5 - cx, z + 0.5 - cz);
        if (off > reach) continue;
        const s = this.slots.get(`${x},${z}`);
        if (!s || (s.state !== "waiting" && s.again <= now)) wanted.push([x, z, off]);
      }
    }
    wanted.sort((a, b) => a[2] - b[2]);
    for (const [x, z] of wanted) {
      if (this.flying >= AT_ONCE) break;
      void this.fetch(x, z);
    }
  }

  private async fetch(x: number, z: number) {
    const key = `${x},${z}`;
    const dimension = this.dimension;
    const before = this.slots.get(key);
    const slot: Slot = before ?? { x, z, state: "waiting", mobs: [], again: Infinity };
    slot.state = "waiting";
    slot.late = false;
    const asked = performance.now();
    slot.abort = new AbortController();
    this.slots.set(key, slot);
    this.flying++;
    try {
      const res = await fetch(`/entities/${dimension}/${x}/${z}`, { signal: slot.abort.signal });
      if (!res.ok) throw new Error(`the server answered ${res.status}`);
      const mobs = res.status === 204 ? [] : ((await res.json()) as Mob[]);
      if (this.slots.get(key) !== slot) return;
      slot.mobs = mobs.flatMap((mob) => {
        // It moves by now, or has gone from there since this was asked for.
        if (this.live.has(mob.id) || (mob.id < SAVED && (this.over.get(mob.at.join()) ?? 0) >= asked)) return [];
        try {
          return [this.stand(mob)];
        } catch (e) {
          this.say(mob?.type, e);
          return [];
        }
      });
      slot.state = "ready";
      slot.again = performance.now() + (slot.late ? 0 : AGAIN);
      this.map?.wake();
    } catch (e) {
      if (slot.abort?.signal.aborted) return;
      slot.state = "failed";
      slot.again = performance.now() + 4000;
      console.warn(`The mobs at ${x}, ${z}: ${e instanceof Error ? e.message : e}`);
    } finally {
      this.flying--;
    }
  }

  private stand(mob: Mob): Stood {
    const phase = (((mob.at[0] * 13.7 + mob.at[2] * 7.3 + mob.id * 3.1) % 80) + 80) % 80;
    return { mob, at: [...mob.at], turn: mob.turn, phase, walked: 0, speed: 0, tried: -1, bones: -1, size: 0, off: 0, seen: false, faced: 0, lift: 0 };
  }

  // Whatever's wrong with one mob, the others are still drawn.
  private say(kind: string, e: unknown) {
    const why = `${kind}: ${e instanceof Error ? e.message : e}`;
    if (this.said.has(why) || this.said.size > 50) return;
    this.said.add(why);
    console.warn(`A mob is left out, since it can't be drawn. ${why}`);
  }

  // Getting outfits ready.

  /** What a mob is drawn with. One that has changed keeps what it had on until the rest is here. */
  private wearing(s: Stood): Dressed | null | undefined {
    if (s.dressed !== undefined && !s.changes) return s.dressed;
    const d = this.clothe(s);
    if (d === undefined) return s.dressed;
    s.changes = false;
    return (s.dressed = d);
  }

  // Finds what goes with a mob's look, made the first time and shared by all that look the same.
  private clothe(s: Stood): Dressed | null | undefined {
    if (s.tried === this.sheet.version) return undefined;
    if (this.crowded || (s.reads !== undefined && s.off > s.reads)) return undefined;
    if (performance.now() > this.until) {
      this.late = true;
      return undefined;
    }
    s.tried = this.sheet.version;
    const { mob } = s;
    const look = mob.look ?? {};
    // Only a few look different from another angle.
    const facing = look.pose === "sleeping" || /arrow$|trident$/.test(mob.type) ? mob.turn : 0;
    const key = `${mob.type}|${mob.baby}|${mob.scale ?? 1}|${JSON.stringify(look)}|${Math.round(mob.tilt / 5)}|${facing}`;
    const known = this.outfits.get(key);
    this.fresh = true;
    if (known !== undefined) return known;
    let made: Dressed | null | undefined = null;
    try {
      const outfit = dress(mob, this.shapes!, this.sheet, this.things, this.kinds);
      if (outfit?.sign) {
        const { place } = outfit.sign;
        s.reads = (Math.hypot(place[4], place[5], place[6]) * LINE * this.perBlock) / READS;
        if (s.off > s.reads) {
          s.tried = -1;
          return undefined;
        }
      }
      made = outfit && this.make(outfit, mob);
    } catch (e) {
      this.say(mob.type, e);
    }
    if (made === undefined) return undefined;
    this.outfits.set(key, made);
    this.map?.wake();
    return made;
  }

  // Finds each piece's model and texture, and works out where its parts are when it keeps still.
  private make(outfit: Outfit, mob: Mob): Dressed | null | undefined {
    const pieces: DressedPiece[] = [];
    let bone = 0;
    let missing = false;
    const all = [...outfit.pieces];
    if (outfit.sign) {
      if (!this.letters.ready) return undefined;
      const s = outfit.sign;
      const w = this.words(s.runs, s.back, { width: s.width, align: s.align, shadow: s.shadow, solid: s.solid });
      if (w) all.push({ thing: { key: "text", solid: CARD, clear: true, spot: w.spot }, texture: "", how: "clear", flat: true, place: multiply(multiply(s.place, move(0, w.high / 2, 0)), grow(w.wide, w.high, 1)) });
    }
    const entry = own(this.shapes!.mobs, mob.type);
    for (const piece of all) {
      let solid: Solid | undefined;
      let shape: Shape | undefined;
      let poses: Poses | undefined;
      let spot: Spot | null | undefined = null;
      if (piece.thing) {
        solid = piece.thing.solid;
        spot = piece.thing.spot;
      } else if (piece.layer) {
        shape = own(this.shapes!.layers, piece.layer);
        solid = this.solids.get(piece.layer);
        if (!solid && shape) {
          solid = solidOf(shape);
          this.solids.set(piece.layer, solid);
        }
        const from = entry?.models[piece.layer] ?? this.posesOf(piece.layer);
        poses = from === undefined ? undefined : this.shapes!.poses[from];
        spot = this.sheet.spot(piece.texture);
        if (spot === undefined) missing = true;
      }
      if (!solid || (piece.layer && !spot)) {
        // Its place is kept, since others may be fixed to it by its number.
        pieces.push({ piece: { ...piece, tint: [-1, 0, 0] }, solid: EMPTY, mesh: this.mesh(EMPTY), spot: null, shape, poses, bone, batch: null, casts: false });
        bone += shape?.parts.length ?? 1;
        continue;
      }
      const mesh = this.mesh(solid);
      const hidden = piece.tint?.[0] === -1;
      pieces.push({ piece, mesh, solid, spot: spot ?? null, shape, poses, bone, batch: hidden ? null : this.batch(mesh, piece.how, pieces.length), casts: piece.how === "cut" || piece.how === "clear" });
      bone += solid.parts;
    }
    if (missing) return undefined;
    const need = bone * 3;
    if (this.stillEnd + need > BONES_WIDE * STILL_ROWS) {
      this.crowded = true;
      return undefined;
    }
    const d: Dressed = { outfit, pieces, bones: bone, still: this.stillEnd, low: [0, 0, 0], high: [0, 0, 0], wide: 0, tall: 0, color: [0.5, 0.5, 0.5], lively: false };
    this.stillEnd += need;
    d.lively = pieces.some((p) => p.poses?.idle && !(outfit.as && p.poses[outfit.as])) || !!outfit.floats || !!outfit.faces;
    this.set(d, { yaw: 0, pitch: mob.tilt, idle: -1, walked: 0, speed: 0 }, d.still, d);
    const main = pieces.find((p) => p.spot);
    if (main?.spot) d.color = main.spot.average.map((v, k) => v * (main.piece.tint?.[k] ?? 1)) as [number, number, number];
    return d;
  }

  // Which poses a model has when the mob isn't one it was made for: an elytra, or a player's own.
  private readonly shared = new Map<string, number | undefined>();
  private posesOf(layer: string): number | undefined {
    if (!this.shared.has(layer)) {
      const of = Object.values(this.shapes!.mobs).find((m) => layer in m.models);
      this.shared.set(layer, of?.models[layer]);
    }
    return this.shared.get(layer);
  }

  // Starts over, when there have been more kinds of outfit than there's room for. Never while a frame
  // is being put together, which has mobs in it that are already dressed.
  private forget() {
    this.crowded = false;
    this.outfits.clear();
    this.stillEnd = 0;
    this.stillSent = 0;
    for (const s of this.slots.values()) for (const m of s.mobs) this.undress(m);
    for (const p of this.players.all) this.undress(p);
    for (const m of this.live.all) this.undress(m);
  }

  private undress(m: Stood) {
    m.dressed = undefined;
    m.tried = -1;
  }

  // Takes all text off its sheet, to be written again for those that are still near.
  private wipe() {
    this.texts?.clear();
    this.written.clear();
    this.names.clear();
    const gone = new Set<Dressed>();
    for (const [key, d] of this.outfits) {
      if (!d?.outfit.sign) continue;
      this.outfits.delete(key);
      gone.add(d);
    }
    for (const s of this.slots.values()) for (const m of s.mobs) if (m.dressed && gone.has(m.dressed)) this.undress(m);
  }

  // Writes a mob's matrices from pixel `at` of their picture. With `fit`, finds its box as well.
  private set(d: Dressed, how: Omit<Stance, "as" | "turns" | "hidden" | "moved">, at: number, fit?: Dressed, swing = 0, fallen = 0) {
    const { outfit } = d;
    const stance = this.stance;
    Object.assign(stance, how);
    stance.as = outfit.as;
    stance.turns = outfit.turns;
    stance.hidden = outfit.hidden;
    stance.moved = swing ? [...(outfit.moved ?? []), ...swinging(swing, how.pitch)] : outfit.moved;
    if (this.parts.length < d.bones * 16) this.parts = new Float32Array(d.bones * 32);
    const m = this.parts;
    for (const p of d.pieces) {
      const o = p.bone * 16;
      let place = p.piece.place;
      if (p.piece.on) {
        const on = d.pieces[p.piece.on.piece];
        if (p.held === undefined) p.held = on.shape?.parts.findIndex((part) => part.name === p.piece.on!.part) ?? -1;
        if (p.held >= 0) {
          const k = (on.bone + p.held) * 16;
          place = multiply(m.subarray(k, k + 16), place);
        }
      }
      if (p.shape) pose(p.shape, p.poses, p.piece.on ? STILL : stance, place, 0, m, o);
      else m.set(place, o);
    }
    const b = this.boneData;
    for (let i = 0; i < d.bones; i++) {
      const o = (at + i * 3) * 4;
      const k = i * 16;
      for (let r = 0; r < 3; r++) {
        b[o + r * 4] = m[k + r];
        b[o + r * 4 + 1] = m[k + 4 + r];
        b[o + r * 4 + 2] = m[k + 8 + r];
        b[o + r * 4 + 3] = m[k + 12 + r];
      }
      // Over on its side, about its feet.
      if (!fallen) continue;
      const [c, n] = [Math.cos(fallen), Math.sin(fallen)];
      for (let r = 0; r < 4; r++) {
        const [x, y] = [b[o + r], b[o + 4 + r]];
        b[o + r] = x * c + y * n;
        b[o + 4 + r] = y * c - x * n;
      }
    }
    if (fit) this.fitBox(fit, m);
  }

  // Finds the box around a mob from the boxes around its parts.
  private fitBox(d: Dressed, m: Float32Array) {
    const low: Vec3 = [Infinity, Infinity, Infinity];
    const high: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const p of d.pieces) {
      if (!p.batch) continue;
      const box = p.solid.bounds;
      for (let i = 0; i < p.solid.parts; i++) {
        const o = (p.bone + i) * 16;
        if (!(box[i * 6] <= box[i * 6 + 3]) || (!m[o] && !m[o + 1] && !m[o + 2])) continue;
        for (let c = 0; c < 8; c++) {
          const x = box[i * 6 + (c & 1 ? 3 : 0)];
          const y = box[i * 6 + (c & 2 ? 4 : 1)];
          const z = box[i * 6 + (c & 4 ? 5 : 2)];
          for (let k = 0; k < 3; k++) {
            const v = m[o + k] * x + m[o + 4 + k] * y + m[o + 8 + k] * z + m[o + 12 + k];
            low[k] = Math.min(low[k], v);
            high[k] = Math.max(high[k], v);
          }
        }
      }
    }
    if (low[0] > high[0]) return;
    d.low = low;
    d.high = high;
    d.wide = Math.hypot(Math.max(-low[0], high[0]), Math.max(-low[2], high[2]));
    d.tall = Math.max(high[1] - low[1], (high[0] - low[0]) * 0.7);
  }

  // What a piece is drawn with: all mobs that have the same model on as their first piece go together,
  // then all second ones, so a coat always goes over what it's worn on.
  private batch(mesh: Mesh, how: How, place: number): Batch {
    const id = (this.meshIds.get(mesh)! * 32 + Math.min(place, 31)) * 4 + ORDER[how];
    let b = this.batches.get(id);
    if (!b) {
      b = { mesh, how, order: ORDER[how] * 100 + place, round: 0, count: 0, first: 0, done: 0 };
      this.batches.set(id, b);
    }
    return b;
  }

  private mesh(solid: Solid): Mesh {
    let m = this.meshes.get(solid);
    if (m) return m;
    const { gl } = this;
    m = { array: gl.createVertexArray()!, count: solid.indexes.length, solid };
    gl.bindVertexArray(m.array);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, solid.corners, gl.STATIC_DRAW);
    const stride = CORNER * 4;
    for (const [i, size, from] of [[0, 3, 0], [1, 3, 3], [2, 4, 6]]) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, stride, from * 4);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, solid.indexes, gl.STATIC_DRAW);
    for (let i = 3; i < 7; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribDivisor(i, 1);
    }
    gl.bindVertexArray(null);
    this.tally.bytes += solid.corners.byteLength + solid.indexes.byteLength;
    this.meshes.set(solid, m);
    this.meshIds.set(m, this.meshIds.size);
    return m;
  }

  // Writes a text, 40 of its letters' pixels to a block, or finds it where it was written before.
  private readonly written = new Map<string, Words | null>();
  private words(runs: Runs, back: number, style: Style): Words | null {
    const key = JSON.stringify([runs, back, style]);
    let w = this.written.get(key);
    if (w === undefined) {
      // One that didn't fit is tried again once the sheet has been wiped. Displays leave some of it for
      // names, or a wall of text would take them off every mob around.
      if (!style.single && this.texts.filled > 0.8) this.texts.full = true;
      if (!style.single && this.texts.full) return null;
      const p = this.letters.write(runs, back, style);
      const spot = this.texts.add(key, p.data, p.wide, p.high);
      w = spot && { spot, wide: p.wide / 40 / p.fine, high: p.high / 40 / p.fine };
      this.written.set(key, w);
    }
    return w;
  }

  private readonly names = new Map<string, Words | null>();
  private nameTag(s: Stood): Words | null {
    const name = s.mob.name!;
    let w = this.names.get(name);
    if (w === undefined) {
      if (performance.now() > this.until) {
        this.late = true;
        return null;
      }
      try {
        w = this.words([[name, "white", false]], 0x40000000, { single: true });
      } catch (e) {
        this.say(s.mob.type, e);
        w = null;
      }
      this.names.set(name, w);
    }
    return w;
  }

  // Drawing.

  // Finds what's near enough to be seen, once a frame, and moves the nearest.
  private prepare(eye: Vec3, now: number) {
    if (this.frameAt === now) return;
    this.frameAt = now;
    const start = performance.now();
    this.models = [];
    this.dots = [];
    this.anyMoving = false;
    if (!this.shapes || !this.shown || !this.ready || !this.map) return;
    this.until = start + GETTING_READY;
    this.late = false;
    if (this.crowded && now - this.forgot > ROOM_AGAIN) {
      this.forgot = now;
      this.forget();
    }
    if (this.texts.full && now - this.wiped > ROOM_AGAIN) {
      this.wiped = now;
      this.wipe();
    }
    this.high = this.gl.drawingBufferHeight;
    this.perBlock = this.high / (2 * Math.tan(FOV / 2));
    let count = 0;
    const consider = (s: Stood) => {
      count++;
      const x = s.at[0] - eye[0];
      const y = s.at[1] - eye[1];
      const z = s.at[2] - eye[2];
      s.off = Math.sqrt(x * x + y * y + z * z);
      const d = this.wearing(s);
      if (!d) return;
      s.size = (d.tall * this.perBlock) / Math.max(s.off, 0.1);
      if (s.size < DOT) {
        // Too small to see, so they may walk without a picture for each step.
        s.seen = false;
        return;
      }
      // Someone only staff see is never drawn without a name that says so.
      if (s.mob.hidden && !this.onstep) return;
      if (s.size < MODEL) this.dots.push(s);
      else this.models.push(s);
      s.bones = d.still;
    };
    if (this.map.view.far <= TOO_FAR) for (const slot of this.slots.values()) for (const m of slot.mobs) consider(m);
    for (const p of this.players.all) consider(p);
    if (this.map.view.far <= TOO_FAR) for (const m of this.live.all) consider(m);

    const swung = (s: Stood) => (s.swung !== undefined && now > s.swung && now - s.swung < SWING ? (now - s.swung) / SWING : 0);
    const moving = this.models.filter((s) => s.died !== undefined || (s.size > MOVES && (s.dressed!.lively || s.speed > 0 || swung(s) || s.mob.head !== s.turn)));
    moving.sort((a, b) => a.off - b.off);
    this.movingEnd = BONES_WIDE * STILL_ROWS;
    const ticks = now / 50;
    let moved = 0;
    for (const s of moving.slice(0, MOST_MOVING)) {
      const d = s.dressed!;
      if (this.movingEnd + d.bones * 3 > BONES_WIDE * (STILL_ROWS + MOVING_ROWS)) break;
      const yaw = clamp(((((s.mob.head - s.turn) % 360) + 540) % 360) - 180, -75, 75);
      const [swing, down] = [swung(s), s.died === undefined ? 0 : Math.sqrt(clamp((now - s.died) / FALL, 0, 1))];
      try {
        this.set(d, { yaw, pitch: s.mob.tilt, idle: this.calm ? -1 : ticks + s.phase, walked: s.walked, speed: s.speed }, this.movingEnd, undefined, swing, down * (OVER.test(s.mob.type) ? 180 : 90) * RAD);
      } catch (e) {
        this.say(s.mob.type, e);
        s.dressed = null;
        continue;
      }
      s.bones = this.movingEnd;
      this.movingEnd += d.bones * 3;
      if (d.lively || s.speed > 0 || swing || down) this.anyMoving = true;
      moved++;
    }
    if (this.models.some((s) => !s.dressed)) this.models = this.models.filter((s) => s.dressed);
    this.send();
    Object.assign(this.tally, { mobs: count, models: this.models.length, dots: this.dots.length, moving: moved, work: this.tally.work * 0.9 + (performance.now() - start) * 0.1 });
  }

  // Sends the matrices that are new to the graphics card.
  private send() {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + BONES_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, this.bones);
    const rows = (from: number, to: number) => {
      if (to <= from) return;
      const top = Math.floor(from / BONES_WIDE);
      const end = Math.ceil(to / BONES_WIDE);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, top, BONES_WIDE, end - top, gl.RGBA, gl.FLOAT, this.boneData, top * BONES_WIDE * 4);
    };
    rows(this.stillSent, this.stillEnd);
    this.stillSent = this.stillEnd;
    rows(BONES_WIDE * STILL_ROWS, this.movingEnd);
  }

  // Finds what's in sight, and writes what's drawn into one list: `tags` more than the mobs themselves.
  private gather(frame: LayerFrame, casting: boolean) {
    const { eye } = frame;
    const { list, inSight } = this;
    const round = ++this.round;
    list.length = 0;
    inSight.length = 0;
    const seconds = frame.now / 1000;
    const { turn, tilt } = this.map!.view;
    let total = 0;
    for (const s of this.models) {
      if (casting && s.size < 14) continue;
      const d = s.dressed!;
      const x = s.at[0] - eye[0];
      const y = s.at[1] - eye[1];
      const z = s.at[2] - eye[2];
      const seen = frame.inView(x - d.wide, y + d.low[1], z - d.wide, x + d.wide, y + d.high[1], z + d.wide);
      if (!casting) s.seen = seen;
      if (!seen) continue;
      inSight.push(s);
      const { outfit } = d;
      s.faced = (outfit.turn ?? s.turn) * RAD;
      s.lift = 0;
      if (outfit.floats && !this.calm) {
        s.faced = seconds + s.phase;
        s.lift = 0.1 + Math.sin(s.faced * 2) * 0.1;
      }
      // Square to the screen, as the game turns them, not towards the eye.
      if (outfit.faces) {
        if (outfit.faces !== "horizontal") s.faced = turn;
        if (outfit.faces !== "vertical") this.tilted(s, d, -tilt);
      }
      for (const p of d.pieces) {
        const b = p.batch;
        if (!b || (casting && !p.casts)) continue;
        if (b.round !== round) {
          b.round = round;
          b.count = 0;
          list.push(b);
        }
        b.count++;
        total++;
      }
    }
    if (!casting) total += this.tag(frame);
    list.sort((a, b) => a.order - b.order);
    let at = 0;
    for (const b of list) {
      b.first = at;
      b.done = 0;
      at += b.count;
    }
    if (total * INSTANCE > this.data.length) this.data = new Float32Array(total * INSTANCE * 2);
    const { data } = this;
    for (const s of inSight) {
      const d = s.dressed!;
      const light = d.outfit.bright ?? s.mob.light ?? 240;
      const red = s.died !== undefined || (s.hurt !== undefined && frame.now - s.hurt < RED);
      for (const p of d.pieces) {
        const b = p.batch;
        if (!b || (casting && !p.casts)) continue;
        const o = (b.first + b.done++) * INSTANCE;
        data[o] = s.at[0] - eye[0];
        data[o + 1] = s.at[1] - eye[1] + s.lift;
        data[o + 2] = s.at[2] - eye[2];
        data[o + 3] = s.faced;
        const c = p.spot;
        data[o + 4] = c ? c.u : 0;
        data[o + 5] = c ? c.v : 0;
        data[o + 6] = c ? c.w : 1;
        data[o + 7] = c ? c.h : 1;
        data[o + 8] = s.bones + p.bone * 3;
        data[o + 9] = light >> 4;
        data[o + 10] = light & 15;
        data[o + 11] = p.casts ? (p.piece.flat ? 0.5 : 0) : 1;
        const t = s.mob.hidden ? UNSEEN_BY_OTHERS : (p.piece.tint ?? WHITE);
        data[o + 12] = t[0];
        data[o + 13] = t[1];
        data[o + 14] = t[2];
        data[o + 15] = red && !p.piece.gear ? 1 : 0;
      }
    }
    if (this.tags.length) data.set(this.tags, this.tagBatch!.first * INSTANCE);
    return total;
  }

  // The matrices of something that turns up and down to face the camera, made anew each frame.
  private tilted(s: Stood, d: Dressed, up: number) {
    s.bones = d.still;
    if (this.movingEnd + d.bones * 3 > BONES_WIDE * (STILL_ROWS + MOVING_ROWS)) return;
    const at = this.movingEnd;
    this.movingEnd += d.bones * 3;
    const c = Math.cos(up);
    const n = Math.sin(up);
    const b = this.boneData;
    for (let i = 0; i < d.bones; i++) {
      const from = (d.still + i * 3) * 4;
      const to = (at + i * 3) * 4;
      for (let k = 0; k < 4; k++) {
        const y = b[from + 4 + k];
        const z = b[from + 8 + k];
        b[to + k] = b[from + k];
        b[to + 4 + k] = c * y - n * z;
        b[to + 8 + k] = n * y + c * z;
      }
    }
    s.bones = at;
  }

  private submit(p: Program, frame: LayerFrame, total: number, casting: boolean) {
    if (!total) return;
    const { gl, list } = this;
    frame.common(p.program);
    gl.uniformMatrix4fv(p.at.uView, false, frame.view);
    gl.uniform1i(p.at.uSheet, SHEET_UNIT);
    gl.uniform1i(p.at.uBones, BONES_UNIT);
    gl.uniform1i(p.at.uBlocks, 0);
    gl.activeTexture(gl.TEXTURE0 + TEXT_UNIT);
    this.texts.bind();
    gl.activeTexture(gl.TEXTURE0 + SHEET_UNIT);
    this.sheet.bind();
    gl.activeTexture(gl.TEXTURE0 + BONES_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, this.bones);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.subarray(0, total * INSTANCE), gl.DYNAMIC_DRAW);
    // Many of the game's boxes have no thickness, and show from both sides.
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    let how: How | null = null;
    let from = SHEET_UNIT;
    for (const b of list) {
      const unit = b.mesh.solid === CARD ? TEXT_UNIT : SHEET_UNIT;
      if (unit !== from) gl.uniform1i(p.at.uSheet, (from = unit));
      if (b.how !== how && !casting) {
        how = b.how;
        if (how === "cut") gl.disable(gl.BLEND);
        else {
          gl.enable(gl.BLEND);
          if (how === "swirl") gl.blendFunc(gl.ONE, gl.ONE);
          else gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        }
        gl.depthMask(how === "cut" || how === "clear");
        gl.uniform1f(p.at.uLeast, how === "cut" ? 0.5 : 0.02);
      }
      gl.bindVertexArray(b.mesh.array);
      for (let k = 0; k < 4; k++) gl.vertexAttribPointer(3 + k, 4, gl.FLOAT, false, INSTANCE * 4, b.first * INSTANCE * 4 + k * 16);
      gl.drawElementsInstanced(gl.TRIANGLES, b.mesh.count, gl.UNSIGNED_SHORT, 0, b.count);
    }
    this.settle();
    this.tally.batches = list.length;
  }

  // Leaves the graphics card as the map has it.
  private settle() {
    const { gl } = this;
    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.enable(gl.CULL_FACE);
  }

  // Whether they can be drawn without the page stopping for their shaders.
  private get compiled(): boolean {
    return this.ready && this.program.ready && this.caster.ready && this.dotter.ready;
  }

  // A mistake here must not stop the land from being drawn.
  private safely(work: () => void) {
    if (!this.compiled) return;
    try {
      work();
    } catch (e) {
      this.settle();
      this.say("all of them", e);
    }
  }

  cast(frame: LayerFrame) {
    this.safely(() => {
      this.prepare(frame.eye, frame.now);
      if (this.models.length) this.submit(this.caster, frame, this.gather(frame, true), true);
    });
  }

  draw(frame: LayerFrame) {
    this.safely(() => {
      this.prepare(frame.eye, frame.now);
      if (this.models.length || this.dots.length) {
        const total = this.gather(frame, false);
        this.send();
        this.submit(this.program, frame, total, false);
        this.drawDots(frame);
      }
      const room = (this.crowded && frame.now - this.forgot > ROOM_AGAIN) || (this.texts.full && frame.now - this.wiped > ROOM_AGAIN);
      if (this.late || room) this.map!.wake();
    });
  }

  // Names over the heads of those that have one to show, always facing the camera. Gives how many
  // there are.
  private readonly tags: number[] = [];
  private tagBatch: Batch | null = null;
  private tag(frame: LayerFrame): number {
    const { tags } = this;
    tags.length = 0;
    let count = 0;
    if (this.letters.ready) {
      const up = -this.map!.view.tilt;
      for (const s of this.inSight) {
        // Players' names are the page's. See ui/names.ts.
        if (!s.mob.name || s.size < TAG || s.mob.type === "player") continue;
        const at = this.movingEnd;
        if (count >= MOST_TAGS || at + 3 > BONES_WIDE * (STILL_ROWS + MOVING_ROWS)) break;
        const w = this.nameTag(s);
        if (!w) continue;
        count++;
        this.movingEnd += 3;
        const x = s.at[0] - frame.eye[0];
        const y = s.at[1] + s.dressed!.high[1] + 0.4 - frame.eye[1];
        const z = s.at[2] - frame.eye[2];
        // As big as in the game near by, and never too small to read while the mob can be told apart.
        const by = Math.max(1, (0.02 * Math.hypot(x, y, z) * 900) / this.high / 0.25);
        const [c, n] = [Math.cos(up) * by, Math.sin(up) * by];
        this.boneData.set([by * w.wide, 0, 0, 0, 0, c * w.high, -n, 0, 0, n * w.high, c, 0], at * 4);
        tags.push(x, y, z, this.map!.view.turn, w.spot.u, w.spot.v, w.spot.w, w.spot.h, at, 15, 15, 1, 1, 1, 1, 0);
      }
    }
    if (count) this.list.push((this.tagBatch = { mesh: this.mesh(CARD), how: "clear", order: 299, round: 0, count, first: 0, done: 0 }));
    this.tally.tags = count;
    return count;
  }

  private drawDots(frame: LayerFrame) {
    if (!this.dots.length) return;
    const { gl } = this;
    if (this.dotData.length < this.dots.length * 8) this.dotData = new Float32Array(this.dots.length * 16);
    const data = this.dotData;
    let n = 0;
    for (const s of this.dots) {
      const d = s.dressed!;
      const half = (d.high[1] - d.low[1]) / 2;
      const x = s.at[0] - frame.eye[0];
      const y = s.at[1] + d.low[1] + half - frame.eye[1];
      const z = s.at[2] - frame.eye[2];
      s.seen = frame.inView(x - 1, y - 1, z - 1, x + 1, y + 1, z + 1);
      if (!s.seen) continue;
      const o = n++ * 8;
      data[o] = x;
      data[o + 1] = y;
      data[o + 2] = z;
      data[o + 3] = s.size;
      data[o + 4] = d.color[0];
      data[o + 5] = d.color[1];
      data[o + 6] = d.color[2];
      data[o + 7] = s.mob.light ?? 240;
    }
    if (!n) return;
    frame.common(this.dotter.program);
    gl.uniformMatrix4fv(this.dotter.at.uView, false, frame.view);
    gl.uniform2f(this.dotter.at.uFade, DOT, DOT * 1.6);
    gl.bindVertexArray(this.dotArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dotBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, n * 8), gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.POINTS, 0, n);
    gl.bindVertexArray(null);
  }

  // Finding what's clicked.

  find(from: Vec3, ray: Vec3): { distance: number; name: string; at: Vec3; player?: number; outline: () => Outline | null } | null {
    let best: Stood | null = null;
    let distance = Infinity;
    for (const s of this.models) {
      if (!s.seen) continue;
      const d = s.dressed!;
      // Into the mob's own space, where its parts are.
      const p = [from[0] - s.at[0], from[1] - s.at[1] - s.lift, from[2] - s.at[2]];
      const [c, n] = [Math.cos(s.faced), Math.sin(s.faced)];
      const o = [p[0] * c + p[2] * n, p[1], -p[0] * n + p[2] * c];
      const r = [ray[0] * c + ray[2] * n, ray[1], -ray[0] * n + ray[2] * c];
      // A little bigger than it is, so a thin or a far one can still be hit.
      const slack = 0.02 + s.off * 0.002;
      // One that moves reaches out of the box it has when it stands still.
      if (enters(d.low, d.high, o, r, slack + 0.5) >= distance) continue;
      const near = this.meets(s, d, o, r, slack);
      if (near >= distance) continue;
      best = s;
      distance = near;
    }
    if (!best) return null;
    const { mob } = best;
    return { distance, name: nameOf(mob), at: best.at, player: mob.type === "player" ? mob.id : undefined, outline: () => this.outline(mob) };
  }

  // How far along a ray it meets one of a mob's parts, each in a box of its own that turns with it.
  private meets(s: Stood, d: Dressed, from: number[], ray: number[], slack: number): number {
    let best = Infinity;
    const b = this.boneData;
    for (const p of d.pieces) {
      if (!p.batch) continue;
      const box = p.solid.bounds;
      for (let i = 0; i < p.solid.parts; i++) {
        if (!(box[i * 6] <= box[i * 6 + 3])) continue;
        const m = (s.bones + (p.bone + i) * 3) * 4;
        // The way back from its matrix, by its rows.
        const [a0, a1, a2, b0, b1, b2, c0, c1, c2] = [b[m], b[m + 1], b[m + 2], b[m + 4], b[m + 5], b[m + 6], b[m + 8], b[m + 9], b[m + 10]];
        const det = a0 * (b1 * c2 - b2 * c1) - a1 * (b0 * c2 - b2 * c0) + a2 * (b0 * c1 - b1 * c0);
        if (Math.abs(det) < 1e-9) continue;
        const back = [b1 * c2 - b2 * c1, a2 * c1 - a1 * c2, a1 * b2 - a2 * b1, b2 * c0 - b0 * c2, a0 * c2 - a2 * c0, a2 * b0 - a0 * b2, b0 * c1 - b1 * c0, a1 * c0 - a0 * c1, a0 * b1 - a1 * b0].map((v) => v / det);
        const into = (v: number[]) => [0, 3, 6].map((k) => back[k] * v[0] + back[k + 1] * v[1] + back[k + 2] * v[2]);
        const o = into([from[0] - b[m + 3], from[1] - b[m + 7], from[2] - b[m + 11]]);
        best = Math.min(best, enters(box.subarray(i * 6, i * 6 + 3), box.subarray(i * 6 + 3, i * 6 + 6), o, into(ray), slack / Math.cbrt(Math.abs(det))));
      }
    }
    return best;
  }

  // The sides of an outfit, less what's see-through at their edges, each with its matrix. They're only wanted of what's
  // clicked, and shared as the outfit is.
  private readonly sided = new WeakMap<Dressed, { bone: number; at: Side }[]>();
  private sides(d: Dressed): { bone: number; at: Side }[] {
    let out = this.sided.get(d);
    if (out) return out;
    out = [];
    for (const p of d.pieces) {
      // What glows or swirls lies on something that's there already.
      if (!p.batch || !p.casts) continue;
      const { corners } = p.solid;
      const picture = p.piece.texture ? this.sheet.picture(p.piece.texture) : null;
      for (let i = 0; i < corners.length; i += CORNER * 4) {
        const at: number[] = [];
        const uv: number[] = [];
        for (let k = i; k < i + CORNER * 4; k += CORNER) {
          at.push(corners[k], corners[k + 1], corners[k + 2]);
          uv.push(corners[k + 6], corners[k + 7]);
        }
        const bone = p.bone + corners[i + 8];
        const layer = corners[i + 9];
        const on: Part = [Math.min(uv[0], uv[2], uv[4], uv[6]), Math.min(uv[1], uv[3], uv[5], uv[7]), Math.max(uv[0], uv[2], uv[4], uv[6]), Math.max(uv[1], uv[3], uv[5], uv[7])];
        let see: Seen | null = { part: on, whole: true };
        if (layer >= 0) {
          const all = this.map!.seenOn(layer);
          see = all && { part: [Math.max(on[0], all.part[0]), Math.max(on[1], all.part[1]), Math.min(on[2], all.part[2]), Math.min(on[3], all.part[3])], whole: all.whole };
        } else if (picture) see = seenIn(picture.data, picture.wide, picture.high, on);
        if (!see || see.part[0] >= see.part[2] || see.part[1] >= see.part[3]) continue;
        out.push({ bone, at: see.whole ? at : cutTo(at, uv, see.part) });
      }
    }
    this.sided.set(d, out);
    return out;
  }

  // A mob where it is and as it stands in this picture, or nothing if it has gone. The list of mobs may be another by now.
  private outline(mob: Mob): Outline | null {
    if (!this.shown) return null;
    const same = (o: Stood) => o.mob.id === mob.id && o.mob.type === mob.type;
    let s = this.players.all.find(same) ?? this.live.all.find(same);
    for (const slot of this.slots.values()) s ??= slot.mobs.find(same);
    if (!s) return null;
    const sides: Side[] = [];
    const d = s.dressed;
    if (d && s.seen && s.size >= MODEL && s.bones >= 0) {
      const b = this.boneData;
      const [c, n] = [Math.cos(s.faced), Math.sin(s.faced)];
      for (const { bone, at } of this.sides(d)) {
        const m = (s.bones + bone * 3) * 4;
        // One that's hidden has no size.
        if (!b[m] && !b[m + 1] && !b[m + 2]) continue;
        const out: number[] = [];
        for (let i = 0; i < 12; i += 3) {
          const [x, y, z] = [0, 4, 8].map((r) => b[m + r] * at[i] + b[m + r + 1] * at[i + 1] + b[m + r + 2] * at[i + 2] + b[m + r + 3]);
          out.push(x * c - z * n + s.at[0], y + s.at[1] + s.lift, x * n + z * c + s.at[2]);
        }
        sides.push(out);
      }
    }
    return { at: s.at, sides };
  }
}

// Where the mobs' own files are. The server takes a second or two after its start to make them.
async function addresses(map: SunMap): Promise<{ shapes: string; mobs: string }> {
  for (let { assets } = map.world; ; ) {
    if (assets.shapes && assets.mobs) return { shapes: assets.shapes, mobs: assets.mobs };
    await sleep(spread(1000));
    ({ assets } = await insist("/world.json", json<World>));
  }
}

// What the map draws blocks with, which blocks in displays and hands are drawn with too.
async function blocksOf(map: SunMap): Promise<Blocks> {
  const [look] = await Promise.all([insist(map.world.assets.models, json<Json>), map.known]);
  const states = map.blocks!;
  return { look, models: new Models(look, look.names, look.kinds), states };
}

/** What a mob is called: its own name with what it is, or only that. */
export function nameOf(mob: Mob): string {
  const kind = plainName(mob.type);
  const what = mob.type === "minecraft:item" && mob.look?.item ? plainName(mob.look.item.id) : mob.baby ? `Baby ${kind.toLowerCase()}` : kind;
  if (!mob.name) return what;
  const name = mob.name.length > 80 ? `${mob.name.slice(0, 80)}…` : mob.name;
  return mob.type === "player" ? name : `${name} (${what.toLowerCase()})`;
}

const WHITE = [1, 1, 1];
/** The colour someone only staff see is drawn in, so nobody takes them for one that all can see. */
const UNSEEN_BY_OTHERS = [0.5, 0.9, 1.35];
/** Those that end up on their backs when they die, and not on their sides. */
const OVER = /spider$|silverfish$|endermite$/;
const RAD = Math.PI / 180;
const STILL: Stance = { yaw: 0, pitch: 0, idle: -1, walked: 0, speed: 0 };
/** A sheet of text, a block across, that faces south. All text is drawn on this one, each its own size. */
const CARD: Solid = (() => {
  const s = new Sides(1);
  s.side([[-0.5, 0.5, 0], [-0.5, -0.5, 0], [0.5, -0.5, 0], [0.5, 0.5, 0]], [[0, 0], [0, 1], [1, 1], [1, 0]]);
  return s.done();
})();
const EMPTY: Solid = { corners: new Float32Array(0), indexes: new Uint16Array(0), parts: 1, bounds: new Float32Array([1, 1, 1, 0, 0, 0]) };
