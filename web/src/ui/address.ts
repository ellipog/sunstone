// The address holds the view, so a link opens where it was copied:
// x, y, z, distance, turn, tilt, hour, and the dimension when it isn't the Overworld.
import { FARTHEST, NEAREST, type View } from "../map";
import { clamp } from "../math";
import { DEGREE, type Dimension, dimensionNow, OVERWORLD, type TheMap } from "./page";

export interface Spot {
  /** A distance of 0 means someone standing there, with `y` as high as their eyes. */
  view: Partial<View>;
  time?: number;
  dimension: string;
}

/** As far from the middle as a world goes, and as high and low as a data pack may make one, with room to look on. */
export const EDGE = 30_000_000;
export const HIGHEST = 4096;

// Anyone can write a link, so each number is kept to what the map can show.
export function readAddress(): Spot | null {
  const parts = location.hash.slice(1).split("/");
  const n = parts.slice(0, 7).map(Number);
  if (n.length < 6 || n.some((v) => !Number.isFinite(v))) return null;
  const id = parts.slice(7).join("/");
  const walks = n[3] === 0;
  return {
    view: {
      x: clamp(n[0], -EDGE, EDGE),
      y: clamp(n[1], -HIGHEST, HIGHEST),
      z: clamp(n[2], -EDGE, EDGE),
      far: walks ? 0 : clamp(n[3], NEAREST, FARTHEST),
      turn: (n[4] % 360) * DEGREE,
      tilt: clamp(n[5], walks ? -88 : 7, walks ? 88 : 89.9) * DEGREE,
    },
    time: n.length > 6 ? clamp(n[6], 0, 24) : undefined,
    dimension: id ? (id.includes(":") ? id : `minecraft:${id}`) : OVERWORLD,
  };
}

export function writeAddress(v: View, time: number, dimension: Dimension): string {
  const turn = (((v.turn / DEGREE) % 360) + 360) % 360;
  // Someone who stands somewhere stands there to a tenth of a block, or they'd be in a wall.
  const fine = v.far === 0 ? 1 : 0;
  const parts = [v.x.toFixed(fine), v.y.toFixed(fine), v.z.toFixed(fine), v.far.toFixed(0), turn.toFixed(0), (v.tilt / DEGREE).toFixed(0), time.toFixed(1)];
  if (dimension.id !== OVERWORLD) parts.push(dimension.id.replace(/^minecraft:/, ""));
  return `#${parts.join("/")}`;
}

/**
 * Keeps the address up to date, once the view has come to rest: Safari allows only so many changes.
 * Says whether it's still moving, and so has to be called again.
 */
export function keepAddress(map: TheMap): () => boolean {
  let shown = location.hash;
  let last = "";
  return () => {
    const now = writeAddress(map.walker ? { ...map.heading, far: 0 } : map.heading, map.time, dimensionNow(map));
    if (now === last && now !== shown) {
      history.replaceState(null, "", now);
      shown = now;
    }
    const moving = now !== last;
    last = now;
    return moving;
  };
}
