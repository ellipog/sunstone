// Which of a biome's colours blocks take, and the colours that change from place to place. The biomes'
// own are worked out by the server (server/ready.calx).
import type { State } from "./look";

export type Rgb = [number, number, number];

export interface BiomeColors {
  grass: Rgb;
  foliage: Rgb;
  dry: Rgb;
  water: Rgb;
}

const rgb = (n: number): Rgb => [(n >> 16) & 255, (n >> 8) & 255, n & 255];

const GRASS = /^(grass_block|short_grass|tall_grass|fern|large_fern|potted_fern|sugar_cane|bush|pink_petals|wildflowers)$/;
const FOLIAGE = /^(oak_leaves|jungle_leaves|acacia_leaves|dark_oak_leaves|mangrove_leaves|vine)$/;

/** Which of a biome's colours a block's tinted faces take, or a colour of its own. */
export function tintOf(state: State): keyof BiomeColors | Rgb {
  const name = state.name.slice(state.name.indexOf(":") + 1);
  if (GRASS.test(name)) return "grass";
  if (FOLIAGE.test(name)) return "foliage";
  if (name === "leaf_litter") return "dry";
  if (name === "water" || name === "bubble_column" || name === "water_cauldron") return "water";
  if (name === "birch_leaves") return rgb(0x80a755);
  if (name === "spruce_leaves") return rgb(0x619961);
  if (name === "lily_pad") return rgb(0x208030);
  if (name === "redstone_wire") {
    const f = Number(state.props.power ?? 0) / 15;
    return [f * 0.6 + (f > 0 ? 0.4 : 0.3), Math.max(0, f * f * 0.7 - 0.5), Math.max(0, f * f * 0.6 - 0.7)].map((v) => Math.round(v * 255)) as Rgb;
  }
  if (/^attached_(melon|pumpkin)_stem$/.test(name)) return rgb(0xe0c71c);
  if (/^(melon|pumpkin)_stem$/.test(name)) {
    const age = Number(state.props.age ?? 0);
    return [age * 32, 255 - age * 8, age * 4];
  }
  return [255, 255, 255];
}

// Swamps have grass of two shades, in patches the game lays out by noise that's the same in every
// world: simplex noise from the seed 2345.
const GRADIENTS = [[1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [-1, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0, 1], [0, -1]];
let table: Uint8Array | undefined;

function shuffled(): Uint8Array {
  const most = (1n << 48n) - 1n;
  let seed = 2345n ^ 0x5deece66dn;
  const next = () => {
    seed = (seed * 0x5deece66dn + 11n) & most;
    return Number(seed >> 17n);
  };
  // The first six go to the noise's place, which here is 0.
  for (let i = 0; i < 6; i++) next();
  const out = Uint8Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0; i < 256; i++) {
    const left = 256 - i;
    const bits = next();
    const k = i + ((left & (left - 1)) === 0 ? Math.floor((bits / 2147483648) * left) : bits % left);
    [out[i], out[k]] = [out[k], out[i]];
  }
  return out;
}

function noise(x: number, y: number): number {
  table ??= shuffled();
  const p = table;
  const slant = (3 - Math.sqrt(3)) / 6;
  const s = (x + y) * 0.5 * (Math.sqrt(3) - 1);
  const i = Math.floor(x + s);
  const j = Math.floor(y + s);
  const x0 = x - (i - (i + j) * slant);
  const y0 = y - (j - (i + j) * slant);
  const [di, dj] = x0 > y0 ? [1, 0] : [0, 1];
  const corner = (a: number, b: number, dx: number, dy: number) => {
    const t = 0.5 - dx * dx - dy * dy;
    if (t < 0) return 0;
    const [gx, gy] = GRADIENTS[p[(i + a + p[(j + b) & 255]) & 255] % 12];
    return t * t * t * t * (gx * dx + gy * dy);
  };
  return 70 * (corner(0, 0, x0, y0) + corner(di, dj, x0 - di + slant, y0 - dj + slant) + corner(1, 1, x0 - 1 + 2 * slant, y0 - 1 + 2 * slant));
}

/** The colour of a swamp's grass at a place in the world. */
export const swampGrass = (x: number, z: number): Rgb => rgb(noise(x * 0.0225, z * 0.0225) < -0.1 ? 0x4c763c : 0x6a7039);
