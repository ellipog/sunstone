// Who's here: how many are on, a list to go to one of them, and going along with them. And who's signed in.
//
// The server says who each visitor is told of, and this shows them and nobody else. When someone's gone from
// what it sends, they're gone from here, and going along with them ends without a word, whether they left
// or hid. Only staff are told of players who are hidden from others, and each of those is marked.
import type { MobLayer } from "../mobs";
import type { Player } from "../mobs/players";
import type { Who } from "./account";
import { fly, isFlying, land } from "./flight";
import { $, dimensions, type TheMap } from "./page";
import type { Place } from "./place";
import type { PlayerMode } from "./player";
import { words } from "./words";

/** How far off someone is looked at from, when it was from further off before. */
const NEAR = 80;

export class People {
  private readonly box = $("people");
  private readonly opener = $("show-people");
  private readonly panel = $("people-panel");
  private readonly list = $("people-list");
  private all: Player[] = [];
  private who: Who | null = null;
  private past = false;
  private drawn = "";
  /** Whose faces aren't there yet, or are only the game's own until theirs come. */
  private readonly faces = new Map<HTMLCanvasElement, string>();
  private followed: { id: number; name: string } | null = null;
  onopen?: () => void;
  onsignout?: () => void;

  constructor(private readonly map: TheMap, private readonly mobs: MobLayer, private readonly place: Place, private readonly walk: PlayerMode) {
    this.opener.addEventListener("click", () => this.show(!this.open));
    $("follow-stop").addEventListener("click", () => {
      this.leave();
      $("map").focus({ preventScroll: true });
    });
    $("sign-out").addEventListener("click", () => this.onsignout?.());
    addEventListener("players", (e) => this.take((e as CustomEvent<Player[]>).detail));
    walk.onalone = () => this.leave();
    walk.onwalk = () => this.join();
  }

  get open(): boolean {
    return !this.panel.hidden;
  }

  show(on: boolean) {
    if (on === this.open) return;
    const inside = this.panel.contains(document.activeElement);
    this.panel.hidden = !on;
    this.opener.setAttribute("aria-expanded", String(on));
    document.body.classList.toggle("meeting", on);
    if (on) this.onopen?.();
    else if (inside) this.opener.focus();
    this.draw();
  }

  /** Who's signed in, or `null` for nobody. */
  signedIn(who: Who | null) {
    this.who = who;
    this.draw();
  }

  /** Nobody's there in the past: where they were isn't kept. */
  inPast(past: boolean) {
    this.past = past;
    if (past) this.leave();
    this.draw();
  }

  /** What the server tells of, all of it each time. */
  private take(players: Player[]) {
    const known = dimensions(this.map);
    this.all = players.filter((p) => known[p.dimension]).sort((a, b) => Number(b.you ?? false) - Number(a.you ?? false) || a.name.localeCompare(b.name));
    if (this.followed) this.keepUp();
    this.draw();
  }

  /** Nobody can be told of while the server's away. */
  forget() {
    this.take([]);
  }

  private draw() {
    const { all, who, faces } = this;
    for (const [canvas, skin] of faces) if (this.mobs.face(skin, canvas)) faces.delete(canvas);
    const shown = this.past ? [] : all;
    const now = JSON.stringify([shown.map((p) => [p.id, p.name, p.skin, p.dimension === this.map.dimension, p.hidden, p.you]), who, this.open, this.followed, this.past]);
    if (now === this.drawn) return;
    this.drawn = now;

    const none = !shown.length && !who;
    if (none && this.open) this.show(false);
    this.box.hidden = this.past || none;
    const secret = shown.filter((p) => p.hidden?.length).length;
    $("people-name").textContent = who?.name ?? "";
    $("people-name").hidden = !who;
    $("people-count").textContent = shown.length || this.open ? (shown.length ? words.people.count(shown.length) : words.people.nobody) : "";
    $("people-badge").textContent = words.people.badge(secret);
    $("people-badge").dataset.n = String(secret);
    $("people-badge").hidden = !secret;
    $("people-some").textContent = words.people.some(secret);
    $("people-some").hidden = !secret;
    $("account").hidden = !who;
    if (who) $("account-name").textContent = words.account.signedIn(who.name);
    this.box.classList.toggle("alone", !shown.length);
    $("follow").hidden = !this.followed;
    if (!this.open) return;

    // The one with the focus keeps it, though the list around it is made anew.
    const focused = (document.activeElement as HTMLElement | null)?.dataset.player;
    for (const canvas of this.faces.keys()) if (this.list.contains(canvas)) this.faces.delete(canvas);
    this.list.replaceChildren(...shown.map((p) => this.row(p)));
    if (focused) this.list.querySelector<HTMLElement>(`[data-player="${focused}"]`)?.focus();
  }

  private row(p: Player): HTMLElement {
    const item = document.createElement("li");
    const button = document.createElement("button");
    const name = document.createElement("b");
    const more = document.createElement("small");
    button.type = "button";
    button.dataset.player = String(p.id);
    button.setAttribute("aria-current", String(this.followed?.id === p.id));
    name.textContent = p.name;
    const where = p.dimension === this.map.dimension ? "" : dimensions(this.map)[p.dimension].name;
    const why = (p.hidden ?? []).map((h) => words.people.hidden[h] ?? words.people.alsoHidden);
    more.textContent = [p.you ? words.people.you : "", where].filter(Boolean).join(", ");
    button.append(this.portrait(p.skin), name, more);
    for (const w of why) {
      const mark = document.createElement("i");
      mark.textContent = w;
      button.append(mark);
    }
    button.setAttribute("aria-label", [words.people.go(p.name), more.textContent, ...why].filter(Boolean).join(", "));
    button.addEventListener("click", () => {
      this.follow(p.id);
      if (innerWidth <= 620) this.show(false);
    });
    item.append(button);
    return item;
  }

  private portrait(skin: string, canvas = document.createElement("canvas")): HTMLCanvasElement {
    canvas.width = canvas.height = 8;
    canvas.setAttribute("aria-hidden", "true");
    if (!this.mobs.face(skin, canvas)) this.faces.set(canvas, skin);
    return canvas;
  }

  // Going along with someone.

  /** Goes to a player, and along with them from then on: from above, or beside them for one who walks. */
  follow(id: number) {
    const p = this.all.find((o) => o.id === id);
    if (!p) return;
    this.leave();
    this.followed = { id, name: p.name };
    $("follow-name").textContent = p.name;
    this.portrait(p.skin, $<HTMLCanvasElement>("follow-face"));
    $("said").textContent = `${words.people.following} ${p.name}`;
    this.join();
    this.draw();
  }

  /** Stops going along, and stays where that led. */
  leave() {
    if (!this.followed) return;
    this.followed = null;
    this.map.leader = null;
    this.walk.beside(null);
    this.draw();
  }

  // Puts the view with whom it goes along with, the way it's looked at now.
  private join() {
    const { map, followed } = this;
    if (!followed) return;
    const p = this.all.find((o) => o.id === followed.id);
    if (!p) return this.leave();
    const { lead } = this;
    if (p.dimension !== map.dimension) {
      this.walk.drop();
      this.place.enter(p.dimension);
      map.jump({ x: p.at[0], z: p.at[2] });
    }
    if (this.walk.on) {
      map.leader = null;
      this.walk.beside(lead);
      return;
    }
    // A long way is flown, and from there on the view keeps with them.
    const mine = followed;
    fly(map, { x: p.at[0], z: p.at[2], far: Math.min(map.heading.far, NEAR) }, "both", () => {
      if (this.followed === mine && !this.walk.on) map.leader = lead;
    });
  }

  private readonly lead = () => {
    const at = this.followed && this.mobs.players.find(this.followed.id);
    return at && at.dimension === this.map.dimension ? at.at : null;
  };

  // The server has told anew of who's there.
  private keepUp() {
    const mine = this.followed!;
    let p = this.all.find((o) => o.id === mine.id);
    // Someone who comes out of hiding has another number from then on. Staff had them in sight all along.
    if (!p && this.who?.may.includes("hidden")) {
      p = this.all.find((o) => o.name === mine.name);
      if (p) mine.id = p.id;
    }
    if (!p) {
      land();
      this.leave();
    } else if (p.dimension !== this.map.dimension) this.join();
    // Someone turned the view on its way there, which stopped it. It keeps up from where it is.
    else if (!this.walk.on && !this.map.walker && !isFlying()) this.map.leader ??= this.lead;
  }
}
