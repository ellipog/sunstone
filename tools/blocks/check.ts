// A page that checks every block state's look, for tools/blocks/check.html. It leaves what it found in
// `report()`, `hashes()` and `biomes()`, which tools/shot.calx can call. How the faces turn out is
// same.ts's, and how long they take bench.ts's.
import { AIR } from "../../web/src/look";
import { pick, shift } from "../../web/src/mesh";
import { readTile } from "../../web/src/tile";
import { loadBlocks, open } from "./load";

const page = window as unknown as Record<string, unknown>;

async function begin() {
  const blocks = await loadBlocks();

  // Blocks with a state that has no quads at all, and quads that are far out of place or have no texture.
  page.report = () => {
    const empty = new Map<string, number>();
    const wrong = new Map<string, number>();
    const names = new Set<string>();
    const layers = new Set<number>();
    let most = 0;
    let worst = "";
    for (let id = 0; id < blocks.flags.length; id++) {
      const { name, props } = blocks.get(id);
      names.add(name);
      const baked = blocks.bake(id);
      if (!(blocks.flags[id] & AIR) && baked.some((q) => q.length === 0)) empty.set(name, (empty.get(name) ?? 0) + 1);
      for (const quads of baked) {
        if (quads.length > most) {
          most = quads.length;
          worst = `${name} ${JSON.stringify(props)}`;
        }
        for (const q of quads) {
          layers.add(q.layer);
          const bad = q.layer < 0 || [...q.at].some((v) => !Number.isFinite(v) || v < -2 || v > 3) || [...q.uv].some((v) => !Number.isFinite(v) || v < 0 || v > 31.9);
          if (bad) wrong.set(name, (wrong.get(name) ?? 0) + 1);
        }
      }
    }
    return JSON.stringify({ blocks: names.size, states: blocks.flags.length, texturesUsed: layers.size, empty: Object.fromEntries(empty), wrong: Object.fromEntries(wrong), most: `${most} quads: ${worst}` }, null, 1);
  };

  // How often the mesher's position hash differs from the same sum in 64-bit numbers.
  page.hashes = () => {
    let wrong = 0;
    const random = (most: number) => Math.floor((Math.random() * 2 - 1) * most);
    for (let i = 0; i < 40000; i++) {
      const [x, y, z, n] = [random(3e7), random(320), random(3e7), 2 + (i % 15)];
      const seed = (h: number) => {
        const l = BigInt.asIntN(64, BigInt(Math.imul(x, 3129871)) ^ BigInt.asIntN(64, BigInt(z) * 116129781n) ^ BigInt(h));
        return BigInt.asIntN(64, l * l * 42317861n + l * 11n) >> 16n;
      };
      const s = (((seed(y) ^ 0x5deece66dn) & 0xffffffffffffn) * 0x5deece66dn + 11n) & 0xffffffffffffn;
      const bits = s >> 17n;
      const want = (n & (n - 1)) === 0 ? Number((bits * BigInt(n)) >> 31n) : Number(bits % BigInt(n));
      if (pick(x, y, z, n) !== want || shift(x, z) !== Number(seed(0) & 0xfffn)) wrong++;
    }
    return `${wrong} of 40000 places differ`;
  };

  // The biomes the tiles of a square around 0, 0 name, and how many of their places each has.
  page.biomes = async (level = 1, reach = 2) => {
    const out: string[] = [];
    for (let z = -reach; z < reach; z++) {
      for (let x = -reach; x < reach; x++) {
        const res = await fetch(level ? `/tile/0/${level}/${x}/${z}` : `/tile/0/${x}/${z}`);
        if (res.status !== 200) continue;
        const tile = readTile(await res.arrayBuffer());
        const counts = tile.biomeNames.map((n, i) => `${n.split(":")[1]} ${tile.biomes.filter((b) => b === i).length}`);
        out.push(`${x},${z}: ${counts.join(", ")}`);
      }
    }
    return out.join("\n");
  };
  open();
}

void begin();
