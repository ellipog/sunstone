// How much of the world is here, counted from what has really arrived: the three files the map
// needs, then the land, region by region. SunMap.open tells nothing on the way, so this watches the
// browser's own list of what it fetched.
import { passes, pauseBefore, sleep, spread, waiting } from "../again";
import type { World } from "../map";
import { REGION } from "../tile";
import { $, dimensionNow, type TheMap } from "./page";
import type { Stone } from "./stone";
import { words } from "./words";

/** The share of the ring that fetching the textures takes, the one time a server does that. */
const STARTING = 0.8;
/** How long to wait before asking a server that's starting again, in milliseconds. */
const AGAIN = 900;

/** A server that can't start, and won't by being asked again. */
export class Stuck extends Error {}



/** Each file's share of the wait. The rest is the land. */
const FILES: [start: string, share: number][] = [["/world.json", 0.1], ["/assets/blocks-", 0.4]];
const LAND_FROM = 0.55;
/** Regions near the start to wait for, so a huge world doesn't keep anyone waiting for its edges. */
const ENOUGH = 6;
/** How far off land is fetched at the least, in blocks. What's further isn't waited for, as at the world's border. */
const REACH = 5000;

export class Loading {
  private readonly came = new Set<string>();
  /** How much of the ring was filled by the time the server had started, and whether it has. */
  private base = 0;
  private started = false;
  private files = 0;
  private land = 0;
  private regions = 0;
  private readonly watch: PerformanceObserver;
  private told?: () => void;

  /** What's said while all goes well. */
  private doing = "";

  constructor(private readonly stone: Stone) {
    waiting.onchange = () => this.say(this.doing);
    this.watch = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        // One that was called off counts for nothing, and one that's asked for twice counts once.
        const path = new URL(e.name).pathname;
        const status = (e as PerformanceResourceTiming).responseStatus;
        if (status === 0 || status >= 400 || this.came.has(path)) continue;
        this.came.add(path);
        const file = FILES.find(([start]) => path.startsWith(start));
        if (file) this.files += file[1];
        else if (path.startsWith("/overview/")) this.land++;
      }
      this.show();
    });
    this.watch.observe({ type: "resource", buffered: true });
  }

  /** Says what's being done, or that something didn't come and is asked for again. */
  private say(doing: string, trouble = waiting.count > 0) {
    this.doing = doing;
    $("status").textContent = trouble ? words.loading.again : doing || words.loading.world;
  }

  /**
   * What the server says of the world. One that has just begun, and fetches the textures or gets the world
   * ready, says so instead, and then this shows how far it is and asks again.
   */
  async world(): Promise<World> {
    let wrong = 0;
    for (let first = true; ; first = false) {
      let answer: Response | undefined;
      let said: { starting?: string; share?: number; stuck?: string } = {};
      try {
        // The first is what the browser asked for already, before it read the page.
        answer = await fetch("/world.json", first ? {} : { cache: "no-store" });
        if (answer.ok || answer.status === 503) said = await answer.json();
        if (answer.ok) {
          this.started = true;
          this.say(words.loading.world);
          return said as unknown as World;
        }
      } catch {
        // It's away, or the answer was cut off, or it's from something in front of it.
      }
      if (answer && !answer.ok && !passes(answer.status)) throw new Error(`The map server answered ${answer.status}.`);
      if (said.stuck) throw new Stuck(words.failed.textures);
      if (!said.starting) {
        this.say("", true);
        await sleep(pauseBefore(++wrong, answer));
        continue;
      }
      wrong = 0;
      const share = Math.min(1, Math.max(0, said.share ?? 0));
      const doing = { textures: words.loading.textures, reading: words.loading.reading(Math.round(share * 100)) };
      this.say(doing[said.starting as keyof typeof doing] ?? words.loading.starting);
      // Each of the two is all there is to wait for as long as it goes on.
      this.base = Math.max(this.base, said.starting in doing ? STARTING * share : this.base);
      this.stone.progress(this.base);
      await sleep(spread(AGAIN));
    }
  }

  private show() {
    const tell = (share: number) => this.stone.progress(this.base + (1 - this.base) * share);
    if (this.regions) {
      tell(LAND_FROM + (1 - LAND_FROM) * Math.min(1, this.land / this.regions));
      if (this.land >= this.regions) this.told?.();
    } else {
      // Until the server has started there's nothing to fetch, and what it said of that stays.
      if (!this.started) return;
      tell(this.files);
      if (this.files > 0.05 && this.files < 0.5) this.say(words.loading.looks);
    }
  }

  /** Waits until there's land to see. */
  async landed(map: TheMap): Promise<void> {
    const { x, z } = map.heading;
    const near = dimensionNow(map).regions.filter((r) => Math.max(Math.abs((r[0] + 0.5) * REGION - x), Math.abs((r[1] + 0.5) * REGION - z)) < REACH);
    this.regions = Math.min(ENOUGH, Math.max(1, near.length));
    this.say(words.loading.land);
    await new Promise<void>((done) => {
      this.told = done;
      this.show();
      // One region that never comes mustn't keep the rest away.
      setTimeout(done, 6000);
    });
    this.stone.progress(1);
    this.watch.disconnect();
    // What's still to come from here on is for the notice to tell of.
    if (!waiting.count) waiting.onchange = undefined;
  }
}
