// Every block texture in one array texture, a layer each, with smaller sizes that keep leaves from
// thinning out, and the moving ones played. The server cuts and shrinks them (server/paint.calx), so
// they go to the graphics card as they lie in its files.
import { partsOf } from "./ready";
import { link, type Program, UNITS, WHOLE_VERTEX } from "./shaders";

interface Moving {
  layer: number;
  /** Every frame at every size, the largest first. */
  frames: Uint8Array[];
  order: Uint32Array;
  /** Ticks each step stays, and which one is up. */
  every: number;
  shown: number;
}

export interface Textures {
  texture: WebGLTexture;
  /** How many pixels wide a layer is, and how many layers there are. */
  size: number;
  layers: number;
  moving: Moving[];
  /** The average colour of each layer, four bytes each. */
  averages: Uint8Array;
}

/** Bytes the textures take on the graphics card. */
export const sizeOf = (t: Textures) => Math.round(t.size * t.size * 4 * 1.333) * t.layers;

/** Takes the textures to the graphics card from the file they came in, which can be let go of then. */
export function upload(gl: WebGL2RenderingContext, file: ArrayBuffer): Textures {
  const [about, pixels] = partsOf(file);
  const [size, layers, levels] = new Uint32Array(file, about.at, 3);
  const most = gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS) as number;
  if (layers > most) throw new Error(`This graphics card takes ${most} textures at once, and these packs have ${layers}.`);
  const texture = gl.createTexture()!;
  gl.activeTexture(gl.TEXTURE0 + UNITS.uTextures);
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, gl.RGBA8, size, size, layers);
  let at = pixels.at;
  for (let level = 0; level < levels; level++) {
    const s = size >> level;
    const bytes = s * s * 4 * layers;
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, level, 0, 0, 0, s, s, layers, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(file, at, bytes));
    at += bytes;
  }
  // Sharp pixels near, and smooth ones once they're smaller than the screen's.
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  // The last size is a pixel for each.
  return { texture, size, layers, moving: [], averages: new Uint8Array(file.slice(at - layers * 4, at)) };
}

/** Takes in the frames of the textures that move. Until then each shows its first. */
export function animate(t: Textures, file: ArrayBuffer) {
  const [about, pixels] = partsOf(file);
  const facts = new Uint32Array(file, about.at, about.length / 4);
  let each = 0;
  for (let s = t.size; s >= 1; s >>= 1) each += s * s * 4;
  let at = pixels.at;
  for (let k = 1; k < facts.length; ) {
    const [layer, every, steps, count] = facts.subarray(k, k + 4);
    const frames = Array.from({ length: count }, (_, i) => new Uint8Array(file, at + i * each, each));
    t.moving.push({ layer, every, order: facts.subarray(k + 4, k + 4 + steps), frames, shown: 0 });
    at += count * each;
    k += 4 + steps;
  }
}

/** How far a texture stays sharp when it's seen from the side, which costs the graphics card more. */
export function sharpen(gl: WebGL2RenderingContext, texture: WebGLTexture, times: number) {
  const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
  gl.activeTexture(gl.TEXTURE0 + UNITS.uTextures);
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
  if (aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, aniso.TEXTURE_MAX_ANISOTROPY_EXT, times);
}

/** Puts up the frame each moving texture has at `seconds`. */
export function play(gl: WebGL2RenderingContext, t: Textures, seconds: number) {
  if (!t.moving.length) return;
  gl.activeTexture(gl.TEXTURE0 + UNITS.uTextures);
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, t.texture);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

  for (const a of t.moving) {
    const step = Math.floor((seconds * 20) / a.every) % a.order.length;
    if (step === a.shown) continue;
    a.shown = step;
    const bytes = a.frames[a.order[step]];
    if (!bytes) continue;
    let at = 0;
    for (let level = 0, s = t.size; s >= 1; level++, s >>= 1) {
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, level, 0, 0, a.layer, s, s, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes, at);
      at += s * s * 4;
    }
  }
}

// A pattern that repeats without a seam: hills at five sizes, 256 pixels wide. Red and green are
// which way it slopes, and blue how high it is. Water's ripples and the mist are made of it.
const NOISE = 256;
/** The hills' own heights lie in one picture, those of each size under the ones before. */
const HILLS = 64;
const NOISE_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uHills;
out vec4 oColor;
float high(ivec2 p) {
  p &= ${NOISE - 1};
  float sum = 0.0;
  float share = 0.5;
  int row = 0;
  for (int cells = 4; cells <= ${HILLS}; cells *= 2) {
    vec2 f = vec2(p) * float(cells) / ${NOISE}.0;
    ivec2 a = ivec2(f);
    ivec2 b = (a + 1) % cells;
    f -= vec2(a);
    vec2 w = f * f * (3.0 - 2.0 * f);
    float n = texelFetch(uHills, ivec2(a.x, row + a.y), 0).r * (1.0 - w.x) + texelFetch(uHills, ivec2(b.x, row + a.y), 0).r * w.x;
    float s = texelFetch(uHills, ivec2(a.x, row + b.y), 0).r * (1.0 - w.x) + texelFetch(uHills, ivec2(b.x, row + b.y), 0).r * w.x;
    sum += (n * (1.0 - w.y) + s * w.y) * share;
    share *= 0.5;
    row += cells;
  }
  return sum;
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float x = high(p + ivec2(1, 0)) - high(p - ivec2(1, 0));
  float y = high(p + ivec2(0, 1)) - high(p - ivec2(0, 1));
  oColor = vec4(floor(clamp(vec3(128.0 - x * 900.0, 128.0 - y * 900.0, (high(p) - 0.2) * 420.0), 0.0, 255.0)) / 255.0, 1.0);
}`;

/** The pattern's picture. It's drawn the first time `ready` is asked for once its shader is compiled. */
export interface Pattern {
  texture: WebGLTexture;
  readonly ready: boolean;
}

export function noise(gl: WebGL2RenderingContext): Pattern {
  const texture = gl.createTexture()!;
  const program = link(gl, WHOLE_VERTEX, NOISE_FRAGMENT);
  let drawn = false;
  return {
    texture,
    get ready() {
      if (!drawn && program.ready) {
        drawNoise(gl, texture, program);
        drawn = true;
      }
      return drawn;
    },
  };
}

function drawNoise(gl: WebGL2RenderingContext, texture: WebGLTexture, { program, at }: Program) {
  const hills = new Float32Array(HILLS * (HILLS * 2));
  let seed = 7;
  let row = 0;
  for (let cells = 4; cells <= HILLS; cells *= 2) {
    for (let i = 0; i < cells * cells; i++) {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      hills[(row + Math.floor(i / cells)) * HILLS + (i % cells)] = ((seed >>> 8) & 0xffff) / 0xffff;
    }
    row += cells;
  }
  const from = gl.createTexture()!;
  gl.activeTexture(gl.TEXTURE0 + UNITS.uNoise);
  gl.bindTexture(gl.TEXTURE_2D, from);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R32F, HILLS, HILLS * 2);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, HILLS, HILLS * 2, gl.RED, gl.FLOAT, hills);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

  // On another unit while it's drawn to.
  gl.activeTexture(gl.TEXTURE0 + UNITS.uMist);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texStorage2D(gl.TEXTURE_2D, 9, gl.RGBA8, NOISE, NOISE);
  gl.useProgram(program);
  gl.uniform1i(at.uHills, UNITS.uNoise);
  const target = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, target);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.BLEND);
  gl.disable(gl.CULL_FACE);
  gl.viewport(0, 0, NOISE, NOISE);
  gl.bindVertexArray(null);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(target);
  gl.deleteProgram(program);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.deleteTexture(from);

  gl.activeTexture(gl.TEXTURE0 + UNITS.uNoise);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
}
