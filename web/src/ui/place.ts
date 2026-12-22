// Where you are: the world, the biome, the dimension, and the coordinates, which also take you
// somewhere else when you type over them.
import { REGION } from "../tile";
import { fly } from "./flight";
import { $, type Dimension, dimensionNow, dimensions, HOME, OVERWORLD, type TheMap } from "./page";
import type { Stone } from "./stone";
import { words } from "./words";

export class Place {
  private readonly field = $<HTMLInputElement>("at");
  private readonly go = $("go-now");
  private readonly spawn = $("spawn");
  private readonly wrong = $("at-wrong");

  constructor(private readonly map: TheMap, private readonly stone: Stone, private readonly moved: () => void) {
    $("world").textContent = map.world.name;
    // A demo's players say what they are, so nobody takes them for real ones.
    $("pretend").hidden = !(map.world as { pretend?: boolean }).pretend;
    this.choices();
    this.field.placeholder = words.place.typing;
    this.field.addEventListener("focus", () => {
      this.typing(true);
      this.field.select();
    });
    this.field.addEventListener("blur", () => this.typing(false));
    this.field.addEventListener("input", () => {
      this.fit();
      this.say("");
    });
    this.field.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      this.leave();
    });
    // Pressing Go mustn't take the field's focus first, or what was typed is gone.
    this.go.addEventListener("pointerdown", (e) => e.preventDefault());
    $("goto").addEventListener("submit", (e) => {
      e.preventDefault();
      this.submit();
    });
    this.spawn.addEventListener("click", () => {
      this.moved();
      const over = dimensions(map).findIndex((d) => d.id === OVERWORLD);
      const [x, , z] = map.world.spawn;
      if ("enter" in map && over >= 0 && over !== map.dimension) {
        this.enter(over);
        map.jump({ x, z, ...HOME });
      } else fly(map, { x, z, ...HOME });
    });
    this.tell();
  }

  /** Shows where the middle of the view is. */
  tell() {
    const v = this.map.heading;
    $("biome").textContent = this.map.biome(v.x, v.z) || (this.untouched(v.x, v.z) ? words.place.empty : "");
    if (document.activeElement === this.field) return;
    this.field.value = `${Math.floor(v.x)}, ${Math.floor(v.z)}`;
    this.fit();
  }

  // Makes room for all of the coordinates, which have 19 characters at the world's corners.
  private fit() {
    this.field.style.setProperty("--long", String(Math.min(24, this.field.value.length)));
  }

  /** Whether a place is known to be empty, and not just on its way: the land round it has come. */
  private untouched(x: number, z: number): boolean {
    if (!has(dimensionNow(this.map), x, z)) return true;
    const [left, top] = [Math.floor(x / REGION) * REGION, Math.floor(z / REGION) * REGION];
    for (let i = 0; i < 256; i++) if (this.map.ground(left + (i % 16) * 32 + 8, top + (i >> 4) * 32 + 8) !== null) return true;
    return false;
  }

  private typing(on: boolean) {
    this.go.hidden = !on;
    this.spawn.hidden = on;
    if (on) return;
    this.say("");
    this.tell();
  }

  private say(text: string) {
    this.wrong.textContent = text;
    this.wrong.hidden = !text;
    this.field.setAttribute("aria-invalid", String(!!text));
  }

  private leave() {
    this.field.blur();
    $("map").focus({ preventScroll: true });
  }

  private submit() {
    // Two numbers are x and z, and three or more start with x, y and z, as the game's F3 screen
    // and its commands have them.
    const n = (this.field.value.replaceAll("\u2212", "-").match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
    if (n.length < 2) return this.say(words.place.unread);
    const [x, z] = n.length === 2 ? n : [n[0], n[2]];
    if (!has(dimensionNow(this.map), x, z)) return this.say(words.place.nothing);
    this.leave();
    this.moved();
    fly(this.map, { x: x + 0.5, z: z + 0.5, far: Math.min(this.map.heading.far, HOME.far) });
  }

  private choices() {
    const all = dimensions(this.map);
    const box = $("dimensions");
    box.hidden = all.length < 2 || !("enter" in this.map);
    if (box.hidden) return;
    all.forEach((d, i) => {
      const label = document.createElement("label");
      const input = document.createElement("input");
      const name = document.createElement("span");
      input.type = "radio";
      input.name = "dimension";
      input.value = String(i);
      input.addEventListener("change", () => {
        this.moved();
        this.enter(i);
      });
      name.textContent = d.name;
      label.append(input, name);
      box.append(label);
    });
    this.mark();
  }

  private mark() {
    const now = dimensionNow(this.map);
    for (const input of $("dimensions").querySelectorAll("input")) input.checked = dimensions(this.map)[Number(input.value)] === now;
    this.stone.hasSky(now.sky);
    document.body.classList.toggle("no-sky", !now.sky);
  }

  /** Shows another dimension. The map knows where in it to go, from where the view is now. */
  enter(index: number) {
    const to = dimensions(this.map)[index];
    if (!to || to === dimensionNow(this.map)) return;
    this.map.enter?.(index);
    this.mark();
    this.tell();
  }
}

const has = (d: Dimension, x: number, z: number) => d.regions.some((r) => r[0] === Math.floor(x / REGION) && r[1] === Math.floor(z / REGION));
