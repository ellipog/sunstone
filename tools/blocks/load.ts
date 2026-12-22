// What the block pages load: the tables the server makes ready, as the map itself does.
import { Blocks, tablesOf } from "../../web/src/ready";

export async function loadBlocks(): Promise<Blocks> {
  const world = await (await fetch("/world.json")).json();
  return new Blocks(tablesOf(await (await fetch(world.assets.blocks)).arrayBuffer()));
}

/** Tells tools/shot.calx that the page is ready for a script. */
export function open() {
  (window as unknown as Record<string, unknown>).sunstone = { tally: { ready: 1 }, view: { far: 0 } };
}
