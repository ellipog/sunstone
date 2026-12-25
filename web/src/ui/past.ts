// Back in time: a slab of calcite with a layer for each day, as the stone grows them. The layers up to the day
// that's shown are dark, and those after it still pale. A hand drags through them, or they're played.
//
// The words and the handle keep up with the hand, whatever the line to the server is like. The dark part of
// the slab ends at the day that's on the screen, so when it's behind the handle, that day is on its way.
import { insist, json, Refused } from "../again";
import type { MobLayer } from "../mobs";
import { clamp } from "../math";
import { DAY, daysAgo, HOUR, layersOf, MINUTE, named, nearest, NOW, shareOf, stepOf, stopsOf, withStop } from "./days";
import { $, type TheMap } from "./page";
import { words } from "./words";

/** How high the slab is in pixels, how far its cuts lean over that height, and the room for the handle at its ends. */
const HIGH = 26;
const LEAN = 7;
const ROOM = 8;
/** How high and wide the handle is. */
const TALL = 40;
const WIDE = 13;
/** How long a hand must rest before what it's at is fetched as fine as it gets, in milliseconds. */
const REST = 220;
/** How long a day may be on its way before that's said. */
const PATIENCE = 450;
/** How long playing all of it takes, and the least and most a stop is shown for, in milliseconds. */
const FILM = 24000;
const SHORTEST = 170;
const LONGEST = 900;

export class Past {
  private readonly panel = $("past");
  private readonly opener = $("show-past");
  private readonly slider = $("days");
  private from = 0;
  private to = 0;
  /** How far the server's clock is ahead of this one. */
  private ahead = 0;
  private stops: number[] = [];
  private i = 0;
  private step = DAY;
  private playing = false;
  private resting = 0;
  private waiting = 0;
  private wide = 0;
  /** Called when it's opened, and when what's shown goes from now to the past or back. */
  onopen?: () => void;
  onchange?: (past: boolean) => void;

  constructor(private readonly map: TheMap, private readonly mobs: MobLayer) {
    this.opener.addEventListener("click", () => (this.open ? this.close() : void this.show()));
    $("past-close").addEventListener("click", () => this.close());
    $("to-now").addEventListener("click", () => {
      this.pause();
      this.go(this.stops.length - 1);
      this.slider.focus({ preventScroll: true });
    });
    $("play").addEventListener("click", () => (this.playing ? this.pause() : this.play()));
    map.past.onshown = (moment) => this.shown(moment);
    new ResizeObserver(() => this.draw()).observe(this.slider);
    this.hold();
  }

  get open(): boolean {
    return !this.panel.hidden;
  }

  /** The moment that's chosen, 0 for now. */
  get moment(): number {
    return this.open ? this.stops[this.i] : NOW;
  }

  /** Whether the past is what's chosen, or still on the screen. */
  get past(): boolean {
    return this.moment !== NOW || this.map.past.shown !== NOW;
  }

  /** Asks the server whether it has a history. Without one there's no trace of any of this. */
  async learn(): Promise<boolean> {
    try {
      const said = await insist("/history.json", json<{ from: number; to: number }>, { cache: "no-store" }).catch((e) => {
        if (e instanceof Refused) return null;
        throw e;
      });
      const has = said !== null && Number.isFinite(said.from) && Number.isFinite(said.to) && said.to - said.from >= 2 * MINUTE;
      if (has) {
        this.ahead = said.to - Date.now();
        // One that's open keeps its stops, or they'd move under the hand.
        if (!this.open) this.take(said.from, said.to);
      }
      this.opener.hidden = !has;
      if (!has && this.open) this.close();
      return has;
    } catch {
      return !this.opener.hidden;
    }
  }

  /** The server is there, at first or again. A moment that's on the screen is asked about anew, once there's a past to ask for. */
  async back() {
    if (await this.learn()) this.map.past.again();
  }

  private take(from: number, to: number) {
    this.from = from;
    this.to = to;
    this.step = stepOf(from, to);
    this.stops = stopsOf(from, to);
    this.i = this.stops.length - 1;
    this.slider.setAttribute("aria-valuemax", String(this.i));
    $("first-day").textContent = words.past.short(new Date(from));
  }

  /** Opens it, at now or at a moment from a link. Says whether that moment is one there is. */
  async show(moment = NOW) {
    // It's known by now, unless a link leads there. Asking anew takes the end of it up to now.
    const learnt = this.learn();
    if (this.opener.hidden && !(await learnt)) return false;
    this.panel.hidden = false;
    this.opener.setAttribute("aria-expanded", "true");
    document.body.classList.add("days");
    this.map.browsing = true;
    this.onopen?.();
    this.draw();
    const there = moment !== NOW && moment >= this.from - MINUTE && moment < this.to;
    if (there) {
      this.stops = withStop(this.stops, moment);
      this.slider.setAttribute("aria-valuemax", String(this.stops.length - 1));
    }
    this.i = there ? nearest(this.stops, this.from, this.to, shareOf(moment, this.from, this.to)) : this.stops.length - 1;
    if (there) this.go(this.i);
    else this.tell();
    return moment === NOW || there;
  }

  /** Closes it, and goes back to now. */
  close() {
    if (!this.open) return;
    const inside = this.panel.contains(document.activeElement);
    this.pause();
    clearTimeout(this.resting);
    this.panel.hidden = true;
    this.opener.setAttribute("aria-expanded", "false");
    document.body.classList.remove("days");
    this.i = this.stops.length - 1;
    // What was kept for going back and forth is let go of once now is on the screen.
    if (this.map.past.shown === NOW && this.map.past.since === null) this.map.browsing = false;
    else this.map.past.go(NOW);
    this.tell();
    if (inside) this.opener.focus();
  }

  play() {
    if (this.playing || !this.open) return;
    this.playing = true;
    clearTimeout(this.resting);
    // From now there's only the beginning to go to, as with a film that has ended.
    if (this.moment === NOW) this.i = -1;
    this.panel.classList.add("playing");
    $("play").setAttribute("aria-label", words.past.pause);
    this.next();
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    this.panel.classList.remove("playing");
    $("play").setAttribute("aria-label", words.past.play);
    // It stops at what's on the screen, and not at what's on its way.
    const shown = this.stops.indexOf(this.map.past.shown);
    this.go(shown >= 0 ? shown : this.i);
  }

  private next() {
    if (this.i + 1 >= this.stops.length) {
      this.pause();
      return;
    }
    const long = clamp(FILM / this.stops.length, SHORTEST, LONGEST);
    this.map.past.go(this.stops[++this.i], true, performance.now() + long);
  }

  // A moment has come to the screen.
  private shown(moment: number) {
    if (!this.open && moment === NOW) this.map.browsing = false;
    const now = moment === NOW;
    if (this.mobs.shown !== now) {
      this.mobs.shown = now;
      this.map.wake();
    }
    this.tell();
    if (this.playing) this.next();
  }

  /** Goes to a stop. While a hand moves, one after the other may be called for, faster than they come. */
  private go(i: number, moving = false) {
    this.i = clamp(i, 0, this.stops.length - 1);
    this.map.past.go(this.stops[this.i], moving);
    clearTimeout(this.resting);
    if (moving) this.resting = window.setTimeout(() => this.go(this.i), REST);
    this.tell();
  }

  private hold() {
    const { slider } = this;
    const at = (e: PointerEvent) => {
      const b = slider.getBoundingClientRect();
      const share = clamp((e.clientX - b.left - ROOM) / Math.max(1, b.width - ROOM * 2), 0, 1);
      const i = nearest(this.stops, this.from, this.to, share);
      if (i !== this.i) this.go(i, true);
    };
    slider.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      this.pause();
      slider.setPointerCapture(e.pointerId);
      this.panel.classList.add("held");
      at(e);
    });
    slider.addEventListener("pointermove", (e) => {
      if (slider.hasPointerCapture(e.pointerId)) at(e);
    });
    slider.addEventListener("lostpointercapture", () => {
      this.panel.classList.remove("held");
      this.go(this.i);
    });
    slider.addEventListener("keydown", (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === " ") {
        e.preventDefault();
        if (this.playing) this.pause();
        else this.play();
        return;
      }
      // A page is a week, or a day where the stops are hours apart.
      const page = Math.max(2, Math.round((this.step >= DAY ? 7 * DAY : DAY) / this.step));
      const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: page, PageDown: -page }[e.key];
      const to = { Home: 0, End: this.stops.length - 1 }[e.key];
      if (by === undefined && to === undefined) return;
      e.preventDefault();
      this.pause();
      this.go(to ?? this.i + by!, true);
    });
  }

  // What's said of the moment that's chosen: its day, and how long ago that was.
  private name(): [day: string, ago: string] {
    const w = words.past;
    const stop = this.stops[this.i];
    if (stop === NOW || stop === undefined) return [w.now, w.invite];
    const now = Date.now() + this.ahead;
    const at = named(stop, this.step);
    const days = daysAgo(at, now);
    const day = days === 0 ? w.today : days === 1 ? w.yesterday : w.day(new Date(at), new Date(now));
    if (this.i === 0) return [day, w.oldest];
    const gone = now - stop;
    if (this.step >= DAY) return [day, days < 2 ? "" : w.days(days)];
    if (gone < HOUR) return [day, w.minutes(Math.max(1, Math.round(gone / MINUTE)))];
    const hours = Math.round(gone / HOUR);
    if (hours < 24) return [day, w.hours(hours)];
    if (this.step < 6 * HOUR) return [day, w.daysAndHours(Math.floor(hours / 24), hours % 24)];
    const part = w.part(new Date(at).getHours());
    return [day, days < 2 ? part : w.inPart(w.days(days), part)];
  }

  private tell() {
    const { past } = this;
    if (document.body.classList.contains("then") !== past) {
      document.body.classList.toggle("then", past);
      this.onchange?.(past);
    }
    clearTimeout(this.waiting);
    if (!this.open) return;
    const [day, ago] = this.name();
    const chosen = this.moment;
    const comes = this.map.past.shown !== chosen;
    $("when-day").textContent = day;
    $("when-ago").textContent = ago;
    $("to-now").hidden = !past;
    $("past-close").hidden = past;
    // Said only of one that takes a while, or it would flicker with every step.
    if (comes && !this.playing) this.waiting = window.setTimeout(() => ($("when-ago").textContent = words.past.fetching), PATIENCE);
    this.slider.setAttribute("aria-valuenow", String(this.i));
    this.slider.setAttribute("aria-valuetext", chosen === NOW ? day : words.past.said(day, ago));
    this.mark();
  }

  // The slab.

  private x(share: number): number {
    return ROOM + share * (this.wide - ROOM * 2);
  }

  // A piece of it between two places, with both sides leaning as calcite splits.
  private piece(from: number, to: number, high = HIGH, lean = LEAN): string {
    const [top, bottom] = [(TALL - high) / 2, (TALL + high) / 2];
    const f = (n: number) => n.toFixed(1);
    return `M${f(from + lean / 2)} ${f(top)}L${f(to + lean / 2)} ${f(top)}L${f(to - lean / 2)} ${f(bottom)}L${f(from - lean / 2)} ${f(bottom)}Z`;
  }

  private draw() {
    this.wide = this.slider.clientWidth;
    if (!this.wide || !this.stops.length) return;
    $("layers").setAttribute("viewBox", `0 0 ${this.wide} ${TALL}`);
    const cuts = [0, ...layersOf(this.from, this.to, this.wide - ROOM * 2), 1].map((s) => this.x(s));
    // The ends reach a little past the first and the last day, for the handle to stand on.
    cuts[0] -= 4;
    cuts[cuts.length - 1] += 4;
    const whole = this.piece(cuts[0], cuts[cuts.length - 1]);
    let even = "";
    for (let i = 1; i < cuts.length - 1; i += 2) even += this.piece(cuts[i], cuts[i + 1]);
    for (const id of ["core", "grown", "core-edge"]) $(id).setAttribute("d", whole);
    for (const id of ["core-even", "grown-even"]) $(id).setAttribute("d", even);
    this.mark();
  }

  private mark() {
    if (!this.wide) return;
    const at = (moment: number) => this.x(shareOf(moment, this.from, this.to));
    $("grown-edge").setAttribute("d", this.piece(-20, at(this.map.past.shown)));
    const hand = at(this.stops[this.i] ?? NOW);
    $("day-handle").setAttribute("d", this.piece(hand - WIDE / 2, hand + WIDE / 2, TALL - 3, (LEAN * (TALL - 3)) / HIGH));
  }
}
