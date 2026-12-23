// Where names go on the screen, so that none lies over another. Each has its place right over its person.
// Where some would meet they're stacked, the nearest person's at the bottom, and past a few the rest are
// only counted. One alone is never counted, since its name takes no more room than that would.
//
// People walk, so this has a memory: names make way at once, and come back down only once there has been
// room for a while. Who's below whom changes only when one has clearly walked past the other. Every move
// is a glide.

/** How high a name is, the room between two, and how near they come to the screen's edges, in pixels. */
export const HIGH = 20;
const GAP = 2;
/** About how wide a count of the rest is. */
const COUNT = 84;
const EDGE = 4;
/** How much lower on the screen someone must be than another to get the place under them. */
const PAST = 14;
/** How much further apart two must be before the upper one comes down than when it went up. */
const CLEAR = 10;
/** How long there must have been room, in milliseconds, how quickly names glide, and the most pixels in a millisecond. */
const SETTLE = 700;
const GLIDE = 55;
const FASTEST = 0.9;
/** A name that's in the way again within so many milliseconds waits twice as long the next time, up to that. */
const SOON = 4000;
/** The most a name goes along with the one it's on top of from one picture to the next, in pixels. */
const STEP = 4;

/** A name to place: the middle of it, and where its lower edge is when nothing's in its way. */
export interface Label {
  id: number;
  x: number;
  y: number;
  wide: number;
  /** Whether it may never be left out. */
  must?: boolean;
}

export interface Screen {
  wide: number;
  high: number;
  /** How many may be on top of each other. */
  most: number;
}

/** Where a name is drawn, how far `x` is from its person, and whether it's away from its own place. */
export interface Placed {
  id: number;
  x: number;
  y: number;
  aside: number;
  raised: boolean;
}

/** A count of the names that found no place, over the stack they'd be in. */
export interface Rest {
  x: number;
  y: number;
  count: number;
}

export interface Layout {
  placed: Placed[];
  rest: Rest[];
  /** Whether any still glides. */
  moving: boolean;
}

interface Memory {
  /** How far up it is to go, and how far it is now, in pixels. Less than 0 is down. */
  target: number;
  lift: number;
  /** Whether it found no place, and since when it could have a better one, or 0. */
  out: boolean;
  since: number;
  /** How many names it's on top of, and whose is right under it, or nobody's. */
  level: number;
  on: number | null;
  /** How long it waits, and when it last took a better place. */
  wait: number;
  came: number;
}

interface Box {
  id: number;
  left: number;
  right: number;
  /** The lower edge. */
  y: number;
  /** How many names it's on top of. */
  level: number;
}

const clamp = (v: number, low: number, high: number) => Math.min(Math.max(v, low), Math.max(low, high));

export class Labels {
  private order: number[] = [];
  private readonly memory = new Map<number, Memory>();
  private last = 0;

  /** Places all names there are now. `calm` has them go where they're to go at once. */
  place(labels: Label[], screen: Screen, now: number, calm = false): Layout {
    const gone = clamp(now - this.last, 0, 200);
    this.last = now;
    const by = new Map(labels.map((l) => [l.id, l]));
    this.arrange(labels, by);

    const boxes: Box[] = [];
    const placed: Placed[] = [];
    const out: Label[] = [];
    let moving = false;
    const glide = (m: Memory, to: number) => {
      const way = (to - m.lift) * (1 - Math.exp(-gone / GLIDE));
      m.lift = calm || Math.abs(to - m.lift) < 0.4 ? to : m.lift + clamp(way, -FASTEST * gone, FASTEST * gone);
      if (m.lift !== to) moving = true;
    };
    for (const id of this.order) {
      const l = by.get(id)!;
      const half = l.wide / 2;
      const x = clamp(l.x, EDGE + half, screen.wide - EDGE - half);
      const y = clamp(l.y, EDGE + HIGH, screen.high - EDGE);
      const old = this.memory.get(id);
      const m: Memory = old ?? { target: 0, lift: 0, out: false, since: 0, level: 0, on: null, wait: SETTLE, came: -Infinity };
      const box = (lift: number, wider = 0): Box => ({ id, left: x - half - wider, right: x + half + wider, y: y - lift, level: 0 });
      const wider = m.target !== 0 || m.out ? CLEAR : 0;
      // Where there's room, which may be on top of more names than there may be.
      const found = room(box(0, wider), boxes, screen);
      const spot = found?.lift ?? (l.must ? 0 : null);
      const on = found?.on ?? null;
      const level = spot === null ? screen.most : levelOf(box(spot, wider), boxes, spot);
      const fits = l.must || level < screen.most;
      if (!old) {
        m.out = !fits;
        m.target = m.lift = spot ?? 0;
        m.level = level;
        m.on = on;
        this.memory.set(id, m);
      } else {
        const off = spot === null ? Infinity : Math.abs(spot - m.target);
        const free = !boxes.some((b) => meet(box(m.target), b));
        // While whom it's on top of is still there, it goes where that leads at once, or there'd be holes in the
        // stack. When they've walked off to the side they may be back in a moment, so it waits before it comes
        // down. It does so too before it's left out or comes back.
        const under = m.on === null ? undefined : by.get(m.on);
        const held = under !== undefined && Math.abs(clamp(under.x, EDGE + under.wide / 2, screen.wide - EDGE - under.wide / 2) - x) < half + under.wide / 2 + CLEAR;
        const nearer = spot !== null && off >= HIGH / 2 && Math.abs(spot) < Math.abs(m.target);
        const waits = m.out ? fits : !fits || (nearer && !held);
        if (waits) m.since ||= now;
        else m.since = 0;
        const due = waits && now - m.since >= m.wait;
        if (due && fits) m.came = now;
        else if (!m.out && (due || (!free && off >= HIGH / 2))) m.wait = now - m.came < SOON ? Math.min(SOON, m.wait * 2) : SETTLE;
        if (due) {
          m.out = !fits;
          m.since = 0;
        }
        if (!m.out && spot !== null && (due || !free || off < HIGH / 2 || (nearer && !waits))) {
          // On top of one who walks it goes along with them, and only a real change of place is a glide. Else
          // it'd lag a hair behind, and the gaps between the names wouldn't be the same.
          if (off <= STEP) m.lift += spot - m.target;
          m.target = spot;
          m.level = level;
          m.on = on;
        }
      }
      if (m.out) {
        out.push({ ...l, x, y });
        continue;
      }
      glide(m, m.target);
      boxes.push({ ...box(m.target), level: m.level });
      placed.push({ id, x, y: y - m.lift, aside: l.x - x, raised: m.target !== 0 });
    }

    // What found no place goes on top of the stack it'd be in.
    const all: Rest[] = [];
    const shown = placed.map((p) => p.y);
    for (const { column, left } of stacks(out, boxes)) {
      const alone = left.length === 1;
      const wide = alone ? left[0].wide : COUNT;
      const middle = alone ? left[0].x : column.reduce((sum, i) => sum + (boxes[i].left + boxes[i].right) / 2, 0) / column.length;
      const x = clamp(middle, EDGE + wide / 2, screen.wide - EDGE - wide / 2);
      // By where the names are drawn now, so that it goes along while they glide.
      const top = Math.min(...column.map((i) => shown[i])) - HIGH - GAP;
      const own: Box = { id: left[0].id, left: x - wide / 2, right: x + wide / 2, y: top, level: 0 };
      const others = boxes.filter((_, i) => !column.includes(i));
      const y = Math.max(EDGE + HIGH, top - (room(own, others, screen)?.lift ?? 0));
      boxes.push({ ...own, y });
      shown.push(y);
      for (const l of left) {
        const m = this.memory.get(l.id)!;
        if (alone) {
          glide(m, l.y - y);
          placed.push({ id: l.id, x, y: l.y - m.lift, aside: 0, raised: true });
        } else m.lift = l.y - y;
      }
      if (!alone) all.push({ x, y, count: left.length });
    }
    return { placed, rest: all, moving };
  }

  // Keeps the names in the order they're placed in: whose person is lowest on the screen comes first.
  private arrange(labels: Label[], by: Map<number, Label>) {
    for (const id of this.memory.keys()) if (!by.has(id)) this.memory.delete(id);
    this.order = this.order.filter((id) => by.has(id));
    const known = new Set(this.order);
    const fresh = labels.filter((l) => !known.has(l.id)).sort((a, b) => b.y - a.y || a.id - b.id);
    for (const l of fresh) {
      const at = this.order.findIndex((id) => by.get(id)!.y < l.y);
      this.order.splice(at < 0 ? this.order.length : at, 0, l.id);
    }
    // Only one that's clearly past another changes places with it, so two side by side never take turns.
    const { order } = this;
    for (let i = 1; i < order.length; i++) {
      for (let k = i; k > 0 && by.get(order[k])!.y > by.get(order[k - 1])!.y + PAST; k--) [order[k - 1], order[k]] = [order[k], order[k - 1]];
    }
  }
}

const beside = (a: Box, b: Box) => a.right <= b.left || a.left >= b.right;
/** Two that are nearer than this up and down are in each other's way, but for what sums of fractions leave. */
const CLOSE = HIGH + GAP - 1e-6;
const meet = (a: Box, b: Box) => !beside(a, b) && Math.abs(a.y - b.y) < CLOSE;

// How many names a box is on top of, or under, where it has been put aside for them.
function levelOf(own: Box, boxes: Box[], lift: number): number {
  if (!lift) return 0;
  let level = 0;
  for (const b of boxes) {
    const off = lift > 0 ? b.y - own.y : own.y - b.y;
    if (!beside(own, b) && off > 0 && off < HIGH + GAP * 2) level = Math.max(level, b.level + 1);
  }
  return level;
}

// How far up a box must go to meet no other, or down where that would be off the screen, and whose it's next to
// then. Or `null` if there's no room there either.
function room(own: Box, boxes: Box[], screen: Screen): { lift: number; on: number | null } | null {
  // From the lowest up, each that's in the way puts it on top of itself, and none it has passed can be again.
  const near = boxes.filter((b) => !beside(own, b)).sort((a, b) => b.y - a.y);
  let y = own.y;
  let on: number | null = null;
  for (const b of near) if (Math.abs(b.y - y) < CLOSE) [y, on] = [b.y - HIGH - GAP, b.id];
  if (on === null || y - HIGH >= EDGE - 0.5) return { lift: own.y - y, on };
  y = own.y;
  for (const b of near.reverse()) if (Math.abs(b.y - y) < CLOSE) [y, on] = [b.y + HIGH + GAP, b.id];
  return y <= screen.high - EDGE + 0.5 ? { lift: own.y - y, on } : null;
}

// The stacks that names were left out of, each by the numbers of the boxes in it, and who that was.
function stacks(out: Label[], boxes: Box[]): { column: number[]; left: Label[] }[] {
  const all: { column: number[]; left: Label[] }[] = [];
  const lowest = boxes.map((_, i) => i).sort((a, b) => boxes[b].y - boxes[a].y);
  for (const l of out) {
    const own: Box = { id: l.id, left: l.x - l.wide / 2, right: l.x + l.wide / 2, y: l.y, level: 0 };
    const over = lowest.filter((i) => !beside(own, boxes[i]));
    // Nothing's in its way any more, so it's back in a moment.
    if (!over.length) continue;
    // From what's in its place, or nearest to it, all that lies on that, right over this one's person.
    const off = (k: number) => Math.abs(boxes[over[k]].y - own.y);
    let k = 0;
    while (k + 1 < over.length && off(k + 1) < off(k)) k++;
    const column = [over[k]];
    while (k + 1 < over.length && boxes[over[k]].y - boxes[over[k + 1]].y < HIGH + GAP * 3) column.push(over[++k]);
    const found = all.find((s) => s.column.some((i) => column.includes(i)));
    if (found) {
      found.left.push(l);
      found.column.push(...column.filter((i) => !found.column.includes(i)));
    } else all.push({ column, left: [l] });
  }
  return all;
}
