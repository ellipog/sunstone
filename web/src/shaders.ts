// The shaders. Every place in them is relative to the camera, so far from 0, 0 is as steady as near.
import { FACING, MORE } from "./faces/layout";
import { FACE_LOOK, FACE_OUT, FACES, hardPixels, LEAFY, PIXEL, QUADS } from "./faces/shader";

/** The texture unit each sampler reads from, the same in every program. A layer's own go on 0 and on 8 to 12. */
export const UNITS = {
  uTextures: 0, uShadow: 1, uHeights: 2, uColors: 3, uNormals: 4, uShade: 5, uMist: 6, uNoise: 7, uFarHeights: 13, uFarColors: 14, uFarShade: 15,
  uCarved: 24,
} as const;

/** The layers of the land's pictures with every column in them come first, and those of the small ones after. */
export const FIRST_FAR = 64;

/** How many numbers the scene's block of uniforms holds. */
export const SCENE_SIZE = 16 * 2 + 11 * 4;

export const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DArray;
precision highp sampler2DShadow;
`;

// What every program is told about the view and the light, once a frame.
const DITHER = `// A pattern to fade by: of each patch of pixels, the share under a value is that value.
float dither() { return fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))); }`;
const SCENE = `
layout(std140) uniform Scene {
  highp mat4 uToScreen;
  highp mat4 uShadowView;
  highp vec3 uSun;        // the way to the sun, or to the moon at night
  highp float uHasSun;    // whether the sky has one
  highp vec3 uSunColor;
  highp float uNight;
  highp vec3 uSkyColor;
  highp float uLeastSky;  // the least sky light anything gets, for where there's no sky
  highp vec3 uHorizon;
  highp float uMistLevel; // how high the mist over the unexplored lies
  highp vec3 uZenith;
  highp float uEyeHeight;
  highp vec4 uFog;        // where it starts and ends, and the middle of what's looked at
  highp vec4 uPlace;      // the eye's x and z within 16,384 blocks, the time, and whether shadows are on
  highp vec3 uBase;       // light that's everywhere
  highp float uClosed;    // how far off water has closed up
  highp float uTexel;     // how many blocks a pixel of the shadow map is wide, or 0 without one
  highp float uShadowFar; // how far the shadow map has given way to the land's shadow, from high up
  highp float uSea;       // how high the sea's surface is
  highp float uVoid;      // 1 where columns may have nothing in them, as between the End's islands, and 2
                          // under a roof, where the world is cut open: see cutAt
  highp vec4 uMarks;      // whether each level has a colour of its own, to see where they change. Then
                          // where on the shadow map the view's middle is, and how much larger it is than its reach
  highp vec4 uStyle;      // the look that's on, see looks.ts: how much water mirrors, how much plants move in the
                          // wind, and how far around the view's middle light is left for the rays, or 0
};
`;

// A sheet with a pixel for each chunk: how far in from the unexplored it is, up to 4 chunks, where
// half a chunk is the edge itself, and which layer its region has among the land's pictures: those
// with every column first, and then the small ones for regions far off.
const EXPLORED = `
uniform highp sampler2D uMist;
float explored(vec3 at) { return textureLod(uMist, (at.xz + uPlace.xy) / 16384.0, 0.0).r * 4.0; }
vec3 pictureAt(vec2 at) {
  vec2 w = at + uPlace.xy;
  return vec3(fract(w / 512.0), floor(texelFetch(uMist, ivec2(floor(w / 16.0)) & 1023, 0).g * 255.0 + 0.5) - 1.0);
}
// Under a roof: how high rock is where the world is cut open there, as carve in land.ts works it out:
// low at the edges of rooms and higher away from them.
uniform highp sampler2DArray uCarved;
float rockAt(vec2 at) {
  vec2 w = at + uPlace.xy;
  float layer = floor(texelFetch(uMist, ivec2(floor(w / 16.0)) & 1023, 0).b * 255.0 + 0.5) - 1.0;
  if (layer < 0.0) return 1e4;
  return textureLod(uCarved, vec3((fract(w / 512.0) * 128.0 + 1.0) / 130.0, layer), 0.0).r;
}
bool isVoid() { return uVoid > 0.5 && uVoid < 1.5; }
bool isCut() { return uVoid > 1.5; }
// Whether it's looked at from inside, where nothing is cut away.
bool isInside() { return uVoid > 2.5; }
const vec3 ROCK = vec3(0.150, 0.098, 0.102);
const float FIRST_FAR = ${FIRST_FAR}.0;
vec3 smaller(vec3 p) { return vec3(p.xy, p.z - FIRST_FAR); }
`;

const LIGHTING = `
uniform highp sampler2D uNoise;
const float FACE[6] = float[6](0.55, 1.0, 0.82, 0.82, 0.68, 0.68);
const vec3 NORMAL[6] = vec3[6](vec3(0,-1,0), vec3(0,1,0), vec3(0,0,-1), vec3(0,0,1), vec3(-1,0,0), vec3(1,0,0));
float level(float l) { return l / (4.0 - 3.0 * l); }
${DITHER}
// Where rays work out the light, a colour is left as it is, without any on it. They do around the view's
// middle, and towards the edge of that the two ways share the pixels between them.
vec3 litAt = vec3(1e9);
float outward(vec3 at) { return max(max(abs(at.x - uFog.z), abs(at.z - uFog.w)), abs(at.y - uStyle.w) * 1.516); }
bool isNear(vec3 at) { return uStyle.z > 0.0 && outward(at) < uStyle.z; }
bool isBare(vec3 at) { return uStyle.z > 0.0 && dither() >= smoothstep(uStyle.z * 0.8, uStyle.z, outward(at)); }
// One horizon for the sky, the fog and what water mirrors: warm towards a low sun, cooler away from it.
vec3 horizon(vec3 look) {
  vec2 a = normalize(look.xz + vec2(1e-5));
  vec2 b = normalize(uSun.xz + vec2(1e-5));
  float away = (1.0 - dot(a, b)) * 0.5 * (1.0 - smoothstep(0.1, 0.6, uSun.y)) * uHasSun;
  return mix(uHorizon, mix(uHorizon, uZenith, 0.6), away);
}
vec3 skyAt(vec3 look) { return mix(horizon(look), uZenith, smoothstep(-0.02, 0.42, look.y)); }
// The light on something: how it faces, its sky and lamp light, how open it is, and how much sun reaches it.
vec3 lit(vec3 color, vec3 normal, float face, float sky, float glow, float open, float sun) {
  if (isBare(litAt)) return color;
  sky = max(sky, uLeastSky);
  float direct = max(dot(normal, uSun), 0.0) * sun * smoothstep(0.25, 0.75, sky);
  vec3 around = uSkyColor * level(sky) * face + uBase;
  vec3 lamp = vec3(1.0, 0.78, 0.5) * level(glow) * 1.05 * mix(face, 1.0, 0.4);
  // Under a roof there's no day for lamps to pale in, and what's lit by them is most of what's seen.
  float pale = isCut() ? 0.15 : 0.6;
  vec3 all = (around + max(lamp - around * pale, 0.0)) * open + uSunColor * direct * mix(open, 1.0, 0.5);
  return color * all;
}
// Water's own colour with the sky and the sun on it. Near and far water both end here.
vec3 surface(vec3 color, vec3 at, float sun, float sky, out float edge) {
  float off = length(at);
  vec3 look = at / off;
  float calm = exp(-off / 120.0);
  vec3 n = vec3(0.0, 1.0, 0.0);
  if (calm > 0.01) {
    // Two layers of ripples crossing at odd angles, so no pattern shows, and flat where they'd be too fine to see.
    vec2 w = at.xz + uPlace.xy;
    vec2 a = texture(uNoise, vec2(dot(w, vec2(0.83, 0.55)), dot(w, vec2(-0.55, 0.83))) / 23.0 + uPlace.z * vec2(0.021, 0.013)).rg;
    vec2 b = texture(uNoise, vec2(dot(w, vec2(0.36, -0.93)), dot(w, vec2(0.93, 0.36))) / 57.0 - uPlace.z * vec2(0.009, 0.014)).rg;
    n = normalize(vec3((a + b - 1.0) * 0.34 * calm, 1.0).xzy);
  }
  float up = max(dot(-look, n), 0.0);
  edge = pow(1.0 - up, 4.0);
  vec3 r = reflect(look, n);
  r.y = abs(r.y);
  color = mix(color, skyAt(r) * max(sky, uLeastSky), edge * 0.72 * uStyle.x);
  // Water mirrors little of what's straight above it, so the sun is a path towards the horizon, not a blob below.
  vec3 middle = normalize(uSun - look);
  float mirror = 0.03 + 0.97 * pow(1.0 - max(dot(middle, -look), 0.0), 5.0);
  float shine = pow(max(dot(n, middle), 0.0), mix(180.0, 900.0, calm)) * mix(5.0, 26.0, calm);
  return color + uSunColor * min(shine * mirror, 1.6) * sun * uHasSun * uStyle.x;
}
// What lies over the places nobody has been to.
vec3 mist(vec3 at) {
  vec2 w = at.xz + uPlace.xy;
  vec4 a = texture(uNoise, w / 1489.0 + 0.31);
  vec4 b = texture(uNoise, w.yx / 397.0 + a.rg * 0.12);
  float high = a.b * 0.62 + b.b * 0.38;
  vec2 slope = (a.rg - 0.5) * 1.2 + (b.rg - 0.5) * 0.6;
  float side = dot(slope, uSun.xz) * 0.55 * uHasSun;
  vec3 pale = mix(uHorizon, vec3(dot(uHorizon, vec3(0.34))) * 1.12, 0.1 + 0.35 * uHasSun);
  return pale * (0.84 + 0.2 * high - side) + uSunColor * 0.05;
}
// How much of what's at a place shows through the mist, for what explored() gives there.
float clearOf(vec3 at, float edge) {
  vec2 w = at.xz + uPlace.xy;
  float n = texture(uNoise, w / 71.0).b * 0.6 + texture(uNoise, w / 19.0).b * 0.4;
  return smoothstep(0.8, 1.75, edge - n * 0.75);
}
// The mist and the haze over a lit colour. edge is what explored() gives there.
vec3 finish(vec3 color, vec3 at, float edge) {
  if (edge < 2.6) color = mix(mist(at), color, clearOf(at, edge));
  if (isBare(at)) return color;
  float far = length(at.xz - uFog.zw);
  if (isCut()) {
    // Lava from far off has darker crust and brighter streams, where its own pattern is too fine to see.
    float hot = smoothstep(0.55, 0.8, color.r) * (1.0 - smoothstep(0.2, 0.36, color.b)) * smoothstep(60.0, 260.0, length(at));
    if (hot > 0.0) {
      vec2 w = at.xz + uPlace.xy;
      float n = texture(uNoise, w / 97.0 + uPlace.z * 0.0007).b * 0.6 + texture(uNoise, w.yx / 31.0 - uPlace.z * 0.0011).b * 0.4;
      color *= mix(vec3(1.0), mix(vec3(0.8, 0.58, 0.42), vec3(1.04, 1.16, 1.2), smoothstep(0.28, 0.62, n)), hot);
    }
    // The deeper down, the more of the heat of the lava below is in the air, and a bit with distance.
    float deep = smoothstep(68.0, -8.0, at.y + uEyeHeight - uMistLevel);
    float way = 1.0 - exp(-length(at) / 1500.0);
    color = mix(color, vec3(0.34, 0.115, 0.07), min(0.32, deep * 0.12 + way * 0.3));
  }
  color = mix(color, horizon(at), smoothstep(uFog.x, uFog.y, far));
  // The brightest colours bend towards white instead of stopping flat at it.
  vec3 over = max(color - 0.78, 0.0);
  return min(color, 0.78) + 0.22 * (1.0 - exp(-over / 0.22));
}
vec3 fogged(vec3 color, vec3 at) { return finish(color, at, explored(at)); }
vec3 marked(vec3 color, float cell) {
  if (uMarks.x < 0.5) return color;
  vec3 mark = cell < 1.5 ? vec3(0.15, 0.75, 0.25) : cell < 2.5 ? vec3(1.0, 0.85, 0.1) : cell < 4.5 ? vec3(1.0, 0.45, 0.05) : cell < 8.5 ? vec3(0.9, 0.1, 0.45) : vec3(0.3, 0.35, 1.0);
  return mix(color, mark * (0.35 + dot(color, vec3(0.4))), 0.6);
}
`;

/**
 * The scene, and what lights a colour and lays the haze over it: `lit` and then `fogged`. For a
 * fragment shader, a layer's own too, which `LayerFrame.common` sets up.
 */
export const LIGHT = `${SCENE}${EXPLORED}${LIGHTING}`;

/**
 * How much sun reaches a place: `sunlit(at, normal)`. It's from the shadow map near what's looked
 * at, and beyond it from how high the land's shadow stands over each column. Goes after `LIGHT`.
 */
export const SHADOW = `
uniform highp sampler2DShadow uShadow;
uniform highp sampler2DArray uHeights;
uniform highp sampler2DArray uShade;
uniform highp sampler2DArray uFarHeights;
uniform highp sampler2DArray uFarShade;
float overLand(vec3 at, vec3 normal, float cell) {
  bool top = normal.y > 0.5;
  vec3 uv = pictureAt(at.xz + (top ? vec2(0.0) : normal.xz * 0.5 * cell));
  if (uv.z < 0.0) return 1.0;
  // A coarse cell's top isn't quite where the land's is, so it takes the sun the land's top gets there.
  bool small = uv.z >= FIRST_FAR;
  if (cell > 1.5 && top) return small ? textureLod(uFarShade, smaller(uv), max(0.0, log2(cell) - 2.0)).g : textureLod(uShade, uv, log2(cell)).g;
  float high = small ? textureLod(uFarHeights, smaller(uv), 0.0).r : textureLod(uHeights, uv, 0.0).r;
  float reach = small ? textureLod(uFarShade, smaller(uv), 0.0).r : textureLod(uShade, uv, 0.0).r;
  float over = high + (reach * 255.0 - 128.0) / 4.0 - at.y - uEyeHeight;
  return 1.0 - smoothstep(-0.1, 0.9 * cell, over - (cell - 1.0) * 0.5);
}
float sunlit(vec3 at, vec3 normal, float cell) {
  if (uPlace.w < 0.5) return 1.0;
  float fade = 1.0;
  float near = 1.0;
  if (uTexel > 0.0) {
    vec4 p = uShadowView * vec4(at + normal * (0.05 + uTexel * 1.5), 1.0);
    fade = max(uShadowFar, smoothstep(0.72, 0.96, length(p.xy - uMarks.yz) * uMarks.w));
    if (fade < 1.0) {
      vec3 q = p.xyz * 0.5 + 0.5;
      float size = 0.75 / float(textureSize(uShadow, 0).x);
      // Two fifths of a block, however deep the map is.
      float gap = 0.21 * length(vec3(uShadowView[0].z, uShadowView[1].z, uShadowView[2].z));
      near = 0.0;
      for (int i = 0; i < 4; i++) {
        vec2 o = vec2(float(i & 1) * 2.0 - 1.0, float(i >> 1) * 2.0 - 1.0) * size;
        near += textureLod(uShadow, vec3(q.xy + o, q.z - gap), 0.0);
      }
      near *= 0.25;
    }
  }
  if (fade > 0.0) near = mix(near, overLand(at, normal, cell), fade);
  return near;
}
float sunlit(vec3 at, vec3 normal) { return sunlit(at, normal, 1.0); }
`;

// Where a corner is, from its place in a tile's cells. A coarse cell reaches up to its highest block,
// so its tile lies half a cell lower to be level with the finer ones on average, with the shores
// kept over the water and the water at its own height.
const PLACE = `
uniform vec2 uLevels;     // how high the sea's surface and the eye are
vec3 place(vec3 at, int flags) {
  vec3 p = at / 64.0 * uCell + uOrigin;
  if (uCell > 1.0) {
    float y = p.y + uLevels.y;
    float lower = y - (uCell - 1.0) * 0.5;
    if ((flags & 16) != 0) y = abs(y - uLevels.x) < uCell ? uLevels.x : lower;
    else y = y > uLevels.x ? max(lower, uLevels.x + 0.111) : lower;
    p.y = y - uLevels.y;
  }
  return p;
}`;

const blockVertex = (inside: boolean) => `${HEAD}
${FACES}
${PLACE}
${SCENE}${EXPLORED}
${FACE_OUT}
out vec3 vAt;
out float vShade;
out float vEdge;
flat out vec2 vLight;
${inside ? `uniform float uSunk;      // how much further in everything is drawn, or 1 for right over the floor of its cell
out float vWide;          // 1 all over a side that reaches from one edge of its cell to the other, both ways` : ""}
// How far the wind moves a leaf or a plant. It goes by the place alone, so what touches moves together.
vec3 blown(vec3 at) {
  vec3 w = at + vec3(uPlace.x, uEyeHeight, uPlace.y);
  float t = uPlace.z;
  float gust = 0.6 + 0.4 * sin(dot(w.xz, vec2(0.071, 0.053)) + t * 0.7);
  return vec3(sin(dot(w, vec3(0.9, 0.7, 0.5)) + t * 1.9), 0.4 * sin(dot(w, vec3(0.6, 0.4, 1.1)) + t * 2.3), cos(dot(w, vec3(0.5, 0.8, 0.9)) + t * 1.6)) * gust * uStyle.y;
}
void main() {
  readCorner(vec3(0.0));
  handOn();
  vAt = place(fAt * 64.0, int(fLook.x >> 11) & 63);
  if (uStyle.y > 0.0 && uCell < 1.5) {
    uint kind = aPart.y >> 8;
    if ((kind & ${LEAFY}u) != 0u) vAt += blown(vAt) * 0.045;
    // A plant stands where it does, and more of it moves the higher up it is.
    else if ((kind & ${QUADS}u) != 0u && ((fLook.x >> ${MORE}) & 3u) != 0u) vAt += blown(vAt) * vec3(0.11, 0.0, 0.11) * fract(min(fAt.y, 4000.0) + 0.001);
  }
  // A joined face goes a hair over its edges, so no light shows between it and the smaller ones beside it.
  vAt += fOut * length(vAt) * 2e-5;
  ${inside ? `vWide = all(lessThan(abs(fract(fAt.xz + 0.5) - 0.5), vec2(0.004))) ? 1.0 : 0.0;
  if (uSunk < 1.0) {
    int side = int(fLook.x >> ${FACING}) & 7;
    vAt[side < 2 ? 1 : side < 4 ? 2 : 0] -= (side & 1) == 1 ? uSunk : -uSunk;
  } else vAt.y -= fract(fAt.y - 0.004) - 0.01;` : ""}

  vShade = fShade;
  vLight = fLight;
  vEdge = (THIS.world.w & 2) != 0 ? explored(vAt) : 4.0;
  gl_Position = uToScreen * vec4(vAt, 1.0);
}
`;
export const BLOCK_VERTEX = blockVertex(false);
export const INSIDE_VERTEX = blockVertex(true);

// Which pixels are a tile's own while it changes places with others: those of the dither under how far
// it's in, but not under how far finer tiles are in over that square of 64 blocks.
const SHARE = `
uniform float uInto;
uniform vec4 uUnder[16];
float finer(vec2 at) {
  vec2 c = clamp(floor((at - uOrigin.xz) / 64.0), vec2(0.0), vec2(uCell - 1.0));
  int i = int(c.y * uCell + c.x + 0.5);
  return uUnder[i >> 2][i & 3];
}
// The least of it anywhere in a pixel. One that a border runs through is only partly covered by the
// finer tile on the other side, so it's this one's too.
float finerIn(vec2 at, vec2 wide) {
  float least = finer(at);
  if (least > 0.0) {
    least = min(least, min(finer(at + vec2(wide.x, 0.0)), finer(at - vec2(wide.x, 0.0))));
    least = min(least, min(finer(at + vec2(0.0, wide.y)), finer(at - vec2(0.0, wide.y))));
  }
  return least;
}`;

/** How far over a floor under a roof things still stand on it, and don't hang from the ceiling. */
export const OVER = 3;
/** Over any ground there can be, which goes up to 2,032. Numbers past it say what else a column is. */
export const HIGHEST = "2100.0";

// Whether a place is planed off where the world is cut open. In a column with a floor what stands on
// it stays, and in one of rock what's in the rock as high as that is. What glows may hang a bit higher,
// over what it lights.
const PLANED = `
bool planed(vec3 at, bool glows) {
  if (isInside()) return false;
  vec3 p = pictureAt(at.xz);
  if (p.z < 0.0) return false;
  float h = p.z >= FIRST_FAR ? texelFetch(uFarHeights, ivec3(p.xy * 128.0, p.z - FIRST_FAR), 0).r : texelFetch(uHeights, ivec3(p.xy * 512.0, p.z), 0).r;
  if (h > ${HIGHEST} && (h < 5000.0 || h > 6000.0)) return false;
  float top = h > 5000.0 ? rockAt(at.xz) : h + ${OVER}.0 + (glows ? 14.0 : 0.0);
  return at.y + uEyeHeight > top + (uCell - 1.0) * 1.5;
}`;

/** How much of its light water gives back by itself, near and in the land's pictures. */
export const WATER_LIGHT = 1.3;

/** What's seen where nobody's told what there is: deep under ground, and through a cave past where the map ends. */
const UNTOLD = "vec3(0.028, 0.03, 0.036)";

/**
 * The curtains along a tile's borders. A tile leaves out the sides its own level has covered, so
 * where the next tile is at another level, a little lower or higher, these stand behind the gap.
 * Where nobody has been past the border, nothing else is there, so they go all the way down into the mist.
 */
export const CURTAIN_VERTEX = `${HEAD}
layout(location = 0) in vec4 aAt;    // in cells, and how far down from its top, in blocks
layout(location = 1) in float aSide;
uniform vec3 uOrigin;
uniform float uCell;      // how many blocks a cell is wide, and squares of 64 blocks a tile is
${PLACE}
${SCENE}${EXPLORED}
out vec3 vAt;
out float vEdge;
flat out int vFace;
uniform float uNearEdge;
void main() {
  int side = int(aSide + 0.5);
  vFace = side & 7;
  // Water's are given by the foot of its cell, since its top is lower than the cell's.
  bool water = side >= 16;
  vAt = place((aAt.xyz + (water ? vec3(0.0, 0.875, 0.0) : vec3(0.0))) * 64.0, side & 16);
  vAt.y -= aAt.w;
  if (aAt.w > 0.0 && uNearEdge > 0.5 && !isVoid() && !isCut()) {
    // The chunk beyond, by a place past the middle of this side: a corner may be another chunk's too.
    vec2 past = vFace < 4 ? vec2(0.0, vFace == 2 ? -1.0 : 1.0) : vec2(vFace == 4 ? -1.0 : 1.0, 0.0);
    int corner = gl_VertexID & 3;
    vec2 along = vec2(-past.y, past.x) * (corner == 0 || corner == 3 ? -0.5 : 0.5) * uCell;
    vec2 beyond = vAt.xz + uPlace.xy + past + along;
    if (texelFetch(uMist, ivec2(floor(beyond / 16.0)) & 1023, 0).r == 0.0) vAt.y = min(vAt.y, uMistLevel - uEyeHeight - 2.0);
  }

  vEdge = uNearEdge > 0.5 ? explored(vAt) : 4.0;
  gl_Position = uToScreen * vec4(vAt, 1.0);
}`;

export const CURTAIN_FRAGMENT = `${HEAD}
in vec3 vAt;
in float vEdge;
flat in int vFace;
uniform vec3 uOrigin;
uniform float uCell;
${SHARE}
uniform sampler2DArray uColors;
uniform sampler2DArray uFarColors;
uniform float uDark;      // 1 for someone under ground, who may see them from their inside
out vec4 oColor;
${LIGHT}
${SHADOW}
void main() {
  vec3 normal = NORMAL[vFace];
  // One between two squares of its tile is there while the tile has either of them.
  float d = dither();
  if (d >= uInto || d < min(finer(vAt.xz - normal.xz * 0.05), finer(vAt.xz + normal.xz * 0.05))) discard;
  if (uDark > 0.5) {
    oColor = vec4(${UNTOLD}, 1.0);
    return;
  }
  vec3 p = pictureAt(vAt.xz - normal.xz * 0.5 * uCell);
  if (p.z < 0.0) discard;
  vec3 c = p.z >= FIRST_FAR ? textureLod(uFarColors, smaller(p), 0.0).rgb : textureLod(uColors, p, log2(uCell)).rgb;
  litAt = vAt;
  vec3 color = lit(c, normal, 0.86, 1.0, 0.0, 0.92, overLand(vAt, normal, uCell));
  oColor = vec4(marked(finish(color, vAt, vEdge), uCell), 1.0);
}`;

export type BlockPass = "SOLID" | "FADING" | "CUT" | "WATER";



/**
 * The ground from its inside, which is dark. Nobody can look out through it but from a cave, past the last blocks that are
 * sent there. Of what isn't a whole block, as farmland isn't, only the tops count and the sides at the edge of its cell,
 * since models leave out sides that are never seen. One as wide as its cell has a dark floor too: the blocks beside it
 * show over it, so their sides are there, and they'd be seen from under it.
 */
export const INSIDE_FRAGMENT = `${HEAD}
${SCENE}
${DITHER}
flat in vec3 vShare;
#define uCell vShare.x
uniform vec3 uOrigin;
${SHARE}
in vec3 vAt;
in float vWide;
flat in uvec2 vLook;
uniform float uParts;     // 1 for what isn't a whole block, and 2 for its floors
out vec4 oColor;
void main() {
  float share = dither();
  if (share >= uInto || share < finer(vAt.xz)) discard;
  int side = int(vLook.x >> ${FACING}) & 7;
  if (uParts > 1.5 && (side != 1 || vWide < 0.999)) discard;
  if (uParts > 0.5 && side != 1) {
    vec3 at = vAt + vec3(uPlace.x, uEyeHeight, uPlace.y);
    if (abs(fract((side < 2 ? at.y : side < 4 ? at.z : at.x) + 0.5) - 0.5) > 0.01) discard;
  }
  oColor = vec4(${UNTOLD}, 1.0);
}`;

export const blockFragment = (pass: BlockPass) => `${HEAD}
#define ${pass}
in vec3 vAt;
in float vEdge;
uniform vec3 uOrigin;
${FACE_LOOK}
${SHARE}
out vec4 oColor;
${LIGHT}
${SHADOW}
${PLANED}
#ifdef WATER
uniform sampler2DArray uColors;
uniform sampler2DArray uFarColors;
#endif
void main() {
#ifndef SOLID
  if (isCut() && planed(vAt - NORMAL[vFlags & 7] * 0.05, (vFlags & 32) != 0)) discard;
  float share = dither();
  vec2 pixel = min(fwidth(vAt.xz), vec2(12.0));
  if (share >= uInto || share < finerIn(vAt.xz - NORMAL[vFlags & 7].xz * 0.05, pixel)) discard;
#endif
  vec3 tint;
  vec4 t = look(tint);
#if defined(SOLID) || defined(FADING)
  if (vShare.y > 0.0) t = filled(vec4(t.rgb, edged(t.a)), vShare.y);
#endif
#ifdef CUT
  if (uCell < 1.5) {
    t.a = edged(t.a);
    t = filled(t, length(vAt));
    if (t.a < 0.05) discard;
  } else t.a = 1.0;
#endif
#ifdef WATER
  if (t.a < 0.02) discard;
#endif
  litAt = vAt;
  int d = vFlags & 7;
  vec3 normal = NORMAL[d];
  float face = (vFlags & 8) != 0 ? FACE[d] : 1.0;
  float sun = dot(normal, uSun) > 0.0 && uHasSun > 0.0 ? sunlit(vAt, normal, uCell) : 0.0;
  float alpha = t.a;
#ifdef WATER
  if ((vFlags & 16) != 0) {
    vec3 own = mix(textureLod(uTextures, vec3(0.5, 0.5, vLayer), 10.0).rgb, t.rgb, 0.6) * tint * ${WATER_LIGHT};
    vec3 color = lit(own, normal, face, light.x, light.y, open, sun);
    // Far off and over deep places, water is the colour the land's picture has of it.
    float closed = smoothstep(uClosed * 0.45, uClosed, length(vAt));
    float sky = light.x;
    vec3 picture = pictureAt(vAt.xz);
    if (d == 1 && picture.z >= 0.0) {
      vec4 c = picture.z >= FIRST_FAR ? textureLod(uFarColors, smaller(picture), max(0.0, log2(uCell) - 2.0)) : textureLod(uColors, picture, log2(uCell));
      closed = uCell > 1.5 ? 1.0 : max(closed, smoothstep(0.62, 0.86, c.a));
      // Where that's land, as beside a shore, it's the water's own with nothing but dark under it.
      float wet = smoothstep(0.2, 0.45, c.a);
      vec3 whole = mix(own * 0.66, c.rgb, wet);
      // The light in a coarse cell is from under the surface, but water that's on top has all the sky.
      sky = mix(sky, 1.0, closed * wet);
      color = mix(color, lit(whole, normal, 1.0, sky, light.y, 1.0, sun), closed);
    }
    float edge = 0.0;
    if (d == 1) color = surface(color, vAt, sun, sky, edge);
    alpha = max(mix(0.62, 0.96, edge), closed);
    // Rays show what's in it and on it, so it has little colour of its own.
    if (isBare(vAt)) {
      color *= 0.62;
      alpha = max(0.36, closed * 0.9);
    }
    oColor = vec4(marked(finish(color, vAt, vEdge), uCell), alpha);
    return;
  }
#endif
  vec3 color = lit(t.rgb * tint, normal, face, light.x, light.y, open, sun);
  if ((vFlags & 32) != 0) color = max(color, t.rgb * tint * 0.95);
#if defined(SOLID) || defined(FADING)
  alpha = 1.0;
#endif
  oColor = vec4(marked(finish(color, vAt, vEdge), uCell), alpha);
}`;

export const SHADOW_VERTEX = `#version 300 es
precision highp float;
precision highp int;
${FACES}
uniform mat4 uShadowView;
${PLACE}
out vec2 vUv;
flat out float vLayer;
void main() {
  readCorner(-vec3(uShadowView[0].z, uShadowView[1].z, uShadowView[2].z));
  vUv = fUv;
  vLayer = float(fLook.x & 2047u);
  gl_Position = uShadowView * vec4(place(fAt * 64.0, int(fLook.x >> 11) & 63), 1.0);
}
`;

export const shadowFragment = (cut: boolean) => `#version 300 es
precision highp float;
precision highp sampler2DArray;
in vec2 vUv;
flat in float vLayer;
uniform sampler2DArray uTextures;
${cut ? PIXEL : ""}
void main() {
  ${cut ? "if (pixelAt(vec3(vUv, vLayer), dFdx(vUv), dFdy(vUv)).a < 0.5) discard;" : ""}
}`;

// The land's height at a column, over into the regions beside this one.
const HEIGHTS = `
uniform sampler2DArray uHeights;
uniform int uAround[9];   // where this region and those around it are among the pictures, or -1
uniform float uCell;      // how many blocks a picture's pixel is wide
const float UNKNOWN = -9999.0;
float heightAt(ivec2 t, int lod) {
  int n = int(512.0 / uCell) >> lod;
  ivec2 r = ivec2(t.x < 0 ? -1 : t.x >= n ? 1 : 0, t.y < 0 ? -1 : t.y >= n ? 1 : 0);
  int layer = uAround[(r.y + 1) * 3 + r.x + 1];
  if (layer < 0) return UNKNOWN;
  return texelFetch(uHeights, ivec3(t - r * n, layer), lod).r;
}`;

/**
 * A patch of land, with its corners worked out from the height picture. In steps, each column has a
 * flat top and walls down to the ones beside it, as its blocks have. Smooth, for further off, its
 * edges meet the next patch halfway and hang down a little, so patches of other detail leave no gap.
 */
export const landVertex = (steps: boolean) => `${HEAD}
uniform vec3 uOrigin;
uniform vec4 uPatches[64];  // x and z in the region, how far its blocks have faded in, and how wide it is
uniform int uFirst;
uniform int uSide;          // how many columns across a patch is cut in
uniform int uLayer;
${HEIGHTS}
${SCENE}${EXPLORED}
out vec3 vAt;
out vec2 vPlace;            // where in the region the colour is from
out vec2 vFront;            // and where what it looks into is
out float vDrop;            // how far under the top of its column
out float vEdge;
flat out float vShown;
flat out int vFace;
${steps ? "" : "uniform sampler2DArray uColors;"}
// Columns that aren't there are level with the mist, and stay when a tile's blocks are in, as rock
// does, up to where the world is cut open. Those with nothing in them are as high as the mist too,
// for an island's sides to have an end, and aren't drawn.
float ground(float h, vec2 at, inout bool gone) {
  if (h > 6000.0) return uMistLevel;
  if (h > 5000.0) { gone = true; return rockAt(at + uOrigin.xz); }
  if (h > ${HIGHEST}) { gone = true; return uMistLevel; }
  return h;
}
${steps ? "" : `
// The same in a smaller picture, where a pixel is several columns: rock if most of them are, or as
// high as those that aren't, without the mist's level that's mixed in for the rest.
float mixed(ivec2 t, int lod, float h, vec2 at, inout bool gone) {
  if (!isCut() || lod == 0) return ground(h, at, gone);
  int n = int(512.0 / uCell) >> lod;
  ivec2 r = ivec2(t.x < 0 ? -1 : t.x >= n ? 1 : 0, t.y < 0 ? -1 : t.y >= n ? 1 : 0);
  int layer = uAround[(r.y + 1) * 3 + r.x + 1];
  float rock = layer < 0 ? 0.0 : clamp(texelFetch(uColors, ivec3(t - r * n, layer), lod).a * 3.984, 0.0, 1.0);
  return rock > 0.5 ? rockAt(at + uOrigin.xz) : (h - rock * uMistLevel) / (1.0 - rock);
}`}
void main() {
  vec4 patch_ = uPatches[uFirst + gl_InstanceID];
  float wide = patch_.w / float(uSide);
  int lod = int(log2(wide / uCell) + 0.5);
  ivec2 base = ivec2(patch_.xy / wide + 0.5);
  bool gone = false;
  vec3 at;
  vDrop = 0.0;
${steps ? `
  int n = uSide + 1;
  int cell = gl_VertexID / 12;
  int k = gl_VertexID % 12;
  ivec2 c = ivec2(cell % n, cell / n);
  int turn = k & 3;
  vec2 corner = vec2(turn == 1 || turn == 2 ? 1.0 : 0.0, turn < 2 ? 1.0 : 0.0);
  vPlace = patch_.xy + vec2(c) + 0.5;
  vFront = vPlace;
  if (k < 4) {
    vFace = 1;
    float own = ground(heightAt(base + c, 0), patch_.xy + vec2(c) + corner, gone);
    at = vec3(vec2(c) + corner, own).xzy;
    vPlace = patch_.xy + at.xz;
    vFront = vPlace;
  } else {
    bool west = k < 8;
    ivec2 step_ = west ? ivec2(1, 0) : ivec2(0, 1);
    // Corners in the order that makes the wall look out from the higher column.
    float along = turn == 1 || turn == 2 ? 1.0 : 0.0;
    vec2 foot = patch_.xy + vec2(c) + (west ? vec2(0.0, 1.0 - along) : vec2(along, 0.0));
    float own = heightAt(base + c, 0);
    float other = heightAt(base + c - step_, 0);
    if (own != UNKNOWN) own = ground(own, foot, gone);
    if (other == UNKNOWN) other = min(own, uMistLevel);
    else other = ground(other, foot, gone);
    if (own == UNKNOWN) own = min(other, uMistLevel);
    float h = turn < 2 ? own : other;
    at = west ? vec3(float(c.x), h, float(c.y) + 1.0 - along) : vec3(float(c.x) + along, h, float(c.y));
    bool mine = own > other;
    vec2 back = vec2(step_);
    vPlace = patch_.xy + at.xz + back * (mine ? 0.5 : -0.5);
    vFront = patch_.xy + at.xz + back * (mine ? -0.5 : 0.5);
    vFace = west ? (mine ? 4 : 5) : (mine ? 2 : 3);
    vDrop = max(own, other) - h;
  }
` : `
  int n = uSide + 4;
  ivec2 i = ivec2(gl_VertexID % n, gl_VertexID / n);
  bool hangs = i.x == 0 || i.y == 0 || i.x == n - 1 || i.y == n - 1;
  ivec2 t = clamp(i - 2, ivec2(-1), ivec2(uSide));
  ivec2 u = clamp(t, ivec2(0), ivec2(uSide - 1));
  vec2 foot = patch_.xy + clamp(vec2(t) + 0.5, 0.0, float(uSide)) * wide;
  float h = mixed(base + u, lod, heightAt(base + u, lod), foot, gone);
  if (t != u) {
    float a = heightAt(base + t, lod);
    float b = heightAt(base + ivec2(t.x, u.y), lod);
    float d = heightAt(base + ivec2(u.x, t.y), lod);
    a = a == UNKNOWN ? h : mixed(base + t, lod, a, foot, gone);
    b = b == UNKNOWN ? h : mixed(base + ivec2(t.x, u.y), lod, b, foot, gone);
    d = d == UNKNOWN ? h : mixed(base + ivec2(u.x, t.y), lod, d, foot, gone);
    h = (h + a + b + d) * 0.25;
  }
  if (hangs) h -= 5.0 + 2.0 * wide;
  at = vec3(clamp(vec2(t) + 0.5, 0.0, float(uSide)) * wide, h).xzy;
  vFace = 7;
  vPlace = patch_.xy + at.xz;
  vFront = vPlace;
`}
  // Looked at from inside, rock isn't cut open, so blocks take its place as they do anywhere.
  vShown = gone && !isInside() ? 0.0 : patch_.z;
  vAt = at + vec3(patch_.x, -uEyeHeight, patch_.y) + uOrigin;
  vEdge = explored(vAt);
  gl_Position = uToScreen * vec4(vAt, 1.0);
}`;

export const LAND_FRAGMENT = `${HEAD}
in vec3 vAt;
in vec2 vPlace;
in vec2 vFront;
in float vDrop;
in float vEdge;
flat in float vShown;
flat in int vFace;
uniform sampler2DArray uColors;
uniform sampler2DArray uNormals;
uniform sampler2DArray uHeights;
uniform sampler2DArray uShade;
uniform float uCell;
uniform int uLayer;
out vec4 oColor;
${LIGHT}
float speck(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453) - 0.5; }
${hardPixels("colorAt", "uColors")}
${hardPixels("slopeAt", "uNormals")}
void main() {
  float layer = float(uLayer);
  vec3 uv = vec3(vPlace / 512.0, layer);
  vec2 dx = dFdx(uv.xy);
  vec2 dy = dFdy(uv.xy);
  vec4 c = colorAt(uv, dx, dy);
  // Rock stays whatever blocks are drawn there, since no tile has any of it.
  bool rock = isCut() && c.a > 0.125;
  if (vShown > 0.0 && (!rock || isInside()) && dither() < vShown) discard;
  if (isVoid() && c.a > 0.12 && (vFace == 1 || vFace == 7)) discard;
  // From below it's as the blocks are from their inside.
  if (!gl_FrontFacing) {
    oColor = vec4(${UNTOLD}, 1.0);
    return;
  }
  float water = uVoid > 0.5 ? 0.0 : smoothstep(0.1, 0.45, c.a);

  vec2 slope = slopeAt(uv, dx, dy).rg * 2.0 - 1.0;
  vec3 rough = vec3(slope.x, sqrt(max(0.05, 1.0 - dot(slope, slope))), slope.y);
  float y = vAt.y + uEyeHeight;
  float off = length(vAt);
  vec3 normal = rough;
  float face = 0.76 + 0.24 * rough.y;
  if (vFace < 7) {
    // Like blocks near, and as the smooth land beyond it looks where the two meet.
    float melt = smoothstep(180.0, 520.0, off) * 0.8;
    normal = NORMAL[vFace];
    if (vFace == 1) {
      normal = normalize(mix(normal, rough, melt));
      face = mix(1.0, face, melt);
    } else face = FACE[vFace];
  }
  // Hollows and the foot of tall things get less of the sky, and what stands out gets more.
  float blur = 3.0 - log2(uCell);
  float around = textureLod(uHeights, vec3(vPlace / 512.0, layer), blur).r;
  float dip = around - y;
  float open = 0.95 - clamp(dip * 0.045, 0.0, 0.38) + clamp(-dip * 0.012, 0.0, 0.08);
  if (vFace != 1 && vFace != 7) open *= mix(1.0, 0.72, smoothstep(0.0, 7.0, vDrop));
  float sun = 1.0;
  if (uPlace.w > 0.5) {
    vec3 front = vec3(vFront / 512.0, layer);
    sun = texture(uShade, front).g;
    if (vFace != 1 && vFace != 7) {
      float over = textureLod(uHeights, front, 0.0).r + (textureLod(uShade, front, 0.0).r * 255.0 - 128.0) / 4.0 - y;
      sun = 1.0 - smoothstep(-0.1, 0.9, over);
    }
  }
  litAt = vAt;
  vec3 color = lit(c.rgb, normal, face, 1.0, 0.0, mix(open, 1.0, water), sun);
  if (rock) {
    // Cut through, it's one quiet surface with a lighter rim along the rooms in it.
    float rim = 1.0 - clamp(textureLod(uColors, uv, 1.5).a * 3.984, 0.0, 1.0);
    // How it lies is shaded softly, as if lit from the north-west, so its shape can be read.
    vec3 lie = normalize(cross(dFdy(vAt), dFdx(vAt)));
    if (lie.y < 0.0) lie = -lie;
    float light = 0.8 + 0.35 * dot(lie, normalize(vec3(-0.5, 0.75, -0.45)));
    // Its sides are of what the ground beside them is, unless that glows.
    vec3 beside = textureLod(uColors, vec3(vFront / 512.0, layer), 0.0).rgb;
    float dull = 1.0 - smoothstep(0.55, 0.7, max(beside.r, max(beside.g, beside.b)));
    vec3 side = mix(ROCK * 0.8, beside * 0.62, 0.75 * dull) * face * mix(1.0, 0.55, smoothstep(0.0, 30.0, vDrop));
    color = vFace == 1 || vFace == 7 ? ROCK * (light + 0.7 * smoothstep(0.1, 0.7, rim)) : side;
  }
  if (isCut() && vFace != 1 && vFace != 7) {
    // Walls no tile has any of get a grain from close up, in pixels as big as the blocks' own.
    vec2 g = floor(vec2(vPlace.x + vPlace.y, y) * 16.0 + 0.01);
    color *= 1.0 + (speck(g) * 0.35 + speck(floor(g / vec2(4.0, 2.0)) + 7.0) * 0.5) * (1.0 - smoothstep(25.0, 90.0, off))
      + speck(floor(g / 16.0) + 3.0) * 0.22 * (1.0 - smoothstep(90.0, 300.0, off));
  }
  float edge;
  if (water > 0.0) color = mix(color, surface(color, vAt, sun, 1.0, edge), water);
  // How solid it is says where water is, for the looks that mirror things in it. The page doesn't show it.
  oColor = vec4(marked(finish(color, vAt, vEdge), 9.0), 1.0 - water);

}`;

/** Covers the screen, or as much of it as is in view. */
export const WHOLE_VERTEX = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 1.0, 1.0); }`;

/**
 * How high the land's shadow stands over each column: red is how far over the column's own top it
 * reaches, in quarter blocks around 128, and green is how much sun that top gets. It walks from each
 * column towards the sun, in longer steps the further it gets.
 */
export const SHADE_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;
uniform vec3 uToward;     // how far x and z go in a block's length towards the sun, and how far up
uniform int uSteps;
uniform float uGrow;
${HEIGHTS}
out vec2 oShade;
float smoothAt(vec2 p, float lod) {
  float wide = 512.0;
  vec2 r = floor(p / wide);
  if (r.x < -1.0 || r.x > 1.0 || r.y < -1.0 || r.y > 1.0) return UNKNOWN;
  int layer = uAround[(int(r.y) + 1) * 3 + int(r.x) + 1];
  if (layer < 0) return UNKNOWN;
  float h = textureLod(uHeights, vec3(p / wide - r, float(layer)), lod).r;
  return h > ${HIGHEST} ? UNKNOWN : h;
}
void main() {
  vec2 p = gl_FragCoord.xy * uCell;
  float own = heightAt(ivec2(gl_FragCoord.xy), 0);
  float high = own - 32.0;
  float sun = 1.0;
  float gap = uCell;
  float t = uCell * 0.9;
  for (int i = 0; i < uSteps; i++) {
    float lod = max(0.0, log2(gap / uCell * 0.75));
    float over = smoothAt(p + uToward.xy * t, lod) - uToward.z * t;
    high = max(high, over);
    // Shadows soften the further they fall.
    sun = min(sun, 1.0 - smoothstep(0.05, 0.6 + t * 0.045, over - own));
    gap = max(uCell, t * uGrow);
    t += gap;
  }
  oShade = vec2((clamp(high - own, -32.0, 31.7) * 4.0 + 128.0) / 255.0, sun);
}`;

/** The picture before it at half the size. */
export const HALVE_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;
uniform sampler2DArray uShade;
uniform int uLayer;
uniform int uLevel;
out vec2 oShade;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) * 2;
  oShade = (texelFetch(uShade, ivec3(p, uLayer), uLevel).rg + texelFetch(uShade, ivec3(p + ivec2(1, 0), uLayer), uLevel).rg
    + texelFetch(uShade, ivec3(p + ivec2(0, 1), uLayer), uLevel).rg + texelFetch(uShade, ivec3(p + ivec2(1, 1), uLayer), uLevel).rg) * 0.25;
}`;

/** The mist where there's no land to draw at all, out to the horizon. */
export const MIST_VERTEX = `${HEAD}${SCENE}
uniform float uWide;
out vec3 vAt;
void main() {
  vec2 p = vec2(float(gl_VertexID & 1) * 2.0 - 1.0, 1.0 - float(gl_VertexID >> 1) * 2.0);
  vAt = vec3(p.x * uWide + uFog.z, uMistLevel - uEyeHeight, p.y * uWide + uFog.w);
  gl_Position = uToScreen * vec4(vAt, 1.0);
}`;

export const MIST_FRAGMENT = `${HEAD}
in vec3 vAt;
out vec4 oColor;
uniform uint uTiled[32];  // regions with blocks and no overview yet, a bit each
uniform vec2 uFirst;      // where the first of them starts, from the eye
${LIGHT}
void main() {
  vec2 off = abs(vAt.xz - uFog.zw);
  float edge = max(off.x, off.y) < 7600.0 ? explored(vAt) : 0.0;
  if (edge > (isVoid() ? 3.9 : 0.8)) discard;
  ivec2 r = ivec2(floor((vAt.xz - uFirst) / 512.0));
  if (r.x >= 0 && r.y >= 0 && r.x < 32 && r.y < 32 && ((uTiled[r.y] >> uint(r.x)) & 1u) == 1u) discard;
  vec3 color = finish(vec3(0.0), vAt, 0.0);
  if (isVoid() && edge > 0.0) {
    // Between islands there's no ground for it to lie on, so it thins out into the sky below.
    vec2 w = vAt.xz + uPlace.xy;
    float n = texture(uNoise, w / 311.0).b * 0.6 + texture(uNoise, w.yx / 97.0).b * 0.4;
    color = mix(color, skyAt(normalize(vAt)), smoothstep(0.0, 1.0, pow(min(edge / 3.9, 1.0), mix(0.35, 2.4, n))));
  }
  oColor = vec4(color, 1.0);
}`;

export const SKY_VERTEX = `#version 300 es
precision highp float;
uniform vec3 uForward;
uniform vec3 uRight;
uniform vec3 uUp;
out vec3 vLook;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  vLook = uForward + uRight * p.x + uUp * p.y;
  gl_Position = vec4(p, 1.0, 1.0);
}`;

export const SKY_FRAGMENT = `${HEAD}
in vec3 vLook;
uniform float uStars;
uniform float uDark;      // 1 for someone under ground
uniform highp sampler2DArray uHeights;
uniform highp sampler2DArray uFarHeights;
out vec4 oColor;
${LIGHT}
float hash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1130, 0.0973));
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
void main() {
  vec3 look = normalize(vLook);
  if (look.y < -0.001 && !isVoid()) {
    // What's deep underground is never sent, so a ray that goes down through explored land and meets
    // nothing has gone into a hole that's too deep to see the end of.
    vec3 at = look * (uMistLevel - uEyeHeight) / look.y;
    vec2 off = abs(at.xz - uFog.zw);
    if (max(off.x, off.y) < 7600.0 && explored(at) > 0.8) {
      oColor = vec4(finish(isCut() ? ROCK * 0.6 : ${UNTOLD}, at, uDark > 0.5 || isCut() ? 4.0 : explored(at)), 1.0);
      return;
    }
  }
  // For someone under ground it's only there if the way to it comes out. One that's still in the ground where the last of
  // the land is known has nothing there to be stopped by.
  if (uDark > 0.5) {
    bool under = false;
    float off = 6.0;
    for (int i = 0; i < 44; i++) {
      vec3 at = look * off;
      vec3 p = pictureAt(at.xz);
      off *= 1.16;
      if (p.z < 0.0 || explored(at) < 0.8) continue;
      float h = p.z >= FIRST_FAR ? texelFetch(uFarHeights, ivec3(p.xy * 128.0, p.z - FIRST_FAR), 0).r : texelFetch(uHeights, ivec3(p.xy * 512.0, p.z), 0).r;
      under = h < ${HIGHEST} && at.y + uEyeHeight < h + 1.0;
    }
    if (under) {
      oColor = vec4(${UNTOLD}, 1.0);
      return;
    }
  }
  vec3 color = skyAt(look);

  if (uStars > 0.0 && look.y > 0.0) {
    // Square stars, on the faces of a cube around the world.
    vec3 a = abs(look);
    float most = max(a.x, max(a.y, a.z));
    vec3 cube = look / most * 90.0;
    vec3 cell = floor(cube + 0.5 * step(vec3(most), a));
    float h = hash(cell + 200.0);
    vec3 in_ = abs(fract(cube) - 0.5) * (1.0 - step(vec3(most), a));
    float dot_ = step(max(in_.x, max(in_.y, in_.z)), 0.1 + 0.1 * fract(h * 71.0));
    color += vec3(0.8, 0.86, 1.0) * dot_ * step(0.986, h) * fract(h * 913.0) * uStars * smoothstep(0.02, 0.35, look.y);
  }
  float near = max(dot(look, uSun), 0.0);
  float night = uNight;
  color += uSunColor * (pow(near, 10.0) * 0.3 + pow(near, 180.0) * 0.35) * (1.0 - night) * uHasSun;
  // The sun and the moon are square here.
  vec3 side = normalize(cross(uSun, vec3(0.0, 0.0, 1.0)));
  vec3 over = cross(side, uSun);
  if (near > 0.5 && uHasSun > 0.0) {
    vec2 p = abs(vec2(dot(look, side), dot(look, over))) / near;
    float disc = step(max(p.x, p.y), mix(0.055, 0.04, night));
    color = mix(color, mix(vec3(1.0, 0.95, 0.78), vec3(0.86, 0.9, 1.0), night), disc);
  }
  oColor = vec4(color, 1.0);
}`;

/** One colour over everything, for going from one dimension to another. */
export const VEIL_FRAGMENT = `#version 300 es
precision highp float;
uniform vec4 uVeil;
out vec4 oColor;
void main() { oColor = uVeil; }`;

export type Uniforms = Record<string, WebGLUniformLocation | null>;
export interface Program {
  readonly program: WebGLProgram;
  readonly at: Uniforms;
  /** Whether it can be used without waiting for it to be compiled. */
  readonly ready: boolean;
}

/**
 * Starts compiling a program. The browser does several at once and off the page's thread, so nothing
 * waits for one until it's first used. Its samplers and its scene are at the places every program shares,
 * and `then` can set what else it needs once.
 */
export function link(gl: WebGL2RenderingContext, vertex: string, fragment: string, then?: (made: Pick<Program, "program" | "at">) => void): Program {
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  const program = gl.createProgram()!;
  const parts = ([[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const).map(([kind, source]) => {
    const s = gl.createShader(kind)!;
    gl.shaderSource(s, source);
    gl.compileShader(s);
    gl.attachShader(program, s);
    return s;
  });
  gl.linkProgram(program);
  let at: Uniforms | null = null;
  const settle = () => {
    if (at) return at;
    at = finish(gl, program, parts);
    then?.({ program, at });
    return at;
  };
  return {
    get program() {
      settle();
      return program;
    },
    get at() {
      return settle();
    },
    get ready() {
      return at !== null || !parallel || gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR) === true;
    },
  };
}

function finish(gl: WebGL2RenderingContext, program: WebGLProgram, parts: WebGLShader[]): Uniforms {
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    for (const s of parts) if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`A shader doesn't compile: ${gl.getShaderInfoLog(s)}`);
    throw new Error(`The shaders don't link: ${gl.getProgramInfoLog(program)}`);
  }
  for (const s of parts) gl.deleteShader(s);
  const at: Uniforms = {};
  const count = (gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number) ?? 0;
  for (let i = 0; i < count; i++) {
    const name = gl.getActiveUniform(program, i)!.name.replace("[0]", "");
    at[name] = gl.getUniformLocation(program, name);
  }
  gl.useProgram(program);
  for (const [name, unit] of Object.entries(UNITS)) if (at[name]) gl.uniform1i(at[name], unit);
  const scene = gl.getUniformBlockIndex(program, "Scene");
  if (scene !== gl.INVALID_INDEX) gl.uniformBlockBinding(program, scene, 0);
  // A uniform a shader doesn't use is no error to set.
  return new Proxy(at, { get: (o, k: string) => o[k] ?? null });
}
