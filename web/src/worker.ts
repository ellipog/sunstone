// Fetches tiles and meshes them, off the page's own thread. It starts before the page knows what
// blocks look like, so tiles are on their way by the time it's told.
import { Mesher, readTile } from "./mesh";
import { Blocks } from "./ready";

/**
 * What blocks look like, as `tablesOf` gives it, or a tile to fetch: `path` is where from, or level 0
 * of the Overworld when it isn't given, and `level` how coarse it is.
 */
export type ToWorker = { tables: ArrayBuffer } | { id: number; x: number; z: number; path?: string; level?: number } | { stop: number };

/** What a tile took: milliseconds on the server, waiting for its bytes, and turning into faces. */
export interface Took {
  server: number;
  fetch: number;
  mesh: number;
  sent: number;
}

export interface FromWorker {
  id: number;
  /** The tile's bytes as they came, or nothing where the world has no chunks or the tile failed. */
  tile?: ArrayBuffer;
  /** Its faces for the graphics card. See faces/layout.ts. */
  faces?: ArrayBuffer;
  starts?: Uint32Array;
  low?: number;
  top?: number;
  took?: Took;
  failed?: string;
}

const scope = self as unknown as { postMessage(m: FromWorker, move?: Transferable[]): void; onmessage: ((e: MessageEvent<ToWorker>) => void) | null };
let told: (m: Mesher) => void;
const ready = new Promise<Mesher>((done) => (told = done));
const flying = new Map<number, AbortController>();

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((done, stop) => {
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      stop(signal.reason);
    }, { once: true });
  });
}

scope.onmessage = async ({ data }) => {
  if ("tables" in data) {
    told(new Mesher(new Blocks(data.tables)));
    return;
  }
  if ("stop" in data) {
    flying.get(data.stop)?.abort();
    return;
  }
  const { id, x, z, level = 0, path = `/tile/${x}/${z}` } = data;
  const abort = new AbortController();
  flying.set(id, abort);
  try {
    const start = performance.now();
    let res = await fetch(path, { signal: abort.signal });
    // The game is halfway through saving a chunk of it, so it's whole again in a moment.
    for (let tries = 0; res.status === 503 && tries < 8; tries++) {
      await pause(Math.min(5, Number(res.headers.get("retry-after")) || 1) * 1000, abort.signal);
      res = await fetch(path, { signal: abort.signal });
    }
    if (res.status === 204) {
      scope.postMessage({ id });
      return;
    }
    if (!res.ok) throw new Error(`the server answered ${res.status}`);
    const buffer = await res.arrayBuffer();
    const got = performance.now();
    const mesher = await ready;
    if (abort.signal.aborted) return;
    const begun = performance.now();
    const tile = readTile(buffer);
    const made = mesher.mesh(tile, x, z, level);
    // The time in the server's queue isn't work, and depends on how much this page asked for at once.
    const steps = (res.headers.get("server-timing") ?? "").split(", ").filter((p) => !p.startsWith("wait"));
    const server = steps.reduce((n, p) => n + Number(p.split("dur=")[1] ?? 0), 0);
    const took: Took = { server, fetch: got - start, mesh: performance.now() - begun, sent: Number(res.headers.get("content-length") ?? buffer.byteLength) };
    scope.postMessage({ id, tile: buffer, ...made, took }, [buffer, made.faces, made.starts.buffer as ArrayBuffer]);
  } catch (e) {
    if (!abort.signal.aborted) scope.postMessage({ id, failed: e instanceof Error ? e.message : String(e) });
  } finally {
    flying.delete(id);
  }
};
