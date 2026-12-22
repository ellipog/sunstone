// Every word on the page, in one place, so it can be translated. An element in index.html asks for
// one by its path: `data-say` for what it reads, `data-name` for what a screen reader calls it.
// Only the page's title and its very first line are in index.html itself, to be there at once.

export const words = {
  map: "Map of the world. Arrow keys move, Q and E turn, R and F tilt, plus and minus zoom, and Enter names the block in the middle.",
  loading: {
    world: "Reading the world",
    looks: "Fetching the blocks",
    land: "Drawing the land",
    share: (percent: number) => `${percent}%`,
  },
  failed: {
    open: (why: string) => `The map couldn't open. ${why}`,
    server: "Its server isn't answering.",
    again: "Try again",
  },
  place: {
    group: "Where you are",
    dimension: "Dimension",
    empty: "Nobody has been here yet",
    pretend: "The players are made up.",
    at: "Coordinates. Type x and z to go there.",
    atHint: "Type x and z to go there",
    typing: "x, z",
    go: "Go",
    spawn: "Spawn",
    spawnHint: "Go back to spawn",
    unread: "Type two numbers, like 120, -40.",
    nothing: "Nobody has been there yet, so there's nothing to show.",
  },
  view: {
    group: "View",
    closer: "Zoom in",
    further: "Zoom out",
    above: "From above",
    side: "From the side",
    more: "More",
    quality: "Quality",
    low: "Low",
    medium: "Medium",
    high: "High",
    distance: "Distance",
    blocks: (n: number) => `${n} blocks`,
    shadows: "Shadows",
    full: "Full screen",
    leaveFull: "Leave full screen",
    how: "How to move",
  },
  looks: {
    group: "Shaders",
    open: "Shaders",
    usual: "Set back",
    names: { standard: "Standard", classic: "Classic", toy: "Toy", traced: "Ray traced" } as Record<string, string>,
    knobs: { blur: "Blur", size: "Sharp area", where: "Where", color: "Colour", light: "Light", beams: "Sunbeams", clouds: "Clouds", glow: "Glow" } as Record<string, string>,
  },
  walk: {
    enter: "Player mode",
    leave: "Back to the map",
    go: "Click to look around",
    jump: "Jump",
    sink: "Down",
    aim: "What you look at",
    walkKeys: "W A S D",
    walkDoes: "Walk, W twice to run",
    jumpKeys: "Space",
    jumpDoes: "Jump, twice to fly",
    sinkKeys: "Shift",
    sinkDoes: "Sneak, or fly down",
    pressKeys: "Click",
    pressDoes: "Name a block",
    leaveKeys: "Esc",
    leaveDoes: "Back to the map",
    end: "The map doesn't show what's further in.",
    flying: "Flying. Scroll to go faster or slower.",
    flyingTouch: "Flying. Press jump twice to walk again.",
    walking: "Walking",
    pace: (n: number) => `Flying at ${n < 1 ? n.toFixed(1) : n.toFixed(n < 3 ? 1 : 0)} times the usual speed`,
  },
  speed: {
    title: "Speed",
    ready: "Everything in view",
    server: "Server, each tile",
    mesh: "This device, each tile",
    sent: "Downloaded",
    faces: "Block faces",
    frames: "Frames a second",
    loading: "loading",
    seconds: (n: number) => `${n.toFixed(2)} s`,
    millis: (n: number) => `${n.toFixed(1)} ms`,
    megabytes: (n: number) => `${n.toFixed(1)} MB`,
    count: (n: number) => n.toLocaleString("en"),
  },
  stone: {
    group: "Sun and compass",
    time: "Time of day",
    timeHint: "Drag the sun to change the hour",
    north: "Face north",
    northHint: "Press to face north, drag to turn",
    n: "N",
    noSun: "No sun",
  },
  hint: {
    group: "How to move",
    close: "Close",
    mouse: { move: "Drag to move", turn: "Right-drag to turn", zoom: "Scroll to zoom" },
    touch: { move: "Drag to move", turn: "Two fingers to turn", zoom: "Pinch to zoom" },
    keys: { move: "or arrow keys", turn: "or Q and E", zoom: "or + and -" },
  },
  card: {
    group: "Block",
    copy: "Copy link",
    copied: "Copied",
    inAddress: "It's in the address bar",
    close: "Close",
  },
  server: {
    gone: "The map's server isn't answering. What's loaded stays, and the rest comes when it's back.",
  },
};

/** The text at a path such as `view.more`. */
function at(path: string): string {
  let v: unknown = words;
  for (const k of path.split(".")) v = (v as Record<string, unknown>)[k];
  if (typeof v !== "string") throw new Error(`words.ts has no text at ${path}.`);
  return v;
}

/** Puts the words into the page. */
export function say(root: ParentNode = document) {
  for (const e of root.querySelectorAll<HTMLElement>("[data-say]")) e.textContent = at(e.dataset.say!);
  for (const e of root.querySelectorAll<HTMLElement>("[data-name]")) e.setAttribute("aria-label", at(e.dataset.name!));
  for (const e of root.querySelectorAll<HTMLElement>("[data-title]")) e.title = at(e.dataset.title!);
}
