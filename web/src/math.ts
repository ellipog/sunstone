// 4 × 4 matrices, column by column as WebGL takes them, and what else the camera needs.

export type Vec3 = [number, number, number];
export type Mat4 = Float32Array;

export const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

export function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

export function perspective(fov: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fov / 2);
  const out = new Float32Array(16);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) / (near - far);
  out[11] = -1;
  out[14] = (2 * far * near) / (near - far);
  return out;
}

export function orthographic(half: number, near: number, far: number): Mat4 {
  const out = new Float32Array(16);
  out[0] = 1 / half;
  out[5] = 1 / half;
  out[10] = 2 / (near - far);
  out[14] = (far + near) / (near - far);
  out[15] = 1;
  return out;
}

export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** The matrix that undoes another. */
export function undo(m: Mat4): Mat4 {
  const out = new Float32Array(16);
  // Each pair of rows' and columns' own part, which the rest are made of.
  const a = [0, 1, 2, 3].map((r) => [0, 1, 2, 3].map((c) => m[c * 4 + r]));
  const s = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]].map(([i, j]) => a[0][i] * a[1][j] - a[1][i] * a[0][j]);
  const t = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]].map(([i, j]) => a[2][i] * a[3][j] - a[3][i] * a[2][j]);
  const whole = s[0] * t[5] - s[1] * t[4] + s[2] * t[3] + s[3] * t[2] - s[4] * t[1] + s[5] * t[0];
  const rows = [
    [a[1][1] * t[5] - a[1][2] * t[4] + a[1][3] * t[3], -a[0][1] * t[5] + a[0][2] * t[4] - a[0][3] * t[3], a[3][1] * s[5] - a[3][2] * s[4] + a[3][3] * s[3], -a[2][1] * s[5] + a[2][2] * s[4] - a[2][3] * s[3]],
    [-a[1][0] * t[5] + a[1][2] * t[2] - a[1][3] * t[1], a[0][0] * t[5] - a[0][2] * t[2] + a[0][3] * t[1], -a[3][0] * s[5] + a[3][2] * s[2] - a[3][3] * s[1], a[2][0] * s[5] - a[2][2] * s[2] + a[2][3] * s[1]],
    [a[1][0] * t[4] - a[1][1] * t[2] + a[1][3] * t[0], -a[0][0] * t[4] + a[0][1] * t[2] - a[0][3] * t[0], a[3][0] * s[4] - a[3][1] * s[2] + a[3][3] * s[0], -a[2][0] * s[4] + a[2][1] * s[2] - a[2][3] * s[0]],
    [-a[1][0] * t[3] + a[1][1] * t[1] - a[1][2] * t[0], a[0][0] * t[3] - a[0][1] * t[1] + a[0][2] * t[0], -a[3][0] * s[3] + a[3][1] * s[1] - a[3][2] * s[0], a[2][0] * s[3] - a[2][1] * s[1] + a[2][2] * s[0]],
  ];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) out[c * 4 + r] = rows[r][c] / (whole || 1);
  return out;
}

/** Looks along `forward` from the origin, with `right` to the right. */
export function looking(forward: Vec3, right: Vec3): Mat4 {
  const up = cross(right, forward);
  return new Float32Array([right[0], up[0], -forward[0], 0, right[1], up[1], -forward[1], 0, right[2], up[2], -forward[2], 0, 0, 0, 0, 1]);
}

/** Whether a box can be seen, by the six planes of a view. The box is relative to the camera. */
export function inView(m: Mat4, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
  for (let p = 0; p < 6; p++) {
    const row = p >> 1;
    const sign = p & 1 ? -1 : 1;
    const a = m[3] + sign * m[row];
    const b = m[7] + sign * m[4 + row];
    const c = m[11] + sign * m[8 + row];
    const d = m[15] + sign * m[12 + row];
    if (a * (a > 0 ? x1 : x0) + b * (b > 0 ? y1 : y0) + c * (c > 0 ? z1 : z0) + d < 0) return false;
  }
  return true;
}
