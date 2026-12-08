// Town plan for the village, in local metres around the spawn:
// x = east, y = north (the editor's T(x, y)). Run with
//   node tools/town-plan.mjs
// to draw docs/town-plan.svg (current town beside the plan, on the real
// terrain). The same data will drive the layout generator.
import * as THREE from 'three';
import fs from 'fs';
import { terrainHeight, setTerrainOffset } from '../src/planet.js';
import { buildGrid } from '../src/grid.js';
import { TerrainEdit } from '../src/terrainedit.js';

// With --built: draw the generated town (src/layout.json) on its shaped
// ground, over the plan's streets, to docs/town-built.svg.
const BUILT = process.argv.includes('--built');
let grid = null, layout = null;
if (BUILT) {
  grid = buildGrid();
  layout = JSON.parse(fs.readFileSync('src/layout.json', 'utf8'));
  const ed = new TerrainEdit(grid);
  ed.load(layout.ground);
  setTerrainOffset(ed.offset);
}

// Frame of the spawn (same as the game's T()).
const UP = new THREE.Vector3(0.4529821271470762, 0.26034290716052017, -0.8526598167947864);
const F = new THREE.Vector3(-0.12214262324667174, 0.9655162197970623, 0.22991217648313642);
const R = F.clone().cross(UP);
const dirAt = (x, y) => UP.clone().multiplyScalar(140).addScaledVector(R, x).addScaledVector(F, y).normalize();
const heightAt = (x, y) => terrainHeight(dirAt(x, y));

import { PLAN } from '../src/townplan.js';

// Where the houses are now (from the game, local metres; level count).
const NOW = [[17,-6.2,2],[14.8,-4.5,2],[11.4,-6.1,2],[13.7,-6.2,2],[24.4,4,2],[29.2,4.4,3],[27.1,2.3,2],[19.7,3,2],[36,-9.3,2],[35.1,-3.9,2],[35.2,-6.8,2],[35.1,-0.5,5],[16.9,-19.2,3],[30.5,-18.6,3],[26.9,-19.3,1],[23.5,-20.1,1],[20.3,-17.7,1],[21.1,-20,1],[40.9,1.2,2],[41,-1.2,2],[8.1,13.4,1],[10.4,-30.3,2],[-15.1,-11.1,1]];

// --- Drawing -----------------------------------------------------------------
const [X0, X1, Y0, Y1] = BUILT ? [-10, 46, -38, 18] : [-24, 70, -46, 26];
const PX = BUILT ? 14 : 7; // pixels per metre
const W = (X1 - X0) * PX, H = (Y1 - Y0) * PX;
const sx = (x) => ((x - X0) * PX).toFixed(1);
const sy = (y) => ((Y1 - y) * PX).toFixed(1);
const pts = (list) => list.map(([x, y]) => `${sx(x)},${sy(y)}`).join(' ');

function mix(a, b, t) {
  return a.map((v, i) => v + (b[i] - v) * t);
}
function landColor(h) {
  if (h < -3) return [58, 128, 186];
  if (h < 0) return mix([58, 128, 186], [120, 196, 226], (h + 3) / 3);
  if (h < 1.1) return [234, 218, 170];
  if (h < 4) return mix([178, 211, 128], [140, 188, 104], (h - 1.1) / 3);
  if (h < 9) return mix([140, 188, 104], [104, 150, 84], (h - 4) / 5);
  return mix([104, 150, 84], [160, 150, 134], Math.min(1, (h - 9) / 8));
}

function terrainLayer(fade) {
  const C = 1;
  let out = '';
  const hs = new Map();
  const hAt = (x, y) => {
    const k = x + ',' + y;
    if (!hs.has(k)) hs.set(k, heightAt(x, y));
    return hs.get(k);
  };
  for (let y = Y1; y > Y0; y -= C)
    for (let x = X0; x < X1; x += C) {
      const h = hAt(x + 0.5, y - 0.5);
      let c = landColor(h);
      if (h >= 0) {
        // Light from the north-west.
        const gx = (hAt(x + 2.5, y - 0.5) - hAt(x - 1.5, y - 0.5)) / 4;
        const gy = (hAt(x + 0.5, y + 1.5) - hAt(x + 0.5, y - 2.5)) / 4;
        const k = Math.max(0.6, Math.min(1.25, 1 + (-gx * 0.7 + gy * 0.7) * 0.9));
        c = c.map((v) => v * k);
      }
      if (fade) c = mix(c, [250, 248, 242], fade);
      out += `<rect x="${sx(x)}" y="${sy(y)}" width="${C * PX + 1}" height="${C * PX + 1}" shape-rendering="crispEdges" fill="rgb(${c.map((v) => Math.round(Math.min(255, v))).join(',')})"/>`;
    }
  // Contours every 2 m (marching squares, line pieces).
  const step = 2;
  let lines = '';
  for (let lvl = 2; lvl <= 16; lvl += 2) {
    for (let y = Y1; y > Y0; y -= step)
      for (let x = X0; x < X1; x += step) {
        const c = [hAt(x, y), hAt(x + step, y), hAt(x + step, y - step), hAt(x, y - step)];
        const P = [[x, y], [x + step, y], [x + step, y - step], [x, y - step]];
        const e = [];
        for (let i = 0; i < 4; i++) {
          const a = c[i], b = c[(i + 1) % 4];
          if ((a < lvl) !== (b < lvl)) {
            const t = (lvl - a) / (b - a);
            const p = P[i], q = P[(i + 1) % 4];
            e.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
          }
        }
        if (e.length >= 2) lines += `M${sx(e[0][0])},${sy(e[0][1])}L${sx(e[1][0])},${sy(e[1][1])}`;
        if (e.length === 4) lines += `M${sx(e[2][0])},${sy(e[2][1])}L${sx(e[3][0])},${sy(e[3][1])}`;
      }
  }
  out += `<path d="${lines}" stroke="rgba(60,70,40,${fade ? 0.16 : 0.22})" stroke-width="0.8" fill="none"/>`;
  return out;
}

function rowRect(r) {
  const [ax, ay] = r.a, [bx, by] = r.b;
  const len = Math.hypot(bx - ax, by - ay);
  const ux = (bx - ax) / len, uy = (by - ay) / len;
  // Depth goes to the side away from the facing direction.
  const face = { east: [1, 0], west: [-1, 0], north: [0, 1], south: [0, -1] }[r.face];
  let nx = -uy, ny = ux;
  if (nx * face[0] + ny * face[1] > 0) (nx = -nx), (ny = -ny);
  const n = Math.max(1, Math.round(len / 3.4));
  let out = '';
  const colors = ['#f6ead2', '#e8875a', '#f0c25e', '#a9cc8c', '#8ab9db', '#eca3a0', '#b7a3dc', '#f3f0e6'];
  for (let i = 0; i < n; i++) {
    const t0 = i / n, t1 = (i + 1) / n;
    const p0 = [ax + (bx - ax) * t0, ay + (by - ay) * t0];
    const p1 = [ax + (bx - ax) * t1, ay + (by - ay) * t1];
    const q = [p0, p1, [p1[0] + nx * r.depth, p1[1] + ny * r.depth], [p0[0] + nx * r.depth, p0[1] + ny * r.depth]];
    const col = colors[(i * 3 + r.name.length) % colors.length];
    out += `<polygon points="${pts(q)}" fill="${col}" stroke="#7a4a2c" stroke-width="1"/>`;
    // Roof ridge.
    const m0 = [(q[0][0] + q[3][0]) / 2, (q[0][1] + q[3][1]) / 2], m1 = [(q[1][0] + q[2][0]) / 2, (q[1][1] + q[2][1]) / 2];
    out += `<line x1="${sx(m0[0])}" y1="${sy(m0[1])}" x2="${sx(m1[0])}" y2="${sy(m1[1])}" stroke="#c8582e" stroke-width="2.2" opacity="0.8"/>`;
    // Door mark on the street side.
    const dm = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
    out += `<circle cx="${sx(dm[0])}" cy="${sy(dm[1])}" r="1.8" fill="#5e3b22"/>`;
  }
  if (r.arcade) {
    const o = 0.9;
    out += `<polyline points="${pts([[ax - nx * o, ay - ny * o], [bx - nx * o, by - ny * o]])}" stroke="#7a4a2c" stroke-width="1" stroke-dasharray="3 3" fill="none"/>`;
  }
  return out;
}

const STREET = {
  main: { fill: '#e6dcc6', edge: '#a8987a' },
  lane: { fill: '#ece2c8', edge: '#b0a07e' },
  alley: { fill: '#ece2c8', edge: '#b0a07e' },
  track: { fill: '#dcc496', edge: 'none' },
};

function planLayer() {
  let s = '';
  // Areas.
  for (const a of PLAN.areas) {
    const fill = { olive: 'url(#olive)', orchard: 'url(#olive)', garden: 'url(#garden)', vine: 'url(#vine)', beach: 'none' }[a.kind];
    if (a.kind === 'beach') continue;
    s += `<polygon points="${pts(a.pts)}" fill="${fill}" stroke="#6f8a4c" stroke-width="1" stroke-dasharray="4 3"/>`;
  }
  // Streets: edge line under a fill line.
  for (const st of PLAN.streets) {
    const k = STREET[st.kind];
    if (k.edge !== 'none') s += `<polyline points="${pts(st.pts)}" stroke="${k.edge}" stroke-width="${st.w * PX + 2}" fill="none" stroke-linejoin="round" stroke-linecap="round"/>`;
  }
  for (const st of PLAN.streets) {
    const k = STREET[st.kind];
    s += `<polyline points="${pts(st.pts)}" stroke="${k.fill}" stroke-width="${st.w * PX}" fill="none" stroke-linejoin="round" stroke-linecap="round"${st.kind === 'alley' ? ' stroke-dasharray="2 2"' : ''}/>`;
  }
  // Water channels from the fountain down the main street.
  s += `<polyline points="${pts([[14, -3], [15, -8], [16, -15], [18, -22], [18, -27]])}" stroke="#4fa7d4" stroke-width="1.6" fill="none"/>`;
  // Piazza.
  const p = PLAN.piazza;
  s += `<ellipse cx="${sx(p.c[0])}" cy="${sy(p.c[1])}" rx="${p.rx * PX}" ry="${p.ry * PX}" fill="url(#cobble)" stroke="#a8987a" stroke-width="1.5"/>`;
  s += `<circle cx="${sx(PLAN.fountain[0])}" cy="${sy(PLAN.fountain[1])}" r="${1.9 * PX}" fill="#58aed6" stroke="#e6dcc6" stroke-width="3"/>`;
  // Landmarks.
  for (const l of PLAN.landmarks) {
    if (l.kind === 'tower') {
      const h = l.size / 2;
      s += `<rect x="${sx(l.c[0] - h)}" y="${sy(l.c[1] + h)}" width="${l.size * PX}" height="${l.size * PX}" fill="#f3eee4" stroke="#7a4a2c" stroke-width="1.5"/>`;
      s += `<circle cx="${sx(l.c[0])}" cy="${sy(l.c[1])}" r="${h * PX * 0.55}" fill="#c8582e"/>`;
    } else if (l.kind === 'lookout') {
      s += `<circle cx="${sx(l.c[0])}" cy="${sy(l.c[1])}" r="${l.size * PX * 0.5}" fill="url(#cobble)" stroke="#a8987a" stroke-width="1.5"/>`;
    } else if (l.kind === 'jetty') {
      const a = (l.ang * Math.PI) / 180;
      const e = [l.c[0] + Math.cos(a) * l.len, l.c[1] + Math.sin(a) * l.len];
      s += `<polyline points="${pts([l.c, e])}" stroke="#8a5a36" stroke-width="${1.6 * PX}" fill="none"/>`;
    } else if (l.kind === 'wall') {
      s += `<polyline points="${pts(l.pts)}" stroke="#bfae8e" stroke-width="${1.6 * PX}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
  }
  // Quay wall along the water.
  s += `<polyline points="${pts([[4, -30.6], [12, -30.6], [18, -30.6], [25, -31.1], [32, -31.6]])}" stroke="#a8987a" stroke-width="3" fill="none"/>`;
  // Houses.
  if (!BUILT) for (const r of PLAN.rows) s += rowRect(r);
  // Cypress.
  for (const [x, y] of PLAN.cypress) s += `<circle cx="${sx(x)}" cy="${sy(y)}" r="5" fill="#2e5a35"/>`;
  // Campfire.
  s += `<circle cx="${sx(PLAN.fire[0])}" cy="${sy(PLAN.fire[1])}" r="5" fill="#f08a3c" stroke="#7a4a2c" stroke-width="1.5"/>`;
  return s;
}

function nowLayer() {
  let s = '';
  for (const [x, y, n] of NOW) {
    const d = 1.7 * PX;
    s += `<rect x="${(+sx(x) - d).toFixed(1)}" y="${(+sy(y) - d).toFixed(1)}" width="${2 * d}" height="${2 * d}" fill="#e8875a" stroke="#7a4a2c" stroke-width="1" opacity="${0.55 + n * 0.09}"/>`;
    s += `<text x="${sx(x)}" y="${(+sy(y) + 4).toFixed(1)}" font-size="11" text-anchor="middle" fill="#3a2a1e">${n}</text>`;
  }
  s += `<circle cx="${sx(PLAN.fire[0])}" cy="${sy(PLAN.fire[1])}" r="5" fill="#f08a3c" stroke="#7a4a2c" stroke-width="1.5"/>`;
  return s;
}

// Generated houses: each corner's footprint (the cell middles around it).
function builtLayer() {
  const colors = ['#f6ead2', '#e8875a', '#f0c25e', '#a9cc8c', '#8ab9db', '#eca3a0', '#b7a3dc', '#f3f0e6'];
  const loc = (p) => {
    const k = 140 / p.dot(UP);
    return [p.dot(R) * k, p.dot(F) * k];
  };
  const top = new Map();
  for (const [v, L, c] of layout.blocks) {
    const t = top.get(v);
    if (!t || L >= t.L) top.set(v, { L, c, open: t ? t.open : false });
  }
  for (const [v, L] of layout.blocks) if (L === 0) top.get(v).ground = true;
  let s = '';
  for (const [v, t] of top) {
    const pv = grid.point(v);
    const ring = grid.vertQuads[v].map((qi) => {
      const q = qi >> 2;
      const c = new THREE.Vector3();
      for (let j = 0; j < 4; j++) c.add(grid.point(grid.quads[q * 4 + j]));
      return loc(c.normalize());
    });
    const [cx, cy] = loc(pv);
    ring.sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
    s += `<polygon points="${pts(ring)}" fill="${colors[t.c]}" stroke="#7a4a2c" stroke-width="1"${t.ground ? '' : ' stroke-dasharray="3 2" opacity="0.75"'}/>`;
    s += `<text x="${sx(cx)}" y="${(+sy(cy) + 4).toFixed(1)}" font-size="10" text-anchor="middle" fill="#3a2a1e">${t.L + 1}</text>`;
  }
  return s;
}

function label(x, y, t, size = 13, anchor = 'middle', weight = 600) {
  return `<text x="${sx(x)}" y="${sy(y)}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" fill="#2b2a26" stroke="rgba(250,248,242,0.85)" stroke-width="3.5" paint-order="stroke">${t}</text>`;
}

function labels() {
  return [
    label(14, -5.6, 'Piazza', 14),
    label(14, -1 - 0.6, 'fountain', 10, 'middle', 400),
    label(22, 4.3, 'Bell tower', 11),
    label(40, -12.5, 'Lookout', 12),
    label(31, -16, 'Upper town', 13),
    label(15, -34, 'Harbour', 15),
    label(17, -45, 'Pier', 11, 'middle', 400),
    label(25, -44.5, 'Breakwater', 11, 'middle', 400),
    label(43, -38, 'Lighthouse', 11),
    label(1, 14.5, 'Lake landing', 12),
    label(9, 22, 'Lake', 16, 'middle', 400),
    label(0, 7.5, 'Campfire gate', 11),
    label(-8, -9, 'Olive grove', 12),
    label(3.5, -14, 'Gardens', 11),
    label(54, -14, 'Vineyard', 12),
    label(52, 7, 'Orchard', 12),
    label(3, -2.8, 'Cypress walk', 10, 'middle', 400),
    label(-14, 16, 'Mountains', 13, 'middle', 400),
    label(56, -40, 'Bay', 16, 'middle', 400),
  ].join('');
}

function frame(title, inner, ox, oy) {
  return `<g transform="translate(${ox},${oy})">
  <text x="0" y="-14" font-size="18" font-weight="700" fill="#2b2a26">${title}</text>
  <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" overflow="hidden">${inner}</svg>
  <rect width="${W}" height="${H}" fill="none" stroke="#2b2a26" stroke-width="1"/>
</g>`;
}

function scaleBar(ox, oy) {
  return `<g transform="translate(${ox},${oy})"><rect width="${10 * PX}" height="5" fill="#2b2a26"/><rect x="${10 * PX}" width="${10 * PX}" height="5" fill="none" stroke="#2b2a26"/>
  <text x="0" y="20" font-size="11">0</text><text x="${10 * PX}" y="20" font-size="11" text-anchor="middle">10</text><text x="${20 * PX}" y="20" font-size="11" text-anchor="middle">20 m</text>
  <path d="M${20 * PX + 40},18 l8,-22 l8,22 l-8,-6 z" fill="#2b2a26"/><text x="${20 * PX + 48}" y="32" font-size="11" text-anchor="middle">N</text></g>`;
}

function legend(ox, oy) {
  const item = (y, sw, t) => `<g transform="translate(0,${y})">${sw}<text x="34" y="12" font-size="12">${t}</text></g>`;
  return `<g transform="translate(${ox},${oy})">
  ${item(0, `<rect width="26" height="10" fill="#e6dcc6" stroke="#a8987a" y="2"/>`, 'Main street / quay (cobbled)')}
  ${item(20, `<rect width="26" height="7" fill="#ece2c8" stroke="#b0a07e" y="4"/>`, 'Lane / stepped alley')}
  ${item(40, `<rect width="26" height="6" fill="#dcc496" y="4"/>`, 'Dirt track')}
  ${item(60, `<rect width="26" height="12" fill="#f0c25e" stroke="#7a4a2c"/><circle cx="13" cy="12" r="2" fill="#5e3b22"/>`, 'House (dot = door to street)')}
  ${item(80, `<line x1="0" y1="7" x2="26" y2="7" stroke="#4fa7d4" stroke-width="2"/>`, 'Water channel')}
  ${item(100, `<circle cx="13" cy="7" r="5" fill="#2e5a35"/>`, 'Cypress')}
  ${item(120, `<rect width="26" height="12" fill="url(#olive)" stroke="#6f8a4c"/>`, 'Olive trees / orchard')}
  ${item(140, `<rect width="26" height="12" fill="url(#vine)" stroke="#6f8a4c"/>`, 'Vineyard')}
  ${item(160, `<rect width="26" height="12" fill="url(#garden)" stroke="#6f8a4c"/>`, 'Kitchen gardens')}
</g>`;
}

const defs = `<defs>
<pattern id="olive" width="12" height="12" patternUnits="userSpaceOnUse"><circle cx="6" cy="6" r="3.2" fill="#8fa36c" stroke="#5f7444" stroke-width="0.8"/></pattern>
<pattern id="vine" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(-18)"><rect width="8" height="8" fill="rgba(160,190,110,0.5)"/><line x1="0" y1="4" x2="8" y2="4" stroke="#5e7a3a" stroke-width="1.6"/></pattern>
<pattern id="garden" width="10" height="10" patternUnits="userSpaceOnUse"><rect width="10" height="10" fill="#8a6a48"/><line x1="0" y1="5" x2="10" y2="5" stroke="#7fae5e" stroke-width="3"/></pattern>
<pattern id="cobble" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill="#d9ccb0"/><circle cx="3" cy="3" r="2.2" fill="#e6dcc6"/></pattern>
</defs>`;

const GAP = 60, M = 30;
const totalW = M * 2 + W * 2 + GAP;
const totalH = M + 40 + H + 230;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${totalH}" viewBox="0 0 ${totalW} ${totalH}" font-family="Georgia, serif">
${defs}
<rect width="100%" height="100%" fill="#faf8f2"/>
${frame('Now: houses placed one by one', terrainLayer(0) + nowLayer(), M, M + 40)}
${frame('Plan: a harbour town on the saddle', terrainLayer(0.35) + planLayer() + labels(), M + W + GAP, M + 40)}
${scaleBar(M, M + 40 + H + 30)}
<text x="${M}" y="${M + 40 + H + 80}" font-size="12" fill="#55524a">Now: each square is one house corner; the number is its level count. 2 m contour lines.</text>
${legend(M + W + GAP, M + 40 + H + 26)}
<g transform="translate(${M + W + GAP + 300},${M + 40 + H + 30})" font-size="12" fill="#2b2a26">
  <text y="0" font-weight="700">How the plan works</text>
  <text y="20">1. One main street runs down the saddle: lake, piazza, harbour.</text>
  <text y="38">2. Houses stand in joined rows, doors to the street.</text>
  <text y="56">3. The piazza and bell tower are the centre.</text>
  <text y="74">4. The upper town follows the ridge to a lookout.</text>
  <text y="92">5. Tall harbour houses with arcades face the quay.</text>
  <text y="110">6. Gardens, olives and vines stay outside the town.</text>
</g>
</svg>`;

fs.mkdirSync('docs', { recursive: true });
if (BUILT) {
  const bw = M * 2 + W, bh = M + 40 + H + 20;
  const out = `<svg xmlns="http://www.w3.org/2000/svg" width="${bw}" height="${bh}" viewBox="0 0 ${bw} ${bh}" font-family="Georgia, serif">
${defs}<rect width="100%" height="100%" fill="#faf8f2"/>
${frame('Built from the plan', terrainLayer(0) + planLayer() + builtLayer() + labels(), M, M + 40)}</svg>`;
  fs.writeFileSync('docs/town-built.svg', out);
  console.log('wrote docs/town-built.svg');
} else {
  fs.writeFileSync('docs/town-plan.svg', svg);
  console.log('wrote docs/town-plan.svg', totalW, 'x', totalH);
}
