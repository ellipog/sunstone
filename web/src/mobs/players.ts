// Players, which the server tells of a few times a second. Between two times they glide from one
// place to the next, a moment behind, so they walk evenly whatever the net does.
import { mix } from "../math";
import type { Stood } from "./index";

export interface Player {
  id: number;
  name: string;
  dimension: number;
  at: [number, number, number];
  turn: number;
  head: number;
  tilt: number;
  skin: string;
  pose: string;
  light?: number;
  /** Why others aren't told of them. Only staff are sent this, and players that have it. */
  hidden?: string[];
  /** Whether it's whoever is signed in. */
  you?: boolean;
}

interface Track {
  stood: Stood;
  /** Where it was told to be, and when. */
  from: Player;
  to: Player;
  fromAt: number;
  toAt: number;
  look: string;
}

/** Degrees from one way to another, the short way round. */
const short = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;

export class Players {
  /** Those in the dimension that's shown. */
  readonly all: Stood[] = [];
  private readonly tracks = new Map<number, Track>();
  private last = 0;
  /** Milliseconds from one time the server tells of them to the next, on average. */
  private every = 200;
  private stepped = 0;

  /** `wears` gives what someone is dressed in for the skin the server told of. */
  constructor(private readonly wears: (skin: string) => string = (skin) => skin) {}

  /** Where someone is now, and in which dimension, or `null` if they aren't there any more. */
  find(id: number): { dimension: number; at: [number, number, number]; pose: string } | null {
    const t = this.tracks.get(id);
    return t ? { dimension: t.to.dimension, at: t.stood.at, pose: t.to.pose } : null;
  }

  /** Whether anyone is within `reach` blocks of a place. */
  near(x: number, z: number, reach: number): boolean {
    for (const t of this.tracks.values()) if (Math.hypot(t.to.at[0] - x, t.to.at[2] - z) < reach) return true;
    return false;
  }

  /** What `/events` sends as `players`: everyone there is now. */
  take(players: Player[], now = performance.now()) {
    const here = new Set<number>();
    for (const p of players) {
      here.add(p.id);
      const t = this.tracks.get(p.id);
      const skin = this.wears(p.skin);
      const look = `${skin} ${p.pose} ${p.dimension} ${p.hidden?.length ?? 0}`;
      if (!t || t.look !== look || Math.hypot(p.at[0] - t.to.at[0], p.at[2] - t.to.at[2]) > 12) {
        this.tracks.set(p.id, { stood: stand({ ...p, skin }), from: p, to: p, fromAt: now, toAt: now, look });
        continue;
      }
      t.from = { ...t.to, at: [...t.stood.at], turn: t.stood.turn, head: t.stood.mob.head, tilt: t.stood.mob.tilt };
      t.fromAt = now;
      // A little longer to get there than the next one takes to come, so nobody stops in between.
      t.toAt = now + this.every * 1.25;
      t.to = p;
    }
    // One that comes late says little of how often they come, so it counts for little.
    if (this.last) this.every = mix(this.every, Math.min(1000, Math.max(50, now - this.last)), 0.1);
    this.last = now;
    for (const id of this.tracks.keys()) if (!here.has(id)) this.tracks.delete(id);
  }

  /** Moves everyone to where they are now. Says whether anyone who was in the last picture moves. */
  step(now: number, dimension: number): boolean {
    this.all.length = 0;
    let moving = false;
    const ticks = Math.min(20, Math.max(0.05, (now - this.stepped) / 50));
    for (const t of this.tracks.values()) {
      if (t.to.dimension !== dimension) continue;
      const share = t.toAt > t.fromAt ? Math.min(1, (now - t.fromAt) / (t.toAt - t.fromAt)) : 1;
      const { stood, from, to } = t;
      const before = [stood.at[0], stood.at[2]];
      for (let k = 0; k < 3; k++) stood.at[k] = mix(from.at[k], to.at[k], share);
      stood.turn = from.turn + short(from.turn, to.turn) * share;
      stood.mob.turn = stood.turn;
      stood.mob.head = from.head + short(from.head, to.head) * share;
      stood.mob.tilt = mix(from.tilt, to.tilt, share);
      if (to.light !== undefined) stood.mob.light = to.light;
      // The game swings legs by how far a tick takes them, four times over, and eases into it.
      const gone = Math.hypot(stood.at[0] - before[0], stood.at[2] - before[1]);
      const pace = Math.min(1, (gone / ticks) * 4);
      stood.speed += (pace - stood.speed) * Math.min(1, ticks * 0.4);
      if (stood.speed < 0.01) stood.speed = 0;
      stood.walked += stood.speed * ticks;
      if ((share < 1 || stood.speed > 0) && stood.seen) moving = true;
      this.all.push(stood);
    }
    this.stepped = now;
    return moving;
  }
}

function stand(p: Player): Stood {
  return {
    mob: { id: p.id, type: "player", at: [...p.at], turn: p.turn, head: p.head, tilt: p.tilt, baby: false, light: p.light, name: p.name, look: { skin: p.skin, pose: p.pose }, hidden: !!p.hidden?.length },
    at: [...p.at], turn: p.turn, phase: (p.id * 17) % 80, walked: 0, speed: 0, tried: -1, bones: -1, size: 0, off: 0, seen: true, faced: 0, lift: 0,
  };
}
