// The address holds the view, so a link opens where it was copied:
// x, y, z, distance, turn, tilt, hour, and the dimension when it isn't the Overworld.
//
// They're after a # while someone looks about, and in the path, after /at/, in a link that's given to
// others: that part reaches the server, which makes a picture of the place for a preview. After an & come
// things that are the page's own: `then`, the moment that's shown when it isn't now, and `key`, which
// signs someone in and is taken away in index.html before anything is loaded.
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

/** The place in an address, or nothing if there's none. One after the # is newer than one in the path. */
export function readAddress(at: { hash: string; pathname: string } = location): Spot | null {
  const path = /\/at\/(.+?)\/?$/.exec(at.pathname)?.[1] ?? "";
  return readSpot(at.hash.slice(1).split("&")[0]) ?? readSpot(decode(path));
}

/** The moment in an address, in milliseconds since 1970, or 0 for now. */
export function readMoment(hash = location.hash): number {
  const n = Number(/[#&]then=(\d{1,15})(?:&|$)/.exec(hash)?.[1]);
  return Number.isSafeInteger(n) ? n : 0;
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return "";
  }
}

// Anyone can write a link, so each number is kept to what the map can show.
function readSpot(text: string): Spot | null {
  const parts = text.split("/");
  const n = parts.slice(0, 7).map((p) => (p.trim() ? Number(p) : NaN));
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

function writeSpot(v: View, time: number, dimension: Dimension): string {
  const turn = (((v.turn / DEGREE) % 360) + 360) % 360;
  // Someone who stands somewhere stands there to a tenth of a block, or they'd be in a wall.
  const fine = v.far === 0 ? 1 : 0;
  const parts = [v.x.toFixed(fine), v.y.toFixed(fine), v.z.toFixed(fine), v.far.toFixed(0), turn.toFixed(0), (v.tilt / DEGREE).toFixed(0), time.toFixed(1)];
  if (dimension.id !== OVERWORLD) parts.push(dimension.id.replace(/^minecraft:/, ""));
  return parts.join("/");
}

/** The address of a view for the address bar, from the site's root. */
export function writeAddress(v: View, time: number, dimension: Dimension, moment = 0): string {
  return `/#${writeSpot(v, time, dimension)}${moment ? `&then=${moment}` : ""}`;
}

/** A link to a view to give to others, with its place in the path. */
export function writeLink(v: View, time: number, dimension: Dimension, moment = 0): string {
  return `${location.origin}/at/${writeSpot(v, time, dimension)}${moment ? `#then=${moment}` : ""}`;
}

/**
 * Keeps the address up to date, once the view has come to rest: Safari allows only so many changes.
 * Says whether it's still moving, and so has to be called again. `moment` is the one that's chosen.
 */
export function keepAddress(map: TheMap, moment: () => number): () => boolean {
  let shown = location.pathname + location.search + location.hash;
  let last = "";
  return () => {
    const now = writeAddress(map.walker ? { ...map.heading, far: 0 } : map.heading, map.time, dimensionNow(map), moment());
    if (now === last && now !== shown) {
      history.replaceState(null, "", now);
      shown = now;
    }
    const moving = now !== last;
    last = now;
    return moving;
  };
}
