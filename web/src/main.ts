// The page around the map. Each part is in ui/, and this puts them together: load, arrive, and then
// keep every part up to date with the map.
import { waitFor } from "./again";
import { Keep } from "./keep";
import { SunMap } from "./map";
import { MobLayer } from "./mobs";
import { askWho, seesLess, signIn, type SignedIn, signOut, takeKey, type Who } from "./ui/account";
import { keepAddress, readAddress, readMoment } from "./ui/address";
import { Card } from "./ui/card";
import { fly, land } from "./ui/flight";
import { keys, pointers } from "./ui/gestures";
import { Hint } from "./ui/hint";
import { Loading, Stuck } from "./ui/loading";
import { Looks } from "./ui/looks";
import { Names } from "./ui/names";
import { $, calm, dimensions, HOME, type TheMap } from "./ui/page";
import { Past } from "./ui/past";
import { People } from "./ui/people";
import { Place } from "./ui/place";
import { PlayerMode } from "./ui/player";
import { Server } from "./ui/server";
import { Stone } from "./ui/stone";
import { Controls } from "./ui/view";
import { say, words } from "./ui/words";

// index.html looks for this, to tell a script that ran from one that came broken.
(window as unknown as { began: boolean }).began = true;

// It takes a while to open, so that's done while the page waits for the server.
const keep = new Keep();

async function begin() {
  say();
  const start = readAddress();
  const then = readMoment();
  const stone = new Stone();
  if (start?.time !== undefined) stone.start(start.time);
  const loading = new Loading(stone);
  // The styles may have to be asked for again, which index.html does, and without them nothing has a size.
  const { styled } = window as unknown as { styled?: Promise<void> };
  if (document.documentElement.classList.contains("bare")) void styled?.then(waitFor());

  // Before any tile is asked for, since what someone may see depends on who they are.
  const key = takeKey();
  const signing: Promise<SignedIn | null> = key === null ? Promise.resolve(null) : signIn(key);
  const known = loading.world();
  // It's waited for below. Until then nobody would hear that it failed.
  known.catch(() => {});
  const signed = await signing;
  await styled;
  const map: TheMap = await SunMap.open($<HTMLCanvasElement>("map"), known, keep);
  (window as unknown as { sunstone: SunMap }).sunstone = map;
  const mobs = new MobLayer(map as SunMap);
  map.layers.push(mobs);
  (window as unknown as { mobs: MobLayer }).mobs = mobs;
  if (start?.time !== undefined) map.time = start.time;

  const hint = new Hint();
  const card = new Card(map);
  const names = new Names(map, mobs);
  // A name is what's nearest to whoever looks, and pressing it is pressing the player.
  const find = (x: number, y: number) => names.find(x, y) ?? map.find(x, y);
  const place = new Place(map, stone, () => {
    card.close();
    people.leave();
  });
  // One panel at a time: on a phone each takes all there is.
  const controls: Controls = new Controls(map, hint, () => only(controls));
  const looks: Looks = new Looks(map, () => only(looks));
  const player = new PlayerMode(map);
  const people: People = new People(map, mobs, place, player);
  const past: Past = new Past(map, mobs);
  const only = (one: object) => {
    for (const panel of [controls, looks, people]) if (panel !== one) panel.show(false);
  };
  people.onopen = () => only(people);
  past.onopen = () => {
    only(past);
    card.close();
  };
  past.onchange = (away) => {
    card.close();
    people.inPast(away);
    tellSoon();
  };
  player.onpress = (x, y) => card.show(find(x, y));
  player.onchange = () => {
    card.close();
    controls.show(false);
  };
  card.moment = () => past.moment;
  card.onfollow = (id) => {
    card.close();
    people.follow(id);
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
    people.leave();
    player.drop();
    place.enter(dimensions(map).findIndex((d) => d.id === to.dimension));
    // Someone who's to stand there is let down once there's something to stand on.
    map.jump(to.view.far === 0 ? { ...to.view, far: 40, tilt: HOME.tilt } : to.view);
    if (to.view.far === 0 && !document.body.classList.contains("loading")) stand(to);
  };
  const stand = ({ view }: NonNullable<ReturnType<typeof readAddress>>) => {
    player.enter({ eye: [view.x!, view.y!, view.z!], turn: view.turn!, tilt: view.tilt! });
  };
  const goBack = async (moment: number) => {
    if (!moment) past.close();
    else if (!(await past.show(moment))) tellThem(words.past.gone);
  };
  addEventListener("hashchange", () => {
    const to = readAddress();
    if (!to) return;
    land();
    card.close();
    go(to);
    if (to.time !== undefined) map.time = to.time;
    stone.show();
    void goBack(readMoment());
  });

  let server: Server | undefined;
  const address = keepAddress(map, () => past.moment);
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
  const tellSoon = () => {
    telling ||= window.setTimeout(tell, 200);
  };
  map.onframe = () => {
    stone.compass(map.view.turn);
    card.follow();
    tellSoon();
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
    if ((controls.open || looks.open || people.open) && innerWidth <= 620) only(map);
    else card.show(find(x, y));
  }, () => people.leave());
  keys(map, hint, () => people.leave());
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
    else if (people.open) people.show(false);
    else if (player.on) player.leave();
    else past.close();
  });
  if (start?.view.far === 0) stand(start);
  await stone.filled();
  stone.open(map);
  hint.open();

  // Who's signed in, and what to do when that changes.
  let who: Who | null = null;
  const signedIn = (now: Who | null) => {
    // Someone who may see less now mustn't have the rest on the screen, or in the page's memory.
    if (seesLess(who, now)) {
      location.reload();
      return;
    }
    if (who && !now) tellThem(words.account.ended);
    who = now;
    people.signedIn(now);
  };
  people.onsignout = () => {
    void signOut().finally(() => location.reload());
  };
  if (signed && "who" in signed) {
    signedIn(signed.who);
    $("said").textContent = words.account.welcome(signed.who.name);
  } else if (signed) tellThem(signed.wrong === "used" ? words.account.used : words.account.failed);
  server = new Server(map, () => mobs.looking());
  // The server closes the stream when a session ends or changes, so each time it opens is a time to ask.
  // Neither waits for the other: it may take minutes until there's a past to ask for, and a session may end meanwhile.
  const oneByOne = (ask: () => Promise<void>) => {
    let asking = false;
    return () => {
      if (asking) return;
      asking = true;
      void Promise.allSettled([ask()]).then(() => (asking = false));
    };
  };
  const [askAgain, learnAgain] = [oneByOne(() => askWho().then(signedIn)), oneByOne(() => past.back())];
  server.onopen = () => {
    askAgain();
    learnAgain();
  };
  if (then) await goBack(then);
}

/** Says something that stays until it's closed. */
function tellThem(text: string) {
  $("told").hidden = false;
  $("told-text").textContent = text;
  $("told-close").onclick = () => {
    $("told").hidden = true;
    $("map").focus({ preventScroll: true });
  };
}

begin().catch(async (e: unknown) => {
  console.error(e);
  // A server that went away says "Failed to fetch", which helps nobody.
  const why = e instanceof TypeError ? words.failed.server : e instanceof Error ? e.message : String(e);
  document.body.classList.remove("loading");
  document.body.classList.add("failed");
  for (const id of ["top", "foot"]) $(id).hidden = true;
  $("status").hidden = false;
  $("status").textContent = e instanceof Stuck ? why : words.failed.open(why);
  $("again").hidden = false;
  $("again").addEventListener("click", () => location.reload());
});
