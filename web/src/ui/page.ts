// Small things every part of the page uses, and what the map will have once the other parts land.
import type { SunMap, View } from "../map";

export const DEGREE = Math.PI / 180;

export const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;

const still = matchMedia("(prefers-reduced-motion: reduce)");
/** Whether the person asked for less motion. It can change while the page is open. */
export const calm = () => still.matches;

/** Remembered in this browser, where it lets us. */
export const kept = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(`sunstone.${key}`);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(`sunstone.${key}`, value);
    } catch {
      // A private window may refuse. It's only a convenience.
    }
  },
};

/** Puts text on the clipboard. Says whether that went. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Pages without HTTPS, as most servers' are, only have the old way: what's marked in a field is copied.
  }
  const had = document.activeElement as HTMLElement | null;
  const field = document.createElement("textarea");
  field.value = text;
  field.readOnly = true;
  field.className = "unseen";
  document.body.append(field);
  field.select();
  let went = false;
  try {
    went = document.execCommand("copy");
  } catch {
    // Then not at all.
  }
  field.remove();
  had?.focus({ preventScroll: true });
  return went;
}

export interface Dimension {
  id: string;
  name: string;
  sky: boolean;
  regions: [number, number][];
}

export type Quality = "low" | "medium" | "high";
export const QUALITIES: Quality[] = ["low", "medium", "high"];

/** What docs/contract.md promises of the map and may not be there yet. */
interface Later {
  dimension: number;
  enter(dimension: number): void;
  refresh(tiles: [number, number][], regions: [number, number][]): void;
  quality: Quality;
}
export type TheMap = SunMap & Partial<Later>;

/** The world's dimensions, or only the Overworld from a server that doesn't tell. */
export function dimensions(map: TheMap): Dimension[] {
  const told = (map.world as { dimensions?: Dimension[] }).dimensions;
  return told?.length ? told : [{ id: "minecraft:overworld", name: "Overworld", sky: true, regions: map.world.regions }];
}

export const dimensionNow = (map: TheMap): Dimension => dimensions(map)[map.dimension ?? 0] ?? dimensions(map)[0];

export const OVERWORLD = "minecraft:overworld";

/** The view a world opens with. */
export const HOME = { far: 190, turn: -0.62, tilt: 0.62 } satisfies Partial<View>;
