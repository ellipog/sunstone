// Players' own skins, from the map's own server. Until one has come, and for good if it's not to be had,
// a player wears one of the game's.
import type { Sheet } from "./sheet";

/** A skin of a player's own: how wide its arms are, and the hex name of its picture. The jar's have other names. */
const OWN = /^(wide|slim)\/([0-9a-f]{32,})$/i;
/** How many are fetched at once, and after how long one that failed is asked for again, in milliseconds. */
const AT_ONCE = 4;
const AGAIN = 30000;
const WIDE = 64;

export class Skins {
  private readonly state = new Map<string, "here" | "none" | "coming" | number>();
  private readonly waiting: string[] = [];
  private flying = 0;

  constructor(private readonly sheet: () => Sheet | undefined, private readonly arrived: () => void) {}

  /** What to dress a player in now, as dress.ts takes it, for the skin the server told of. */
  of(skin: string): string {
    const own = OWN.exec(skin);
    if (!own) return skin;
    const [, build, hash] = own;
    const at = this.state.get(hash);
    if (at === "here") return `${build}/skin:${hash}`;
    if (at === undefined || (typeof at === "number" && at < performance.now())) {
      this.state.set(hash, "coming");
      this.waiting.push(hash);
      this.next();
    }
    return build === "slim" ? "slim/alex" : "wide/steve";
  }

  private next() {
    // There's nowhere to put them before the mobs' own textures are here.
    if (!this.sheet()) return;
    while (this.flying < AT_ONCE && this.waiting.length) void this.fetch(this.waiting.shift()!);
  }

  /** The sheet is there now, for those that waited for it. */
  start() {
    this.next();
  }

  private async fetch(hash: string) {
    this.flying++;
    try {
      const res = await fetch(`/skin/${hash}.png`);
      if (res.status === 404) {
        this.state.set(hash, "none");
        return;
      }
      if (!res.ok) throw new Error(`the server answered ${res.status}`);
      const picture = await createImageBitmap(await res.blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
      const { width, height } = picture;
      if (width !== WIDE || (height !== WIDE && height !== WIDE / 2)) {
        this.state.set(hash, "none");
        return;
      }
      const ctx = new OffscreenCanvas(WIDE, WIDE).getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(picture, 0, 0);
      picture.close();
      const { data } = ctx.getImageData(0, 0, WIDE, WIDE);
      wearable(data, height === WIDE / 2);
      // The sheet may be full, and then it's as good as none.
      this.state.set(hash, this.sheet()!.add(`skin:${hash}`, data, WIDE, WIDE) ? "here" : "none");
      this.arrived();
    } catch {
      this.state.set(hash, performance.now() + AGAIN);
    } finally {
      this.flying--;
      this.next();
    }
  }
}

/**
 * Makes a skin's 64 × 64 pixels fit the model, as the game does. An old one, half as high, has one arm and
 * one leg, which are mirrored for the others, and may have its second layer filled with a colour where it's
 * meant to be empty. What's under the second layer is never see-through.
 */
export function wearable(data: Uint8ClampedArray, old: boolean) {
  const at = (x: number, y: number) => (y * WIDE + x) * 4;
  if (old) {
    data.fill(0, at(0, 32));
    // Each part of the right leg and arm, how far it goes to be the left one's, and its size.
    const parts = [
      [4, 16, 16, 32, 4, 4], [8, 16, 16, 32, 4, 4], [0, 20, 24, 32, 4, 12], [4, 20, 16, 32, 4, 12], [8, 20, 8, 32, 4, 12], [12, 20, 16, 32, 4, 12],
      [44, 16, -8, 32, 4, 4], [48, 16, -8, 32, 4, 4], [40, 20, 0, 32, 4, 12], [44, 20, -8, 32, 4, 12], [48, 20, -16, 32, 4, 12], [52, 20, -8, 32, 4, 12],
    ];
    for (const [x, y, dx, dy, w, h] of parts) {
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) data.copyWithin(at(x + dx + w - 1 - i, y + dy + j), at(x + i, y + j), at(x + i, y + j) + 4);
    }
    let solid = true;
    for (let y = 0; y < 32; y++) for (let x = 32; x < 64; x++) if (data[at(x, y) + 3] < 128) solid = false;
    if (solid) for (let y = 0; y < 16; y++) for (let x = 32; x < 64; x++) data[at(x, y) + 3] = 0;
  }
  for (const [x0, y0, x1, y1] of [[0, 0, 32, 16], [0, 16, 64, 32], [16, 48, 48, 64]]) {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data[at(x, y) + 3] = 255;
  }
}
