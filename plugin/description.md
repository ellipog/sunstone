Sunstone is a 3D map of your world that opens in any browser. It's on the address players join by, such as `http://play.example.com:25565`, so there's no other port to open and no other server to run.

**What you see**

- The land as it's saved, close up and far away, by day and by night.
- Players and animals as they move, with what they hold and wear.
- Four looks, from the game's own to ray traced, and a player mode in which you walk about.
- A picture of the place when somebody pastes a link to it in Discord.

**What it keeps to itself**

- Whoever sneaks, is invisible, looks on, has vanished, or is in a cave or under a roof isn't on the map.
- What hidden players build shows only once somebody who isn't hiding comes near.
- What's under ground never leaves the server.
- The Nether is off the map until you turn it on.

**To begin with**

1. Install it and start the server. The first time it fetches Minecraft's textures from Mojang, about 40 MB, and then reads the whole world once before the map opens, some seconds for each gigabyte. What anybody has built by then is on the map, hidden players too.
2. Open the address players join by in a browser, with its port.
3. In the game, `/map` gives a link that opens the map where you stand.

The settings are in `plugins/sunstone/sunstone.toml`, with a line on each.

**Good to know**

- It needs a Calcite with plugin API 1.28. The nightly builds have that from 27 December 2026 on, and stable releases from 1.2.
- With `require-trusted-plugins=true`, put `sunstone` in `trusted-plugins` and give it `action_audit` in `plugins/capabilities.toml`.
- Pages come over plain HTTP. For HTTPS, put a web server such as Caddy in front.
- A world made in advance, or a large paste, shows once players have been there. An operator can show all of it at once with `/map show all`, which also shows what hidden players have built.
- On Windows the map is away while the server restarts.
