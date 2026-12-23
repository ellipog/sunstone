# Many tiles in one request

A browser gives a server six connections over HTTP/1.1, so tiles asked for one by one wait for each other. Each takes 10 ms at least, even when the server has it in memory, so that nobody can tell whether it had. `POST /tiles` asks for up to 1,024 at once and gets each one as soon as it's ready.

## Asking

The body is JSON: a list with four whole numbers for each tile.

```json
[[0, 0, 12, -3], [0, 0, 13, -3], [0, 2, 3, -1, "14695981039346656037"]]
```

They're the dimension, the level, `x` and `z`, as in `/tile/D/L/X/Z`. Level 0 is the finest, and level 4 stands for the overview of a region.

A fifth part may be the tag of the version you have already, as a string. If the tile is still that version, no bytes are sent for it.

Put the tiles in the order you want them. The server takes them in that order, near tiles and all others side by side, but one can overtake another that takes longer to make. One it already has takes its turn like any other, unless the same browser has had it a while ago, and then it comes at once.

## The answer

It's `200` with a stream of records, one for each tile in the list, in whatever order they're ready. The stream ends after the last. All numbers are little-endian.

| Bytes | Type | What |
| --- | --- | --- |
| 0 to 3 | u32 | Which tile it is: its place in your list, from 0 |
| 4 to 7 | u32 | Its status, below |
| 8 to 11 | u32 | How many bytes of tile follow, 0 unless the status is 200 |
| 12 to 19 | u64 | Its tag. As a string of digits, it's what to send as the fifth part, and it's the number in the `ETag` of the same tile asked for alone |
| 20 on | | The tile, packed with gzip |

A record can be split anywhere between two reads of the stream, so gather the bytes until a whole one is there.

The bytes are the ones `/tile` sends, but here the browser doesn't unpack them. A worker does it with `new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()`.

| Status | Means |
| --- | --- |
| 200 | Here it is |
| 204 | There's nothing there |
| 304 | It's still the version whose tag you sent |
| 404 | There's no such dimension or level |
| 500 | A mistake in the server stopped it. Leave it out: it won't work before the tile's chunks change, and `/events` names it then |
| 503 | The game is halfway through saving it. Ask again in a second, and keep showing what was there |

## Stopping

Abort the `fetch`. The server sees the connection close, and doesn't make what's left unless someone else wants it. To change your mind about part of a list, abort it and send a new one: what the server has made by then is kept.

If you stop reading, the server stops sending after about 1 MB, and lets the connection go after a minute.

## Limits

- A list that isn't one, is empty, or has more than 1,024 tiles gives `400`.
- Each client may have 4 lists open at once. A fifth gives `429` with `Retry-After`.
- 16 tiles of a list are made at a time. They count towards the 64 that a client may wait for in all, along with those asked for one by one.

`GET /tile/...` works as before, and is still the one to use for a single tile, since the browser keeps its answers.
