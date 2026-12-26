// Asking again for what didn't come. A server may be starting again, something in front of it may answer in
// its place, and a phone may lose its signal for a moment. None of that may leave anyone with an empty page.
//
// index.html does the same for the page's script and styles, since nothing here runs before those are in.

/** The server's answer is that there's no such thing, so asking again won't help. */
export class Refused extends Error {
  constructor(readonly status: number, path: string) {
    super(`The map server answered ${status} for ${path}.`);
  }
}

const LONGEST = 10000;

/** A time some way around another, so that all who wait for the same server don't come at the same moment. */
export const spread = (ms: number) => ms * (0.6 + Math.random() * 0.8);

/** How long to wait before a try, in milliseconds: longer each time, and no less than the server asked for. */
export function pauseBefore(tries: number, answer?: Response): number {
  const asked = Math.min(60, Number(answer?.headers.get("retry-after")) || 0) * 1000;
  return asked + spread(Math.min(LONGEST, 500 * 1.8 ** Math.min(tries, 12)));
}

/** Waits, or until the network is back if that's sooner. */
export function sleep(ms: number): Promise<void> {
  return new Promise((done) => {
    const end = () => {
      clearTimeout(timer);
      removeEventListener("online", soon);
      done();
    };
    const soon = () => setTimeout(end, Math.min(ms, spread(500)));
    const timer = setTimeout(end, ms);
    addEventListener("online", soon);
  });
}

/** Whether an answer may be another one in a moment. */
export const passes = (status: number) => status >= 500 || status === 429 || status === 408;

/** How many things are being asked for again now, and what's called when that changes. */
export const waiting = { count: 0, onchange: undefined as ((count: number) => void) | undefined };

/** Says that something didn't come and is asked for again. What it gives says that it's here. */
export function waitFor(): () => void {
  let done = false;
  waiting.onchange?.(++waiting.count);
  return () => {
    if (done) return;
    done = true;
    waiting.onchange?.(--waiting.count);
  };
}

/**
 * Fetches something for as long as it takes, and gives what `read` makes of it. An answer that's cut off
 * halfway counts as none, so `read` should only take in the answer: a mistake in it must not be asked for again.
 */
export async function insist<T>(path: string, read: (res: Response) => Promise<T>, init?: RequestInit): Promise<T> {
  let here: (() => void) | undefined;
  try {
    for (let tries = 1; ; tries++) {
      let answer: Response | undefined;
      try {
        answer = await fetch(path, tries > 1 ? { ...init, cache: "reload" } : init);
        // Nothing asked for here is a page. One that comes is from whatever is in between.
        const between = /^text\/html/.test(answer.headers.get("content-type") ?? "");
        if (answer.ok && !between) return await read(answer);
        if (!answer.ok && !passes(answer.status)) throw new Refused(answer.status, path);
      } catch (e) {
        // No answer, one that was cut off, or half a JSON.
        if (!(e instanceof TypeError || e instanceof SyntaxError)) throw e;
      }
      here ??= waitFor();
      await sleep(pauseBefore(tries, answer));
    }
  } finally {
    here?.();
  }
}

/**
 * Gives a function that asks for several things, each by itself: one that takes long holds up none of the others. What's still on its
 * way is asked for once more when it's here, as the answer may be from before whatever it was called for.
 */
export function eachByItself(...asks: (() => Promise<unknown>)[]): () => void {
  const under = asks.map(() => false);
  const more = asks.map(() => false);
  const ask = (i: number) => {
    more[i] = under[i];
    if (under[i]) return;
    under[i] = true;
    void Promise.allSettled([asks[i]()]).then(() => {
      under[i] = false;
      if (more[i]) ask(i);
    });
  };
  return () => asks.forEach((_, i) => ask(i));
}

export const bytes = (res: Response) => res.arrayBuffer();
export const json = <T>(res: Response) => res.json() as Promise<T>;
