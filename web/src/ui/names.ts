// Players' names over their heads. They're part of the page and not of the picture, so they stay sharp and
// whole whatever the look is, however far off someone is, and whatever stands before them. Then they're
// fainter, as in the game. labels.ts keeps them apart.
import type { Found } from "../map";
import { type MobLayer, nameOf, type Stood } from "../mobs";
import { clamp } from "../math";
import { HIGH, type Label, Labels, type Placed } from "./labels";
import { $, calm, type TheMap } from "./page";
import { words } from "./words";

/** How far a name's tip reaches down, and the room between it and the head, in pixels. */
const TIP = 5;
const OVER = 1;
/** How high someone is until it's known what they're drawn with, and where they're looked for, in blocks. */
const TALL = 1.9;
const FACE = 1.5;
/** How far off names show to someone who walks about, in blocks: in the open, and through walls as in the game. */
const OPEN = 160;
const WALLED = 64;
/** How often it's looked whether something is before someone, in milliseconds. */
const LOOK = 180;
/** From this far up nothing hides anyone. */
const HIGH_UP = 900;

interface Tag {
  element: HTMLElement;
  text: string;
  wide: number;
  faint: boolean;
  /** When it was last looked whether something's before them, and how often in a row that wasn't as it's shown. */
  looked: number;
  doubts: number;
  /** What it was last drawn as, so nothing is written twice. */
  drawn: string;
}

export class Names {
  private readonly box = $("names");
  private readonly tags = new Map<number, Tag>();
  private readonly counts: Omit<Tag, "faint" | "looked" | "doubts">[] = [];
  private readonly labels = new Labels();
  private all: readonly Stood[] = [];
  private placed: Placed[] = [];
  private asked = 0;

  constructor(private readonly map: TheMap, mobs: MobLayer) {
    mobs.onstep = (all) => {
      this.all = all;
      this.draw();
    };
    // Until the page's own letters are here, others stand in for them, which are as wide as they like.
    void document.fonts.ready.then(() => {
      for (const t of this.tags.values()) t.text = "";
      map.wake();
    });
  }

  /** Whose name is at a pixel. */
  find(px: number, py: number): Found | null {
    for (const p of this.placed) {
      const wide = this.tags.get(p.id)?.wide ?? 0;
      if (Math.abs(px - p.x) > wide / 2 || py < p.y - HIGH || py > p.y) continue;
      const s = this.all.find((o) => o.mob.id === p.id);
      if (!s) return null;
      const [x, y, z] = s.at.map(Math.floor);
      return { x, y, z, name: nameOf(s.mob), biome: this.map.biome(x, z), player: p.id };
    }
    return null;
  }

  private draw() {
    const { map, tags } = this;
    const now = performance.now();
    const here = map.crossing ? [] : this.all;
    const there = new Set(here.map((s) => s.mob.id));
    for (const [id, t] of tags) {
      if (there.has(id)) continue;
      t.element.remove();
      tags.delete(id);
    }
    if (!there.size && !this.placed.length) return;
    this.label(here);

    const [wide, high] = [innerWidth, innerHeight];
    const walks = map.walker !== null;
    const { at: eye } = map.stand;
    const labels: Label[] = [];
    for (const s of here) {
      const { id } = s.mob;
      const [x, y, z] = s.at;
      const head = map.onPage(x, y + (s.dressed?.high[1] ?? TALL), z);
      const feet = map.onPage(x, y, z);
      if (!head || !feet || head[0] < 0 || head[0] > wide || feet[1] < 0 || head[1] > high) continue;
      const t = tags.get(id)!;
      if (now - t.looked > LOOK) this.look(t, s, now);
      // Someone only staff see is never without a name that says so.
      if (walks && !s.mob.hidden && Math.hypot(x - eye[0], y - eye[1], z - eye[2]) > (t.faint ? WALLED : OPEN)) continue;
      labels.push({ id, x: head[0], y: head[1] - TIP - OVER, wide: t.wide, must: s.mob.hidden });
    }
    const { placed, rest, moving } = this.labels.place(labels, { wide, high, most: clamp(Math.floor(high / 130), 3, 6) }, now, calm());
    this.placed = placed;

    const shown = new Set<number>();
    for (const p of placed) {
      const t = tags.get(p.id)!;
      shown.add(p.id);
      const tip = clamp(t.wide / 2 + p.aside, TIP + 1, t.wide - TIP * 2);
      this.put(t, p.x, p.y, `name${this.secret(p.id) ? " secret" : ""}${t.faint ? " faint" : ""}${p.raised ? " raised" : ""}`, tip);
    }
    for (const [id, t] of tags) if (!shown.has(id)) this.hide(t);

    rest.forEach((r, i) => {
      const c = (this.counts[i] ??= { ...this.make("name more"), text: "" });
      const text = words.people.more(r.count);
      if (c.text !== text) {
        c.element.textContent = c.text = text;
        c.element.hidden = false;
        c.drawn = "";
        c.wide = c.element.offsetWidth;
      }
      this.put(c, r.x, r.y, "name more raised", 0);
    });
    for (const c of this.counts.slice(rest.length)) this.hide(c);

    // The map draws nothing while names glide to their places, so this goes on by itself.
    if (!moving) return;
    cancelAnimationFrame(this.asked);
    this.asked = requestAnimationFrame(() => this.draw());
  }

  private secret(id: number): boolean {
    return this.all.some((s) => s.mob.id === id && s.mob.hidden);
  }

  // Makes the tags of those who have just come, and measures them all in one go.
  private label(here: readonly Stood[]) {
    const fresh: Tag[] = [];
    for (const s of here) {
      const { id, hidden } = s.mob;
      const text = s.mob.name ?? "";
      const known = this.tags.get(id);
      if (known && known.text === `${hidden} ${text}`) continue;
      const t: Tag = known ?? { ...this.make("name"), text: "", faint: false, looked: 0, doubts: 0 };
      t.text = `${hidden} ${text}`;
      // Whatever someone is called, it's text, and it doesn't turn round what's beside it.
      const name = document.createElement("bdi");
      name.textContent = text;
      t.element.replaceChildren(name);
      if (hidden) {
        const why = document.createElement("i");
        why.textContent = words.people.tag;
        t.element.append(" ", why);
      }
      t.element.hidden = false;
      t.drawn = "";
      this.tags.set(id, t);
      fresh.push(t);
    }
    for (const t of fresh) t.wide = t.element.offsetWidth;
  }

  private make(kind: string) {
    const element = document.createElement("div");
    element.className = kind;
    this.box.append(element);
    return { element, wide: 0, drawn: "" };
  }

  // Whether something is before someone. It takes two looks to change that, or a name would flicker behind a tree's trunk.
  private look(t: Tag, s: Stood, now: number) {
    const clear = this.map.view.far > HIGH_UP || this.map.sees(s.at[0], s.at[1] + FACE, s.at[2]);
    const first = !t.looked;
    // They don't all look at once.
    t.looked = now + (first ? (s.mob.id % 8) * 20 : 0);
    if (clear === !t.faint) t.doubts = 0;
    else if (first || ++t.doubts > 1) {
      t.faint = !clear;
      t.doubts = 0;
    }
  }

  // Puts one on the screen, on whole pixels of it, so that its letters are sharp.
  private put(t: Pick<Tag, "element" | "wide" | "drawn">, x: number, y: number, kind: string, tip: number) {
    const fine = Math.max(1, devicePixelRatio || 1);
    const [left, top] = [x - t.wide / 2, y - HIGH].map((v) => Math.round(v * fine) / fine);
    const drawn = `${left} ${top} ${kind} ${tip.toFixed(1)}`;
    if (drawn === t.drawn) return;
    t.drawn = drawn;
    const { element } = t;
    element.hidden = false;
    if (element.className !== kind) element.className = kind;
    element.style.transform = `translate(${left}px, ${top}px)`;
    element.style.setProperty("--tip", `${tip.toFixed(1)}px`);
  }

  private hide(t: Pick<Tag, "element" | "drawn">) {
    // A new one is shown to be measured before it's known whether it has a place.
    if (t.element.hidden) return;
    t.drawn = "";
    t.element.hidden = true;
  }
}
