// How those the server tells of a few times a second get from one place to the next. They glide there, a moment behind,
// so they walk evenly whatever the net does, and their legs go as fast as the game's would.
import { mix } from "../math";
import type { Stood } from "./index";

/** A place, and the way someone there faces. */
export interface Spot {
  at: [number, number, number];
  turn: number;
  head: number;
  tilt: number;
}

export interface Glide {
  stood: Stood;
  from: Spot;
  to: Spot;
  fromAt: number;
  toAt: number;
}

/** How long the game takes to swing an arm, and how long what's been hit is red, in milliseconds. */
export const SWING = 300;
export const RED = 500;
/** How long something that has died takes to fall over. */
export const FALL = 625;

/** Degrees from one way to another, the short way round. */
export const short = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;

/** How often the server tells of them, in milliseconds. One that comes late says little of that, so it counts for little. */
export class Rhythm {
  private last = 0;
  constructor(public every: number) {}

  heard(now: number) {
    const gap = now - this.last;
    // Nothing is sent while nobody moves, which says nothing of how often it comes otherwise.
    if (this.last && gap < 1000) this.every = mix(this.every, Math.max(50, gap), 0.1);
    this.last = now;
  }
}

/** One that stands where it was told to be. */
export function standing(stood: Stood, now: number): Glide {
  const spot: Spot = { at: [...stood.at], turn: stood.turn, head: stood.mob.head, tilt: stood.mob.tilt };
  return { stood, from: spot, to: spot, fromAt: now, toAt: now };
}

/** Sends one on to where it's told to be now. */
export function onwards(g: Glide, to: Spot, now: number, every: number) {
  const { stood } = g;
  g.from = { at: [...stood.at], turn: stood.mob.turn, head: stood.mob.head, tilt: stood.mob.tilt };
  g.to = to;
  g.fromAt = now;
  // A little longer to get there than the next one takes to come, so nobody stops in between.
  g.toAt = now + every * 1.25;
}

/** Moves one to where it is now, `ticks` after the last time. Says whether there's anything of it to see. */
export function glide(g: Glide, now: number, ticks: number): boolean {
  const share = g.toAt > g.fromAt ? Math.min(1, (now - g.fromAt) / (g.toAt - g.fromAt)) : 1;
  const { stood, from, to } = g;
  const { mob } = stood;
  const [x, , z] = stood.at;
  for (let k = 0; k < 3; k++) stood.at[k] = mix(from.at[k], to.at[k], share);
  mob.turn = from.turn + short(from.turn, to.turn) * share;
  mob.head = from.head + short(from.head, to.head) * share;
  mob.tilt = mix(from.tilt, to.tilt, share);
  const swings = stood.swung !== undefined && now - stood.swung < SWING;
  // The game swings legs by how far a tick takes them, four times over, and eases into it. The young take three steps for one.
  const [dx, dz] = [(stood.at[0] - x) / ticks, (stood.at[2] - z) / ticks];
  const sits = mob.look?.rides || mob.look?.pose === "sitting";
  const pace = sits ? 0 : Math.min(1, Math.hypot(dx, dz) * 4);
  stood.speed += (pace - stood.speed) * Math.min(1, ticks * 0.4);
  if (stood.speed < 0.01) stood.speed = 0;
  stood.walked += stood.speed * ticks * (mob.baby ? 3 : 1);
  stood.turn = mob.type === "player" ? bodyOf(stood, dx, dz, swings, ticks) : mob.turn;
  return share < 1 || stood.speed > 0 || swings || Math.abs(short(stood.turn, mob.head)) > 50.5 || isRecent(stood.hurt, now, RED) || isRecent(stood.died, now, FALL);
}

// A little longer than it lasts, so that there's a picture without it at the end.
const isRecent = (at: number | undefined, now: number, long: number) => at !== undefined && now - at < long + 60;

/** The way a player's body faces, which the game leaves to whoever looks: it goes the way they walk, and after the head. */
function bodyOf(s: Stood, dx: number, dz: number, swings: boolean, ticks: number): number {
  const { head } = s.mob;
  let to = s.turn;
  if (dx * dx + dz * dz > 0.0025) {
    const way = (Math.atan2(dz, dx) * 180) / Math.PI - 90;
    const off = Math.abs(short(head, way));
    // Someone who walks backwards doesn't turn round for it.
    to = off > 95 ? way - 180 : way;
  }
  if (swings) to = head;
  let body = s.turn + short(s.turn, to) * (1 - 0.7 ** ticks);
  const behind = short(body, head);
  if (Math.abs(behind) > 50) body += behind - Math.sign(behind) * 50;
  return body;
}
