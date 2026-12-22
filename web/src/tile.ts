// The server's tiles and overviews, read as server/tile.calx and server/overview.calx write them.

export const TILE = 64;
export const REGION = 512;

export interface Tile {
  floor: number;
  high: number;
  /** Where each layer's blocks start among the others, with the end of the last one's after them. */
  rows: Uint32Array;
  palette: Uint16Array;
  kinds: Uint16Array;
  spots: Uint16Array;
  masks: Uint8Array;
  lights: Uint8Array;
  corners: Uint8Array;
  /** The biome of each 4 × 4 columns, 24 × 24 of them with 4 of the tiles around on each side. */
  biomes: Uint8Array;
  biomeNames: string[];
}

function names(bytes: Uint8Array, start: number): string[] {
  const utf8 = new TextDecoder();
  const out: string[] = [];
  let at = start;
  for (let left = bytes[at++]; left > 0; left--) {
    const length = bytes[at++];
    out.push(utf8.decode(bytes.subarray(at, at + length)));
    at += length;
  }
  return out;
}

export function readTile(buffer: ArrayBuffer): Tile {
  const head = new DataView(buffer);
  if (head.getUint32(0, true) !== 0x314e5553) throw new Error("this isn't a tile");
  const floor = head.getInt32(4, true);
  const high = head.getUint32(8, true);
  const blocks = head.getUint32(12, true);
  const faces = head.getUint32(16, true);
  const lit = head.getUint32(20, true);
  const kindsUsed = head.getUint32(24, true);
  let at = 28;
  const counts = new Uint32Array(buffer, at, high);
  at += high * 4;
  const rows = new Uint32Array(high + 1);
  for (let y = 0; y < high; y++) rows[y + 1] = rows[y] + counts[y];
  const shorts = (n: number) => {
    const out = new Uint16Array(buffer, at, n);
    at += n * 2;
    return out;
  };
  const bytes = (n: number) => {
    const out = new Uint8Array(buffer, at, n);
    at += n;
    return out;
  };
  const palette = shorts(kindsUsed);
  const kinds = shorts(blocks);
  const spots = shorts(blocks);
  const masks = bytes(blocks);
  const lights = bytes(lit);
  const corners = bytes(faces);
  const biomes = bytes(576);
  return { floor, high, rows, palette, kinds, spots, masks, lights, corners, biomes, biomeNames: names(new Uint8Array(buffer), at) };
}

/** The state of the block at a place in a tile, or 0 if none was sent there. */
export function blockAt(tile: Tile, x: number, y: number, z: number): number {
  const layer = y - tile.floor;
  if (layer < 0 || layer >= tile.high) return 0;
  const spot = z * TILE + x;
  let low = tile.rows[layer];
  let high = tile.rows[layer + 1] - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const s = tile.spots[middle];
    if (s === spot) return tile.palette[tile.kinds[middle]];
    if (s < spot) low = middle + 1;
    else high = middle - 1;
  }
  return 0;
}

export interface Overview {
  tops: Uint16Array;
  /** The height of each column's top block, or -32768 where there's no chunk. */
  heights: Int16Array;
  depths: Uint8Array;
  biomes: Uint8Array;
  biomeNames: string[];
}

export function readOverview(buffer: ArrayBuffer): Overview {
  if (new DataView(buffer).getUint32(0, true) !== 0x314f5553) throw new Error("this isn't an overview");
  const n = REGION * REGION;
  return {
    tops: new Uint16Array(buffer, 4, n),
    heights: new Int16Array(buffer, 4 + n * 2, n),
    depths: new Uint8Array(buffer, 4 + n * 4, n),
    biomes: new Uint8Array(buffer, 4 + n * 5, n),
    biomeNames: names(new Uint8Array(buffer), 4 + n * 6),
  };
}
