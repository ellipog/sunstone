// Who's signed in. `/map` in the game gives a link with a key after its #, which works once. index.html takes
// the key out of the address bar before anything else is loaded, and here it's traded for a cookie. The page
// can't read that cookie, so it asks the server who it belongs to.

import { insist, passes, pauseBefore, sleep } from "../again";

/** How often a key is sent at the most. The map waits for the answer, so it can't go on for long. */
const TRIES = 4;

export interface Who {
  name: string;
  /** What they may see that others don't: `hidden` players, and `caves`. */
  may: string[];
}

export type SignedIn = { who: Who } | { wrong: "used" | "failed" };

/** The key index.html found in the address, once. */
export function takeKey(): string | null {
  const w = window as unknown as { signInKey?: string };
  const key = w.signInKey ?? null;
  delete w.signInKey;
  return key;
}

const post = (path: string, body: object) => fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin", cache: "no-store" });

/** Trades a key for a session. One that's used up, too old or never was one is all the same. */
export async function signIn(key: string): Promise<SignedIn> {
  for (let tries = 1; ; tries++) {
    let answer: Response | undefined;
    try {
      answer = await post("/signin", { key });
      if (answer.ok) return { who: read(await answer.json()) };
      if (answer.status === 403) {
        // The key may have been taken the last time, and only the answer lost on its way.
        const who = tries > 1 ? await askWho() : null;
        return who ? { who } : { wrong: "used" };
      }
      if (!passes(answer.status)) return { wrong: "failed" };
    } catch {
      // No answer, or half of one.
    }
    if (tries === TRIES) return { wrong: "failed" };
    await sleep(pauseBefore(tries, answer));
  }
}

/**
 * Who's signed in, or `null` for nobody. An answer that says neither isn't taken for one, or a moment's trouble
 * would sign someone out.
 */
export function askWho(): Promise<Who | null> {
  return insist("/signin", async (res) => (res.status === 204 ? null : read(await res.json())), { credentials: "same-origin", cache: "no-store" });
}

export async function signOut(): Promise<void> {
  await post("/signout", {});
}

function read(said: { name?: unknown; may?: unknown }): Who {
  return { name: String(said.name ?? ""), may: Array.isArray(said.may) ? said.may.map(String) : [] };
}

/** Whether someone may see less than they did, and so mustn't have what's on the screen any more. */
export function seesLess(before: Who | null, now: Who | null): boolean {
  return (before?.may ?? []).some((m) => !now?.may.includes(m));
}
