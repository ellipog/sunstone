// How a tile's faces are laid out in memory: the same in the workers that write them and in the
// shaders that read them. docs/faces.md has it in words.

/** How many steps a cell is cut into for the corners of what isn't a cube. */
export const STEPS = 64;
/** How many texels a row of the faces' texture has. A texel is two numbers of 32 bits. */
export const ROW = 1024;
/** The most cells a face goes over, each way. */
export const MOST = 16;
/** How many texels a quad that's no side of a cube takes: its corners, and what it looks like. */
export const QUAD = 5;
/** How many cells across the grid of a tile's biome colours is: one for each 4 columns, and one past them each side. */
export const COLORS = 18;

// What a face looks like is two numbers. The first has its texture's layer in 11 bits, the way it
// faces in 3, and these. From bit 18 it has the layer that's laid over it, or how it's turned by where
// it is, three bits for each of four, or how far a plant is moved about.
export const FACING = 11;
export const SHADED = 1 << 14;
export const WATER = 1 << 15;
export const GLOWS = 1 << 16;
/** A cube's side that's turned by where it is, or a quad with its other side after it. */
export const VARIED = 1 << 17;
export const TWIN = 1 << 17;
export const MORE = 18;
/** A plant is moved sideways by up to an eighth or a quarter of a block, and down by a tenth or a fifth. */
export const SINK = 20;
/** For a side with something laid over it, such as the grass on dirt. */
export const OVER = 1 << 30;
/** For joined sides whose cells have light and shades of their own, kept beside the faces. */
export const MIXED = 1 << 31;
// The second has its colour in 24 bits, which of the biome's colours it takes instead in 3, and these.
export const KIND = 24;
export const TURN = 27;
/** Leaves far off, which are darker for having no holes. */
export const DIM = 1 << 30;
/** The top of a fluid, a bit lower than its cell's. */
export const LOWERED = 1 << 31;

export const SOLID_PASS = 0;
export const CUT_PASS = 1;
export const WATER_PASS = 2;

/**
 * The order of a tile's sides by the way they look: north, west, up, east, south and down. What's
 * seen from above and one corner is all together in it, or in two parts.
 */
export const WAYS = [2, 4, 1, 5, 3, 0];

/**
 * A tile's faces are kept in groups, one after another. Each pass has its cubes' sides in the order
 * of `WAYS`, and then everything else. The cut-out ones have leaves in between, and then the sides
 * between two leaves, which only show through the leaves close by.
 */
export const GROUPS = 33;
export const FIRST = [0, 7, 26];
export const LEAVES = 13;
export const INNER = 19;
/**
 * Each group's faces are kept by the square of 16 × 16 cells they're in, row by row, so the squares that
 * can't be seen aren't sent. No face goes over from one square into another.
 */
export const SQUARES = 16;
/** Where in `starts` the squares' ends are over, and the rest begins. */
export const END = GROUPS * SQUARES;
/** Each pass's group of what isn't a cube's side. */
export const ODD = [6, 25, 32];
/** The place in `WAYS` of each way. */
export const PLACE_OF = [5, 2, 0, 4, 1, 3];

/** A tile's faces, ready for the graphics card. */
export interface Mesh {
  /** The faces, and then what they look like, in whole rows of `ROW` texels. */
  faces: ArrayBuffer;
  /**
   * Which face each group's squares start at, 16 for each group, and at `END` where the last one ends,
   * which is where the cubes' looks start. Then where the quads do, the grid of biome colours, or 0
   * when there is none, and the light and shades of joined faces' cells. Then the lowest layer of each square and the highest.
   */
  starts: Uint32Array;
  low: number;
  top: number;
}

/** A side's corners from its texture's top left, down and round: x, y and z of each. */
export const SIDES = [
  [0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 1], [0, 1, 0, 0, 1, 1, 1, 1, 1, 1, 1, 0], [1, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0],
  [0, 1, 1, 0, 0, 1, 1, 0, 1, 1, 1, 1], [0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 1, 1], [1, 1, 1, 1, 0, 1, 1, 0, 0, 1, 1, 0],
];

/** The axis across a side, the first of the pair its corners' shades are counted by, then the second. */
export const ACROSS = [[0, 2], [0, 2], [0, 1], [0, 1], [2, 1], [2, 1]];

/** How light each of a corner's shades is, of 255. */
export const OPEN = [120, 170, 215, 255];
