# Sunstone on a Calcite server

This is what the parts agree on when the map runs with a [Calcite](https://github.com/ellipog/calcite) server. [contract.md](contract.md) has the rules for the map itself, and all of them hold here too. Change this file only together with every part that relies on it.

## Three parts

| Part | Where | Does |
| --- | --- | --- |
| **Calcite** | Its own repository | Lets a plugin have web pages on the game's port. It knows nothing of maps |
| **The plugin** | `plugin/` here | Starts the map's server, tells it who's where and what changed, and has `/map` |
| **The map's server** | `server/` here | Everything else, as it does without Calcite |

The map's server is a program of its own. A plugin's memory doesn't last from one call to the next and its time is counted in milliseconds, so it can't be the server. A slow map can't slow the game down either, or take it along if it crashes.

An owner puts one file, `sunstone.calcite`, in `plugins/` and starts the server. The page, the table of blocks and the map's server are packed inside it. The plugin unpacks them to `plugins/sunstone/` the first time, and again after an update. The map is then at the address players join by, in a browser: `http://play.example.com:25565`. No other port has to be opened.

## Pages on the game's port

Calcite's plugin API gets a feature `web` and a capability `web`. Any plugin may use them.

| Function | Does |
| --- | --- |
| `web_route(path, address)` | From now on requests under `path` go to `address`, which must be on this machine: `127.0.0.1` or `[::1]` and a port. `path` starts and ends with `/`. The longest path that fits wins. An empty `address` gives the path up. `conflict` if another plugin has the same path |
| `web_url(connection, path)` | Where that player's browser finds `path`: by the setting `plugin-web-url`, or else the host and port they joined by. `denied` where that can't be known |

- **Off the tick.** The server's main thread only sees that a connection speaks HTTP and hands it on. Another thread does the rest, so a hundred visitors don't cost a tick anything.
- **Whole HTTP/1.1.** Many requests on one connection, bodies, answers that go on for hours such as server-sent events, and WebSockets.
- **Who asks.** It takes out every `X-Forwarded-For`, `X-Forwarded-Host`, `X-Forwarded-Proto`, `X-Real-IP` and `Forwarded` a client sent, and puts in its own.
- **Limits** on connections in all and from one address, on how long and how large a request's head may be, and on what waits for a client that doesn't read.
- **Resource packs** go on as before, on the same port. Theirs are asked for by a SHA-1 and come first.
- **Without an answer** from `address`, it's a 503 with a line that says the page isn't up yet.
- Settings: `plugin-web` (on unless it's turned off), `plugin-web-url`, `plugin-web-bind` for a port of its own, and `plugin-web-connections-per-address`.

## Starting the map's server

1. As it loads, the plugin looks in `plugins/sunstone/run.json` for a server that's still there. After a reload or a hot restart there is one, and it goes on.
2. Otherwise it starts `plugins/sunstone/sunstone` with the world's folder and `--linked plugins/sunstone`. The plugin writes `link.key` there first, 32 random bytes in hex that only this user may read.
3. The server listens on a free port of `127.0.0.1` and writes `run.json`: `{"port": 51234, "pid": 812, "version": "…", "folder": "…"}`. The plugin keeps `start.json` with `{"pid", "folder"}` of the one it started last.
4. The plugin says hello, and calls `web_route("/", "127.0.0.1:51234")`.

**When it ends.** Calcite stops calling plugins while nobody has been on for a minute (`pause-when-empty-seconds`), so silence alone doesn't mean that the game is gone. `hello` has the game's process ID, and `started`, the time in milliseconds when it loaded the world. That one stays the same when the plugin is loaded again, and tells a change that isn't saved yet from one that a crash or a backup undid. A server that can't keep up gives plugins little or no time either. So after 60 quiet seconds the map's server ends only if that process is gone. Otherwise it stays, and the map is there on an empty server too. After 10 quiet seconds it shows nobody, as nobody knows where they are.

Its output goes to `plugins/sunstone/log.txt`, and what an owner must know is passed on to the game's console.

**Textures.** Without `--jar`, a linked server fetches the client jar for the world's version from Mojang, the first time only, checks its SHA-1, and keeps it in `plugins/sunstone/cache`. `download-textures = false` turns that off, and then `jar` must name one.

## The link

The plugin sends `POST` requests to the map's server at paths under `/link/`, with `Authorization: Bearer KEY`. The server takes them only with the key, only from this machine, and only without an `X-Forwarded-For`, which Calcite puts on everything that comes from outside. Anything else gets the same 404 as a page that isn't there.

| Path | Body | When |
| --- | --- | --- |
| `/link/hello` | `{"version", "server", "started", "changes", "whole", "gaps", "settings"}`. `gaps` has between which of its ticks the game ran without the plugin, and `whole` the dimensions of which all is known that has changed since its first tick: see "Land that waits" | At the start, and when settings change |
| `/link/players` | `{"players": [PLAYER…]}`, and `hands` if the last answer asked for it: see "Land that waits" | Four times a second while anyone's on or was a moment ago, and every 20 seconds otherwise. Not before all the changes that were waiting have been passed on |
| `/link/near` | What's round some of the players, in bytes. See "Mobs that move" | Four times a second, for those whom the last answer to `/link/players` named, and never otherwise |
| `/link/changes` | Blocks that changed, in bytes. See "History" | As they come, a few times a second at most |
| `/link/signin` | `{"token", "uuid", "name", "may": ["hidden", "caves"]}` | When someone uses `/map` |
| `/link/signout` | `{"uuid"}` | On `/map signout`, and when a player loses a permission |
| `/link/show` | `{"dimension", "area", "at"}`: see "Land that waits" | On `/map show`, from the command itself, so also on an empty server that has paused |
| `/link/arrival` | `{"dimension", "at": [X, Z]}`: somebody is about to be there. See "Land that waits" | As a player joins, is teleported or comes back to life |

An answer may be `{"viewers": 3, "say": ["…"]}`: how many are looking, and lines for the console. Only the answers to `/link/hello`, `/link/players` and `/link/changes` have such lines, as the plugin reads those each time. So on an empty server that has paused they wait until somebody comes. That of `/link/signin` has `uuid`, `token` and `may`, and that of `/link/signout` has `uuid`. That of `/link/players` has `near` and `wants` too: see "Mobs that move". With `hide-secret-building = false` it has `"hands": true` as well.

- `/link/players` has `"at"`, the time in milliseconds. A list that's older than the last one is dropped.
- **Nobody is shown after 10 seconds without a list**, since nobody knows any more who's hiding.
- **What has changed goes first.** Right before each list the plugin sends all the blocks that have changed until then. `"after"` has which of those have to be in before the list is gone by, and one that comes too early waits for them: `{"minecraft:overworld": {"log": 1, "to": 8123}}`. `"unsure"` names the dimensions of which not all could be read yet, as in the middle of a large edit.
- **A new roof counts at once.** A place is open if it was as its tile was last worked out, and if nothing that was put since may have closed it. Under the open sky only a block straight above can do that. Under a tree or beside a cave's mouth it's any within 16 blocks. As long as that isn't sure, a player is shown where they last were for sure, for 3 seconds at most, and then not at all.
- **Whoever hides is gone at once.** Sneaking, being invisible and where they are come from one look, and game mode, vanishing and what other plugins say from after it. A look that's older than 1.5 seconds doesn't count, so nobody is shown at an old place as the game catches up.
- **The plugin looks at players as a tick begins**, before the mobs have their turn. The game calls no plugin in the second half of a tick, and none at all while it's behind. So on a server that can't keep up for more than 10 seconds, nobody is shown until it can.
- When changes were lost, nobody is shown in that dimension for 10 minutes: a new roof may have been among them.
- `"others"` has where those are who aren't in the list yet, or not just now, as somebody who has only just joined: `[["minecraft:overworld", X, Z]…]`, without a name. It's only for the land round them: see "Land that waits".

**What isn't saved yet.** The game passes each change on once, so the map's server keeps those that the game may not have saved, in `plugins/sunstone/unsaved`. One that starts while the game runs on, after a crash or for a new setting, reads them first, and until then it shows nobody.

- **A body is written down before it's answered.** Without an answer the plugin sends it again. It isn't synced to the disk: if the machine goes down, so does the game.
- **`changes` in `hello`** says how far the plugin has had an answer: `{"minecraft:overworld": {"log": L, "to": N}}`, with the same numbers as in the address of `/link/changes`. If what was kept doesn't reach that far, because it's gone, broken or couldn't be written, those changes count as lost. A dimension that isn't in there has had no changes.
- **A change is let go of once the chunk on the disk has it**: the same block is there, and the chunk was written after the change came. The time alone wouldn't do, since a chunk may have been copied before the change and written after it. How often the game saves doesn't matter, nor whether saving is turned off.
- **It stays small.** When the newest file has 4 MB, or is 10 minutes old, everything that still isn't saved is written to a new one, and the older ones go.
- **Another `started` is another run.** By the time the plugin says it, the world on the disk is the one that the game goes on from, after a stop, a hot restart and a crash alike. So what the last run hadn't saved is forgotten. Changes with another `run` than the last `hello` get 409 with `{"again": true}`, and the plugin says hello again.
- **The version is looked at again on each hello.** The game can be updated while the map runs on, and then the same numbers are other blocks. Until both are of one version, a block that changes counts as one that nobody sees past, and its players are left out.
- **The record of the past gets none of this.** It's given what changes on the map, once it does: see "Land that waits".
- It's as private as the world, so only this user may read it. It goes when the game has stopped.

A `PLAYER` is what `/events` sends for one, but with the name of its dimension and no `id`, and with `uuid` and `hidden` added: a list of why they shouldn't show, from `sneaking`, `invisible`, `spectator`, `vanished` and `asked`.

`skin` is `wide/NAME` or `slim/NAME` for one of the jar's own, and `wide/HASH` or `slim/HASH` for a player's own, where `HASH` is the hex name of its picture at Mojang. `health` is what they have left, `swings` counts how often they've swung an arm, and `dying` is true for the second in which someone who has died lies there.

## While it starts

The server listens before it's ready. Until then `/world.json` answers 503 with `{"starting": "textures", "share": 0.42}` while the client jar comes, `{"starting": "world"}` as it gets ready, and `{"starting": "reading", "share": 0.42}` while it reads the world for the first time: see "Land that waits". As long as that goes on there's a file `plugins/sunstone/reading`, by which the plugin knows what to say to `/map` and `/map show`. If it can't get the jar it's `{"stuck": "textures"}`, with no reason: that's in the game's console, for the owner.

## Who's shown

The plugin sends everyone, and **the map's server decides who each visitor is told of**, in one place. A player is left out for ordinary visitors, with no count or gap that shows it, if:

- anything is in `hidden`, unless the owner turned that reason off,
- or they stand where a mob wouldn't be sent: a cave, a closed room, or anywhere under a roof in the Nether. That goes by the last save with the changes since, or someone who has just roofed themselves in would show until the next save.

Someone who comes out of hiding shows up where they are then, and never with a trail from where they were. Another plugin can hide a player through the service `sunstone.hide`.

- **In `/events`** a session with `hidden` gets those players too, each with its `hidden` list. Nobody else gets the field or the player. The signed-in player has `"you": true`. No one is sent a `uuid`.
- **An `id` tells nothing.** It's picked at random and is a new one each time someone comes out of hiding, so ids that are skipped or come back don't say that anyone was there.
- **Skins** come from the map's own server, at `/skin/HASH.png`. It gets them from `textures.minecraft.net` and nowhere else, takes only a PNG of a skin's size, and keeps them in `cache`. What's fetched for those who may see hidden players is kept apart and fetched apart, so it says nothing to others. A session is only given the skin of a player it has been told of. For any other hash the answer is the same 404, whether or not that player is on. With `download-textures = false` everyone has one of the jar's own.

## What players do

A player in `/events` has more than a place, for anyone who's told of them:

| Field | Is |
| --- | --- |
| `light` | The light where they stand, as a mob's |
| `swing`, `hurt` | How often they've swung an arm and lost health. It counts from 0 with each new `id`, so it says nothing of the time before |
| `dying` | `true` for the second in which they fall over |
| `wears` | What they hold and have on, laid out as a mob's. It's only sent to whoever has looked there for a moment, and only when it isn't what they were told last |
| `pose` | Also `sitting`, for one who rides something, to whoever has looked there for a moment |

Nobody is told how much health someone has, nor who hit whom.

## Mobs that move

Mobs come from a copy that tells nothing (see "Mobs that stand still"), and those near a player come from the game. `server/alive.calx` decides which, in one place.

**The rule.** An animal that moves says that its chunk is loaded, and so that somebody is near. So a mob is live only while all of this holds, and it's the same for every visitor, staff too:

- it's within 32 blocks of **a player whom every visitor is shown at that moment**, and in the same dimension,
- it stands where a mob is sent, by the last save with the changes since, as players do,
- something of it can be seen, and it's one of the nearest 200 of those to that player, and one of 1,000 in all.

**Why 32 blocks.** The game lets an animal with nobody within 32 blocks stand still after five seconds. Within that, the player who's shown is reason enough for all it does. Further off, one that strolls would say that somebody else is there.

**What's shut in decides nothing.** Mobs in caves and closed rooms are left out before anything is counted, sorted or asked about. The plugin sends all there is round a player, as the game gives it, and a thread of its own sorts that (`Sorter`), so no answer waits for it. The plugin's own limit on the time for that is there only so that the game doesn't stop it: it takes tens of thousands of entities round the shown players.

**When it no longer holds:**

- If the player hides, leaves or walks away, the mob stays where each visitor was last shown it, and nothing is said of it any more.
- If it isn't there any more though a shown player would see it, it's gone: it has died, walked into a closed room or become invisible.
- Once a shown player is near again, it goes on from where it is by then, as a new one: the old one is `gone`, and the new one has another `n` and another `id`.

**Nobody can tell whether, or where, others look:**

- Lists of mobs are the same whether anybody looks or not. They never have a live mob in them, or where one was.
- The answer to `/link/players` names whom the plugin is to look round: `"near": ["UUID"…]`, the players who are shown to everybody, as long as any visitor looks at mobs at all. With more than 40 they take turns, in the order of their UUIDs. While nobody looks it's empty, and nothing is read.
- Whoever begins to look is told of the first mobs after eight rounds, some two seconds, and of 24 more in each round after that, the nearest to the middle of their view first. That's as long as it takes if nobody has looked before. Each mob is described anew for them, so nothing they're told is from before.
- `wears` and `sitting` are only known while somebody looks, so they're told by the same rule.
- Arm swings are always counted.

`"wants": [HANDLE…]` in that answer has the entities to describe, by the game's own handles, at most 26 at a time: those that somebody waits for, and one or two whose description is old. All of them stand in the open. Those that can't be seen come last, as only their description says whether they wear anything.

**`/link/near`** is little-endian. `u8` 1, the `u8` length and name of the dimension, the `i64` time in milliseconds. Then:

- the `u16` count of players, and for each the two `u64` halves of the UUID, `u8` flags (1: all that's round them is here; 2: what they have on is here, and not only what they hold), the `u8` count of items, and for each the `u8` place (0 and 1 for the hands, 2 to 5 from the feet to the head), the `u32` length and the item's NBT,
- the `u32` count of entities, and for each the 96 bytes of the game's own record of it (`EntitySnapshot`). It's all there is in the boxes round these players, and may have one twice. Players are among them, and say where each was at that moment: what was round someone before they went far says nothing of where they are now,
- the `u16` count of entities that are described, and for each the two halves of its UUID, the `u8` length and name of its type, the `u32` length and all that's saved of it,
- the `u16` count of types, and for each the game's `u64` number for it, and the `u8` length and its name.

The map takes 1,400,000 bytes in one body, so the plugin begins another one before that. Each has some of the players with all that's round them, or only descriptions: those are made in another tick, so how long looking took shows in nothing. More than some 9,900 entities round a single player don't fit, and then no mob near them is told of.

The plugin looks round players at the end of a tick, when the game has just been through all mobs: at its beginning that takes several times as long. If the mobs took more than half of the tick, the game leaves the plugin out, and the next tick will do. **On a server where they always take that long, animals stand still on the map.** Players don't: where they are is looked at as the tick begins.

If the game stops the plugin three times in a row while it looks round players, it leaves that for 65 seconds. The game turns off a plugin that's stopped five times in a minute.

A word counts for 0.9 seconds, or for three times as long as from one word to the next if the game is slow, up to 8 seconds.

**To the page.** The first event of a stream is `you`, a random name that only this stream is given. With it the page says where it looks, and again whenever that changes: `POST /look` with `{"you": NAME, "at": [DIMENSION, X, Z], "reach": BLOCKS}`. A reach of 0 is for a page in the background. The answer is always 204, whether or not there's such a name. Then `mobs` events come with the `players`, and only when something has changed:

```json
{ "new": [{ "n": 0, "dimension": 0, "id": 1099511700000, "type": "minecraft:cow", "at": [160.5, 71, 800.5], "turn": 90 }],
  "go": [[0, 25, 0, -3], [1, 0, 0, 0, 90, 0], [2, 4, 0, 0, 90, 0, 240]],
  "still": [3], "gone": [4], "hurt": [0], "dying": [5], "copy": [[0, 712345678901]], "away": [712345678902] }
```

| Part | Has |
| --- | --- |
| `new` | Mobs that weren't told of yet, or look otherwise by now, as a tile's list has them. `n` is a number for this visitor alone |
| `go` | For each that moved: `n`, how far along x, y and z in hundredths of a block, and if it turned, `turn` and `tilt`, and if its light changed, `light` |
| `still` | Those that stay where they are from now on, or are out of view |
| `gone` | Those that aren't there any more |
| `hurt`, `dying` | Those that lost health, and those that fall over |
| `copy` | Which mob in the lists is one that's told of here: `n`, and its `id` there. The page leaves that one out |
| `away` | The `id` of each mob in the lists that isn't there any more, though a shown player would see it. The page leaves it out |

`copy` and `away` are only about places in the open near a shown player. An `id` in an event is random and for this visitor alone. It says nothing of the game's own number or UUID.

**What someone can still learn:**

- What a mob does because of somebody hidden close to somebody shown. It may follow the food they hold, attack them, or be hit, pushed or killed with nobody there to see. The same goes for a player who's shown.
- When a shown player comes back to a place, animals that have moved since say that somebody was near meanwhile.
- The first time a shown player is near a place, animals there may have changed since the plugin first ran, which says that somebody was near at some time.
- That something is being built near a shown player who's under a tree, a roof or in the Nether, even by somebody hidden: they and the animals there move once a second instead of four times. So they do while a very large edit is made anywhere in their dimension.
- That the game itself is slow, as everybody who plays there can tell. Thousands of mobs in one place make it so, shut in or not. Animals stand still on the map from half a tick on, which players can't tell yet.
- That there are more than some 9,900 entities within 32 blocks of somebody, as no mob near them is told of then.
- Whether another visitor began to look within the same few seconds, if both have more than a hundred mobs in view: they're described 24 at a time for all. And whether somebody else has looked for long, if the mobs in the open carry so much that describing all of them takes more than ten seconds: after that long a mob is told of as it was last described.

## Mobs that stand still

The game saves the mobs of chunks that are loaded, so lists made from its saves would tell where somebody is, hidden or not, to whoever asks after each save. On a Calcite server they come from a copy of the game's files instead, in `plugins/sunstone/mobs`, which `server/shepherd.calx` keeps:

- **It's taken whole as the plugin first starts**, and kept on the disk. So no list is read at a time that somebody's asking picks, and a restart is no way to look again. Until it has been taken, `/entities` answers 503.
- **A mob changes in it only within 31 blocks of a player whom every visitor is shown** at the moment a save is read. What's kept there is put as it is now, and all else stays. All other saves change nothing: not a byte, nor a tag, nor when an answer is made.
- **A mob that somebody hidden brings is there twice.** It stays at its old place until a shown player comes near that, and is at the new one as well. That it's the same one would say where they came from, where nobody who's shown has been.
- **One that a shown player would see isn't there any more goes**, whether it died or walked on out of their sight.
- **Land that's new brings its mobs along once**, within a minute of the land itself, which visitors see anyway. What comes to be in older land later doesn't show, or it would say that somebody's there.
- Land that was explored while the map wasn't running brings its mobs along as the map starts, and not when somebody next goes there.
- Another world, by its seed, begins a copy of its own, and what was kept of the last is put aside. **If the seed, or anything else, can't be read at a start, the copy stays as it is.** If it can't be written down that the copy was taken, there are no mobs in that dimension, as the next start would take it again.
- **A mob's `id` in a list** is worked out from its UUID and its place with a key of the server's own, in `plugins/sunstone/mobs.key`. It's the same after every start, and another one as soon as the mob is kept elsewhere.

What it costs: far from everybody who's shown, animals stand where they were when the plugin first ran, whatever has become of them. The copy is as large as the world's `entities` folder. It's as private as the world.

Beside a plain world folder nobody is hidden, and the lists are the game's own, with ids that count from 1.

## Land that waits

A chunk that changes says that somebody is there: that they build, or only that they're near, as plants grow and water runs where chunks are loaded. So on a Calcite server the map doesn't show what the game has saved, but what has become public of it. `server/warden.calx` keeps to the rule, and `server/land.calx` has the one place that says which version of a chunk may be read.

**The rule.** A chunk is renewed only while **a player whom every visitor is shown is within 32 blocks of it**, sideways and to its edge. It's the distance for live mobs, so land and animals change together. Everything else waits, whoever or whatever changed it: a hidden player, water, a command, or a shown player who changes something far away. Nothing tells of a change that waits: no tile, list, overview, picture, tag, size or event, and not the past.

- **Who counts as shown** is what "Who's shown" says. Somebody who sneaks, or is in a cave or a closed room, doesn't. With `show-players = false` it's whoever would be shown if players were.
- **What a shown player did last still comes.** The game saves a chunk up to ten seconds after it has changed. So the first save within a minute after they've gone is taken, without whatever has changed since they went.
- **What comes, comes whole:** all that has changed in the chunk since it was last renewed, whoever did it, one to three seconds after the game has saved it.
- **At the very first start** the map reads the whole world once, and then everything that's saved by that moment is public, all of it at once. **That has in it what hidden players have built until then,** also while it was being read. So it is with dimensions that have a roof when `show-nether` is turned on. Another world, by its seed, begins anew, and what was kept of the last is put aside. "The first reading" has the rest.
- **New land is on the map once somebody shown has been near it,** and so is a new dimension.
- **What changed while the game ran without the plugin shows as it is now**, new land too, except in chunks that were waiting already. Nobody was there to see who did it. That only counts if it's sure:
  - As the game stops, the plugin writes down the game's tick and the time in `plugins/sunstone/runs.json`, and as it's there again in a new process, those too. Only what was saved between the two counts, by both of them, from five seconds after the stop on. Each chunk in the game's files has the tick and the time at which it was saved. The tick only ever goes up by one, or stands still, as with `/tick freeze`. `/time set` doesn't touch it, and `/tick sprint` only makes it go faster.
  - After a crash or a kill there's no word of a stop, and a hot restart isn't one. A crash of the map's server or a late call has nothing to do with it either. Then a chunk that has changed stays as it was, from its copy or from what has changed. If neither has it, it's missing until somebody shown goes there.
  - So after a crash of the game, what's built without the plugin waits as well. It also waits if the plugin was taken out while the game ran.
  - **After a backup is put back** the tick is lower than it was, so none of the land counts as changed without the plugin. The backup may have what somebody hidden had built by then, and nothing says where. So wherever the land isn't as the map last had it, it stays as it was on the map, or is missing, until somebody shown goes there or the owner uses `/map show`.

**Where it's kept.** `plugins/sunstone/land` has a folder for each dimension. `r.X.Z.pub` has some 24 KB for each region: for each chunk where the public version is in the game's own file, when it was saved, its sum, and when it became public. **All that's public is finished land, and has a sum or a copy.** Whatever becomes public is read in that same step. Nothing else is needed as long as the game's file has that version. The map reads a chunk there only if the file still says so before it's read and after, so nothing new gets through by mistake.

- **Copies.** The game may save a chunk within a tick or two of its first change. So all chunks within 12 of any player, hidden or not, are copied to `r.X.Z.mca` beside it before that. Where somebody joins or is taken somewhere else, the plugin says so at once, in `/link/arrival`: the game writes the land there anew within half a second. Where something changes or is saved with nobody near, as in chunks that are always loaded, round an ender pearl, or in what a command or another plugin pastes, that chunk and all within 6 of it are copied at once. Copies that say the same as the game's file go once nobody is near, within two or three minutes. Nobody can tell: tags go by what's in an answer, and the time that's given for a chunk is that at which it became public.
- **If a copy comes too late,** the old version is fetched from where it was in the game's file, which often has it for some seconds more. It's known by its sum, as a later version may lie there too. If the game suddenly says nothing though somebody is on, as in a hot restart, the map looks for such chunks twenty times a second. If it's gone from there, it's made from the new one by putting back all blocks that have changed, and the light with them. The game's list of changes has nothing of biomes, so one that a command changes in just that moment may show. If not all that changed is known, that chunk is missing on the map until somebody shown goes there. It's never the new one. `late` in the folder counts how often each of the three happened. Chunks the game hasn't finished making aren't on the map anyway, so they don't count as missing.
- **When all that changed is known:** the game's list of changes begins anew with each run, also after a hot restart, and what changed in the last quarter of a second before that is never told. It also holds only so many. The plugin asks for it as the first tick starts, before anything happens in it, and says in `hello` for which dimensions that was so, as `whole`. After a hot restart the new process plays on for three seconds before a plugin may say anything, and what changed meanwhile is read once they're over. So a chunk is only made from the list if the map has seen that the game's file still had the public version after this run began, and if the list hasn't run over since. The map looks at all chunks for that as the very first thing it does, and again and again while the game says nothing, as at a hot restart. Land that's made new isn't in the list either, but whatever is public was finished before. If the game is of another version than the map's table of blocks, as after an update, its numbers may be other blocks, and nothing is made from the list. If the map's server was killed, nothing is made from the list until the game starts again.
- **Where a shown player is,** the old version is had back just the same before a chunk is renewed, as the past goes by what's different.
- **What it takes:** a copied chunk takes what it takes in the game's files, 4 to 12 KB for most. That's up to 625 chunks, some 5 MB, for each player who's far from all others, and what waits stays until somebody shown goes there.
- **If the disk is full,** or the folder can't be written, the map stays as it is, or a chunk goes missing on it, and the console says so. Nothing that changed meanwhile is taken as public at the next start.
- It's as private as the world, so only this user may read it. Deleting the folder makes everything public that's saved, as at the first start.

**The first reading.** Without a sum a chunk could only be left out once the game has saved it anew, as it does wherever anybody arrives. The hole would say where somebody is. So nothing is on the map before all of it has been read.

- **Until then the map isn't up,** for nobody: `/world.json`, tiles, lists, overviews, pictures and events all answer 503, and the page and the console say that the world is being read. The page says how far it's come, in percent of the bytes. Nothing says which part of the world that is.
- **It goes in rounds** (`server/survey.calx`), on as many threads as `threads` says, which only get what time nothing else wants. The first reads everything, and each after that what has been saved meanwhile, until that's eight regions or fewer, or no less than the time before, and six times at most. The last round is up to `server/warden.calx`, right after the plugin has said where everybody is. It takes a moment even in a large world, as it only reads what's new. Then all is opened in one step, and all chunks round every player are copied with that.
- **What was saved after the plugin's last word,** or has changed and isn't saved yet, is copied as it's read. One that's saved while it's being read is read again. So nothing's left out because somebody is there.
- **A stop in the middle** loses nothing: what has been read is kept, and counts once all of it has been. If the map's server starts again while the game runs on, the land opens a minute after that at the earliest. By then the game has saved what the last server was told of.
- **A chunk that can't be read,** or that the game hasn't finished, isn't on the map. It comes like new land once the game has made it and somebody shown is there. One in a file of its own, as those over a megabyte are, has no sum, so it has a copy from the first.
- **How long it takes,** on one thread of an Apple M-series Mac, with files that were in memory already: 3.5 seconds for each gigabyte of region files, and 14 on its slow cores alone. With the usual two threads it's half of that. A slow disk may take longer than the rest: at 150 MB a second it's 7 seconds for each gigabyte.

| Region files | One thread | Slow cores alone |
| --- | --- | --- |
| 1 GB | 4 s | 14 s |
| 10 GB | 35 s | 2 min 20 s |
| 100 GB | 6 min | 23 min |

**The past** hears of a change once it shows, with that time and never the real one. It's told the difference between the old public version of a chunk and the new one. The history is also told from when to when each chunk stands still, which goes by where shown players are and by nothing else: a chunk that the last of them has left stands still a minute later, whether anything in it waits or not.

**With `hide-secret-building = false`** a chunk is also renewed once a player has changed something in it with their own hands or by a command, wherever they are. Everything else still waits. **That gives away what hidden players build, where and when, and so where they are.** `"hands": {"minecraft:overworld": [[X, Z]…]}` in `/link/players` has those chunks. Turning it off or on shows nothing by itself.

**Having it shown all the same.** An owner may want land on the map that no shown player will be near for a while:

- a large world that was **made in advance**,
- something that was **pasted or changed far away**, as with WorldEdit,
- the whole world, after **a backup was put back**: until then much of the map is as it was before that, or missing.

| Command | Shows |
| --- | --- |
| `/map show all [DIMENSION]` | All land of a dimension as the game has saved it |
| `/map show area X Z RADIUS [DIMENSION]` | The chunks within so many blocks of a place, 10,000 at most |

- **It shows what hidden players have built, too.** So whoever may use it can find out where they build and have been. That's what it says first, and it only does something with `confirm` at the end.
- The console can use it, and whoever has `sunstone.show`. That's operators, unless a permissions plugin takes it from them.
- Without a dimension it's the one an operator is in, and the Overworld for the console. The Nether has to be on the map already, by `show-nether`.
- **It counts once,** for what the game had saved when it was asked for. Whatever changes later waits again. The game may take ten seconds to save something, so wait that long after pasting.
- The past gets the change with the time of the command.
- **It says nothing of what waited:** the answer is the same and comes at once, whether anything did or not, and no log has how much it was or where. It doesn't say when it's done either.
- `POST /link/show` has what's asked for: `{"dimension": "minecraft:overworld", "area": [X, Z, RADIUS], "at": 1798152686792}`, or no `area` for all of it. `at` is when, in milliseconds: nothing that's saved after that second counts, however late it comes. The plugin says it again until the map's server has answered.
- **A large world is gone through bit by bit,** half of the time, so it shows region by region. What's left is in `plugins/sunstone/land/asked`, and is gone on with after a stop.
- **While the world is being read for the first time** it says so and does nothing, as all of it is shown after that anyway.

**What someone can still learn:**

- When a shown player comes to a place, what has changed there says that somebody was there, or that chunks were loaded. Not who, and not when, but that it was since a shown player was last there.
- What happens within 32 blocks of a shown player shows as it happens, also if somebody hidden does it.
- A block at the edge of a renewed chunk may have changed because of one beyond it that still waits: a fence that joins on to it, or water that comes from there. The light of a lamp doesn't cross over, since only lamps that are sent give any. But daylight that comes in under a roof or a tree from the side may be less or more than what's shown beyond the edge explains.
- At an edge between a renewed chunk and one that waits, a building may be cut off.
- If a chunk is missing that was there before, its old version was lost while somebody changed something there.
- That a very large edit is going on somewhere in a dimension, also one that somebody hidden makes: what changes near shown players then shows after three seconds or so instead of one and a half.

## Signing in

`/map` gives a link to where the player stands, looking the way they look: `http://HOST/at/X/Y/Z/…#key=TOKEN`.

- **The token is after the `#`**, so it's never in a log, a preview or a `Referer`. It works once, within 5 minutes.
- The page takes it out of the address bar at once and trades it at `POST /signin` for a cookie: `HttpOnly`, `SameSite=Strict`, for 7 days, and `Secure` when the page came by HTTPS.
- **`POST /signin`** with `{"key": "TOKEN"}` gives the cookie and `{"name", "uuid", "may": ["hidden", "caves"]}`, or 403 for a link that's used up, too old or never was one, all alike.
- **`GET /signin`** gives the same for whoever has a cookie that's still good, and 204 for anyone else. It's never in `/world.json`, which is kept and the same for all.
- **`POST /signout`** ends the session and takes the cookie back.
- Both `POST`s take only `application/json` from the map's own pages, by `Origin`, so that no other site can sign someone in or out.
- **When a session ends or changes some other way**, by `/map signout` or a permission that's taken away, its `/events` streams are closed at once. The page connects again and asks `GET /signin` anew.
- A session knows a player and what they may see. `hidden` is the permission `sunstone.see.hidden`: players who are left out for others. `caves` is `sunstone.see.caves`: what's under ground.
- What's sent to a session that may see more is never kept where another's answer comes from, and has `Cache-Control: no-store`.
- **They count for 24 hours** after the player was last on, since a permission can only be checked for someone who's on. After that the session sees what anyone does, until they're on again and still have it.
- A new link ends that player's older sessions and unused links that could see more.
- A permission may be missing for up to 10 seconds after someone joins, as a permissions plugin can take a moment. That only counts for a player who hasn't been seen with it since they joined.
- `sunstone.map` is the permission to use `/map`. Everyone has it unless the owner says otherwise. `/map show` has one of its own.
- Both permissions to see more are for operators unless the owner says otherwise. Without HTTPS anyone on the same network can read a cookie, and the README says so.

## Links with a picture

What's after a `#` never reaches a server, so a link that's to have a preview has its place in its path: `/at/X/Y/Z/DISTANCE/TURN/TILT/HOUR[/DIMENSION]`, the same parts as after the `#`.

- The answer is the page, with `og:` tags for that place: the world's name, the biome and the coordinates, and `/preview/….jpg` or `.png` as its picture.
- The picture is 1200 × 630, drawn by the server from what it would send an ordinary visitor for that place, and from nothing else.
- Pictures are kept in memory within the server's limit. Only a few are drawn at once, and places are rounded so that nobody can have it draw without end.
- "Copy link" gives such an address. Links with a `#` go on working.

## History

Calcite keeps every change of a block, with what was there before, for plugins that ask (`world_changes_watch`). The plugin passes them on. The map's server writes down what of that shows on the map, once it does: see "Land that waits". The past is what's there now with the changes since taken back, so no second copy of the world is needed. [history.md](history.md) has the files, the rule in full and what someone can still learn.

- **It starts the first time the plugin runs**, whether or not anyone looks. What was before that can't be had. Nothing's ever shown from before the map kept to "Land that waits", if there's a record of that.
- **It isn't shown unless the owner sets `show-history`.** Without that everything's answered as if there were no history, and `at` gets 404. It's off until looking back gives away no hidden ways in, no digging and nothing of where others look.
- **Only in `plugins/sunstone/history`**, never in the world's folder. It holds what's under ground too, as the world does, so it's as private as the world.
- **Small:** a few bytes for each change. Changes of one block within a minute are one. `history-days` says how long it's kept, and `history-megabytes` how much, the oldest going first.
- **Never torn:** a crash loses at most the last few seconds, and what's written is found whole.

A body of `/link/changes` is little-endian: `u8` 1, the `u8` length and name of the dimension, the `i64` time in milliseconds, the `u32` count, then for each the `i32` x, y and z and the `u32` block states before and after. Numbers of states are the server's own, and `hello` says which version's they are. The address has the game's own numbers for them, `/link/changes?from=N&to=M&run=STARTED&log=L`, so that those sent twice, as when the plugin is loaded again halfway, are only taken once. `log` is the game's log they're counted in: a dimension that's loaded again has a new one, which starts over.

Calcite keeps so many changes for a plugin and drops the oldest past that. A body that starts with `u8` 2 says so: the `u8` length and name of the dimension, the `i64` time in milliseconds and the `u64` count that was lost. With `to=N` and `log=L` in its address, those before N only went without an answer, as in a crash, and they aren't lost if the map's server has them. A loss doesn't end the history. What the game saves is held against what the map was told, so where something is missing is found chunk by chunk, whatever the reason. That chunk and all within 15 columns of it are shown as they are now at every time before that, unless the few blocks that differ can be worked out.

| Path | Gives |
| --- | --- |
| `/history.json` | `{"from": ms, "to": ms}`, 503 after the start while the history opens, which takes longer the first time the past is shown, or 404 without one. The first ten minutes after the plugin first ran are recorded and never offered, so until then it's 404 too. It goes by the clock alone, and not by what changes. Never how much changed when or where: that would tell of digging |
| `/tile/D/L/X/Z?at=MS`, `/overview/D/X/Z?at=MS` | As it was then. `MS` is rounded down to whole minutes |
| `POST /tiles?at=MS` | Many of them in one request, as [tiles.md](tiles.md) has it. With the tags the page has already, only what looks different is sent |

A tag comes from what's in the answer and nothing else, so a tile that looks the same at two times has the same tag. When each goes out is reckoned from what was asked and from what anybody can see, never from how long it took: that would tell how much was changed under ground. Visitors have equal shares. Tiles asked for one by one get 429 once a visitor waits for 64 of them or for 15 seconds' worth of work. What's in a list waits for its turn instead.

**The past mustn't tell what the present hides.** Someone may have built a room in the open and covered it. So:

- What an ordinary visitor is sent of the past follows the same rule as the present, worked out on the world as it was then.
- **A place that's covered now is never sent,** neither as it was nor as it is. Where the past would bare one, there's made-up ground up to ground level and air above it. Ground level and the kind of ground come only from what's sent today around it.
- **What does the covering tells as much.** A roof of grass over a cellar is sent today, and the hole it closed would show where the cellar is. Call a block a *cover* if it's sent today and closes the way to a place that isn't:
  - At or under ground level it's shown as it is now, all along.
  - Above ground level it's shown as it was, so that houses rise as they were built, but only until the first time it was opened. From then on it's as it is now, or a hidden door would show for the minute it stood open.
- **What didn't last isn't shown, anywhere.** Something that was gone for a while and came back was there all along, and something that was only there for a while never was. Otherwise what's moved or worked to open a hidden door would tell when that was. It's so in every place, whether there's a way in nearby or not. [history.md](history.md#only-what-lasted) has how long that may be.
- **So the past may change afterwards.** Something put up this morning is in it, and if it's gone tonight, it never was. Whoever has an answer asks whether its tag is still good before showing it again, also for a moment long gone. Our page does that. The answer may be up to 100 seconds behind.
- **Whoever asks for the same moment again and again** learns that something that can be seen at a place came back or went, and about when. Today's map tells those who keep looking at it the same, but for the very minute it began.
- **So the past depends only on what's sent today, and on the past of those same places.** Tests check that byte for byte.
- In a dimension with a roof, such as the Nether, the past is the present.
- Before a time when changes went missing in a chunk, everything in it and around it is shown as it is now, since nothing says any more what covered what.
- Mobs and players of the past aren't kept.

What it costs: earth that was moved, such as a valley filled in, looks as it does now all along. Repairs, scaffolding and events that were soon over aren't in the past either: [history.md](history.md#only-what-lasted) has what counts as soon.

## Settings

**A slip in the file never shows more than before.** A file that can't be read, or is empty, changes nothing while the map runs: what was in it before goes on holding, and the console says so. If the file is like that as the map starts, nobody is shown until it's mended. The same goes for a file that doesn't say `show-players`, at any time: the line may have been cut off or misspelled, and it may have been `false`. A new text holds once it has been the same for a second, as an editor may be in the middle of writing it.

`plugins/sunstone/sunstone.toml` is written the first time, with a line on each:

`download-textures`, `jar`, `packs`, `show-nether`, `threads`, `memory`, `show-players`, `live-mobs`, `hide-secret-building`, `hide-sneaking`, `hide-invisible`, `hide-spectators`, `history`, `show-history`, `history-days`, `history-megabytes`, `history-hide-placed`, `history-hide-removed`, `previews`.

**`history-hide-placed` and `history-hide-removed`** say what comes and goes too fast to be shown in the past: `"1 day"` and `"7 days"` unless the owner writes others, in minutes, hours or days. What was placed and is gone again within the first was never there, and what was removed and is back within the second was there all along.

- **Shorter times show hidden ways in,** by whatever is moved or worked to open them, however far from them it is. That goes for all that's written down already, too, and not only for what comes. [history.md](history.md#only-what-lasted) says what shows at which times.
- What can't be read, or is less than 10 minutes, is as usual. What's more than 36,500 days counts as that. One that's longer than `history-days` is fine: then whatever came back was there all along, and whatever went was never there.
- The map starts again with new ones, as with most settings, and looks at every tile once more before it shows any of the past. Until then `/history.json` and `at` get 503. Visitors are never told what they are.
