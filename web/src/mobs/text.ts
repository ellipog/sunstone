// Text in the game's own letters, as a picture: for name tags and text displays.
import { levels, mirrored, ordered, turns } from "./order";
import type { Sheet } from "./sheet";
import { own } from "./shapes";

const FONT = "minecraft:font/ascii";
/** How high a letter is, and how far one line is from the next, in the letters' own pixels. */
const HIGH = 9;
const LINE = 10;
/**
 * The most lines, how wide one may be, and how many letters are looked at. Anyone can put a book's
 * worth of text on one display, and a picture of all of it could take more memory than there is.
 */
const LINES = 60;
const WIDEST = 1000;
const LETTERS = 10000;

const NAMED: Record<string, number> = {
  black: 0x000000, dark_blue: 0x0000aa, dark_green: 0x00aa00, dark_aqua: 0x00aaaa, dark_red: 0xaa0000, dark_purple: 0xaa00aa, gold: 0xffaa00, gray: 0xaaaaaa,
  dark_gray: 0x555555, blue: 0x5555ff, green: 0x55ff55, aqua: 0x55ffff, red: 0xff5555, light_purple: 0xff55ff, yellow: 0xffff55, white: 0xffffff,
};

export interface Written {
  data: Uint8ClampedArray;
  wide: number;
  high: number;
  /** How many of its pixels go to one of the letters' own: 2 if any had to be drawn finer. */
  fine: number;
}

/** Runs of text, each with a colour and whether it's bold. */
export type Runs = [string, string, boolean][];

export interface Style {
  width?: number;
  align?: string;
  shadow?: boolean;
  solid?: number;
  /** Whether it's all on one line, and cut where that's full. */
  single?: boolean;
}

/** One letter, or several drawn as one. Everything is in halves of the letters' own pixels. */
interface Glyph {
  /** How solid each of its dots is, `across` to a row, and their colours if it has its own. */
  dots: Uint8Array;
  across: number;
  colors?: Uint8ClampedArray;
  /** How far it is to the next letter. */
  wide: number;
  /** Whether it's from the page's font, since the game's first sheet hasn't got it. */
  fine: boolean;
}

interface Letter {
  text: string;
  g: Glyph;
  color: number;
  bold: boolean;
  wide: number;
}

const PLAIN = /^[\x20-\x7e\n]*$/;
// Letters that join their neighbours are drawn a word at a time, or they'd all stand alone.
const JOINED = /(?:(?=\p{L})[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Nko}\p{Script=Mongolian}]\p{M}*[\u200c\u200d]?){2,40}/gu;
const UNSEEN = /^[\p{Cc}\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+$/u;
const PICTURED = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;

// Takes a text apart into what's drawn as one: a letter with its marks, an emoji, an Arabic word.
function apart(text: string): string[] {
  if (PLAIN.test(text)) return [...text];
  const out: string[] = [];
  const each = (part: string) => {
    if (typeof Intl.Segmenter === "function") for (const s of new Intl.Segmenter().segment(part)) out.push(s.segment === "\r\n" ? "\n" : s.segment);
    else out.push(...part);
  };
  let from = 0;
  for (const m of text.matchAll(JOINED)) {
    each(text.slice(from, m.index));
    out.push(m[0]);
    from = m.index + m[0].length;
  }
  each(text.slice(from));
  return out;
}

export class Letters {
  private readonly glyphs = new Map<string, Glyph>();

  constructor(private readonly sheet: Sheet) {}

  /** Whether the letters' picture is here yet. */
  get ready(): boolean {
    return this.sheet.picture(FONT) !== undefined;
  }

  private glyph(text: string): Glyph {
    let g = this.glyphs.get(text);
    if (g) return g;
    // Text nobody has seen before would fill it for good.
    if (this.glyphs.size > 4000) this.glyphs.clear();
    g = this.fromSheet(text) ?? this.fromPage(text);
    this.glyphs.set(text, g);
    return g;
  }

  private fromSheet(text: string): Glyph | null {
    const none = { dots: new Uint8Array(0), across: 1, fine: false };
    if (UNSEEN.test(text)) return { ...none, wide: 0 };
    if (/^\s$/.test(text)) return { ...none, wide: 8 };
    const code = text.charCodeAt(0);
    const p = this.sheet.picture(FONT);
    if (!p || text.length > 1 || code < 33 || code > 126) return null;
    const size = p.wide / 16;
    const step = size / 8;
    const dots = new Uint8Array(16 * 16);
    let wide = 0;
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const at = ((code >> 4) * size + Math.floor((y >> 1) * step)) * p.wide + (code & 15) * size + Math.floor((x >> 1) * step);
        if (p.data[at * 4 + 3] < 128) continue;
        dots[y * 16 + x] = 255;
        wide = Math.max(wide, x + 1);
      }
    }
    return { dots, across: 16, wide: (wide || 6) + 2, fine: false };
  }

  private fromPage(text: string): Glyph {
    const font = "16px sans-serif";
    const measure = new OffscreenCanvas(1, 1).getContext("2d")!;
    measure.font = font;
    const wide = Math.min(Math.ceil(measure.measureText(text).width), 800) || 6;
    const across = wide + 4;
    const ctx = new OffscreenCanvas(across, HIGH * 2).getContext("2d", { willReadFrequently: true })!;
    ctx.font = font;
    ctx.fillStyle = "#fff";
    ctx.fillText(text, 1, 14);
    const { data } = ctx.getImageData(0, 0, across, HIGH * 2);
    const dots = new Uint8Array(across * HIGH * 2);
    for (let i = 0; i < dots.length; i++) dots[i] = data[i * 4 + 3];
    return { dots, across, colors: PICTURED.test(text) ? data : undefined, wide: wide + 2, fine: true };
  }

  /**
   * Writes text on a ground of the colour `back`, ARGB. It breaks between words where a line would
   * be wider than `width`.
   */
  write(runs: Runs, back: number, style: Style = {}): Written {
    const { width = WIDEST, align = "center", shadow = false, solid = 1, single = false } = style;
    const letters: Letter[] = [];
    let turned = false;
    for (const [whole, colour, bold] of runs) {
      const color = own(NAMED, colour) ?? (/^#[0-9a-f]{6}$/i.test(colour) ? Number.parseInt(colour.slice(1), 16) : 0xffffff);
      let text = whole.slice(0, LETTERS - letters.length);
      if (single) text = text.replace(/\s+/g, " ");
      turned ||= turns(text);
      for (const t of apart(text)) {
        const g = this.glyph(t);
        letters.push({ text: t, g, color, bold, wide: g.wide && g.wide + (bold ? (g.fine ? 1 : 2) : 0) });
      }
      if (letters.length >= LETTERS) break;
    }
    // Finer letters take four times the room, so there's less of that to a line.
    const fine = letters.some((l) => l.g.fine) ? 2 : 1;
    const most = Math.min(Math.max(width, 1), single ? 400 : WIDEST / fine) * 2;
    const lines = turned ? this.inOrder(letters, most, single) : broken(letters, most, single).map(([from, to]) => letters.slice(from, to));
    if (single && lines.length > 1) {
      const dots = Array.from("...", (text): Letter => ({ ...lines[0][0], text, g: this.glyph(text), wide: this.glyph(text).wide }));
      lines.length = 1;
      lines[0].push(...dots);
    }
    return paint(lines, back, { align, shadow, solid }, fine);
  }

  // The lines of a text that has any that's read from right to left, each in the order it's drawn.
  private inOrder(letters: Letter[], most: number, single: boolean): Letter[][] {
    const out: Letter[][] = [];
    const level = new Uint8Array(letters.length);
    const base = new Uint8Array(letters.length);
    for (let from = 0; from < letters.length; ) {
      let to = from;
      while (to < letters.length && letters[to].text !== "\n") to++;
      const found = levels(letters.slice(from, to).map((l) => l.text));
      level.set(found.at, from);
      base.fill(found.base, from, to);
      from = to + 1;
    }
    for (const [from, to] of broken(letters, most, single)) {
      const line = level.slice(from, to);
      // Spaces at a line's end go the way the whole text does.
      for (let i = to - 1; i >= from && letters[i].text === " "; i--) line[i - from] = base[i];
      out.push(ordered(line).map((i) => {
        const l = letters[from + i];
        const other = line[i] & 1 ? mirrored(l.text) : l.text;
        return other === l.text ? l : { ...l, text: other, g: this.glyph(other) };
      }));
    }
    return out;
  }
}

/** Where each line starts and ends. A space that a line breaks at isn't in either. */
function broken(letters: Letter[], most: number, single: boolean): [number, number][] {
  const out: [number, number][] = [];
  const last = single ? 2 : LINES;
  let from = 0;
  let used = 0;
  // The last space on this line, and how much of the line was used up with it.
  let space = -1;
  let before = 0;
  for (let i = 0; i < letters.length && out.length < last; i++) {
    const l = letters[i];
    if (l.text === "\n") {
      out.push([from, i]);
      from = i + 1;
      used = 0;
      space = -1;
      continue;
    }
    used += l.wide;
    if (l.text === " ") {
      space = i;
      before = used;
    }
    if (used <= most || i === from) continue;
    const at = space > from && !single ? space : i;
    out.push([from, at]);
    from = at === space ? at + 1 : at;
    used = at === space ? used - before : l.wide;
    space = -1;
  }
  if (out.length < last) out.push([from, letters.length]);
  return out;
}

function paint(lines: Letter[][], back: number, style: { align: string; shadow: boolean; solid: number }, fine: number): Written {
  // Halves to a pixel of the picture: one if it's a fine one, and otherwise two.
  const step = fine === 2 ? 1 : 2;
  const long = lines.map((line) => line.reduce((n, l) => n + l.wide, 0));
  const widest = Math.max(2, ...long);
  const wide = Math.ceil(widest / step) + fine;
  const high = lines.length * LINE * fine;
  const data = new Uint8ClampedArray(wide * high * 4);
  const ground = [(back >> 16) & 255, (back >> 8) & 255, back & 255, (back >>> 24) & 255];
  data.set(ground);
  // Twice as much of it each time.
  for (let done = 4; done < data.length; done *= 2) data.copyWithin(done, 0, Math.min(done, data.length - done));
  const dot = (x: number, y: number, r: number, g: number, b: number, a: number) => {
    if (x < 0 || y < 0 || x >= wide || y >= high || !a) return;
    const o = (y * wide + x) * 4;
    const under = (data[o + 3] / 255) * (1 - a);
    const all = a + under;
    data[o] = (r * a + data[o] * under) / all;
    data[o + 1] = (g * a + data[o + 1] * under) / all;
    data[o + 2] = (b * a + data[o + 2] * under) / all;
    data[o + 3] = all * 255;
  };
  lines.forEach((line, row) => {
    const spare = widest - long[row];
    const start = align(style.align, spare);
    for (const dark of style.shadow ? [true, false] : [false]) {
      let x = start + 2;
      for (const { g, color, bold, wide: w } of line) {
        const c = dark ? (color >> 2) & 0x3f3f3f : color;
        const thin = g.fine ? 1 : 2;
        const by = dark ? thin : 0;
        for (let i = 0; i < g.dots.length; i++) {
          if (!g.dots[i]) continue;
          const [gx, gy] = [i % g.across, Math.floor(i / g.across)];
          if (step === 2 && (gx & 1 || gy & 1)) continue;
          const [px, py] = [(x + gx + by) / step, (row * LINE * 2 + 2 + gy + by) / step];
          const a = (g.dots[i] / 255) * style.solid;
          const p = g.colors && !dark ? [g.colors[i * 4], g.colors[i * 4 + 1], g.colors[i * 4 + 2]] : [(c >> 16) & 255, (c >> 8) & 255, c & 255];
          dot(px, py, p[0], p[1], p[2], a);
          if (bold) dot(px + thin / step, py, p[0], p[1], p[2], a);
        }
        x += w;
      }
    }
  });
  return { data, wide, high, fine };
}

// How far in a line starts, always a whole pixel of the letters.
function align(side: string, spare: number): number {
  return side === "left" ? 0 : side === "right" ? spare : (spare >> 2) * 2;
}
