// Player mode: the world from where a player stands. The view comes down to the ground, and then the
// mouse looks about and the keys walk, as in the game. On a phone one thumb walks and the other looks.
import type { Eyes, View } from "../map";
import { clamp, mix, type Vec3 } from "../math";
import { Blocked, Walker, type Wish } from "../walk";
import { land } from "./flight";
import { $, calm, HOME, type TheMap } from "./page";
import { words } from "./words";

/** How much a player sees up and down: 70 degrees, as the game has it. */
const FIELD = (70 * Math.PI) / 180;
const NEAR = 0.11;
const STEEP = Math.PI / 2 - 0.02;
const AROUND = Math.PI * 2;
/** How long the way down to the ground takes, in milliseconds. */
const DOWN = 1100;
/** Two presses within this many milliseconds are one double press. */
const TWICE = 300;
/** How far behind and over someone's feet they're looked at from, when they're gone along with, in blocks. */
const BEHIND = 4.4;
const OVER = 1.75;
/** How far from its middle a thumb has the stick all the way over, in pixels. */
const STICK = 46;

/** C crouches as Ctrl does, since Ctrl and W together close the tab on Windows and Linux, and no page can keep that from happening. */
const KEYS: Record<string, "ahead" | "back" | "left" | "right" | "up" | "down" | "run" | "west" | "east" | "raise" | "lower"> = {
  KeyW: "ahead", KeyS: "back", KeyA: "left", KeyD: "right", Space: "up", ShiftLeft: "run", ShiftRight: "run",
  ControlLeft: "down", ControlRight: "down", KeyC: "down",
  ArrowUp: "ahead", ArrowDown: "back", ArrowLeft: "west", ArrowRight: "east", PageUp: "raise", PageDown: "lower",
};

interface Flight {
  from: Eyes;
  to: () => Eyes;
  began: number;
  done?: () => void;
}

export class PlayerMode {
  private readonly canvas = $("map");
  private readonly resume = $("resume");
  private readonly note = $("walk-note");
  private readonly stick = $("stick");
  private readonly held = new Set<string>();
  private walker: Walker | null = null;
  private flight: Flight | null = null;
  private leaving = false;
  private runs = false;
  private pressed: Record<string, number> = {};
  /** Where the thumb that walks went down and is now, and which finger looks. */
  private thumb: { id: number; x: number; y: number; dx: number; dy: number } | null = null;
  private looks: { id: number; x: number; y: number; moved: number } | null = null;
  private readonly buttons = { up: false, down: false };
  private told = 0;
  /** Called with a pixel when someone presses a block. */
  onpress?: (x: number, y: number) => void;
  onchange?: () => void;
  /** Called once someone has come down to the ground or gone up again, and when they walk off from whom they were beside. */
  onwalk?: () => void;
  onalone?: () => void;
  private lead: (() => Vec3 | null) | null = null;
  private led = "";
  private solid: Blocked | null = null;

  constructor(private readonly map: TheMap) {
    $("walk").addEventListener("click", () => (this.on ? this.leave() : this.enter()));
    $("resume-go").addEventListener("click", () => this.lock());
    this.mouse();
    this.keys();
    this.touch();
  }

  /** Whether someone walks about now, or is on the way down to. */
  get on(): boolean {
    return this.walker !== null && !this.leaving;
  }

  private get touched(): boolean {
    return matchMedia("(pointer: coarse)").matches;
  }

  /** Comes down to the ground in the middle of the view, or to a place, looking the way it's told. */
  enter(at?: { eye: Vec3; turn: number; tilt: number }) {
    const { map } = this;
    if (this.walker || !map.blocks) return;
    land();
    const ground = new Blocked(
      {
        blockAt: (x, y, z) => map.blockAt(x, y, z), ground: (x, z) => map.ground(x, z), opens: (x, z) => map.opens(x, z),
        get covered() { return map.covered; },
      },
      map.blocks,
    );
    const v = map.view;
    const feet: Vec3 = at ? [at.eye[0], at.eye[1] - 1.62, at.eye[2]] : this.landing(v);
    this.solid = ground;
    this.walker = new Walker(ground, feet, at?.turn ?? this.outlook(ground, feet, v.turn), at?.tilt ?? 0.12);
    this.walker.onend = () => this.tell(words.walk.end);
    this.leaving = false;
    this.held.clear();
    const from = map.stand;
    const to = () => {
      const lead = this.lead?.();
      return lead ? this.along(lead) : this.stands();
    };
    this.flight = at || calm() ? null : { from, to, began: 0 };
    map.walker = (gone) => this.follow(gone);
    document.body.classList.add("walking");
    $("walk").setAttribute("aria-pressed", "true");
    $("walk-label").textContent = words.walk.leave;
    if (this.touched) this.resume.hidden = true;
    else if (at) this.ask();
    else this.lock();
    this.canvas.focus({ preventScroll: true });
    this.onchange?.();
    this.onwalk?.();
    map.wake();
  }

  /** Goes along beside someone, whom `lead` tells the place of, until a key or the stick walks off. */
  beside(lead: (() => Vec3 | null) | null) {
    if (lead) this.held.clear();
    this.lead = lead;
    this.led = "";
    this.map.wake();
  }

  // Where someone beside whom they go along with looks from: over the shoulder, and nearer where a wall's behind.
  private along(at: Vec3): Eyes {
    const w = this.walker!;
    const eyes = this.stands();
    const c = Math.cos(w.tilt);
    const back = [-Math.sin(w.turn) * c, Math.sin(w.tilt), Math.cos(w.turn) * c];
    const from = [at[0], at[1] + OVER, at[2]];
    const point = (far: number) => from.map((v, k) => v + back[k] * far) as Vec3;
    let far = 0.4;
    while (far < BEHIND) {
      const [x, y, z] = point(far + 0.35).map(Math.floor);
      if (this.solid!.boxes(x, y, z).length) break;
      far += 0.15;
    }
    return { ...eyes, at: point(far) };
  }

  /** Goes back up to look at the map from above. */
  leave() {
    const { map, walker } = this;
    if (!walker || this.leaving) return;
    this.leaving = true;
    if (document.pointerLockElement) document.exitPointerLock();
    this.resume.hidden = true;

    const view: View = { x: walker.at[0], y: walker.at[1], z: walker.at[2], far: 70, turn: walker.turn, tilt: HOME.tilt };
    this.lead = null;
    const end = () => {
      map.comeBack(view);
      this.over();
      this.onwalk?.();
    };
    if (calm()) return end();
    const to = map.standAt(view);
    this.flight = { from: this.stands(), to: () => to, began: 0, done: end };
    document.body.classList.remove("walking");
    map.wake();
  }

  /** Stops at once, as when a link leads elsewhere. */
  drop() {
    if (!this.walker) return;
    if (document.pointerLockElement) document.exitPointerLock();
    const [x, y, z] = this.walker.at;
    this.map.comeBack({ x, y, z, far: 70, turn: this.walker.turn, tilt: HOME.tilt });
    this.over();
  }

  private over() {
    this.walker = null;
    this.flight = null;
    this.lead = null;
    this.leaving = false;
    this.held.clear();
    this.thumb = this.looks = null;
    this.stick.hidden = this.resume.hidden = this.note.hidden = true;
    document.body.classList.remove("walking");
    $("walk").setAttribute("aria-pressed", "false");
    $("walk-label").textContent = words.walk.enter;
    this.onchange?.();
  }

  // The nearest place to the middle of the view that's no treetop or water, or the middle if there's none.
  private landing(v: View): Vec3 {
    const { map } = this;
    const [mx, mz] = [Math.floor(v.x), Math.floor(v.z)];
    let best: Vec3 = [v.x, (map.ground(v.x, v.z) ?? v.y) + 1.001, v.z];
    let least = Infinity;
    for (let dz = -12; dz <= 12; dz++) {
      for (let dx = -12; dx <= 12; dx++) {
        const far = dx * dx + dz * dz;
        if (far >= least) continue;
        const h = map.ground(mx + dx, mz + dz);
        if (h === null || !map.opens(mx + dx, mz + dz)) continue;
        const name = map.blocks!.get(map.topAt(mx + dx, mz + dz)).name;
        if (/(_leaves|water|lava|_log|cactus|magma_block|_fence|_wall|glass)$/.test(name)) continue;
        // On a roof they'd look down at what they came to see, so it costs more the higher it is than what's around.
        const around = [[-3, 0], [3, 0], [0, -3], [0, 3]].map(([x, z]) => map.ground(mx + dx + x, mz + dz + z) ?? h);
        const cost = far + Math.max(0, h - Math.min(...around) - 1) * 30;
        if (cost >= least) continue;
        least = cost;
        best = [mx + dx + 0.5, h + 1.001, mz + dz + 0.5];
      }
    }
    return best;
  }

  // The way that was looked, or the one with the most room if there's something right before it.
  private outlook(ground: Blocked, feet: Vec3, turn: number): number {
    const room = (way: number) => {
      let far = 0;
      while (far < 14 && !ground.boxes(Math.floor(feet[0] + Math.sin(way) * far), Math.floor(feet[1] + 1.5), Math.floor(feet[2] - Math.cos(way) * far)).length) far += 0.5;
      return far;
    };
    let [best, most] = [turn, room(turn)];
    if (most > 5) return turn;
    for (let i = 1; i < 12; i++) {
      const way = turn + (i & 1 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 6);
      const far = room(way);
      if (far > most) [best, most] = [way, far];
    }
    return best;
  }

  // Lifts them out of what they're in, as when a link says so or the blocks around them have just come.
  private free(w: Walker) {
    if (!w.hits(w.at, 1)) return;
    const top = this.map.ground(w.at[0], w.at[2]);
    w.at[1] = top !== null && top + 1 > w.at[1] ? top + 1.001 : Math.floor(w.at[1]) + 1.001;
    w.stop();
  }

  // Where their eyes are, and how much they see. On a narrow screen that's more up and down, or there'd
  // be next to nothing to either side.
  private stands(): Eyes {
    const w = this.walker!;
    const wide = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight);
    const least = Math.max(Math.tan(FIELD / 2), Math.tan((58 * Math.PI) / 360) / wide);
    const field = clamp(2 * Math.atan(least), FIELD, 1.8);
    return { at: w.eye(calm()), turn: w.turn, tilt: w.tilt, field: field * this.wider, near: NEAR };
  }

  /** Who runs sees a bit more, which is what makes it feel fast. */
  private wider = 1;

  private follow(gone: number): { eyes: Eyes; moved: boolean } {
    const w = this.walker!;
    if (this.flight) {
      const f = this.flight;
      const now = performance.now();
      f.began ||= now;
      const t = clamp((now - f.began) / DOWN, 0, 1);
      const k = t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
      const to = f.to();
      const turn = ((((to.turn - f.from.turn) % AROUND) + AROUND * 1.5) % AROUND) - Math.PI;
      if (t < 1) {
        const at = f.from.at.map((v, i) => mix(v, to.at[i], k)) as Vec3;
        const over = Math.abs(at[1] - Math.min(f.from.at[1], to.at[1]));
        return {
          eyes: { at, turn: f.from.turn + turn * k, tilt: mix(f.from.tilt, to.tilt, k), field: mix(f.from.field, to.field, k), near: Math.max(NEAR, Math.min(20, over * 0.05)) },
          moved: true,
        };
      }
      this.flight = null;
      this.led = "";
      if (f.done) {
        // The map has its own view back from here on, where this one ended.
        f.done();
        return { eyes: to, moved: true };
      }
    }
    const t = gone / 1000;
    const on = (k: string) => (this.held.has(k) ? 1 : 0);
    w.turn += (on("east") - on("west")) * t * 2.2;
    w.tilt = clamp(w.tilt + (on("lower") - on("raise")) * t * 1.6, -STEEP, STEEP);
    const pushed = this.thumb ? Math.hypot(this.thumb.dx, this.thumb.dy) : 0;
    if (this.lead) {
      const at = this.lead();
      const off = pushed > 0.2 || this.buttons.up || this.buttons.down || ["ahead", "back", "left", "right", "up", "down"].some((k) => this.held.has(k));
      if (at && !off) {
        w.at = [at[0], at[1], at[2]];
        w.stop();
        const eyes = this.along(at);
        const now = [...eyes.at, w.turn, w.tilt].map((v) => v.toFixed(4)).join();
        const moved = now !== this.led;
        this.led = now;
        return { eyes, moved };
      }
      this.lead = null;
      if (off) this.onalone?.();
    }
    this.free(w);
    const wish: Wish = {
      ahead: this.thumb ? -this.thumb.dy : on("ahead") - on("back"),
      right: this.thumb ? this.thumb.dx : on("right") - on("left"),
      up: this.held.has("up") || this.buttons.up,
      down: this.held.has("down") || this.buttons.down,
      run: this.runs || this.held.has("run") || pushed > 0.97,
      hops: this.touched,
    };
    if (wish.ahead <= 0) this.runs = false;
    const turned = this.held.size > 0;
    const moved = w.go(t, wish);
    if (w.flying && w.onGround && !this.buttons.up) this.fly(false);
    // Out of the bottom of the world there's nothing but the way back.
    if (w.at[1] < -160) w.back();
    const wide = w.running && !calm() ? 1.07 : 1;
    const widens = Math.abs(wide - this.wider) > 0.001;
    this.wider = widens ? mix(this.wider, wide, 1 - Math.exp(-t * 9)) : wide;
    return { eyes: this.stands(), moved: moved || turned || widens };
  }

  private fly(on: boolean) {
    if (!this.walker || this.walker.flying === on) return;
    this.walker.flying = on;
    document.body.classList.toggle("flying", on);
    this.tell(on ? (this.touched ? words.walk.flyingTouch : words.walk.flying) : words.walk.walking);
  }

  private tell(text: string) {
    this.note.textContent = text;
    this.note.hidden = false;
    clearTimeout(this.told);
    this.told = window.setTimeout(() => (this.note.hidden = true), 2600);
  }

  // Looking about.

  private turn(dx: number, dy: number, by: number) {
    const w = this.walker;
    if (!w || this.flight) return;
    w.turn += dx * by;
    w.tilt = clamp(w.tilt + dy * by, -STEEP, STEEP);
    this.map.wake();
  }

  private lock() {
    this.resume.hidden = true;
    // Some browsers say so in a promise when they won't, and some only by an event.
    try {
      const asked = this.canvas.requestPointerLock() as Promise<void> | undefined;
      asked?.catch(() => this.ask());
    } catch {
      this.ask();
    }
  }

  private ask() {
    if (this.on && !this.touched) this.resume.hidden = false;
  }

  private mouse() {
    const { canvas } = this;
    document.addEventListener("pointerlockchange", () => {
      if (document.pointerLockElement === canvas) this.resume.hidden = true;
      else {
        this.held.clear();
        this.ask();
      }
    });
    document.addEventListener("pointerlockerror", () => this.ask());
    document.addEventListener("mousemove", (e) => {
      if (document.pointerLockElement !== canvas) return;
      // A browser now and then tells of one great leap that never was.
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.turn(e.movementX, e.movementY, 0.0022);
    });
    canvas.addEventListener("wheel", (e) => {
      if (!this.walker) return;
      e.preventDefault();
      if (!this.walker.flying) return;
      this.walker.pace = clamp(this.walker.pace * Math.exp(-clamp(e.deltaY, -120, 120) * 0.002), 0.2, 8);
      this.tell(words.walk.pace(this.walker.pace));
    }, { passive: false });
  }

  private keys() {
    // Whoever walks while they crouch with Ctrl is asked before the tab closes. It's only there for as long as the key is
    // down, as a browser keeps a page that has it less ready to come back to.
    const asks = (e: BeforeUnloadEvent) => e.preventDefault();
    const guard = (on: boolean) => (on ? addEventListener("beforeunload", asks) : removeEventListener("beforeunload", asks));
    addEventListener("keydown", (e) => {
      // With Ctrl down the others still walk, and don't save or bookmark the page.
      if (!this.on || e.metaKey || e.altKey) return;
      const k = KEYS[e.code];
      if (e.key === "Control") guard(true);
      if (!k || (e.target as Element).closest?.("input, summary, [role=slider]")) return;
      // Space presses whichever button has the focus, and that's not what it's for here.
      e.preventDefault();
      if (e.repeat) return;
      const now = performance.now();
      const twice = now - (this.pressed[k] ?? -1e9) < TWICE;
      this.pressed[k] = twice ? -1e9 : now;
      if (twice && k === "up") this.fly(!this.walker!.flying);
      if (twice && e.code === "KeyW") this.runs = true;
      this.held.add(k);
      this.map.wake();
    });
    addEventListener("keyup", (e) => {
      const k = KEYS[e.code];
      if (e.key === "Control") guard(false);
      if (!k) return;
      this.held.delete(k);
      if (k === "ahead") this.runs = false;
    });
    addEventListener("blur", () => {
      this.held.clear();
      guard(false);
    });
  }

  // The left part of the screen walks, wherever a thumb comes down on it, and the rest looks about.
  private touch() {
    const { canvas, stick } = this;
    const knob = $("stick-knob");
    canvas.addEventListener("pointerdown", (e) => {
      if (!this.on) return;
      if (document.pointerLockElement === canvas) {
        if (e.button === 0) this.onpress?.(innerWidth / 2, innerHeight / 2);
        return;
      }
      canvas.setPointerCapture(e.pointerId);
      if (e.pointerType === "touch" && !this.thumb && e.clientX < innerWidth * 0.45 && e.clientY > innerHeight * 0.3) {
        this.thumb = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0 };
        stick.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
        knob.style.transform = "";
        stick.hidden = false;
        this.map.wake();
        return;
      }
      if (!this.looks) this.looks = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0 };
    });
    canvas.addEventListener("pointermove", (e) => {
      const { thumb, looks } = this;
      if (thumb?.id === e.pointerId) {
        const [x, y] = [e.clientX - thumb.x, e.clientY - thumb.y];
        const far = Math.max(STICK, Math.hypot(x, y));
        thumb.dx = x / far;
        thumb.dy = y / far;
        knob.style.transform = `translate(${thumb.dx * STICK}px, ${thumb.dy * STICK}px)`;
        this.map.wake();
      } else if (looks?.id === e.pointerId) {
        const [dx, dy] = [e.clientX - looks.x, e.clientY - looks.y];
        looks.moved += Math.hypot(dx, dy);
        looks.x = e.clientX;
        looks.y = e.clientY;
        this.turn(dx, dy, e.pointerType === "touch" ? 0.0052 : 0.004);
      }
    });
    const up = (e: PointerEvent) => {
      if (this.thumb?.id === e.pointerId) {
        this.thumb = null;
        stick.hidden = true;
      } else if (this.looks?.id === e.pointerId) {
        const { moved } = this.looks;
        this.looks = null;
        if (e.type === "pointerup" && moved < 10 && this.on) this.onpress?.(e.clientX, e.clientY);
      }
      this.map.wake();
    };
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);

    for (const [id, k] of [["jump", "up"], ["sink", "down"]] as const) {
      const b = $(id);
      b.addEventListener("contextmenu", (e) => e.preventDefault());
      b.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        b.setPointerCapture(e.pointerId);
        const now = performance.now();
        if (k === "up" && now - (this.pressed.jump ?? -1e9) < TWICE) {
          this.fly(!this.walker?.flying);
          this.pressed.jump = -1e9;
        } else if (k === "up") this.pressed.jump = now;
        this.buttons[k] = true;
        this.map.wake();
      });
      for (const e of ["pointerup", "pointercancel", "lostpointercapture"] as const) b.addEventListener(e, () => (this.buttons[k] = false));
    }
  }

  /** What a link to here has, for the address: where the eyes are. */
  get spot(): { eye: Vec3; turn: number; tilt: number } | null {
    const w = this.walker;
    return this.on && w && !this.flight ? { eye: [w.at[0], w.at[1] + 1.62, w.at[2]], turn: w.turn, tilt: w.tilt } : null;
  }
}

