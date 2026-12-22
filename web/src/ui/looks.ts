// The looks to choose from. Each is shown as a small picture of what's on the screen now, so nobody
// has to guess from its name. Under them is what can be changed about the one that's on.
import { LOOKS, lookOf } from "../looks";
import { clamp } from "../math";
import { $, kept, type TheMap } from "./page";
import { words } from "./words";

/** How many pixels across the small pictures are. They're shown at half that. */
const WIDE = 288;
/** How long the view must have been still before they're made anew, in milliseconds. */
const STILL = 350;

export class Looks {
  private readonly panel = $("looks");
  private readonly opener = $("show-looks");
  private readonly list = $("look-list");
  private readonly knobs = $("knobs");
  private readonly pictures = new Map<string, HTMLCanvasElement>();
  private waiting: string[] = [];
  private seen = "";
  private since = 0;
  private asked = 0;

  constructor(private readonly map: TheMap, private readonly opened: () => void) {
    for (const look of LOOKS) {
      if (look.traced && !map.traces) continue;
      const label = document.createElement("label");
      const input = document.createElement("input");
      const picture = document.createElement("canvas");
      const name = document.createElement("span");
      input.type = "radio";
      input.name = "look";
      input.value = look.id;
      name.textContent = words.looks.names[look.id];
      input.addEventListener("change", () => this.choose(look.id));
      label.append(input, picture, name);
      this.list.append(label);
      this.pictures.set(look.id, picture);
      const at = (kept.get(`look.${look.id}`) ?? "").split(",");
      look.knobs?.forEach((_, i) => {
        // An empty text would count as 0.
        const n = at[i] ? Number(at[i]) : NaN;
        if (Number.isFinite(n)) map.turnKnob(look.id, i, clamp(n, 0, 1));
      });
    }
    map.look = kept.get("look") ?? LOOKS[0].id;
    this.mark();
    this.opener.addEventListener("click", () => this.show(!this.open));
  }

  get open(): boolean {
    return !this.panel.hidden;
  }

  show(on: boolean) {
    if (on === this.open) return;
    const inside = this.panel.contains(document.activeElement);
    this.panel.hidden = !on;
    this.opener.setAttribute("aria-expanded", String(on));
    document.body.classList.toggle("looking", on);
    if (on) {
      this.opened();
      this.seen = "";
      this.since = 0;
      this.tell();
    } else {
      cancelAnimationFrame(this.asked);
      this.asked = 0;
      this.map.noPreviews();
      if (inside) this.opener.focus();
    }
  }

  private choose(id: string) {
    this.map.look = id;
    kept.set("look", id);
    this.mark();
  }

  private mark() {
    const { look } = this.map;
    for (const input of this.list.querySelectorAll("input")) input.checked = input.value === look;
    this.knobs.replaceChildren();
    const { knobs } = lookOf(look);
    this.knobs.hidden = !knobs;
    if (!knobs) return;
    knobs.forEach((k, i) => {
      const row = document.createElement("label");
      const name = document.createElement("span");
      const slider = document.createElement("input");
      row.className = "row";
      name.textContent = words.looks.knobs[k.id];
      slider.type = "range";
      slider.min = "0";
      slider.max = "1";
      slider.step = "0.01";
      slider.value = String(this.map.knobs(look)[i]);
      slider.addEventListener("input", () => {
        this.map.turnKnob(look, i, Number(slider.value));
        kept.set(`look.${look}`, this.map.knobs(look).map((v) => v.toFixed(2)).join(","));
        this.again(look);
      });
      const slides = (on: boolean) => {
        this.panel.classList.toggle("sliding", on);
        row.classList.toggle("sliding", on);
      };
      slider.addEventListener("pointerdown", () => slides(true));
      for (const e of ["pointerup", "pointercancel", "change", "blur"]) slider.addEventListener(e, () => slides(false));
      row.append(name, slider);
      this.knobs.append(row);
    });
    const usual = document.createElement("button");
    usual.type = "button";
    usual.textContent = words.looks.usual;
    usual.addEventListener("click", () => {
      knobs.forEach((k, i) => this.map.turnKnob(look, i, k.usual));
      kept.set(`look.${look}`, "");
      this.mark();
      this.again(look);
    });
    this.knobs.append(usual);
  }

  /** Makes the pictures anew once the view has changed and come to rest. Called now and then. */
  tell() {
    if (!this.open) return;
    const v = this.map.heading;
    const now = [v.x, v.y, v.z, v.far, v.turn, v.tilt, this.map.time, this.map.dimension, innerWidth, innerHeight].map((n) => (n ?? 0).toFixed(2)).join();
    if (now !== this.seen) {
      const first = !this.seen;
      this.seen = now;
      this.since = performance.now();
      this.waiting = [...this.pictures.keys()];
      if (first) this.since = 0;
    }
    if (this.waiting.length) this.asked ||= requestAnimationFrame(this.draw);
  }

  private again(id: string) {
    if (!this.waiting.includes(id)) this.waiting.push(id);
    this.asked ||= requestAnimationFrame(this.draw);
  }

  // One picture a frame, so the view itself stays smooth.
  private readonly draw = () => {
    this.asked = 0;
    if (!this.open || !this.waiting.length) return;
    if (performance.now() - this.since > STILL) {
      const id = this.waiting.shift()!;
      const made = this.map.preview(id, WIDE);
      if (made) {
        const c = this.pictures.get(id)!;
        c.width = made.width;
        c.height = made.height;
        c.getContext("2d")!.putImageData(made, 0, 0);
      } else this.waiting.push(id);
    }
    this.asked = requestAnimationFrame(this.draw);
  };
}
