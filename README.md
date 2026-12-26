![Sunstone: the name in white blocks on the sea, beside an amber crystal with a village inside it](art/banner.jpg)

# Sunstone

A 3D map of a Minecraft world in the browser, read straight from the world's own files. It never writes to them. On a Calcite server it keeps a copy of land only where something has changed that visitors aren't to see yet.

![A village on the water in evening light, in the browser](art/store/2-evening.jpg)

This runs beside a world folder, or on a [Calcite](https://github.com/ellipog/calcite) server as a plugin, with the players who are on.

## On a Calcite server

It needs a Calcite whose plugins can have web pages, which is plugin API 1.28: a nightly build from 27 December 2026 or later, or 1.2, which is planned for 9 January 2027.

1. Put `sunstone.calcite` in the server's `plugins` folder.
2. Start the server.
3. Open the address players join by in a browser, with its port: `http://play.example.com:25565`.

The first start fetches Minecraft's textures from Mojang, about 40 MB. The page says how far it's come, and the console says so if something's in the way. Then the map reads the whole world once before it shows any of it: some seconds for each gigabyte. What's built until that's done is on the map, also what hidden players build.

| | |
| --- | --- |
| `/map` | Gives a link that opens the map where you stand and signs you in. It works once, within 5 minutes |
| `/map signout` | Signs you out everywhere |
| `/map show all`, `/map show area X Z RADIUS` | For operators and the console: shows land as it is now, for a world made in advance, after WorldEdit, or after a backup was put back. **It also shows what hidden players have built.** It says so first, and does it with `confirm` at the end |
| `plugins/sunstone/sunstone.toml` | The settings, with a line on each. Save the file, and the map takes them in within half a minute |

| Permission | Lets someone | Who has it |
| --- | --- | --- |
| `sunstone.map` | Use `/map` | Everyone |
| `sunstone.see.hidden` | See players others aren't told of, and why they aren't | Operators |
| `sunstone.see.caves` | See what's under ground. The map can't show that yet | Operators |
| `sunstone.show` | Use `/map show`, and with it find out where hidden players build | Operators |

**Who's shown:** everyone but those who sneak, are invisible, are in spectator mode, are hidden by another plugin, or stand where the map shows nothing, as in a cave or a closed house. A vanish plugin hides someone through the service `sunstone.hide`, as `tests/calcite/vanish/` does.

**What moves:** players, with what they hold and wear, their blows and who's hurt, and the animals and other mobs within 32 blocks of a player whom everybody is shown. All other mobs stand where they were when a shown player was last near them, or when the plugin first ran, since one that moves would tell that somebody is near. `live-mobs = false` in the settings keeps all of them still. Somebody who hides close to somebody who's shown can still be given away by an animal that follows them, or by a blow from nowhere.

**Where the land changes:** what's built, dug or grown shows once a player whom everybody is shown is within 32 blocks of it. Until then the map stays as it was there, so it doesn't give away where somebody hidden is. A place where only hidden players go never changes. `hide-secret-building = false` in the settings lets the map show at once what hidden players change themselves, and with that where they are and what they build.

**Without HTTPS, anyone on the same network, or on the way between, can read the cookie `/map` gives you**, and see what you may see until you sign out. To have HTTPS, put a web server such as Caddy in front, have it pass on the `Host` it's asked for, and write its address in `calcite.properties` as `plugin-web-url`. That hasn't been tried yet.

**With `require-trusted-plugins=true`**, put `sunstone` in `trusted-plugins`, and this in `plugins/capabilities.toml`, which lets it see which blocks change:

```toml
[plugins.sunstone]
grant = ["action_audit"]
```

**Going back in time:** the plugin writes down every block that changes, from the first time it runs, in `plugins/sunstone/history`. That's as private as the world itself. Some 50 KB a day is usual with ten players on, and `history = false` turns it off. Visitors can't see any of it yet. Looking back still gives too much away: where a hidden way in is if a lantern, a chest or a sign hangs on it, where people dig a lot, and to about 64 blocks where others are looking. `show-history = true` turns it on all the same, for trying it out where nobody has anything to hide. What's been written down by then is there from the start.

**On Windows** Calcite can't restart without sending the players away, so the map is away too for the seconds that takes. After a crash Calcite doesn't start by itself again there, and the map is back once you or your own script have started the server. On Linux and macOS Calcite starts again after both, and players and the map stay through a restart.

**To build `sunstone.calcite`** you need Calx, Bun and a checkout of Calcite. It's for the kind of machine it's built on:

```sh
calx run --release tools/pack.calx -- ../calcite/plugins/sdk
```

**One file for Linux, Windows and macOS** is built on GitHub with each change to `main`, by `.github/workflows/plugin.yml`: it builds on each system, joins the builds with `tools/join.calx` and has Calcite pack them, as the plugin store asks for. It's the artifact `sunstone` of the run. A tag such as `v0.1.0` puts it on a draft release too.

## On a world folder

You need [Calx](https://calxlang.com), [Bun](https://bun.sh) and Minecraft's client jar for the world's version, which the textures come from.

```sh
cd web && bun install && bun run build && cd ..
calx build --release server/sunstone.calx -o sunstone
./sunstone PATH/TO/WORLD --jar PATH/TO/client.jar
```

Then open http://127.0.0.1:8123. Only this machine can reach it.

## Finding your way

| | |
| --- | --- |
| Move | Drag, or W A S D |
| Turn and tilt | Right-drag, Shift and drag, two fingers, or drag the compass. Press it to face north |
| Zoom | Scroll, or pinch |
| Time of day | Drag the sun round the stone |
| A block's name and a link to it | Click it, or press Enter for the one in the middle |
| Go somewhere | Type x and z over the coordinates |

### Player mode

**Player mode** lets you down to the ground, to walk about as a player does.

| | Keys and mouse | Phone |
| --- | --- | --- |
| Walk | W A S D | Left thumb |
| Sprint | Shift, or W twice | Left thumb, pushed all the way |
| Look about | Mouse, or the arrow keys | Right thumb |
| Jump | Space | The button. Blocks in the way are jumped by themselves |
| Fly | Space twice, then Space and Ctrl for up and down, Shift for faster, and scroll for how fast | The button twice |
| Crouch | Ctrl or C. In most browsers on Windows and Linux, Ctrl and W together close the tab, so the page has the browser ask first. C has no such trouble | |
| Go back | Esc, twice if the mouse is caught | Back to the map |

You're stopped by what stops a player, but doors don't. You can't go further into a cave than the map shows, since nothing past there has left the server.

### Shaders

| | |
| --- | --- |
| Standard | Soft light and sharp shadows |
| Classic | As the game draws it, without shadows |
| Toy | The world as a model on a table. How much is blurred, how large the sharp part is, where it lies and how strong the colours are can be changed |
| Ray traced | Light that comes off other blocks, lamps that throw shadows, stained glass that colours the light, mirrors in water, ice and metal, sunbeams, clouds, and leaves in the wind |

Ray traced sends rays through the blocks within about 94 blocks of the middle of the view, or up to 376 from further up, and lights the rest as Standard does. The picture gets cleaner for the first two or three seconds after you stop. It needs a graphics card that can draw to pictures brighter than white, and isn't offered without one. On an M-series Mac it took about 15 ms a frame at 1440 × 900, where Standard took about 10.

## Options

| Option | What it does | Without it |
| --- | --- | --- |
| `--jar FILE` | Minecraft's client jar, which textures and models come from | Needed |
| `--pack FILE` | A resource pack or a mod's jar whose look goes over the game's. Give it again for more, the topmost last | None |
| `--port N` | The port on this machine | 8123 |
| `--threads N` | How many threads read the world | 4 |
| `--memory N` | About how many megabytes to use, not counting the 30 to 50 it needs for itself. Each reading thread takes about 16 of them, and the rest keeps finished tiles and what they're made of | 192 |
| `--behind-proxy` | Tells visitors apart by the last address in `X-Forwarded-For` | By the address that connects |
| `--show-nether` | Shows the Nether and any other dimension with a roof | They're left out |
| `--on-demand` | Makes nothing before someone asks | The view from the spawn is made ahead, near and far |
| `--no-previews` | Draws no pictures for links to a place | A link to a place shows a picture of it in a chat |
| `--timings` | Says with each tile how long it took to make | Left out |
| `--pretend N` | Makes up N players who walk about near the spawn | None |
| `--report` | Prints how much is kept in memory every ten seconds | Left out |
| `--history DIR` | Shows the past that's kept in this folder, as from a Calcite server's `plugins/sunstone/history`. By itself it records nothing, since only a game says what changes | No past |
| `--record-only` | Keeps that folder in order, and shows none of it | Left out |
| `--history-days N`, `--history-megabytes N` | How long the past is kept, and how many megabytes of it. The oldest goes first. While someone looks at the past, it takes up to three eighths of `--memory` more, and as many threads again as `--threads` | 365, 2048 |
| `--history-hide-placed TIME`, `--history-hide-removed TIME` | What was placed and is gone again within the first was never there in the past, and what was removed and is back within the second was there all along. Give minutes, hours or days, as `"12 hours"`. **With shorter times hidden ways in show,** by whatever is moved or worked to open them, and that goes for all that's written down already, too | `"1 day"`, `"7 days"` |
| `--data DIR`, `--web DIR` | Where `blocks.json` and the built page are | `data`, `web/dist` |

## Links with a picture

A link such as `/at/160/71/800/190/324/36/9.4` opens the map at that place, and when someone pastes it in a chat such as Discord, a picture of that spot shows. The parts are x, y, z, how far off, which way and how steeply it looks, and the hour, with the dimension after them if it isn't the Overworld.

- **The server draws the picture itself**, with no browser and no graphics card, from the same tiles any visitor is sent. Mobs and players are never in one.
- **It takes 0.1 to 0.5 seconds of one core** on an M4, and what it needs has to be read first. A place nobody had looked at yet took 0.2 to 1.7 seconds in all, and up to 6 on a very busy machine. After 5 seconds of reading it's drawn with what there is.
- **One is drawn at a time.** What it needs goes after what visitors look at, and an address that asks for more than 10 in a row gets one every 6 seconds, new or not.
- **It comes 2 seconds after it's asked for, or 4 if it took longer than that.** One that's been drawn before comes no sooner, so nobody can tell that somebody else has looked there.
- **It needs room.** With 4 threads that's `--memory 160` or more, and with 2 it's 128. With less there are no pictures, and the server says so when it starts.
- **Behind a web server**, send on the `Host` that was asked for, or `X-Forwarded-Host`, and `X-Forwarded-Proto` for HTTPS. The picture's full address is made of those.

## Running it for others

Sunstone only listens on the machine it runs on. To let others in, put a web server such as nginx or Caddy in front of it, on the same machine. **Don't open its port to the internet by itself.** It has no HTTPS, and it doesn't time out a visitor who connects and then says nothing.

What follows is worked out from what the server lacks, and hasn't been tried behind either of them yet. In the web server in front:

- Send everything on to `http://127.0.0.1:8123`, and start Sunstone with `--behind-proxy`. Without that, all visitors count as one and share one visitor's limits and place in line.
- Don't cache what it sends. A cache would tell how lately somebody else has asked for a place, and Sunstone takes care not to.
- Have it add the visitor's address to `X-Forwarded-For`. Only the last address in it is trusted.
- Don't buffer `/events` or `/tiles`. Both send a little at a time.
- Limit how long a request's head may take and how large it may be. 10 seconds and 8 KB are plenty.
- Limit how many connections one address may have. 32 is plenty.

On the machine:

- **Memory:** at its busiest it takes `--memory` plus 30 to 50 MB, and about a quarter of a megabyte more for each visitor who's there at the same moment. When it's quiet again it gives much of that back. On a Mac, `ps` and Activity Monitor's "Real Memory" also count some of what it has given back.

  | Options | At its busiest | At rest | Finished tiles kept |
  | --- | --- | --- | --- |
  | None | 240 MB | 165 MB | 55 MB, enough for five visitors in five places |
  | `--memory 128` | 170 MB | 90 MB | 20 MB, enough for one or two |
  | `--memory 32 --threads 1` | 100 MB, as it starts | 50 MB | 7 MB, less than one view |

  With less, the map works the same, but coming back to a place takes as long as the first time.
- **Many visitors:** 500 at once, all moving, used about four cores here and saw near tiles in about 11 milliseconds, and in 45 for one in twenty. Far land nobody has looked at before can take seconds while many explore new places at the same moment.
- **Processor:** `--threads 1` or `2` leaves more for the game if both share a small machine. New tiles come more slowly then.
- **Files:** it only reads the world, so it can run as a user who can't write there.

## What visitors can see

- Blocks near open sky, and the mobs that stand there. Ores, caves and rooms deeper in never leave the server.
- A dimension with a roof has no open sky, so no rule can tell a hall someone built from a cavern. **With `--show-nether`, closed halls there may show.**
- `--timings` says a little about how much is stored in a tile, and whether somebody has asked for it before. Leave it off on a map others can reach.
- How fast an answer comes says nothing about what's hidden, nor whether somebody has looked at a place, with one exception: **anyone who tries can find out that somebody has looked at a region of 512 × 512 blocks, or one beside it, since the server started or let go of it.** Not where in it, nor who.
- Somebody who can change a block in the game can find out a little more: whether anyone has looked at that very spot from near. They may be sent the tile as it was before, or told of a change that only shows from near, and both only happen if somebody has had that tile.
- The map gives each browser a cookie with a random name, which lasts until the browser is closed. All it's for is that coming back to a place is quick. For the same reason the page keeps up to 128 MB of what it was sent in the browser's own storage. It never leaves the browser.

`tests/hidden/` tries to find what's hidden from what the map sends. Its `all.calx` runs everything and says how.

## The parts

- `server/`: reads chunks and serves tiles, in Calx.
- `plugin/`: the plugin for Calcite, which starts the map's server and tells it of players and blocks, in Calx.
- `web/`: the page, in TypeScript and WebGL 2, with no libraries. `web/src/walk.ts` is how someone walks, `web/src/looks.ts` the shaders to choose from, and `web/src/rays/` the ray traced one. `bun test` in it tests the walking.
- `data/blocks.json`: the game's block states, and which sides of each are closed, written from Calcite's own tables by `tools/blocktable/`.
- `tools/`: measuring, checking and taking pictures.
- `tests/`: the server's own tests, and those for what's hidden. `tests/preview.calx` is for links with a picture, and `tools/preview_load.calx` measures what they cost everyone else.
- `docs/contract.md`: what the parts agree on, and `docs/calcite.md` the same for a Calcite server.
- `docs/history.md`: how the past is kept, and what keeps it from telling what's hidden. `tests/history/all.calx` checks that.

## License

Sunstone is open source under the [MIT License](LICENSE). The font, Familjen Grotesk, is under the [SIL Open Font License](web/familjen-grotesk.LICENSE).

Not an official Minecraft product, and not approved by or associated with Mojang or Microsoft.
