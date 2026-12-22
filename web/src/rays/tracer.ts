// Draws the ray traced look. Light is gathered at a smaller size than the picture, a few rays for each
// pixel in each frame, and frames add up while nothing changes. Once enough have, no more rays are sent,
// so a view that's at rest costs little.
import type { Lens } from "../darkroom";
import { PASS_VERTEX } from "../looks";
import type { Mat4, Vec3 } from "../math";
import { link, type Program } from "../shaders";
import { Grid, HIGH, LAMPS, shining, type Source, WIDE } from "./grid";
import { AIR, DEVELOP, GATHER, LIGHTEN, SHADE, SMOOTH } from "./shaders";

// Units the layers use when they draw. They bind their own again each time, so passes may take them.
const GUIDE = 8;
const LIGHT = 9;
const AIRY = 10;
const LAST = 11;
const SHADOW_DEPTH = 12;
const CELLS = 28;
const BRICKS = 29;
const PICTURE = 25;

/** How many frames add up at most, at rest and on the move. */
const ENOUGH = 160;
const MOVING = 20;
/** About how many pixels light is gathered for. */
const PIXELS = 520000;
/** How far around the view's middle rays go, in cells. The rest is lit as it always is. */
export const AROUND = 94;

interface Picture {
  texture: WebGLTexture;
  wide: number;
  high: number;
}

/** Pictures of one size, and what they were made for. */
interface Room {
  wide: number;
  high: number;
  guide: [Picture, Picture];
  light: [Picture, Picture];
  gather: [WebGLFramebuffer, WebGLFramebuffer];
  even: [Picture, Picture];
  air: Picture;
  /** The light on every pixel of the picture. */
  whole: Picture;
  shaded: [Picture, Picture];
  targets: Map<Picture, WebGLFramebuffer>;
  /** Which of each two is the newer. */
  now: number;
  last: number;
  frames: number;
  for: string;
  matrix: Mat4 | null;
  eye: Vec3;
}

export interface Traced {
  name: string;
  wide: number;
  high: number;
  matrix: Mat4;
  eye: Vec3;
  /** What else the light goes by: when it changes, it's gathered anew. */
  state: string;
  shadow: WebGLTexture | null;
  /** Rays for each pixel in this frame, and whether it's all there will be. */
  rays: number;
  /** Whether anything moves while the view's at rest. */
  moves: boolean;
  out: WebGLFramebuffer | null;
}

export class Tracer {
  readonly grid: Grid;
  private readonly rooms = new Map<string, Room>();
  private readonly programs: Record<"gather" | "smooth" | "air" | "lighten" | "shade" | "develop", Program>;
  private readonly plain: WebGLSampler;
  private readonly empty: WebGLVertexArrayObject;
  private count = 0;

  /** Whether a graphics card can keep pictures with room for light brighter than white, which this takes. */
  static fits(gl: WebGL2RenderingContext): boolean {
    return (gl.getExtension("EXT_color_buffer_float") ?? gl.getExtension("EXT_color_buffer_half_float")) !== null
      && (gl.getParameter(gl.MAX_3D_TEXTURE_SIZE) as number) >= WIDE;
  }

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.grid = new Grid(gl, CELLS);
    const units = { uGuide: GUIDE, uLight: LIGHT, uAir: AIRY, uLast: LAST, uShadowDepth: SHADOW_DEPTH, uCells: CELLS, uBricks: BRICKS, uPicture: PICTURE, uScene: 26, uDepth: 27 };
    const make = (fragment: string) => link(gl, PASS_VERTEX, fragment, ({ at }) => {
      for (const [name, unit] of Object.entries(units)) if (at[name]) gl.uniform1i(at[name], unit);
    });
    this.programs = { gather: make(GATHER), smooth: make(SMOOTH), air: make(AIR), lighten: make(LIGHTEN), shade: make(SHADE), develop: make(DEVELOP) };
    // The shadow map as plain numbers, not as something to be compared with.
    this.plain = gl.createSampler()!;
    gl.samplerParameteri(this.plain, gl.TEXTURE_COMPARE_MODE, gl.NONE);
    gl.samplerParameteri(this.plain, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.samplerParameteri(this.plain, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.empty = gl.createVertexArray()!;
  }

  get ready(): boolean {
    return Object.values(this.programs).every((p) => p.ready);
  }

  get bytes(): number {
    let sum = this.grid.bytes;
    for (const r of this.rooms.values()) sum += r.wide * r.high * 30 + r.light[0].wide * r.light[0].high * 52;
    return sum;
  }

  /** Whether more frames would still make a view's picture better. */
  busy(name: string): boolean {
    const r = this.rooms.get(name);
    return !r || r.frames < ENOUGH;
  }

  leave(name: string) {
    const r = this.rooms.get(name);
    if (!r) return;
    const { gl } = this;
    for (const p of [...r.guide, ...r.light, ...r.even, r.air, r.whole, ...r.shaded]) gl.deleteTexture(p.texture);
    for (const t of [...r.targets.values(), ...r.gather]) gl.deleteFramebuffer(t);
    this.rooms.delete(name);
  }

  end() {
    for (const name of [...this.rooms.keys()]) this.leave(name);
    this.grid.end();
  }

  private picture(wide: number, high: number, format: number, linear: boolean, sizes = false): Picture {
    const { gl } = this;
    const texture = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0 + PICTURE);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, sizes ? Math.floor(Math.log2(Math.max(wide, high))) + 1 : 1, format, wide, high);
    const filter = linear ? gl.LINEAR : gl.NEAREST;
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, sizes ? gl.LINEAR_MIPMAP_LINEAR : filter], [gl.TEXTURE_MAG_FILTER, filter]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return { texture, wide, high };
  }

  private room(name: string, wide: number, high: number): Room {
    const old = this.rooms.get(name);
    if (old && old.wide === wide && old.high === high) return old;
    this.leave(name);
    const { gl } = this;
    const by = Math.max(1, Math.round(Math.sqrt((wide * high) / PIXELS)));
    const [w, h] = [Math.ceil(wide / by), Math.ceil(high / by)];
    const two = <T>(f: () => T): [T, T] => [f(), f()];
    const guide = two(() => this.picture(w, h, gl.RGBA16F, false));
    const light = two(() => this.picture(w, h, gl.RGBA16F, true));
    const gather = [0, 1].map((i) => {
      const t = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, t);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, guide[i].texture, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, light[i].texture, 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      // What's not been drawn yet counts for nothing.
      gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1e6]);
      gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
      return t;
    }) as [WebGLFramebuffer, WebGLFramebuffer];
    const made: Room = {
      wide, high, guide, light, gather,
      even: two(() => this.picture(w, h, gl.RGBA16F, false)),
      air: this.picture(w, h, gl.RGBA8, true),
      whole: this.picture(wide, high, gl.RGBA16F, false),
      shaded: two(() => this.picture(wide, high, gl.RGBA16F, true, true)),
      targets: new Map(), now: 0, last: 0, frames: 0, for: "", matrix: null, eye: [0, 0, 0],
    };
    this.rooms.set(name, made);
    return made;
  }

  private onto(r: Room, p: Picture) {
    const { gl } = this;
    let t = r.targets.get(p);
    if (!t) {
      t = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, t);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, p.texture, 0);
      r.targets.set(p, t);
    } else gl.bindFramebuffer(gl.FRAMEBUFFER, t);
    gl.viewport(0, 0, p.wide, p.high);
  }

  private put(unit: number, texture: WebGLTexture | null, kind: number = this.gl.TEXTURE_2D) {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(kind, texture);
  }

  /** Keeps the grid around a place. `false` while some of it is still to come. */
  follow(middle: Vec3, cell: number, source: Source, colors: Uint8Array, ms: number): boolean {
    const done = this.grid.follow(middle, cell, source, colors, ms);
    this.grid.choose(middle);
    return done;
  }

  /** Works out the light of a scene that's drawn, and puts the picture out. The scene and its depth are bound already. */
  draw(t: Traced, lens: Lens) {
    const { gl, grid, programs } = this;
    const r = this.room(t.name, t.wide, t.high);
    gl.bindVertexArray(this.empty);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    const same = r.matrix !== null && r.matrix.every((v, i) => v === t.matrix[i]) && r.eye.every((v, i) => v === t.eye[i]);
    const state = `${t.state} ${grid.version} ${grid.lamps.length}`;
    const changed = state !== r.for;
    if (!same || changed) r.frames = 0;
    const before = r.matrix ?? t.matrix;
    const moved = r.matrix ? t.eye.map((v, i) => v - r.eye[i]) : [0, 0, 0];

    const low = grid.low.map((v, i) => v - t.eye[i]);
    const size = [WIDE, HIGH, WIDE];
    const turn = grid.low.map((v, i) => (((v / grid.cell) % size[i]) + size[i]) % size[i]);
    const use = (p: Program, wide: number, high: number) => {
      gl.useProgram(p.program);
      const { at } = p;
      gl.uniformMatrix4fv(at.uFromScreen, false, lens.fromScreen);
      gl.uniform4f(at.uFrame, wide, high, lens.pixels, lens.angle);
      gl.uniform4f(at.uLens, lens.focus, lens.walking ? 1 : 0, 0, 0);
      gl.uniform4fv(at.uKnobs, [0, 1, 2, 3].map((k) => lens.knobs[k] ?? 0));
      if (at.uGrid) gl.uniform4f(at.uGrid, low[0], low[1], low[2], grid.cell);
      if (at.uTurn) gl.uniform3i(at.uTurn, turn[0], turn[1], turn[2]);
      if (at.uBefore) gl.uniformMatrix4fv(at.uBefore, false, before);
      if (at.uMoved) gl.uniform3f(at.uMoved, moved[0], moved[1], moved[2]);
    };
    const go = () => gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.put(CELLS, grid.cells, gl.TEXTURE_3D);
    this.put(BRICKS, grid.bricks, gl.TEXTURE_3D);

    // Whatever moves by itself, as leaves do, needs new light where it's come to, so a few go on.
    if (r.frames < ENOUGH || t.moves) {
      const p = programs.gather;
      const next = 1 - r.now;
      this.put(GUIDE, r.guide[r.now].texture);
      this.put(LIGHT, r.light[r.now].texture);
      use(p, t.wide, t.high);
      gl.uniform1f(p.at.uSame, same ? 1 : 0);

      gl.uniform4f(p.at.uRays, this.count++ % 4096, same ? ENOUGH : MOVING, t.rays, changed ? 0.25 : 1);
      const lamps = new Float32Array(LAMPS * 8);
      grid.lamps.forEach((l, i) => {
        lamps.set([l.at[0] - t.eye[0], l.at[1] - t.eye[1], l.at[2] - t.eye[2], l.whole ? 1 : 0], i * 8);
        lamps.set(shining(l).map((v) => v * 8.5), i * 8 + 4);
      });
      gl.uniform4fv(p.at.uLamps, lamps);
      gl.uniform1i(p.at.uLit, grid.lamps.length);
      gl.bindFramebuffer(gl.FRAMEBUFFER, r.gather[next]);
      gl.viewport(0, 0, r.light[next].wide, r.light[next].high);
      go();
      r.now = next;
      r.frames += t.rays;

      // Evened out in ever wider steps, each from what the one before made.
      const s = programs.smooth;
      this.put(GUIDE, r.guide[r.now].texture);
      use(s, t.wide, t.high);
      let from = r.light[r.now];
      for (let i = 0; i < 4; i++) {
        const to = r.even[i & 1];
        this.onto(r, to);
        this.put(PICTURE, from.texture);
        gl.uniform1f(s.at.uStep, 1 << i);
        go();
        from = to;
      }
    }

    this.onto(r, r.air);
    use(programs.air, t.wide, t.high);
    go();

    this.put(GUIDE, r.guide[r.now].texture);
    this.put(LIGHT, r.even[1].texture);
    this.put(SHADOW_DEPTH, t.shadow);
    gl.bindSampler(SHADOW_DEPTH, this.plain);
    this.onto(r, r.whole);
    use(programs.lighten, t.wide, t.high);
    go();
    gl.bindSampler(SHADOW_DEPTH, null);

    const next = 1 - r.last;
    this.put(LIGHT, r.whole.texture);
    this.put(AIRY, r.air.texture);
    this.put(LAST, r.shaded[r.last].texture);
    this.onto(r, r.shaded[next]);
    use(programs.shade, t.wide, t.high);
    go();
    r.last = next;

    this.put(PICTURE, r.shaded[next].texture);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.out);
    gl.viewport(0, 0, t.wide, t.high);
    use(programs.develop, t.wide, t.high);
    go();
    // Nothing that's drawn to next may still be read from.
    for (const unit of [GUIDE, LIGHT, AIRY, LAST, SHADOW_DEPTH, PICTURE]) this.put(unit, null);

    r.matrix = new Float32Array(t.matrix);
    r.eye = [...t.eye];
    r.for = state;
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.bindVertexArray(null);
  }
}
