# The past

The map can be shown as it was at any moment since the plugin first ran. This file says how the past is written down, how a tile of it is made, and what keeps it from telling what's hidden. [calcite.md](calcite.md) has the endpoints and the rule. Change this file together with `server/ledger.calx`, `record.calx`, `past.calx`, `rewind.calx`, `keeper.calx`, `slider.calx` and `had.calx`.

## Which file does what

| File | Does |
| --- | --- |
| `server/ledger.calx` | The files: books, journals and the names of states |
| `server/record.calx` | Takes in changes, writes them down, and lets the oldest go |
| `server/past.calx` | The rule: turns a tile back without telling what's hidden |
| `server/rewind.calx` | The threads that make the past |
| `server/keeper.calx` | The thread that owns the record, and knows what's asked and what's kept |
| `server/orders.calx` | What those threads say to each other |
| `server/slider.calx` | The main thread's side: it passes things on, and says when each answer goes out |
| `server/had.calx` | What browsers have had, so that each can have it again at once |

The main thread does no work that grows with what was changed. `server/link.calx` takes the plugin's words and leaves out what came twice, and `slide` in `server/sunstone.calx` hands the bytes of each `/link/changes` on as soon as they come.

As the program ends, or is asked to, the last of what it was told is written first. The thread that owns the record does that, so it also happens when the main one is stuck.

## Taking a change back

The past is what's there now with the changes since taken back. For each place:

- What it was at a time is what the first change after that time found there.
- If there's none, it's what the last change before that time left.
- Only a place with no change at all comes from the region file.

So it doesn't matter when the game saved a chunk. A change that isn't saved yet is in the record, and one that's saved is in both.

**What comes twice is written once.** If the map's server ends before the plugin has its answer, the next one gets the same changes again, and the record may have them or not. So it's told that they may be there, and at each place it leaves out those up to the one that left what the record says is there. Without that, a change wouldn't follow from itself, and its place would have no past.

**What doesn't fit is shown as it is now.** A place's changes must follow from each other, and the last must have left what's in the file, once the game has saved the chunk since or loaded it anew. If not, something is missing: changes were lost, the game crashed, the world was edited, or a backup was put back. Then that one block is as it is now at every time, and nothing that's only seen past it is shown as it was.

**A world from a backup** is noticed ten seconds after the start. Up to 160 tiles are held against the world, first those that changed last. If more than one block in 25 isn't what the record left, the console says so, with the time of the earliest.

## The rule

`Turner` in `server/past.calx` works from two things alone: what's sent of the tile today, and the past of those same places. It never looks at what's covered now, or at what's written of it.

1. **Today's tile** is worked out as always. Places that are open or sent today are the only ones that go on.
2. **Ground level** is found for each column, from what's sent. It's the height of the earth, sand or rock that shows there. Where someone has built, it's that of the nearest that shows, evened out in between. A flower bed on a roof isn't ground: that's fewer than 64 columns of earth with nothing but what's been built around them. A mound that somebody piled up on open land is.
3. **Each place gets the block it had**, but for *covers*: blocks that close the way to something that isn't sent. A cover at ground level or under it is as it is now, all along. So is one that's set into higher ground, with some at least as high as it on two sides, as a door in a hill is. Above that, it's as it was until the first time it was opened, and as it is now from then on.
4. **What showed then** is worked out by the usual rule, with everything that's covered now as rock. Only what shows by that may be sent as it was.
5. **What isn't known is made up**: air above ground level, and ground under it. That's drawn only where the past would bare it.
6. **The light** is worked out again, for today and for then. Where both are the same, the saved light is used, and otherwise the new.
7. **Before it's sent**, every block is checked once more: it has to be sent today, or be one that step 3 or 5 put there. If one isn't, the tile is shown as it is now and the console says so. That has never happened.

What's only seen past a cover that's shown as it is now stays as it is now too, at every time. Otherwise the time it changed would show when that cover did.

**Before changes were lost**, everything up to the highest ground within 15 columns is as it is now.

**A door that stood open** when changes were lost, or when the oldest book went, can't be told from a wall that wasn't built yet. So a cover that was closed within a day after that is taken for a door, and is as it is now. The same goes for the first ten minutes after the plugin ran for the first time.

**Dimensions with a roof** have no past.

### Light, heights and biomes

None of these is recorded.

- **Light from the sky** goes straight down, and loses one with each step to the side, and with each leaf or water it goes through. From lamps it's worked out as for the present. That's about 2 ms of a tile.
- **Heightmaps** aren't needed. The overview looks down each column where something differs, past what anyone can walk through, by a list of names. That list isn't quite the game's.
- **Biomes** are today's.

## Files

Everything is in one folder, which only its owner may open.

| File | What it is |
| --- | --- |
| `lock` | Held by the program that has the history, so that two never write it |
| `about.json` | `from`, the minute it begins, `cut`, whether something older was let go of, and `limits`, for clocks that were set back |
| `paused` | Only there while the owner has `history = false`. What changes until it's on again counts as lost |
| `journal-000012` | What's new, in the order it came |
| `book-000001-000011.past` | What was in those journals, sorted and packed |

A time is a whole minute, counted from 1970. A change of a minute is what a place was as it began and as it ended, so changes of one block within it are one, or none if it ended as it began. **`at` means the start of a minute**, with every change of the minutes before it.

Changes that nothing on the map would show aren't written, such as how far a leaf is from its trunk or how old sugar cane is. `UNSEEN` in `server/past.calx` lists them.

Numbers in both kinds of files are little-endian, or of any length: seven bits to a byte, the lowest first, with the top bit set on all but the last. One that may be under 0 is doubled, and turned over if it's negative, as Protocol Buffers do.

### Journals

A journal starts with the 8 bytes `SNNJRL01`. Frames follow: the `u32` length of what's packed, its `u64` XXH64, and that many bytes of Zstandard. Unpacked, a frame has:

1. How many names of states are new in this journal, and each: its length and its text. They're numbered from 0 as they come.
2. Entries until the end, each with a byte that says its kind:
   - 1: a dimension's name. These are numbered as they come too.
   - 2: the changes of a minute: the dimension, the minute, how many, and for each its x, y and z as they differ from the last one's, and the numbers of its states before and after.
   - 3: changes were lost: the dimension and the minute.

It's written every 1.5 seconds, and put on the disk every 5. After a crash, frames count up to the first that isn't whole. Nothing is ever written after a frame that may be broken: a new start begins a new journal, and so does a write that failed.

A place that's written twice for one minute was written again as the minute went on, and the last counts.

### Books

Once there are 65,536 changes, 8 MB of journal, or a day of it, a thread of its own binds them into a book. If it's the same day as the last book, that's bound into it, up to 16 MB, or an eighth of `history-megabytes` if that's less. So a year is some 370 books.

A book starts with the 8 bytes `SNBOOK01`. Pages follow, each about 16 KB before it's packed with Zstandard. They're small because a tile of the past takes a little of each of many books. Then its contents, packed as well, and at the very end their XXH64 (`u64`), their length (`u32`) and the first 8 bytes again.

The contents, once unpacked, are numbers of any length but for the marks:

1. The first and the last journal in it, the first and the last minute, how many changes, and how many names, losses, pages and tiles there are.
2. How many dimensions there are, and their names.
3. The names of the states, such as `minecraft:oak_slab[type=top,waterlogged=false]`.
4. When changes were lost: the dimension and the minute of each.
5. Each page: its length packed and unpacked, and its XXH64 as a `u64`.
6. Each tile, by its key: how much that's more than the last one's, its page, where it starts there, how many changes it has, and how many minutes before the last minute its last one was. A key is the dimension, x and z, in 16, 24 and 24 bits.

A tile in a page is three lengths, and then three lists, since each packs better by itself:

- **Places.** How much further on each is than the last, doubled, plus 1 if it has more than one change, and then how many. A place is `(y + 2048) << 12 | z << 6 | x` in its tile.
- **Minutes**, each as it differs from the one before it in the list.
- **States.** The first a place had, and what each change left, doubled. If it's odd, what was there before doesn't follow from the last change, and comes after it.

Of a place that changed more than 16 times in one book, the first change is kept, and one for all the others: from what the first left to what it was in the end. That's a lamp on a clock, a door that's much used, or a field that grows. A book is a day's at most, so such a place goes on in steps of a day.

A book is written under another name and gets its own once all of it is on the disk. Only then do the journals and the older book that are in it go. If the program stops anywhere in between, what's there twice is found by the numbers in the names, and the older goes.

### Versions

**Of the game.** A number of a state means something else after an update, so files have names. They're looked up again each time a book is opened. A block the new version doesn't know counts as one from a mod: it's a hole that nothing is seen through. If the game's version isn't the one `blocks.json` is for, nobody knows what its numbers mean, so changes count as lost until both are the same.

**Of the format.** The last two of the first 8 bytes are its version. A book of a version that isn't known is left out, kept as `.broken`, and said so in the console.

### What can go wrong

| What | Becomes |
| --- | --- |
| The program or the machine stops | The last few seconds are lost at most |
| The disk is full | It's kept in memory and tried again, up to 262,144 changes. Past that they count as lost |
| A book is broken | It's left out, kept as `.broken`, and counts as a loss |
| The clock jumps ahead | It's believed |
| The clock is set back a little | Up to 2 minutes count as the last minute there was |
| The clock is set back further | The same, for half an hour. If it's still so then, it's believed, and whatever is later counts as of that minute |
| The clock says it's before the record began | It's never believed, and the console says so |
| It's too old, by `history-days` | The oldest book goes, one an hour at most, so that a wrong clock can't cost all of it |
| It's too much, by `history-megabytes` | The oldest books go at once |

## Answers

**What's kept:** for each tile, its answers with the minutes each is good for, and the changes at places that are sent today, packed, with what each of those places covers. Nothing is kept of the changes anywhere else, and there are far more of those. All of it goes when a chunk there is saved or something there changes, and after two minutes without anyone asking.

What a place covers is only true of the chunks it was worked out from, so it's kept with a mark of them. If any has been saved since, it's worked out again. If it weren't, a cover could be taken for a wall like any other.

This takes up to three eighths of `--memory`, on top of it. A third of that is for what browsers have had, as below. Of the rest, five eighths are for the changes, a quarter for the answers and an eighth for chunks.

**When they go out:** by a timetable that's set when they're asked for. It isn't the beat that today's answers go by: that one grows with how long they take, and here that's what mustn't show. A visitor's answers are 4 ms apart, and each goes out 120 ms after its turn, or 240 for something coarser. One that isn't ready by then goes out some whole steps later. If more than 4 of the last 200 are late, everything takes twice as long, up to 8 times, and half as long again once 200 were in time.

**What a browser has had it can have again at once**, so dragging back over the same days doesn't wait twice. Browsers are told apart by the same cookie as for today's answers. It goes by three things: that this browser had just this tile at just this minute, that this was less than 100 seconds ago, and that less else has been given of the past since, to everybody, than would push it out. It never goes by whether anything there has changed. What the keeper keeps is let go of when something changes, under ground too, and a browser that suddenly had to wait would know of it. So `server/had.calx` has answers of its own, which nothing in the world lets go of. One that's older than ten seconds is made again after it has gone out, and the next ask gets that.

**A tag** comes from the bytes alone. What looks as it does today has today's bytes and today's tag.

## What someone can still learn

- **When something that shows today was built above ground**, and what stood there before. That's what the slider is for. It's also when a hill or a tower was built over something, if it isn't made of earth.
- **That a place above ground covers something**, sometimes: a wall whose block was taken out and replaced turns into today's block early. It looks the same as any wall that was changed.
- **That there was a hollow**, if it was there before the record began, and somebody laid a floor of something other than earth over it on a slope, where ground level can be a block or two off.
- **What lay around a dig**, if it was in the open and still is, such as a heap of blocks or a ladder left beside a pit.
- **What was in a building that's gone**, at a time before changes were lost, if both its roof's coming and its going are among them. Nothing says there was a roof. That's only of places that are open today. The same goes for a building whose roof came and went while the plugin wasn't there at all, as nothing tells the map of that.
- **How busy the server is as a whole**, by how often answers are late.
- **About how much is recorded in all**, once `history-megabytes` is reached: `from` then moves on as new changes come.

## Tests

`tests/history/all.calx` runs all of them, and says how at its top. The `history` part of `tests/calcite/live.calx` goes from blocks that change in a real game to what the page shows in a browser.
