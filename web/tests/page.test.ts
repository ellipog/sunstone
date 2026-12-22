// Addresses, the key that signs someone in, and players' own skins: what the page does with what others give it.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { wearable } from "../src/mobs/skins";
import { seesLess } from "../src/ui/account";

// The page's parts ask the browser for things as they load.
(globalThis as unknown as { matchMedia: unknown }).matchMedia ??= () => ({ matches: false, addEventListener() {} });
(globalThis as unknown as { document: unknown }).document ??= { currentScript: null };
const { readAddress, readMoment, writeAddress } = await import("../src/ui/address");

const at = (pathname: string, hash = "") => readAddress({ pathname, hash });
const overworld = { id: "minecraft:overworld", name: "Overworld", sky: true, regions: [] };

test("a place is read from the path, and one after the # goes before it", () => {
  expect(at("/at/10/64/-20/100/90/45/9.5")).toEqual(at("/", "#10/64/-20/100/90/45/9.5"));
  expect(at("/at/10/64/-20/100/90/45/9.5/")?.view.x).toBe(10);
  expect(at("/at/10/64/-20/100/90/45/9.5", "#7/64/-20/100/90/45/9.5")?.view.x).toBe(7);
  expect(at("/at/10/64/-20/100/90/45/9.5", "#then=1797100000000")?.view.x).toBe(10);
  expect(at("/at/1/2/3/0/0/0/12/the_nether")?.dimension).toBe("minecraft:the_nether");
  expect(at("/at/1/2/3/9/0/40/12/mod%3Aworlds/deep")?.dimension).toBe("mod:worlds/deep");
});

test("what isn't a place is none, and a wild one is kept to what the map can show", () => {
  for (const p of ["/", "/at/", "/at/1/2/3", "/at/a/b/c/d/e/f/g", "/at/1//3/4/5/6", "/at/%E0%A4%A", "/at/1/2/3/NaN/1/1"]) expect(at(p)).toBeNull();
  const wild = at("/at/9e99/-9e99/1/1e9/1e9/500/99")!;
  expect(wild.view.x).toBe(30_000_000);
  expect(wild.view.y).toBe(-4096);
  expect(wild.time).toBe(24);
});

test("a moment is read, and nothing that isn't one", () => {
  expect(readMoment("#1/2/3/4/5/6/7&then=1797100000000")).toBe(1797100000000);
  expect(readMoment("#then=5")).toBe(5);
  for (const h of ["", "#1/2/3", "#then=", "#then=-4", "#then=1e9", "#then=99999999999999999999", "#xthen=5"]) expect(readMoment(h)).toBe(0);
});

test("what's written is read back", () => {
  const v = { x: -136, y: 70, z: 120, far: 150, turn: -0.62, tilt: 0.62 };
  const hash = writeAddress(v, 9.4, overworld, 1797100000000).slice(1);
  expect(at("/", hash)?.view.far).toBe(150);
  expect(readMoment(hash)).toBe(1797100000000);
});

// The few words of script in index.html itself, run on made-up addresses.
const script = /<script>(\{const k=.*?)<\/script>/.exec(readFileSync(new URL("../index.html", import.meta.url), "utf8"))![1];
const opened = (path: string, hash: string) => {
  const w: { signInKey?: string } = {};
  let shown = path + hash;
  new Function("location", "history", "window", script)({ pathname: path, search: "", hash }, { replaceState: (_: null, __: string, to: string) => (shown = to) }, w);
  return [w.signInKey, shown];
};

test("a key leaves the address and nothing else does", () => {
  expect(opened("/at/1/2/3/4/5/6/7", "#key=abc123")).toEqual(["abc123", "/at/1/2/3/4/5/6/7"]);
  expect(opened("/", "#1/2/3/4/5/6/7&key=abc")).toEqual(["abc", "/#1/2/3/4/5/6/7"]);
  expect(opened("/", "#key=abc&then=5")).toEqual(["abc", "/#then=5"]);
  expect(opened("/", "#1/2/3/4/5/6/7")).toEqual([undefined, "/#1/2/3/4/5/6/7"]);
});

test("someone who may see less is noticed", () => {
  const who = (...may: string[]) => ({ name: "a", may });
  expect(seesLess(null, null)).toBe(false);
  expect(seesLess(who("hidden"), null)).toBe(true);
  expect(seesLess(who("hidden", "caves"), who("hidden"))).toBe(true);
  expect(seesLess(who(), who("hidden"))).toBe(false);
});

const WIDE = 64;
const skin = (paint: (x: number, y: number) => [number, number, number, number]) => {
  const d = new Uint8ClampedArray(WIDE * WIDE * 4);
  for (let y = 0; y < WIDE; y++) for (let x = 0; x < WIDE; x++) d.set(paint(x, y), (y * WIDE + x) * 4);
  return d;
};
const pixel = (d: Uint8ClampedArray, x: number, y: number) => [...d.subarray((y * WIDE + x) * 4, (y * WIDE + x) * 4 + 4)];

test("an old skin gets a left arm and leg, mirrored, and no hat where it's filled with a colour", () => {
  const d = skin((x, y) => (y < 32 ? [x * 4, y * 4, 0, 255] : [9, 9, 9, 9]));
  wearable(d, true);
  // The front of the right leg is at 4 to 7, and that of the left one at 20 to 23, the other way round.
  expect(pixel(d, 20, 52)).toEqual(pixel(d, 7, 20));
  expect(pixel(d, 23, 63)).toEqual(pixel(d, 4, 31));
  // The outside of the right arm becomes the outside of the left one.
  expect(pixel(d, 40, 52)).toEqual(pixel(d, 43, 20));
  expect(pixel(d, 36, 52)).toEqual(pixel(d, 47, 20));
  expect(pixel(d, 40, 8)[3]).toBe(0);
});

test("an old skin's hat stays if it's one, and the second layer of a new one too", () => {
  const old = skin((x, y) => (x >= 32 && y < 16 ? (x >= 40 && x < 48 && y < 8 ? [200, 0, 0, 255] : [0, 0, 0, 0]) : [50, 50, 50, y < 32 ? 255 : 0]));
  wearable(old, true);
  expect(pixel(old, 41, 2)).toEqual([200, 0, 0, 255]);
  expect(pixel(old, 41, 9)[3]).toBe(0);
  const now = skin((x, y) => [x, y, 0, y >= 32 && y < 48 ? 90 : 0]);
  wearable(now, false);
  // The body is whole whatever the picture says, and what's worn over it is as it was.
  expect(pixel(now, 20, 20)[3]).toBe(255);
  expect(pixel(now, 40, 50)[3]).toBe(255);
  expect(pixel(now, 20, 40)[3]).toBe(90);
  expect(pixel(now, 40, 8)[3]).toBe(0);
});
