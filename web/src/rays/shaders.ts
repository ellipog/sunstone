// The ray traced look's shaders. The scene comes in with only its colours near by, and light is worked
// out here: `GATHER` sends rays through the grid of blocks for the light that comes from the sky, off
// other blocks and from lamps, a few for each pixel in each frame, and adds them up over many frames.
// `SMOOTH` evens out what noise is left. `SHADE` puts sun, light and mirrors together, with the air and
// the sky, and `DEVELOP` makes a picture of it, as film would.
import { PASS } from "../looks";
import { FLAME, GLASS, HIGH, ICE, LAMP, LAMPS, LAVA, LEAVES, METAL, PLANT, SMOOTH as SMOOTHED, WET, WIDE } from "./grid";

const LINEAR = `
vec3 undone(vec3 c) { return pow(max(c, 0.0), vec3(2.2)); }
// How bright the sun, or the moon, makes what faces it.
vec3 sunLight() { return uSunColor * mix(2.4, 0.9, uNight) * uHasSun; }
// The sky's own light from one way. At night there's always a little, or nothing could be seen.
vec3 skyLight(vec3 way) {
  // Without a sun it's from everywhere, and in the End most from above, so shapes can be told.
  if (uHasSun < 0.5) return undone(uSkyColor) * (isVoid() ? 0.9 + 0.75 * way.y : 0.34);
  vec3 c = undone(skyAt(vec3(way.x, abs(way.y), way.z)));
  return mix(c, vec3(bright(c)), 0.45) * 1.3 + vec3(0.011, 0.016, 0.03) * uNight;
}`;

const GRID = `
uniform highp sampler3D uCells;    // each cell's colour, and what it does to light
uniform highp sampler3D uBricks;   // whether there's anything in each 4 x 4 x 4 of them
uniform vec4 uGrid;                // its low corner, from the eye, and how many blocks a cell is wide
uniform highp ivec3 uTurn;         // where that corner is in it, as it goes round
const ivec3 SIZE = ivec3(${WIDE}, ${HIGH}, ${WIDE});

struct Hit { float far; vec3 n; vec3 color; int does; };

// What's in the cell at a place: its colour, and what it does.
vec4 cellAt(vec3 at, out int does) {
  ivec3 c = ivec3(floor((at - uGrid.xyz) / uGrid.w));
  does = 0;
  if (any(lessThan(c, ivec3(0))) || any(greaterThanEqual(c, SIZE))) return vec4(0.0);
  vec4 v = texelFetch(uCells, (c + uTurn) & (SIZE - 1), 0);
  does = int(v.a * 255.0 + 0.5) & 63;
  return v;
}

// Goes from cell to cell along a ray until something stops it. Glass it goes through colours it.
bool march(vec3 from, vec3 way, float most, int steps, float chance, out Hit h, inout vec3 through) {
  vec3 o = (from - uGrid.xyz) / uGrid.w;
  float limit = most / uGrid.w;
  way = mix(vec3(-1.0), vec3(1.0), step(0.0, way)) * max(abs(way), 1e-5);
  ivec3 go = ivec3(sign(way));
  vec3 up = vec3(greaterThan(go, ivec3(0)));
  vec3 inv = 1.0 / abs(way);
  ivec3 c = ivec3(floor(o));
  ivec3 first = c;
  vec3 side = (vec3(c) + up - o) / way;
  float t = 0.0;
  int axis = 1;
  h.far = most;
  h.n = vec3(0.0);
  h.color = vec3(0.0);
  h.does = 0;
  for (int i = 0; i < steps; i++) {
    if (t > limit || any(lessThan(c, ivec3(0))) || any(greaterThanEqual(c, SIZE))) return false;
    ivec3 w = (c + uTurn) & (SIZE - 1);
    if (texelFetch(uBricks, w >> 2, 0).r == 0.0) {
      // Nothing in all of these, so it's straight to their far side.
      vec3 past = (vec3(((c >> 2) + ivec3(up)) << 2) - o) / way;
      axis = past.x < past.y ? (past.x < past.z ? 0 : 2) : past.y < past.z ? 1 : 2;
      t = past[axis];
      ivec3 b = c >> 2;
      c = clamp(ivec3(floor(o + way * t)), b << 2, (b << 2) + 3);
      c[axis] = go[axis] > 0 ? (b[axis] + 1) << 2 : (b[axis] << 2) - 1;
      side = (vec3(c) + up - o) / way;
      continue;
    }
    int next = side.x < side.y ? (side.x < side.z ? 0 : 2) : side.y < side.z ? 1 : 2;
    if (c != first) {
      vec4 v = texelFetch(uCells, w, 0);
      int all = int(v.a * 255.0 + 0.5);
      int does = all & 63;
      bool stops = does >= 10 && !(does >= ${FLAME} && does < ${LAVA});
      if (stops && all > 63) {
        // Only half of it is there.
        float ya = o.y + way.y * t - float(c.y);
        float yb = o.y + way.y * side[next] - float(c.y);
        stops = (all & 64) != 0 ? min(ya, yb) < 0.49 : max(ya, yb) > 0.51;
      } else if (does == ${LEAVES}) stops = fract(chance + float(i) * 0.618034) < 0.45;
      else if (does == ${GLASS}) through *= v.rgb * v.rgb;
      if (stops) {
        h.far = t * uGrid.w;
        h.n[axis] = -float(go[axis]);
        h.color = undone(v.rgb);
        h.does = does;
        return true;
      }
    }
    axis = next;
    t = side[axis];
    c[axis] += go[axis];
    side[axis] += inv[axis];
  }
  return false;
}
bool isLit(int does) { return does >= ${LAMP}; }
float levelOf(int does) { return float(does & 15) / 15.0; }
`;

const NEAR = `
// Which way what's at a pixel faces, by the nearer of its neighbours on each side. A block's side is exactly
// along one axis, and a plant is lit as the ground under it.
vec3 faced(vec2 uv, vec3 p, out bool grows) {
  grows = false;
  vec2 s = 1.0 / uFrame.xy;
  vec3 r = placeAt(uv + vec2(s.x, 0.0), depthAt(uv + vec2(s.x, 0.0))) - p;
  vec3 l = p - placeAt(uv - vec2(s.x, 0.0), depthAt(uv - vec2(s.x, 0.0)));
  vec3 u = placeAt(uv + vec2(0.0, s.y), depthAt(uv + vec2(0.0, s.y))) - p;
  vec3 b = p - placeAt(uv - vec2(0.0, s.y), depthAt(uv - vec2(0.0, s.y)));
  vec3 n = normalize(cross(dot(r, r) < dot(l, l) ? r : l, dot(u, u) < dot(b, b) ? u : b));
  vec3 a = abs(n);
  float most = max(a.x, max(a.y, a.z));
  // On an edge the nearest two may be of two different sides, which gives a slant that isn't there. One of
  // the other pairs is then of the side it's really on.
  for (int i = 0; i < 4 && most <= 0.985; i++) {
    vec3 m = normalize(cross((i & 1) == 0 ? r : l, (i & 2) == 0 ? u : b));
    vec3 c = abs(m);
    float much = max(c.x, max(c.y, c.z));
    if (much > 0.985) {
      n = m;
      a = c;
      most = much;
    }
  }
  if (most > 0.93) return a.x == most ? vec3(sign(n.x), 0.0, 0.0) : a.y == most ? vec3(0.0, sign(n.y), 0.0) : vec3(0.0, 0.0, sign(n.z));
  // A plant may lean over into the next cell.
  for (int i = 0; i < 9; i++) {
    vec2 o = vec2(float(((i + 4) % 9) % 3 - 1), float(((i + 4) % 9) / 3 - 1)) * 0.3;
    int does;
    cellAt(p + vec3(o.x, 0.0, o.y), does);
    if (does == ${PLANT} || (i == 0 && does == ${LEAVES})) {
      grows = true;
      return vec3(0.0, 1.0, 0.0);
    }
  }
  return n;
}
`;

/** What `GATHER` puts out: which way each pixel faces and how far off it is, and the light there. */
const TWO = PASS.replace("out vec4 oColor;", "layout(location = 0) out vec4 oGuide;\nlayout(location = 1) out vec4 oLight;");

export const GATHER = `${TWO}${LINEAR}${GRID}${NEAR}
uniform highp sampler2D uGuide;    // the last frame's, and its light: how much, and from how many frames
uniform highp sampler2D uLight;
uniform mat4 uBefore;              // the last frame's way from places to the screen, and how far the eye has come since
uniform vec3 uMoved;
uniform float uSame;               // 1 if it's the very same view

uniform vec4 uRays;                // which frame this is, how many count at most, how many rays now, how much of the old to keep
uniform vec4 uLamps[${LAMPS * 2}];  // where each is, from the eye, and how much of its place it fills. Then its light
uniform int uLit;                  // how many there are

// Numbers that are spread evenly, for one pixel over many frames.
uint mixed(uint v) {
  v = v * 747796405u + 2891336453u;
  v = ((v >> ((v >> 28u) + 4u)) ^ v) * 277803737u;
  return (v >> 22u) ^ v;
}
uint pixel;
float turn_;
float even(int k) {
  float start = float(mixed(pixel + uint(k) * 2654435769u)) / 4294967296.0;
  const float STEPS[8] = float[8](0.7548776662, 0.5698402910, 0.8191725134, 0.6710436067, 0.5497004779, 0.8566748839, 0.7338918566, 0.6287067210);
  return fract(start + turn_ * STEPS[k & 7]);
}
// A way out from a side, most often straight out.
vec3 outwards(vec3 n, float a, float b) {
  float r = sqrt(a);
  float w = b * 6.2831853;
  vec3 t = normalize(abs(n.y) < 0.9 ? cross(n, vec3(0.0, 1.0, 0.0)) : cross(n, vec3(1.0, 0.0, 0.0)));
  return normalize(t * (r * cos(w)) + cross(n, t) * (r * sin(w)) + n * sqrt(max(1.0 - a, 0.0)));
}
// The light of one lamp at a place, picked by how much it matters there, if nothing's in the way.
vec3 lampAt(vec3 p, vec3 n, int k) {
  if (uLit == 0) return vec3(0.0);
  float sum = 0.0;
  float best = 0.0;
  int which = -1;
  float roll = even(k);
  for (int i = 0; i < 10; i++) {
    int m = min(int(fract(even(k + 1) + float(i) * 0.6180339887) * float(uLit)), uLit - 1);
    vec3 to = uLamps[m * 2].xyz - p;
    float d = dot(to, to);
    float w = bright(uLamps[m * 2 + 1].rgb) * max(dot(normalize(to), n) + 0.08, 0.0) / (d + 0.6);
    if (w <= 0.0) continue;
    sum += w;
    // Each takes the place of the last by its share, with one roll for all.
    float share = w / sum;
    if (roll < share) {
      which = m;
      best = w;
      roll /= share;
    } else roll = (roll - share) / (1.0 - share);
  }
  if (which < 0) return vec3(0.0);
  vec4 l = uLamps[which * 2];
  vec3 aim = l.xyz + (vec3(even(k + 2), even(k + 3), even(k + 4)) - 0.5) * (l.w > 0.5 ? 0.9 : 0.35);
  vec3 to = aim - p;
  float far = length(to);
  Hit h;
  vec3 through = vec3(1.0);
  if (march(p, to / far, max(far - (l.w > 0.5 ? 1.0 : 0.3), 0.05), 40, even(k + 5), h, through)) return vec3(0.0);
  float w = max(dot(to / far, n), 0.0) / (far * far + 0.6);
  return uLamps[which * 2 + 1].rgb * through * w / max(best, 1e-6) * sum * float(uLit) / 10.0;
}
// What a ray that hit something brings back: what the sun and the sky make of it, or its own glow.
vec3 glowOf(Hit h) { return h.does >= ${LAVA} ? h.color * 3.4 * levelOf(h.does) : vec3(0.0); }
vec3 bounced(vec3 at, vec3 way, Hit h, int k) {
  vec3 p = at + way * h.far + h.n * 0.02;
  vec3 light = vec3(0.0);
  float facing = dot(h.n, uSun);
  if (facing > 0.0 && uHasSun > 0.5) light += sunLight() * facing * sunlit(p, h.n, 1.0);
  // One more ray from there finds what else is on it.
  vec3 out_ = outwards(h.n, even(k), even(k + 1));
  Hit g;
  vec3 through = vec3(1.0);
  if (march(p, out_, 40.0 * uGrid.w, 28, even(k + 2), g, through)) light += glowOf(g) + (uHasSun < 0.5 ? undone(uSkyColor) * 0.12 : vec3(0.0));
  else light += skyLight(out_) * through;
  return h.color * light + glowOf(h);
}
void main() {
  vec2 uv = snapped(vUv);
  float d = depthAt(uv);
  oGuide = vec4(0.0, 0.0, 0.0, 1e6);
  oLight = vec4(0.0);
  if (isSky(d)) return;
  vec3 p = placeAt(uv, d);
  bool grows;
  vec3 n = faced(uv, p, grows);
  float off = length(p);
  oGuide = vec4(n, off);
  if (!isNear(p)) return;
  vec4 old = vec4(0.0);
  vec4 q = uBefore * vec4(p + uMoved, 1.0);
  // At rest a pixel goes on from itself. Worked out, it'd sometimes come to the one beside it.
  vec2 at = uSame > 0.5 ? vUv : q.xy / q.w * 0.5 + 0.5 + vUv - uv;
  if (q.w > 0.0 && at.x >= 0.0 && at.y >= 0.0 && at.x <= 1.0 && at.y <= 1.0) {
    vec4 g = textureLod(uGuide, at, 0.0);
    if (abs(g.w - length(p + uMoved)) < 0.02 * off + 0.06 && dot(g.xyz, n) > 0.7) old = textureLod(uLight, at, 0.0);
  }

  pixel = mixed(uint(gl_FragCoord.x) + mixed(uint(gl_FragCoord.y)));
  // From just off its side, or the ray would start in the block itself.
  vec3 from = p + n * (0.012 + off * 0.0006) - p / off * 0.004;
  vec3 sum = vec3(0.0);
  int rays = int(uRays.z);
  for (int i = 0; i < rays; i++) {
    turn_ = uRays.x * uRays.z + float(i);
    vec3 way = outwards(n, even(0), even(1));
    Hit h;
    vec3 through = vec3(1.0);
    vec3 got = march(from, way, 80.0 * uGrid.w, 64, even(2), h, through) ? bounced(from, way, h, 3) : skyLight(way);
    got = min(got * through, vec3(5.0));
    // Where there's no sky there's still some light everywhere, or most of it would be black.
    if (isCut()) got += mix(undone(uSkyColor), vec3(0.4), 0.4) * 0.6;
    sum += got + min(lampAt(from, n, 8), vec3(9.0));
  }
  sum /= float(rays);
  float count = min(old.a * uRays.w, uRays.y);
  oLight = vec4(mix(old.rgb, sum, 1.0 / (count + 1.0)), count + 1.0);
}`;

export const SMOOTH = `${PASS}
uniform highp sampler2D uGuide;
uniform float uStep;               // how many pixels apart what's looked at is
void main() {
  vec4 own = textureLod(uPicture, vUv, 0.0);
  vec4 g = textureLod(uGuide, vUv, 0.0);
  oColor = own;
  if (g.w > 9e5 || own.a < 0.5) return;
  vec2 s = uStep / vec2(textureSize(uPicture, 0));
  vec3 p = wayTo(snapped(vUv)) * g.w;
  float b = bright(own.rgb);
  // The more frames there are in it, the less there's left to even out, and the more of it is real.
  float loose = 1.6 * (b + 0.04) / sqrt(own.a) + 0.004;
  const float NEAR_[3] = float[3](0.375, 0.25, 0.0625);
  vec3 sum = own.rgb * NEAR_[0] * NEAR_[0];
  float all = NEAR_[0] * NEAR_[0];
  for (int y = -2; y <= 2; y++) {
    for (int x = -2; x <= 2; x++) {
      if (x == 0 && y == 0) continue;
      vec2 at = vUv + vec2(float(x), float(y)) * s;
      if (at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0) continue;
      vec4 h = textureLod(uGuide, at, 0.0);
      if (h.w > 9e5 || dot(h.xyz, g.xyz) < 0.9) continue;
      float plane = abs(dot(wayTo(snapped(at)) * h.w - p, g.xyz));
      vec4 c = textureLod(uPicture, at, 0.0);
      float w = NEAR_[abs(x)] * NEAR_[abs(y)] * exp(-plane * 60.0 / (1.0 + g.w * 0.12)) * exp(-abs(bright(c.rgb) - b) / loose) * step(0.5, c.a);
      sum += c.rgb * w;
      all += w;
    }
  }
  oColor = vec4(sum / all, own.a);
}`;

/** How much of the way to each pixel the sun is on, for beams of it. */
export const AIR = `${PASS}
void main() {
  vec2 uv = snapped(vUv);
  float d = depthAt(uv);
  vec3 way = wayTo(uv);
  float long_ = isSky(d) ? 400.0 : length(placeAt(uv, d));
  oColor = vec4(0.6, long_ / 400.0, 0.0, 1.0);
  if (uTexel <= 0.0 || uHasSun < 0.5 || uPlace.w < 0.5) return;
  float to = min(long_, uLens.y > 0.5 ? 100.0 : uLens.x + 80.0);
  float from = max(0.0, to - 170.0);
  float sum = 0.0;
  float step_ = (to - from) / 24.0;
  float t = from + step_ * dither();
  for (int i = 0; i < 24; i++, t += step_) {
    vec4 q = uShadowView * vec4(way * t, 1.0);
    vec3 u = q.xyz * 0.5 + 0.5;
    vec2 in_ = abs(q.xy);
    sum += max(in_.x, in_.y) > 0.98 ? 1.0 : textureLod(uShadow, vec3(u.xy, u.z - 0.0004), 0.0);
  }
  oColor.r = sum / 24.0;
}`;

const CLOUDS = `
const float CLOUDS_AT = 260.0;
float cloud(vec2 w, float lod) {
  vec2 go = vec2(uPlace.z * 2.2, uPlace.z * 0.7);
  float a = textureLod(uNoise, (w + go) / 4096.0, lod).b;
  float b = textureLod(uNoise, (w.yx + go * 1.4) / 1024.0, lod).b;
  float c = textureLod(uNoise, (w + go * 1.9) / 256.0, lod).b;
  return a * 0.52 + b * 0.32 + c * 0.16;
}
float thick(float at) { float low = 0.72 - 0.44 * uKnobs.z; return uKnobs.z < 0.01 ? 0.0 : smoothstep(low, low + 0.2, at); }
// How much sun the clouds over a place let through.
float shade(vec3 p) {
  float day = (1.0 - uNight) * uHasSun;
  if (day <= 0.0 || isVoid() || isCut()) return 1.0;
  return 1.0 - 0.72 * day * thick(cloud(p.xz + uPlace.xy + uSun.xz / max(uSun.y, 0.12) * (CLOUDS_AT - uEyeHeight - p.y), 0.0));
}
vec3 gold() { return mix(vec3(1.0, 0.9, 0.76), vec3(1.0, 0.5, 0.2), 1.0 - smoothstep(0.1, 0.55, uSun.y)); }
// The sky one way: its colour, the sun's glow in it, and clouds.
vec3 heaven(vec3 look) {
  vec3 c = undone(skyAt(look));
  if (uHasSun < 0.5) return c;
  float day = 1.0 - uNight;
  float ahead = max(dot(look, uSun), 0.0);
  c = mix(c, c * vec3(0.66, 0.86, 1.14), 0.7 * smoothstep(0.1, 0.55, uSun.y) * day);
  c += gold() * (pow(ahead, 6.0) * 0.22 + pow(ahead, 60.0) * 0.8) * day;
  if (look.y > 0.012 && uEyeHeight < CLOUDS_AT - 10.0) {
    float t = (CLOUDS_AT - uEyeHeight) / look.y;
    vec2 w = look.xz * t + uPlace.xy;
    float lod = clamp(log2(t / 1500.0), 0.0, 4.0);
    float at = cloud(w, lod);
    float much = thick(at);
    // Where less of it lies on the way to the sun it's lit, and its rim shines before the sun.
    float lit_ = clamp(0.55 + (at - cloud(w + uSun.xz * 95.0, lod)) * 5.0, 0.0, 1.0);
    vec3 body = mix(undone(uHorizon) * vec3(0.5, 0.6, 0.78), mix(vec3(1.5), gold() * 2.0, 0.25 + 0.6 * (1.0 - smoothstep(0.1, 0.55, uSun.y))), lit_) * mix(0.03, 1.0, day);
    body += gold() * pow(ahead, 10.0) * (1.0 - much) * 2.0 * day;
    c = mix(c, body, much * 0.93 * exp(-t / 5600.0) * smoothstep(0.012, 0.1, look.y));
  }
  return c;
}`;

/** The light on each pixel: what the rays found, and the sun. Nothing where they don't go. */
export const LIGHTEN = `${PASS}${LINEAR}${GRID}${NEAR}${CLOUDS}
uniform highp sampler2D uGuide;
uniform highp sampler2D uLight;
uniform highp sampler2D uShadowDepth;  // the shadow map again, for how far off what shades a place is

// How much sun reaches a place. The further off what's before it is, the softer its shadow.
float softly(vec3 p, vec3 n) {
  if (uPlace.w < 0.5) return 1.0;
  if (uTexel <= 0.0) return sunlit(p, n, 1.0);
  vec4 q = uShadowView * vec4(p + n * (0.05 + uTexel * 1.5), 1.0);
  float fade = max(uShadowFar, smoothstep(0.72, 0.96, length(q.xy - uMarks.yz) * uMarks.w));
  float near = 1.0;
  if (fade < 1.0) {
    vec3 u = q.xyz * 0.5 + 0.5;
    float across = uTexel * float(textureSize(uShadow, 0).x);
    float deep = 0.5 * length(vec3(uShadowView[0].z, uShadowView[1].z, uShadowView[2].z));
    float gap = 0.42 * deep;
    float turn = dither() * 6.2832;
    float sum = 0.0;
    float count = 0.0;
    for (int i = 0; i < 9; i++) {
      float r = sqrt((float(i) + 0.5) / 9.0) * 1.1 / across;
      float a = turn + float(i) * 2.39996;
      float z = textureLod(uShadowDepth, u.xy + vec2(cos(a), sin(a)) * r, 0.0).r;
      if (z < u.z - gap) { sum += z; count += 1.0; }
    }
    if (count > 0.5) {
      float before = (u.z - sum / count) / deep;
      float wide = clamp(before * 0.035, 0.6 * uTexel, 1.3) / across;
      near = 0.0;
      for (int i = 0; i < 18; i++) {
        float r = sqrt((float(i) + 0.5) / 18.0) * wide;
        float a = turn + float(i) * 2.39996;
        near += textureLod(uShadow, vec3(u.xy + vec2(cos(a), sin(a)) * r, u.z - gap * 0.6), 0.0);
      }
      near /= 18.0;
    } else {
      // Few are looked at, so finding nothing doesn't mean there's nothing: a leaf or a blade is easily missed.
      near = 0.0;
      for (int i = 0; i < 4; i++) near += textureLod(uShadow, vec3(u.xy + (vec2(float(i & 1), float(i >> 1)) - 0.5) * 1.5 * uTexel / across, u.z - gap * 0.6), 0.0);
      near *= 0.25;
    }
  }
  if (fade > 0.0) near = mix(near, overLand(p, n, 1.0), fade);
  return near;
}
// The light the rays found around a pixel, from those of the pixels beside it that lie on the same side.
vec4 gathered(vec3 p, vec3 n) {
  vec2 size = vec2(textureSize(uLight, 0));
  vec2 at = vUv * size - 0.5;
  vec2 base = floor(at);
  vec2 f = at - base;
  vec4 sum = vec4(0.0);
  float all = 0.0;
  vec4 any_ = vec4(0.0);
  float best = 1e9;
  for (int i = 0; i < 4; i++) {
    vec2 o = vec2(float(i & 1), float(i >> 1));
    vec2 uv = (base + o + 0.5) / size;
    vec4 g = textureLod(uGuide, uv, 0.0);
    vec4 l = textureLod(uLight, uv, 0.0);
    float plane = abs(dot(wayTo(snapped(uv)) * g.w - p, n)) + (1.0 - dot(g.xyz, n)) * 2.0;
    if (l.a > 0.5 && plane < best) { best = plane; any_ = l; }
    float w = (mix(1.0 - f.x, f.x, o.x) * mix(1.0 - f.y, f.y, o.y) + 1e-3) * exp(-plane * 24.0 / (1.0 + length(p) * 0.06)) * step(0.5, l.a);
    sum += l * w;
    all += w;
  }
  return all > 1e-4 ? sum / all : any_;
}
void main() {
  oColor = vec4(0.0);
  float d = depthAt(vUv);
  if (isSky(d)) return;
  vec3 p = placeAt(vUv, d);
  if (!isNear(p)) return;
  bool grows;
  vec3 n = faced(vUv, p, grows);
  float facing = max(dot(n, uSun), 0.0);
  // Leaves and blades let some of it through, and a plant doesn't stand in its own shadow.
  int does;
  int in_;
  cellAt(p - n * 0.06, does);
  cellAt(p, in_);
  // The side of a block lies right between two cells. What grows in the one before it has nothing to do with
  // it: the ground under a plant has that plant's shadow on it, and every other.
  vec3 w = p + vec3(uPlace.x, uEyeHeight, uPlace.y);
  float between = abs(fract(dot(w, abs(n)) + 0.5) - 0.5);
  bool isSide = !grows && max(abs(n.x), max(abs(n.y), abs(n.z))) > 0.985 && between < 0.03 + length(p) * 0.0006;
  if (isSide) grows = false;
  else grows = grows || in_ == ${PLANT} || in_ == ${LEAVES};
  if (grows || does == ${LEAVES}) facing = mix(facing, 0.8, 0.5);
  // A leaf that's lit from behind gets it through the others, not from right behind itself.
  if (isSide && does == ${LEAVES} && dot(n, uSun) <= 0.0) grows = true;
  vec3 light = gathered(p, n).rgb + 0.006;
  if (facing > 0.0 && uHasSun > 0.5) light += sunLight() * facing * softly(grows ? p + uSun * 0.85 : p, n) * shade(p);
  oColor = vec4(light, 1.0);
}`;

export const SHADE = `${PASS}${LINEAR}${GRID}${NEAR}${CLOUDS}
uniform highp sampler2D uLight;        // what LIGHTEN made
uniform highp sampler2D uAir;
uniform highp sampler2D uLast;         // the last frame, for what's mirrored
uniform mat4 uBefore;
uniform vec3 uMoved;

// The light on a pixel. One on an edge has the colours of both sides in it, but is as far off as only one of
// them, and which goes by chance. So it takes some of the light on each, or every other one would be too
// bright or too dark.
vec3 lightOn(vec3 p, vec3 n) {
  vec2 s = 1.0 / uFrame.xy;
  vec4 own = textureLod(uLight, vUv, 0.0);
  float reach = 0.02 + length(p) * uFrame.w * 2.5;
  bool edge = false;
  for (int i = 0; i < 4 && !edge; i++) {
    vec2 at = vUv + vec2(float(i == 0) - float(i == 1), float(i == 2) - float(i == 3)) * s;
    float d = depthAt(at);
    edge = isSky(d) || abs(dot(placeAt(at, d) - p, n)) > reach;
  }
  vec4 sum = own * 2.0;
  float all = own.a * 2.0;
  vec3 least = vec3(1e3);
  vec3 most = vec3(0.0);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      if (x == 0 && y == 0) continue;
      vec4 l = textureLod(uLight, vUv + vec2(float(x), float(y)) * s, 0.0);
      float w = (x == 0 || y == 0 ? 1.0 : 0.6) * l.a;
      sum += l * w;
      all += w;
      if (l.a > 0.5) {
        least = min(least, l.rgb);
        most = max(most, l.rgb);
      }
    }
  }
  // No light falls on one pixel alone, so none is brighter or darker than all of those around it.
  if (!edge) return most.r > 0.0 ? clamp(own.rgb, least, most) : own.rgb;
  return all > 0.0 ? sum.rgb / all : own.rgb;
}
// How much of a pixel is water. On its rim only a part is, and there the picture's as solid as that says.
// A leaf's edge isn't quite solid either, but has none beside it.
float waterIn(float solid) {
  if (solid < 0.03) return 1.0;
  if (solid > 0.97) return 0.0;
  vec2 s = 1.0 / uFrame.xy;
  float least = min(min(textureLod(uScene, vUv + vec2(s.x, 0.0), 0.0).a, textureLod(uScene, vUv - vec2(s.x, 0.0), 0.0).a), min(textureLod(uScene, vUv + vec2(0.0, s.y), 0.0).a, textureLod(uScene, vUv - vec2(0.0, s.y), 0.0).a));
  return least < 0.03 ? 1.0 - solid : 0.0;
}
// What a ray that's thrown back from something shows: what it hits, as it was in the last frame if that's on
// the screen, or as the grid has it. Past the grid it goes by the screen alone.
vec3 mirrored(vec3 p, vec3 way) {
  Hit h;
  vec3 through = vec3(1.0);
  if (march(p, way, 200.0 * uGrid.w, 90, 0.3, h, through)) {
    vec3 at = p + way * h.far;
    vec4 q = uBefore * vec4(at + uMoved, 1.0);
    vec2 uv = q.xy / q.w * 0.5 + 0.5;
    if (q.w > 0.0 && uv.x > 0.005 && uv.y > 0.005 && uv.x < 0.995 && uv.y < 0.995) {
      vec4 c = uToScreen * vec4(at, 1.0);
      float d = depthAt(c.xy / c.w * 0.5 + 0.5);
      if (!isSky(d) && abs(length(placeAt(c.xy / c.w * 0.5 + 0.5, d)) - length(at)) < 0.7 * uGrid.w + 0.01 * length(at)) return textureLod(uLast, uv, 0.0).rgb * through;
    }
    vec3 n = h.n;
    float facing = max(dot(n, uSun), 0.0);
    vec3 light = skyLight(n) * (0.55 + 0.35 * n.y) + sunLight() * facing * sunlit(at + n * 0.02, n, 1.0);
    return (h.color * light + (isLit(h.does) ? h.color * 3.0 * levelOf(h.does) : vec3(0.0))) * through;
  }
  float t = 3.0 + 3.0 * dither();
  float step_ = 6.0;
  for (int i = 0; i < 22; i++) {
    vec3 at = p + way * t;
    vec4 c = uToScreen * vec4(at, 1.0);
    vec2 uv = c.xy / c.w * 0.5 + 0.5;
    if (c.w <= 0.0 || uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) break;
    float d = depthAt(uv);
    if (!isSky(d) && c.z / c.w * 0.5 + 0.5 > d) {
      float behind = length(at) - length(placeAt(uv, d));
      if (behind > step_ * 2.0 + 4.0) break;
      vec4 q = uBefore * vec4(at + uMoved, 1.0);
      return textureLod(uLast, clamp(q.xy / q.w * 0.5 + 0.5, 0.0, 1.0), 0.0).rgb * through;
    }
    step_ *= 1.22;
    t += step_;
  }
  return heaven(way) * through;
}
void main() {
  vec4 s = texture(uScene, vUv);
  float d = depthAt(vUv);
  vec3 look = wayTo(vUv);
  float day = (1.0 - uNight) * uHasSun;
  vec3 c;
  float off = 400.0;
  // Down a hole that's too deep to see the end of there's no sky.
  if (isSky(d) && look.y < -0.001 && !isVoid()) {
    c = undone(s.rgb);
    off = 0.0;
  } else if (isSky(d)) c = undone(s.rgb) * (uHasSun > 0.5 ? 0.0 : 1.0) + (uHasSun > 0.5 ? max(heaven(look), max(undone(s.rgb) - undone(skyAt(look)), 0.0) * 2.0) : vec3(0.0));
  else {
    vec3 p = placeAt(vUv, d);
    off = length(p);
    bool grows;
    vec3 n = faced(vUv, p, grows);
    vec3 color = undone(s.rgb);
    int does;
    vec4 cell = cellAt(p - n * 0.06, does);
    float water = waterIn(s.a);
    // Clouds' shadows drift over the land.
    float under = shade(p);
    if (isBare(p)) {
      int in_;
      cellAt(p, in_);
      vec3 own = color;
      c = own * lightOn(p, n);
      int glows = isLit(does) ? does : isLit(in_) ? in_ : 0;
      // What glows is paler than its colour would have it, as anything that bright is.
      float strong = glows >= ${LAVA} ? 0.75 : glows >= ${FLAME} ? 4.2 : 2.4;
      if (glows != 0) c = max(c, mix(own, sqrt(own), glows >= ${LAVA} ? 0.1 : 0.3) * (0.3 + strong * smoothstep(0.12, 0.8, bright(s.rgb))) * levelOf(glows));
    } else c = color * (uHasSun > 0.5 ? mix(1.62, 1.1, uNight) : 1.0) * mix(1.0, under, 0.6);
    if (water > 0.0 || (does == ${WET} && n.y > 0.5)) {
      vec3 without = c;
      if (water <= 0.0) water = 1.0;
      // On its rim what's nearest may be the shore, but it's water that mirrors.
      if (water < 1.0) n = vec3(0.0, 1.0, 0.0);
      vec3 up = n;
      bool flat_ = n.y > 0.8;
      if (flat_ && (does == ${WET} || does == 0 || !isNear(p))) {
        vec2 w = p.xz + uPlace.xy;
        float calm = exp(-off / 170.0);
        float lod = log2(1.0 + off / 60.0);
        vec2 a = textureLod(uNoise, vec2(dot(w, vec2(0.83, 0.55)), dot(w, vec2(-0.55, 0.83))) / 23.0 + uPlace.z * vec2(0.021, 0.013), lod).rg;
        vec2 b = textureLod(uNoise, vec2(dot(w, vec2(0.36, -0.93)), dot(w, vec2(0.93, 0.36))) / 57.0 - uPlace.z * vec2(0.009, 0.014), lod).rg;
        up = normalize(vec3((a + b - 1.0) * 0.17 * calm, 1.0).xzy);
        // What's left of the look down into it is dim, and less blue than the game paints it.
        c = mix(vec3(bright(c)), c, 0.6) * vec3(0.55, 0.88, 0.95) * mix(1.0, 0.5, uNight);
      }
      vec3 r = reflect(look, up);
      if (flat_) r.y = abs(r.y) + 0.004;
      float much = flat_ ? 0.03 + 0.97 * pow(1.0 - max(dot(-look, up), 0.0), 4.2) : 0.05 + 0.95 * pow(1.0 - abs(dot(look, n)), 5.0);
      c = mix(c, mirrored(p + n * 0.03, normalize(r)), clamp(much, 0.0, 0.94));
      // The sun itself, as a path of glitter.
      if (flat_) c += gold() * sunLight() * pow(max(dot(r, uSun), 0.0), 420.0) * 14.0 * under * (uPlace.w > 0.5 ? sunlit(p, n, 1.0) : 1.0);
      c = mix(without, c, water);
    } else if (does == ${METAL} || does == ${SMOOTHED} || does == ${ICE}) {
      vec3 r = reflect(look, n);
      float grazing = pow(1.0 - max(dot(-look, n), 0.0), 5.0);
      vec3 much = does == ${METAL} ? mix(vec3(0.62) * normalize(undone(cell.rgb) + 0.02) * 1.5, vec3(1.0), grazing) : vec3((does == ${ICE} ? 0.09 : 0.045) + 0.7 * grazing);
      vec3 seen = mirrored(p + n * 0.03, r);
      c = does == ${METAL} ? c * 0.45 + seen * min(much, vec3(1.0)) * 0.62 : mix(c, seen, min(much, vec3(0.9)));
    }
    // The mist past the end of the land is lit as if it all lay flat, or its foot would be a wall in shade.
    float edge = explored(p);
    if (edge < 2.6) {
      vec3 flat_ = isBare(p) ? skyLight(vec3(0.0, 1.0, 0.0)) * 0.9 + sunLight() * max(uSun.y, 0.0) * under : vec3((uHasSun > 0.5 ? mix(1.62, 1.1, uNight) : 1.0) * mix(1.0, under, 0.6));
      c = mix(color * flat_, c, clearOf(p, edge));
    }
    if (uHasSun > 0.5) c = mix(c, undone(horizon(look)) * vec3(0.58, 0.76, 1.0), (1.0 - exp(-max(off - max(uLens.x * 1.2, 60.0), 0.0) / 2600.0)) * 0.85);
  }
  if (uHasSun > 0.5) {
    // Air that the sun is on, brightest towards it.
    vec2 t = 1.0 / vec2(textureSize(uAir, 0));
    float lit_ = (textureLod(uAir, vUv + t * vec2(0.7, 0.3), 0.0).r + textureLod(uAir, vUv + t * vec2(-0.3, 0.7), 0.0).r + textureLod(uAir, vUv + t * vec2(-0.7, -0.3), 0.0).r + textureLod(uAir, vUv + t * vec2(0.3, -0.7), 0.0).r) * 0.25;
    float ahead = max(dot(look, uSun), 0.0);
    float air = (1.0 - exp(-min(off, 260.0) / 190.0)) * (uLens.y > 0.5 ? 1.0 : 0.45);
    float low = 1.0 - smoothstep(0.1, 0.6, uSun.y);
    c += mix(gold(), vec3(0.3, 0.42, 0.75) * 0.12, uNight) * lit_ * lit_ * air * (0.045 + 0.75 * pow(ahead, 5.0)) * (0.7 + 0.9 * low) * uKnobs.y * 2.0;
  }
  oColor = vec4(min(c, vec3(40.0)), 1.0);
}`;

export const DEVELOP = `${PASS}
vec3 soft(vec2 uv, float lod) {
  vec2 s = 0.75 * exp2(lod) / uFrame.xy;
  return (textureLod(uPicture, uv + s, lod).rgb + textureLod(uPicture, uv - s, lod).rgb + textureLod(uPicture, uv + vec2(s.x, -s.y), lod).rgb + textureLod(uPicture, uv + vec2(-s.x, s.y), lod).rgb) * 0.25;
}
void main() {
  vec3 c = texture(uPicture, vUv).rgb;
  vec3 glow = vec3(0.0);
  float all = 0.0;
  for (int i = 1; i < 8; i++) {
    float w = exp2(-float(i) * 0.35);
    glow += soft(vUv, float(i)) * w;
    all += w;
  }
  glow /= all;
  c = mix(c, glow, 0.16 * uKnobs.w) + max(glow - 0.9, 0.0) * 0.45 * uKnobs.w;
  // The eye gets used to the dark, and to the light, though never all the way.
  vec3 whole = vec3(0.0);
  for (int i = 0; i < 9; i++) whole += textureLod(uPicture, vec2(0.17 + 0.33 * float(i % 3), 0.17 + 0.33 * float(i / 3)), 7.0).rgb;
  float used = clamp(pow(0.27 / max(bright(whole / 9.0), 0.012), 0.55), 0.6, isCut() ? 2.0 : 2.6);
  c *= used * exp2((uKnobs.x - 0.5) * 3.0) * 0.88;
  // Bright light bends towards white as film does, and never stops flat.
  c = c * (2.51 * c + 0.03) / (c * (2.43 * c + 0.59) + 0.14);
  c = pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
  float b = bright(c);
  c = mix(c, c * vec3(0.93, 1.0, 1.08), (1.0 - smoothstep(0.0, 0.45, b)) * 0.5);
  c = mix(c, c * vec3(1.04, 1.0, 0.94), smoothstep(0.45, 1.0, b) * 0.6);
  vec2 rim = vUv - 0.5;
  // Netherrack all around would leave nothing but red.
  c = vivid(c, isCut() ? 0.74 : 1.03) * (1.03 - dot(rim, rim) * 0.42);
  oColor = vec4(c + (dither() - 0.5) * 0.008, 1.0);
}`;
