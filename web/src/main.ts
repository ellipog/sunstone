// The page around the map. Each part is in ui/, and this puts them together: load, arrive, and then
// keep every part up to date with the map.
import { SunMap } from "./map";
import { MobLayer } from "./mobs";
import { keepAddress, readAddress } from "./ui/address";
import { Card } from "./ui/card";
import { fly, land } from "./ui/flight";
import { keys, pointers } from "./ui/gestures";
import { Hint } from "./ui/hint";
import { Loading } from "./ui/loading";
import { Looks } from "./ui/looks";
import { $, calm, dimensions, HOME, type TheMap } from "./ui/page";
import { Place } from "./ui/place";
import { PlayerMode } from "./ui/player";
import { Server } from "./ui/server";
import { Stone } from "./ui/stone";
import { Controls } from "./ui/view";
import { say, words } from "./ui/words";

async function begin() {
  say();
  const start = readAddress();
  const stone = new Stone();
  if (start?.time !== undefined) stone.start(start.time);
  const loading = new Loading(stone);

  const map: TheMap = await SunMap.open($<HTMLCanvasElement>("map"));
  (window as unknown as { sunstone: SunMap }).sunstone = map;
  const mobs = new MobLayer(map as SunMap);
  map.layers.push(mobs);
  (window as unknown as { mobs: MobLayer }).mobs = mobs;
  if (start?.time !== undefined) map.time = start.time;

  const hint = new Hint();
  const card = new Card(map);
  const place = new Place(map, stone, () => card.close());
  // One panel at a time: on a phone each takes all there is.
  const controls: Controls = new Controls(map, hint, () => looks.show(false));
  const looks: Looks = new Looks(map, () => controls.show(false));
  const player = new PlayerMode(map);
  player.onpress = (x, y) => card.show(map.find(x, y));
  player.onchange = () => {
    card.close();
    controls.show(false);
  };
  stone.onnorth = () => {
    fly(map, { turn: 0 });
    hint.did("turn");
  };
  stone.onturn = () => {
    land();
    hint.did("turn");
  };

  const go = (to: NonNullable<ReturnType<typeof readAddress>>) => {
    player.drop();
    place.enter(dimensions(map).findIndex((d) => d.id === to.dimension));
    // Someone who's to stand there is let down once there's something to stand on.
    map.jump(to.view.far === 0 ? { ...to.view, far: 40, tilt: HOME.tilt } : to.view);
    if (to.view.far === 0 && !document.body.classList.contains("loading")) stand(to);
  };
  const stand = ({ view }: NonNullable<ReturnType<typeof readAddress>>) => {
    player.enter({ eye: [view.x!, view.y!, view.z!], turn: view.turn!, tilt: view.tilt! });
  };
  addEventListener("hashchange", () => {
    const to = readAddress();
    if (!to) return;
    land();
    card.close();
    go(to);
    if (to.time !== undefined) map.time = to.time;
    stone.show();
  });

  let server: Server | undefined;
  const address = keepAddress(map);
  // The map draws only when something changes, so what's told less often has a timer of its own,
  // which runs once more after the last frame.
  let telling = 0;
  const tell = () => {
    telling = 0;
    place.tell();
    controls.tell();
    looks.tell();
    server?.watch();
    if (!document.body.classList.contains("loading") && address()) telling = window.setTimeout(tell, 250);
  };
  map.onframe = () => {
    stone.compass(map.view.turn);
    card.follow();
    telling ||= window.setTimeout(tell, 200);
  };

  // One arrival: down from high over the world to its spawn. A link goes straight to its place.
  // Until then the view waits where it ends, so what's there loads meanwhile.
  const home = { ...map.view, ...HOME };
  if (start) go(start);
  map.start();
  await Promise.all([loading.landed(map), (map as SunMap).known]);
  document.body.classList.remove("loading");
  $("status").hidden = true;
  if (!start && !calm()) {
    // Any higher and the map drops the blocks that are still on their way.
    map.jump({ far: 880, tilt: 1.25, turn: HOME.turn - 0.9 });
    fly(map, home, "out");
  }
  // Nothing on the map can be pressed before it's there to see.
  pointers(map, hint, (x, y) => {
    // On a phone the open panel covers half the map, so a press beside it only closes it.
    if ((controls.open || looks.open) && innerWidth <= 620) {
      controls.show(false);
      looks.show(false);
    }
    else card.show(map.find(x, y));
  });
  keys(map, hint);
  addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target === $("map")) {
      // Or the same press goes on to the card's button, which has the focus by then.
      e.preventDefault();
      card.show(map.find(innerWidth / 2, innerHeight / 2), true);
    }
    if (e.key !== "Escape") return;
    if (card.open) card.close();
    else if (controls.open) controls.show(false);
    else if (looks.open) looks.show(false);
    else player.leave();
  });
  if (start?.view.far === 0) stand(start);
  await stone.filled();
  stone.open(map);
  hint.open();
  server = new Server(map);
}

begin().catch(async (e: unknown) => {
  console.error(e);
  // A server that went away says "Failed to fetch", which helps nobody.
  const why = e instanceof TypeError ? words.failed.server : e instanceof Error ? e.message : String(e);
  document.body.classList.remove("loading");
  document.body.classList.add("failed");
  $("where").hidden = $("controls").hidden = true;
  $("status").hidden = false;
  $("status").textContent = words.failed.open(why);
  $("again").hidden = false;
  $("again").addEventListener("click", () => location.reload());
});
