// What's kept of the tiles that come in lists, for the next visit. A browser keeps the answer to a single ask by
// itself, and asks whether it's still right with its tag, but it does neither for a list. So this keeps their
// bytes, packed as they came, and the page sends their tags along. It's in IndexedDB, since a browser only has
// something simpler for pages that come over HTTPS, and most maps don't.
//
// The page knows what there is, and the workers read and write it, so no frame waits for the disk.

/** A tile's name in here. */
export const keepName = (dimension: number, level: number, x: number, z: number) => `${dimension},${level},${x},${z}`;

/** What a worker has put by. */
export interface Put {
  name: string;
  tag: string;
  size: number;
}

interface About {
  tag: string;
  size: number;
  /** When it was last of use, in milliseconds since 1970. */
  used: number;
}

/** The most that's kept, in bytes and in tiles. What hasn't been of use for the longest goes first. */
const MOST_BYTES = 128 << 20;
const MOST_TILES = 10000;
/** How long the page waits for it before it does without, in milliseconds. */
const PATIENCE = 250;
/** How much later than the last time something must be of use for that to be written down, in milliseconds. */
const HOUR = 3600000;

function opened(): Promise<IDBDatabase> {
  return new Promise((done, fail) => {
    const asks = indexedDB.open("tiles", 1);
    asks.onupgradeneeded = () => {
      asks.result.createObjectStore("bytes");
      asks.result.createObjectStore("about");
    };
    asks.onsuccess = () => {
      const db = asks.result;
      // Another page that's newer, or someone who clears it, goes before this one.
      db.onversionchange = () => db.close();
      done(db);
    };
    asks.onerror = () => fail(asks.error);
    asks.onblocked = () => fail(new Error("it's in use"));
  });
}

const result = <T>(asks: IDBRequest<T>) => new Promise<T>((done, fail) => {
  asks.onsuccess = () => done(asks.result);
  asks.onerror = () => fail(asks.error);
});

/** Says at once whether anything was ever put by, which the store itself takes a while to tell. */
const FLAG = "tiles-kept";

function anyKept(): boolean {
  try {
    return localStorage.getItem(FLAG) !== null;
  } catch {
    return false;
  }
}

/** The page's side of it: which tiles there are, and in which version. */
export class Keep {
  /** Whether it's known what there is. Until then, no tile is asked for. Somebody new has nothing to wait for. */
  settled = !anyKept();
  onsettled?: () => void;
  /** Whether anything can be kept. It's taken to be so until it turns out not to. */
  works = true;
  private db: IDBDatabase | null = null;
  private readonly all = new Map<string, About>();
  private bytes = 0;
  private readonly touched = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    const settle = () => {
      if (this.settled) return;
      this.settled = true;
      this.onsettled?.();
    };
    setTimeout(settle, PATIENCE);
    // It may be switched off, full or broken, and then the browser keeps single tiles as it always has.
    void this.open().catch(() => (this.works = false)).then(settle);
  }

  private async open() {
    const db = await opened();
    db.onclose = () => {
      this.db = null;
      this.works = false;
    };
    const store = db.transaction("about").objectStore("about");
    const [names, abouts] = await Promise.all([result(store.getAllKeys()), result(store.getAll() as IDBRequest<About[]>)]);
    names.forEach((name, i) => this.note(String(name), abouts[i]));
    this.db = db;
  }


  tag(name: string): string | undefined {
    return this.all.get(name)?.tag;
  }

  /** One was of use again. */
  touch(name: string) {
    const a = this.all.get(name);
    if (!a || Date.now() - a.used < HOUR) return;
    a.used = Date.now();
    this.touched.add(name);
    this.later();
  }

  /** It isn't there after all. */
  forget(name: string) {
    const a = this.all.get(name);
    if (!a) return;
    this.all.delete(name);
    this.bytes -= a.size;
  }

  /** A worker has put these by. */
  put(all: Put[]) {
    const used = Date.now();
    try {
      localStorage.setItem(FLAG, "1");
    } catch {
      // Then the next visit doesn't wait for what's here, and may be sent it again.
    }
    for (const { name, tag, size } of all) this.note(name, { tag, size, used });
    if (this.bytes > MOST_BYTES || this.all.size > MOST_TILES) this.later();
  }

  private note(name: string, a: About) {
    this.forget(name);
    this.all.set(name, a);
    this.bytes += a.size;
  }

  private later() {
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      this.tidy();
    }, 1500);
  }

  // Writes down what was of use, and lets go of what hasn't been for the longest.
  private tidy() {
    const gone: string[] = [];
    if (this.bytes > MOST_BYTES || this.all.size > MOST_TILES) {
      for (const [name] of [...this.all].sort((a, b) => a[1].used - b[1].used)) {
        if (this.bytes < MOST_BYTES * 0.9 && this.all.size < MOST_TILES * 0.9) break;
        gone.push(name);
        this.forget(name);
      }
    }
    try {
      const t = this.db?.transaction(["bytes", "about"], "readwrite");
      if (!t) return;
      for (const name of gone) {
        t.objectStore("bytes").delete(name);
        t.objectStore("about").delete(name);
      }
      for (const name of this.touched) {
        const a = this.all.get(name);
        if (a) t.objectStore("about").put(a, name);
      }
    } catch {
      this.db = null;
      this.works = false;
    }
    this.touched.clear();
  }
}

// The workers' side.

let mine: Promise<IDBDatabase> | undefined;

/** Opens it before it's needed, since that takes longer than reading a tile. */
export function openKept() {
  mine ??= opened();
  mine.catch(() => (mine = undefined));
}

/** The bytes of a tile in one version, or nothing if they aren't here. */
export async function readKept(name: string, tag: string): Promise<Uint8Array<ArrayBuffer> | null> {
  try {
    const db = await (mine ??= opened());
    const it = await result(db.transaction("bytes").objectStore("bytes").get(name) as IDBRequest<{ tag: string; bytes: Uint8Array<ArrayBuffer> } | undefined>);
    return it?.tag === tag ? it.bytes : null;
  } catch {
    mine = undefined;
    return null;
  }
}

/** Puts tiles by, all or none, and says which are there by then. */
export async function writeKept(all: { name: string; tag: string; bytes: Uint8Array<ArrayBuffer> }[]): Promise<Put[]> {
  try {
    const db = await (mine ??= opened());
    const used = Date.now();
    const t = db.transaction(["bytes", "about"], "readwrite", { durability: "relaxed" });
    for (const { name, tag, bytes } of all) {
      t.objectStore("bytes").put({ tag, bytes }, name);
      t.objectStore("about").put({ tag, size: bytes.length, used }, name);
    }
    await new Promise<void>((done, fail) => {
      t.oncomplete = () => done();
      t.onerror = t.onabort = () => fail(t.error);
    });
    return all.map(({ name, tag, bytes }) => ({ name, tag, size: bytes.length }));
  } catch {
    mine = undefined;
    return [];
  }
}
