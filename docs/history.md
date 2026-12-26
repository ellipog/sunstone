# The past

The map can be shown as it was at any moment since the plugin first ran. This file says how the past is written down, how a tile of it is made, and what keeps it from telling what's hidden. [calcite.md](calcite.md) has the endpoints and the rule. Change this file together with `server/ledger.calx`, `record.calx`, `past.calx`, `rewind.calx`, `sieves.calx`, `keeper.calx`, `slider.calx`, `line.calx`, `prints.calx`, `prover.calx` and `had.calx`.

## Which file does what

| File | Does |
| --- | --- |
| `server/ledger.calx` | The files: books, journals and the names of states |
| `server/record.calx` | Takes in changes, writes them down, and lets the oldest go |
| `server/stills.calx` | For how long each chunk stood still on the map |
| `server/past.calx` | The rule: turns a tile back without telling what's hidden |
| `server/rewind.calx` | The threads that make the past |
| `server/sieves.calx` | The files with what's left of a tile's changes once those that nobody may see are taken out |
| `server/keeper.calx` | The thread that owns the record, and knows what's asked and what's kept |
| `server/orders.calx` | What those threads say to each other |
| `server/slider.calx` | The main thread's side: it passes things on, and says when each answer goes out |
| `server/line.calx` | The reckoned machine that it goes by |
| `server/prints.calx`, `prover.calx` | Hold what the game saves against what the map was told, and find what's missing |
| `server/had.calx` | What browsers have had, so that each can have it again at once |

The main thread does no work that grows with what was changed. `server/link.calx` takes the plugin's words and leaves out what came twice, `server/warden.calx` says what of it has become public, and `hear_word` in `server/sunstone.calx` hands that on as soon as it comes.

As the program ends, or is asked to, the last of what it was told is written first. The thread that owns the record does that, so it also happens when the main one is stuck.

## Taking a change back

The past is what's there now with the changes since taken back. For each place:

- What it was at a time is what the first change after that time found there.
- If there's none, it's what the last change before that time left.
- Only a place with no change at all comes from the region file.

**A change counts from when it shows on the map.** On a Calcite server a chunk is only renewed there while somebody who's shown is near: [calcite.md](calcite.md#land-that-waits) has the rule. The record is told right before that, with that time and never the real one, and what it's told is the difference between the old public version of the chunk and the new one. So wherever this file says that the game has saved a chunk, it means that it was renewed on the map, and what's read is the public land and never the game's own files.

The past takes a change back once the new version is there, which takes some ten seconds.

**What doesn't fit is shown as it is now.** A place's changes must follow from each other, and the last must have left what's in the file, once the game has saved the chunk since or loaded it anew. If not, something is missing: changes were lost, the game crashed, the world was edited, or a backup was put back. Then that one block is as it is now at every time, and nothing that's only seen past it is shown as it was.

**A world from a backup** is noticed soon after the start, by blocks that are what they were before their last change. If there are 40 or more, the console says so. Besides, up to 160 tiles are held against the world, first those that changed last. If more than one block in 25 isn't what the record left, the console says that, with the time of the earliest.

## The rule

`Turner` in `server/past.calx` works from two things alone: what's sent of the tile today, and the past of those same places. It never looks at what's covered now, or at what's written of it.

1. **Today's tile** is worked out as always. Places that are open or sent today are the only ones that go on, and each of them loses what didn't last: see [below](#only-what-lasted).
2. **Ground level** is found for each column, from what's sent. It's the height of the earth, sand or rock that shows there. Where someone has built, it's that of the nearest that shows, evened out in between. A floor that's level with the ground beside it, or one lower, is ground as far as it goes, also over the edge of a cliff. A flower bed on a roof isn't ground: that's fewer than 64 columns of earth with nothing but what's been built around them. A mound that somebody piled up on open land is.
3. **Each place gets the block it had**, but for *covers*: blocks that close the way to something that isn't sent. A cover at ground level or under it is as it is now, all along. So is one that's set into higher ground, with some at least as high as it on two sides, as a door in a hill is. Above that, it's as it was until the first time it was opened, and as it is now from then on. Putting something there that can open, such as a trapdoor or a piston, counts as opening it. If a place once hid more than what's shown there instead, nothing shows past it that's only seen that way.
4. **Plants and snow** are always as they are now, as they go when somebody digs under them. Where what they stand on wasn't there yet, they aren't either.
5. **What showed then** is worked out by the usual rule, with everything that's covered now as rock. Only what shows by that may be sent as it was.
6. **What isn't known is made up**: air above ground level, and ground under it. That's drawn only where the past would bare it.
7. **The light** is worked out again, for today and for then. Where both are the same, the saved light is used, and otherwise the new.
8. **Before it's sent**, every block is checked once more: it has to be sent today, or be one that step 3 or 6 put there. If one isn't, the tile is shown as it is now and the console says so. That has never happened.

What's only seen past a cover that's shown as it is now stays as it is now too, at every time. Otherwise the time it changed would show when that cover did.

### Only what lasted

What stands on a hidden way in goes before anybody can get in, and is put back behind them. It needn't touch the lid: three blocks of gravel fall one after the other, scaffolding goes from the bottom up, and a wall that a piston pushes out drags others along. And what opens a door may be a lever at the other end of the base, with a lamp on the same wire. However far off, it all changes at the very minutes when somebody goes in or out. A rule about what's near a cover always has a next step that it misses, and what it leaves out would say where a cover is.

So the rule asks nothing about covers. **What didn't last isn't shown, wherever it is:**

- What was gone and came back within **a week** was there all along.
- What appeared where there was nothing and went again within **a day** was never there, whether it was one thing or several in turn. Water and lava count as nothing.
- What made room for something else within a day did so at once, so a block that's swapped for another leaves no gap.
- A block that only became another state of itself is as it was in the end. That's a door, a lamp, a lever, a repeater, and a chest that became half of a double one.
- Something small, such as a torch, a sign or a lever, was there all along however long it was gone, if there was nothing meanwhile or something else that's small.

**Of two things that take turns, a block that lasted both before and after is shown all the while. Otherwise it's the one that's there for longer at a time. If that's about the same, it's the one that was there before or after all of it, and then the one that was there longer in all.** The shortest go first, so it comes to the same from whichever end it's read, and a lamp on a clock, a farm that's harvested every hour or a wall of pistons stands still in the past.

Two things are done before that, and both go by **an eighth**:

- What was only there or gone for a moment goes first: that's less than an eighth of how long it was before that and after it. So what's made of a place that's been moved is what would be made of it if it hadn't.
- A block that lasted only after some gaps, or only before them, counts for the times next to that as well, as long as each was at least an eighth as long as the gap beside it. So a roof that's opened again right after it was built is there from the first time on. Otherwise that one block would show as built later than the rest, at the minute somebody last closed it.

**Only the time in which it could be seen counts.** The map renews a chunk only while somebody who's shown is near. A wall that's out for two minutes just as they walk by stays out on the map until somebody comes that way again, which may be weeks. If all of that counted, the past would show the way in for good. So a chunk has a clock of its own, which stands still whenever the chunk does, and both limits and the eighth go by that. The minutes at which things changed are the real ones.

- Whether a chunk stands still goes by where shown players are, and never by whether anything in it waits.
- What isn't known counts as standing still, as after a crash. Then more is left out, and not less.
- So what was put up and taken away again may be missing from the past if nobody shown was near for long enough in between. That's also so with `hide-secret-building = false`, where what somebody changes by hand shows at the next save, wherever they are. What still stands today isn't affected.
- None of it is in what's kept of a tile. How often it's written down goes by all that ever changed in a chunk, so it's gone once the rule has been through. If something new shows before the tile is looked at again, nothing up to then counts as seen until it is, a few seconds later.

**What once hid more than what's shown instead** still counts. If something behind it changed in the very minutes when it stood there, nobody could see that then, and the past mustn't say when it was. So what's only seen past that place is as it is now, at every time. The same goes for a day on which a place was worked so often that not all of it is written down.

**The past can change afterwards.** Something that stands since yesterday is in the past from its first minute on, as nobody knows yet how long it will stay. If it goes tonight, it was never there, and neither was the hour that a chest was gone once it's back. Nothing takes the past for settled: a tile is looked at again whenever something in it or beside it is saved, its tag comes from its bytes, and a page asks again for what it has. What a browser gets again at once is less than 100 seconds old. [Below](#what-someone-can-still-learn) is what somebody can learn by asking for the same moment twice.

**From the past to today** there's no step that says anything. What's there now counts as lasting however new it is, in every place alike, so the last minute of the past has what today's map has but for what's covered, as at any other time.

**What the two limits cost.** `tests/history/limits.calx` plays through what people do, and says how much of what could be seen then the past still shows. Repairs and buildings that didn't stay are what's lost. What stays looks the same whatever they are: a house that's built over an evening with a block in ten put right is there block by block, wrong ones and all.

| How long something may be there and never have been | 10 minutes | An hour | 6 hours | A day |
| --- | --- | --- | --- | --- |
| Scaffolding that stood for 3 hours | All of it | All of it | Nothing | Nothing |
| An arena that was cleared after 4 hours | All of it | All of it | Nothing | Nothing |
| The same after 2 days | All of it | All of it | All of it | All of it |
| Pumpkins that are harvested each day | All of it | All of it | All of it | 94% |
| *A wall that a piston held out for 40 minutes* | *Shows* | Doesn't | Doesn't | Doesn't |
| *For 5 hours* | *Shows* | *Shows* | Doesn't | Doesn't |
| *Overnight, for 10 hours* | *Shows* | *Shows* | *Shows* | Doesn't |
| *Over a weekend, for 60 hours* | *Shows* | *Shows* | *Shows* | *Shows* |

| How long something may be gone and have been there all along | An hour | A day | A week |
| --- | --- | --- | --- |
| A creeper hole that was mended after half an hour | Nothing | Nothing | Nothing |
| After 20 hours | All of it | Nothing | Nothing |
| After 5 days | All of it | All of it | Nothing |
| A tree that was felled and stood there again after 2 days | All of it | All of it | Nothing |
| *A chest off its lid for 40 minutes* | Doesn't | Doesn't | Doesn't |
| *For 5 hours, or overnight* | *Shows* | Doesn't | Doesn't |
| *Over a weekend* | *Shows* | *Shows* | Doesn't |

What a lever, a lamp or a door was at what time never shows, whatever the limits are, as those only become another state of themselves. In nine days of ten made-up players who build, mine and farm, 99% of all that looked otherwise than today still does with any of these, as they hardly ever tear anything down.

**The owner can choose others:** `history-hide-placed` for how long something may be there, and `history-hide-removed` for how long it may be gone. [calcite.md](calcite.md#settings) has how they're written. Some things to know:

- **Shorter ones show hidden ways in,** as the tables say, and for all of the past that's written down, also from before the change.
- **On a day when a place changes more than 16 times** not all of it is written down: [below](#books) is what's written instead. What stood there for such a day has to last for longer than a day to count, however short the limits are. So more may be left out than they say, and not less.
- **Nothing's ever made by a mix of old and new ones.** The map starts again with them, and `LIMITS` in `server/past.calx` is only what's usual. A mark of them is in each file of sieves. So with others none of those is of any use, all tiles are looked at once more, and there's no past to ask for until that's done. A page that's open on a day of the past asks about all it shows once more then, by its tags.
- **Nothing says that they were changed** but what the past then shows. Tags come from the bytes, and what a tile is reckoned at from what's left to see.

Nothing else goes by how long something lasted, but for the eighth above, which is `BRIEF`.

**Where changes are missing** from a section of a chunk, all of that chunk and everything within 15 columns of it is as it is now, at every time before that was found. Nothing may be seen through any of it either, as there may have been a wall. That only counts if anything of the section shows today: what nobody ever sees may have changed as it liked.

**What nobody knows** stops the view: a place that changed all day, in between, and one whose change nobody told of, since the last time it was known.

**A door that stood open** when changes were missing, or when the oldest book went, can't be told from a wall that wasn't built yet. So whatever was put up within a day after that counts as there all along, whether it covers anything or not. If that only went for covers, a tower would show with its edges missing, as those hide nothing, and one could tell by that which of its blocks do. Each place goes by its own changes alone: if it went by those beside it, something put next to a secret door would tell when that was shut.

**The first ten minutes** after the plugin ran for the first time are such a time as well. They're recorded, but nobody can ask for them: `/history.json` begins ten minutes later than the record, and until then there's no history to see.

**Dimensions with a roof** have no past.

### Finding what's missing

Nearly all that changes on the map is told of. Some never is: what changed while the game ran without the plugin or the history was off, and a chunk whose old version was lost. Sooner or later there'd be a roof that went with nobody to tell, and the past would show what was under it.

So each section of a chunk, 16 × 16 × 16 blocks, has a sum: a number for each of its blocks, by the name of its state and its place, all added up. A change takes one number away and adds another. Whenever the game saves a chunk, the sums of what it saved have to be what they were at a moment that save can be from: not before what had surely happened by then, or a roof that was put up and went with nobody to tell would look like the moment before it. Often there are several such moments, as where water flows. Then it stays open which it was until a later save says. That needs no copy of the world, and finds whatever changed, for whatever reason. Plants, snow and what nothing on the map shows don't count.

Some of it the changes say themselves: if one found something else in its place than the last one had left, that step is what's missing, and the sum takes it in.

From the moment a save is read whose sums aren't right, those sections count as having changes missing. That's only for as long as nobody knows better: what the plugin is late to tell of takes it back, and then the past there is what it was. A tile that's asked for before the save has been looked at is held against it first.

It's given up on once the plugin has been heard five seconds after the save or later, and ten more have gone by. If the chunk has changed since, it waits for its next save, for ten minutes at the most: a map that was started again while the game ran doesn't know every moment there was. Where grass spreads or water flows, a chunk is saved every ten seconds, and a new save is no reason to wait again. What was missing in one is missing in the next, whatever else has changed, so once the last saves are off by the same it's sure, and only the first of those has to be so old. And if they never agree, as changes go on being lost, it's settled with what there is a minute after the first of them. Otherwise the past there would be as it is now for as long as anything goes on, digging under ground too, and that would tell of it.

Until it's settled, that chunk and what's around it are as they are now, like one whose past begins anew. To say instead that it isn't known yet would point at the very chunks where something was changing as the server stopped, under ground too. Somebody who comes by learns nothing from today's land. **A server with nobody on pauses** after a minute and calls no plugins, though its console still works. What's changed and saved then waits like everything else that changes with nobody near, also over a stop or a kill, and no past is lost for it.

Then:

1. **Places the record knows** are held against the chunk. Where one is something else, that explains a part of the difference. If it changed right around the save and has something it really had then, the save is just from a moment before, and nothing's missing there.
2. **One or two others** are found by trying what each place may have been.
3. If that explains all of it, those places are written down as having become what they are by now. What they were since their last change isn't known.
4. If not, the section is marked. The console says that there was something, and never how much: whoever reads it may be somebody who isn't to know what was built where nobody was near.

All the game saved while the map was off is looked at as it starts, before there's any past to see, for 3.5 seconds at the most. If it takes longer, all of the past is as it is now until it's done.

**When the record begins** in a game that's been running, that game may have changes it hasn't saved yet, which nobody told of. So what's missing in a save from the first ten minutes costs nothing. It had all happened by any time that can be asked for.

So **a normal restart, a hot restart and an update of the plugin cost next to nothing**, as the public land goes on from where it was. What costs the past of a chunk is something bigger with nobody to tell, such as a house built while the plugin was off.

The sums of each region are in `prints/`, some 100 KB for one that's full. The first time, every chunk of the world is read once, a region at a time, by a thread of its own that rests half of the time. Nothing else waits for it.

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
| `about.json` | `from`, the minute it begins, `cut`, whether something older was let go of, `missing`, the minute before which nothing is known for sure because a book is gone, `public`, whether it was only ever told of what's public, and `limits`, for clocks that were set back |
| `sieves/…/r.0.-1` | Since when each tile of that region has looked as it does now, and the changes at places that are sent today |
| `ages` | Which tiles still had to be looked at when the map stopped. It's only there while the map doesn't run, and only if it ended as it should. Without it, all of them are looked at again |
| `prints/…/r.0.-1` | What each section of that region's chunks should add up to |
| `speed` | How much slower than usual this computer is taken to be, in hundredths |
| `stills` | Of each chunk that ever changed, when it did last and for how long it has stood still since. It's written every ten minutes and at the end |
| `public/` | The record, if there's an older one beside it. See below |
| `journal-000012` | What's new, in the order it came |
| `book-000001-000011.past` | What was in those journals, sorted and packed |

**Nothing's ever shown from before the map had its own copy of the land**, which is when it began to show only what somebody shown had been near. A record from before that has what hidden players built, to the minute, and doesn't say `public`. So a new one is begun in `public/`, and the older one beside it is never opened. It isn't deleted either, and `history-days` doesn't count for it, so an owner may take it away.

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

A change whose state before is `?` is one that nobody told of. At the heights 2046 and 2047, where no block can be, it's a mark: changes to a whole chunk, or to one section of it, are missing from before that minute. `mark_for` in `server/ledger.calx` has which.

There's another kind of mark at 2046, also from `?` to air: for how many minutes a chunk had stood still when something in it changed, since the last time something had. The last four bits of x and of z are a digit of that number, and never all 0, as they are in a mark for what's missing: six bits of it, and two for which one it is, from the lowest on. Digits of 0 are left out, and there's no mark for a chunk that never stood still. `still_marks` in `server/ledger.calx` makes them.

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

Of a place that changed more than 16 times in one day, counted from midnight UTC, only a part is kept. That's a lamp on a clock, or a door that's much used. What was there between two times of the same thing goes, one thing or several, the shortest first. Then the changes between what's left are kept as they were, and of each stretch in which things went to and fro the first change, and one for all the others: from `?` to what it was in the end. So something that was built that day keeps its minute, however often a door beside it was used.

What stays that way may only have been there when the day began and ended, or for about as long at a time as what it took turns with. Then nobody could tell from it that it never stood there for long, and a clock that runs for days would show as something that was built. So it's asked whether it would stay as well if the other had been there before that day and after it. If not, the first change is to `?` too, and none of the time between those two counts for how long it lasted. Nor does it where there was mostly nothing: something was back there again and again, so it was never gone for long.

If more than 16 changes are left even so, it's the day's first one, to `?`, and one for all the others. In a book it's done once the day is over, and as a tile's past is made it's done for every day. So it comes to the same whenever a book is bound, which goes by how much is dug anywhere.

A book is written under another name and gets its own once all of it is on the disk. Only then do the journals and the older book that are in it go. If the program stops anywhere in between, what's there twice is found by the numbers in the names, and the older goes.

### Sieves

A file for each region, with what's left of its tiles' changes once all are taken out that are somewhere nobody is sent today. It can be found out again from the books, so any of it may be deleted while the map doesn't run.

It starts with the 8 bytes `SNSIEV01` and a mark of the table of states and of the rule: if either is another, nothing in the file is of any use. Then come heads of 64 bytes, each for one tile, and the last for a tile counts: x and z, the minute since when it looks as it does now, the minute this was found out, a mark of its changes and one of the chunks they were sifted by, where its changes are and how long they are, how many microseconds the tile is reckoned at, the XXH64 of its changes, and the XXH64 of the head. A tile's changes follow its head, or are where an earlier head has them if they're still the same. They're those of the tile and of the eight around it, packed as in a book, with what each place covers.

What's new goes at the end. Once more than half of a file is of no use, it's written anew under another name and takes the old one's place.

They take up room besides the books, which `history-megabytes` doesn't count: some twice as much if all that changed is where everybody sees it, as each change is there for its own tile and for those beside it, and next to nothing if it's under ground. A year of ten players who build all day on the same small piece of land came to 22 MB of books and 49 MB of sieves.

### Versions

**Of the game.** A number of a state means something else after an update, so files have names. They're looked up again each time a book is opened. A block the new version doesn't know counts as one from a mod: it's a hole that nothing is seen through. If the game's version isn't the one `blocks.json` is for, nobody knows what its numbers mean, so changes count as lost until both are the same.

**Of the format.** The last two of the first 8 bytes are its version. A book of a version that isn't known is left out, kept as `.broken`, and said so in the console.

### What can go wrong

| What | Becomes |
| --- | --- |
| The program or the machine stops | The last few seconds are lost at most |
| The disk is full | It's kept in memory and tried again, up to 262,144 changes. Past that, everything before is as it is now |
| A page of a book is broken | The tiles in it count as having changes missing up to the end of that book |
| All of a book is broken | It's left out, kept as `.broken`, and everything before the next one is as it is now |
| A journal is broken | What's after the break is left out. The chunks that isn't right for are found by their sums |
| A sieve is broken, or can't be written | The tiles in it are as they are now until they have been looked at again |
| `stills` is broken or gone, or older than the last change, as after a crash | All the time since nobody knows better counts as standing still, so more is left out |
| The clock jumps ahead | It's believed |
| The clock is set back a little | Up to 2 minutes count as the last minute there was |
| The clock is set back further | The same, for half an hour. If it's still so then, it's believed, and whatever is later counts as of that minute |
| The clock says it's before the record began | It's never believed, and the console says so |
| It's too old, by `history-days` | The history begins at the start of the first day that isn't. The oldest book goes, one an hour at most, so that a wrong clock can't cost all of it |
| It's too much, by `history-megabytes` | The oldest books go at once, and the history begins at the start of the next day |

## Answers

**Since when each tile has looked as it does now** is known for all of them before anybody asks. It's worked out when something in a tile or beside it is saved, by going back until something would show that isn't there today. So for any later minute there's nothing to make, whether somebody has dug there or not: it's as it is now. Only for an earlier one, where the tile looked otherwise and everybody can see so, is there work to do. New ones hold from the next five seconds on, all at once.

**The changes are sifted at the same time.** What's left are those at places that are sent today, and with what each of those places covers they go into `sieves/`. All the others are never read for anybody who asks, and that's what matters: there may be a year of digging under a tile, and whoever asks right after a start, or once nothing is in memory any more, would wait for it. A thread of its own does this, so nobody waits for it either.

What a place covers is only true of the chunks it was worked out from, so it's kept with a mark of them. If any has been saved since, it's worked out again, and what was told of since the changes were sifted is taken in as well. If it weren't, a cover could be taken for a wall like any other, or a wall that has just gone would show what it used to hide. What was changed earlier at a place that has only now come into view is as it is now for those few seconds.

**What may be missing never goes in with it.** While a save isn't explained, its sections count as having changes missing, and that's laid over what was sifted each time a tile is made. So it's gone at once when the save turns out to be fine. What was told late isn't in what was sifted either, though it's in the save. So as soon as such a save is explained, the tiles around it take in all that was told since, and are looked at again. Answers from before the save stay good, and only those that were made meanwhile are made again.

**It's done while the past isn't shown as well**, so that turning `show-history` on finds it done. Then a tile is only looked at ten minutes after it was saved, as one look does for all the saves until then. What's left is what changed in the last minutes before the stop.

**If there's more to do**, as when the history is from before there were sieves or their folder is gone, all of it is done before there's anything to ask for. One thread does it, half of the time at the most, and the system gives it only what time nothing else wants, so neither the game nor today's map waits for it. What it has found out is written every five seconds, and a stop in the middle loses nothing. For a year of ten players, 27 million changes in 319 tiles, it took 19 seconds. On a computer that has nothing to spare it takes longer. After a crash the same is done for the tiles that changed in the last minute before it. Until it's done, `/history.json` gives 503 and never says how far it is, and the page asks again. It's there one second after the start, or two, four, eight and so on.

**What's kept in memory:** for each tile, its answers with the minutes each is good for, and its sifted changes. The answers go when something that shows has changed, and all of it after two minutes without anyone asking.

This takes up to three eighths of `--memory`, on top of it. A third of that is for what browsers have had, as below. Of the rest, five eighths are for the changes, a quarter for the answers and an eighth for chunks.

**What was as it is now** is answered as if today's had been asked for, by today's clock and in today's way: see `server/beat.calx`. So it's there at once if this browser has it, and otherwise it takes just as long as today's would, whether it has to be made or somebody else has it. That says nothing but that it was as it is now, which its tag says too.

**When all others go out:** by a machine that's only reckoned, in `server/line.calx`. It isn't the beat that today's answers go by: that one grows with how long they take, and here that's what mustn't show. Everything asked for goes through the reckoned machine and takes a time there that's known beforehand, by what anybody can see and what this visitor has had:

| What | Takes a thread |
| --- | --- |
| A near tile | 6 ms, 0.06 ms for each layer of it, and 0.11 ms for each thousand places that lamps light |
| A coarser tile | 72% of that for each part that was another, 42% for each that wasn't, and 6 ms |
| An overview, if they've had today's | 72% for each part that was another, and 15 ms |
| Any other overview | As for a coarser tile |

That's 11 ms for a tile of a village and 29 for one of a town that ten players have built on for a year. The difference is nearly all lamps, as most of the time goes into working out what's seen and how light it is. The layers go from the lowest place that the sky reaches up to the highest thing that ever stood there, and only lamps that show count. So everybody can see both. They're found out as the changes are sifted.

A part that this visitor has just had made for the tile beside it costs them nearly nothing, and neither does one that was as it is now if they've had today's version of what's asked for. That's so where the page has just shown it: an overview is laid over today's, and a coarser tile takes today's parts.

**Whether somebody else has had today's never counts**, though the map then has it in memory and it comes sooner in truth. Otherwise anybody could ask for the past of every place in turn and see by the time it takes where others are looking. Two things are known to all already, and count: that the view from the spawn is there, as it's made for everybody, and that an overview or one of the coarsest tiles is, as [contract.md](contract.md) says. So all that shows is that somebody looked at a region.

**How many changes there are to go through never counts.** They take up to a fifth of the time, and there's room for that. But some of them may have been made where nobody saw them, such as in a house that was torn down later. An answer goes out by a precise clock and one tile can be asked for 512 times in a list, so whoever does that could count them one by one.

The times have room for a tile of which nothing is in memory, and for a game that runs beside the map. The machine has as many threads as the real one, and is as slow as this computer is at a piece of work that's always the same. That's kept in steps of about a third, changes only once it's clearly another, and is remembered from one start to the next. Otherwise everything would take now longer, now less, with whatever else the computer does. An answer goes out 120 ms after its turn there is over, or 240 for something coarser. What the real machine has to do besides, which goes by what was dug under ground, never comes into it: it just has to be faster. One that isn't ready by then goes out some whole steps later. If more than 4 of the last 200 that a visitor had are late, everything takes twice as long for that visitor, up to 8 times, and half as long again once 200 were in time. For everybody else it goes on as before, or whoever asks for more than the machine can do would make all of them wait.

**Visitors have equal shares**, of the reckoned machine and of the real one. Whoever asks for a lot waits for it, and nobody else does. Of a list, which is what the page asks for, only half a second's worth is begun at a time, and the rest waits for its turn however much it is. Only tiles that are asked for one by one are turned away, once a visitor waits for 64 of them or for fifteen seconds' worth of work, and a fifth list while four are open. A page has two of those open at the most.

**What a browser has had it can have again at once**, so dragging back over the same days doesn't wait twice. Browsers are told apart by the same cookie as for today's answers. It goes by three things: that this browser had just this tile at just this minute, that this was less than 100 seconds ago, and that less else has been given of the past since, to everybody, than would push it out. It never goes by whether anything there has changed. What the keeper keeps is let go of when something changes, under ground too, and a browser that suddenly had to wait would know of it. So `server/had.calx` has answers of its own, which nothing in the world lets go of. One that's older than ten seconds is made again after it has gone out, and the next ask gets that.

**A tag** comes from the bytes alone. What looks as it does today has today's bytes and today's tag.

## What someone can still learn

- **When something that shows today was built above ground**, and what stood there before. That's what the slider is for. It's also when a hill or a tower was built over something, if it isn't made of earth.
- **That a place above ground covers something**, sometimes: a wall whose block was taken out and replaced turns into today's block early. It looks the same as any wall that was changed.
- **That a hidden way in stood open for long**, by whatever is moved or worked to open it, near or far: something that was gone for more than a week, or something that was put there and stayed for more than a day, such as a wall that a piston holds out over a weekend. Only the time in which somebody shown was near counts for that. It shows as any other change does, with the minutes it began and ended. Nothing says that there's a way in, but whoever knows that can tell when it was open. Something that's used for less than that never shows, however often.
- **That a way in stood open when a chunk first came on the map**: as somebody shown came there for the first time, or as the plugin was first started. Nobody knows that it had ever been shut, so it looks like a wall that was built later, at the visit after it was shut. Today's map has it open for just as long. It's the same with one that stood open when changes went missing, or as the oldest book went, if it's seen shut more than a day after that.
- **When something that stood on a way in was moved for good**: the last time it went, and not that it had come and gone before.
- **That something once stood before a place for a while**, by whoever looked at that place then or keeps an answer from before. If something behind it changed just while it stood there, the past now has that place as it is today whenever it could only be seen past there, and not as they saw it. That gives no time: it's the same whenever something stood before it, and whenever the change was in that time. To anybody else it looks like a place that never changed.
- **That something was undone**, by whoever keeps an answer and asks for the same moment again. What had begun by the first time and was undone by the second is in the first answer alone: gravel that's off its lid just now is gone in the past from the minute it went, and an hour later it never was. Today's map showed that it was gone at the same time, but not since when. So somebody who asks all day long learns no more ways in than somebody who watches today's map all day, but the minute each was opened.
- **That there was a hollow**, if it was there before the record began, and somebody laid a floor of something other than earth over it that isn't level with the ground beside it: one that's a block higher, or in steps down a slope. Ground level is evened out under what's built, so beside a cliff it can be off by as much as the cliff is high, up to where the next ground shows.
- **What lay around a dig**, if it was in the open and still is, such as a heap of blocks or a ladder left beside a pit. And that a tree or a shed stood there and went, as with anything that's gone. Plants and snow don't tell that.
- **That something changed while nobody told of it**, if it was in the same 16 × 16 × 16 blocks as anything that shows: everything within 15 columns of that chunk is then as it is now, at every time before. It doesn't say what it was.
- **What was in a building that's gone**, if its roof went with nobody to tell before that chunk had ever been held against its sums. That's only so right after the history is turned on for the first time, until every chunk of the world has been read once.
- **That somebody who's shown was near for a while**: what's in the past stood there while they were, for longer than the limits in all. Everybody could see them then.
- **That somebody has looked at a region lately**, of 512 × 512 blocks: its overview and its coarsest tile come sooner then. It's the same for today's map. Nobody can tell where in it, or who.
- **How busy the computer is**: by how slow it is at its piece of work, in steps of about a third, and by an answer of one's own that comes a step late now and then. It has to be so busy that it can't do what's reckoned in the time that's reckoned for it. What's under ground adds nothing to the work for an answer, but looking through what was changed there after a save takes a thread of its own for a while, and on a computer with one core that's shared.
- **About how much is recorded in all**: once `history-megabytes` is reached, `from` moves on as new changes come, by whole days. And by whether there's a history one second after the start, or two, four, eight and so on. That goes by how much changed since the tiles were last looked at, which is little but for the first time and after a crash.

## Tests

`tests/history/all.calx` runs all of them, and says how at its top. The `history` part of `tests/calcite/live.calx` goes from blocks that change in a real game to what the page shows in a browser.
