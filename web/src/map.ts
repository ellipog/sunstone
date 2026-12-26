// The map: what's loaded, what's drawn, and where it's looked at from.
import { bytes, insist, json, pauseBefore, Refused, spread } from "./again";
import { Blocked } from "./walk";
import { Crew } from "./crew";
import { FLUID, plainName, SOLID } from "./look";
import { keyOf, Land, type LandLimits } from "./land";
import { clamp, dot, inView, looking, type Mat4, mix, multiply, orthographic, perspective, smooth, undo, unit, type Vec3, cross } from "./math";
import { Darkroom, type Lens } from "./darkroom";
import { HIGH } from "./rays/grid";
import { AROUND, Tracer } from "./rays/tracer";
import { type Look, lookOf, USUAL } from "./looks";
import { FaceStore, INSIDE, type Kept } from "./faces/store";
import { Keep, keepName } from "./keep";
import { Lists, NOTHING_THERE, type Place, type Record as TileRecord, tilesOf } from "./lists";
import { type Part, Reel } from "./past";
import { Blocks, tablesOf } from "./ready";
import {
  BLOCK_VERTEX, blockFragment, CURTAIN_FRAGMENT, CURTAIN_VERTEX, INSIDE_FRAGMENT, INSIDE_VERTEX, link, MIST_FRAGMENT, MIST_VERTEX, type Program, SCENE_SIZE, SHADOW_VERTEX, shadowFragment, SKY_FRAGMENT, SKY_VERTEX, UNITS,
  VEIL_FRAGMENT, WHOLE_VERTEX,
} from "./shaders";
import { BlockShapes, type Outline, seenIn, type Seen } from "./outline";
import { animate, noise, type Pattern, play, sharpen, sizeOf, type Textures, upload } from "./textures";
import { blockAt, readTile, REGION, type Tile, TILE } from "./tile";
import type { FromWorker } from "./worker";

export interface Dimension {
  id: string;
  name: string;
  sky: boolean;
  regions: [number, number][];
}

export interface World {
  name: string;
  spawn: Vec3;
  regions: [number, number][];
  dimensions?: Dimension[];
  /** Where the files the server made from the jar are. Each has another address when what's in it changes. */
  assets: { blocks: string; textures: string; moving: string; models: string; shapes?: string; mobs?: string };
}

/** Where the map is looked at from: a place, how far off, and which way. Angles are in radians. */
export interface View {
  x: number;
  y: number;
  z: number;
  far: number;
  turn: number;
  tilt: number;
}

/** Where someone who walks about in the world looks from. */
export interface Eyes {
  at: Vec3;
  turn: number;
  /** How far down they look, in radians, or up if it's less than 0. */
  tilt: number;
  /** How much they see up and down, in radians, and from how near on. */
  field: number;
  near: number;
}

export interface Found {
  x: number;
  y: number;
  z: number;
  name: string;
  biome: string;
  /** Which player it is, if it's one. */
  player?: number;
  /** Where it is and its shape, asked for anew for each picture since a mob moves, or `null` once it's gone. */
  outline?: () => Outline | null;
}

export interface Tally {
  tiles: number;
  waiting: number;
  faces: number;
  server: number;
  mesh: number;
  sent: number;
  failed: number;
  /** Milliseconds from one frame to the next, while frames follow each other. */
  frame: number;
  /** Milliseconds from opening the page until everything in view was drawn, once it was. */
  ready: number;
  /** Milliseconds this page's own code took for a frame, and the graphics card, or 0 where it has no clock. */
  work: number;
  gpu: number;
  /** Frames drawn since the page opened, and how often shadows were. None are while nothing moves. */
  drawn: number;
  cast: number;
  /** Faces drawn in the last frame, and how many tiles of each level. */
  seen: number;
  levels: [number, number, number, number];
  /** Megabytes on the graphics card, and how much of it is blocks. */
  card: number;
  blocks: number;
  /** Whether the server has stopped answering. */
  away: boolean;
}

export type Quality = "low" | "medium" | "high";

export interface LayerFrame {
  gl: WebGL2RenderingContext;
  /** From places relative to the camera to the screen. */
  view: Mat4;
  eye: Vec3;
  now: number;
  light: Daylight;
  /** Sets the uniforms that LIGHT and SHADOW in shaders.ts use, for a program of the layer's own. */
  common(program: WebGLProgram): void;
  /** Whether a box, relative to the camera, is in sight. */
  inView(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean;
}

export interface MapLayer {
  /** Called each frame before drawing. Says whether something moves, so another frame is needed. */
  update(map: SunMap, now: number): boolean;
  /**
   * Draws after the solid blocks and before water. The blocks' textures are on unit 0 whenever a layer
   * draws, here and in `cast`, so a layer may read them there. It must put nothing else on it, and has
   * units 8 to 12 for its own.
   */
  draw(frame: LayerFrame): void;
  /** Draws what casts a shadow, with the shadow map's own view in `frame.view`. */
  cast?(frame: LayerFrame): void;
  /** What's under a pixel, nearest first, for a click. */
  find?(from: Vec3, ray: Vec3): { distance: number; name: string; at: Vec3; player?: number; outline?: () => Outline | null } | null;
  /** The context was lost and made again: everything on the graphics card is gone. */
  restore?(gl: WebGL2RenderingContext): void;
}

/** A way of looking at the world, which what's drawn and loaded is worked out for. */
interface Sight {
  forward: Vec3;
  right: Vec3;
  eye: Vec3;
  matrix: Mat4;
  /** What's in the middle of the screen, and how far off that is. */
  middle: Vec3;
  away: number;
}

interface Settings {
  /** The most pixels of the screen drawn for each of the page's. */
  ratio: number;
  /** How many pixels wide the shadow map is, or 0 for none: the land's own shade does it all then. */
  shadow: number;
  /** How many of the page's pixels a block is wide when it gives way to a coarser cell. Each level does at the same size. */
  pixels: number;
  /** How far off the coarsest level gives way to the land's picture, which is as fine by then. */
  end: number;
  /** How many megabytes of blocks are kept on the graphics card. */
  room: number;
  /** How many times a second water moves while nothing else does. */
  ripples: number;
  /** How far textures stay sharp from the side. */
  sharp: number;
  land: LandLimits;
}

const QUALITIES: Record<Quality, Settings> = {
  low: { ratio: 1, shadow: 0, pixels: 2.5, end: 2600, room: 100, ripples: 8, sharp: 2, land: { full: 9, coarse: 64, steps: 220, smooth: 500, shade: 20, shadeEach: 1 } },
  medium: { ratio: 1.5, shadow: 1536, pixels: 1.5, end: 3600, room: 160, ripples: 12, sharp: 4, land: { full: 16, coarse: 128, steps: 320, smooth: 800, shade: 30, shadeEach: 3 } },
  high: { ratio: 2, shadow: 2048, pixels: 1.2, end: 4200, room: 256, ripples: 20, sharp: 8, land: { full: 30, coarse: 190, steps: 450, smooth: 1100, shade: 42, shadeEach: 8 } },
};
const ORDER: Quality[] = ["low", "medium", "high"];

/** What a tile has on the graphics card. */
interface Held {
  kept: Kept;
  /** Whether something in it moves, once that's been asked. */
  stirs?: boolean;
  /** Its own number, so what's drawn from it is known by it. */
  serial: number;
  faces: number;
  bytes: number;
  /** How high its ground is solid all the way down, at the least, on each of 4 × 4 parts of it. */
  solid: Float32Array;
  /** What hangs along its borders, and where each side's part of it starts, for the sides from north to east. */
  curtains: { array: WebGLVertexArrayObject; corners: WebGLBuffer; from: number[] } | null;
}

/** A tile that's ready to be drawn, with what's asked about it. */
interface Kit {
  held: Held;
  tile: Tile;
  low: number;
  top: number;
}

/**
 * A square of the world at one level: 64 cells across, of 1, 2, 4 or 8 blocks. The four squares a
 * level finer over the same ground are its kids. What's drawn is worked out from the top down, and
 * every place goes to one square only.
 */
interface Node {
  level: number;
  x: number;
  z: number;
  cell: number;
  wide: number;
  kids: Node[] | null;
  held: Held | null;
  tile: Tile | null;
  low: number;
  top: number;
  /** Whether the server's answer is in, which may be that nothing's there. */
  got: boolean;
  /** Whether it's to be fetched again. What's held is drawn until then. */
  stale: boolean;
  /** The tag of the version it had last, if the server told of one. */
  tag: string;
  id: number;
  worker: number;
  tries: number;
  again: number;
  /** When it was asked for, if that was in a list, and whether it's to be asked for alone, since a list didn't bring it. */
  asked: number;
  alone: boolean;
  /** Whether it's near enough to be drawn finer. */
  split: boolean;
  /** How far it has faded in over what's under it, 0 to 1. */
  into: number;
  /** How far finer tiles have, on each square of 64 blocks in it. */
  cover: Float32Array;
  /**
   * For a region's coarsest tile, the same for all of its squares, with the finest level drawn on each
   * and the finest that's on its way.
   */
  pieces: { cover: Float32Array; best: Uint8Array; coming: Uint8Array } | null;
  off: number;
  /** Where on the screen the part of it nearest to the middle is, from -1 to 1. */
  across: number;
  down: number;
  sight: boolean;
  /** The last pass it was wanted in, was split in for where the view is going, and was looked at in. */
  wanted: number;
  aimed: number;
  seen: number;
  /** How much it would do for the picture, for the time it takes. */
  worth: number;
  /** How many levels sharper it would be, the level wanted there, and whether that's its own. */
  gain: number;
  target: number;
  leaf: boolean;
  root: Node | null;
  /** With how many others it was asked for. */
  among: number;
  /** When it was last of use. */
  used: number;
}

interface Drawn {
  node: Node;
  /** Whether it's all in and nothing finer is over any of it, and whether the last alone holds. */
  whole: boolean;
  bare: boolean;
  /** Which of its borders have another level past them, a bit for each side from north to east, and one for those inside it. */
  edges: number;
}

export const FOV = 0.82;
/** A bit more than the game moves a plant from the middle of its place, in blocks. */
const SINKS = 0.27;
/** How far off a cave may be for someone outside to look into it and see where the map ends, in blocks. */
const NEAR_CAVES = 160;
/** What stands for the view's distance while someone walks: how far off there are sharp shadows, and such. */
const STROLL = 64;
/** Pixels a block is wide at one block's distance, in a window 900 high. */
const SPREAD = 900 / (2 * Math.tan(FOV / 2));
/** How many milliseconds ahead of a moving view its tiles are asked for. */
const AHEAD = 350;
/** The level of the land's picture, for how much better a tile is than it. */
const NOTHING = 5;
export const NEAREST = 6;
export const FARTHEST = 5200;
/** How far from the middle a world goes. */
const WORLD_END = 30000000;
/** How much more the shadow map covers than it must, and by how much each of its sizes is larger than the last. */
const SHADOW_ROOM = 1.15;
const SHADOW_STEP = 1.12;
const STEEPEST = Math.PI / 2 - 0.001;
const LEVELS = 3;
/** Milliseconds a change from one level to another takes. */
const FADE = 280;

/** For a tile that hides nothing behind it, as where it's cut open. */
const NO_GROUND = new Float32Array(16).fill(-Infinity);
/** For a tile with nothing finer over any of its squares. */
const NONE_OVER = new Float32Array(64);

/** What stops someone and can be seen through. */
const SHEER = /glass|bars$|fence|chain$|scaffolding$/;

const shelfKey = (level: number, x: number, z: number, tag: string) => `${level},${x},${z},${tag}`;

/** How many tiles a server is taken to make at once. */
const AT_ONCE = 4;
/** How many milliseconds without an answer say that a server is slow. */
const PATIENCE = 400;
/** The most tiles under way at once. The workers have some to go on with then, and no more than that. */
const MOST = 48;
/** The most tiles in one list, so that little is on its way for nothing when the view goes elsewhere. */
const LIST = 32;
/** A list more is only asked for once so large a share of those that may be under way is free. */
const ENOUGH_FREE = 0.4;
/**
 * Until so many regions' overviews are in, or all there are, no more than so many tiles are under way. The land is
 * what's seen first, and a server that has none of it yet makes both with the same few threads.
 */
const LAND_FIRST = 6;
const MEANWHILE = 3;
/** And for no longer than this, since an overview may never come, in milliseconds. */
const LAND_BY = 6000;
/** When all the tiles wanted would be in within this many milliseconds, coarser ones aren't asked for first. */
const SOON = 400;

/** The top of the sea as the blocks' corners have it, in steps of a 64th. */
const SEA = 62 + 56 / 64;

/** What the page's own address ends in, which tells one build from another. */
const VERSION = (document.currentScript as HTMLScriptElement | null)?.src.replace(/^[^?]*/, "") ?? "";

export class SunMap {
  readonly tally: Tally = {
    tiles: 0, waiting: 0, faces: 0, server: 0, mesh: 0, sent: 0, failed: 0, frame: 16, ready: 0,
    work: 0, gpu: 0, drawn: 0, cast: 0, seen: 0, levels: [0, 0, 0, 0], card: 0, blocks: 0, away: false,
  };
  view: View;
  /** What's drawn besides the land. Call `wake` when something new should show. */
  readonly layers: MapLayer[] = [];
  /** Called when a frame has been drawn, for the page's own readouts. */
  onframe?: () => void;

  private hour = 9.4;
  private shadowed = true;
  private chosen: Quality;
  /** Whether the page has picked the quality itself, so it isn't changed for slow frames. */
  private picked = false;
  private ownReach: number | null = null;
  /**
   * How many steps the picture has been made cheaper for a graphics card that can't keep up: sharpness
   * first, then shadows, and how far blocks go last. It climbs back when there's time to spare.
   */
  private eased = 0;
  /** How steeply the view looks down at least, to see over the rock around a room under a roof. */
  private least = 0;
  /** Less than 1 when the blocks in view take more room than there is. */
  private strain = 1;
  /** Colours each level its own, to see where they change. */
  marks = false;
  /**
   * Who walks about, while someone does. It's asked before each frame where they are after so many
   * milliseconds, and whether they moved. The map's own view goes along with them.
   */
  walker: ((gone: number) => { eyes: Eyes; moved: boolean }) | null = null;
  private eyes: Eyes | null = null;
  private darkroom!: Darkroom;
  /** What sends rays, once a look has asked for it, and how many blocks its cells are wide. */
  private tracer: Tracer | null = null;
  private grain = 1;
  /** Whether the graphics card can trace rays. */
  readonly traces: boolean;
  private looks: Look = lookOf(null);
  /** The look that's chosen, until its shaders are compiled. */
  private nextLook: Look | null = null;

  /** Shows the world as it was at another moment. */
  readonly past: Reel<Kit>;
  /** The moment that's shown, in milliseconds since 1970, or 0 for now. */
  private moment = 0;
  /**
   * Whether someone goes through the days. The view then keeps its height while the ground under it is built
   * on, and what's been shown is kept, up to a share of the room there is.
   */
  private leafs = false;
  private readonly shelf = new Map<string, Kit>();
  private shelved = 0;
  private steady: { x: number; z: number } | null = null;
  /**
   * Whom the view goes along with, while it does: where they are, asked before each frame, or `null` when
   * that isn't known any more.
   */
  leader: (() => Vec3 | null) | null = null;

  private readonly dimensions: Dimension[];
  private readonly numbered: boolean;
  private at = 0;
  private leaving: { view: View; from: number; to: number } | null = null;
  private arriving = -1e9;
  private readonly opened = performance.now();
  private unsettled = false;
  private readonly remembered = new Map<number, View>();
  private there = new Set<number>();
  private bounds = [0, 0, 0, 0];

  private readonly roots = new Map<number, Node>();
  private readonly byId = new Map<number, Node>();
  private readonly arrived: FromWorker[] = [];
  private drawn: Drawn[] = [];
  private wants: Node[] = [];
  /** How many tiles' shapes there have been, which numbers them. */
  private shapes = 0;
  private fading = false;

  /**
   * How many milliseconds a tile of each level has taken lately. It starts out hopeful, and `slowness`
   * makes up for that while the first ones haven't come.
   */
  private readonly cost = [8, 8, 10, 12];
  /** How many are under way, in all and with each worker, how many may be, and since when none has come. */
  private under = 0;
  private readonly busy: number[];
  private most = 8;
  private heard = 0;
  /** How long the last answers of each level took. */
  private readonly lately: number[][] = [[], [], [], []];
  private nextId = 1;
  private pass = 0;
  /** The lists of tiles that are under way. */
  private readonly lists = new Lists<Node>((places, signal, onbytes) => tilesOf(this.at, places, 0, signal, onbytes), {
    came: (n, r) => this.came(n, r),
    left: (n, wait) => {
      this.unsend(n);
      n.alone = true;
      n.again = performance.now() + wait;
      this.wake();
    },
    shed: ({ level, x, z }, r) => {
      if (r.status !== 200) return;
      const name = keepName(this.at, level, x, z);
      this.workers.post(this.idlest(), { name, tag: r.tag, spare: r.body.buffer }, [r.body.buffer]);
    },
    failed: (n, failed) => this.hear({ id: n.id, failed }),
    back: (n) => {
      this.unsend(n);
      this.wake();
    },
    free: () => this.send(),
  });

  // Everything on the graphics card, made anew when its context is lost.
  private land!: Land;
  private nextLand: Land | null = null;
  private programs!: Record<"solid" | "fading" | "cut" | "water" | "inside" | "curtain" | "shade" | "shadeCut" | "mist" | "sky" | "veil", Program>;
  private readonly layerPrograms = new WeakMap<WebGLProgram, true>();
  private ripple!: Pattern;
  private faces!: FaceStore;
  private indexes!: WebGLBuffer;
  private indexed = 0;
  private bare!: WebGLVertexArrayObject;
  private scene!: WebGLBuffer;
  private readonly sceneData = new Float32Array(SCENE_SIZE);
  private depth: WebGLTexture | null = null;
  private depthTarget: WebGLFramebuffer | null = null;
  private depthSize = 0;
  /** The shadow map as it is: where it lies, what casts into it, and when it was drawn. */
  private cast: { place: string; things: string; at: number; matrix: Mat4; texel: number } | null = null;
  /** Whether something new still has to cast its shadow, a moment from now. */
  private castLater = false;
  private shadowAt: Vec3 = [0, 0, 1];
  private lost = false;

  private goal: View;
  private matrix: Mat4 = new Float32Array(16);
  private eye: Vec3 = [0, 0, 0];
  private forward: Vec3 = [0, 0, -1];
  private right: Vec3 = [1, 0, 0];
  private sight!: Sight;
  /** Where the view was told to go a frame ago, and how fast that moves: x, z, distance, turn and tilt. */
  private readonly last: View;
  private readonly speed = [0, 0, 0, 0, 0];
  /** Where on the screen to load first: the middle, or where the wheel zooms in. */
  private readonly focus = { x: 0, y: 0, until: 0 };

  private asked = 0;
  private timer = 0;
  /** When the next frame is to be drawn, while nothing moves. */
  private due = 0;
  private started = false;
  private lastFrame = 0;
  private loadedAt = 0;
  private followed = false;
  /** Times how long the graphics card takes, where the browser has a clock for it. */
  private clock: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null = null;
  private readonly timing: WebGLQuery[] = [];
  private times: number[] = [];
  private changedAt = 0;
  /** How long there must have been time to spare before the picture is made finer again. */
  private patience = 4000;
  /** How many times in a row the card was too slow, and whether the last change was for the better. */
  private heavy = 0;
  private climbed = false;
  /** The best quality the device seemed fit for at the start. */
  private readonly fit: Quality;

  private constructor(
    private readonly canvas: HTMLCanvasElement,
    /** What everything is drawn with, for layers too. It stays the same when its context is lost and comes back. */
    readonly gl: WebGL2RenderingContext,
    readonly world: World,
    private readonly workers: Crew,
    /** What the browser has from before of the tiles that come in lists. */
    private readonly keep: Keep,
  ) {
    this.numbered = world.dimensions !== undefined && world.dimensions.length > 0;
    this.dimensions = this.numbered ? world.dimensions! : [{ id: "minecraft:overworld", name: "Overworld", sky: true, regions: world.regions }];
    this.chosen = this.fit = suits(gl);
    this.traces = Tracer.fits(gl);
    this.view = { x: world.spawn[0], y: world.spawn[1], z: world.spawn[2], far: 190, turn: -0.62, tilt: 0.62 };
    this.goal = { ...this.view };
    this.last = { ...this.view };
    this.busy = Array.from({ length: workers.size }, () => 0);
    this.past = this.reel();
    this.build();
    this.settle(0);
    this.known = this.learn();
    this.landed = new Promise((done) => (this.showed = done));

    workers.onmessage = (m) => this.hear(m);
    this.keep.onsettled = () => this.send();
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.lost = true;
    });
    canvas.addEventListener("webglcontextrestored", () => void this.restore());
    // The page's readouts change with these, and are drawn with the next frame.
    for (const e of ["pointerdown", "pointerup", "keydown", "keyup", "click", "input", "resize", "focus"]) addEventListener(e, () => this.wake(), { passive: true });
    document.addEventListener("visibilitychange", () => this.wake());
    new ResizeObserver(() => this.wake()).observe(canvas);
  }

  /** Opens the map. `known` is world.json, for a page that has asked for it already, and `keep` what's here from before. */
  static async open(canvas: HTMLCanvasElement, known?: Promise<World>, keep = new Keep()): Promise<SunMap> {
    // Workers take a while to start, and so does the server's answer, so neither waits for the other.
    const count = clamp((navigator.hardwareConcurrency || 4) - 2, 1, 4);
    const workers = new Crew(count, `/worker.js${VERSION}`);
    const world = known ?? insist("/world.json", json<World>);
    // The page stops for the graphics card here, so it does while there's nothing else to do. What it's
    // asked about later would wait for every shader before it.
    const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("This browser can't draw the map, because WebGL 2 is off or missing.");
    for (const name of ["KHR_parallel_shader_compile", "EXT_texture_filter_anisotropic", "EXT_color_buffer_float", "EXT_color_buffer_half_float", "EXT_disjoint_timer_query_webgl2", "WEBGL_multi_draw"]) gl.getExtension(name);
    return new SunMap(canvas, gl, await world, workers, keep);
  }

  /** What's known of blocks, once `known` has settled. Land and tiles are asked for before then. */
  blocks: Blocks | null = null;
  readonly known: Promise<void>;
  /** Settles once there's land on the screen, for what can wait until then. */
  readonly landed: Promise<void>;
  private showed!: () => void;
  private textures: Textures | null = null;
  private enlivened = false;
  /** Whether every shader is compiled. */
  private built = false;

  // One of the files the server made from the jar, for as long as it takes to come.
  private async file(name: "blocks" | "textures" | "moving"): Promise<ArrayBuffer> {
    try {
      return await insist(this.world.assets[name], bytes);
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      const { assets } = await insist("/world.json", json<World>, { cache: "no-store" });
      if (assets[name] === this.world.assets[name]) throw e;
      // The server has started again with another jar or pack since, and nothing that's here goes with that.
      location.reload();
      return new Promise(() => {});
    }
  }

  private async learn(): Promise<void> {
    this.dress().catch((e) => console.error(e));
    const tables = tablesOf(await this.file("blocks"));
    // A copy each, which takes a worker less time than working through anything would.
    for (let i = 0; i < this.workers.size; i++) this.workers.post(i, { tables });
    this.blocks = new Blocks(tables);
    this.shaped = null;
    this.seen.clear();
    this.land.equip(this.blocks);
    this.nextLand?.equip(this.blocks);
  }

  // Gets the textures, from the browser's own cache if they've been here before. Tiles wait for them, and land doesn't.
  private async dress(): Promise<void> {
    this.textures = null;
    this.enlivened = false;
    const file = await this.file("textures");
    if (this.gl.isContextLost()) return;
    this.textures = upload(this.gl, file);
    sharpen(this.gl, this.textures.texture, this.settings.sharp);
    this.wake();
  }

  // The texture layers with frames, once they're here, and which states show one of them.
  private movers: Set<number> | null = null;
  private readonly stirring = new Map<number, boolean>();

  // Gets the frames of what moves, the first time the view is close and all else is here.
  private async enliven(): Promise<void> {
    const { textures } = this;
    if (!textures || this.enlivened || !this.tally.ready) return;
    this.enlivened = true;
    try {
      const file = await this.file("moving");
      // Others may have taken their place, when the graphics card lost everything meanwhile.
      if (this.textures !== textures) return;
      animate(textures, file);
      this.movers = new Set(textures.moving.map((m) => m.layer));
      this.wake();
    } catch (e) {
      // Everything stands still then, which is no reason to ask for it in every frame.
      console.warn(e);
    }
  }

  // What the page can set. Each asks for a frame, since none is drawn while nothing changes.

  /** Hours from midnight. */
  get time(): number {
    return this.hour;
  }

  set time(hour: number) {
    if (!Number.isFinite(hour)) return;
    this.hour = hour >= 0 && hour <= 24 ? hour : ((hour % 24) + 24) % 24;
    this.wake();
  }

  get shadows(): boolean {
    return this.shadowed;
  }

  set shadows(on: boolean) {
    this.shadowed = on;
    this.cast = null;
    this.wake();
  }

  /** The look that's on, by its id in looks.ts. A new one shows once its shaders are compiled, and the old one until then. */
  get look(): string {
    return (this.nextLook ?? this.looks).id;
  }

  set look(id: string) {
    const look = this.traces || !lookOf(id).traced ? lookOf(id) : lookOf(null);
    this.nextLook = look === this.looks ? null : look;
    this.wake();
  }

  private readonly turned = new Map<string, number[]>();

  /** What a look's knobs are at, in the order it has them. */
  knobs(id: string): number[] {
    return this.turned.get(id) ?? (lookOf(id).knobs ?? []).map((k) => k.usual);
  }

  /** Turns one of a look's knobs, each from 0 to 1. */
  turnKnob(id: string, n: number, to: number) {
    const all = [...this.knobs(id)];
    if (n >= all.length || !Number.isFinite(to)) return;
    all[n] = clamp(to, 0, 1);
    this.turned.set(id, all);
    this.wake();
  }

  /**
   * A small picture of the view as another look has it, `wide` pixels across, or `null` while it
   * can't be made: until its shaders are compiled, or while the view is on its way elsewhere.
   */
  preview(id: string, wide: number): ImageData | null {
    const look = lookOf(id);
    if (!this.built || this.lost || this.leaving || !this.isReady(look)) return null;
    const high = Math.max(1, Math.round((wide * this.canvas.clientHeight) / Math.max(1, this.canvas.clientWidth)));
    this.draw(performance.now(), this.light(), false, { look, wide, high });
    return this.darkroom.read("small", look);
  }

  /** Lets go of what the small pictures needed. */
  noPreviews() {
    this.darkroom.leave("small");
    this.tracer?.leave("small");
  }

  private isReady(look: Look): boolean {
    if (!look.traced) return this.darkroom.ready(look);
    this.tracer ??= new Tracer(this.gl);
    return this.tracer.ready && this.blocks !== null && this.textures !== null;
  }

  /**
   * How many tiles out from the eye single blocks are drawn, in a window 900 pixels high: further in
   * the middle of the screen, and less far at its edges. Coarser ones go on from there.
   */
  get reach(): number {
    return this.ownReach ?? Math.round((SPREAD / QUALITIES[this.chosen].pixels / TILE) * 2) / 2;
  }

  set reach(tiles: number) {
    if (!Number.isFinite(tiles)) return;
    this.ownReach = clamp(tiles, 1, 24);
    this.wake();
  }

  /** Until the page sets it, one that suits the device, and a lower one if frames turn out slow. */
  get quality(): Quality {
    return this.chosen;
  }

  set quality(q: Quality) {
    if (!ORDER.includes(q)) return;
    this.picked = true;
    this.ownReach = null;
    this.shadowed = true;
    this.eased = 0;
    this.choose(q);
  }

  private choose(q: Quality) {
    const before = this.settings.land;
    this.chosen = q;
    this.times.length = 0;
    if (this.lost) return;
    if (this.textures) sharpen(this.gl, this.textures.texture, this.settings.sharp);
    if (this.settings.land !== before) {
      // The land is painted anew beside the old, and takes its place once it's done.
      this.nextLand?.end();
      this.nextLand = this.makeLand();
      this.nextLand.takeFrom(this.land);
    }
    this.cast = null;
    this.wake();
  }

  private get settings(): Settings {
    return QUALITIES[this.chosen];
  }

  /** The number of the dimension that's shown, by its place in the world's `dimensions`. */
  get dimension(): number {
    return this.leaving?.to ?? this.at;
  }

  /** Shows another dimension, from where it was last looked at. */
  enter(dimension: number) {
    if (dimension === this.dimension || !this.dimensions[dimension]) return;
    const from = this.dimension;
    const view = { ...this.view };
    this.remembered.set(from, { ...this.goal });
    const scale = (n: number) => (this.dimensions[n].id === "minecraft:the_nether" ? 8 : 1);
    const last = this.remembered.get(dimension);
    const share = scale(from) / scale(dimension);
    const next = last ?? { ...this.goal, x: this.goal.x * share, z: this.goal.z * share };
    // What's there now is drawn from where it was until it's covered.
    this.leaving = { view: this.leaving?.view ?? view, from: this.leaving?.from ?? performance.now(), to: dimension };
    this.bound(dimension);
    this.view = { ...next };
    this.goal = { ...next };
    this.keepInside();
    this.view.x = this.goal.x;
    this.view.z = this.goal.z;
    this.unsettled = true;
    this.wake();
  }

  /** Fetches those tiles and overviews again, and swaps each in once it's ready. */
  refresh(tiles: [number, number][], regions: [number, number][]) {
    // The past stays as it was, and all of now is asked about again when it's come back to.
    if (this.moment) return;
    const list = this.dimensions[this.at].regions;
    for (const [x, z] of regions) {
      if (this.there.has(keyOf(x, z))) continue;
      this.there.add(keyOf(x, z));
      list.push([x, z]);
      this.bound(this.at);
    }
    for (const [x, z] of tiles) {
      let n = this.roots.get(keyOf(x >> LEVELS, z >> LEVELS));
      while (n) {
        n.stale = true;
        n.tries = 0;
        n.again = 0;
        const { level } = n;
        n = n.kids?.find((k) => k.x === x >> (level - 1) && k.z === z >> (level - 1));
      }
    }
    this.land.refresh(regions);
    this.wake();
  }

  // The past.

  /** Whether someone goes through the days. Closed, it lets go of what was kept for that. */
  set browsing(on: boolean) {
    this.leafs = on;
    this.steady = null;
    if (on) return;
    for (const kit of this.shelf.values()) this.scrap(kit);
    this.shelf.clear();
    this.shelved = 0;
  }

  get browsing(): boolean {
    return this.leafs;
  }

  private reel(): Reel<Kit> {
    return new Reel<Kit>({
      dimension: () => this.at,
      needed: (coarser) => this.needed(coarser),
      land: () => this.land.held(this.view.x, this.view.z),
      unpack: (id, { level, x, z }, packed) => {
        this.workers.post(-id % this.workers.size, { id, x, z, level, packed }, [packed]);
      },
      make: ({ level, x, z }, answer) => this.made(this.node(level, x, z), answer as FromWorker),
      scrap: (kit) => this.scrap(kit),
      turn: (moment, parts) => this.turnTo(moment, parts),
      paint: (x, z, overview, tag) => this.land.give(x, z, overview, tag),
      wake: () => this.wake(),
    });
  }

  // The tiles that are drawn for the view once all are in, each as many levels up as it's told.
  private needed(coarser: number): Place[] {
    const s = this.sight;
    if (!s || this.leaving) return [];
    const last = this.numbered ? LEVELS : 0;
    const limits = this.limits();
    const found = new Map<string, Place & { off: number }>();
    this.eachRoot(s, limits[last], (root) => {
      const visit = (n: Node) => {
        const as = this.reckon(n, s);
        if (!this.inSightOf(s, n) || (n.level === last && as >= limits[last])) return;
        if (n.level > 0 && as < limits[n.level - 1]) {
          n.aimed = this.pass;
          this.kidsOf(n).forEach(visit);
          return;
        }
        const up = Math.min(last - n.level, coarser);
        const [level, x, z] = [n.level + up, n.x >> up, n.z >> up];
        const name = `${level},${x},${z}`;
        if (!found.has(name)) found.set(name, { level, x, z, tag: this.versionAt(level, x, z), off: Math.hypot(n.across, n.down) });
      };
      visit(root);
    });
    return [...found.values()].sort((a, b) => a.off - b.off);
  }

  // The tag of what the page has of a tile, on the screen or kept, or nothing if it has none.
  private versionAt(level: number, x: number, z: number): string | undefined {
    const n = this.findNode(level, x, z);
    return n && this.versionOf(n);
  }

  private versionOf({ level, x, z, tag, held }: Node): string | undefined {
    if (!tag) return undefined;
    return held || tag === NOTHING_THERE || this.shelf.has(shelfKey(level, x, z, tag)) ? tag : undefined;
  }

  private findNode(level: number, x: number, z: number, make = false): Node | undefined {
    const up = LEVELS - level;
    const key = keyOf(x >> up, z >> up);
    let n = this.roots.get(key);
    if (!n && make) this.roots.set(key, (n = this.node(LEVELS, x >> up, z >> up)));
    while (n && n.level > level) {
      const down = n.level - 1 - level;
      const kids: Node[] | null = make ? this.kidsOf(n) : n.kids;
      n = kids?.find((k) => k.x === x >> down && k.z === z >> down);
    }
    return n;
  }

  // Shows a moment with these tiles. What was shown before goes on the shelf, for when it's come back to. Only
  // what has come into view since they were asked for stays as it is until its own answer comes, for there to
  // be no hole.
  private turnTo(moment: number, parts: Part<Kit>[]) {
    for (const n of [...this.byId.values()]) this.stop(n);
    this.moment = moment;
    const now = performance.now();
    const ready = parts.map((part) => {
      const { level, x, z } = part.at;
      const n = this.findNode(level, x, z, true)!;
      if (part.made !== undefined) return { n, kit: part.made, tag: part.tag! };
      // The version it had, on the screen or on the shelf. Where the server couldn't say, what's there stays.
      const tag = part.tag ?? n.tag;
      const kit = n.held && n.tag === tag ? this.lift(n) : this.takeDown(shelfKey(level, x, z, tag));
      return { n, kit, tag, unsure: part.tag === undefined || (!kit && tag !== NOTHING_THERE) };
    });
    const own = new Set(ready.map((r) => r.n));
    const clear = (n: Node, under: boolean): boolean => {
      const mine = own.has(n);
      let over = mine;
      for (const k of n.kids ?? []) over = clear(k, under || mine) || over;
      n.tries = 0;
      n.again = 0;
      if (!mine && !under && !over && n.held && this.inSightOf(this.sight, n)) {
        n.stale = true;
        return false;
      }
      this.putAway(n);
      n.got = n.stale = false;
      return over;
    };
    this.roots.forEach((n) => clear(n, false));
    for (const { n, kit, tag, unsure } of ready) {
      n.tag = tag;
      // One that's missing is asked for by itself, as when the view moves.
      n.got = !unsure || kit !== null;
      n.stale = unsure === true && n.got;
      n.used = now;
      if (kit) this.place(n, kit, 1);
    }
    this.cast = null;
    this.wake();
  }

  /** What comes after an address for the moment that's shown. */
  private get whenShown(): string {
    return this.moment ? `?at=${this.moment}` : "";
  }

  private takeDown(key: string): Kit | null {
    const kit = this.shelf.get(key);
    if (!kit) return null;
    this.shelf.delete(key);
    this.shelved -= kit.held.bytes;
    return kit;
  }

  // Takes a tile off the screen. It's kept for a while if someone goes through the days, and else let go of.
  private putAway(n: Node) {
    const kit = this.lift(n);
    if (!kit) return;
    if (!this.leafs || !n.tag) {
      this.scrap(kit);
      return;
    }
    const key = shelfKey(n.level, n.x, n.z, n.tag);
    const twin = this.takeDown(key);
    if (twin) this.scrap(twin);
    this.shelf.set(key, kit);
    this.shelved += kit.held.bytes;
    const most = this.settings.room * 1048576 * 0.35;
    for (const [old] of this.shelf) {
      if (this.shelved <= most) break;
      this.scrap(this.takeDown(old)!);
    }
  }

  // Frames.

  start() {
    this.started = true;
    this.wake();
  }

  /** Asks for a frame. The map draws none by itself while nothing changes. */
  wake() {
    if (!this.started || this.asked) return;
    this.asked = requestAnimationFrame((now) => {
      this.asked = 0;
      this.frame(now);
    });
  }

  // Moving about. Each changes where the view is going, and the frames ease it there.

  // The view closest to what's asked for that can be drawn. Numbers so large that adding one to them
  // changes nothing would have the map count for ever, and what isn't a number stays as it was.
  private sound(v: View, was: View): View {
    const within = (n: number, old: number, low: number, high: number) => clamp(Number.isFinite(n) ? n : old, low, high);
    const turn = Number.isFinite(v.turn) ? v.turn : was.turn;
    return {
      x: within(v.x, was.x, -WORLD_END, WORLD_END),
      y: within(v.y, was.y, -4096, 4096),
      z: within(v.z, was.z, -WORLD_END, WORLD_END),
      far: within(v.far, was.far, NEAREST, FARTHEST),
      turn: Math.abs(turn) > 1000 ? turn % (Math.PI * 2) : turn,
      tilt: within(v.tilt, was.tilt, 0.12, STEEPEST),
    };
  }

  jump(v: Partial<View>) {
    this.view = this.sound({ ...this.view, ...v }, this.view);
    this.goal = { ...this.view };
    // It's there at once, so it isn't on its way to anywhere further on.
    Object.assign(this.last, this.goal);
    this.speed.fill(0);
    this.least = this.roofed() ? this.overRock(this.view) : 0;
    if (v.y !== undefined) this.unsettled = false;
    this.wake();
  }

  go(v: Partial<View>) {
    this.goal = this.sound({ ...this.goal, ...v }, this.goal);
    if (v.turn !== undefined) {
      const around = Math.PI * 2;
      this.view.turn = this.goal.turn - ((((this.goal.turn - this.view.turn) % around) + around * 1.5) % around) + Math.PI;
    }
    this.wake();
  }

  get heading(): View {
    return this.goal;
  }

  /** The state of the block at a place, 0 if nothing was sent there, or `null` where single blocks aren't in. */
  blockAt(x: number, y: number, z: number): number | null {
    const n = this.nodeAt(Math.floor(x / TILE), Math.floor(z / TILE));
    return n?.tile && n.level === 0 ? blockAt(n.tile, x - n.x * TILE, y, z - n.z * TILE) : null;
  }

  /** The state of the top block at a place, or 0 if it isn't known. */
  topAt(x: number, z: number): number {
    return this.land.topAt(x, z);
  }

  /** Whether there's anything to see in a column: not where the game has made none of it, and not in plain rock. */
  opens(x: number, z: number): boolean {
    return this.there.has(keyOf(Math.floor(x / REGION), Math.floor(z / REGION))) && this.land.isOpen(x, z);
  }

  /** Whether the dimension has a roof over it. */
  get covered(): boolean {
    return this.roofed();
  }

  /** Whether another dimension is on its way to the screen, or has only just come. */
  get crossing(): boolean {
    return this.leaving !== null || performance.now() - this.arriving < 350;
  }

  private stops: Blocked | null = null;

  /**
   * Whether a place can be seen from where the map is looked at from, with nothing solid before it. Plants,
   * water and glass aren't. It goes from there towards the eye, since from above nearly all of the way is air.
   */
  sees(x: number, y: number, z: number): boolean {
    const { blocks, eye } = this;
    if (!blocks) return true;
    this.stops ??= new Blocked(this, blocks);
    const [, high] = this.span();
    const from = [x, y, z];
    const way = from.map((v, k) => eye[k] - v);
    const away = Math.hypot(...way);
    const r = way.map((v) => v / (away || 1));
    const at = from.map(Math.floor);
    const step = r.map((v) => (v > 0 ? 1 : -1));
    const each = r.map((v) => Math.abs(1 / (v || 1e-9)));
    const next = [0, 1, 2].map((k) => (r[k] > 0 ? at[k] + 1 - from[k] : from[k] - at[k]) * each[k]);
    let node: Node | null = null;
    let tile = "";
    for (let n = 0; n < 3000; n++) {
      const k = next[0] < next[1] ? (next[0] < next[2] ? 0 : 2) : next[1] < next[2] ? 1 : 2;
      // What they themselves stand in doesn't count, and neither does what the eye is in.
      if (next[k] > away - 0.5) return true;
      at[k] += step[k];
      next[k] += each[k];
      const [bx, by, bz] = at;
      if (by > high && r[1] > 0) return true;
      const [tx, tz] = [Math.floor(bx / TILE), Math.floor(bz / TILE)];
      if (tile !== `${tx},${tz}`) {
        tile = `${tx},${tz}`;
        node = this.nodeAt(tx, tz);
      }
      if (!this.land.shows(bx, by, bz)) continue;
      if (node?.tile && node.level === 0) {
        const id = blockAt(node.tile, bx - node.x * TILE, by, bz - node.z * TILE);
        if (id && this.stops.shapeOf(id).length && !SHEER.test(blocks.get(id).name)) return false;
      } else {
        // Coarser blocks are only about as high as what they stand for, and the land knows.
        const h = this.ground(bx, bz);
        if (h !== null && by <= h) return false;
      }
    }
    return true;
  }

  /** Where the map is seen from now, as someone standing there would see it. */
  get stand(): Eyes {
    const { eye, forward } = this;
    const tilt = -Math.asin(clamp(forward[1], -1, 1));
    return this.eyes ?? { at: [...eye], turn: this.view.turn, tilt, field: FOV, near: 0.15 };
  }

  /** Where the map would be seen from with another view. */
  standAt(v: View): Eyes {
    const { eye, forward } = this.camera(v, null);
    return { at: eye, turn: v.turn, tilt: -Math.asin(clamp(forward[1], -1, 1)), field: FOV, near: 0.15 };
  }

  turnBy(turn: number, tilt: number) {
    this.goal = this.sound({ ...this.goal, turn: this.goal.turn + turn, tilt: this.goal.tilt + tilt }, this.goal);
    this.wake();
  }

  /** Slides the ground so the place under one pixel comes under another. */
  drag(fromX: number, fromY: number, toX: number, toY: number) {
    const a = this.onPlane(fromX, fromY, this.goal.y);
    const b = this.onPlane(toX, toY, this.goal.y);
    if (!a || !b) return;
    const most = this.goal.far * 0.6;
    const dx = clamp(a[0] - b[0], -most, most);
    const dz = clamp(a[2] - b[2], -most, most);
    if (!Number.isFinite(dx + dz)) return;
    for (const v of [this.goal, this.view]) {
      v.x += dx;
      v.z += dz;
    }
    this.keepInside();
    this.wake();
  }

  slide(right: number, ahead: number) {
    const { x, z, turn, far } = this.goal;
    this.goal = this.sound({
      ...this.goal,
      x: x + (Math.cos(turn) * right + Math.sin(turn) * ahead) * far,
      z: z + (Math.sin(turn) * right - Math.cos(turn) * ahead) * far,
    }, this.goal);
    this.keepInside();
    this.wake();
  }

  /** Comes closer or goes off by a share of the distance, keeping the place under a pixel there. */
  zoom(by: number, px?: number, py?: number) {
    if (!Number.isFinite(by)) return;
    const far = clamp(this.goal.far * by, NEAREST, FARTHEST);
    const share = 1 - far / this.goal.far;
    if (px !== undefined && py !== undefined) {
      const at = this.onPlane(px, py, this.goal.y);
      if (at && Math.hypot(at[0] - this.goal.x, at[2] - this.goal.z) < this.goal.far * 3) {
        this.goal.x += (at[0] - this.goal.x) * share;
        this.goal.z += (at[2] - this.goal.z) * share;
      }
      this.focus.x = (px / this.canvas.clientWidth) * 2 - 1;
      this.focus.y = 1 - (py / this.canvas.clientHeight) * 2;
      this.focus.until = performance.now() + 900;
    }
    this.goal.far = far;
    this.keepInside();
    this.wake();
  }

  private bound(dimension: number) {
    const { regions } = this.dimensions[dimension];
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, z] of regions) {
      b[0] = Math.min(b[0], x * REGION);
      b[1] = Math.min(b[1], z * REGION);
      b[2] = Math.max(b[2], (x + 1) * REGION);
      b[3] = Math.max(b[3], (z + 1) * REGION);
    }
    this.bounds = regions.length ? b : [0, 0, 0, 0];
  }

  private keepInside() {
    this.goal.x = clamp(this.goal.x, this.bounds[0], this.bounds[2]);
    this.goal.z = clamp(this.goal.z, this.bounds[1], this.bounds[3]);
  }

  private ray(px: number, py: number): Vec3 {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const up = cross(this.right, this.forward);
    const t = Math.tan(this.field / 2);
    const x = ((px / w) * 2 - 1) * t * (w / h);
    const y = (1 - (py / h) * 2) * t;
    return unit([0, 1, 2].map((k) => this.forward[k] + this.right[k] * x + up[k] * y) as Vec3);
  }

  private onPlane(px: number, py: number, y: number): Vec3 | null {
    const r = this.ray(px, py);
    if (r[1] > -0.03) return null;
    const t = (y - this.eye[1]) / r[1];
    return t > 0 ? [this.eye[0] + r[0] * t, y, this.eye[2] + r[2] * t] : null;
  }

  /** The height of the land at a place, or `null` where it isn't known. */
  ground(x: number, z: number): number | null {
    return this.land.height(x, z);
  }

  biome(x: number, z: number): string {
    return this.ground(x, z) === null ? "" : plainName(this.land.biomeAt(x, z));
  }

  /** What's seen at a pixel: a block, or something a layer drew, whichever is nearest. */
  find(px: number, py: number): Found | null {
    const ray = this.ray(px, py);
    const hit = this.hit(ray);
    let found = hit?.found ?? null;
    let nearest = hit?.distance ?? Infinity;
    for (const layer of this.layers) {
      const f = layer.find?.(this.eye, ray);
      if (!f || f.distance >= nearest) continue;
      nearest = f.distance;
      const [x, y, z] = f.at.map(Math.floor);
      found = { x, y, z, name: f.name, biome: this.biome(x, z), player: f.player, outline: f.outline };
    }
    this.wake();
    return found;
  }

  // How low and how high anything goes that's in. A data pack's world can be 4,064 blocks high, so
  // nothing is taken for granted.
  private span(): [number, number] {
    let [low, high] = this.land.span();
    for (const { node } of this.drawn) {
      low = Math.min(low, node.low);
      high = Math.max(high, node.top);
    }
    return low <= high ? [low - 1, high + 2] : [-64, 320];
  }

  // What there is to see of a block's texture, read back from the graphics card the first time someone clicks on one.
  private readonly seen = new Map<number, Seen | null>();
  private seenOf(layer: number): Seen | null {
    const had = this.seen.get(layer);
    if (had !== undefined) return had;
    const { gl, textures } = this;
    if (!textures) return { part: [0, 0, 1, 1], whole: true };
    const { size } = textures;
    const from = gl.createFramebuffer();
    const was = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from);
    gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, textures.texture, 0, layer);
    const data = new Uint8Array(size * size * 4);
    gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, was);
    gl.deleteFramebuffer(from);
    const out = seenIn(data, size, size);
    this.seen.set(layer, out);
    return out;
  }

  /** What there is to see of a block's texture, for a layer that draws blocks too. */
  readonly seenOn = (layer: number) => this.seenOf(layer);

  private shaped: BlockShapes | null = null;
  private blockShapes(): BlockShapes {
    return (this.shaped ??= new BlockShapes(this.blocks!, this.seenOn));
  }

  // The first block along a ray, stepping from block to block.
  private hit(r: Vec3): { distance: number; found: Found } | null {
    const [low, high] = this.span();
    const start = r[1] < 0 ? Math.max(0, (this.eye[1] - high) / -r[1]) : 0;
    const from = this.eye.map((v, k) => v + r[k] * start);
    const at = from.map(Math.floor);
    const step = r.map((v) => (v > 0 ? 1 : -1));
    const each = r.map((v) => Math.abs(1 / (v || 1e-9)));
    const next = [0, 1, 2].map((k) => (r[k] > 0 ? at[k] + 1 - from[k] : from[k] - at[k]) * each[k]);
    let distance = start;
    let node: Node | null = null;
    let sx = NaN;
    let sz = NaN;
    for (let n = 0; n < 24000; n++) {
      const [x, y, z] = at;
      if (y < low && r[1] < 0) return null;
      if (y < high) {
        const tx = Math.floor(x / TILE);
        const tz = Math.floor(z / TILE);
        if (tx !== sx || tz !== sz) {
          node = this.nodeAt(tx, tz);
          sx = tx;
          sz = tz;
        }
        const h = this.ground(x, z);
        const top = (): Found => ({ x, y: h!, z, name: plainName(this.blocks!.get(this.land.topAt(x, z)).name), biome: this.biome(x, z) });
        if (!this.land.shows(x, y, z)) {
          // Left out where the world is cut open, so a click goes through it too.
        } else if (node?.tile) {
          const { cell, tile, wide } = node;
          const layer = Math.floor((y + (cell - 1) / 2 - tile.floor) / cell);
          const id = blockAt(tile, Math.floor((x - node.x * wide) / cell), tile.floor + layer, Math.floor((z - node.z * wide) / cell));
          // A coarse cell stands for many blocks, and the land knows which one is on top.
          if (id && cell > 1 && h !== null && Math.abs(h - y) <= cell * 1.5) return { distance, found: top() };
          const found = (): Found => ({ x, y, z, name: plainName(this.blocks!.get(id).name), biome: this.biome(x, z) });
          if (id && cell > 1) return { distance, found: found() };
          if (id) {
            // It may go past a slab, or between a fence and the next.
            const shapes = this.blockShapes();
            const off = shapes.hit(id, x, y, z, this.eye, r, 0.01 + distance * 0.002);
            if (off < Infinity) {
              const sides = shapes.sides(id, x, y, z);
              return { distance: off, found: { ...found(), outline: () => ({ at: [x, y, z], sides }) } };
            }
          }
          // Nobody's told what's in rock, and it can't be seen through.
          if (h !== null && y <= h && this.land.topAt(x, z) === 0) return null;
        } else if (h !== null && y <= h) return this.land.topAt(x, z) === 0 ? null : { distance, found: top() };
      }
      const k = next[0] < next[1] ? (next[0] < next[2] ? 0 : 2) : next[1] < next[2] ? 1 : 2;
      at[k] += step[k];
      distance = start + next[k];
      next[k] += each[k];
    }
    return null;
  }

  /** Where a place in the world is on the page, or `null` if it's behind. */
  onPage(x: number, y: number, z: number): [number, number] | null {
    const p = [x - this.eye[0], y - this.eye[1], z - this.eye[2], 1];
    const m = this.matrix;
    const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
    if (w <= 0) return null;
    const cx = (m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w;
    const cy = (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w;
    return [((cx + 1) / 2) * this.canvas.clientWidth, ((1 - cy) / 2) * this.canvas.clientHeight];
  }

  // Making everything on the graphics card, at the start and after its context was lost.

  private makeLand(): Land {
    const land = new Land(this.gl, this.settings.land, Math.max(...this.dimensions.map((d) => d.regions.length)), this.settings.sharp, () => this.wake());
    const { path, level } = this.landOf(this.at);
    land.enter(path, level, this.roofed());
    if (this.blocks) land.equip(this.blocks);
    return land;
  }

  private get field(): number {
    return this.eyes?.field ?? FOV;
  }

  private build() {
    const { gl } = this;
    this.darkroom = new Darkroom(gl);
    this.tracer = null;
    this.faces = new FaceStore(gl);
    const read = (vertex: string, fragment: string) => link(gl, this.faces.shader(vertex), fragment, (made) => this.faces.ready(made));
    const block = (pass: "SOLID" | "FADING" | "CUT" | "WATER") => read(BLOCK_VERTEX, blockFragment(pass));
    this.programs = {
      solid: block("SOLID"),
      fading: block("FADING"),
      cut: block("CUT"),
      water: block("WATER"),
      inside: read(INSIDE_VERTEX, INSIDE_FRAGMENT),
      curtain: link(gl, CURTAIN_VERTEX, CURTAIN_FRAGMENT),
      shade: read(SHADOW_VERTEX, shadowFragment(false)),
      shadeCut: read(SHADOW_VERTEX, shadowFragment(true)),
      mist: link(gl, MIST_VERTEX, MIST_FRAGMENT),
      sky: link(gl, SKY_VERTEX, SKY_FRAGMENT),
      veil: link(gl, WHOLE_VERTEX, VEIL_FRAGMENT),
    };
    this.clock = gl.getExtension("EXT_disjoint_timer_query_webgl2") as typeof this.clock;
    this.timing.length = 0;
    this.indexes = gl.createBuffer()!;
    this.indexed = 0;
    this.bare = gl.createVertexArray()!;
    this.scene = gl.createBuffer()!;
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.scene);
    gl.bufferData(gl.UNIFORM_BUFFER, this.sceneData.byteLength, gl.DYNAMIC_DRAW);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.scene);
    this.built = false;
    this.depth = null;
    this.depthTarget = null;
    this.depthSize = 0;
    this.cast = null;
    this.land = this.makeLand();
    // Last, since it's the one that's waited for.
    this.ripple = noise(gl);
  }

  // The context came back empty. What the page still has is painted again, and the rest fetched.
  private async restore() {
    const old = this.land;
    this.nextLand = null;
    this.shelf.clear();
    this.shelved = 0;
    this.past.drop();
    const held = (n: Node) => {
      n.held = null;
      n.tile = null;
      n.got = false;
      n.into = 0;
      n.kids?.forEach(held);
    };
    this.roots.forEach(held);
    this.tally.tiles = this.tally.faces = 0;
    this.textures = null;
    if (this.gl.isContextLost()) return;
    this.build();
    this.land.takeFrom(old);
    this.lost = false;
    for (const layer of this.layers) layer.restore?.(this.gl);
    void this.dress();
    this.wake();
  }

  // Loading.

  // Whether the dimension has a roof, so that it's cut open to look into.
  private roofed(): boolean {
    return !this.dimensions[this.at].sky && this.dimensions[this.at].id !== "minecraft:the_end";
  }

  // Whether it's cut open now. It isn't for someone inside, who sees the roof over them.
  private cut(): boolean {
    return this.roofed() && !this.eyes;
  }

  private landOf(dimension: number): { path: (x: number, z: number) => string; level: number } {
    const { id } = this.dimensions[dimension];
    return {
      path: this.numbered ? (x, z) => `/overview/${dimension}/${x}/${z}${this.whenShown}` : (x, z) => `/overview/${x}/${z}`,
      level: id === "minecraft:the_nether" ? 32 : id === "minecraft:the_end" ? 40 : 62,
    };
  }

  private settle(dimension: number) {
    this.at = dimension;
    this.there = new Set(this.dimensions[dimension].regions.map((r) => keyOf(r[0], r[1])));
    this.bound(dimension);
  }

  // Leaves one dimension for another, while the screen is covered.
  private cross(to: number) {
    this.leaving = null;
    this.arriving = performance.now();
    this.past.drop();
    for (const kit of this.shelf.values()) this.scrap(kit);
    this.shelf.clear();
    this.shelved = 0;
    this.steady = null;
    for (const [key, n] of this.roots) {
      this.free(n);
      this.roots.delete(key);
    }
    this.byId.clear();
    this.arrived.length = 0;
    this.wants.length = 0;
    this.under = 0;
    this.busy.fill(0);
    this.settle(to);
    this.nextLand?.end();
    this.nextLand = null;
    const { path, level } = this.landOf(to);
    this.land.enter(path, level, this.roofed());
    this.cast = null;
  }

  private node(level: number, x: number, z: number): Node {
    const cell = 1 << level;
    return {
      level, x, z, cell, wide: TILE * cell, kids: null, held: null, tile: null, low: 0, top: 0, got: false, stale: false, tag: "", id: 0, worker: 0, tries: 0, again: 0, asked: 0, alone: false,
      split: false, into: 0, cover: new Float32Array(Math.max(4, cell * cell)), pieces: null, off: 0, across: 0, down: 0, sight: false,
      wanted: 0, aimed: 0, seen: 0, worth: 0, gain: 0, target: 0, leaf: false, root: null, among: 0, used: 0,
    };
  }

  /** The finest tile drawn at a place, given as a level 0 tile. */
  private nodeAt(tx: number, tz: number): Node | null {
    const best = this.bestAt(tx, tz);
    let n = this.roots.get(keyOf(tx >> LEVELS, tz >> LEVELS));
    for (let l = LEVELS; n && l > best; l--) n = n.kids?.find((k) => k.x === tx >> (l - 1) && k.z === tz >> (l - 1));
    return best < NOTHING && n?.held ? n : null;
  }

  // Lets go of all a node and its kids have.
  private free(n: Node) {
    if (n.id) this.stop(n);
    if (n.held) this.release(n);
    n.kids?.forEach((k) => this.free(k));
    n.kids = null;
  }

  private stop(n: Node) {
    if (this.lists.has(n)) {
      this.unsend(n);
      this.lists.drop(n);
      return;
    }
    if (n.worker >= 0) this.workers.post(n.worker, { stop: n.id });
    this.byId.delete(n.id);
    // One whose answer is already here is no longer under way.
    if (!this.arrived.some((m) => m.id === n.id)) {
      this.under = Math.max(0, this.under - 1);
      this.busy[n.worker] = Math.max(0, this.busy[n.worker] - 1);
    }
    n.id = 0;
  }

  private release(n: Node) {
    const kit = this.lift(n);
    if (kit) this.scrap(kit);
    n.got = false;
  }

  // Takes what a node shows off it, as it is.
  private lift(n: Node): Kit | null {
    if (!n.held || !n.tile) return null;
    const kit: Kit = { held: n.held, tile: n.tile, low: n.low, top: n.top };
    this.tally.tiles--;
    this.tally.faces -= n.held.faces;
    n.held = null;
    n.tile = null;
    n.into = 0;
    return kit;
  }

  private place(n: Node, kit: Kit, into: number) {
    n.held = kit.held;
    n.tile = kit.tile;
    n.low = kit.low;
    n.top = kit.top;
    n.into = into;
    n.used = performance.now();
    this.tally.tiles++;
    this.tally.faces += kit.held.faces;
  }

  private scrap(kit: Kit) {
    this.faces.drop(kit.held.kept);
    this.gl.deleteVertexArray(kit.held.curtains?.array ?? null);
    this.gl.deleteBuffer(kit.held.curtains?.corners ?? null);
  }

  // How far off each level gives way to the next coarser one, where on the screen aside: when its
  // cells get smaller than so many of the page's pixels, worked out from the window's height.
  private limits(): number[] {
    const first = this.reach * TILE * ((this.canvas.clientHeight || 900) / 900) * (this.eased > 4 ? 0.75 : 1);
    return [0, 1, 2, 3].map((l) => Math.min(first * 2 ** l, this.settings.end));
  }

  // How much further than its limit a level goes in the middle of the screen, and at its edges. When
  // room is short, the edges give way first and the middle last.
  private weights(): [number, number] {
    return [1.4 * this.strain ** 0.3, 0.8 * this.strain ** 1.4];
  }

  // How far off a tile counts as: less in the middle of the screen, where people look, and more
  // towards its edges. None counts as nearer than the middle does, so the middle is never coarser
  // than what's around it.
  private reckon(n: Node, s: Sight): number {
    const x = n.x * n.wide - s.eye[0];
    const z = n.z * n.wide - s.eye[2];
    const up = Math.max(0, s.eye[1] - s.middle[1]);
    n.off = Math.hypot(Math.max(0, x, -x - n.wide), up, Math.max(0, z, -z - n.wide));
    // Where on the screen the part of it nearest to the middle is.
    const px = clamp(s.middle[0] - s.eye[0], x, x + n.wide);
    const py = s.middle[1] - s.eye[1];
    const pz = clamp(s.middle[2] - s.eye[2], z, z + n.wide);
    const m = s.matrix;
    const w = m[3] * px + m[7] * py + m[11] * pz + m[15];
    n.across = w > 0.1 ? clamp((m[0] * px + m[4] * py + m[8] * pz + m[12]) / w, -2, 2) : 2;
    n.down = w > 0.1 ? clamp((m[1] * px + m[5] * py + m[9] * pz + m[13]) / w, -2, 2) : 2;
    const [middle, edge] = this.weights();
    const weight = mix(middle, edge, smooth(0.15, 1, Math.max(Math.abs(n.across), Math.abs(n.down))));
    return Math.max(n.off / weight, s.away / middle);
  }

  // How much of the picture a tile is: the pixels it covers, and how near it is to the middle, or to
  // where a wheel zooms in.
  private worth(n: Node, s: Sight): number {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const off = Math.max(n.off, 12);
    const wide = (n.wide * h) / (2 * Math.tan(this.field / 2) * off);
    const slope = clamp((s.eye[1] - s.middle[1]) / off, 0.12, 1);
    const pixels = Math.min(wide * wide * slope, w * h);
    const aside = Math.hypot(n.across - this.focus.x, n.down - this.focus.y);
    return pixels / (0.2 + aside * aside * 2);
  }

  private kidsOf(n: Node): Node[] {
    n.kids ??= [0, 1, 2, 3].map((i) => this.node(n.level - 1, n.x * 2 + (i & 1), n.z * 2 + (i >> 1)));
    return n.kids;
  }

  private inSightOf(s: Sight, n: Node): boolean {
    const grow = 12 + n.wide * 0.06;
    const x = n.x * n.wide - s.eye[0];
    const z = n.z * n.wide - s.eye[2];
    const [low, top] = this.heightsOf(n, s);
    return n.off < 48 || inView(s.matrix, x - grow, low - 12 - s.eye[1], z - grow, x + n.wide + grow, top + 12 - s.eye[1], z + n.wide + grow);
  }

  // How low and high a tile's ground goes: its own once it's in, or as the overview has it, or a guess
  // around what's looked at until that comes.
  private heightsOf(n: Node, s: Sight): [number, number] {
    if (n.held) return [n.low, n.top];
    const r = this.land.regions.get(keyOf((n.x * n.cell) >> LEVELS, (n.z * n.cell) >> LEVELS));
    if (!r) return [s.middle[1] - 60, s.middle[1] + 90];
    if (n.level === LEVELS) return [r.low, r.top];
    let low = Infinity;
    let top = -Infinity;
    this.eachPiece(n, (c) => {
      low = Math.min(low, r.lows[c]);
      top = Math.max(top, r.tops[c]);
    });
    return low <= top ? [low, top] : [r.low, r.top];
  }

  // Each region's coarsest tile that's near enough to be drawn, with whether its overview is here.
  private eachRoot(s: Sight, far: number, use: (n: Node, key: number) => void) {
    const rx = Math.floor(s.eye[0] / REGION);
    const rz = Math.floor(s.eye[2] / REGION);
    const around = Math.ceil((far * 1.45) / REGION) + 1;
    for (let z = rz - around; z <= rz + around; z++) {
      for (let x = rx - around; x <= rx + around; x++) {
        const key = keyOf(x, z);
        if (!this.there.has(key)) continue;
        let n = this.roots.get(key);
        if (!n) this.roots.set(key, (n = this.node(LEVELS, x, z)));
        n.seen = this.pass;
        use(n, key);
      }
    }
  }

  // Asks for the tiles a view needs, `share` of their worth. Where a level is still to come, a coarser
  // tile may be worth asking for first: it covers far more for one answer.
  private ask(s: Sight, share: number, limits: number[]) {
    const last = this.numbered ? LEVELS : 0;
    const now = performance.now();
    const found: Node[] = [];
    let slow = 0;
    this.eachRoot(s, limits[last], (root) => {
      const visit = (n: Node) => {
        const as = this.reckon(n, s);
        if (!this.inSightOf(s, n) || (n.level === last && as >= limits[last])) return;
        n.used = now;
        const split = n.level > 0 && as < limits[n.level - 1];
        if ((this.numbered || n.level === 0) && (!n.got || n.stale)) {
          n.root = root;
          n.leaf = !split;
          n.target = clamp(Math.ceil(Math.log2(as / limits[0])), 0, LEVELS);
          n.gain = this.gainOf(n);
          if (n.leaf && !n.got) slow += this.slowness(n.level) / AT_ONCE;
          if (n.leaf || n.got || n.gain > 0.3 || this.lists.has(n)) found.push(n);
        }
        if (!split) return;
        n.aimed = this.pass;
        this.kidsOf(n).forEach(visit);
      };
      visit(root);
    });
    for (const n of found) {
      // Coarse tiles first don't pay when all the right ones are here in a moment anyway. One of a list is on its
      // way by now though, and stopping it saves nothing.
      if (!n.leaf && !n.got && slow < SOON && !this.lists.has(n)) continue;
      const worth = (this.worth(n, s) * Math.max(n.gain, 0.03) * share) / this.slowness(n.level);
      if (n.wanted === this.pass) n.worth = Math.max(n.worth, worth);
      else {
        n.wanted = this.pass;
        n.worth = worth;
        this.wants.push(n);
      }
    }
  }

  // How long a tile of a level takes: as lately, or as long as nothing has come now, once that's longer
  // than the workers need to get going.
  private slowness(level: number): number {
    const since = this.under ? performance.now() - this.heard : 0;
    return since > PATIENCE ? Math.max(this.cost[level], Math.min(400, since)) : this.cost[level];
  }

  // How many levels sharper a tile would make its ground than what's drawn there or on its way, on
  // average. The land's picture counts as worse than the coarsest tile, for all it has standing on it.
  // A tile coarser than wanted is only for where there's nothing else: from there, it's straight to
  // the right level.
  private gainOf(n: Node): number {
    const { best, coming } = this.piecesOf(n.root!);
    const will = Math.max(0, n.level - n.target);
    let sum = 0;
    this.eachPiece(n, (c) => {
      // Its own answer that's on its way doesn't make it needless.
      const at = n.id ? best[c] : Math.min(best[c], coming[c]);
      if (at >= NOTHING) sum += Math.max(0, Math.max(1.5, 4.5 - n.target) - will);
      else if (n.leaf) sum += Math.max(0, at - n.target - will);
    });
    // A newer answer for one that's here is worth a little.
    return Math.max(sum / (n.cell * n.cell), n.got ? 0.2 : 0);
  }

  private piecesOf(root: Node) {
    root.pieces ??= { cover: new Float32Array(64), best: new Uint8Array(64).fill(NOTHING), coming: new Uint8Array(64).fill(NOTHING) };
    return root.pieces;
  }

  // The squares 64 blocks wide a tile covers, by their places among its region's 8 × 8.
  private eachPiece(n: Node, use: (c: number, i: number) => void) {
    const x0 = (n.x * n.cell) & 7;
    const z0 = (n.z * n.cell) & 7;
    for (let j = 0, i = 0; j < n.cell; j++) for (let k = 0; k < n.cell; k++, i++) use((z0 + j) * 8 + x0 + k, i);
  }

  // Works out what's drawn. Each square of 64 blocks goes to the finest tile that's in over it, and
  // what a tile that's fading in leaves goes to the next coarser one, and the last of it to the land.
  // They share the dither's pattern out between them, so every pixel is drawn by one of them and never by none.
  private plan(gone: number) {
    this.pass++;
    this.drawn.length = 0;
    this.wants.length = 0;
    this.fading = false;

    const limits = this.limits();
    const last = this.numbered ? LEVELS : 0;
    const step = gone / FADE;
    const now = performance.now();
    const here = this.sight;
    const next = this.ahead(gone);

    this.eachRoot(here, limits[last], (root, key) => {
      const closed = this.roofed() && !this.land.regions.has(key);
      const { cover, best, coming } = this.piecesOf(root);
      cover.fill(0);
      best.fill(NOTHING);
      coming.fill(NOTHING);
      // `aim` is whether something this fine is wanted here, and `done` whether what's wanted instead is in.
      const visit = (n: Node, aim: boolean, done: boolean) => {
        const as = this.reckon(n, here);
        const own = this.inSightOf(here, n);
        n.sight = own;
        // Only the coarsest level ends anywhere. A finer tile is there because the one over it is near.
        const inRange = n.level !== last || as < limits[n.level] * (n.held ? 1.1 : 1);
        // Finer ones the view is heading for are drawn as soon as they're in.
        n.split = aim && own && n.level > 0 && (as < limits[n.level - 1] * (n.split ? 1.06 : 1) || n.aimed >= this.pass - 1);
        if (n.split) this.kidsOf(n);
        const there = aim && !n.split ? !inRange || (n.held ? n.into === 1 : n.got) : done;
        if (n.kids) {
          for (const k of n.kids) visit(k, n.split, there);
          if (!n.split && n.aimed < this.pass - 1 && n.kids.every((k) => !k.held && !k.id && !k.kids)) n.kids = null;
        }
        if (n.id || (n.got && !n.held)) this.eachPiece(n, (c) => (coming[c] = Math.min(coming[c], n.level)));
        if (!n.held) return;

        let least = 1;
        let most = 0;
        this.eachPiece(n, (c, i) => {
          n.cover[i] = cover[c];
          least = Math.min(least, cover[c]);
          most = Math.max(most, cover[c]);
        });
        // Under a roof nothing's shown before it's known where to cut it open.
        const goal = closed ? 0 : aim ? Number(inRange) : done && own ? 0 : 1;
        // What can't be seen, under finer ones or out of view, changes at once.
        if (least >= 1 || !own) n.into = goal;
        else if (n.into !== goal) {
          n.into = clamp(n.into + (goal ? step : -step), 0, 1);
          this.fading = true;
        }
        if (least < n.into) {
          this.drawn.push({ node: n, whole: n.into === 1 && most === 0, bare: most === 0, edges: 0 });
          if (own) n.used = now;
        }
        if (n.into > 0) this.eachPiece(n, (c) => {
          if (n.into >= 0.5) best[c] = Math.min(best[c], n.level);
          cover[c] = Math.max(cover[c], n.into);
        });
      };
      visit(root, true, true);
      this.land.regions.get(key)?.shown.set(cover);
    });
    // On the way somewhere, what's in view now matters less than what will be.
    if (next) this.ask(next, 1, limits);
    this.ask(here, next ? 0.25 : 1, limits);
    for (const [key, n] of this.roots) {
      if (n.seen === this.pass) continue;
      this.land.regions.get(key)?.shown.fill(0);
      this.free(n);
      this.roots.delete(key);
    }

    for (const d of this.drawn) {
      const { node: n } = d;
      if (!n.held!.curtains) continue;
      if (!d.whole) {
        d.edges = 63;
        continue;
      }
      d.edges = 32;
      const [x0, z0] = [n.x * n.cell, n.z * n.cell];
      for (let i = 0; i < n.cell; i++) {
        if (this.bestAt(x0 + i, z0 - 1) !== n.level) d.edges |= 1;
        if (this.bestAt(x0 + i, z0 + n.cell) !== n.level) d.edges |= 2;
        if (this.bestAt(x0 - 1, z0 + i) !== n.level) d.edges |= 4;
        if (this.bestAt(x0 + n.cell, z0 + i) !== n.level) d.edges |= 8;
      }
    }
  }

  /** The finest level drawn on a square of 64 blocks, or `NOTHING`. */
  private bestAt(tx: number, tz: number): number {
    return this.roots.get(keyOf(tx >> LEVELS, tz >> LEVELS))?.pieces?.best[(tz & 7) * 8 + (tx & 7)] ?? NOTHING;
  }

  // Where the view will be in a moment, by where it's told to go and how fast that moves, or nothing
  // when it's as good as there.
  private ahead(gone: number): Sight | null {
    const { goal: g, view: v, last: l, speed: s } = this;
    if (gone > 0) {
      const ease = 1 - Math.exp(-gone / 60);
      const now = [(g.x - l.x) / gone, (g.z - l.z) / gone, Math.log(g.far / l.far) / gone, (g.turn - l.turn) / gone, (g.tilt - l.tilt) / gone];
      for (let i = 0; i < 5; i++) s[i] = mix(s[i], now[i], ease);
      Object.assign(l, g);
    }
    const to: View = {
      x: clamp(g.x + s[0] * AHEAD, this.bounds[0], this.bounds[2]),
      y: g.y,
      z: clamp(g.z + s[1] * AHEAD, this.bounds[1], this.bounds[3]),
      far: clamp(g.far * Math.exp(clamp(s[2] * AHEAD, -1.2, 1.2)), NEAREST, FARTHEST),
      turn: g.turn + clamp(s[3] * AHEAD, -0.8, 0.8),
      tilt: clamp(g.tilt + s[4] * AHEAD, this.eyes ? -STEEPEST : 0.12, STEEPEST),
    };
    const near = Math.hypot(to.x - v.x, to.z - v.z) < v.far * 0.03 && Math.abs(Math.log(to.far / v.far)) < 0.04 && Math.abs(to.turn - v.turn) < 0.04 && Math.abs(to.tilt - v.tilt) < 0.04;
    return near ? null : this.camera(to);
  }

  // Asks for what's wanted, first what does the most for the picture, stops what isn't wanted any
  // more, and lets go of what hasn't been of use for a while, or sooner when room runs out.
  private load(now: number) {
    for (const n of this.byId.values()) if (n.wanted !== this.pass) this.stop(n);
    const { wants } = this;
    wants.sort((a, b) => b.worth - a.worth);
    let missing = 0;
    for (const n of wants) if (!n.id && !n.got) missing++;
    this.send();
    this.tidy(now);
    this.tally.waiting = missing + this.byId.size;
    if (!this.tally.ready && !this.tally.waiting && !this.arrived.length && this.land.regions.size) this.tally.ready = performance.now();
  }

  // Takes back that a tile in a list was asked for.
  private unsend(n: Node) {
    this.byId.delete(n.id);
    n.id = 0;
    n.stale = n.got;
    this.under = Math.max(0, this.under - 1);
  }

  // Sends for as many tiles as should be under way: few when each takes long, so what's asked for next
  // goes by what's in view by then, and many when they come at once. They're asked for in lists, the most
  // important first, and one by one where a list doesn't come through or the browser keeps nothing of it.
  private send() {
    if (!this.keep.settled) return;
    const now = performance.now();
    const first = this.land.waiting > 0 && this.land.regions.size < LAND_FIRST && now - Math.max(this.opened, this.arriving) < LAND_BY;
    const most = first ? Math.min(this.most, MEANWHILE) : this.most;
    const listed = this.numbered && !this.moment && this.keep.works && !this.lists.closed(now);
    const later = this.lists.full || (this.lists.count > 0 && this.under > most * (1 - ENOUGH_FREE));
    const list: { one: Node; place: Place }[] = [];
    for (const n of this.wants) {
      if (this.under >= most || list.length >= LIST) break;
      if (n.id || now < n.again || (n.got && !n.stale)) continue;
      const alone = !listed || n.alone;
      if (!alone && later) continue;
      // One asked for a moment ago may already do most of what this one would.
      if (this.gainOf(n) < n.gain * 0.6) continue;
      const { coming } = this.piecesOf(n.root!);
      this.eachPiece(n, (c) => (coming[c] = Math.min(coming[c], n.level)));
      if (!this.under) this.heard = now;
      n.among = ++this.under;
      n.id = this.nextId++;
      n.stale = false;
      n.asked = alone ? 0 : now;
      this.byId.set(n.id, n);
      if (!alone) {
        n.worker = -1;
        const { level, x, z } = n;
        list.push({ one: n, place: { level, x, z, tag: this.versionOf(n) ?? this.keep.tag(keepName(this.at, level, x, z)) } });
        continue;
      }
      this.hire(n);
      const path = !this.numbered ? undefined : `/tile/${this.at}/${n.level === 0 ? "" : `${n.level}/`}${n.x}/${n.z}${this.whenShown}`;
      // The browser keeps today's by itself, and knows what it has. Another moment has another address.
      const tag = this.moment ? this.versionAt(n.level, n.x, n.z) : undefined;
      this.workers.post(n.worker, { id: n.id, x: n.x, z: n.z, path, level: n.level, tag });
    }
    if (list.length) this.lists.ask(list);
  }

  // The worker with the least to do.
  private idlest(): number {
    return this.busy.indexOf(Math.min(...this.busy));
  }

  // Gives a tile to it.
  private hire(n: Node) {
    n.worker = this.idlest();
    this.busy[n.worker]++;
  }

  // One tile of a list is here.
  private came(n: Node, r: TileRecord) {
    const { id, level, x, z } = n;
    this.heard = performance.now();
    if (r.status >= 500) {
      // The game is halfway through saving it. By itself, it's asked for until it's done.
      this.unsend(n);
      n.alone = true;
      n.again = performance.now() + spread(1000);
      this.wake();
      return;
    }
    if (r.status !== 200 && r.status !== 204 && r.status !== 304) {
      this.hear({ id, failed: `the server answered ${r.status}` });
      return;
    }
    this.timed(n, this.heard - n.asked);
    if (r.status === 204) {
      this.hear({ id });
      return;
    }
    if (r.status === 304 && this.versionOf(n) === r.tag) {
      this.hear({ id, same: true, tag: n.tag });
      return;
    }
    const name = keepName(this.at, level, x, z);
    this.hire(n);
    if (r.status === 304) {
      this.keep.touch(name);
      this.workers.post(n.worker, { id, x, z, level, name, tag: r.tag });
    } else this.workers.post(n.worker, { id, x, z, level, packed: r.body.buffer, name, tag: r.tag }, [r.body.buffer]);
  }

  // An answer from a worker. The next one is sent for at once, and this one waits for a frame.
  private hear(m: FromWorker) {
    if (this.past.hear(m.id, m)) return;
    if (m.put) {
      this.keep.put(m.put);
      return;
    }
    const n = this.byId.get(m.id);
    if (n) {
      this.under = Math.max(0, this.under - 1);
      if (n.worker >= 0) this.busy[n.worker] = Math.max(0, this.busy[n.worker] - 1);
      // By the worker's own clock, since frames may be far apart. One of a list has been timed as it came.
      if (!m.failed && !n.asked) this.timed(n, m.took ? m.took.fetch : performance.now() - this.heard);
      this.heard = performance.now();
      if (m.gone) {
        // The browser has thrown it away since. The next time it's asked for as new.
        this.keep.forget(keepName(this.at, n.level, n.x, n.z));
        this.byId.delete(n.id);
        n.id = 0;
        n.stale = n.got;
        this.send();
        this.wake();
        return;
      }
    }
    this.arrived.push(m);
    this.send();
    this.wake();
  }

  // Learns from how long a tile took to come.
  private timed(n: Node, took: number) {
    this.pace(n.level, took);
    this.cost[n.level] = mix(this.cost[n.level], clamp((took * AT_ONCE) / Math.max(AT_ONCE, n.among), 1, 5000), 0.2);
  }

  // Finds how many tiles to have under way, whatever the server and the way to it are like. While more
  // at once doesn't make each take longer, there may be more. Once it does, they only wait in line.
  private pace(level: number, took: number) {
    const last = this.lately[level];
    last.push(took);
    if (last.length > 24) last.shift();
    if (last.length < 3) {
      this.most = Math.min(MOST, this.most + 1);
      return;
    }
    // What it takes with nobody in front, by the quicker of the last ones.
    const sorted = [...last].sort((a, b) => a - b);
    const alone = Math.max(1, sorted[sorted.length >> 2]);
    const inLine = this.under * (1 - Math.min(1, alone / Math.max(alone, took)));
    if (inLine < 3) this.most = Math.min(MOST, this.most + 1);
    else if (inLine > 6) this.most = Math.max(AT_ONCE + 1, this.most - 1);
  }

  // Lets go of what hasn't been of use for a while, or sooner when room runs out.
  private tidy(now: number) {
    if (now - this.loadedAt < 100) return;
    this.loadedAt = now;
    const idle: Node[] = [];
    let bytes = 0;
    const walk = (n: Node) => {
      if (n.held) {
        bytes += n.held.bytes;
        if (now - n.used > 400) idle.push(n);
      }
      n.kids?.forEach(walk);
    };
    this.roots.forEach(walk);
    bytes += this.shelved;
    const room = this.settings.room * 1048576;
    idle.sort((a, b) => a.used - b.used);
    for (const n of idle) {
      // Coarse ones cost little, and are there at once when the view comes back.
      if (bytes < room && now - n.used < (n.level > 1 ? 90000 : 20000)) continue;
      bytes -= n.held!.bytes;
      this.release(n);
    }
    if (bytes > room) this.strain = Math.max(0.2, this.strain * 0.97);
    else if (bytes < room * 0.8 && this.strain < 1) this.strain = Math.min(1, this.strain * 1.03);

    this.tally.blocks = bytes / 1048576;
  }

  private take(m: FromWorker) {
    const n = this.byId.get(m.id);
    this.byId.delete(m.id);
    if (!n || n.id !== m.id) return;
    n.id = 0;
    if (m.failed && /answered 429/.test(m.failed)) {
      // The server has enough to do for us already. That's no failure, only too many at once.
      this.most = Math.max(AT_ONCE + 1, this.most >> 1);
      n.stale = n.got;
      n.again = performance.now() + 600;
      return;
    }
    if (m.failed) {
      if (!n.tries++) this.tally.failed++;
      n.stale = n.got;
      n.again = performance.now() + pauseBefore(n.tries);
      // One line for a server that's gone, not one for each tile.
      if (n.tries === 1 && !this.tally.away) console.warn(`Tile ${n.x}, ${n.z} at level ${n.level}: ${m.failed}`);
      this.tally.away = !/answered/.test(m.failed);
      return;

    }
    if (n.tries) this.tally.failed--;
    n.tries = 0;
    n.alone = false;
    if (this.tally.away) {
      // The server is back, so what failed meanwhile needn't wait its turn.
      this.tally.away = false;
      const again = (k: Node) => {
        k.again = 0;
        k.kids?.forEach(again);
      };
      this.roots.forEach(again);
    }
    if (m.same) {
      // It looks as it did. What's off the screen is on the shelf, or has to be sent after all.
      const kit = n.held ? null : this.takeDown(shelfKey(n.level, n.x, n.z, n.tag));
      if (kit) this.place(n, kit, 0);
      n.got = n.held !== null || n.tag === NOTHING_THERE;
      if (!n.got) n.tag = "";
      return;
    }
    const { into } = n;
    this.putAway(n);
    n.got = true;
    n.tag = m.tag ?? (m.tile ? "" : NOTHING_THERE);
    const kit = this.made(this.node(n.level, n.x, n.z), m);
    // One that takes an older one's place is in at once. The rest fade in.
    if (kit) this.place(n, kit, into);
  }

  // Puts a tile on the graphics card, for a node that's only there to say which it is.
  private made(n: Node, m: FromWorker): Kit | null {
    if (!m.tile || !m.faces || !m.starts) return null;
    n.tile = readTile(m.tile);
    n.low = n.tile.floor + (m.low ?? 0) * n.cell - n.cell;
    n.top = n.tile.floor + (m.top ?? 0) * n.cell + 1;
    const kept = this.faces.put({ faces: m.faces, starts: m.starts });
    const held: Held = { kept, serial: ++this.shapes, faces: kept.faces, bytes: kept.bytes, solid: this.solidGround(n), curtains: null };
    this.hang(n, held);
    if (m.took) {
      const share = this.tally.server === 0 ? 1 : 0.06;
      if (m.took.server) this.tally.server = mix(this.tally.server, m.took.server, share);
      this.tally.mesh = mix(this.tally.mesh, m.took.mesh, share);
      this.tally.sent += m.took.sent;
    }
    return { held, tile: n.tile, low: n.low, top: n.top };
  }

  // How high a tile's ground stands with nothing hollow in it, which hides what's behind it. A part with
  // an arch, a cave's mouth or something floating anywhere in it counts for nothing.
  private solidGround(n: Node): Float32Array {
    const t = n.tile!;
    const { flags } = this.blocks!;
    const tops = new Int16Array(TILE * TILE).fill(-1);
    for (let y = 0; y < t.high; y++) {
      for (let b = t.rows[y]; b < t.rows[y + 1]; b++) {
        if (tops[t.spots[b]] === -2 || !(flags[t.palette[t.kinds[b]]] & SOLID)) continue;
        if (t.masks[b] & 1) tops[t.spots[b]] = -2;
        else if (t.masks[b] & 2) tops[t.spots[b]] = y;
      }
    }
    const out = new Float32Array(16).fill(Infinity);
    for (let i = 0; i < tops.length; i++) {
      const part = (i >> 10) * 4 + ((i & 63) >> 4);
      // A coarse cell is drawn up to half its height lower, so only its foot is sure.
      out[part] = Math.min(out[part], tops[i] < 0 ? -Infinity : t.floor + (tops[i] + (n.level ? 0 : 1)) * n.cell - n.cell / 2);
    }
    return out;
  }

  // Makes a tile's curtains: under the top of each block along its borders whose side is covered, and
  // along those of the squares of 64 blocks in it, which finer tiles may take the place of one by one.
  // The last are along chunks in it that nobody has been to yet, and are always drawn.
  private hang(n: Node, held: Held) {
    const t = n.tile!;
    const deep = n.level ? n.cell * 3 : 4;
    const sides: number[][] = [[], [], [], [], [], []];
    const wide = TILE / n.cell;
    // Which chunks have anything in them.
    const chunk = 16 / n.cell;
    const across = TILE / chunk;
    const there = new Uint8Array(across * across);
    for (const spot of t.spots) there[Math.floor((spot >> 6) / chunk) * across + Math.floor((spot & (TILE - 1)) / chunk)] = 1;
    const { flags } = this.blocks!;
    const last = TILE - 1;
    for (let y = 0; y < t.high; y++) {
      for (let b = t.rows[y]; b < t.rows[y + 1]; b++) {
        const spot = t.spots[b];
        const x = spot & last;
        const z = spot >> 6;
        const ends = [z % wide === 0, z % wide === wide - 1, x % wide === 0, x % wide === wide - 1];
        const outer = [z === 0, z === last, x === 0, x === last];
        const at = Math.floor(z / chunk) * across + Math.floor(x / chunk);
        const rim = [
          !outer[0] && z % chunk === 0 && !there[at - across], !outer[1] && z % chunk === chunk - 1 && !there[at + across],
          !outer[2] && x % chunk === 0 && !there[at - 1], !outer[3] && x % chunk === chunk - 1 && !there[at + 1],
        ];
        if (!ends.some(Boolean) && !rim.some(Boolean)) continue;
        const mask = t.masks[b];
        const kind = flags[t.palette[t.kinds[b]]];
        const water = kind & FLUID && !(kind & SOLID);
        if (!(mask & 2) || (n.level === 0 && !water && !(kind & SOLID))) continue;
        if (water) {
          // Water lies level across the border, so this only closes the pinpricks along it.
        }
        for (let s = 0; s < 4; s++) {
          if (!(ends[s] || rim[s]) || (!water && mask & (4 << s))) continue;
          // Its corners along the side, from the left as seen from outside, then up.
          const [ax, az, bx, bz] = s === 0 ? [x + 1, z, x, z] : s === 1 ? [x, z + 1, x + 1, z + 1] : s === 2 ? [x, z, x, z + 1] : [x + 1, z + 1, x + 1, z];
          const [top, down, d] = water ? [y, 2, s + 18] : [y + 1, outer[s] ? deep : Math.min(deep, 12), s + 2];
          sides[outer[s] ? s : rim[s] ? 5 : 4].push(ax, top, az, down, d, bx, top, bz, down, d, bx, top, bz, 0, d, ax, top, az, 0, d);
        }
      }
    }
    const from = [0];
    for (const s of sides) from.push(from[from.length - 1] + s.length / 20);
    if (!from[6]) return;
    const { gl } = this;
    const data = Int16Array.from(sides.flat());
    const c = { array: gl.createVertexArray()!, corners: gl.createBuffer()!, from };
    this.index(from[6]);
    gl.bindVertexArray(c.array);
    gl.bindBuffer(gl.ARRAY_BUFFER, c.corners);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexes);
    gl.enableVertexAttribArray(0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(0, 4, gl.SHORT, false, 10, 0);
    gl.vertexAttribPointer(1, 1, gl.SHORT, false, 10, 8);
    gl.bindVertexArray(null);
    held.curtains = c;
    held.bytes += data.byteLength;
  }

  // Whether any of the mist may lie over a tile. Somebody has been where there are blocks, so none does
  // while the region's overview, which says where they haven't, is still to come.
  private mistOver(n: Node): boolean {
    const r = this.land.regions.get(keyOf((n.x * n.cell) >> LEVELS, (n.z * n.cell) >> LEVELS));
    let any = false;
    if (r) this.eachPiece(n, (c) => (any ||= r.misty[c] === 1));
    return any;
  }

  // The regions around the eye that have blocks drawn and no overview yet, a bit for each of 32 × 32.
  // The mist at the height of the sea is left out there, or it would show through shallow water.
  private tellTiled(p: Program) {
    const rows = new Uint32Array(32);
    const [x0, z0] = [Math.floor(this.eye[0] / REGION) - 16, Math.floor(this.eye[2] / REGION) - 16];
    for (const [key, n] of this.roots) {
      const [x, z] = [n.x - x0, n.z - z0];
      if (x < 0 || z < 0 || x > 31 || z > 31 || this.land.regions.has(key) || !n.pieces?.cover.some((c) => c > 0)) continue;
      rows[z] |= 1 << x;
    }
    this.gl.uniform1uiv(p.at.uTiled, rows);
    this.gl.uniform2f(p.at.uFirst, x0 * REGION - this.eye[0], z0 * REGION - this.eye[2]);
  }

  private drawCurtains(list: Drawn[]) {
    const { gl } = this;
    const p = this.programs.curtain;
    let used = false;
    for (const { node: n, whole, edges } of list) {
      const c = n.held!.curtains;
      if (!c || !edges) continue;
      if (!used) {
        gl.useProgram(p.program);
        gl.uniform2f(p.at.uLevels, this.sea(), this.eye[1]);
        gl.uniform1f(p.at.uDark, this.isUnder() && !this.roofed() ? 1 : 0);
        used = true;
      }
      gl.bindVertexArray(c.array);
      gl.uniform3f(p.at.uOrigin, n.x * n.wide - this.eye[0], n.tile!.floor - this.eye[1], n.z * n.wide - this.eye[2]);
      gl.uniform1f(p.at.uCell, n.cell);
      this.tellShare(p, n, whole);
      gl.uniform1f(p.at.uNearEdge, this.mistOver(n) ? 1 : 0);
      for (let s = 0; s < 6; s++) {
        const count = c.from[s + 1] - c.from[s];
        if (edges & (1 << s) && count) gl.drawElements(gl.TRIANGLES, count * 6, gl.UNSIGNED_INT, c.from[s] * 24);
      }
    }
  }

  // Says which part of a tile is its own to draw: how far it's in, and how far finer ones are over it.
  private tellShare(p: Program, n: Node, whole: boolean) {
    this.gl.uniform1f(p.at.uInto, n.into);
    this.gl.uniform4fv(p.at.uUnder, whole ? NONE_OVER : n.cover);
  }

  private sea(): number {
    return this.dimensions[this.at].id === "minecraft:overworld" ? SEA : -9999;
  }

  // Two triangles for each face, in one list for every tile.
  private index(faces: number) {
    if (faces <= this.indexed) return;
    const n = Math.max(faces, Math.ceil(this.indexed * 1.5), 32768);
    const out = new Uint32Array(n * 6);
    for (let i = 0, a = 0; i < out.length; i += 6, a += 4) {
      out[i] = out[i + 3] = a;
      out[i + 1] = a + 1;
      out[i + 2] = out[i + 4] = a + 2;
      out[i + 5] = a + 3;
    }
    this.gl.bindVertexArray(null);
    this.gl.bindBuffer(this.gl.ELEMENT_ARRAY_BUFFER, this.indexes);
    this.gl.bufferData(this.gl.ELEMENT_ARRAY_BUFFER, out, this.gl.STATIC_DRAW);
    this.indexed = n;
  }

  // Drawing.

  private frame(now: number) {
    if (this.lost || this.gl.isContextLost()) return;
    clearTimeout(this.timer);
    const start = performance.now();
    const since = now - this.lastFrame;
    const gone = clamp(since, 0, 100);
    this.lastFrame = now;
    if (this.followed) {
      this.tally.frame = mix(this.tally.frame, gone, 0.05);
      // Without a clock, frames that follow each other very slowly are all there is to go by.
      if (!this.clock && since < 400 && !this.arrived.length) this.judge(since * 0.5, start);
    }
    this.readClock(start);

    if (this.leaving && now - this.leaving.from > 200) this.cross(this.leaving.to);
    if (now > this.focus.until) this.focus.x = this.focus.y = 0;
    const moving = this.walker && !this.leaving ? this.follow(gone) : this.move(gone);
    this.aim(this.leaving?.view ?? this.view);
    if (this.nextLook && this.isReady(this.nextLook)) {
      this.looks = this.nextLook;
      this.nextLook = null;
      if (!this.looks.passes.length && !this.looks.traced) this.darkroom.leave("page");
      if (!this.looks.traced) this.tracer?.leave("page");
    }
    // As many tiles as fit in a part of the frame: a small one while the view moves, so it stays smooth.
    const until = performance.now() + (moving ? 5 : 14);
    while (this.textures && this.arrived.length && performance.now() < until) this.take(this.arrived.shift()!);
    if (!this.leaving) this.past.work(until);
    const light = this.light();
    if (!this.leaving) {
      this.land.want(now, this.view.x, this.view.z, this.view.far, this.dimensions[this.at].regions);
      this.plan(gone);
      this.load(now);
    }
    const shade = this.shadowed && light.hasSun ? light.toSun : null;
    this.land.work(gone, this.view.x, this.view.z, shade);
    // A region that has just come in must know at once where blocks are drawn, or it's drawn over them.
    for (const [key, n] of this.roots) if (n.pieces) this.land.regions.get(key)?.shown.set(n.pieces.cover);
    if (this.nextLand) {
      // With all the time there is, so its mist has lifted before it's shown.
      this.nextLand.work(1e6, this.view.x, this.view.z, shade);

      if (!this.nextLand.busy) {
        this.land.end();
        this.land = this.nextLand;
        this.nextLand = null;
        this.plan(0);
      }
    }
    let alive = false;
    for (const layer of this.layers) alive = layer.update(this, now) || alive;
    // Nothing is drawn until the shaders are compiled, which the browser does meanwhile.
    this.built ||= this.ripple.ready && this.land.ready && Object.values(this.programs).every((p) => p.ready);
    if (this.built) {
      this.draw(now, light, alive);
      if (this.land.regions.size) this.showed();
    }
    this.tally.drawn++;
    this.tally.work = mix(this.tally.work, performance.now() - start, 0.1);
    this.onframe?.();

    // Another frame at once while something moves, one now and then for water, or none at all.
    const veiled = this.leaving !== null || now - this.arriving < 400;
    const gathers = this.looks.traced === true && (this.tracer?.busy("page") ?? true);
    const busy = this.castLater || !this.built || this.nextLook !== null || gathers || moving || alive || veiled || this.fading || (this.textures !== null && this.arrived.length > 0) || this.land.busy || this.past.stirs || this.nextLand !== null || (shade !== null && this.land.left > 0);
    this.followed = busy;
    if (busy) this.wake();
    else {
      if (this.isClose()) void this.enliven();
      this.due = performance.now() + this.pause(now);
      this.rest();
    }
  }

  // How long to wait before the next look at whether there's anything to draw.
  private pause(now: number): number {
    let wait = 60000;
    if (this.ripples()) wait = 1000 / this.settings.ripples;
    if (this.looks.moves && !still.matches) wait = 1000 / Math.max(this.looks.style?.wind ? 30 : 20, this.settings.ripples);
    if (this.strain < 1) wait = Math.min(wait, 500);
    if (this.tally.waiting || this.land.waiting) wait = Math.min(wait, 80);
    let again = this.land.again;
    for (const n of this.wants) if (n.again > now) again = Math.min(again, n.again);
    if (again < Infinity) wait = Math.min(wait, Math.max(50, again - now));
    return wait;
  }

  // Waits for the next frame that's due. Layers are asked now and then whether something in them has
  // moved, which costs next to nothing, and only then is anything drawn sooner.
  private rest() {
    if (document.hidden) return;
    const now = performance.now();
    if (now > this.due - 3 || this.layers.map((l) => l.update(this, now)).includes(true)) {
      this.wake();
      return;
    }
    this.timer = window.setTimeout(() => this.rest(), Math.min(this.due - now, this.layers.length ? 100 : Infinity));
  }

  // Whether the view is so close that what moves in a block can be seen, and may.
  private isClose(): boolean {
    return !still.matches && this.view.far <= 260;
  }

  // Whether something moves close enough for it to show: water, or a texture with frames, such as
  // lava's, a fire's or a portal's.
  private ripples(): boolean {
    if (!this.isClose()) return false;
    return this.drawn.some(({ node }) => node.level === 0 && node.sight && node.off < 160 && (node.held!.kept.clear || this.stirs(node)));
  }

  // Whether any block a tile shows has a texture that moves. Worked out once for each state.
  private stirs(n: Node): boolean {
    const { movers, blocks } = this;
    const held = n.held!;
    if (!movers || !blocks || !n.tile) return false;
    held.stirs ??= n.tile.palette.some((id) => {
      let moves = this.stirring.get(id);
      if (moves === undefined) {
        moves = blocks.get(id).name === "minecraft:lava" || blocks.bake(id).some((quads) => quads.some((q) => movers.has(q.layer)));
        this.stirring.set(id, moves);
      }
      return moves;
    });
    return held.stirs;
  }

  private readClock(now: number) {
    const { gl, clock } = this;
    if (!clock) return;
    const off = gl.getParameter(clock.GPU_DISJOINT_EXT);
    while (this.timing.length && gl.getQueryParameter(this.timing[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = this.timing.shift()!;
      const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
      gl.deleteQuery(q);
      if (off || ms <= 0) continue;
      this.tally.gpu = this.tally.gpu ? mix(this.tally.gpu, ms, 0.1) : ms;
      this.judge(ms, now);
    }
  }

  // Makes the picture cheaper when the graphics card needs too long for it, and finer again when it
  // has time to spare. What else the computer is busy with doesn't count, and neither does it once
  // the page has picked a quality itself.
  private judge(ms: number, now: number) {
    if (this.picked) return;
    this.times.push(ms);
    if (this.times.length < 40) return;
    // The clock runs on while the card works for others, so only its fastest frames say what this
    // picture costs. They're slow on a slow card, and not on a busy one.
    const quick = this.times.sort((a, b) => a - b)[4];
    this.times.length = 0;
    this.heavy = quick > 21 ? this.heavy + 1 : 0;
    const since = now - this.changedAt;
    const i = ORDER.indexOf(this.chosen);
    if (this.heavy > (this.eased < 4 ? 1 : 8) && since > 2000) {
      // Too much soon after climbing back means that was too soon.
      if (this.climbed && since < 10000) this.patience = Math.min(180000, this.patience * 2);
      this.climbed = false;
      if (this.eased < 5) this.eased++;
      else if (i > 0) {
        this.eased = 2;
        this.choose(ORDER[i - 1]);
      } else return;
      this.heavy = 0;
    } else if (quick < 11 && since > this.patience) {
      this.climbed = true;
      if (this.eased > 0) this.eased--;
      else if (i < ORDER.indexOf(this.fit) && quick < 7) {
        this.eased = 4;
        this.choose(ORDER[i + 1]);
      } else return;
    } else return;
    this.changedAt = now;
    this.cast = null;
    this.wake();
  }

  // Goes along with who walks about. After a rest the time since the last frame says nothing.
  private follow(gone: number): boolean {
    const { eyes, moved } = this.walker!(this.followed ? gone : Math.min(gone, 17));
    // They may have gone back up just now.
    if (!this.walker) return true;
    this.eyes = eyes;
    const [x, y, z] = eyes.at;
    this.view = { x, y, z, far: STROLL, turn: eyes.turn, tilt: eyes.tilt };
    this.goal = { ...this.view };
    this.least = 0;
    this.unsettled = false;
    return moved;
  }

  /** Has the map looked at from a view again, once nobody walks about any more. */
  comeBack(v: View) {
    this.walker = null;
    this.eyes = null;
    this.jump(v);
    Object.assign(this.last, this.goal);
  }

  private move(gone: number): boolean {
    this.eyes = null;
    const ease = 1 - Math.exp(-gone / 70);
    const v = this.view;
    const g = this.goal;
    // The middle follows the land, so coming closer ends at the ground.
    const led = this.leaving ? null : (this.leader?.() ?? null);
    if (led) {
      [g.x, , g.z] = led;
      this.keepInside();
    }
    const h = this.leaving ? null : led ? led[1] - 1 : this.ground(g.x, g.z);
    // While the days go by, what's built right in the middle doesn't lift the view.
    const stays = this.leafs && this.steady !== null && this.steady.x === g.x && this.steady.z === g.z;
    if (h !== null) this.steady = { x: g.x, z: g.z };
    if (h !== null && !stays) {
      g.y = h + 1;
      if (this.unsettled) v.y = g.y;
      this.unsettled = false;
    }
    const near = v.far * 0.0004;
    const moving = Math.abs(g.x - v.x) > near || Math.abs(g.z - v.z) > near || Math.abs(g.y - v.y) > near
      || Math.abs(g.far / v.far - 1) > 0.0005 || Math.abs(g.turn - v.turn) > 0.0003 || Math.abs(g.tilt - v.tilt) > 0.0003;
    // The eye goes up over the rock around a room as evenly as everything else.
    const least = this.roofed() ? this.overRock(v) : 0;
    const tips = Math.abs(least - this.least) > 0.0005 && Math.max(least, this.least) > v.tilt;
    this.least = tips ? mix(this.least, least, 1 - Math.exp(-gone / 200)) : least;
    if (!moving) {
      Object.assign(v, g);
      return tips;
    }
    v.x = mix(v.x, g.x, ease);
    v.z = mix(v.z, g.z, ease);
    v.y = mix(v.y, g.y, 1 - Math.exp(-gone / 260));
    v.far = Math.exp(mix(Math.log(v.far), Math.log(g.far), ease));
    v.turn = mix(v.turn, g.turn, ease);
    v.tilt = mix(v.tilt, g.tilt, ease);
    return true;
  }

  // How steeply to look at a room under a roof at least, to see over the rock around it.
  private overRock(v: View): number {
    const flat = v.far * Math.cos(v.tilt);
    let slope = 0;
    for (let part = 0.25; part <= 1; part += 0.125) {
      const off = flat * part;
      const h = this.land.rockAt(v.x - Math.sin(v.turn) * off, v.z + Math.cos(v.turn) * off);
      if (Number.isFinite(h)) slope = Math.max(slope, (h + 3 - v.y) / off);
    }
    return Math.min(STEEPEST, Math.atan(slope));
  }

  // Where the eye is for a view, and what it sees from there.
  private camera(v: View, eyes = this.eyes): Sight {
    const wide = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight) || 1;
    if (eyes) {
      const c = Math.cos(v.tilt);
      const forward: Vec3 = [Math.sin(v.turn) * c, -Math.sin(v.tilt), -Math.cos(v.turn) * c];
      const right: Vec3 = [Math.cos(v.turn), 0, Math.sin(v.turn)];
      const eye: Vec3 = [v.x, v.y, v.z];
      const matrix = multiply(perspective(eyes.field, wide, eyes.near, this.haze()[1] * 1.3 + 200), looking(forward, right));
      // What's looked at is a bit ahead and at their feet, so the ground before them is the finest.
      return { forward, right, eye, matrix, middle: [v.x + Math.sin(v.turn) * 8, v.y - 1.6, v.z - Math.cos(v.turn) * 8], away: 8 };
    }
    const tilt = this.roofed() ? Math.max(v.tilt, this.least) : v.tilt;
    const c = Math.cos(tilt);
    const forward: Vec3 = [Math.sin(v.turn) * c, -Math.sin(tilt), -Math.cos(v.turn) * c];
    const right: Vec3 = [Math.cos(v.turn), 0, Math.sin(v.turn)];
    const eye: Vec3 = [v.x - forward[0] * v.far, v.y - forward[1] * v.far, v.z - forward[2] * v.far];
    let under = this.ground(eye[0], eye[2]);
    // Under a roof it also stays over where the world is cut open, or it'd be in the rock and look out of it.
    if (under !== null && this.roofed()) under = Math.max(under, this.land.rockAt(eye[0], eye[2]) + 1);
    if (under !== null) eye[1] = Math.max(eye[1], under + 2.5);
    const near = clamp(Math.min(v.far * 0.05, (eye[1] - (under ?? v.y)) * 0.35), 0.15, 60);
    const matrix = multiply(perspective(FOV, wide, near, this.haze()[1] * 1.3 + v.far * 2), looking(forward, right));
    return { forward, right, eye, matrix, middle: [v.x, v.y, v.z], away: v.far };
  }

  // Puts the eye where the view says, and sizes the canvas for it.
  private aim(v: View) {
    this.sight = this.camera(v);
    ({ forward: this.forward, right: this.right, eye: this.eye, matrix: this.matrix } = this.sight);
    const ratio = Math.min(devicePixelRatio || 1, this.settings.ratio) * (this.eased > 2 ? 0.7 : this.eased > 0 ? 0.85 : 1);
    const w = Math.max(1, Math.round(this.canvas.clientWidth * ratio));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * ratio));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  // Where the haze starts and ends, measured from the middle of the view.
  private haze(): [number, number] {
    const clear = Math.max(this.settings.end * 0.9, 2400, (this.leaving?.view ?? this.view).far * 2.6);
    return [clear * 0.5, clear * 1.6];
  }

  private light(): Daylight {
    return lightOf(this.dimensions[this.at], this.hour);
  }

  // Draws the view on the page, or as a small picture with another look on.
  private draw(now: number, plain: Daylight, alive: boolean, small?: { look: Look; wide: number; high: number }) {
    const { gl, programs: p } = this;
    let look = small?.look ?? this.looks;
    // After the graphics card was lost, rays wait for all they need to be back.
    if (look.traced && !this.isReady(look)) look = lookOf(null);
    const light = look.light?.(plain) ?? plain;
    const view = this.leaving?.view ?? this.view;
    const seconds = (now / 1000) % 6283.185;
    const query = this.clock && this.timing.length < 6 ? gl.createQuery() : null;
    if (query) gl.beginQuery(this.clock!.TIME_ELAPSED_EXT, query);
    if (this.textures && this.isClose()) void this.enliven();
    if (this.textures && this.ripples()) {
      play(gl, this.textures, seconds);
    }
    this.bindShared();
    this.faces.reset();
    const shadow = look.shadows === false ? null : this.castShadows(light, view, now, alive);
    const around = look.traced ? this.gridAround(view, small !== undefined) : 0;
    this.tell(light, view, shadow, seconds, look, around);

    const w = small?.wide ?? this.canvas.width;
    const h = small?.high ?? this.canvas.height;
    // A look that does something to the whole picture has it drawn aside first.
    const aside = small ? "small" : look.passes.length || look.traced ? "page" : null;
    const target = aside ? this.darkroom.begin(aside, w, h) : null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, w, h);
    this.plain();
    gl.clear(gl.DEPTH_BUFFER_BIT);

    const seen = this.drawn.filter((d) => this.inSight(this.matrix, d.node)).sort((a, b) => a.node.off - b.node.off);
    this.faces.hide(seen.map(({ node: n, whole }) => ({
      kept: n.held!.kept, whole,
      at: { x: n.x * n.wide - this.eye[0], y: n.tile!.floor - this.eye[1], z: n.z * n.wide - this.eye[2], cell: n.cell, solid: this.roofed() || this.isUnder() ? NO_GROUND : n.held!.solid },
    })), this.matrix, this.eye[1]);
    this.tally.seen = 0;
    this.tally.levels = [0, 0, 0, 0];
    for (const { node } of seen) {
      this.tally.seen += node.held!.faces;
      this.tally.levels[node.level]++;
    }
    const whole = seen.filter((d) => d.whole);
    const partly = seen.filter((d) => !d.whole);
    // Where the world is cut open, solid blocks may be cut through as well.
    this.drawPass(this.cut() ? p.fading : p.solid, whole, 0);
    this.drawPass(p.fading, partly, 0);
    // From far off the depth can't always tell flames, vines and the like from the block behind them,
    // so what's cut out counts as a hair nearer. It's the same hair from any side: one that grew with how
    // steeply a wall is seen would pull it out through the seam between the blocks before it.
    gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(0, -2);
    gl.useProgram(p.cut.program);
    gl.uniform1f(p.cut.at.uDark, this.isUnder() && !this.roofed() ? 1 : 0);
    this.drawPass(p.cut, seen, 1);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    this.drawCurtains(seen);
    // Someone in a cave may look past the last blocks that are sent there, and out through the hill.
    const inside = this.eyes !== null && !this.roofed();
    // From out in the open it's only the near caves that anyone can look into.
    if (inside) this.drawInside(this.isUnder() ? seen : seen.filter((d) => d.node.off < NEAR_CAVES));

    // The land, wherever no blocks are drawn, and the mist past the end of it.
    if (inside) gl.disable(gl.CULL_FACE);
    this.land.draw({ matrix: this.matrix, eye: this.eye });
    gl.enable(gl.CULL_FACE);
    this.land.bind();
    gl.bindVertexArray(this.bare);
    gl.useProgram(p.mist.program);
    gl.uniform1f(p.mist.at.uWide, this.haze()[1] * 1.25);
    this.tellTiled(p.mist);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // The sky, behind everything.
    const t = Math.tan(this.field / 2);
    const up = cross(this.right, this.forward);
    gl.useProgram(p.sky.program);
    gl.uniform3fv(p.sky.at.uForward, this.forward);
    gl.uniform3fv(p.sky.at.uRight, this.right.map((v) => v * t * (w / h)));
    gl.uniform3fv(p.sky.at.uUp, up.map((v) => v * t));
    gl.uniform1f(p.sky.at.uStars, light.stars);
    gl.uniform1f(p.sky.at.uDark, inside && this.isUnder() ? 1 : 0);
    gl.disable(gl.CULL_FACE);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.CULL_FACE);

    if (this.layers.length) {
      const frame = this.layerFrame(this.matrix, light, now);
      for (const layer of this.layers) {
        layer.draw(frame);
        this.plain();
        this.bindShared();
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.viewport(0, 0, w, h);
    }

    gl.enable(gl.BLEND);
    // Water leaves nothing of how solid the picture is, which is how a look finds it.
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ZERO);
    seen.reverse();
    // A stair or a slab in water has its walls right where the water ends. The water lies a hair behind, as
    // in the game, or the two would flicker.
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(0, 16);
    this.drawPass(p.water, seen, 2);
    gl.disable(gl.POLYGON_OFFSET_FILL);

    const cover = (color: Vec3, much: number) => {
      gl.disable(gl.DEPTH_TEST);
      gl.bindVertexArray(this.bare);
      gl.useProgram(p.veil.program);
      gl.uniform4f(p.veil.at.uVeil, ...color, much);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const wet = this.inFluid();
    if (wet === "water") cover([0.05, 0.2, 0.42].map((v) => v * mix(1, 0.4, light.night)) as Vec3, 0.55);
    else if (wet === "lava") cover([0.85, 0.26, 0.02], 0.85);
    const veil = this.leaving ? smooth(0, 180, now - this.leaving.from) : 1 - smooth(0, 350, now - this.arriving);
    if (veil > 0) cover(light.horizon, veil);
    gl.disable(gl.BLEND);
    if (aside) {
      gl.bindVertexArray(this.bare);
      this.bindShared();
      const pixels = w / Math.max(1, small ? 420 : this.canvas.clientWidth);
      const lens: Lens = {
        fromScreen: undo(this.matrix), pixels, angle: (2 * Math.tan(this.field / 2)) / h, walking: this.eyes !== null,
        focus: this.eyes ? 7 : view.far, knobs: this.knobs(look.id),
      };
      const out = small && (look.passes.length || look.traced) ? this.darkroom.small("small") : null;
      if (look.traced) {
        this.darkroom.resolve(aside);
        this.tracer!.draw({
          name: aside, wide: w, high: h, matrix: this.matrix, eye: this.eye, shadow: shadow && this.depth, rays: small ? 24 : 1, moves: !still.matches, out,
          state: [this.at, ...light.toSun, ...light.sun, this.cast?.things, this.shadowed, around].join(),
        }, lens);
      } else this.darkroom.finish(aside, look, lens, out);
    }
    gl.bindVertexArray(null);
    if (query) {
      gl.endQuery(this.clock!.TIME_ELAPSED_EXT);
      this.timing.push(query);
    }

    const canvas = this.canvas.width * this.canvas.height * (4 + 4 * 8);
    const card = canvas + this.darkroom.bytes + (this.tracer?.bytes ?? 0) + this.faces.bytes + this.indexed * 24 + (this.textures ? sizeOf(this.textures) : 0) + this.land.bytes + (this.nextLand?.bytes ?? 0) + this.depthSize ** 2 * 4;
    this.tally.card = card / 1048576;
  }

  // Has the blocks around the view's middle ready for rays, and says how far from it they go: not at all
  // once the view's so far off that what they'd do couldn't be seen.
  private gridAround(view: View, small: boolean): number {
    const { blocks, tracer } = this;
    if (!blocks || !tracer || !this.textures) return 0;
    const steps = [150, 320, 640];
    const wants = this.eyes ? 0 : steps.findIndex((s, i) => view.far < s * (this.grain > 1 << i ? 0.88 : 1));
    if (wants < 0) return 0;
    this.grain = 1 << wants;
    const { land } = this;
    if (!small) tracer.follow([view.x, view.y, view.z], this.grain, {
      blocks,
      square: (tx, tz) => {
        const n = this.nodeAt(tx, tz);
        return n?.tile ? { tile: n.tile, cell: n.cell, x: n.x * n.wide, z: n.z * n.wide, serial: n.held!.serial } : null;
      },
      ground: (x, z) => land.height(x, z), topAt: (x, z) => land.topAt(x, z), biomeAt: (x, z) => land.biomeAt(x, z),
    }, this.textures.averages, this.followed ? 4 : 10);
    return AROUND * this.grain;
  }

  // Whether who walks about is under ground, where the hills around them hide nothing.
  private isUnder(): boolean {
    if (!this.eyes) return false;
    const h = this.ground(this.eyes.at[0], this.eyes.at[2]);
    return h !== null && this.eyes.at[1] < h + 1;
  }

  // What someone's eyes are under the surface of, if they are.
  private inFluid(): "water" | "lava" | null {
    if (!this.eyes || !this.blocks) return null;
    const [x, y, z] = this.eyes.at.map(Math.floor);
    const id = this.blockAt(x, y, z);
    if (!id) return null;
    const { name, props } = this.blocks.get(id);
    const wet = name === "minecraft:lava" ? "lava" : (this.blocks.flags[id] ?? 0) & FLUID || props.waterlogged === "true" ? "water" : null;
    // The top of it is an eighth of a block down, if there's nothing of it over it.
    return wet && (this.eyes.at[1] - y < 0.875 || this.blockAt(x, y + 1, z) === id) ? wet : null;
  }

  // The state everything solid is drawn in.
  private plain() {
    const { gl } = this;
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.colorMask(true, true, true, true);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.frontFace(gl.CCW);
  }

  private bindShared() {
    const { gl } = this;
    this.land.bind();
    gl.activeTexture(gl.TEXTURE0 + UNITS.uNoise);
    gl.bindTexture(gl.TEXTURE_2D, this.ripple.texture);
    gl.activeTexture(gl.TEXTURE0 + UNITS.uShadow);
    gl.bindTexture(gl.TEXTURE_2D, this.depth);
    gl.activeTexture(gl.TEXTURE0 + UNITS.uTextures);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.textures?.texture ?? null);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.scene);
  }

  // Tells every program about the view and the light at once.
  private tell(light: Daylight, view: View, shadow: { matrix: Mat4; texel: number } | null, seconds: number, look: Look, around: number) {
    const s = this.sceneData;
    const wrap = (v: number) => v - Math.floor(v / 16384) * 16384;
    s.set(this.matrix, 0);
    if (shadow) s.set(shadow.matrix, 16);
    s.set([...light.toSun, light.hasSun ? 1 : 0], 32);
    s.set([...light.sun, light.night], 36);
    s.set([...light.sky, light.leastSky], 40);
    s.set([...light.horizon, this.land.level], 44);
    s.set([...light.zenith, this.eye[1]], 48);
    s.set([...this.haze(), view.x - this.eye[0], view.z - this.eye[2]], 52);
    s.set([wrap(this.eye[0]), wrap(this.eye[2]), seconds, this.shadowed && light.hasSun && look.shadows !== false ? 1 : 0], 56);
    s.set([...light.base, Math.min(this.limits()[0] * 0.8, 700)], 60);

    s.set([shadow?.texel ?? 0, smooth(380, 620, view.far), SEA, this.dimensions[this.at].id === "minecraft:the_end" ? 1 : this.cut() ? 2 : this.roofed() ? 3 : 0, this.marks ? 1 : 0, ...this.shadowAt], 64);
    const style = { ...USUAL, ...look.style };
    const level = this.tracer && around ? this.tracer.grid.low[1] + (HIGH * this.grain) / 2 - this.eye[1] : 0;
    s.set([style.mirror, still.matches ? 0 : style.wind, around, level], 72);
    this.gl.bindBuffer(this.gl.UNIFORM_BUFFER, this.scene);
    this.gl.bufferSubData(this.gl.UNIFORM_BUFFER, 0, s);
  }

  private layerFrame(view: Mat4, light: Daylight, now: number): LayerFrame {
    const { gl } = this;
    return {
      gl, view, eye: this.eye, now, light,
      common: (program) => {
        gl.useProgram(program);
        if (this.layerPrograms.has(program)) return;
        // Samplers and blocks stay where they're pointed, so once is enough.
        this.layerPrograms.set(program, true);
        for (const [name, unit] of Object.entries(UNITS)) {
          const at = name === "uTextures" ? null : gl.getUniformLocation(program, name);
          if (at) gl.uniform1i(at, unit);
        }
        const scene = gl.getUniformBlockIndex(program, "Scene");
        if (scene !== gl.INVALID_INDEX) gl.uniformBlockBinding(program, scene, 0);
      },
      inView: (x0, y0, z0, x1, y1, z1) => inView(view, x0, y0, z0, x1, y1, z1),
    };
  }

  private inSight(m: Mat4, n: Node): boolean {
    const x = n.x * n.wide - this.eye[0];
    const z = n.z * n.wide - this.eye[2];
    return inView(m, x - 1, n.low - this.eye[1], z - 1, x + n.wide + 1, n.top - this.eye[1], z + n.wide + 1);
  }

  // Draws the inside of the ground, wherever nothing's before it.
  private drawInside(list: Drawn[]) {
    const { gl, programs: { inside: p } } = this;
    gl.cullFace(gl.FRONT);
    // The whole blocks are there a second time, a bit smaller, since the game lets grass sink into the ground it's on and
    // lean into the block beside it.
    const near = list.filter((d) => d.node.cell === 1);
    for (const [pass, sunk, parts] of [[INSIDE, 0, 0], [INSIDE, SINKS, 0], [INSIDE + 1, 0, 1], [INSIDE + 1, 1, 2]]) {
      gl.useProgram(p.program);
      gl.uniform1f(p.at.uParts, parts);
      gl.uniform1f(p.at.uSunk, sunk);
      this.drawPass(p, sunk || parts ? near : list, pass);
    }
    gl.cullFace(gl.BACK);
  }

  /** `toward` is the way to the sun, when what's drawn is what it shines on. */
  private drawPass(p: Program, list: Drawn[], pass: number, toward?: Vec3, view = this.matrix) {
    const { gl, eye, faces } = this;
    const behind = pass >= INSIDE;
    faces.begin(p, view, !toward && !behind);
    gl.uniform2f(p.at.uLevels, this.sea(), eye[1]);
    gl.uniform1f(p.at.uInto, 1);
    gl.uniform4fv(p.at.uUnder, NONE_OVER);
    // Where a block is six pixels wide, leaves have no holes any more.
    const leaves = this.canvas.height / (2 * Math.tan(this.field / 2)) / 6;
    for (const { node: n, whole } of list) {
      const [x, y, z] = [n.x * n.wide - eye[0], n.tile!.floor - eye[1], n.z * n.wide - eye[2]];
      // The ways a side can look and still be seen: from where the eye is, or from where the light is.
      const ways = toward
        ? (toward[1] > 0 ? 2 : 1) | (toward[2] > 0 ? 8 : 4) | (toward[0] > 0 ? 32 : 16)
        : behind
        ? (eye[1] > n.low ? 1 : 0) | (eye[1] < n.top ? 2 : 0) | (z < 0 ? 4 : 0) | (z + n.wide > 0 ? 8 : 0) | (x < 0 ? 16 : 0) | (x + n.wide > 0 ? 32 : 0)
        : (eye[1] > n.top ? 0 : 1) | (eye[1] < n.low - n.cell ? 0 : 2) | (z + n.wide < 0 ? 0 : 4) | (z > 0 ? 0 : 8) | (x + n.wide < 0 ? 0 : 16) | (x > 0 ? 0 : 32);
      const off = Math.hypot(Math.max(0, x, -x - n.wide), Math.max(0, eye[1] - n.top, n.low - eye[1]), Math.max(0, z, -z - n.wide));
      // One that's changing places with others is drawn by itself, since only it has these.
      const alone = !toward && !whole;
      if (alone) {
        faces.flush();
        this.tellShare(p, n, whole);
        gl.uniform3f(p.at.uOrigin, x, y, z);
      }
      faces.add(n.held!.kept, pass, {
        x, y, z, world: [n.x * n.wide, n.tile!.floor, n.z * n.wide], cell: n.cell, ways, leaves, far: off >= leaves, cover: whole ? null : n.cover,
        edge: !toward && this.mistOver(n),
      });
      if (!alone) continue;
      faces.flush();
      gl.uniform1f(p.at.uInto, 1);
      gl.uniform4fv(p.at.uUnder, NONE_OVER);
    }
    faces.end();
  }

  // Draws the shadow map around the middle of the view, unless nothing in it has changed. From high
  // up there's none, and the land's own shade does it all.
  private castShadows(light: Daylight, view: View, now: number, alive: boolean): { matrix: Mat4; texel: number } | null {
    const { gl } = this;
    const size = this.eased > 3 ? 0 : this.eased > 1 ? this.settings.shadow >> 1 : this.settings.shadow;
    if (!this.shadowed || !light.hasSun || !size || view.far >= 620) return null;
    if (this.depthSize !== size) this.makeShadowMap(size);
    // How far from the middle there are shadows from it. It covers a bit more, and both its size and
    // its place change in steps, so while the view moves it's still right for many frames in a row.
    const reach = clamp(view.far * 0.95, 36, 420);
    const half = SHADOW_ROOM * SHADOW_STEP ** Math.ceil(Math.log(reach) / Math.log(SHADOW_STEP) - 1e-6);
    const forward = unit(light.toSun.map((v) => -v) as Vec3);
    const right = unit(cross(forward, [0, 0, 1]));
    const turn = looking(forward, right);
    // The steps are whole pixels of the map, so shadows' edges don't crawl as the view slides.
    const texel = (half * 2) / size;
    const step = Math.round(size / 12) * texel;
    // Someone walking has them mostly before them.
    const before = this.eyes ? reach * 0.6 : 0;
    const middle: Vec3 = [view.x + Math.sin(view.turn) * before, view.y, view.z - Math.cos(view.turn) * before];
    const upward = cross(right, forward);
    const across = Math.round(dot(middle, right) / step) * step;
    const over = Math.round(dot(middle, upward) / step) * step;
    const deep = Math.round(dot(middle, forward) / step) * step;
    // Where the view's middle is on the map, and how much larger the map is than the reach of its
    // shadows. They fade out by these, so nobody sees the map itself move.
    this.shadowAt = [(dot(middle, right) - across) / half, (dot(middle, upward) - over) / half, half / reach];
    turn[12] = dot(this.eye, right) - across;
    turn[13] = dot(this.eye, upward) - over;
    turn[14] = -(dot(this.eye, forward) - deep);
    // As deep as the land is high, for what's up a mountain to reach the valley.
    const [low, high] = this.span();
    const most = Math.max(700, Math.ceil(((high - low) * 1.5) / 256) * 256);
    const matrix = multiply(orthographic(half, -most, most), turn);
    // What casts into it now: only a tile that comes, goes or changes in there means drawing it again.
    const casters = this.drawn.filter((d) => d.bare && d.node.into >= 0.5 && this.inSight(matrix, d.node));
    const place = [...light.toSun, half, across, over, deep, most].join();
    const things = casters.map((d) => d.node.held!.serial).sort().join();
    const { cast } = this;
    this.castLater = false;
    if (cast?.place === place && !alive) {
      // While tiles stream in, their shadows come a few at a time and not with a redraw for each.
      this.castLater = cast.things !== things && now - cast.at < 120;
      if (cast.things === things || this.castLater) {
        cast.matrix = matrix;
        return cast;
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.depthTarget);
    gl.viewport(0, 0, size, size);
    this.plain();
    gl.clear(gl.DEPTH_BUFFER_BIT);
    this.tally.cast++;
    for (const [p, pass] of [[this.programs.shade, 0], [this.programs.shadeCut, 1]] as const) {
      gl.useProgram(p.program);
      gl.uniformMatrix4fv(p.at.uShadowView, false, matrix);
      this.drawPass(p, casters, pass, light.toSun, matrix);
    }
    if (this.layers.length) {
      const frame = this.layerFrame(matrix, light, now);
      for (const layer of this.layers) {
        layer.cast?.(frame);
        this.plain();
        this.bindShared();
      }
    }
    this.cast = { place, things, at: now, matrix, texel };
    return this.cast;
  }

  private makeShadowMap(size: number) {
    const { gl } = this;
    gl.deleteTexture(this.depth);
    gl.deleteFramebuffer(this.depthTarget);
    this.depth = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0 + UNITS.uShadow);
    gl.bindTexture(gl.TEXTURE_2D, this.depth);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, size, size);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.depthTarget = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.depthTarget);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.depth, 0);
    this.depthSize = size;
    this.cast = null;
  }

  /** Draws the view as it is `count` times and waits for each, for how many milliseconds a frame takes. `moving` draws shadows anew each time. */
  measure(count = 40, moving = true): { frame: number; best: number; page: number } {
    const light = this.light();
    const pixel = new Uint8Array(4);
    const wait = () => this.gl.readPixels(0, 0, 1, 1, this.gl.RGBA, this.gl.UNSIGNED_BYTE, pixel);
    const now = performance.now();
    this.draw(now, light, moving);
    wait();
    const took: number[] = [];
    let page = 0;
    for (let i = 0; i < count; i++) {
      const from = performance.now();
      this.plan(16);
      this.draw(now + i * 16, light, moving);
      page += performance.now() - from;
      wait();
      took.push(performance.now() - from);
    }
    took.sort((a, b) => a - b);
    return { frame: took[count >> 1], best: took[0], page: page / count };

  }
}

const still = matchMedia("(prefers-reduced-motion: reduce)");


/** The quality to start at, by what the browser says of the device. */
function suits(gl: WebGL2RenderingContext): Quality {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const card = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  const memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
  const cores = navigator.hardwareConcurrency || 4;
  if (/swiftshader|llvmpipe|software|basic render/i.test(card)) return "low";
  if (matchMedia("(pointer: coarse)").matches) return /apple/i.test(card) || (memory >= 8 && cores >= 8) ? "medium" : "low";
  if (memory <= 4 || cores <= 4) return "low";
  if (/intel/i.test(card)) return /iris|arc|xe/i.test(card) ? "medium" : "low";
  if (/mali|adreno|powervr/i.test(card)) return "low";
  return /apple|nvidia|geforce|radeon|amd/i.test(card) ? "high" : "medium";
}

export interface Daylight {
  toSun: Vec3;
  sun: Vec3;
  sky: Vec3;
  horizon: Vec3;
  zenith: Vec3;
  night: number;
  /** Whether there's a sun and a moon at all. */
  hasSun: boolean;
  /** The least sky light anything gets, for places without a sky. */
  leastSky: number;
  /** Light that's the same everywhere. */
  base: Vec3;
  stars: number;
}

/** The light at an hour of the day: the sun rises in the east at 6 and sets in the west at 18. */
export function daylight(hour: number): Daylight {
  const a = ((hour - 6) / 12) * Math.PI;
  const height = Math.sin(a);
  const night = 1 - smooth(-0.1, 0.12, height);
  const low = smooth(0.5, 0.02, height) * (1 - night);
  const blend = (day: Vec3, dusk: Vec3, dark: Vec3): Vec3 => [0, 1, 2].map((k) => mix(mix(day[k], dusk[k], low), dark[k], night)) as Vec3;
  const side = height >= 0 ? 1 : -1;
  // The light fades as the sun gives way to the moon, so their shadows never jump.
  const strength = smooth(0, 0.14, Math.abs(height));
  const sun = blend([0.72, 0.65, 0.52], [1.0, 0.58, 0.28], [0.1, 0.13, 0.22]).map((v) => v * strength) as Vec3;
  return {
    toSun: unit([Math.cos(a) * side, Math.abs(height) + 0.06, 0.38]),
    sun,
    sky: blend([0.53, 0.59, 0.68], [0.6, 0.54, 0.6], [0.13, 0.16, 0.27]),
    horizon: blend([0.76, 0.86, 0.93], [0.93, 0.7, 0.52], [0.06, 0.085, 0.15]),
    zenith: blend([0.34, 0.57, 0.88], [0.34, 0.4, 0.62], [0.015, 0.025, 0.06]),
    night,
    hasSun: true,
    leastSky: 0,
    base: [0.045, 0.05, 0.07],
    stars: smooth(0.4, 1, night),
  };
}

/** The light in a dimension. The Nether, the End and those without a sky have the same light all day. */
export function lightOf(dimension: Pick<Dimension, "id" | "sky">, hour: number): Daylight {
  const same = { toSun: unit([0.45, 0.8, 0.35]), night: 0, hasSun: false, leastSky: 1, stars: 0 };
  if (dimension.id === "minecraft:the_nether") {
    return { ...same, sun: [0.2, 0.13, 0.08], sky: [0.72, 0.6, 0.57], horizon: [0.2, 0.075, 0.06], zenith: [0.1, 0.03, 0.03], base: [0.09, 0.06, 0.055] };

  }
  if (dimension.id === "minecraft:the_end") {
    return { ...same, sun: [0.22, 0.2, 0.26], sky: [0.52, 0.5, 0.6], horizon: [0.105, 0.08, 0.14], zenith: [0.03, 0.02, 0.05], base: [0.1, 0.09, 0.13], stars: 0.55 };
  }
  if (dimension.sky) return daylight(hour);

  return { ...same, sun: [0.2, 0.2, 0.2], sky: [0.5, 0.52, 0.56], horizon: [0.22, 0.24, 0.28], zenith: [0.1, 0.11, 0.14], base: [0.1, 0.1, 0.11] };
}
