// Going somewhere in one smooth curve: up, across and down, as far up as the way is long.
// The path is van Wijk and Nuij's, "Smooth and efficient zooming and panning".
import { FARTHEST, type View } from "../map";
import { clamp, mix } from "../math";
import { calm, type TheMap } from "./page";

let flight = 0;
let under = false;

/** Whether the view is on its way somewhere by itself. */
export const isFlying = () => under;

/** Stops a flight where it is, as when someone takes hold of the map. */
export function land() {
  flight++;
  under = false;
}

/** Flies to a view. `done` is called once it's there, and not if it was stopped on the way. */
export function fly(map: TheMap, to: Partial<View>, ease: "both" | "out" = "both", done?: () => void) {
  const mine = ++flight;
  under = false;
  // What isn't told stays with whoever else moves the view, such as someone it goes along with.
  const goes = to.x !== undefined || to.z !== undefined;
  const from = { ...map.view };
  const end = { ...from, ...to };
  // The short way round.
  const around = Math.PI * 2;
  const turn = ((((end.turn - from.turn) % around) + around * 1.5) % around) - Math.PI;
  if (calm()) {
    map.jump({ ...to });
    done?.();
    return;
  }

  const away = Math.hypot(end.x - from.x, end.z - from.z);
  const path = curve(from.far, end.far, away);
  const spin = Math.max(Math.abs(turn), Math.abs(end.tilt - from.tilt));
  const ms = clamp(260 + Math.max(path.length * 420, spin * 330), 300, 2400);
  let began = 0;
  under = true;
  const step = (now: number) => {
    if (mine !== flight) return;
    began ||= now;
    const t = clamp((now - began) / ms, 0, 1);
    const k = ease === "out" ? 1 - (1 - t) ** 3 : t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
    const [far, gone] = path.at(k);
    map.jump({
      ...(goes ? { x: mix(from.x, end.x, gone), z: mix(from.z, end.z, gone) } : {}),
      far: Math.min(far, FARTHEST),
      turn: from.turn + turn * k,
      tilt: mix(from.tilt, end.tilt, k),
    });
    if (t < 1) requestAnimationFrame(step);
    else {
      under = false;
      done?.();
    }
  };
  requestAnimationFrame(step);
}

/** How far off to be, and which share of the way is behind, at each share of the flight. */
function curve(w0: number, w1: number, u1: number): { length: number; at: (k: number) => [number, number] } {
  const rho = 1.3;
  if (u1 < Math.min(w0, w1) * 0.02) {
    const s = Math.log(w1 / w0);
    return { length: Math.abs(s) / rho, at: (k) => [w0 * Math.exp(s * k), k] };
  }
  const r = (w: number, sign: number) => {
    const b = (w1 * w1 - w0 * w0 + sign * rho ** 4 * u1 * u1) / (2 * w * rho * rho * u1);
    return Math.log(Math.sqrt(b * b + 1) - b);
  };
  const r0 = r(w0, 1);
  const length = (r(w1, -1) - r0) / rho;
  return {
    length,
    at: (k) => {
      const s = rho * length * k + r0;
      const u = (w0 / (rho * rho)) * (Math.cosh(r0) * Math.tanh(s) - Math.sinh(r0));
      return [(w0 * Math.cosh(r0)) / Math.cosh(s), clamp(u / u1, 0, 1)];
    },
  };
}
