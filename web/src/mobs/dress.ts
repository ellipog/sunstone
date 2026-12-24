// What each mob is drawn with: its models and textures, and what its variant, colour, clothes and
// gear change. The server found the plain ones by running the game's own renderers, so only what
// a mob's own look adds to that is here.
import type { Json } from "../look";
import { clamp, type Mat4 } from "../math";
import { chain, type Draw, fromQuaternion, grow, identity, type Mob, move, own, type Shapes, turnX, turnY, turnZ, USUAL } from "./shapes";
import type { Sheet } from "./sheet";
import { type Item, type Rgb, rgb, spaced, type Thing, type Things } from "./things";

/** Cut out, seen through, shining by itself, or adding its light to what's behind it. */
export type How = "cut" | "clear" | "glow" | "swirl";

export interface Piece {
  /** A model of the game's by its layer, or a thing. */
  layer?: string;
  thing?: Thing;
  texture: string;
  tint?: Rgb;
  how: How;
  /** Where it goes: from the mob's feet, or from the part it's on. */
  place: Mat4;
  /** The part of another piece it's fixed to, such as a hand. */
  on?: { piece: number; part: string };
  /** Whether it's lit the same from every side, as text is. */
  flat?: boolean;
  /** Whether it's something that's held or worn, which doesn't go red with whoever is hurt. */
  gear?: boolean;
}

/** A sheet of text that stands in the world. */
export interface Sign {
  runs: [string, string, boolean][];
  place: Mat4;
  width: number;
  back: number;
  solid: number;
  shadow: boolean;
  align: string;
}

export interface Outfit {
  pieces: Piece[];
  as?: string;
  turns?: Record<string, number[]>;
  hidden?: Set<string>;
  moved?: [string, number, number][];
  /** Which way it's turned to the one looking: about its foot, or up and down too. */
  faces?: string;
  sign?: Sign;
  /** The way it faces, in place of the mob's own. */
  turn?: number;
  /** Whether it goes up and down and round, as an item on the ground does. */
  floats?: boolean;
  /** Its light, in place of the light where it stands. */
  bright?: number;
}

const DYES: Record<string, number> = {
  white: 0xf9fffe, orange: 0xf9801d, magenta: 0xc74ebd, light_blue: 0x3ab3da, yellow: 0xfed83d, lime: 0x80c71f, pink: 0xf38baa, gray: 0x474f52,
  light_gray: 0x9d9d97, cyan: 0x169c9c, purple: 0x8932b8, blue: 0x3c44aa, brown: 0x835432, green: 0x5e7c16, red: 0xb02e26, black: 0x1d1d21,
};
const COLOURS = Object.keys(DYES);
const dye = (n: number): Rgb => rgb(DYES[COLOURS[n] ?? "white"]);
/** A sheep's wool is a quarter darker than its dye, and white isn't quite white. */
const wool = (n: number): Rgb => (n === 0 ? rgb(0xe6e6e6) : (dye(n).map((v) => v * 0.75) as Rgb));

const AXOLOTLS = ["lucy", "wild", "gold", "cyan", "blue"];
const PARROTS = ["red_blue", "blue", "green", "yellow_blue", "grey"];
const RABBITS = ["brown", "white", "black", "white_splotched", "gold", "salt"];
const LLAMAS = ["creamy", "white", "brown", "gray"];
const HORSES = ["white", "creamy", "chestnut", "brown", "black", "gray", "darkbrown"];
const MARKINGS = ["", "white", "whitefield", "whitedots", "blackdots"];
const LEVELS = ["stone", "iron", "gold", "emerald", "diamond"];
const LEATHER = 0xa06540;
const SHINING = new Set(["blaze", "allay", "vex", "glow_squid", "magma_cube", "wither", "shulker_bullet", "end_crystal"]);

const plain = (id: string) => id.slice(id.indexOf(":") + 1);
const entity = (path: string) => `minecraft:entity/${path}`;
const main = (name: string) => `minecraft:${name}#main`;
/** The game's flip from its models' space to the world's, for a mob that faces south. */
const FLIP: Mat4 = grow(1, -1, -1);
const FEET: Mat4 = move(0, -1.501, 0);
const sized = (by: number) => chain(FLIP, grow(by), FEET);

function howOf(name: string): How {
  if (name === "eyes" || name === "entityTranslucentEmissive" || name === "breezeEyes") return "glow";
  return name === "breezeWind" ? "clear" : "cut";
}

/** Gives a mob its pieces. `null` when it's nothing that's drawn, and `undefined` while a picture is on its way. */
export function dress(mob: Mob, shapes: Shapes, sheet: Sheet, things: Things, kinds: Record<string, Json>): Outfit | null | undefined {
  const look = mob.look ?? {};
  const kind = plain(mob.type);
  const baby = mob.baby;
  const small = baby ? "_baby" : "";
  const known = own(shapes.mobs, mob.type);
  const out: Outfit = { pieces: [] };
  const { pieces } = out;

  const wear = (layer: string, texture: string, how: How = "cut", tint?: Rgb, place: Mat4 = USUAL) => {
    if (own(shapes.layers, layer)) pieces.push({ layer, texture, how, tint, place });
  };
  const usual = (draws: Draw[]) => {
    // One whose texture couldn't be told is given it below, or isn't drawn.
    for (const d of draws) if (d.texture || kind === "shulker") pieces.push({ layer: d.layer, texture: d.texture, how: howOf(d.how), place: d.place ? new Float32Array(d.place) : USUAL });
  };
  const repaint = (texture: string, from = 0) => {
    if (pieces[from]) pieces[from].texture = entity(texture);
  };
  const variant = (registry: string): Json => own(kinds, `${registry}/${spaced(String(look.variant ?? ""))}`) ?? kinds[`${registry}/minecraft:temperate`];
  let waiting = false;
  /** Puts things where they go, by a part or by the feet. */
  const put = (made: Thing[] | undefined, place: Mat4, on?: { piece: number; part: string }) => {
    if (!made) {
      waiting = true;
      return;
    }
    for (const t of made) pieces.push({ thing: t, texture: "", tint: t.tint, how: t.clear ? "clear" : "cut", place: t.place ? chain(place, t.place) : place, on });
  };
  /** Puts an item there, which may be a thing, or one of the game's own models, such as a shield. */
  const show: Show = (item, how, place, on) => {
    put(things.item(item, how), place, on);
    for (const s of things.special(item, how)) {
      for (const p of byCode(s.kind, s.spec, item)) if (own(shapes.layers, p.layer)) pieces.push({ ...p, how: p.how ?? "cut", place: chain(place, s.place), on });
    }
  };

  if (known) usual((baby && known.baby) || known.draws);

  switch (kind) {
    case "cow":
    case "pig":
    case "chicken": {
      const v = variant(`${kind}_variant`);
      const model = v?.model && v.model !== "normal" ? `${v.model}_` : "";
      const layer = [`${model}${kind}${small}`, `${kind}${small}`].map(main).find((l) => shapes.layers[l]);
      if (v && layer) wear(layer, (baby && v.baby_asset_id) || v.asset_id);
      break;
    }
    case "frog": {
      const v = variant("frog_variant");
      if (v && pieces[0]) pieces[0].texture = v.asset_id;
      if (look.wet) out.as = "swim";
      break;
    }
    case "cat": {
      const v = kinds[`cat_variant/${spaced(String(look.variant ?? "tabby"))}`];
      if (v && pieces[0]) pieces[0].texture = (baby && v.baby_asset_id) || v.asset_id;
      if (look.tame) wear(`minecraft:cat${small}#collar`, entity(`cat/cat_collar${small}`), "cut", dye(look.collar ?? 14));
      break;
    }
    case "wolf": {
      const v = kinds[`wolf_variant/${spaced(String(look.variant ?? "pale"))}`];
      const coats = (baby && v?.baby_assets) || v?.assets;
      if (coats && pieces[0]) pieces[0].texture = look.tame ? coats.tame : coats.wild;
      if (look.tame) wear(main(`wolf${small}`), entity(`wolf/wolf_collar${small}`), "cut", dye(look.collar ?? 14));
      if (look.wears?.body) wear(main("wolf_armor"), entity("equipment/wolf_body/armadillo_scute"));
      break;
    }
    case "zombie_nautilus": {
      const v = variant("zombie_nautilus_variant");
      if (v) wear(main(v.model === "warm" ? "zombie_nautilus_coral" : "zombie_nautilus"), v.asset_id);
      break;
    }
    case "sheep": {
      const colour = look.colour ?? 0;
      pieces.length = Math.min(pieces.length, 1);
      if (colour !== 0 && !baby) wear("minecraft:sheep#wool_undercoat", entity("sheep/sheep_wool_undercoat"), "cut", wool(colour));
      if (!look.shorn) wear(`minecraft:sheep${small}#wool`, entity(`sheep/sheep_wool${small}`), "cut", wool(colour));
      break;
    }
    case "mooshroom": {
      const brown = look.variant === "brown";
      repaint(`cow/mooshroom_${brown ? "brown" : "red"}${small}`);
      if (!baby) {
        const cap = things.block(brown ? "brown_mushroom" : "red_mushroom");
        const set = chain(grow(-1, -1, 1), move(-0.5, -0.5, -0.5));
        put(cap, chain(USUAL, move(0.2, -0.35, 0.5), turnY(-48), set));
        put(cap, chain(USUAL, move(0.2, -0.35, 0.5), turnY(42), move(0.1, 0, -0.6), turnY(-48), set));
        put(cap, chain(move(0, -0.7, -0.2), turnY(-78), set), { piece: 0, part: "head" });
      }
      break;
    }
    case "piglin_brute": repaint("piglin/piglin_brute"); break;
    case "evoker":
    case "vindicator":
    case "illusioner": out.as = "crossed"; break;
    case "axolotl": repaint(`axolotl/axolotl_${AXOLOTLS[look.variant ?? 0] ?? "lucy"}${small}`); break;
    case "parrot": repaint(`parrot/parrot_${PARROTS[look.variant ?? 0] ?? "red_blue"}`); break;
    case "rabbit": repaint(`rabbit/rabbit_${look.variant === 99 ? "caerbannog" : (RABBITS[look.variant ?? 0] ?? "brown")}${small}`); break;
    case "llama":
    case "trader_llama": {
      repaint(`llama/llama_${LLAMAS[look.variant ?? 0] ?? "creamy"}${small}`);
      const rug = look.wears?.body?.id;
      const decor = rug ? plain(rug).replace("_carpet", "") : kind === "trader_llama" ? `trader_llama${small}` : "";
      if (decor) wear(`minecraft:llama${small}#decor`, entity(`equipment/llama_body/${decor}`));
      break;
    }
    case "horse": {
      const v = look.variant ?? 0;
      repaint(`horse/horse_${HORSES[v & 255] ?? "white"}${small}`);
      const mark = MARKINGS[(v >> 8) & 255];
      if (mark && pieces[0]) wear(pieces[0].layer!, entity(`horse/horse_markings_${mark}${small}`));
      break;
    }
    case "fox": repaint(`fox/fox${look.variant === "snow" ? "_snow" : ""}${look.sleeps ? "_sleep" : ""}${small}`); break;
    case "panda": {
      const gene = look.variant && look.variant !== "normal" ? look.variant : "";
      repaint(`panda/${baby ? `${gene ? `${gene}_` : ""}panda_baby` : `panda${gene ? `_${gene}` : ""}`}`);
      break;
    }
    case "bee":
      repaint(`bee/bee${look.nectar ? "_nectar" : ""}${small}`);
      if (look.stung) out.hidden = new Set(["stinger"]);
      break;
    case "goat":
      out.hidden = new Set([...(look.left_horn === false ? ["left_horn"] : []), ...(look.right_horn === false ? ["right_horn"] : [])]);
      break;
    case "strider": if (!look.wet) repaint(`strider/strider_cold${small}`); break;
    case "copper_golem": {
      const age = look.variant && look.variant !== "unaffected" ? `_${look.variant}` : "";
      repaint(`copper_golem/copper_golem${age}`);
      repaint(`copper_golem/copper_golem_eyes${age}`, 1);
      break;
    }
    case "villager":
    case "zombie_villager": {
      const type = plain(look.type ?? "plains");
      const work = plain(look.profession ?? "none");
      const hat = (path: string) => sheet.meta(entity(`${kind}/${path}`))?.villager?.hat ?? "none";
      const hats = hat(`profession/${work}`);
      const bare = !(hats === "none" || (hats === "partial" && hat(`${baby ? "baby" : "type"}/${type}`) !== "full"));
      const body = pieces[0]?.layer;
      if (!body) break;
      const base = pieces[0].layer!.replace("#main", "");
      wear(bare ? `${base}_no_hat#main` : body, entity(`${kind}/${baby ? "baby" : "type"}/${type}`));
      if (work !== "none" && !baby) {
        wear(body, entity(`${kind}/profession/${work}`));
        if (work !== "nitwit") wear(body, entity(`${kind}/profession_level/${LEVELS[Math.min(5, Math.max(1, look.level ?? 1)) - 1]}`));
      }
      break;
    }
    case "creeper": if (look.charged) wear("minecraft:creeper#armor", entity("creeper/creeper_armor"), "swirl", [0.5, 0.5, 0.5]); break;
    case "snow_golem":
      if (!look.bare) put(things.block("carved_pumpkin"), chain(move(0, -0.34375, 0), turnY(180), grow(0.625, -0.625, -0.625), move(-0.5, -0.5, -0.5)), { piece: 0, part: "head" });
      break;
    case "enderman":
      if (look.block) {
        put(things.block(look.block), chain(USUAL, move(0, 0.6875, -0.75), turnX(20), turnY(45), move(0.25, 0.1875, 0.25), grow(-0.5, -0.5, 0.5), turnY(90)));
        out.turns = { right_arm: [-28.6, 0, 2.9], left_arm: [-28.6, 0, -2.9] };
      }
      break;
    case "slime":
    case "magma_cube": {
      // The game holds them to this too, whatever the world says.
      const size = clamp((look.size ?? 0) + 1, 1, 127);
      for (const p of pieces) p.place = kind === "slime" ? chain(FLIP, grow(0.999), move(0, 0.001, 0), grow(size), FEET) : sized(size);
      if (pieces[1]) pieces[1].how = "clear";
      break;
    }
    case "sulfur_cube": for (const p of pieces) p.how = p.layer!.includes("inner") ? "cut" : "clear"; break;
    case "phantom":
      for (const p of pieces) p.place = chain(FLIP, grow(1 + 0.15 * clamp(look.size ?? 0, 0, 64)), move(0, 1.3125, 0.1875), FEET);
      break;
    case "cod":
    case "salmon":
    case "tropical_fish":
    case "pufferfish": {
      if (kind === "salmon" && look.variant && look.variant !== "medium" && pieces[0]) pieces[0].layer = main(`salmon_${look.variant}`);
      if (kind === "pufferfish" && pieces[0]) pieces[0].layer = main(`pufferfish_${["small", "medium", "big"][look.size ?? 0] ?? "small"}`);
      if (kind === "tropical_fish") {
        const v = look.variant ?? 0;
        const big = (v & 255) === 1;
        const [size, letter] = big ? ["large", "b"] : ["small", "a"];
        const place = pieces[0]?.place ?? USUAL;
        pieces.length = 0;
        wear(main(`tropical_fish_${size}`), entity(`fish/tropical_${letter}`), "cut", dye((v >> 16) & 255), place);
        wear(`minecraft:tropical_fish_${size}#pattern`, entity(`fish/tropical_${letter}_pattern_${((v >> 8) & 255) + 1}`), "cut", dye((v >>> 24) & 255), place);
      }
      if (look.wet) for (const p of pieces) p.place = USUAL;
      break;
    }
    case "shulker": {
      const colour = look.colour ?? 16;
      if (!pieces[0]) break;
      repaint(`shulker/shulker${colour < 16 ? `_${COLOURS[colour]}` : ""}`);
      const half = Math.PI / 2;
      const turned = [
        identity(), turnX(180), turnX(90), chain(turnX(90), turnZ(180)), chain(turnX(90), turnZ(-90)), chain(turnX(90), turnZ(90)),
      ][look.face ?? 0] ?? identity();
      pieces[0].place = chain(move(0, 0.5, 0), turned, move(0, -0.5, 0), pieces[0].place);
      const peek = (look.peek ?? 0) / 100;
      if (peek) out.moved = [["lid", 1, (Math.sin((0.5 + peek) * Math.PI) - 1) * 8], ["lid", 4, peek > 0.3 ? ((Math.sin((0.5 + peek) * Math.PI) - 1) ** 4) * half * 0.5 : 0]];
      break;
    }
    case "armor_stand": {
      if (look.small) {
        pieces.length = 0;
        wear(main("armor_stand_small"), entity("armorstand/armorstand"));
      }
      const turns: Record<string, number[]> = {};
      const pose = (key: string, limb: string, otherwise: number[]) => {
        turns[limb] = look[`pose_${key}`] ?? otherwise;
      };
      pose("Head", "head", [0, 0, 0]);
      pose("Body", "body", [0, 0, 0]);
      pose("LeftArm", "left_arm", [-10, 0, -10]);
      pose("RightArm", "right_arm", [-15, 0, 10]);
      pose("LeftLeg", "left_leg", [-1, 0, -1]);
      pose("RightLeg", "right_leg", [1, 0, 1]);
      for (const stick of ["right_body_stick", "left_body_stick", "shoulder_stick"]) turns[stick] = turns.body;
      out.turns = turns;
      out.hidden = new Set([...(look.arms ? [] : ["left_arm", "right_arm"]), ...(look.bare ? ["base_plate"] : [])]);
      break;
    }
    case "mannequin":
    case "player": {
      // One of the game's by its name, or any texture there is.
      const [, build, name] = /^(wide|slim)\/(.+)$/.exec(String(look.skin)) ?? ["", "wide", "steve"];
      const slim = build === "slim";
      let place = chain(FLIP, grow(0.9375), FEET);
      const lying = (then: Mat4) => chain(turnY(180), then, grow(-1, -1, 1), grow(0.9375), FEET);
      switch (look.pose) {
        case "sitting": out.as = "ride"; break;
        case "crouching": out.as = "crouch"; place = chain(move(0, -0.125, 0), place); break;
        case "sleeping": place = chain(turnY(2 * mob.turn), turnZ(90), turnY(270), grow(-1, -1, 1), grow(0.9375), FEET); break;
        case "swimming": out.as = "swim"; place = lying(chain(turnX(-90), move(0, -1, 0.3))); break;
        case "fall_flying": out.as = "glide"; place = lying(turnX(-90)); break;
      }
      wear(main(slim ? "player_slim" : "player"), name.includes(":") ? name : entity(`player/${build}/${name}`), "cut", undefined, place);
      break;
    }
    case "end_crystal": if (!look.bottom) out.hidden = new Set(["base"]); break;
    case "cushion": repaint(`cushion/${look.colour ?? "white"}_cushion`); break;
    case "arrow":
    case "spectral_arrow":
    case "trident":
      out.turn = -mob.turn;
      if (pieces[0]) pieces[0].place = chain(pieces[0].place, turnZ(kind === "trident" ? 0 : mob.tilt), kind === "trident" ? turnX(-mob.tilt) : identity());
      break;
    case "painting": {
      const v = kinds[`painting_variant/${spaced(String(look.variant ?? "kebab"))}`];
      if (v) put(things.painting(spaced(v.asset_id).replace(":", ":painting/"), "minecraft:painting/back", v.width, v.height), identity());
      break;
    }
    case "item_frame":
    case "glow_item_frame": {
      const face = look.face ?? 3;
      const back = face === 0 ? chain(move(0, -0.46875, 0), turnX(90), turnY(180)) : face === 1 ? chain(move(0, 0.46875, 0), turnX(-90), turnY(180)) : chain(move(0, 0, 0.46875), turnY(180));
      if (!look.invisible) put(things.model(`minecraft:block/${kind}`), chain(back, move(-0.5, -0.5, -0.5)));
      if (look.item) show(look.item, "fixed", chain(back, move(0, 0, look.invisible ? 0.5 : 0.4375), turnZ((look.spin ?? 0) * 45), grow(0.5)));
      if (kind === "glow_item_frame") out.bright = 255;
      break;
    }
    case "item": {
      if (look.item) show(look.item, "ground", move(0, 0.22, 0));
      if (look.item && (look.count ?? 1) > 1) show(look.item, "ground", move(0.06, 0.28, 0.08));
      out.floats = true;
      break;
    }
    case "snowball":
    case "egg":
    case "ender_pearl":
    case "eye_of_ender":
    case "experience_bottle":
    case "splash_potion":
    case "lingering_potion":
    case "fireball":
    case "small_fireball":
      show(look.item ?? { id: kind === "fireball" || kind === "small_fireball" ? "fire_charge" : kind }, "ground", grow(kind === "fireball" ? 3 : 1));
      out.faces = "center";
      break;
    case "falling_block":
    case "tnt": put(things.block(look.block ?? (kind === "tnt" ? "tnt" : "sand")), move(-0.5, 0, -0.5)); break;
    case "block_display":
    case "item_display":
    case "text_display": {
      const placed = look.matrix
        ? new Float32Array([0, 1, 2, 3].flatMap((c) => [0, 1, 2, 3].map((r) => look.matrix[r * 4 + c])))
        : chain(move(...((look.move ?? [0, 0, 0]) as [number, number, number])), fromQuaternion(look.left ?? [0, 0, 0, 1]), grow(...((look.scale ?? [1, 1, 1]) as [number, number, number])), fromQuaternion(look.right ?? [0, 0, 0, 1]));
      out.faces = look.faces;
      if (look.bright !== undefined) out.bright = look.bright;
      // One that faces the camera up and down takes that tilt in place of its own.
      const tilted = look.faces === "center" || look.faces === "horizontal" ? placed : chain(turnX(mob.tilt), placed);
      if (kind === "block_display" && look.block) put(things.block(look.block), tilted);
      if (kind === "item_display" && look.item) show(look.item, look.how ?? "none", chain(tilted, turnY(180)));
      if (kind === "text_display" && look.text) {
        out.sign = { runs: look.text, place: tilted, width: look.width ?? 200, back: look.back ?? 0x40000000, solid: (look.solid ?? 255) / 255, shadow: !!look.shadow, align: look.align ?? "center" };
      }
      break;
    }
  }

  if (kind.endsWith("minecart") && pieces[0]) {
    const [block, lift] = own(CARTS, kind.replace("_minecart", "")) ?? ["", 6];
    const inside = look.block ?? block;
    if (inside) put(things.block(String(inside)), chain(turnY(180), move(0, 0.375, 0), grow(0.75), move(-0.5, ((look.lift ?? Number(lift)) - 8) / 16, 0.5), turnY(90)));
  }

  // The game gives these the most lamp light there is.
  if (SHINING.has(kind)) out.bright = ((mob.light ?? 240) & 240) | 15;

  if (look.sits) out.as = "sit";
  if (look.crouches) out.as = "crouch";
  if (look.sleeps) out.as = "sleep";
  if (look.curled) out.as = "curl";
  if (look.rests) out.as = "rest";
  if (look.chest && !out.as) out.as = "chest";
  if (look.rides && !out.as) out.as = "ride";

  const bare = pieces.length;
  if (look.wears) gear(mob, look, out, shapes, kinds, show, wear);
  for (const p of pieces.slice(bare)) p.gear = true;
  // Only its gear is seen of one that's invisible.
  if (look.invisible && kind === "armor_stand") for (const p of pieces) if (p.layer?.startsWith("minecraft:armor_stand") && p.layer.endsWith("#main")) p.tint = [-1, 0, 0];
  if (waiting) return undefined;
  if (mob.scale) {
    // The least and the most the game has them.
    const by = grow(clamp(mob.scale, 0.0625, 16));
    for (const p of pieces) if (!p.on) p.place = chain(by, p.place);
  }
  return pieces.length || out.sign ? out : null;
}

/** What's in each kind of minecart, and how high. */
const CARTS: Record<string, [string, number]> = {
  chest: ["chest[facing=north]", 8], furnace: ["furnace[facing=north]", 6], hopper: ["hopper", 1], tnt: ["tnt", 6], spawner: ["spawner", 6], command_block: ["command_block", 6],
};

type Show = (item: Item, how: string, place: Mat4, on?: { piece: number; part: string }) => void;

/** What an item that the game draws by code is made of. */
function byCode(kind: string, spec: Json, item: Item): { layer: string; texture: string; tint?: Rgb; how?: How }[] {
  const named = (id: unknown, folder: string) => spaced(String(id)).replace(":", `:entity/${folder}/`);
  // Each pattern goes over the last, in its own colour. The first is the whole cloth.
  const patterns = (layer: string, folder: string, base: string) =>
    [["minecraft:base", base], ...(item.patterns ?? [])].map(([id, colour]) => ({ layer, texture: named(id, folder), tint: rgb(own(DYES, colour) ?? 0xffffff), how: "clear" as How }));
  switch (kind) {
    case "banner": {
      const cloth = "minecraft:standing_banner#flag";
      return [{ layer: main("standing_banner"), texture: entity("banner/banner_base") }, { layer: cloth, texture: entity("banner/banner_base") }, ...patterns(cloth, "banner", String(spec.color))];
    }
    case "shield": {
      const layer = main("shield");
      if (!item.patterns && !item.base) return [{ layer, texture: entity("shield/shield_base_nopattern") }];
      return [{ layer, texture: entity("shield/shield_base") }, ...patterns(layer, "shield", item.base ?? "white")];
    }
    case "trident": return [{ layer: main("trident"), texture: entity("trident/trident") }];
    case "chest": return [{ layer: main("chest"), texture: named(spec.texture, "chest") }];
    case "shulker_box": return [{ layer: main("shulker_box"), texture: named(spec.texture, "shulker") }];
    case "conduit": return [{ layer: "minecraft:conduit#shell", texture: entity("conduit/base") }];
    case "decorated_pot": return [{ layer: main("decorated_pot_base"), texture: entity("decorated_pot/decorated_pot_base") }, { layer: main("decorated_pot_sides"), texture: entity("decorated_pot/decorated_pot_side") }];
    case "head":
    case "player_head": {
      const skull = own(SKULLS, `${spec.kind ?? "player"}_${/skeleton/.test(spec.kind) ? "skull" : "head"}`);
      return skull ? [{ layer: main(skull[0]), texture: spec.texture ? spaced(String(spec.texture)).replace(":", ":entity/") : entity(skull[1]) }] : [];
    }
    case "copper_golem_statue": {
      const pose = ["running", "sitting", "star"].includes(spec.pose) ? `_${spec.pose}` : "";
      return [{ layer: main(`copper_golem${pose}`), texture: spaced(String(spec.texture)).replace(/:textures\/|\.png$/g, (m) => (m === ".png" ? "" : ":")) }];
    }
    default: return [];
  }
}

const ARMOR = /^(leather|copper|chainmail|iron|golden|diamond|netherite|turtle)_(helmet|chestplate|leggings|boots)$/;
const PLACES: Record<string, [string, string]> = { head: ["helmet", "humanoid"], chest: ["chestplate", "humanoid"], legs: ["leggings", "humanoid_leggings"], feet: ["boots", "humanoid"] };
const SKULLS: Record<string, [string, string]> = {
  skeleton_skull: ["skeleton_skull", "skeleton/skeleton"], wither_skeleton_skull: ["wither_skeleton_skull", "skeleton/wither_skeleton"], player_head: ["player_head", "player/wide/steve"],
  zombie_head: ["zombie_head", "zombie/zombie"], creeper_head: ["creeper_head", "creeper/creeper"], dragon_head: ["dragon_skull", "enderdragon/dragon"], piglin_head: ["piglin_head", "piglin/piglin"],
};

// What it wears and holds.
function gear(
  mob: Mob, look: Json, out: Outfit, shapes: Shapes, kinds: Record<string, Json>, show: Show,
  wear: (layer: string, texture: string, how?: How, tint?: Rgb, place?: Mat4) => void,
) {
  const body = out.pieces[0];
  if (!body?.layer) return;
  const worn = look.wears as Record<string, Item>;
  const kind = plain(mob.type);
  const base = body.layer.replace("#main", "");
  const parts = new Set(shapes.layers[body.layer].parts.map((p) => p.name));
  const young = mob.baby && kind !== "armor_stand";
  // What a piece of gear is drawn with, a layer at a time, as its file says. A pack may have its own.
  const dressed = (asset: string, cut: string, item: Item) => {
    const id = spaced(asset);
    const file = own(kinds, `equipment/${id}`);
    // Without one, it's the texture of the same name, and only an elytra is wings.
    const usual = (cut === "wings") === (id === "minecraft:elytra") ? [{ texture: id, dyeable: id === "minecraft:leather" ? { color_when_undyed: LEATHER } : undefined }] : [];
    const layers: Json[] = (file ? file.layers?.[cut] : usual) ?? [];
    return layers.map((l) => {
      const plainly = l.dyeable?.color_when_undyed;
      const color = l.dyeable ? (item.dye ?? plainly) : 0xffffff;
      return { texture: spaced(String(l.texture)).replace(":", `:entity/equipment/${cut}/`), tint: color === undefined || color === 0xffffff ? undefined : rgb(color), seen: color !== undefined };
    }).filter((l) => l.seen);
  };
  for (const [place, [piece, cut]] of Object.entries(PLACES)) {
    const item = worn[place];
    if (!item) continue;
    const id = plain(item.id);
    const [, stuff] = ARMOR.exec(id) ?? [];
    const asset = item.asset ?? (stuff === "golden" ? "gold" : stuff === "turtle" ? "turtle_scute" : (stuff ?? (id === "elytra" ? id : undefined)));
    const wings = asset && place === "chest" ? dressed(asset, "wings", item) : [];
    const clothes = asset ? dressed(asset, young ? "humanoid_baby" : cut, item) : [];
    for (const l of clothes) wear(`${base}#${piece}`, l.texture, "cut", l.tint, body.place);
    for (const l of wings) wear(main(young ? "elytra_baby" : "elytra"), l.texture, "cut", l.tint, chain(body.place, move(0, 0, 0.125)));
    if (!clothes.length && !wings.length && place === "head" && parts.has("head")) {
      const on = { piece: 0, part: "head" };
      const skull = own(SKULLS, id);
      if (skull) {
        const [layer, texture] = skull;
        out.pieces.push({ layer: main(layer), texture: entity(texture), how: "cut", place: grow(1.1875), on });
      } else {
        show(item, "head", chain(move(0, -0.25, 0), turnY(180), grow(0.625, -0.625, -0.625)), on);
      }
    }
  }

  if (worn.saddle) wear(`${base}#saddle`, entity(`equipment/${kind}_saddle/saddle`));
  if (worn.body) {
    const stuff = plain(worn.body.id).replace(/_(horse|nautilus)_armor$/, "").replace("golden", "gold");
    if (/horse$/.test(kind)) {
      const layer = main(kind === "horse" ? "horse_armor" : "undead_horse_armor");
      wear(layer, entity(`equipment/horse_body/${stuff}`), "cut", stuff === "leather" ? rgb(worn.body.dye ?? LEATHER) : undefined);
      if (stuff === "leather") wear(layer, entity("equipment/horse_body/leather_overlay"));
    } else if (kind.endsWith("nautilus")) wear(main("nautilus_armor"), entity(`equipment/nautilus_body/${stuff}`));
    else if (kind === "happy_ghast") wear(main(mob.baby ? "happy_ghast_baby_harness" : "happy_ghast_harness"), entity(`equipment/happy_ghast_body/${stuff}`));
  }

  const left = !!look.left_handed;
  for (const [slot, isLeft] of [["mainhand", left], ["offhand", !left]] as const) {
    const item = worn[slot];
    const arm = isLeft ? "left_arm" : "right_arm";
    // Crossed arms hide what's held.
    if (!item || !parts.has(arm) || out.as === "crossed") continue;
    const id = plain(item.id);
    const grip = young ? move(0, 1 / 16, -4.5 / 16) : move((isLeft ? -1 : 1) / 16, 2 / 16, -10 / 16);
    const hand = chain(turnX(-90), turnY(180), grip);
    show(item, `thirdperson_${isLeft ? "left" : "right"}hand`, hand, { piece: 0, part: arm });
    const person = kind === "player" || kind === "mannequin";
    // The game's own way to hold something, `hold`, was read from its code for the right arm alone. The left one does the same.
    if (person && isLeft) out.moved = [...(out.moved ?? []), [arm, 3, -Math.PI / 10]];
    if (out.as) continue;
    if (id === "crossbow" && (item.charged || kind === "pillager")) out.as = "crossbow";
    else if (person && !isLeft) out.as = "hold";
  }
}
