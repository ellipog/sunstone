// The looks the world can have. A look may change the light, how things take it (`uStyle` in
// shaders.ts), and what's done to the whole picture afterwards, one pass after another. The passes know
// how far off each pixel is, so they can tell where edges are and where in the world a pixel lies.
import type { Daylight } from "./map";
import { mix, type Vec3 } from "./math";
import { HEAD, LIGHT, SHADOW } from "./shaders";

export interface Style {
  /** How much water mirrors. */
  mirror: number;
  /** How much leaves and plants move. */
  wind: number;
}

/** Something about a look anyone can change, from 0 to 1. */
export interface Knob {
  id: string;
  usual: number;
}

export interface Look {
  id: string;
  /** At most four of them. */
  knobs?: Knob[];
  light?(d: Daylight): Daylight;
  /** False if the sun casts none. */
  shadows?: false;
  style?: Partial<Style>;
  /** What's done to the picture, each a fragment shader's `main`. */
  passes: string[];
  /** Whether rays work out the light: see rays/. */
  traced?: true;
  /** Whether it moves by itself. */
  moves?: true;
}

export const USUAL: Style = { mirror: 1, wind: 0 };

const times = (v: Vec3, by: number | Vec3): Vec3 => v.map((n, k) => n * (typeof by === "number" ? by : by[k])) as Vec3;
const between = (a: Vec3, b: Vec3, t: number): Vec3 => a.map((n, k) => mix(n, b[k], t)) as Vec3;

/** What every pass can use. */
export const PASS = `${HEAD}
in vec2 vUv;
out vec4 oColor;
uniform sampler2D uPicture;    // what the pass before made, or the scene
uniform sampler2D uScene;      // the scene. How solid it is says where water is: 0 there
uniform highp sampler2D uDepth;
uniform mat4 uFromScreen;
uniform vec4 uFrame;           // its size in pixels, how many of them one of the page's is, and the angle between two
uniform vec4 uLens;            // how far off what's looked at is, and whether someone's walking
uniform vec4 uKnobs;
${LIGHT}
${SHADOW}
float depthAt(vec2 uv) { return textureLod(uDepth, uv, 0.0).r; }
bool isSky(float d) { return d >= 0.99999; }
// Where a pixel lies, from the eye.
vec3 placeAt(vec2 uv, float d) {
  vec4 p = uFromScreen * vec4(vec3(uv, d) * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
vec3 wayTo(vec2 uv) { return normalize(placeAt(uv, 0.5)); }
// The middle of one of the picture's own pixels, for a pass at a smaller size. Its pixels' middles lie
// just where several of the larger one's meet, and which of those it got would go by chance.
vec2 snapped(vec2 uv) { return (floor(uv * uFrame.xy + 0.25) + 0.5) / uFrame.xy; }
float bright(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec3 vivid(vec3 c, float by) { return max(mix(vec3(bright(c)), c, by), 0.0); }
`;

// Paint on a model is stronger than what it's a model of.
const PAINTED = `
void main() {
  vec3 c = texture(uPicture, vUv).rgb;
  c = vivid(c, 1.0 + uKnobs.w);
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.9 * uKnobs.w);
  oColor = vec4(clamp(c * 1.06, 0.0, 1.0), 1.0);
}`;

// The world as if it stood on a table, seen through a lens close to it: only a band of it is sharp.
const TILTED = `
float blurAt(vec2 uv) {
  float reach = 0.02 + 0.42 * uKnobs.y * uKnobs.y;
  float band = smoothstep(reach, reach + 0.42, abs(uv.y - uKnobs.z));
  // What sticks up from the band, or lies far behind it, isn't as far off as the ground beside it.
  float d = depthAt(uv);
  float off = isSky(d) ? 1e5 : length(placeAt(uv, d));
  float lens = clamp(abs(1.0 - uLens.x / off) * (uLens.y > 0.5 ? 0.6 : 0.8) * (1.0 - uKnobs.y) - 0.1, 0.0, 1.0);
  return max(band, lens);
}
void main() {
  // As wide on any screen, next to the picture's height.
  float most = 34.0 * uKnobs.x * uFrame.y / 900.0;
  float own = blurAt(vUv);
  vec3 sum = texture(uPicture, vUv).rgb;
  float all = 1.0;
  if (most * own > 0.5) {
    float turn = dither() * 6.2832;
    float lod = log2(1.0 + most * own * 0.24);
    for (int i = 0; i < 40; i++) {
      float k = sqrt((float(i) + 0.5) / 40.0);
      float a = turn + float(i) * 2.39996;
      vec2 at = vUv + vec2(cos(a), sin(a)) * k * most * own / uFrame.xy;
      // What's sharp keeps its own edge, and doesn't run out over what isn't.
      float w = smoothstep(0.0, 1.0, blurAt(at) / max(own, 0.02) + 0.15);
      vec3 c = textureLod(uPicture, at, lod).rgb;
      // Bright points spread out to discs, as a lens has them.
      w *= 1.0 + pow(bright(c), 5.0) * 4.0 * own;
      sum += c * w;
      all += w;
    }
  }
  vec2 rim = vUv - 0.5;
  oColor = vec4(sum / all * (1.04 - dot(rim, rim) * 0.3), 1.0);
}`;

/** What the light is in the game without anything added: the same from every side, and none from the sun. */
function even(d: Daylight): Daylight {
  if (!d.hasSun) return { ...d, sun: [0, 0, 0], sky: times(d.sky, 1.2) };
  return {
    ...d,
    sun: [0, 0, 0],
    sky: between([0.97, 0.97, 0.97], [0.2, 0.23, 0.36], d.night),
    base: [0.03, 0.03, 0.04],
    horizon: between([0.753, 0.847, 1], d.horizon, Math.max(d.night, d.horizon[0] > 0.85 ? 0.8 : 0)),
    zenith: between([0.47, 0.655, 1], d.zenith, d.night),
  };
}

export const LOOKS: Look[] = [
  { id: "standard", passes: [] },
  { id: "classic", light: even, shadows: false, style: { mirror: 0.12 }, passes: [] },
  {
    id: "toy", passes: [PAINTED, TILTED],
    knobs: [{ id: "blur", usual: 0.45 }, { id: "size", usual: 0.4 }, { id: "where", usual: 0.47 }, { id: "color", usual: 0.5 }],
  },
  {
    id: "traced", traced: true, passes: [], style: { mirror: 0, wind: 1 }, moves: true,
    knobs: [{ id: "light", usual: 0.5 }, { id: "beams", usual: 0.5 }, { id: "clouds", usual: 0.5 }, { id: "glow", usual: 0.5 }],
  },
];

export const lookOf = (id: string | null): Look => LOOKS.find((l) => l.id === id) ?? LOOKS[0];

/** A pass's whole fragment shader. */
export const passOf = (main: string) => PASS + main;

export const PASS_VERTEX = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;
