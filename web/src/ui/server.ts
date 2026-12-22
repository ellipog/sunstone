// The line to the server: what has changed in the world, and whether the server is there at all.
import { pauseBefore, spread } from "../again";
import { REGION, TILE } from "../tile";
import { $, dimensionNow, type TheMap } from "./page";
import { words } from "./words";

interface Changed {
  dimension: number;
  tiles: [number, number][];
  regions: [number, number][];
}

/** How long to wait before trying again, in milliseconds: soon at first, then less often. */
const WAITS = [1000, 2000, 3000, 5000];

export class Server {
  private stream?: EventSource;
  private timer = 0;
  private tries = 0;
  private gone = false;
  private failed = 0;
  /** Whether it answers, but isn't ready yet. */
  private starting = false;
  /** Whether who's signed in and such was asked for without a stream that's open. */
  private asked = false;
  /** How many times in a row the server was there and gave no events. */
  private refused = 0;
  /** Called each time it's there to be asked: at first, and after it was away or closed the stream. */
  onopen?: () => void;

  constructor(private readonly map: TheMap) {
    this.listen();
    // A laptop that was asleep, or a network that's back: no need to wait out the timer.
    addEventListener("online", () => this.soon());
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) this.soon();
    });
  }

  /** Without events, a tile that didn't come is the first sign of a server that's gone. */
  watch() {
    const { failed, away } = this.map.tally;
    // Something came, so it's back, and there's no need to wait for the next look.
    if (this.gone && !away && failed < this.failed) this.soon();
    if (failed > this.failed && !this.gone && this.stream?.readyState !== EventSource.OPEN) this.after(0, () => this.look(false));
    this.failed = failed;
  }

  // Looks in a moment. Asked for again meanwhile it's still that moment, or it'd be put off for ever.
  private hurries = false;
  private soon() {
    if (!this.gone || this.hurries) return;
    this.after(spread(300), () => this.look());
    this.hurries = true;
  }

  // Each look ends by setting the next timer, so that's when another may be hurried.
  private after(ms: number, then: () => void) {
    this.hurries = false;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(then, ms);
  }

  private listen() {
    this.stream?.close();
    const stream = new EventSource("/events");
    this.stream = stream;
    let opened = false;
    stream.addEventListener("open", () => {
      opened = true;
      this.asked = false;
      this.refused = 0;
      this.back();
      this.onopen?.();
    });
    stream.addEventListener("tiles", (e) => this.changed(JSON.parse((e as MessageEvent<string>).data) as Changed));
    // The mobs' layer and the list of who's here listen for these.
    stream.addEventListener("players", (e) => dispatchEvent(new CustomEvent("players", { detail: JSON.parse((e as MessageEvent<string>).data) })));
    stream.addEventListener("error", () => {
      // Closed here and opened again by us, since browsers differ in when they give up.
      stream.close();
      this.look(opened);
    });
  }

  /** Asks the server for something small, to tell a server that's gone from one with no events. */
  private async look(hadEvents = true) {
    let there = false;
    this.starting = false;
    try {
      const res = await fetch("/world.json", { cache: "no-store", signal: AbortSignal.timeout(5000) });
      there = res.ok;
      this.starting = res.status === 503;
    } catch {
      // It isn't there.
    }
    if (!there) {
      this.gone = true;
      this.tell();
      // Nobody knows where anyone is now.
      dispatchEvent(new CustomEvent("players", { detail: [] }));
      this.after(spread(WAITS[Math.min(this.tries++, WAITS.length - 1)]), () => this.look());
      return;
    }
    if (hadEvents) this.after(spread(this.gone ? 200 : 1000), () => this.listen());
    else {
      this.back();
      if (!this.asked) this.onopen?.();
      this.asked = true;
      this.after(pauseBefore(++this.refused), () => this.listen());
    }
  }

  private back() {
    this.tries = 0;
    if (!this.gone) return;
    this.gone = false;
    this.tell();
    this.changed(this.around());
  }

  private tell() {
    const notice = $("notice");
    const text = !this.gone ? "" : this.starting ? words.server.starting : words.server.gone;
    if (notice.textContent === text) return;
    // Shown first and filled after, since screen readers tell what changes in what's there.
    notice.hidden = !this.gone;
    notice.textContent = text;
  }

  private changed(c: Changed) {
    if (c.dimension === (this.map.dimension ?? 0)) this.map.refresh?.(c.tiles, c.regions);
  }

  /** Everything near the view, for when changes may have been missed. */
  private around(): Changed {
    const { x, z } = this.map.heading;
    const reach = this.map.reach;
    const [cx, cz] = [Math.floor(x / TILE), Math.floor(z / TILE)];
    const tiles: [number, number][] = [];
    for (let dz = -reach; dz <= reach; dz++) for (let dx = -reach; dx <= reach; dx++) tiles.push([cx + dx, cz + dz]);
    const each = REGION / TILE;
    const there = new Set(dimensionNow(this.map).regions.map((r) => r.join()));
    const near = new Set(tiles.map(([tx, tz]) => `${Math.floor(tx / each)},${Math.floor(tz / each)}`).filter((r) => there.has(r)));
    const inside = tiles.filter(([tx, tz]) => near.has(`${Math.floor(tx / each)},${Math.floor(tz / each)}`));
    return { dimension: this.map.dimension ?? 0, tiles: inside, regions: [...near].map((r) => r.split(",").map(Number) as [number, number]) };
  }
}
