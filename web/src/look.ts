// Files the server bundles with the game's pictures in them, and what the numbers for block states mean.

export type Json = any;

export interface TextureFile {
  name: string;
  meta: Json | null;
  png: Uint8Array;
}

export interface Look {
  states: Record<string, Json>;
  models: Record<string, Json>;
  biomes: Record<string, Json>;
  textures: TextureFile[];
}

/** How a texture's pixels let light through, which says what pass its faces are drawn in. */
export const OPAQUE = 0;
export const CUTOUT = 1;
export const TRANSLUCENT = 2;

export function readLook(buffer: ArrayBuffer): Look {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const utf8 = new TextDecoder();
  let at = 0;
  const part = () => {
    const length = view.getUint32(at, true);
    at += 4;
    const slice = bytes.subarray(at, at + length);
    at += length;
    return slice;
  };
  const json = JSON.parse(utf8.decode(part()));
  const count = view.getUint32(at, true);
  at += 4;
  const textures: TextureFile[] = [];
  for (let i = 0; i < count; i++) {
    const name = utf8.decode(part());
    const meta = part();
    textures.push({ name, meta: meta.length ? JSON.parse(utf8.decode(meta)) : null, png: part() });
  }
  return { ...json, textures };
}

export interface State {
  name: string;
  props: Record<string, string>;
}

export const AIR = 1;
export const FLUID = 2;
export const SOLID = 4;

/** `minecraft:oak_leaves` as people read it: Oak leaves. */
export function plainName(id: string): string {
  const words = id.slice(id.indexOf(":") + 1).replace(/[_/]/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
