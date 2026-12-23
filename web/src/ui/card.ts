// The block someone pressed: an outline round it on the map, and a card that says what it is. The
// card stays beside its block, clear of the other slabs and of the screen's edges.
import type { Found } from "../map";
import { clamp } from "../math";
import { boxOf } from "../outline";
import { writeLink } from "./address";
import { $, copyText, dimensionNow, type TheMap } from "./page";
import { words } from "./words";

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The most sides there's a line round each of. */
const MOST = 700;
const GAP = 12;
const EDGE = 8;

export class Card {
  private readonly box = $("pick");
  private readonly mark = ["mark-line", "mark-fill", "mark-hole"].map((id) => $<SVGPathElement>(id));
  private readonly slabs = ["place", "notice", "told", "people", "buttons", "more", "looks", "hint", "dial", "past"].map((id) => $(id));
  private taken: Box[] = [];
  private size = [0, 0];
  private side = 0;
  private found: Found | null = null;
  private byKey = false;
  /** Called with a player's number when someone wants to go along with them. */
  onfollow?: (id: number) => void;
  /** Which moment is looked at, for a link to it. */
  moment: () => number = () => 0;

  constructor(private readonly map: TheMap) {
    // Sizes are measured when they change, not on every frame.
    const again = () => {
      this.measure();
      this.follow();
    };
    const measure = new ResizeObserver(again);
    for (const s of [this.box, ...this.slabs]) measure.observe(s);
    addEventListener("resize", again);
    $("pick-close").addEventListener("click", () => this.close());
    $("pick-copy").addEventListener("click", () => void this.copy());
    $("pick-follow").addEventListener("click", () => {
      if (this.found?.player !== undefined) this.onfollow?.(this.found.player);
    });
  }

  get open(): boolean {
    return this.found !== null;
  }

  show(found: Found | null, byKey = false) {
    const same = found && this.found && found.name === this.found.name && found.x === this.found.x && found.y === this.found.y && found.z === this.found.z;
    // Pressing the same block again closes its card.
    if (!found || (same && !byKey)) return this.close();
    this.found = found;
    this.byKey = byKey;
    $("pick-name").textContent = found.name;
    // As the game's own commands take it, so it can be copied straight into one.
    $("pick-at").textContent = `${found.x} ${found.y} ${found.z}`;
    $("pick-biome").textContent = found.biome;
    $("pick-biome").hidden = !found.biome;
    $("pick-copy").textContent = words.card.copy;
    $("pick-follow").hidden = found.player === undefined;
    this.box.hidden = false;
    this.measure();
    this.follow();
    $("said").textContent = [found.name, `${found.x} ${found.y} ${found.z}`, found.biome].filter(Boolean).join(", ");
    if (byKey) $("pick-copy").focus();
  }

  close() {
    if (!this.found) return;
    const inside = this.box.contains(document.activeElement);
    this.found = null;
    this.box.hidden = true;
    this.line([]);
    $("said").textContent = "";
    if (inside || this.byKey) $("map").focus({ preventScroll: true });
  }

  private measure() {
    this.taken = this.slabs.filter((s) => s.offsetWidth && getComputedStyle(s).visibility !== "hidden").map((s) => s.getBoundingClientRect());
    this.size = [this.box.offsetWidth, this.box.offsetHeight];
  }

  // Draws the line round some shapes on the page, which may lie over each other: one line round them all.
  private line(shapes: [number, number][][], around?: Box) {
    const d = shapes.map((ps) => {
      // All go the same way round, or two that overlap would leave a hole.
      let turn = 0;
      ps.forEach(([x, y], i) => {
        const [u, v] = ps[(i + 1) % ps.length];
        turn += x * v - u * y;
      });
      return `M${(turn < 0 ? [...ps].reverse() : ps).map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join("L")}Z`;
    }).join("");
    for (const path of this.mark) path.setAttribute("d", d);
    if (!around) return;
    const room = { x: around.left - 8, y: around.top - 8, width: around.right - around.left + 16, height: around.bottom - around.top + 16 };
    for (const id of ["mark-out", "mark-all"]) for (const [k, v] of Object.entries(room)) document.getElementById(id)!.setAttribute(k, v.toFixed(1));
  }

  /** Keeps the outline and the card at what was pressed, on every frame. */
  follow() {
    const f = this.found;
    if (!f) return;
    const now = f.outline?.();
    // A mob that has gone, or isn't shown any more.
    if (now === null) return this.close();
    if (now) {
      const [x, y, z] = now.at.map(Math.floor);
      if (x !== f.x || y !== f.y || z !== f.z) {
        Object.assign(f, { x, y, z });
        $("pick-at").textContent = `${x} ${y} ${z}`;
      }
    }
    // Without a shape it's a block, or a mob too far off to have one.
    const mob = now && !now.sides.length;
    const sides = now?.sides.length ? now.sides : mob ? [[...now.at, ...now.at, ...now.at, ...now.at]] : boxOf([f.x, f.y, f.z], [f.x + 1, f.y + 1, f.z + 1]);
    let shapes: [number, number][][] = [];
    for (const s of sides) {
      const ps: [number, number][] = [];
      for (let i = 0; i < 12; i += 3) {
        const p = this.map.onPage(s[i], s[i + 1], s[i + 2]);
        if (p) ps.push(p);
      }
      if (ps.length === 4) shapes.push(ps);
    }
    const box: Box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    for (const ps of shapes) {
      for (const [px, py] of ps) {
        box.left = Math.min(box.left, px);
        box.right = Math.max(box.right, px);
        box.top = Math.min(box.top, py);
        box.bottom = Math.max(box.bottom, py);
      }
    }
    const x = (box.left + box.right) / 2;
    const y = (box.top + box.bottom) / 2;
    const seen = shapes.length > 0 && x > 0 && y > 0 && x < innerWidth && y < innerHeight;
    this.box.style.visibility = seen ? "" : "hidden";
    if (!seen) return this.line([]);
    // From far off it's smaller than its outline, so the outline keeps a size that shows.
    const half = [Math.max(6, (box.right - box.left) / 2), Math.max(6, (box.bottom - box.top) / 2)];
    if (Math.max(box.right - box.left, box.bottom - box.top) <= 12) shapes = [[[x, y - 7], [x + 7, y], [x, y + 7], [x - 7, y]]];
    // An item made of its picture's pixels has a great many sides, and one line round all of them is near enough.
    else if (shapes.length > MOST) shapes = [hull(shapes.flat())];
    this.line(shapes, { left: Math.min(box.left, x - 7), top: Math.min(box.top, y - 7), right: Math.max(box.right, x + 7), bottom: Math.max(box.bottom, y + 7) });

    const [w, h] = this.size;
    const places: [number, number][] = [
      [x - w / 2, y - half[1] - GAP - h],
      [x + half[0] + GAP, y - h / 2],
      [x - half[0] - GAP - w, y - h / 2],
      [x - w / 2, y + half[1] + GAP],
    ];
    const cost = places.map(([px, py], i) => {
      const cx = clamp(px, EDGE, innerWidth - w - EDGE);
      const cy = clamp(py, EDGE, innerHeight - h - EDGE);
      places[i] = [cx, cy];
      const me = { left: cx, top: cy, right: cx + w, bottom: cy + h };
      const over = this.taken.reduce((sum, t) => sum + overlap(me, t, EDGE), 0);
      const own = overlap(me, { left: x - half[0], right: x + half[0], top: y - half[1], bottom: y + half[1] }, 2);
      // It stays on its side of the block until another is clearly better.
      return over * 4 + own + i * 40 - (i === this.side ? 400 : 0);
    });
    this.side = cost.indexOf(Math.min(...cost));
    let [px, py] = places[this.side];
    if (cost[this.side] > 0) [px, py] = this.clear(px, py, w, h);
    this.box.style.transform = `translate(${Math.round(px)}px, ${Math.round(py)}px)`;
  }

  /** Slides a card out from under the slabs, up or down, whichever is nearer. */
  private clear(px: number, py: number, w: number, h: number): [number, number] {
    const hits = (y: number) => this.taken.some((t) => overlap({ left: px, top: y, right: px + w, bottom: y + h }, t, EDGE - 1) > 0);
    if (!hits(py)) return [px, py];
    const tries = this.taken.flatMap((t) => [t.top - h - EDGE, t.bottom + EDGE]).filter((y) => y >= EDGE && y + h <= innerHeight - EDGE && !hits(y));
    tries.sort((a, b) => Math.abs(a - py) - Math.abs(b - py));
    return [px, tries[0] ?? py];
  }

  private async copy() {
    const f = this.found;
    if (!f) return;
    const { heading } = this.map;
    const link = writeLink({ ...heading, x: f.x, y: f.y, z: f.z, tilt: Math.max(heading.tilt, 0.45) }, this.map.time, dimensionNow(this.map), this.moment());
    const button = $("pick-copy");
    if (await copyText(link)) button.textContent = words.card.copied;
    else {
      history.replaceState(null, "", link);
      button.textContent = words.card.inAddress;
    }
    $("said").textContent = button.textContent;
    setTimeout(() => (button.textContent = words.card.copy), 2500);
  }
}

function overlap(a: Box, b: Box, room: number): number {
  const w = Math.min(a.right, b.right + room) - Math.max(a.left, b.left - room);
  const h = Math.min(a.bottom, b.bottom + room) - Math.max(a.top, b.top - room);
  return w > 0 && h > 0 ? w * h : 0;
}

/** The outline round some points, by Andrew's monotone chain. */
function hull(ps: [number, number][]): [number, number][] {
  const sorted = [...ps].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: [number, number][]) => {
    const out: [number, number][] = [];
    for (const p of list) {
      while (out.length > 1) {
        const [a, b] = [out[out.length - 2], out[out.length - 1]];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(sorted), ...half(sorted.reverse())];
}
