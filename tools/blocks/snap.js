// What tools/blocks/snap.calx runs in the page. `begin` once, and then `settle` for each place.
window.snap = {
  begin(set) {
    const m = window.sunstone;
    for (const e of document.querySelectorAll("body > *:not(canvas)")) e.style.display = "none";
    // Water stands still, so two runs give the same picture.
    const draw = m.draw.bind(m);
    m.draw = (_, light, alive) => draw(5000, light, alive);
    set(m);
    return 1;
  },
  // The picture straight from the canvas, since what Chrome captures can be another frame or size.
  picture() {
    const m = window.sunstone;
    // With the clock still, the map would wait for ever to add new tiles to its shadows, so they are drawn anew.
    m.cast = null;
    m.draw(0, m.light(), false);
    return m.canvas.toDataURL("image/png").split(",")[1];
  },
  // Goes to a place, as it's after the # in a link, and waits until every tile in sight is there.
  async settle(place) {
    const m = window.sunstone;
    const [x, y, z, far, turn, tilt, time] = place.split("/").map(Number);
    m.jump({ x, y, z, far, turn: (turn * Math.PI) / 180, tilt: (tilt * Math.PI) / 180 });
    m.unsettled = true;
    m.time = time;
    const start = performance.now();
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    let still = 0;
    await pause(150);
    while (performance.now() - start < 15000 && still < 3) {
      await pause(80);
      still = m.drawn.length && !m.fading && !m.arrived.length && !m.wants.some((n) => n.sight && !n.got) ? still + 1 : 0;
    }
    m.wake();
    await pause(250);
    const f = m.faces;
    const t = m.tally;
    const sent = f && f.sent !== undefined ? { sent: f.sent, draws: f.draws, calls: f.calls } : { sent: m.sent };
    return JSON.stringify({
      whole: still >= 3, took: Math.round(performance.now() - start), held: t.faces, tiles: t.tiles, seen: t.seen, levels: t.levels,
      card: Math.round(t.card), blocks: Math.round(t.blocks * 10) / 10, mesh: Math.round(t.mesh * 1000) / 1000, ...sent, ...(window.snap.then ? { then: await window.snap.then(m) } : {}),
    });
  },
};
