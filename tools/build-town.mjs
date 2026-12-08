// Builds src/layout.json (houses + ground edits) from the town plan in
// src/townplan.js. Run from the project folder:
//   node tools/build-town.mjs
// 1. Ground: streets get a smooth even grade, the piazza is level, every
//    house stands on a pad at the height of the street in front of it, the
//    quay is a raised stone edge and the harbour basin in front is dug out.
// 2. Houses: each plan row is cut into narrow houses of one or two grid
//    corners, with alternating colours (one colour = one house) and the
//    plan's number of levels. Harbour houses get an arcade on the quay.
import * as THREE from 'three';
import fs from 'fs';
import { buildGrid } from '../src/grid.js';
import { terrainHeight, setTerrainOffset, findSpawn, tangentBasis, RADIUS } from '../src/planet.js';
import { TerrainEdit } from '../src/terrainedit.js';
import { PLAN, streetSamples, distToLine, piazzaE, streetDist } from '../src/townplan.js';

const VERSION = 3;
const g = buildGrid();
const spawn = findSpawn();
const east = new THREE.Vector3();
const north = new THREE.Vector3();
tangentBasis(spawn, east, north);

// Local metres of a corner (inverse of T(x, y) = up*R + east*x + north*y).
const P = (v) => g.point(v, new THREE.Vector3());
const loc = (p) => {
  const k = RADIUS / p.dot(spawn);
  return [p.dot(east) * k, p.dot(north) * k];
};
const dirAt = (x, y) => spawn.clone().multiplyScalar(RADIUS).addScaledVector(east, x).addScaledVector(north, y).normalize();
const near = [];
for (let v = 0; v < g.count; v++) if (P(v).dot(spawn) > Math.cos(110 / RADIUS)) near.push(v);
const XY = new Map(near.map((v) => [v, loc(P(v))]));
const base0 = new Map(near.map((v) => [v, terrainHeight(P(v))]));

function hash(a, b = 0, c = 0) {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const smooth01 = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

// --- Ground -------------------------------------------------------------------
// Target height field, built in layers (later layers win where they weigh 1).
const H = new Map(base0);
const layer = (v, tgt, w) => {
  if (w <= 0) return;
  H.set(v, H.get(v) + (tgt - H.get(v)) * Math.min(1, w));
};

// Street profiles: the natural height along the street, smoothed, kept dry.
const profiles = new Map();
for (const st of PLAN.streets) {
  if (st.kind === 'track' || st.kind === 'alley') continue;
  const S = streetSamples(st.pts, 0.5);
  let hs = S.map(([x, y]) => terrainHeight(dirAt(x, y)));
  if (st.name === 'Quay') hs = hs.map(() => PLAN.quay.h);
  for (let it = 0; it < 4; it++) {
    const r = 10; // ±5 m
    hs = hs.map((_, i) => {
      let s = 0, n = 0;
      for (let j = Math.max(0, i - r); j <= Math.min(hs.length - 1, i + r); j++) (s += hs[j]), n++;
      return s / n;
    });
  }
  hs = hs.map((h) => Math.max(h, PLAN.quay.h));
  profiles.set(st, { S, hs });
}
// Height of the street ground nearest to (x, y), and how far away it is.
function streetAt(x, y, only = null) {
  let best = { d: Infinity, h: 0, st: null };
  for (const [st, { S, hs }] of profiles) {
    if (only && !only.includes(st.kind)) continue;
    for (let i = 0; i < S.length; i++) {
      const d = Math.hypot(S[i][0] - x, S[i][1] - y);
      if (d < best.d) best = { d, h: hs[i], st };
    }
  }
  return best;
}

// 1. The harbour basin in front of the quay.
const Q = PLAN.quay;
for (const v of near) {
  const [x, y] = XY.get(v);
  if (x < Q.x0 - 2 || x > Q.x1 + 2) continue;
  const dEdge = distToLine(x, y, Q.edge).d;
  const seaward = y < Q.edge[0][1] + (x - Q.edge[0][0]) * ((Q.edge.at(-1)[1] - Q.edge[0][1]) / (Q.edge.at(-1)[0] - Q.edge[0][0]));
  if (seaward && base0.get(v) < 1.6) layer(v, Q.depth, smooth01(-0.5, 0.8, dEdge) * smooth01(Q.x0 - 3, Q.x0, x) * (1 - smooth01(Q.x1, Q.x1 + 3, x)) * (1 - smooth01(9, 14, dEdge)));
}
// 2. Streets (lanes first, then the main streets on top).
for (const kinds of [['lane'], ['main']]) {
  for (const v of near) {
    const [x, y] = XY.get(v);
    const s = streetAt(x, y, kinds);
    if (!s.st) continue;
    const hw = s.st.w / 2;
    layer(v, s.h, 1 - smooth01(hw + 1.2, hw + 3.4, s.d));
  }
}
// The quay itself: level from the houses to the stone edge.
for (const v of near) {
  const [x, y] = XY.get(v);
  if (x < Q.x0 || x > Q.x1) continue;
  const e = distToLine(x, y, Q.edge);
  const yEdge = e.py;
  if (y > yEdge && y < yEdge + 5) layer(v, Q.h + (y < yEdge + 2.2 ? 0.8 : 0), 1);
}
// 3. The piazza: level, at the height of its middle.
const pz = PLAN.piazza;
const pzH = Math.max(terrainHeight(dirAt(pz.c[0], pz.c[1])), PLAN.quay.h);
for (const v of near) {
  const [x, y] = XY.get(v);
  const e = Math.hypot((x - pz.c[0]) / pz.rx, (y - pz.c[1]) / pz.ry);
  layer(v, pzH, 1 - smooth01(1.0, 1.45, e));
}
// Main street: ease the grade into the piazza.
// 4. Pads for landmarks.
for (const l of PLAN.landmarks) {
  if (!['tower', 'lookout', 'lighthouse'].includes(l.kind)) continue;
  const h = Math.max(terrainHeight(dirAt(l.c[0], l.c[1])), 1.6);
  l.padH = h;
  for (const v of near) {
    const [x, y] = XY.get(v);
    const d = Math.hypot(x - l.c[0], y - l.c[1]);
    layer(v, h, 1 - smooth01(l.size * 0.6 + 1, l.size * 0.6 + 4, d));
  }
}

// --- Houses -------------------------------------------------------------------
// Wall colours (see buildings.js): 0 cream, 1 terracotta, 2 ochre, 3 sage,
// 4 blue, 5 pink, 6 lilac, 7 white. Mostly warm plaster, a few accents.
const TOWN = [0, 2, 1, 7, 0, 5, 2, 0, 1, 3, 7, 2, 5, 0, 6, 1];
const HARBOUR = [1, 2, 4, 5, 0, 3, 7, 2, 6, 1, 4, 0];
const blocks = [];
const taken = new Set();
const houses = [];
for (const [ri, row] of PLAN.rows.entries()) {
  const [ax, ay] = row.a, [bx, by] = row.b;
  const len = Math.hypot(bx - ax, by - ay);
  const ux = (bx - ax) / len, uy = (by - ay) / len;
  const face = { east: [1, 0], west: [-1, 0], north: [0, 1], south: [0, -1] }[row.face];
  let nx = -uy, ny = ux; // toward the street
  if (nx * face[0] + ny * face[1] < 0) (nx = -nx), (ny = -ny);
  // Walk the grid along the row: from the corner nearest the start, step to
  // the neighbour that moves on along the row and stays closest to the
  // ideal line (one corner, about 1.7 m, behind the front). Neighbouring
  // corners make a joined row.
  const tOf = (v) => {
    const [x, y] = XY.get(v);
    return [(x - ax) * ux + (y - ay) * uy, -((x - ax) * nx + (y - ay) * ny)];
  };
  const O = 1.7;
  const cs = [];
  let v = g.find(dirAt(ax - nx * O, ay - ny * O));
  // Keep crossing streets and the piazza open.
  const open = (w) => {
    const [x, y] = XY.get(w);
    if (piazzaE(x, y) < 1.12) return true;
    // Streets that cross the row (not the one it runs along).
    return PLAN.streets.some((st) => {
      const r = distToLine(x, y, st.pts);
      if (r.d >= st.w / 2 + 1.7) return false;
      const k = st.pts.findIndex((p, i) => i + 1 < st.pts.length && distToLine(x, y, [p, st.pts[i + 1]]).d <= r.d + 1e-6);
      const [p0, p1] = [st.pts[k], st.pts[k + 1]];
      const sl = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      return Math.abs(((p1[0] - p0[0]) * ux + (p1[1] - p0[1]) * uy) / sl) < 0.8;
    });
  };
  while (v >= 0) {
    const [t, o] = tOf(v);
    if (!taken.has(v) && t > -1.2 && !open(v)) cs.push({ v, t, o });
    let best = -1, bs = Infinity;
    for (const w of g.neighbors[v]) {
      if (!XY.has(w) || taken.has(w)) continue;
      const [tw, ow] = tOf(w);
      if (tw < t + 1.2 || tw > len + 1.2) continue;
      const sc = Math.abs(ow - O) * 2 - (tw - t) * 0.4;
      if (sc < bs) (bs = sc), (best = w);
    }
    v = best;
  }
  // Deep rows: a second corner behind each front one.
  // (shallow rows: a lower back wing on some houses, clear of streets)
  if (row.depth >= 3.5) {
    for (const c of cs.slice()) {
      if (row.depth < 5 && hash(ri, c.v, 6) < 0.45) continue;
      let best = -1, bo = 0;
      for (const w of g.neighbors[c.v]) {
        if (!XY.has(w) || taken.has(w) || open(w) || cs.some((x) => x.v === w)) continue;
        const [tw, ow] = tOf(w);
        const [wx, wy] = XY.get(w);
        if (row.depth < 5 && streetDist(wx, wy) < 3.2) continue;
        if (ow > c.o + 1.8 && ow < Math.max(row.depth, 4.5) + 1 && Math.abs(tw - c.t) < 2 && ow > bo) (bo = ow), (best = w);
      }
      if (best >= 0) {
        const [tw, ow] = tOf(best);
        cs.push({ v: best, t: tw, o: ow, back: true });
      }
    }
  }
  cs.sort((p, q) => p.t - q.t);
  // Cut into houses: runs of corners along the row, 1 or 2 wide.
  const pal = row.arcade ? HARBOUR : TOWN;
  // Houses: one or two front corners each, with the corners behind them.
  const fronts = cs.filter((c) => !c.back);
  const backs = cs.filter((c) => c.back);
  let i = 0, hi = 0;
  let prevColor = -1, prevLevels = -1;
  while (i < fronts.length) {
    const wide = hash(ri, hi, 1) < 0.36 && i + 1 < fronts.length ? 2 : 1;
    const members = fronts.slice(i, i + wide);
    i += wide;
    for (const m of members.slice()) {
      const bk = backs.find((b) => g.neighbors[m.v].includes(b.v));
      if (bk) members.push(bk);
    }
    let color = pal[(ri * 5 + hi * 3) % pal.length];
    if (color === prevColor) color = pal[(ri * 5 + hi * 3 + 1) % pal.length];
    let levels = row.levels[0] + Math.floor(hash(ri, hi, 2) * (row.levels[1] - row.levels[0] + 1));
    if (levels === prevLevels && row.levels[1] > row.levels[0] && hash(ri, hi, 3) < 0.6) levels = levels === row.levels[0] ? levels + 1 : levels - 1;
    prevColor = color;
    prevLevels = levels;
    // Pad: the street height in front of the house.
    const mt = members.reduce((s, m) => s + m.t, 0) / members.length;
    const fx = ax + ux * mt + nx * 1.5, fy = ay + uy * mt + ny * 1.5;
    const s = streetAt(fx, fy);
    const inPz = Math.hypot((fx - pz.c[0]) / pz.rx, (fy - pz.c[1]) / pz.ry) < 1.3;
    const padH = inPz ? pzH : s.d < 6 ? s.h : terrainHeight(dirAt(fx, fy));
    houses.push({ row: row.name, members, color, levels, padH });
    // Shape: not every corner of a house has the same height. Some houses
    // get a taller corner (a small tower), some a back wing that is lower
    // or taller than the front.
    const shape = hash(ri, hi, 4);
    const tallFront = members.filter((m) => !m.back).length > 1 && shape < 0.3 ? members[hash(ri, hi, 5) < 0.5 ? 0 : 1].v : -1;
    const backDelta = row.depth < 5 ? -1 : shape >= 0.3 && shape < 0.6 ? -1 : shape >= 0.6 && shape < 0.78 ? 1 : 0;
    for (const m of members) {
      taken.add(m.v);
      // Arcade: every other front corner on the quay has an open ground floor.
      const open = row.arcade && !m.back && hi % 2 === 1 && members.length > 1;
      let n = levels;
      if (m.v === tallFront) n = levels + 1;
      if (m.back) n = Math.max(1, levels + backDelta);
      for (let L = open ? 1 : 0; L < n; L++) blocks.push([m.v, L, color]);
    }
    hi++;
  }
}
// The bell tower: one tall corner.
for (const l of PLAN.landmarks) {
  if (l.kind !== 'tower') continue;
  const v = g.find(dirAt(l.c[0], l.c[1]));
  if (taken.has(v)) continue;
  taken.add(v);
  // A colour no neighbour has, so the tower stays its own building (the
  // village puts the belfry on top of it).
  const nb = new Set(blocks.filter(([w]) => g.neighbors[v].includes(w)).map(([, , c]) => c));
  const color = [7, 0, 2, 5, 1, 3].find((c) => !nb.has(c));
  for (let L = 0; L < l.levels; L++) blocks.push([v, L, color]);
  houses.push({ row: l.name, members: [{ v }], color, levels: l.levels, padH: l.padH });
}
// House pads last: own corners level, the ring around half way.
const ring = new Map();
for (const h of houses) {
  for (const m of h.members) {
    for (const w of g.neighbors[m.v]) {
      if (taken.has(w) || !H.has(w)) continue;
      if (!ring.has(w)) ring.set(w, []);
      ring.get(w).push(h.padH);
    }
  }
}
for (const [w, list] of ring) layer(w, list.reduce((a, b) => a + b, 0) / list.length, 0.55);
for (const h of houses) for (const m of h.members) layer(m.v, h.padH, 1);

// --- Write ----------------------------------------------------------------------
const edit = new TerrainEdit(g);
const ground = [];
for (const v of near) {
  const dh = Math.round((H.get(v) - base0.get(v)) * 100) / 100;
  if (Math.abs(dh) > 0.005) ground.push([v, dh]);
}
edit.load(ground);
setTerrainOffset(edit.offset);
const spawn2 = findSpawn();
if (spawn2.distanceTo(spawn) > 1e-6) {
  console.error('The ground edits move the spawn. Keep the spawn area as it is.');
  process.exit(1);
}
fs.writeFileSync(new URL('../src/layout.json', import.meta.url), JSON.stringify({ version: VERSION, blocks, ground }));
const byRow = {};
for (const h of houses) byRow[h.row] = (byRow[h.row] || 0) + 1;
console.log(`${houses.length} houses, ${blocks.length} blocks, ${ground.length} ground edits`);
console.log(byRow);
