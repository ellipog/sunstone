# How the parts fit together

Sunstone is a 3D map of a Minecraft world in the browser. A small Calx server reads the world's region files, and a page with no libraries draws them with WebGL 2. This file is what the parts agree on. Change it only together with every part that relies on it.

## Rules

- **The world is only read.** Nothing is ever written to a world's folder.
- **What's underground stays on the server.** A tile holds only blocks within 12 steps, through air or anything see-through, of a place open to the sky. A chunk that isn't generated counts as solid, never as sky. No other endpoint, log or error may give away more.
- **A closed side stops the view.** `closes` in `data/blocks.json` has a bit for each side of each block state that's closed: down, up, north, south, west, east, from the lowest. Neither the sky nor a step passes between two places if either one's side there is closed, so nothing shows under a shut trapdoor, a slab or a carpet, or behind a shut door. A block that closes a side still shows itself wherever an open place looks at it. `covers`, in the same order, has the sides a block covers whole. A block beside an open place shows the side it turns to it, unless what's in that place covers that side whole: beside a path or a chest there's a strip to see past it, and under a slab there isn't. That goes for the one block beside it and no further. Glass, leaves, bars and water close nothing, and lava and shulker boxes close every side.
- **Light tells nothing about what isn't sent.** Block light in a tile comes only from glowing blocks the tile, or the ones beside it, would send.
- **The Nether is off unless the owner turns it on.** It has no open sky, so no rule can tell a hall someone built from a cavern. `--show-nether` turns it on, and says plainly that closed halls may show.
- **How fast an answer comes tells nothing either:** not what's stored in the ground, nor whether somebody else has looked there. Every tile, overview and list of mobs goes out on a beat, counted from when its turn came, whether it's kept or has to be made, and so do a 304 and each part of a list. Kept or new, it holds its place in line until it goes out, so what comes after it says nothing about it either, and asking for one place many times takes one turn. The beat is 10 ms, or 5 for coarser tiles, and longer where tiles have taken longer in the last ten minutes, up to 100. What's kept goes out even if it's old, and the new one is made behind it. `server/beat.calx` and `tests/hidden/looked.calx` have the rest.
- **What's still open:** whether somebody has looked at a region, or one beside it, as overviews and the coarsest tiles take too long to make for a kept one to be held that long. Whether somebody has had a picture of a place, for one who asks for two at once, as they're drawn one after the other. And whether somebody has had a near tile, for one who can change a block in it: with nobody listening to `/events`, the first to ask after a save gets the version from before it if that's kept, and `/events` tells of a change that only shows from near only if somebody has had the tile. A list of 24 near tiles somebody has had also comes some 0.05 ms sooner, out of 60 ms, which a quiet machine can measure on itself.
- **What a browser has had before is given at once**, as long as that alone explains why it's still in memory. Having asked isn't enough: who asks twice at once, or hangs up and asks again, waits like anyone. `/world.json` and the page give each browser a random name for that, in a cookie called `visit`. It lasts until the browser is closed, and is used for nothing else. What's made ahead around the spawn is given at once too, since it's there whoever has looked.
- **Timings are for the person running it.** `Server-Timing` is sent only with `--timings`, since how long a tile takes to read says how much is stored in it.
- **Nothing is loaded from other sites.** Fonts, scripts and textures all come from the server.
- **No Mojang files in the repo.** Textures and models are read from the client jar at start.
- The server listens on 127.0.0.1 only.
- **A walker goes no further than the map knows.** In a cave they stop a step before the last blocks that are sent. That's for looks, not for safety: what isn't sent can't be seen from anywhere.

## Where things are

| Part | Files |
| --- | --- |
| Start-up | `server/assets.calx`, `server/bake.calx`, `server/figures.calx`, `server/front.calx`, `server/paint.calx`, `server/ready.calx`, `tools/ready.calx`, `web/src/look.ts`, `web/src/models.ts`, `web/src/paint.ts`, `web/src/ready.ts`, `web/src/textures.ts`, `web/src/tint.ts`, `web/src/land.ts`, `web/src/worker.ts` |
| Faces | `web/src/mesh.ts`, `web/src/faces/`, `tools/blocks/` |
| Drawing | `web/src/map.ts`, `web/src/shaders.ts`, `web/src/math.ts` |
| Links with a picture | `server/preview.calx`, `server/picture.calx`, `server/canvas.calx`, `server/ground.calx`, `server/carve.calx`, `server/paintbox.calx`, `server/view.calx`, `tools/picture.calx`, `tools/preview_load.calx`, `tests/preview.calx` |
| Server | The rest of `server/`, `tools/measure.calx`, `tools/check_hidden.calx`, `tests/` |
| Hidden blocks | `tests/hidden/` |
| Edge cases | `tests/edges/` |
| Page | `web/index.html`, `web/style.css`, `web/src/main.ts`, `web/src/ui/` |
| Looks | `web/src/looks.ts`, `web/src/darkroom.ts`, `web/src/rays/` |
| Player mode | `web/src/walk.ts`, `web/src/ui/player.ts`, `web/tests/` |
| Mobs | `server/mobs.calx`, `server/shapes.calx`, `web/src/mobs/`, `tools/mobs/` |
| Used by all the others | `web/src/tile.ts`, `web/package.json`, `docs/`, `data/`, `tools/blocktable/`, `tools/shot.calx`, `tools/profile.calx`, `tools/zoo.calx`, `README.md` |

## Endpoints

| Path | Gives |
| --- | --- |
| `/world.json` | See below |
| `/assets/blocks-MARK.bin` | What blocks look like, as tables: states, quads, the land's colours and the biomes'. See "Ready-made files" |
| `/assets/textures-MARK.bin` | The blocks' textures at every size |
| `/assets/moving-MARK.bin` | The frames of the textures that move |
| `/assets/models-MARK.json` | The blocks' models as text, for items and other things that aren't a block state |
| `/assets/shapes-MARK.json`, `/assets/mobs-MARK.bin` | The shapes of the mobs' models, and the mobs' and items' textures |
| `/tile/X/Z` | A tile of 4 × 4 chunks in the Overworld, 204 if none of it is there |
| `/overview/X/Z` | A region's overview in the Overworld, 204 if none of it is there |
| `/tile/D/X/Z`, `/overview/D/X/Z` | The same in dimension number `D`, by its place in `dimensions` |
| `/tile/D/L/X/Z` | A coarser tile: level `L`, 1 to 3, in dimension `D`, 204 if none of it is there. See "Levels" |
| `POST /tiles` | Many tiles in one request, as a stream. See docs/tiles.md. The page asks for its tiles this way, and for single ones where a list doesn't come through |
| `/entities/D/X/Z` | The mobs and things standing in a level 0 tile. See "Mobs and players" |
| `/events` | Server-sent events, below |
| `/at/X/Y/Z/DISTANCE/TURN/TILT/HOUR[/DIMENSION]` | The page, with `og:` tags for that place. See "Links with a picture" |
| `/preview/X/Y/Z/DISTANCE/TURN/TILT/HOUR[/DIMENSION].jpg` | A picture of that place, 1200 × 630, or 404 where there's none |

A tile, an overview or a list of entities may answer 503 with `Retry-After` while the game is halfway through saving a chunk. That's neither empty nor failed: ask again after that many seconds, and keep showing what was there.

`world.json`:

```json
{
  "name": "world",
  "spawn": [-112, 63, -32],
  "regions": [[-1, -1], [0, 0]],
  "dimensions": [
    { "id": "minecraft:overworld", "name": "Overworld", "sky": true, "regions": [[-1, -1], [0, 0]] },
    { "id": "minecraft:the_nether", "name": "Nether", "sky": false, "regions": [] }
  ],
  "assets": {
    "blocks": "/assets/blocks-1.bin",
    "textures": "/assets/textures-2.bin",
    "moving": "/assets/moving-3.bin",
    "models": "/assets/models-4.json",
    "shapes": "/assets/shapes-5.json",
    "mobs": "/assets/mobs-6.bin"
  }
}
```

`regions` at the top is the Overworld's, and stays for older pages. A region with no finished chunk is left out, and so is a dimension with no regions.

`/events` says a tile changed only when what the tile sends has changed. A chunk saved because someone is digging far below changes nothing the map shows, and announcing it would tell where people are. The same goes for overviews, coarser tiles and lists of entities.

`/events` sends an event named `tiles` when chunks on disk have changed, with `{"dimension": 0, "tiles": [[0, -1]], "regions": [[0, -1]]}`: the tiles to fetch again, and the regions whose overviews to fetch again.

A changed chunk changes the coarser tiles over it too. The page works those out itself from `tiles`: tile `X`, `Z` lies in level `L`'s tile `X >> L`, `Z >> L`.

## Ready-made files

What's the same for every visitor is worked out once, when the server starts, from the client jar and the packs over it. It's only ever kept in memory.

- **`assets` in `world.json` says where they are.** Never write one of these addresses down: `MARK` is worked out from what's in the file, so another jar or pack gives another address.
- **A browser may keep them for good.** They're sent with `Cache-Control: immutable`. So are the page's own files when they're asked for with the version `index.html` names, as in `/main.js?v=...`.
- **`shapes` and `mobs` are left out for the first second or two**, until they've been made. Ask for `world.json` again until they're there.
- **`server/ready.calx` writes the first three and `web/src/ready.ts` and `web/src/textures.ts` read them.** Change them together. Each file starts with a mark, how many parts it has, and where each part starts and how long it is.
- **`Blocks` in `web/src/ready.ts` is how to ask about blocks**, on the page and in workers: `get` for what a state number means, `find` for the state with a name and properties, `bake` for its quads, and `biome` for a biome's colours. `SunMap.blocks` has it once `SunMap.known` has settled.
- **What can wait until there's land on the screen** waits for `SunMap.landed`.

## Levels

Between the blocks near you and the overview far off, there are three levels of coarser blocks, so the land keeps its shape as it goes into the distance.

| Level | A cell is | A tile is wide | Drawn out to about |
| --- | --- | --- | --- |
| 0 | 1 block | 64 blocks | 384 blocks |
| 1 | 2 blocks | 128 blocks | 768 blocks |
| 2 | 4 blocks | 256 blocks | 1,536 blocks |
| 3 | 8 blocks | 512 blocks | 3,072 blocks |
| Overview | a height map | 512 blocks | everything else |

- **The layout is a level 0 tile's, with cells for blocks.** It's 64 × 64 cells across. `floor` is in blocks and a multiple of the cell's size, and layer `n` starts at `floor + n * size`. The biome grid is 24 × 24, each 4 × 4 cells. So `readTile` and the mesher take it as it is, and the drawing scales it.
- **A cell holds only full cubes, leaves, ice, glass, water or lava.** Plants, torches, fences and other small things are dropped. Leaves count as solid cubes, so nothing is drawn inside a tree. Ice and glass keep their own block, so a frozen sea stays frozen and a glass tower stays up.
- **A cell's block is one that shows.** It's picked from the blocks a level 0 tile would send for the same place, the topmost first, and never from any other. A cell with none of those isn't sent, and no light, shade or mask may tell more than level 0 does. One change of form is allowed: a block that shows and fills most of its place stands as its own full form, such as `snow[layers=8]` for snow and `*_slab[type=double]` for slabs and stairs, so that snowy land stays white and roofs stay on. A path or a field stands as dirt, a carpet as wool of its colour, and a moss carpet as moss, since the ground under them isn't sent.
- **Nothing is written to disk.** Coarser tiles and overviews are made when they're asked for, or ahead of that when nobody's waiting, by one thread at a time (`--on-demand` turns that off). First comes what a page asks for that opens at the spawn, near and far, and then the far view around where people look. They're kept in memory within the server's limit.

## Mobs and players

Mobs, and things such as armor stands, paintings and boats, are read from the world's `entities` folder. `/entities/D/X/Z` gives a JSON list, one object each:

```json
[{ "id": 1, "type": "minecraft:cow", "at": [160.5, 71, 800.5], "turn": 90, "head": 80, "tilt": 0, "baby": false, "look": { "variant": "minecraft:warm" } }]
```

`light` is the sky and lamp light where it stands, as a tile gives a block's. `turn`, `head` and `tilt` are the game's own angles in degrees. `look` holds only what changes how it's drawn: a variant, a colour, what it wears or holds, a size. `scale` is there for a mob that isn't its usual size. An item may have `patterns` and `base` for a banner or a shield, `asset` for armour's look and `custom` for a pack's own model. A mannequin's `skin` is one of the jar's, or the ID of a texture in a pack. `name` is there only for a mob with a visible name.

- **Only what stands near open sky is sent**, by the rule for blocks: the cell it stands in must be one a tile counts as open, or the one above it for a mob whose feet sink into soul sand or mud. What's in a cave or a closed room is left out, with no count or gap that shows it's there.
- **Nothing else about it is sent:** no UUID, owner, health, inventory, home or age.
- **Shapes come from the client jar.** Models aren't data in the game: its code builds them. The server works them out from the jar's classes at start, so no shape is kept in the repo and a new version's or a mod's mobs can work too.

A world on disk has no live players. Until the map runs inside a server, `--pretend N` makes up N players who walk about on the surface, so there's something to see. `/world.json` then has `"pretend": true`, and the page says they're made up. `/events` sends them a few times a second as `players`, with `[{ "id": 1, "name": "Pretend 1", "dimension": 0, "at": [0, 64, 0], "turn": 0, "head": 0, "tilt": 0, "skin": "wide/steve", "pose": "standing" }]`. A real player's rules will be the same as a mob's, and one who sneaks, is invisible, spectates or has vanished is never sent.

## Links with a picture

[calcite.md](calcite.md) has what they're for. This is how they're made.

- **A picture is drawn from tiles and overviews as they're sent**, still packed, and from nothing else. `Scene` in `server/picture.calx` is all it gets: no chunk, no list of mobs and no player.
- **It looks as Standard does in the page.** Each part has the page's own file named at its top, and changes to `web/src/shaders.ts`, `mesh.ts`, `paint.ts` or `land.ts` that alter how things look belong in `server/picture.calx`, `paintbox.calx` or `ground.calx` too. `tools/picture.calx` draws one from a running server, for holding beside a screenshot of the page.
- **Odd addresses get the plain page, or 404 for a picture.** So does a dimension that isn't shown, with the same answer as for one that isn't there.
- **`Previews` asks the desk under the name `ASIDE`.** Those tiles go after everyone's near ones, and take half of the reading threads at most while a visitor is about.
- **While one is drawn the desk lends it room** (`Desk.lend`), so that all of it together stays within `--memory`.
- **A picture goes out every 2 seconds from when it was asked for, kept or new**, or how fast it came would tell that somebody has looked there. A kept one counts towards the limits like a new one, for the same reason. `/at/...` asks for its tile in the visitor's own line, on the beat of near tiles.
- **`Previews.on` can be changed while it runs.** Turned off, no picture is sent from then on, not even one that's kept or being drawn.

## Looks

A look is an entry in `LOOKS` in `web/src/looks.ts`. It can do four things, each on its own:

- **Change the light**, with `light`, which gets the hour's light and gives back another.
- **Change how things take it**, with `style`, which every shader reads as `uStyle`.
- **Go over the whole picture**, with `passes`. Each is a fragment shader's `main`, and gets the picture, the scene, its depth and all of `LIGHT` and `SHADOW`. The scene is drawn aside for that (`darkroom.ts`), so a look without passes costs nothing more than Standard.
- **Have rays work out the light**, with `traced`. The shaders then leave colours bare near the middle of the view, and `web/src/rays/` lights them.

`knobs` are what anyone can change about it, at most four, from 0 to 1. A new look needs its name in `words.ts`, and nothing else.

How solid a pixel of the scene is says where water is: 0 there, and 1 anywhere else.

### Rays

- **`grid.ts` keeps the blocks around the view in a 3D texture**, 256 × 128 × 256 cells of 1, 2 or 4 blocks. A cell has its colour and what it does to light. It's filled from the same tiles that are drawn, so it can't show more than they do. It goes round in a circle as the view moves, so only what's new is filled.
- **`GATHER` sends rays for the light that isn't the sun's**: one for the sky and what's around, one more from what it hits, and one to a lamp. It does so for about half a million pixels a frame, and adds up to 160 frames.
- **`SMOOTH` evens it out**, less the more frames there are in it.
- **`LIGHTEN` puts that and the sun's light on every pixel.** The sun's shadows come from the shadow map, so mobs and fences have theirs. A pixel on an edge has the colours of both sides in it, so it then takes some of the light on each, or every other one would be too bright or too dark.
- **`SHADE` adds mirrors, air and clouds.** Mirrors show the last frame where what they hit is on the screen, and the grid's colours where it isn't.
- **`DEVELOP` makes a picture of it**, with glow, and as bright as eyes that have got used to it would see it.

## Player mode

`SunMap.walker` is asked before each frame where someone's eyes are, and the map's own view goes along. `Walker` in `walk.ts` knows nothing of the map: it's given `Ground`, so it's tested on ground made up for it. What stops someone comes from the shape a block is drawn with, so blocks from packs and mods work too.

In a link, a distance of 0 means someone standing there, with `y` as high as their eyes.

## Layers

What's drawn besides the land is a layer. `SunMap` has `layers: MapLayer[]`, and Drawing exports these from `web/src/map.ts`:

```ts
export interface LayerFrame {
  gl: WebGL2RenderingContext;
  /** From places relative to the camera to the screen. */
  view: Mat4;
  eye: Vec3;
  now: number;
  light: Daylight;
  /** Sets the uniforms that LIGHT and SHADOW in shaders.ts use, for a program of the layer's own. */
  common(program: WebGLProgram): void;
  /** Whether a box, relative to the camera, is in sight. */
  inView(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean;
}

export interface MapLayer {
  /** Called each frame before drawing. Says whether something moves, so another frame is needed. */
  update(map: SunMap, now: number): boolean;
  /** Draws after the solid blocks and before water. */
  draw(frame: LayerFrame): void;
  /** Draws what casts a shadow, with the shadow map's own view in `frame.view`. */
  cast?(frame: LayerFrame): void;
  /** What's under a pixel, nearest first, for a click. */
  find?(from: Vec3, ray: Vec3): { distance: number; name: string; at: Vec3; player?: number; outline?: () => Outline | null } | null;
  /** The context was lost and made again: everything on the graphics card is gone. */
  restore?(gl: WebGL2RenderingContext): void;
}
```

`LIGHT` and `SHADOW` are exported from `web/src/shaders.ts`.

## Between the page and the map

`SunMap` in `web/src/map.ts` is all the page uses. The page may rely on what it has now, and on these, which Drawing adds:

- `dimension: number`, and `enter(dimension: number): void`, which shows another dimension, where it was last looked at or at the matching place.
- `refresh(tiles: [number, number][], regions: [number, number][]): void`, which fetches those again and swaps each in once it's ready, with no gap. Tiles that failed before are fetched too.
- `quality: "low" | "medium" | "high"`, which can be set at any time. It covers shadows, sharpness and how far blocks are loaded. `shadows` and `reach` stay, and setting them overrides the quality's own.
- `tally`, as it is now. Fields may be added.
- `sees(x, y, z): boolean`, whether nothing solid is before a place, from where the map is looked at.

Players' names are the page's, in `web/src/ui/names.ts`, so that no block, water or look can cover them. The mobs' layer says where players are through `onstep`, and draws the names of mobs itself, as part of the picture.
