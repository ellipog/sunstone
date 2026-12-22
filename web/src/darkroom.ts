// Where a picture goes before it's shown, for the looks that do something to it: the scene is drawn
// here with its depth, and then gone over one pass at a time. A look without any never comes here.
import { type Look, passOf, PASS_VERTEX } from "./looks";
import type { Mat4 } from "./math";
import { link, type Program } from "./shaders";

/** The texture units the passes read from. Nothing else uses them. */
const PICTURE = 25;
const SCENE = 26;
const DEPTH = 27;

/** Room for pictures of one size: what the scene is drawn to, and what the passes are. */
interface Room {
  wide: number;
  high: number;
  drawn: WebGLFramebuffer;
  buffers: WebGLRenderbuffer[];
  scene: Picture;
  depth: WebGLTexture;
  passes: Picture[];
}

interface Picture {
  texture: WebGLTexture;
  target: WebGLFramebuffer;
}

/** What the passes are told about the view. */
export interface Lens {
  fromScreen: Mat4;
  /** How many of the picture's pixels one of the page's is, and the angle between two of them. */
  pixels: number;
  angle: number;
  /** How far off what's looked at is, and whether someone's walking. */
  focus: number;
  walking: boolean;
  /** What the look's knobs are at. */
  knobs: number[];
}

export class Darkroom {
  private readonly rooms = new Map<string, Room>();
  private readonly programs = new Map<string, Program[]>();
  private readonly samples: number;

  constructor(private readonly gl: WebGL2RenderingContext) {
    const most = (format: number) => Math.max(0, ...((gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES) as Int32Array | null) ?? []));
    this.samples = Math.min(4, most(gl.RGBA8), most(gl.DEPTH_COMPONENT24));
  }

  private of(look: Look): Program[] {
    let made = this.programs.get(look.id);
    if (!made) {
      const { gl } = this;
      made = look.passes.map((pass) =>
        link(gl, PASS_VERTEX, passOf(pass), ({ at }) => {
          gl.uniform1i(at.uPicture, PICTURE);
          gl.uniform1i(at.uScene, SCENE);
          gl.uniform1i(at.uDepth, DEPTH);
        }));
      this.programs.set(look.id, made);
    }
    return made;
  }

  /** Whether a look can be used without the page stopping for its shaders. Asking has them compiled. */
  ready(look: Look): boolean {
    return this.of(look).every((p) => p.ready);
  }

  get bytes(): number {
    let sum = 0;
    for (const r of this.rooms.values()) sum += r.wide * r.high * ((this.samples || 1) * 8 + 8 + r.passes.length * 5.4);
    return sum;
  }

  /** Lets go of a room nothing needs now. */
  leave(name: string) {
    const r = this.rooms.get(name);
    if (!r) return;
    const { gl } = this;
    for (const b of r.buffers) gl.deleteRenderbuffer(b);
    for (const p of [r.scene, ...r.passes]) {
      if (!p) continue;
      gl.deleteTexture(p.texture);
      gl.deleteFramebuffer(p.target);
    }
    gl.deleteTexture(r.depth);
    gl.deleteFramebuffer(r.drawn);
    this.rooms.delete(name);
  }

  private picture(wide: number, high: number): Picture {
    const { gl } = this;
    const texture = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0 + PICTURE);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(wide, high))) + 1, gl.RGBA8, wide, high);
    for (const [name, value] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
    const target = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, target };
  }

  private room(name: string, wide: number, high: number): Room {
    const old = this.rooms.get(name);
    if (old && old.wide === wide && old.high === high) return old;
    this.leave(name);
    const { gl, samples } = this;
    const scene = this.picture(wide, high);
    const depth = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0 + DEPTH);
    gl.bindTexture(gl.TEXTURE_2D, depth);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, wide, high);
    for (const [key, value] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST]]) gl.texParameteri(gl.TEXTURE_2D, key, value);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
    const drawn = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, drawn);
    const buffers = ([[gl.COLOR_ATTACHMENT0, gl.RGBA8], [gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24]] as const).map(([place, format]) => {
      const b = gl.createRenderbuffer()!;
      gl.bindRenderbuffer(gl.RENDERBUFFER, b);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, wide, high);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, place, gl.RENDERBUFFER, b);
      return b;
    });
    const made: Room = { wide, high, drawn, buffers, scene, depth, passes: [] };
    this.rooms.set(name, made);
    return made;
  }

  /** Makes room for a picture, and gives what to draw the scene to. */
  begin(name: string, wide: number, high: number): WebGLFramebuffer {
    return this.room(name, wide, high).drawn;
  }

  /** Has what was drawn ready to be read, with its depth, where the passes find them. */
  resolve(name: string) {
    const { gl } = this;
    const r = this.rooms.get(name)!;
    const { wide, high } = r;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, r.drawn);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, r.scene.target);
    gl.blitFramebuffer(0, 0, wide, high, 0, 0, wide, high, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]);
    for (const [unit, texture] of [[SCENE, r.scene.texture], [DEPTH, r.depth]] as const) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
    }
  }

  /** Goes over what was drawn, and puts it on `out`: the page, if it's `null`. */
  finish(name: string, look: Look, lens: Lens, out: WebGLFramebuffer | null) {
    const { gl } = this;
    const r = this.rooms.get(name)!;
    const { wide, high } = r;
    this.resolve(name);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.viewport(0, 0, wide, high);
    const put = (unit: number, texture: WebGLTexture) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
    };
    // Its smaller sizes, for a pass that looks at more than one pixel at a time.
    const shrink = (p: Picture, on: boolean) => {
      put(PICTURE, p.texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, on ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      if (on) gl.generateMipmap(gl.TEXTURE_2D);
    };
    shrink(r.scene, false);
    this.of(look).forEach((p, i, all) => {
      const last = i === all.length - 1;
      let to = out;
      if (!last) {
        r.passes[i] ??= this.picture(wide, high);
        to = r.passes[i].target;
        put(PICTURE, i ? r.passes[i - 1].texture : r.scene.texture);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, to);
      gl.useProgram(p.program);
      gl.uniformMatrix4fv(p.at.uFromScreen, false, lens.fromScreen);
      gl.uniform4f(p.at.uFrame, wide, high, lens.pixels, lens.angle);
      gl.uniform4f(p.at.uLens, lens.focus, lens.walking ? 1 : 0, 0, 0);
      gl.uniform4fv(p.at.uKnobs, [0, 1, 2, 3].map((k) => lens.knobs[k] ?? 0));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!last) shrink(r.passes[i], true);
    });
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
  }

  /** A small picture's pixels, from its top row down. `finish` has put it on what `small` gave. */
  read(name: string, look: Look): ImageData {
    const { gl } = this;
    const r = this.rooms.get(name)!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, look.passes.length || look.traced ? r.passes[LAST].target : r.scene.target);
    const from = new Uint8Array(r.wide * r.high * 4);
    gl.readPixels(0, 0, r.wide, r.high, gl.RGBA, gl.UNSIGNED_BYTE, from);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const out = new ImageData(r.wide, r.high);
    for (let y = 0; y < r.high; y++) out.data.set(from.subarray((r.high - 1 - y) * r.wide * 4, (r.high - y) * r.wide * 4), y * r.wide * 4);
    for (let i = 3; i < out.data.length; i += 4) out.data[i] = 255;
    return out;
  }

  /** What a small picture ends on, to be read. */
  small(name: string): WebGLFramebuffer {
    const r = this.rooms.get(name)!;
    r.passes[LAST] ??= this.picture(r.wide, r.high);
    return r.passes[LAST].target;
  }
}

/** The place of the picture a small one ends on, past any that a look needs in between. */
const LAST = 3;
