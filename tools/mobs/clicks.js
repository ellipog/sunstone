// For tools/mobs/views.calx: clicks the middle of every mob in sight that's big enough to aim at, and
// says which gave another name than its own. One that stands behind another one rightly does.
(() => {
  const { mobs, sunstone: map } = window;
  const wrong = [];
  let right = 0;
  for (const s of mobs.models) {
    if (!s.seen || s.size < 20) continue;
    const d = s.dressed;
    const [px, py] = map.onPage(s.at[0], s.at[1] + (d.low[1] + d.high[1]) / 2, s.at[2]) ?? [-1, -1];
    if (px < 0 || py < 0 || px > innerWidth || py > innerHeight) continue;
    const found = map.find(px, py);
    const kind = s.mob.type.replace("minecraft:", "").replace(/_/g, " ");
    if (found && found.name.toLowerCase().includes(kind) || (s.mob.type === "minecraft:item" && found)) right++;
    else wrong.push(`${kind} gave ${found?.name}`);
  }
  return JSON.stringify({ right, wrong });
})()
