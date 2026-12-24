// How things are held: a model's own word for it, or that of the ones it's made from. From web/: bun test
import { expect, test } from "bun:test";
import { Models } from "../src/models";
import type { Sheet } from "../src/mobs/sheet";
import { type Blocks, Things } from "../src/mobs/things";

// The parts of the game's own files that this is about.
const side = { texture: "#all" };
const cube = [{ from: [0, 0, 0], to: [16, 16, 16], faces: { down: side, up: side, north: side, south: side, west: side, east: side } }];
const models = {
  "minecraft:block/block": { display: { thirdperson_righthand: { rotation: [75, 45, 0], translation: [0, 2.5, 0], scale: [0.375, 0.375, 0.375] } } },
  "minecraft:block/cube": { parent: "block/block", elements: cube },
  "minecraft:block/bricks": { parent: "minecraft:block/cube", textures: { all: "minecraft:block/bricks" } },
};
const itemModels = {
  "minecraft:item/generated": { parent: "builtin/generated", display: { thirdperson_righthand: { translation: [0, 3, 1], scale: [0.55, 0.55, 0.55] } } },
  "minecraft:item/handheld": { parent: "item/generated", display: { thirdperson_righthand: { rotation: [0, -90, 55], translation: [0, 4, 0.5], scale: [0.85, 0.85, 0.85] }, thirdperson_lefthand: { rotation: [0, 90, -55], translation: [0, 4, 0.5], scale: [0.85, 0.85, 0.85] } } },
  "minecraft:item/iron_sword": { parent: "minecraft:item/handheld", textures: { layer0: "minecraft:item/iron_sword" } },
  "minecraft:item/apple": { parent: "minecraft:item/generated", textures: { layer0: "minecraft:item/apple" } },
  // A flat item's child with a shape of its own isn't cut from a picture.
  "minecraft:item/odd": { parent: "minecraft:item/generated", textures: { all: "minecraft:block/bricks", layer0: "minecraft:item/apple" }, elements: cube },
};
const is = (model: string) => ({ model: { type: "minecraft:model", model } });
const items = { "minecraft:bricks": is("minecraft:block/bricks"), "minecraft:iron_sword": is("minecraft:item/iron_sword"), "minecraft:apple": is("minecraft:item/apple"), "minecraft:odd": is("minecraft:item/odd") };

const look = { models: { ...models }, states: {}, biomes: {}, textures: [] };
const dot = { data: new Uint8ClampedArray([255, 255, 255, 255]), wide: 1, high: 1 };
const sheet = { names: ["minecraft:item/iron_sword", "minecraft:item/apple"], picture: () => dot, spot: () => ({ u: 0, v: 0, w: 1, h: 1 }) } as unknown as Sheet;
const blocks = { look, models: new Models(look, ["minecraft:block/bricks"], [0]), states: { biome: () => ({ grass: [0, 0, 0] }) } } as unknown as Blocks;
const things = new Things(blocks, sheet);
things.take(items, itemModels);

/** How long each side of a block's worth of it is, and where its middle is, in blocks from the hand. */
const held = (id: string, how: string) => {
  const [thing] = things.item({ id: `minecraft:${id}` }, how)!;
  const m = thing.place!;
  const at = (x: number, y: number, z: number) => [0, 1, 2].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]);
  return { sides: [0, 4, 8].map((c) => Math.hypot(m[c], m[c + 1], m[c + 2])), middle: at(0.5, 0.5, 0.5), east: at(1, 0.5, 0.5).map((v, k) => v - at(0.5, 0.5, 0.5)[k]) };
};
const near = (a: number[], b: number[]) => a.forEach((v, k) => expect(v).toBeCloseTo(b[k], 4));

test("a block is as small in a hand as `block/block` says, though its shape is said before that", () => {
  const { sides, middle } = held("bricks", "thirdperson_righthand");
  near(sides, [0.375, 0.375, 0.375]);
  near(middle, [0, 2.5 / 16, 0]);
});

test("a flat item and one with a handle go by the nearest that says it", () => {
  near(held("apple", "thirdperson_righthand").sides, [0.55, 0.55, 0.55]);
  near(held("iron_sword", "thirdperson_righthand").sides, [0.85, 0.85, 0.85]);
  near(held("iron_sword", "thirdperson_righthand").middle, [0, 4 / 16, 0.5 / 16]);
});

test("the left hand is the right one's mirror", () => {
  for (const id of ["bricks", "apple"]) {
    const [right, left] = [held(id, "thirdperson_righthand"), held(id, "thirdperson_lefthand")];
    near(left.sides, right.sides);
    near(left.middle, [-right.middle[0], right.middle[1], right.middle[2]]);
    near(left.east, [right.east[0], -right.east[1], -right.east[2]]);
  }
});

test("one with a shape of its own is drawn with that, whatever it comes from", () => {
  const [thing] = things.item({ id: "minecraft:odd" }, "thirdperson_righthand")!;
  expect(thing.key).toContain("model");
  near(held("odd", "thirdperson_righthand").sides, [0.55, 0.55, 0.55]);
});
