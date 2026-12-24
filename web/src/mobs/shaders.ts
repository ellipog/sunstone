// The mobs' shaders. A corner is moved by its part's matrix, which is three pixels of a picture of
// them all, then turned the way the mob faces and put where it stands, from the camera.
import { hardPixels } from "../faces/shader";
import { LIGHT, SHADOW } from "../shaders";

/** The texture units a layer may use for itself. Unit 0 has the blocks' textures. */
export const SHEET_UNIT = 8;
export const BONES_UNIT = 9;
export const TEXT_UNIT = 10;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DArray;
precision highp sampler2DShadow;
`;

export const MOB_VERTEX = `${HEAD}
layout(location = 0) in vec3 aAt;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aUv;      // u, v, the part, and the layer of the blocks' textures or -1
layout(location = 3) in vec4 iAt;      // where it stands, from the camera, and the way it faces
layout(location = 4) in vec4 iSpot;    // where its texture is on the sheet
layout(location = 5) in vec4 iLook;    // its first matrix, its sky and lamp light, and 1 if it shines or 0.5 if it has no shade
layout(location = 6) in vec4 iTint;    // its colour, and 1 if it has just been hurt
uniform mat4 uView;
uniform sampler2D uBones;
centroid out vec2 vUv;
out vec3 vAt;
out vec3 vNormal;
flat out float vLayer;
flat out vec3 vLook;
flat out vec4 vTint;
void main() {
  int first = int(iLook.x + 0.5) + int(aUv.z + 0.5) * 3;
  int wide = textureSize(uBones, 0).x;
  vec4 r0 = texelFetch(uBones, ivec2(first % wide, first / wide), 0);
  vec4 r1 = texelFetch(uBones, ivec2((first + 1) % wide, (first + 1) / wide), 0);
  vec4 r2 = texelFetch(uBones, ivec2((first + 2) % wide, (first + 2) / wide), 0);
  vec4 at = vec4(aAt, 1.0);
  vec3 p = vec3(dot(r0, at), dot(r1, at), dot(r2, at));
  vec3 n = vec3(dot(r0.xyz, aNormal), dot(r1.xyz, aNormal), dot(r2.xyz, aNormal));
  float c = cos(iAt.w);
  float s = sin(iAt.w);
  p = vec3(p.x * c - p.z * s, p.y, p.x * s + p.z * c);
  n = vec3(n.x * c - n.z * s, n.y, n.x * s + n.z * c);
  vAt = p + iAt.xyz;
  vNormal = n;
  vUv = aUv.w < 0.0 ? iSpot.xy + aUv.xy * iSpot.zw : aUv.xy;
  vLayer = aUv.w;
  vLook = vec3(iLook.y / 15.0, iLook.z / 15.0, iLook.w);
  vTint = iTint;
  gl_Position = uView * vec4(vAt, 1.0);
}`;

const TEXEL = `
uniform sampler2D uSheet;
uniform sampler2DArray uBlocks;
${hardPixels("blockAt", "uBlocks")}
vec4 texel() {
  vec2 dx = dFdx(vUv);
  vec2 dy = dFdy(vUv);
  return vLayer < 0.0 ? textureGrad(uSheet, vUv, dx, dy) : blockAt(vec3(vUv, vLayer), dx, dy);
}
`;

export const MOB_FRAGMENT = `${HEAD}
centroid in vec2 vUv;
in vec3 vAt;
in vec3 vNormal;
flat in float vLayer;
flat in vec3 vLook;
flat in vec4 vTint;
uniform float uLeast;     // how solid a pixel must be to be drawn
out vec4 oColor;
${LIGHT}
${SHADOW}
${TEXEL}
void main() {
  vec4 t = texel();
  if (t.a < uLeast) discard;
  litAt = vAt;
  // As red as the game has them.
  vec3 color = mix(t.rgb * vTint.rgb, vec3(1.0, 0.0, 0.0), vTint.a * 0.3);
  if (vLook.z < 0.75) {
    vec3 normal = normalize(vNormal + vec3(0.0, 1e-5, 0.0));
    if (dot(normal, vAt) > 0.0) normal = -normal;
    // Text is as light from every side.
    if (vLook.z > 0.25) normal = vec3(0.0, 1.0, 0.0);
    vec3 q = normal * normal;
    float face = q.x * 0.68 + q.y * (normal.y > 0.0 ? 1.0 : 0.55) + q.z * 0.82;
    float sun = dot(normal, uSun) > 0.0 && uHasSun > 0.0 ? sunlit(vAt, normal) : 0.0;
    color = lit(color, normal, face, vLook.x, vLook.y, 1.0, sun);
  }
  oColor = vec4(fogged(color, vAt), t.a);
}`;

export const MOB_CAST = `${HEAD}
centroid in vec2 vUv;
in vec3 vAt;
flat in float vLayer;
${TEXEL}
void main() {
  if (texel().a < 0.5) discard;
}`;

export const DOT_VERTEX = `${HEAD}
layout(location = 0) in vec4 aAt;      // where it is, from the camera, and how many pixels it takes
layout(location = 1) in vec4 aColor;   // its colour, and its light
uniform mat4 uView;
uniform vec2 uFade;
out vec3 vAt;
flat out vec4 vColor;
flat out vec2 vLight;
void main() {
  vAt = aAt.xyz;
  int light = int(aColor.a + 0.5);
  vLight = vec2(float(light >> 4), float(light & 15)) / 15.0;
  vColor = vec4(aColor.rgb, smoothstep(uFade.x, uFade.y, aAt.w));
  gl_Position = uView * vec4(vAt, 1.0);
  // A mob is about half as wide as it's high.
  gl_PointSize = max(1.0, aAt.w * 0.7);
}`;

export const DOT_FRAGMENT = `${HEAD}
in vec3 vAt;
flat in vec4 vColor;
flat in vec2 vLight;
out vec4 oColor;
${LIGHT}
void main() {
  litAt = vAt;
  if (vColor.a < 1.0 && dither() >= vColor.a) discard;
  oColor = vec4(fogged(lit(vColor.rgb, vec3(0.0, 1.0, 0.0), 0.85, vLight.x, vLight.y, 1.0, 0.7), vAt), 1.0);
}`;

