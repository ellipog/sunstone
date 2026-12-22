// The sunstone: a cut crystal with the day round its edge and a compass in its middle. The ring's
// 24 facets are the hours, each in the colour the sky has then, and the sun is dragged round them.
// The crystal's own facets catch the light from wherever the sun is.
//
// While the world loads, the stone is in the middle of the page and the sun goes once round the day
// as the parts come in. Then it goes to its corner, and keeps the sun where it ended.
import { daylight } from "../map";
import { clamp, mix, smooth } from "../math";
import { $, calm, DEGREE, kept, type TheMap } from "./page";
import { words } from "./words";

const SVG = "http://www.w3.org/2000/svg";
/** The ring, in the picture's own units: its outer and inner edge, and where the sun runs. */
const OUTER = 68;
const INNER = 53;
const RUN = 60.5;

type Point = [number, number];
type Color = [number, number, number];
const SHADE: Color = [150, 178, 190];
const LIT: Color = [255, 255, 255];

// The stone's outline and its flat face, from the top's left corner and on round with the sun.
const RIM: Point[] = [[-32, -78], [32, -78], [78, -32], [78, 66], [32, 112], [-32, 112], [-78, 66], [-78, -32]];
const FACE: Point[] = [[-29, -71], [29, -71], [71, -29], [71, 63], [29, 105], [-29, 105], [-71, 63], [-71, -29]];

const css = (c: number[]) => `rgb(${c.map((v) => Math.round(v)).join(" ")})`;
const points = (ps: Point[]) => ps.map((p) => p.map((v) => v.toFixed(2)).join(",")).join(" ");
/** Where an hour is on the ring. Noon is at the top, and the day goes round as a clock does. */
const angleOf = (hour: number) => ((hour - 12) / 24) * 2 * Math.PI;
const spot = (angle: number, r: number): Point => [Math.sin(angle) * r, -Math.cos(angle) * r];
const wrap = (hour: number) => ((hour % 24) + 24) % 24;

/** The colour of the sky at an hour, as the map draws it. */
function skyAt(hour: number): Color {
  const { zenith, horizon, night } = daylight(hour);
  // By day it's the sky overhead, and near sunrise and sunset the sky's edge, where the colour is.
  // The night is drawn lighter than it is, so its hours read as deep blue and not as black.
  const share = mix(mix(0.42, 1, smooth(0.45, 0.1, Math.sin(((hour - 6) / 12) * Math.PI))), 1, night);
  return [0, 1, 2].map((k) => mix(zenith[k], horizon[k], share) * mix(255, 440, night)) as Color;
}

export class Stone {
  private readonly hours: SVGPolygonElement[] = [];
  private readonly facets: SVGPolygonElement[] = [];
  private readonly box = $("dial");
  private readonly slider = $("time");
  private readonly clock = $("clock");
  private hour = 9.4;
  private sky = true;
  private map?: TheMap;
  /** How much of the world is loaded, and how much of that the ring shows so far. */
  private loaded = 0;
  private shown = 0;
  private full?: () => void;
  /** Called when the sun has been dragged or the compass turned. */
  onturn?: () => void;

  constructor() {
    const add = (parent: Element, ps: Point[]) => {
      const p = document.createElementNS(SVG, "polygon");
      p.setAttribute("points", points(ps));
      parent.append(p);
      return p;
    };
    RIM.forEach((a, i) => {
      const j = (i + 1) % RIM.length;
      this.facets.push(add($("facets"), [a, RIM[j], FACE[j], FACE[i]]));
    });
    for (let h = 0; h < 24; h++) {
      const from = angleOf(h - 0.46);
      const to = angleOf(h + 0.46);
      this.hours.push(add($("hours"), [spot(from, OUTER), spot(to, OUTER), spot(to, INNER), spot(from, INNER)]));
    }
    this.draw(this.hour);
    this.tellLoading();
  }

  // Loading.

  start(hour: number) {
    this.hour = hour;
    this.draw(hour);
  }

  /** Shows how much is loaded, from 0 to 1. It never goes back. */
  progress(share: number) {
    const idle = this.loaded === this.shown;
    this.loaded = Math.max(this.loaded, clamp(share, 0, 1));
    if (idle) requestAnimationFrame(this.fill);
  }

  private readonly fill = () => {
    this.shown = calm() || this.loaded - this.shown < 0.004 ? this.loaded : mix(this.shown, this.loaded, 0.2);
    this.tellLoading();
    if (this.shown < this.loaded) requestAnimationFrame(this.fill);
    else if (this.shown === 1) this.full?.();
  };

  /** Waits until the ring has caught up with the loading, and the day is round. */
  filled(): Promise<void> {
    return this.shown === 1 ? Promise.resolve() : new Promise((done) => (this.full = done));
  }

  private tellLoading() {
    if (this.map) return;
    this.draw(wrap(this.hour + this.shown * 24));
    this.hours.forEach((f, h) => {
      const behind = wrap(h - this.hour) / 24;
      f.style.opacity = behind < this.shown ? "1" : "0.12";
    });
    this.clock.textContent = words.loading.share(Math.round(this.shown * 100));
  }

  // In use.

  open(map: TheMap) {
    this.map = map;
    for (const f of this.hours) f.style.opacity = "";
    this.hold();
    this.show();
    this.box.classList.toggle("unused", !kept.get("sun"));
  }

  /** Whether the dimension has a sun. */
  hasSky(sky: boolean) {
    this.sky = sky;
    this.box.classList.toggle("no-sky", !sky);
    this.slider.hidden = !sky;
    this.show();
  }

  compass(turn: number) {
    const deg = -turn / DEGREE;
    $("needle").setAttribute("transform", `rotate(${deg.toFixed(1)})`);
    const [x, y] = spot(-turn, 43.5);
    $("n").setAttribute("transform", `translate(${x.toFixed(2)} ${y.toFixed(2)})`);
  }

  /** Shows the map's hour. */
  show() {
    if (!this.map) return;
    this.hour = this.map.time;
    this.draw(this.hour);
    const minutes = Math.round(this.hour * 60) % 1440;
    const text = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    this.clock.textContent = this.sky ? text : words.stone.noSun;
    this.slider.setAttribute("aria-valuenow", this.hour.toFixed(2));
    this.slider.setAttribute("aria-valuetext", text);
    document.body.classList.toggle("night", this.sky && daylight(this.hour).night > 0.5);
  }

  private draw(hour: number) {
    const a = angleOf(hour);
    const [x, y] = spot(a, RUN);
    $("sun").setAttribute("transform", `translate(${x.toFixed(2)} ${y.toFixed(2)})`);
    $("sun").classList.toggle("moon", daylight(hour).night > 0.5);
    // Two small arrows ride along beside the sun, to say it goes both ways.
    for (const [id, side] of [["later", 1], ["earlier", -1]] as const) {
      const at = a + side * 0.44;
      const [ax, ay] = spot(at, RUN);
      $(id).setAttribute("transform", `translate(${ax.toFixed(2)} ${ay.toFixed(2)}) rotate(${(at / DEGREE + (side < 0 ? 180 : 0)).toFixed(1)})`);
      $(id).classList.toggle("on-dark", daylight(wrap(hour + (side * 0.44 * 12) / Math.PI)).night > 0.4);
    }
    this.hours.forEach((f, h) => {
      // The hours the sun rises and sets in are shown just inside the day, while there's colour.
      f.style.fill = this.sky ? css(skyAt(h === 6 ? 6.45 : h === 18 ? 17.55 : h)) : "";
    });
    // Each facet is as bright as it faces the sun. By moonlight there's less between them.
    const { night } = daylight(hour);
    this.facets.forEach((f, i) => {
      const [p, q] = [RIM[i], RIM[(i + 1) % RIM.length]];
      const [nx, ny] = [q[1] - p[1], p[0] - q[0]];
      const facing = this.sky ? (nx * Math.sin(a) - ny * Math.cos(a)) / Math.hypot(nx, ny) : 0;
      const light = 0.5 + facing * mix(0.5, 0.28, night);
      f.style.fill = css(SHADE.map((v, k) => mix(v, LIT[k], light)));
    });
  }

  private set(hour: number) {
    if (this.box.classList.contains("unused")) {
      this.box.classList.remove("unused");
      kept.set("sun", "dragged");
    }
    this.map!.time = wrap(hour);
    this.show();
  }

  private hold() {
    const map = this.map!;
    const { slider } = this;
    const angleAt = (e: PointerEvent) => {
      const b = slider.getBoundingClientRect();
      return Math.atan2(e.clientX - b.left - b.width / 2, -(e.clientY - b.top - b.height / 2));
    };
    // The sun keeps to the finger from where it was taken, so it doesn't jump when it's touched.
    let off = 0;
    slider.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      slider.setPointerCapture(e.pointerId);
      const at = 12 + (angleAt(e) / (2 * Math.PI)) * 24;
      const gap = wrap(map.time - at + 12) - 12;
      off = Math.abs(gap) < 1.6 ? gap : 0;
      this.set(at + off);
      this.box.classList.add("dragging");
    });
    slider.addEventListener("pointermove", (e) => {
      if (slider.hasPointerCapture(e.pointerId)) this.set(12 + (angleAt(e) / (2 * Math.PI)) * 24 + off);
    });
    slider.addEventListener("lostpointercapture", () => this.box.classList.remove("dragging"));
    slider.addEventListener("keydown", (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const by = { ArrowRight: 0.25, ArrowUp: 0.25, ArrowLeft: -0.25, ArrowDown: -0.25, PageUp: 2, PageDown: -2 }[e.key];
      const to = { Home: 0, End: 23.75 }[e.key];
      if (by === undefined && to === undefined) return;
      e.preventDefault();
      this.set(to ?? map.time + by!);
    });

    // Pressing the compass faces north. Dragging it turns the map, with one finger too.
    const north = $("north");
    let last = 0;
    let moved = 0;
    north.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      north.setPointerCapture(e.pointerId);
      last = angleAt(e);
      moved = 0;
    });
    north.addEventListener("pointermove", (e) => {
      if (!north.hasPointerCapture(e.pointerId)) return;
      const now = angleAt(e);
      let by = now - last;
      if (by > Math.PI) by -= 2 * Math.PI;
      if (by < -Math.PI) by += 2 * Math.PI;
      last = now;
      moved += Math.abs(by);
      if (moved > 0.1) {
        map.turnBy(-by, 0);
        this.onturn?.();
      }
    });
    north.addEventListener("click", (e) => {
      // A click from the keyboard has no drag before it.
      if (e.detail === 0 || moved <= 0.1) this.onnorth?.();
    });
  }

  onnorth?: () => void;
}
