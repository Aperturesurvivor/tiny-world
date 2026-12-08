// Generator for the lakeside village in src/layout.json.
// Paste into the browser console on a fresh load (after __world.resetLayout()
// and a reload), then copy __world.exportLayout(<next version>) into
// src/layout.json. Coordinates are metres east (x) and north (y) of the spawn.
const W = __world, g = W.grid, b = W.buildings, ed = W.editor, p = W.player;
const up0 = p.pos.clone().normalize();
ed.enter(p.pos, p.forward);
const f = ed.heading.clone(), r = f.clone().cross(up0).normalize();
const T = (x, y) => up0.clone().addScaledVector(r, x / 140).addScaledVector(f, y / 140).normalize();
const surf = (d) => W.home.surfaceRadius(d);
const loc = (v) => { const q = g.point(v); return [q.dot(r) * 140, q.dot(f) * 140]; };
const near = [];
for (let v = 0; v < g.count; v++) if (g.point(v).dot(up0) > Math.cos(90 / 140)) near.push(v);
function rect(cx, cy, w, d, ang = 0) {
  const c = Math.cos(ang), s = Math.sin(ang);
  return near.filter((v) => {
    const [x, y] = loc(v);
    const dx = x - cx, dy = y - cy;
    return Math.abs(dx * c + dy * s) <= w / 2 && Math.abs(-dx * s + dy * c) <= d / 2;
  });
}
// Flatten a pad to the mean ground height (at least minH above the sea).
function pad(cx, cy, rad, minH = 2.9) {
  const vs = rect(cx, cy, rad * 1.4, rad * 1.4);
  let m = 0;
  for (const v of vs) m += surf(g.point(v));
  m = Math.max(m / vs.length, 140 + minH);
  for (let i = 0; i < 14; i++) ed.onGround(T(cx, cy), 'flatten', rad, m);
  for (let i = 0; i < 3; i++) ed.onGround(T(cx, cy), 'smooth', rad + 3, null);
}
function house(cx, cy, w, d, ang, levels, color) {
  rect(cx, cy, w, d, ang).forEach((v, i) => {
    const L = typeof levels === 'function' ? levels(i, v) : levels;
    for (let l = 0; l < L; l++) b.add(v, l, color);
  });
}
b.blocks.clear();
pad(24, -8, 11); pad(14, -6, 5); pad(35, -4, 6); pad(24, -19, 8); pad(42, -1, 5); pad(8, 13, 4); pad(10, -30, 4, 1.0); pad(-14, -10, 4);
house(14, -6, 7, 4, 0, 2, 0); // cream row by the plaza
house(24, 3.5, 11, 4, 0, (i) => (i % 3 === 1 ? 3 : 2), 1); // terracotta terrace
house(35, -6, 4, 8, 0, 2, 2); // ochre house
house(35, 0, 3, 3, 0, 5, 7); // tower
house(18, -19, 3.5, 3.5, 0, 3, 4); // bridge towers
house(30, -19, 3.5, 3.5, 0, 3, 5);
rect(24, -19, 8, 3).filter((v) => !b.has(v, 0)).forEach((v) => b.add(v, 2, 0)); // arched bridge
house(42, -1, 4, 6, 0.4, 2, 6); // lilac house up the slope
house(8, 13, 4, 4, 0, 1, 7); // lakeside cottage
house(10, -30, 5, 4, 0.2, 2, 3); // house on the bay
house(-14, -10, 4, 4, 0, 1, 1); // cottage west of the camp
b.rebuild(); ed.onChange(); ed.save();
