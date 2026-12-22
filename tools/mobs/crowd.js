// For tools/mobs/views.calx: fills the view with thousands of mobs, copies of those on the platform,
// and says what a frame of them costs this page. Run it as the script after `;;`.
//
// It leaves the layer's own way of working alone: the copies stand in one made-up tile.
new Promise((done) => {
  const { mobs, sunstone: map } = window;
  // Held, since the map lowers it by itself on a slow machine, and then fewer mobs are drawn in full.
  map.quality = "high";
  const COUNT = 5000;
  const WIDE = 260;
  const all = [...mobs.slots.values()].flatMap((s) => s.mobs).filter((m) => m.dressed);
  const { x, y, z } = map.view;
  const slot = { x: Math.floor(x / 64), z: Math.floor(z / 64), state: "ready", again: Infinity, low: [], high: [], mobs: [] };
  for (let i = 0; i < COUNT; i++) {
    const from = all[(i * 7919) % all.length];
    const at = [x + ((i % 71) / 71 - 0.5) * WIDE, y, z + (Math.floor(i / 71) / 71 - 0.7) * WIDE];
    slot.mobs.push({ ...from, mob: { ...from.mob, at }, at, turn: (i * 37) % 360, phase: i % 80, bones: -1, seen: false });
  }
  const before = new Map(mobs.slots);
  const cost = { prepare: [], draw: [], cast: [], gather: [], submit: [], send: [], drawDots: [] };
  const timed = (name, was) =>
    function (...args) {
      const t = performance.now();
      const out = was.apply(this, args);
      cost[name].push(performance.now() - t);
      return out;
    };
  const measure = (frames) =>
    new Promise((ready) => {
      for (const k of Object.keys(cost)) cost[k] = [];
      for (const k of Object.keys(cost)) mobs[k] = timed(k, Object.getPrototypeOf(mobs)[k]);
      let n = 0;
      const start = performance.now();
      const next = () => {
        map.wake();
        if (n++ < frames) requestAnimationFrame(next);
        else {
          // The least and the middle of the times each part took, in milliseconds. On a busy machine the
          // least says more of the work itself.
          const said = (a) => (a.length ? a.sort((p, q) => p - q) && `${a[0].toFixed(2)} ${a[a.length >> 1].toFixed(2)}` : "none");
          const out = { frames, each: +((performance.now() - start) / frames).toFixed(1), gpu: +(map.tally.gpu ?? 0).toFixed(1), ...mobs.tally };
          for (const k of Object.keys(cost)) {
            out[k] = said(cost[k]);
            delete mobs[k];
          }
          ready(out);
        }
      };
      next();
    });
  void (async () => {
    const none = await (mobs.slots.clear(), measure(60));
    for (const [k, v] of before) mobs.slots.set(k, v);
    mobs.slots.set("made up", slot);
    const many = await measure(60);
    done(JSON.stringify({ none, many }));
  })();
});
