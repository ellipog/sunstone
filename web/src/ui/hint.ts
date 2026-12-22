// The three ways to move, until each has been done once. Then the hint goes away and stays away.
// It can be asked for again, and then it tells the keys too.
import { $, kept } from "./page";
import { words } from "./words";

export type Way = "move" | "turn" | "zoom";
const WAYS: Way[] = ["move", "turn", "zoom"];

export class Hint {
  private readonly box = $("hint");
  private readonly done = new Set<string>((kept.get("moved") ?? "").split(",").filter(Boolean));
  private touch = matchMedia("(pointer: coarse)").matches;
  private asked = false;
  private ready = false;

  constructor() {
    $("hint-close").addEventListener("click", () => {
      for (const w of WAYS) this.done.add(w);
      this.keep();
      this.hide();
    });
    this.write();
  }

  /** The map is there, so there's something to move. */
  open() {
    this.ready = true;
    if (WAYS.some((w) => !this.done.has(w))) this.box.hidden = false;
  }

  ask() {
    this.asked = true;
    this.done.clear();
    this.write();
    this.box.hidden = false;
  }

  /** Someone moved, turned or zoomed the map. */
  did(way: Way) {
    if (!this.ready || this.done.has(way)) return;
    this.done.add(way);
    this.keep();
    this.write();
    if (WAYS.every((w) => this.done.has(w))) setTimeout(() => this.hide(), 900);
  }

  /** Tells what the hand on the map can do: a mouse or fingers. */
  using(touch: boolean) {
    if (touch === this.touch) return;
    this.touch = touch;
    this.write();
  }

  private hide() {
    this.asked = false;
    this.box.hidden = true;
  }

  private keep() {
    kept.set("moved", [...this.done].join(","));
  }

  private write() {
    this.box.classList.toggle("touch", this.touch);
    for (const w of WAYS) {
      const item = $(`hint-${w}`);
      item.classList.toggle("done", this.done.has(w));
      item.querySelector("b")!.textContent = words.hint[this.touch ? "touch" : "mouse"][w];
      const keys = item.querySelector("small")!;
      keys.textContent = words.hint.keys[w];
      keys.hidden = !this.asked || this.touch;
    }
  }
}
