// The days of the history: where a hand on the slider can stop, how the slab is divided into layers, and what
// a moment is called. Days and hours are those of the person looking, wherever the server is.

export const MINUTE = 60000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** How far apart stops may be, and the most of them before they're further apart. A day is the furthest. */
const STEPS = [5 * MINUTE, 15 * MINUTE, HOUR, 3 * HOUR, 6 * HOUR, DAY];
const MOST_STOPS = 130;
/** A layer is at least this many pixels wide. */
const THINNEST = 6;

/** The last stop, which is now. */
export const NOW = 0;

/** How far apart the stops of a history are. */
export function stepOf(from: number, to: number): number {
  return STEPS.find((s) => (to - from) / s <= MOST_STOPS) ?? DAY;
}

/** The start of the day a moment is in, some days on. */
function dayAt(moment: number, days = 0): number {
  const d = new Date(moment);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
}

// Every so far through each day from midnight, by the clock, so that stops are at even hours on the days the
// clocks change too.
function evenly(from: number, to: number, step: number): number[] {
  const out: number[] = [];
  for (let day = 0; ; day++) {
    const d = new Date(dayAt(from, day));
    if (d.getTime() > to) return out;
    for (let n = 0; n < DAY / step; n++) {
      const at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, (n * step) / MINUTE).getTime();
      if (at > Math.max(from, out[out.length - 1] ?? 0) && at < to) out.push(at);
    }
  }
}

/**
 * Where a hand can stop: the first moment there is, then even hours or the end of each day, and now, as
 * `NOW`. Each is a whole minute, as the server has them.
 */
export function stopsOf(from: number, to: number): number[] {
  const step = stepOf(from, to);
  const first = Math.ceil(from / MINUTE) * MINUTE;
  // One right beside either end would be hard to tell from it.
  const inside = evenly(first, to, step).filter((at) => at - first > step * 0.2 && to - at > step * 0.2);
  return [first, ...inside, NOW];
}

/**
 * The stops with one more for a moment that a link leads to, so that whoever opens it sees what was shared. How far
 * apart the others are depends on how long the history has become since.
 */
export function withStop(stops: number[], moment: number): number[] {
  const at = Math.max(stops[0], Math.floor(moment / MINUTE) * MINUTE);
  if (stops.includes(at)) return stops;
  return [...stops.slice(0, -1), at].sort((a, b) => a - b).concat(NOW);
}

/** Which stop is nearest to a share of the way from the first moment to now. */
export function nearest(stops: number[], from: number, to: number, share: number): number {
  const at = from + (to - from) * share;
  let best = stops.length - 1;
  stops.forEach((s, i) => {
    if (Math.abs((s || to) - at) < Math.abs((stops[best] || to) - at)) best = i;
  });
  return best;
}

export function shareOf(moment: number, from: number, to: number): number {
  return moment === NOW ? 1 : Math.min(1, Math.max(0, (moment - from) / Math.max(1, to - from)));
}

/**
 * Where one layer ends and the next begins, as shares of the slab that many pixels wide: hours, days, weeks,
 * months, quarters or years, whichever is wide enough to see.
 */
export function layersOf(from: number, to: number, wide: number): number[] {
  const least = ((to - from) * THINNEST) / Math.max(1, wide);
  const step = STEPS.find((s) => s >= least && s >= stepOf(from, to));
  let all: number[];
  if (step) all = evenly(from, to, step);
  else {
    const months = least <= 7 * DAY ? 0 : ([1, 3, 12].find((m) => m * 28 * DAY >= least) ?? 12);
    all = [];
    for (let day = 0; ; day++) {
      const at = dayAt(from, day);
      if (at >= to) break;
      const d = new Date(at);
      if (at > from && (months ? d.getDate() === 1 && d.getMonth() % months === 0 : d.getDay() === 1)) all.push(at);
    }
  }
  return all.map((at) => shareOf(at, from, to));
}

/** How many of the looker's own days ago a moment was. */
export function daysAgo(moment: number, now: number): number {
  return Math.round((dayAt(now) - dayAt(moment)) / DAY);
}

/** The moment to name a stop by. The end of a day is called by that day, and not by the one it's the start of. */
export function named(stop: number, step: number): number {
  return step >= DAY && stop === dayAt(stop) ? stop - 1 : stop;
}
