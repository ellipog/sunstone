// Which order letters are drawn in. Hebrew and Arabic are read from right to left, but numbers and
// Latin names among them aren't. These are Unicode's rules for that (its annex 9), a letter at a time.
// One thing is simpler: what's before and after an isolated piece of text isn't looked at as one.

type Way = "L" | "R";
type Kind = Way | "AL" | "EN" | "AN" | "ES" | "ET" | "CS" | "WS" | "ON" | "LRE" | "RLE" | "LRO" | "RLO" | "PDF" | "LRI" | "RLI" | "FSI" | "PDI";

const MARKS: Record<string, Kind> = {
  "\u202a": "LRE", "\u202b": "RLE", "\u202c": "PDF", "\u202d": "LRO", "\u202e": "RLO", "\u2066": "LRI", "\u2067": "RLI", "\u2068": "FSI", "\u2069": "PDI",
};
const KINDS: [RegExp, Kind][] = [
  [/^[A-Za-z\u200e]/, "L"],
  [/^\s/, "WS"],
  [/^[0-9\u06f0-\u06f9\u00b2\u00b3\u00b9\u2070-\u2089]/, "EN"],
  [/^[\u0660-\u0669\u066b\u066c\u0600-\u0605]/, "AN"],
  [/^[+\-]/, "ES"],
  [/^[#%\u00b0\u2030\p{Sc}]/u, "ET"],
  [/^[,.:/\u060c]/, "CS"],
  [/^[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\u061b-\u061f]/u, "AL"],
  [/^[\u0590-\u05ff\ufb1d-\ufb4f\u07c0-\u085f\u200f\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u, "R"],
  [/^[\p{L}\p{N}]/u, "L"],
];
const TURNS = /[\u0590-\u08ff\u200f\u202a-\u202e\u2066-\u2069\ufb1d-\ufdff\ufe70-\ufeff\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
const DEEPEST = 60;

/** Whether any of a text may go from right to left. Most has none that does. */
export const turns = (text: string) => TURNS.test(text);

const kindOf = (letter: string): Kind => MARKS[letter] ?? KINDS.find(([is]) => is.test(letter))?.[1] ?? "ON";
const wayOf = (level: number): Way => (level & 1 ? "R" : "L");

// The way of the first letter that has one, from `at` to the end of the isolated piece it's in.
function firstWay(kinds: Kind[], at: number): number {
  for (let deep = 0; at < kinds.length; at++) {
    const k = kinds[at];
    if (k === "LRI" || k === "RLI" || k === "FSI") deep++;
    else if (k === "PDI" && --deep < 0) break;
    else if (!deep && k === "L") return 0;
    else if (!deep && (k === "R" || k === "AL")) return 1;
  }
  return 0;
}

/**
 * How deep each letter of a paragraph is in text of the other way: at an even level it's read from
 * left to right, at an odd one from right to left.
 */
export function levels(letters: string[]): { base: number; at: Uint8Array } {
  const kinds = letters.map(kindOf);
  const base = firstWay(kinds, 0);
  const at = new Uint8Array(letters.length);
  // Marks in the text that say which way what follows goes.
  const stack: { level: number; as: Way | null; alone: boolean }[] = [{ level: base, as: null, alone: false }];
  kinds.forEach((k, i) => {
    let top = stack[stack.length - 1];
    const alone = k === "LRI" || k === "RLI" || k === "FSI";
    if (k === "PDI") {
      const open = stack.map((s) => s.alone).lastIndexOf(true);
      if (open > 0) stack.length = open;
      top = stack[stack.length - 1];
    } else if (k === "PDF" && stack.length > 1 && !top.alone) stack.pop();
    at[i] = top.level;
    if (alone || k === "LRE" || k === "RLE" || k === "LRO" || k === "RLO") {
      const right = k === "RLE" || k === "RLO" || k === "RLI" || (k === "FSI" && firstWay(kinds, i + 1) === 1);
      const level = right ? (top.level + 1) | 1 : (top.level + 2) & ~1;
      if (level <= DEEPEST) stack.push({ level, as: k === "LRO" ? "L" : k === "RLO" ? "R" : null, alone });
    }
    if (k in OPENS) kinds[i] = "ON";
    else if (top.as) kinds[i] = top.as;
  });
  for (let from = 0; from < kinds.length; ) {
    let to = from + 1;
    while (to < kinds.length && at[to] === at[from]) to++;
    settle(letters, kinds, at, from, to, wayOf(Math.max(at[from], from ? at[from - 1] : base)), wayOf(Math.max(at[from], to < kinds.length ? at[to] : base)));
    from = to;
  }
  return { base, at };
}
const OPENS = Object.fromEntries(Object.values(MARKS).map((k) => [k, true]));

// Decides about the letters of one level: numbers, signs beside them, then what goes either way.
function settle(letters: string[], kinds: Kind[], at: Uint8Array, from: number, to: number, before: Way, after: Way) {
  let strong: Kind = before;
  for (let i = from; i < to; i++) {
    const k = kinds[i];
    if (k === "L" || k === "R" || k === "AL") strong = k;
    else if (k === "EN" && strong === "AL") kinds[i] = "AN";
  }
  for (let i = from; i < to; i++) if (kinds[i] === "AL") kinds[i] = "R";
  for (let i = from + 1; i < to - 1; i++) {
    const [a, b] = [kinds[i - 1], kinds[i + 1]];
    if (a === b && ((a === "EN" && (kinds[i] === "ES" || kinds[i] === "CS")) || (a === "AN" && kinds[i] === "CS"))) kinds[i] = a;
  }
  for (let i = from; i < to; i++) if (kinds[i] === "ET" && i > from && kinds[i - 1] === "EN") kinds[i] = "EN";
  for (let i = to - 2; i >= from; i--) if (kinds[i] === "ET" && kinds[i + 1] === "EN") kinds[i] = "EN";
  strong = before;
  for (let i = from; i < to; i++) {
    const k = kinds[i];
    if (k === "L" || k === "R") strong = k;
    else if (k === "EN" && strong === "L") kinds[i] = "L";
  }
  const own = wayOf(at[from]);
  const way = (i: number): Way | null => (i < from ? before : i >= to ? after : kinds[i] === "L" ? "L" : kinds[i] === "R" || kinds[i] === "EN" || kinds[i] === "AN" ? "R" : null);
  // Brackets go the way of what's in them, so both of a pair do.
  const open: number[] = [];
  const pairs: [number, number][] = [];
  for (let i = from; i < to; i++) {
    const k = kinds[i] === "ON" && letters[i].length === 1 ? BRACKETS.indexOf(letters[i]) : -1;
    if (k < 0) continue;
    if (k % 2 === 0) open.push(i);
    else {
      const at = open.map((o) => letters[o]).lastIndexOf(BRACKETS[k - 1]);
      if (at < 0) continue;
      pairs.push([open[at], i]);
      open.length = at;
    }
  }
  for (const [a, b] of pairs.sort((p, q) => p[0] - q[0])) {
    let within: Way | null = null;
    for (let i = a + 1; i < b && within !== own; i++) within = way(i) ?? within;
    if (!within) continue;
    let earlier = a - 1;
    while (!way(earlier)) earlier--;
    kinds[a] = kinds[b] = within === own ? own : way(earlier)!;
  }
  for (let i = from; i < to; i++) {
    if (way(i)) continue;
    let end = i;
    while (end < to && !way(end)) end++;
    const both = way(i - 1) === way(end) ? way(i - 1)! : own;
    kinds.fill(both, i, end);
    i = end - 1;
  }
  for (let i = from; i < to; i++) {
    const k = kinds[i];
    if (own === "L") at[i] += k === "R" ? 1 : k === "L" ? 0 : 2;
    else at[i] += k === "R" ? 0 : 1;
  }
}

/** The order a line's letters are drawn in from the left, by their levels. */
export function ordered(line: Uint8Array): number[] {
  const out = Array.from(line, (_, i) => i);
  const most = Math.max(0, ...line);
  for (let level = most; level > 0; level--) {
    for (let i = 0; i < line.length; i++) {
      if (line[i] < level) continue;
      let end = i;
      while (end < line.length && line[end] >= level) end++;
      // What's here now is still those same letters, since what's deeper was turned within them.
      out.splice(i, end - i, ...out.slice(i, end).reverse());
      i = end;
    }
  }
  return out;
}

const BRACKETS = "()[]{}";
const PAIRS = `${BRACKETS}<>«»‹›≤≥`;
/** What a letter is drawn as when it's read from right to left: a bracket turns round. */
export function mirrored(letter: string): string {
  const i = PAIRS.indexOf(letter);
  return i < 0 || letter.length !== 1 ? letter : PAIRS[i ^ 1];
}
