// Moving the map with a mouse, fingers or keys.
import { clamp } from "../math";
import { land } from "./flight";
import type { Hint } from "./hint";
import { $, type TheMap } from "./page";

interface Spot {
  x: number;
  y: number;
}

/** `press` is called with a pixel that was pressed, and `moves` when the map is moved to somewhere else. */
export function pointers(map: TheMap, hint: Hint, press: (x: number, y: number) => void, moves: () => void) {
  const canvas = $("map");
  const down = new Map<number, Spot>();
  let moved = 0;
  let fingers = 0;
  let turning = false;
  let apart = 1;
  let round = 0;

  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("pointerdown", (e) => {
    // Whoever walks about has their own ways, in player.ts.
    if (map.walker) return;
    land();
    hint.using(e.pointerType === "touch");
    canvas.setPointerCapture(e.pointerId);
    down.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (down.size === 1) {
      moved = 0;
      fingers = 0;
    }
    fingers = Math.max(fingers, down.size);
    apart = 1;
    round = 0;
    turning = e.button !== 0 || e.ctrlKey || e.shiftKey || e.metaKey;
    canvas.classList.add("dragging");
  });
  canvas.addEventListener("pointermove", (e) => {
    const was = down.get(e.pointerId);
    if (!was) return;
    const now = { x: e.clientX, y: e.clientY };
    moved += Math.hypot(now.x - was.x, now.y - was.y);
    if (down.size === 1) {
      if (turning) map.turnBy((now.x - was.x) * 0.006, (now.y - was.y) * 0.005);
      else {
        if (moved > 8) moves();
        map.drag(was.x, was.y, now.x, now.y);
      }
      if (moved > 60) hint.did(turning ? "turn" : "move");
    } else {
      // Two fingers: apart to come closer, round to turn, together up or down to tilt.
      const other = [...down].find(([id]) => id !== e.pointerId)![1];
      const before = [was.x - other.x, was.y - other.y];
      const after = [now.x - other.x, now.y - other.y];
      const by = Math.hypot(before[0], before[1]) / Math.max(1, Math.hypot(after[0], after[1]));
      map.zoom(by, (now.x + other.x) / 2, (now.y + other.y) / 2);
      let angle = Math.atan2(after[1], after[0]) - Math.atan2(before[1], before[0]);
      if (angle > Math.PI) angle -= 2 * Math.PI;
      if (angle < -Math.PI) angle += 2 * Math.PI;
      const tilt = (now.y - was.y) * 0.0025;
      map.turnBy(-angle, tilt);
      apart *= by;
      round += angle + tilt;
      if (Math.abs(Math.log(apart)) > 0.2) hint.did("zoom");
      if (Math.abs(round) > 0.2) hint.did("turn");
    }
    down.set(e.pointerId, now);
  });
  const up = (e: PointerEvent) => {
    if (!down.delete(e.pointerId)) return;
    if (!down.size) canvas.classList.remove("dragging");
    // A finger wobbles more than a mouse, and two fingers never mean a press.
    const still = moved < (e.pointerType === "touch" ? 10 : 5);
    if (e.type === "pointerup" && still && fingers === 1 && !turning) press(e.clientX, e.clientY);
  };
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);

  let rolled = 0;
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (map.walker) return;
    land();
    const lines = e.deltaMode === 1 ? 16 : 1;
    // A pinch on a trackpad comes as a wheel with ctrl held, in much smaller steps.
    const by = clamp(e.deltaY * lines, -160, 160) * (e.ctrlKey ? 0.012 : 0.0016);
    map.zoom(Math.exp(by), e.clientX, e.clientY);
    rolled += Math.abs(by);
    if (rolled > 0.25) hint.did("zoom");
  }, { passive: false });
}

const MOVES = new Set(["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"]);
const TURNS = new Set(["q", "e", "r", "f"]);
const ZOOMS = new Set(["+", "=", "-"]);

export function keys(map: TheMap, hint: Hint, moves: () => void) {
  const held = new Set<string>();
  addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();
    if (map.walker) return held.clear();
    if (e.metaKey || e.ctrlKey || e.altKey || !(MOVES.has(k) || TURNS.has(k) || ZOOMS.has(k))) return;
    // What has a use for the key itself, such as a field, a slider or a choice, keeps it.
    if ((e.target as Element).closest?.("input, summary, [role=slider]")) return;
    land();
    held.add(k);
    if (MOVES.has(k)) moves();
    hint.did(MOVES.has(k) ? "move" : TURNS.has(k) ? "turn" : "zoom");
    e.preventDefault();
    if (held.size === 1 && !e.repeat) {
      last = performance.now();
      requestAnimationFrame(step);
    }
  });
  addEventListener("keyup", (e) => {
    held.delete(e.key.toLowerCase());
    // Shift let go before the plus leaves a key that never comes up.
    if (e.key === "Shift" || e.key === "+" || e.key === "=") for (const k of ["+", "="]) held.delete(k);
  });
  addEventListener("blur", () => held.clear());

  let last = 0;
  let going = 0;
  const step = (now: number) => {
    if (!held.size || now === going) return;
    going = now;
    const t = clamp(now - last, 0, 50) / 1000;
    last = now;
    const on = (...ks: string[]) => (ks.some((k) => held.has(k)) ? 1 : 0);
    const right = on("d", "arrowright") - on("a", "arrowleft");
    const ahead = on("w", "arrowup") - on("s", "arrowdown");
    if (right || ahead) map.slide(right * t * 0.9, ahead * t * 0.9);
    map.turnBy((on("e") - on("q")) * t * 1.6, (on("r") - on("f")) * t);
    const nearer = on("+", "=") - on("-");
    if (nearer) map.zoom(Math.exp(-nearer * t * 1.6));
    requestAnimationFrame(step);
  };
}
