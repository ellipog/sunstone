// Players, which the server tells of a few times a second: all there are each time.
import { type Glide, glide, onwards, Rhythm, standing, SWING } from "./glide";
import type { Stood } from "./index";
import type { Item } from "./things";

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
  /** What they hold and wear, by its place. Without it, that's what it was. */
  wears?: Record<string, Item>;
  /** How often they've swung an arm and been hurt since the server began to tell of them. */
  swing?: number;
  hurt?: number;
  dying?: boolean;
  /** Why others aren't told of them. Only staff are sent this, and players that have it. */
  hidden?: string[];
  /** Whether it's whoever is signed in. */
  you?: boolean;
}

interface Track extends Glide {
  told: Player;
  look: string;
  /** Until when they go on swinging: whoever mines doesn't stop between two blows. */
  busy: number;
}

export class Players {
  /** Those in the dimension that's shown. */
  readonly all: Stood[] = [];
  private readonly tracks = new Map<number, Track>();
  private readonly rhythm = new Rhythm(200);
  private stepped = 0;

  /** `wears` gives what someone is dressed in for the skin the server told of. */
  constructor(private readonly wears: (skin: string) => string = (skin) => skin) {}

  /** Where someone is now, and in which dimension, or `null` if they aren't there any more. */
  find(id: number): { dimension: number; at: [number, number, number]; pose: string } | null {
    const t = this.tracks.get(id);
    return t ? { dimension: t.told.dimension, at: t.stood.at, pose: t.told.pose } : null;
  }

  /** Whether anyone is within `reach` blocks of a place. */
  near(x: number, z: number, reach: number): boolean {
    for (const t of this.tracks.values()) if (Math.hypot(t.to.at[0] - x, t.to.at[2] - z) < reach) return true;
    return false;
  }

  /** What `/events` sends as `players`: everyone there is now. */
  take(players: Player[], now = performance.now()) {
    const here = new Set<number>();
    for (const told of players) {
      here.add(told.id);
      const t = this.tracks.get(told.id);
      const p = { ...told, skin: this.wears(told.skin), wears: told.wears ?? t?.told.wears };
      const look = JSON.stringify([p.skin, p.pose, p.wears, p.hidden?.length ?? 0]);
      if (!t || t.told.dimension !== p.dimension || Math.hypot(p.at[0] - t.to.at[0], p.at[2] - t.to.at[2]) > 12) {
        this.tracks.set(p.id, { ...standing(stand(p), now), told: p, look, busy: 0 });
        if (p.dying) this.tracks.get(p.id)!.stood.died = now;
        continue;
      }
      const { stood } = t;
      if (t.look !== look) {
        // They keep on what they had until the rest is ready to be drawn.
        const { turn, head, tilt } = stood.mob;
        stood.mob = { ...mobOf(p), turn, head, tilt };
        stood.changes = true;
        stood.tried = -1;
        t.look = look;
      }
      onwards(t, { at: p.at, turn: p.turn, head: p.head, tilt: p.tilt }, now, this.rhythm.every);
      if (p.light !== undefined) stood.mob.light = p.light;
      const blows = (p.swing ?? 0) - (t.told.swing ?? 0);
      if (blows > 0 && !(stood.swung !== undefined && now - stood.swung < SWING)) stood.swung = now;
      if (blows > 1) t.busy = now + this.rhythm.every * 1.25;
      if ((p.hurt ?? 0) > (t.told.hurt ?? 0)) stood.hurt = now;
      stood.died = p.dying ? (stood.died ?? now) : undefined;
      t.told = p;
    }
    this.rhythm.heard(now);
    for (const id of this.tracks.keys()) if (!here.has(id)) this.tracks.delete(id);
  }

  /** Moves everyone to where they are now. Says whether anyone who was in the last picture moves. */
  step(now: number, dimension: number): boolean {
    this.all.length = 0;
    let moving = false;
    const ticks = Math.min(20, Math.max(0.05, (now - this.stepped) / 50));
    for (const t of this.tracks.values()) {
      if (t.told.dimension !== dimension) continue;
      const { stood } = t;
      if (now < t.busy && stood.swung !== undefined && now - stood.swung >= SWING) stood.swung = now;
      if (glide(t, now, ticks) && stood.seen) moving = true;
      this.all.push(stood);
    }
    this.stepped = now;
    return moving;
  }
}

function mobOf(p: Player): Stood["mob"] {
  return { id: p.id, type: "player", at: [...p.at], turn: p.turn, head: p.head, tilt: p.tilt, baby: false, light: p.light, name: p.name, look: { skin: p.skin, pose: p.pose, wears: p.wears }, hidden: !!p.hidden?.length };
}

function stand(p: Player): Stood {
  return { mob: mobOf(p), at: [...p.at], turn: p.turn, phase: (p.id * 17) % 80, walked: 0, speed: 0, tried: -1, bones: -1, size: 0, off: 0, seen: true, faced: 0, lift: 0 };
}
