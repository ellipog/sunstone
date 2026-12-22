# How faces are kept and drawn

The mesher in the workers turns a tile's blocks into faces, and the shaders read them straight from memory. This file is what the two agree on. `web/src/faces/layout.ts` has the same in numbers, and both sides import it.

## Who does what

| File | Does |
| --- | --- |
| `web/src/mesh.ts` | Works out which faces a tile has |
| `web/src/faces/pile.ts` | Puts them in groups, and joins those that look the same |
| `web/src/faces/layout.ts` | The layout: bits, groups and their order |
| `web/src/faces/shader.ts` | GLSL that reads a face, for the vertex and fragment shaders |
| `web/src/faces/store.ts` | Keeps every tile's faces on the graphics card, and draws many tiles at once |
| `web/src/faces/skyline.ts` | Finds what's behind hills |

`map.ts` only calls the store. `shaders.ts` puts `FACES`, `FACE_OUT` and `FACE_LOOK` into its own shaders.

## A tile's memory

A tile is one block of memory, in whole rows of 1,024 texels. A texel is 8 bytes: two numbers of 32 bits. It has these parts, one after another:

1. Its faces, a texel each.
2. What its cubes' sides look like, a texel each.
3. Its quads, 5 texels each, for all that's no side of a cube.
4. The biome's colours, 18 × 18 cells and two texels for each, only if they change within the tile.
5. The light and shades of joined faces' cells, four cells to a texel.

`starts` comes with it: which face each square of each group starts at and where the last ends, then where parts 2 to 5 start, and then the lowest and the highest layer of each square.

Everything a tile needs is in its own memory. So workers need not agree on anything, and a tile comes and goes in one piece.

### A face

| Bits | First number | Bits | Second number |
| --- | --- | --- | --- |
| 0–5 | x | 0–15 | Which look, or which quad |
| 6–11 | z | 16–23 | Light: lamps, then sky |
| 12–23 | Layer, from the tile's floor | 24–31 | Shades of its corners, 2 bits each |
| 24–27 | How many more cells it goes over sideways | | |
| 28–31 | How many more it goes over up, or along z | | |

### A look

| Bits | First number | Bits | Second number |
| --- | --- | --- | --- |
| 0–10 | The texture's layer | 0–23 | Colour |
| 11–13 | The way it faces | 24–26 | The biome's colour it takes instead: grass, foliage, dry leaves or water |
| 14–16 | Shaded, water, glows | 27–29 | How the texture is turned |
| 17 | Turned by its place, or has a twin | 30 | Leaves far off |
| 18–29 | Four turns, or the layer laid over it, or how a plant is moved | 31 | The surface of a fluid |
| 30 | Has something laid over it | | |
| 31 | Joined, with light and shades for each cell | | |

### A quad

Four corners and a look. A corner has its place in 64ths of a cell, 10 bits each way from 4 cells before its own, then its place on the texture in eighths of a pixel and which of the side's shades it takes.

A block that's no whole cube, such as a path or a slab, leaves out the walls that the one beside it covers. The server only leaves out what a whole cube hides. Two of the same block cover each other's walls even if their texture has holes, and otherwise only a solid wall covers another. Across a tile's border nobody's asked, so there the wall stays.

## Groups

Faces are kept by pass, and in each pass by the way they look: north, west, up, east, south, down. What can be seen from above and one corner lies in one or two stretches, so the rest is never sent. Each pass ends with its quads. Leaves have groups of their own, and so have the sides between two leaves.

Each group is in 16 squares of 16 × 16 cells, row by row, and no face goes over from one into another. So a square can be left out by itself:

- when it's off the screen,
- when its sides look away from the eye,
- when finer tiles are all in over it and the squares around it,
- when it's behind hills.

## What makes it small

- **Half of a plant is enough.** A plant's planes have a front and a back. They're one face with a twin, and the vertex shader takes the one that faces the eye, or the light.
- **Grass over dirt is one face.** The fragment shader lays the second texture over the first.
- **Turned blocks still join.** The game turns grass, dirt, sand and stone at random by their place. The shaders work out the same turn, so a field can be one face with every block in it turned right.
- **Faces join whatever their light is.** If their cells are lit alike, a joined face is like any other. If not, it says where in part 5 its cells' light and shades are, in place of its own, and the fragment shader looks up the one it's in. That's 1.4 to 1.5 times fewer faces in levels 1 to 3, and 12 to 15% less time for a frame.
- **Far leaves have no holes.** From where a block is ten pixels wide, their holes fill up with the dark between them, and they're full where it's six. The sides between leaves can't be seen then, and aren't drawn.
- **A joined face goes a hair over its edges**, a fraction of a pixel, so no light shows between it and the smaller faces beside it.

Leaves and other cut-out sides aren't joined close by, since how sharp their edges are is worked out across them.

## Drawing

What's left is cut into parts of up to 64 faces. One instanced draw takes the parts of all tiles in a pass. For each part it's told where its faces start, how many there are, what kind they are and which tile they're of. What the shaders need of a tile is in the block of uniforms `Draws`, 64 bytes each for up to 256 tiles, so a pass is a few calls however many tiles are in sight. That matters more than the number of faces: on an M4 each draw cost about 7 microseconds, as much as 1,500 faces.

A tile that's changing places with others is drawn by itself, since it has uniforms of its own.

All faces are in one texture, which grows by 16 MB when it's full. It's on unit 16, which only vertex shaders use. `Draws` is block 1, and `Scene` stays block 0.

### Behind hills

Going outwards from the eye, solid ground raises the slope under which nothing can be seen. A square whose top is under that all the way across is left out. It's worked out anew each frame, in under a millisecond. Shadows are drawn without it, since what's hidden still casts them.

What's deep inside isn't sent, so ground can be hollow without the page knowing. A look in under a ledge goes on through it, and a few pixels there may show something else than they did.

## Checks

- `tools/blocks/check.html` checks every block state's look.
- `tools/blocks/snap.calx` takes pictures of many views on one page load, and `tools/blocks/diff.calx` compares them pixel by pixel.
