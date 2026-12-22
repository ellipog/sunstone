// How the world is shown: closer and further, from above, and behind More what's rarely changed.
import { TILE } from "../tile";
import { fly } from "./flight";
import type { Hint } from "./hint";
import { $, kept, QUALITIES, type Quality, type TheMap } from "./page";
import { words } from "./words";

const STRAIGHT_DOWN = Math.PI / 2 - 0.001;

export class Controls {
  private readonly panel = $("more");
  private readonly opener = $("show-more");
  private readonly speed = $<HTMLDetailsElement>("speed");
  private readonly reach = $<HTMLInputElement>("reach");
  private readonly shadows = $<HTMLInputElement>("shadows");

  constructor(private readonly map: TheMap, hint: Hint, private readonly opened: () => void) {
    $("closer").addEventListener("click", () => this.zoom(0.6, hint));
    $("further").addEventListener("click", () => this.zoom(1 / 0.6, hint));
    $("above").addEventListener("click", () => fly(map, { tilt: this.fromAbove ? 0.62 : STRAIGHT_DOWN }));

    this.opener.addEventListener("click", () => this.show(this.panel.hidden));
    this.reach.addEventListener("input", () => {
      map.reach = Number(this.reach.value);
      this.read();
    });
    this.shadows.addEventListener("change", () => {
      map.shadows = this.shadows.checked;
    });
    this.qualities();
    this.fullScreen();
    $("how").addEventListener("click", () => {
      this.show(false);
      hint.ask();
    });
    this.read();
    this.speed.addEventListener("toggle", () => this.tell());
  }

  get open(): boolean {
    return !this.panel.hidden;
  }

  show(on: boolean) {
    const inside = this.panel.contains(document.activeElement);
    this.panel.hidden = !on;
    this.opener.setAttribute("aria-expanded", String(on));
    document.body.classList.toggle("more", on);
    if (on) this.opened();
    if (on) this.read();
    else if (inside) this.opener.focus();
  }

  private zoom(by: number, hint: Hint) {
    this.map.zoom(by);
    hint.did("zoom");
  }

  private get fromAbove(): boolean {
    return this.map.heading.tilt > 1.4;
  }

  private qualities() {
    const box = $("quality");
    box.hidden = this.map.quality === undefined;
    if (box.hidden) return;
    const chosen = kept.get("quality") as Quality | null;
    if (chosen && QUALITIES.includes(chosen)) this.map.quality = chosen;
    for (const input of box.querySelectorAll("input")) {
      input.addEventListener("change", () => {
        this.map.quality = input.value as Quality;
        kept.set("quality", input.value);
        // It brings its own distance and shadows with it.
        this.read();
      });
    }
  }

  private fullScreen() {
    const button = $("full");
    // An iPhone has no full screen for pages.
    button.hidden = !document.fullscreenEnabled;
    button.addEventListener("click", () => {
      const done = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
      done.catch((e: unknown) => console.warn(e));
    });
    document.addEventListener("fullscreenchange", () => {
      button.textContent = document.fullscreenElement ? words.view.leaveFull : words.view.full;
    });
  }

  /** Shows the map's own settings. */
  private read() {
    const { map } = this;
    this.reach.value = String(map.reach);
    const text = words.view.blocks(map.reach * TILE);
    $("reach-blocks").textContent = text;
    this.reach.setAttribute("aria-valuetext", text);
    this.shadows.checked = map.shadows;
    for (const input of $("quality").querySelectorAll("input")) input.checked = input.value === map.quality;
  }

  tell() {
    $("above").classList.toggle("on", this.fromAbove);
    if (!this.open) return;
    // The map may choose a lower quality by itself when frames turn out slow.
    this.read();
    if (!this.speed.open) return;
    const t = this.map.tally;
    const w = words.speed;
    $("s-ready").textContent = t.ready ? w.seconds(t.ready / 1000) : w.loading;
    $("s-server").textContent = w.millis(t.server);
    $("s-mesh").textContent = w.millis(t.mesh);
    $("s-sent").textContent = w.megabytes(t.sent / 1048576);
    $("s-faces").textContent = w.count(t.faces);
    $("s-frames").textContent = String(Math.round(1000 / Math.max(1, t.frame)));
  }
}
