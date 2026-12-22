// How much of the world is here, counted from what has really arrived: the three files the map
// needs, then the land, region by region. SunMap.open tells nothing on the way, so this watches the
// browser's own list of what it fetched.
import { $, type TheMap } from "./page";
import type { Stone } from "./stone";
import { words } from "./words";

/** Each file's share of the wait. The rest is the land. */
const FILES: [start: string, share: number][] = [["/world.json", 0.1], ["/assets/blocks-", 0.4]];
const LAND_FROM = 0.55;
/** Regions near the start to wait for, so a huge world doesn't keep anyone waiting for its edges. */
const ENOUGH = 6;

export class Loading {
  private readonly came = new Set<string>();
  private files = 0;
  private land = 0;
  private regions = 0;
  private readonly watch: PerformanceObserver;
  private told?: () => void;

  constructor(private readonly stone: Stone) {
    this.watch = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        // One that was called off counts for nothing, and one that's asked for twice counts once.
        const path = new URL(e.name).pathname;
        if ((e as PerformanceResourceTiming).responseStatus === 0 || this.came.has(path)) continue;
        this.came.add(path);
        const file = FILES.find(([start]) => path.startsWith(start));
        if (file) this.files += file[1];
        else if (path.startsWith("/overview/")) this.land++;
      }
      this.show();
    });
    this.watch.observe({ type: "resource", buffered: true });
  }

  private show() {
    if (this.regions) {
      this.stone.progress(LAND_FROM + (1 - LAND_FROM) * Math.min(1, this.land / this.regions));
      if (this.land >= this.regions) this.told?.();
    } else {
      this.stone.progress(this.files);
      if (this.files > 0.05 && this.files < 0.5) $("status").textContent = words.loading.looks;
    }
  }

  /** Waits until there's land to see. */
  async landed(map: TheMap): Promise<void> {
    this.regions = Math.min(ENOUGH, Math.max(1, map.world.regions.length));
    $("status").textContent = words.loading.land;
    await new Promise<void>((done) => {
      this.told = done;
      this.show();
      // One region that never comes mustn't keep the rest away.
      setTimeout(done, 6000);
    });
    this.stone.progress(1);
    this.watch.disconnect();
  }
}
