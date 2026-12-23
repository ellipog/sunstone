// How the shaders read faces: the vertices fetch them from a texture, by their own number.
import { ACROSS, COLORS, DIM, FACING, KIND, LOWERED, MIXED, MORE, OPEN, OVER, QUAD, ROW, SIDES, SINK, TURN, TWIN, VARIED } from "./layout";

/** How many tiles one block of uniforms has room for. */
export const TILES = 256;
/** How many faces are drawn together, all of one tile and one kind. */
export const PART = 64;
// What a part has: cubes' sides if nothing else, quads, or leaves.
export const QUADS = 1;
export const LEAFY = 2;

const u = (n: number) => `${n >>> 0}u`;
// Three bits for each of a side's corners, from its texture's top left, down and round: x, y and z.
const corners = SIDES.map((s) => [0, 1, 2, 3].reduce((n, i) => n | ((s[i * 3] | (s[i * 3 + 1] << 1) | (s[i * 3 + 2] << 2)) << (i * 3)), 0));
// Which of those bits a corner's shade goes by, the first of the pair and the second.
const across = ACROSS.map(([a, b]) => `ivec2(${a}, ${b})`);

// What both kinds of shaders need: how a side is turned and lit.
const TURNING = `
uniform highp usampler2D uFaces;
uvec2 texel(int i) { return texelFetch(uFaces, ivec2(i & ${ROW - 1}, i >> ${Math.log2(ROW)}), 0).rg; }
const ivec2 ACROSS[6] = ivec2[6](${across.join(", ")});
const float OPEN[4] = float[4](${OPEN.map((v) => (v / 255).toFixed(8)).join(", ")});
float openAt(uint shades, int n) { return OPEN[int(shades >> uint(n * 2)) & 3]; }
const int CORNERS[6] = int[6](${corners.join(", ")});
vec3 cornerOf(int side, int k) {
  int c = CORNERS[side] >> (k * 3);
  return vec3(float(c & 1), float((c >> 1) & 1), float((c >> 2) & 1));
}
// Numbers of 64 bits, the low half first.
uvec2 wide(uint a, uint b) {
  uint low = (a & 65535u) * (b & 65535u);
  uint m = (a >> 16) * (b & 65535u) + (low >> 16);
  uint n = (a & 65535u) * (b >> 16) + (m & 65535u);
  return uvec2((n << 16) | (low & 65535u), (a >> 16) * (b >> 16) + (m >> 16) + (n >> 16));
}
uvec2 times(uvec2 a, uvec2 b) {
  uvec2 r = wide(a.x, b.x);
  r.y += a.x * b.y + a.y * b.x;
  return r;
}
uvec2 plus11(uvec2 a) { return uvec2(a.x + 11u, a.y + (a.x > 4294967284u ? 1u : 0u)); }
// The game's own choice among four looks for the block at a place, as pick() in mesh.ts has it.
uint pick(ivec3 at) {
  int x = at.x * 3129871;
  uvec2 z = times(uvec2(uint(at.z), at.z < 0 ? 4294967295u : 0u), uvec2(116129781u, 0u));
  uvec2 l = uvec2(uint(x) ^ z.x ^ uint(at.y), (x < 0 ? 4294967295u : 0u) ^ z.y ^ (at.y < 0 ? 4294967295u : 0u));
  uvec2 t = times(l, plus11(times(l, uvec2(42317861u, 0u))));
  uvec2 seed = uvec2(((t.x >> 16) | (t.y << 16)) ^ 0xdeece66du, (t.y >> 16) ^ 5u);
  return (plus11(times(seed, uvec2(0xdeece66du, 5u))).y >> 14) & 3u;
}
vec2 turned(vec2 uv, uint turn) {
  if ((turn & 1u) != 0u) uv = uv.yx;
  return vec2((turn & 2u) != 0u ? 1.0 - uv.x : uv.x, (turn & 4u) != 0u ? 1.0 - uv.y : uv.y);
}`;

/**
 * For a vertex shader: `readCorner(sun)` fetches the corner that's to be drawn. `sun` is the way to
 * the light when it's for a shadow map, and nothing when it's seen from the eye. `uOrigin` and
 * `uCell` are the tile's. The texture is on unit `FACE_UNIT`.
 */
export const FACES = `
layout(location = 0) in uvec2 aPart;   // the texel its first face is at, then how many it has less one, its kind and its tile
struct Draw {
  highp vec4 origin;   // where the tile's first cell is from the eye, and how many blocks a cell is wide
  highp ivec4 at;      // the texels its cubes' looks, its quads, its colours and its joined cells are at
  highp ivec4 world;   // where its first cell is in the world, and 2 for near the unexplored
  highp vec4 leaves;   // how far off leaves have no holes, and how light it is between them
};
layout(std140) uniform Draws { Draw uDraws[${TILES}]; };
#define THIS uDraws[int(aPart.y >> 16)]
#define uOrigin THIS.origin.xyz
#define uCell THIS.origin.w
${TURNING}

vec3 fAt;            // where the corner is, in cells
vec3 fOut;           // the way out from the middle of a joined face or a quad, for closing the seams beside it
vec2 fUv;
uvec2 fLook;
uint fJoined;        // how many more cells it goes over each way, and how it's turned
ivec3 fFrom;         // the cell its texture starts in, in the world
ivec3 fColumn;       // the cell the corner is in, for its colour
float fShade;
vec2 fLight;
int fCells;          // the texel its cells' light and shades start at, or -1 if they're all the same

vec3 stepsOf(uint c) { return vec3(ivec3(c & 1023u, (c >> 10) & 1023u, (c >> 20) & 1023u) - 256) / 64.0; }

// How far the game moves a plant off the middle of its place, in whole steps.
vec3 moved(ivec3 at, uint look) {
  int sway = int(look >> ${MORE}) & 3;
  if (sway == 0) return vec3(0.0);
  int l = (at.x * 3129871) ^ (at.z * 116129781);
  int s = ((l * l * 42317861 + l * 11) >> 16) & 4095;
  vec3 v = vec3(float(s & 15), float((s >> 4) & 15), float(s >> 8)) / 15.0;
  float most = sway == 1 ? 0.125 : 0.25;
  float sink = float(int(look >> ${SINK}) & 3) * 0.1;
  vec3 m = vec3(clamp((v.x - 0.5) * 0.5, -most, most), (v.y - 1.0) * sink, clamp((v.z - 0.5) * 0.5, -most, most));
  return floor(m * 64.0 + 0.5) / 64.0;
}

// 1 for someone under ground, who'd see the feet of plants that the game sinks into what they stand on.
uniform float uDark;
void readCorner(vec3 sun) {
  ivec4 at = THIS.at;
  ivec4 world = THIS.world;
  int k = gl_VertexID & 3;
  fLook = uvec2(0u);
  fUv = vec2(0.0);
  fAt = vec3(0.0);
  fOut = vec3(0.0);
  fJoined = 0u;
  fFrom = ivec3(0);
  fColumn = ivec3(0);
  fShade = 1.0;
  fLight = vec2(0.0);
  fCells = -1;
  // A part's last faces may be missing. Their corners are all in one place, so nothing is drawn.
  if (uint(gl_VertexID >> 2) > (aPart.y & 255u)) return;
  uvec2 face = texel(int(aPart.x) + (gl_VertexID >> 2));
  ivec3 cell = ivec3(face.x & 63u, (face.x >> 12) & 4095u, (face.x >> 6) & 63u);
  uint shades = face.y >> 24;
  int slot = int(face.y & 65535u);
  fLight = vec2(float((face.y >> 20) & 15u), float((face.y >> 16) & 15u)) / 15.0;
  fColumn = cell;
  vec4 s = vec4(1.0);
  if (((aPart.y >> 8) & ${QUADS}u) == 0u) {
    fLook = texel(at.x + slot);
    if ((fLook.x & ${u(MIXED)}) != 0u) {
      fCells = at.w + int(face.y >> 16);
      shades = 255u;
    }
    int side = int(fLook.x >> ${FACING}) & 7;
    // A face is split along its brighter diagonal, so a dark corner stays in its corner.
    if (shades != 255u) {
      for (int i = 0; i < 4; i++) {
        int c = CORNERS[side] >> (i * 3);
        s[i] = openAt(shades, ((c >> ACROSS[side].x) & 1) + ((c >> ACROSS[side].y) & 1) * 2);
      }
      if (s.x + s.z < s.y + s.w) k = (k + 1) & 3;
      fShade = s[k];
    }
    vec3 corner = cornerOf(side, k);
    vec2 uv = vec2(k > 1 ? 1.0 : 0.0, k == 1 || k == 2 ? 1.0 : 0.0);
    ivec2 more = ivec2((face.x >> 24) & 15u, face.x >> 28);
    ivec3 far = side < 2 ? ivec3(more.x, 0, more.y) : side < 4 ? ivec3(more, 0) : ivec3(0, more.y, more.x);
    fAt = vec3(cell) + corner * vec3(far + 1);
    fColumn = cell + ivec3(corner) * far;
    // A fluid's surface is an eighth of a block down, which is less in a cell of several.
    if (fLook.y >> 31 != 0u) fAt.y -= corner.y * 0.125 / uCell;
    uint turn = (fLook.y >> ${TURN}) & 7u;
    if (more == ivec2(0)) {
      if ((fLook.x & ${u(VARIED)}) != 0u) turn = (fLook.x >> (${u(MORE)} + 3u * pick(cell + world.xyz))) & 7u;
      fUv = turned(uv, turn);
    } else {
      vec3 first = cornerOf(side, 0);
      fUv = uv * vec2(more + 1);
      fJoined = 2147483648u | uint(more.x) | (uint(more.y) << 4) | (turn << 8);
      fFrom = cell + ivec3(first) * far + world.xyz;
      fOut = (cornerOf(side, 3) - first) * (uv.x * 2.0 - 1.0) + (cornerOf(side, 1) - first) * (uv.y * 2.0 - 1.0);
    }
    return;
  }
  int from = at.y + slot * ${QUAD};
  fLook = texel(from + 4);
  vec3 move = moved(cell + world.xyz, fLook.x);
  if ((fLook.x & ${u(TWIN)}) != 0u) {
    // Of a quad that's seen from both sides, the one that faces the eye or the light.
    vec3 a = stepsOf(texel(from).x);
    vec3 front = cross(stepsOf(texel(from + 1).x) - a, stepsOf(texel(from + 2).x) - a);
    vec3 way = sun == vec3(0.0) ? -(uOrigin + (vec3(cell) + a + move) * uCell) : sun;
    if (dot(front, way) < 0.0) {
      from += ${QUAD};
      fLook = texel(from + 4);
    }
  }
  if (shades != 255u) {
    for (int i = 0; i < 4; i++) s[i] = openAt(shades, int(texel(from + i).y >> 16) & 3);
    if (s.x + s.z < s.y + s.w) k = (k + 1) & 3;
    fShade = s[k];
  }
  uvec2 corner = texel(from + k);
  fAt = vec3(cell) + stepsOf(corner.x) + move;
  if (uDark > 0.5 && move.y < 0.0) fAt.y = max(fAt.y, float(cell.y));
  // It goes a hair over its edges too, as joined faces do, so nothing shows between it and the next one.
  fOut = sign(stepsOf(corner.x) - stepsOf(texel(from + ((k + 2) & 3)).x));
  fUv = vec2(float(corner.y & 255u), float((corner.y >> 8) & 255u)) / 128.0;
}

vec3 rgbOf(uint c) { return vec3(float(c & 255u), float((c >> 8) & 255u), float((c >> 16) & 255u)); }

// The corner's colour: the look's own, or its biome's, eased from one cell of 4 × 4 columns to the next.
vec3 cornerTint() {
  uint kind = (fLook.y >> ${KIND}) & 7u;
  vec3 c = rgbOf(fLook.y);
  if (kind != 0u) {
    ivec2 g = (fColumn.xz + 14) >> 2;
    vec2 w = fract((vec2(fColumn.xz) + 14.5) / 4.0);
    int from = THIS.at.z + (kind > 2u ? ${COLORS * COLORS} : 0) + (g.y - 3) * ${COLORS} + g.x - 3;
    int half_ = int(kind - 1u) & 1;
    c = mix(mix(rgbOf(texel(from)[half_]), rgbOf(texel(from + 1)[half_]), w.x), mix(rgbOf(texel(from + ${COLORS})[half_]), rgbOf(texel(from + ${COLORS + 1})[half_]), w.x), w.y);
    c = floor(c + 0.5);
  }
  if ((fLook.y & ${u(DIM)}) != 0u) c = floor(c * 217.0 / 256.0);
  return c / 255.0;
}`;

/** What a vertex shader hands on for `FACE_LOOK`. */
export const FACE_OUT = `
out vec2 vUv;
out vec3 vTint;
flat out uvec2 vLook;
flat out ivec3 vFrom;
flat out vec3 vShare;
flat out int vCells;
void handOn() {
  vUv = fUv;
  vTint = cornerTint();
  vLook = uvec2(fLook.x, fJoined);
  vFrom = fFrom;
  vCells = fCells;
  vShare = vec3(uCell, ((aPart.y >> 8) & ${LEAFY}u) != 0u ? THIS.leaves.x : 0.0, THIS.leaves.y);
}`;

/**
 * For a fragment shader: a function that gives a texture with hard edges between its pixels where they're larger than the
 * screen's. That's what the texture is set to as well, but many graphics cards blend pixels all the same once textures are
 * to stay sharp from the side, as with Direct3D and on phones. So it asks for the very middle of a pixel, where there's
 * nothing to blend.
 */
export const hardPixels = (name: string, texture: string) => `
vec4 ${name}(vec3 at, vec2 dx, vec2 dy) {
  vec2 size = vec2(textureSize(${texture}, 0).xy);
  vec2 p = at.xy * size;
  // Which way across the texture its pixels are smaller than the screen's.
  vec2 small = step(1.0, (abs(dx) + abs(dy)) * size);
  p = mix(clamp(floor(p), vec2(0.0), size - 1.0) + 0.5, p, small);
  small = max(small, 0.001);
  return textureGrad(${texture}, vec3(p / size, at.z), dx * small, dy * small);
}`;
/** `pixelAt`, for the blocks' textures. */
export const PIXEL = hardPixels("pixelAt", "uTextures");

/** For a fragment shader: `look(tint)` is the texture's colour, with what's laid over it, and how it's tinted. */
export const FACE_LOOK = `
in vec2 vUv;
in vec3 vTint;
flat in uvec2 vLook;
flat in ivec3 vFrom;
flat in int vCells;
in float vShade;
flat in vec2 vLight;
flat in vec3 vShare;       // how many blocks a cell is wide, and what its draw has for leaves
uniform sampler2DArray uTextures;
#define uCell vShare.x
#define vFlags (int(vLook.x >> ${FACING}) & 63)
#define vLayer float(vLook.x & 2047u)
${TURNING}
// The light and how open it is here: the face's own, or that of one cell of a joined face.
vec2 light;
float open;
void readLight() {
  light = vLight;
  open = vShade;
  if (vCells < 0) return;
  vec2 most = vec2(float(vLook.y & 15u), float((vLook.y >> 4) & 15u));
  vec2 cell = clamp(floor(vUv), vec2(0.0), most);
  vec2 f = clamp(vUv - cell, 0.0, 1.0);
  int side = vFlags & 7;
  int corners = CORNERS[side];
  // The cells are kept the way x, y and z go, which a side's texture may go against.
  ivec2 c = ivec2(cell);
  int across = side < 4 ? 0 : 2;
  int up = side < 2 ? 2 : 1;
  if (((corners >> across) & 1) == 1) c.x = int(most.x) - c.x;
  if (((corners >> up) & 1) == 1) c.y = int(most.y) - c.y;
  int n = c.y * int(most.x + 1.0) + c.x;
  uint two = texel(vCells + (n >> 2))[(n >> 1) & 1];
  uint own = (n & 1) == 1 ? two >> 16 : two & 65535u;
  light = vec2(float((own >> 4) & 15u), float(own & 15u)) / 15.0;
  uint shades = own >> 8;
  open = 1.0;
  if (shades == 255u) return;
  vec4 s;
  for (int i = 0; i < 4; i++) {
    int k = corners >> (i * 3);
    s[i] = openAt(shades, ((k >> ACROSS[side].x) & 1) + ((k >> ACROSS[side].y) & 1) * 2);
  }
  // Split along the brighter diagonal, as the face by itself would be.
  if (s.x + s.z >= s.y + s.w) open = f.y >= f.x ? s.x + (s.y - s.x) * f.y + (s.z - s.y) * f.x : s.x + (s.w - s.x) * f.x + (s.z - s.w) * f.y;
  else open = f.x + f.y >= 1.0 ? s.z + (s.y - s.z) * (1.0 - f.x) + (s.w - s.z) * (1.0 - f.y) : s.x + (s.w - s.x) * f.x + (s.y - s.x) * f.y;
}
vec2 leaned(vec2 way, uint turn) {
  if ((turn & 1u) != 0u) way = way.yx;
  return vec2((turn & 2u) != 0u ? -way.x : way.x, (turn & 4u) != 0u ? -way.y : way.y);
}
${PIXEL}
// How sharp the edge of a hole is: as sharp as the screen, whatever size the texture has on it.
float edged(float a) { return clamp((a - 0.5) / max(fwidth(a), 0.001) + 0.5, 0.0, 1.0); }
vec4 look(out vec3 tint) {
  tint = vTint;
  readLight();
  // Each block in a coarse cell is a pixel or two, so it's drawn in its texture's average colour.
  if (uCell > 1.5) return textureLod(uTextures, vec3(0.5, 0.5, vLayer), 10.0);
  vec2 uv = vUv;
  vec2 dx = dFdx(vUv);
  vec2 dy = dFdy(vUv);
  bool varied = (vLook.x & ${u(VARIED)}) != 0u;
  if (vLook.y != 0u) {
    // A joined face has its texture once for each block, turned as that block's is.
    vec2 cell = clamp(floor(uv), vec2(0.0), vec2(float(vLook.y & 15u), float((vLook.y >> 4) & 15u)));
    uint turn = (vLook.y >> 8) & 7u;
    if (varied) {
      int side = vFlags & 7;
      vec3 first = cornerOf(side, 0);
      ivec3 at = vFrom + ivec3((cornerOf(side, 3) - first) * cell.x + (cornerOf(side, 1) - first) * cell.y);
      turn = (vLook.x >> (${u(MORE)} + 3u * pick(at))) & 7u;
    }
    uv = turned(uv - cell, turn);
    dx = leaned(dx, turn);
    dy = leaned(dy, turn);
  }
  vec4 t = pixelAt(vec3(uv, vLayer), dx, dy);
  if (!varied && (vLook.x & ${u(OVER)}) != 0u) {
    vec4 over = pixelAt(vec3(uv, float((vLook.x >> ${MORE}) & 2047u)), dx, dy);
    t.rgb = mix(t.rgb, over.rgb * vTint, edged(over.a));
    tint = vec3(1.0);
  }
  return t;
}
// Leaves whose holes fill up with the dark between them, the further off they are.
vec4 filled(vec4 t, float off) {
  if (vShare.y == 0.0) return t;
  float full = smoothstep(vShare.y * 0.6, vShare.y, off);
  vec3 dark = textureLod(uTextures, vec3(0.5, 0.5, vLayer), 10.0).rgb * vShare.z;
  float a = mix(t.a, 1.0, full);
  return vec4(mix(dark, t.rgb, t.a / max(a, 0.001)), a);
}`;

void LOWERED;
