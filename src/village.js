import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RADIUS, SEA, terrainHeight, meshSag, meshRadius } from './planet.js';
import { LEVEL_H } from './buildings.js';
import { Fisher } from './fisher.js';
import { Seabirds } from './seabirds.js';
import { texturize, faceUV, SURF } from './textures.js';
import { smallWater } from './water.js';
import { PLAN, streetSamples, distToLine, piazzaE, inPoly, streetDist } from './townplan.js';

// Village life around the houses (temperate Mediterranean), laid out by the
// town plan (src/townplan.js):
// - cobbled main streets, paved lanes, a stepped alley, dirt farm tracks, and
//   a short paved spur from every door to its street;
// - the piazza with its fountain and a water channel down the main street;
// - the quay, the harbour pier, the breakwater, the lighthouse, the lookout;
// - the olive grove, the orchard, the vineyard and the kitchen gardens;
// - terracotta pots, lavender, climbing bougainvillea, barrels and crates;
// - dry-stone walls along some paths, lamp posts that glow at night;
// - cypress and olive trees;
// - chimney smoke and gulls circling overhead.
// Everything comes from the buildings, so it follows the layout.

const C = (h) => new THREE.Color(h);
const COL = {
  pathA: C('#e2cb9a'),
  pathB: C('#cdae7b'),
  cobble: C('#b89c70'),
  grout: C('#857a66'),
  pave: C('#d9ccb0'),
  paveB: C('#c4b494'),
  stone: C('#d8ccb2'),
  stoneB: C('#bfae8e'),
  pot: C('#c8673c'),
  potDark: C('#9e4b2c'),
  leaf: C('#4f9a3e'),
  leafDark: C('#3a7a34'),
  lavender: C('#9b7fd0'),
  lavLeaf: C('#7d9a6a'),
  bougain: C('#d94f9a'),
  lemon: C('#f2d04a'),
  cypress: C('#2e5a35'),
  olive: C('#8fa36c'),
  oliveDark: C('#768b58'),
  trunk: C('#6e5038'),
  wood: C('#8a5a36'),
  woodDark: C('#5e3b22'),
  iron: C('#3a3430'),
  soil: C('#6b4a30'),
  tomato: C('#e0452e'),
  cabbage: C('#8cc063'),
  smoke: C('#f4f1ea'),
  gull: C('#fbfbf7'),
  gullWing: C('#d9dde2'),
};

function hash(a, b = 0, c = 0) {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Rendered ground radius (the faceted mesh sits a little under the true
// height on bumps).
let TERRAIN = null;
function groundR(d) {
  if (TERRAIN) return meshRadius(TERRAIN, d);
  const h = terrainHeight(d);
  return RADIUS + h - meshSag(d, h);
}

// Running water: stripes that scroll along the texture's v.
function flowTexture() {
  const c = document.createElement('canvas');
  c.width = 8;
  c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#4fa7d4';
  g.fillRect(0, 0, 8, 64);
  g.fillStyle = '#8fd3ef';
  for (const [y, h] of [[4, 5], [22, 3], [38, 6], [55, 3]]) g.fillRect(0, y, 8, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Unit geometries, base at y = 0.
const G = {
  cyl: new THREE.CylinderGeometry(1, 1, 1, 8).translate(0, 0.5, 0),
  cyl5: new THREE.CylinderGeometry(1, 1, 1, 5).translate(0, 0.5, 0),
  pot: new THREE.CylinderGeometry(1, 0.7, 1, 8).translate(0, 0.5, 0),
  box: new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
  ball: new THREE.IcosahedronGeometry(1, 1),
  rock: new THREE.IcosahedronGeometry(1, 0),
  cone: new THREE.ConeGeometry(1, 1, 7).translate(0, 0.5, 0),
};

// One worn sett, about 1 × 1 across and 1 high (scaled per stone): rounded
// corners, sides that lean in a little, a domed top with small dents.
function settGeometry(seed, o = {}) {
  const { round = 0.45, dome = 0.1, bump = 0.05, wob = 0.06, lean = 0.12 } = o;
  const g = new THREE.BoxGeometry(1, 1, 1, 5, 2, 5).translate(0, 0.5, 0);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  const geo = mergeVertices(g);
  const p = geo.attributes.position;
  const v = new THREE.Vector3();
  const ph = [hash(seed, 1) * 6, hash(seed, 2) * 6, hash(seed, 3) * 6];
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const t = v.y; // 0 bottom, 1 top
    // Round the corners: pull square corners in toward a circle.
    const m = Math.max(Math.abs(v.x), Math.abs(v.z));
    const r = Math.hypot(v.x, v.z);
    if (r > 1e-6) {
      const k = 1 + (m / r - 1) * round;
      v.x *= k;
      v.z *= k;
    }
    // Uneven outline.
    const ang = Math.atan2(v.z, v.x);
    const wb = 1 + wob * Math.sin(ang * 2 + ph[0]) + wob * 0.7 * Math.sin(ang * 3 + ph[1]);
    const ln = 1 + lean - lean * t;
    v.x *= wb * ln;
    v.z *= wb * ln;
    // Domed, worn top.
    if (t > 0.99) {
      const d = (v.x * v.x + v.z * v.z) * 4;
      v.y = 1 - d * dome + bump * Math.sin(v.x * 7 + ph[2]) * Math.sin(v.z * 6 + ph[0]);
    }
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  // Grain coordinates: across the top, a different patch per shape.
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    uv[i * 2] = p.getX(i) * 0.3 + seed * 0.37;
    uv[i * 2 + 1] = p.getZ(i) * 0.3 + p.getY(i) * 0.05 + seed * 0.21;
  }
  geo.setAttribute('surfUv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

// Texture kind from the piece: rocks get stone grain, wood colours get wood
// grain, and pale, grey or beige colours count as dressed stone.
const _hsl = {};
function surfOf(geo, col) {
  if (geo === G.rock) return SURF.grain;
  if (col === COL.wood || col === COL.woodDark || col === COL.trunk) return SURF.wood;
  if (col === COL.iron) return SURF.none;
  col.getHSL(_hsl);
  if (_hsl.s < 0.38 && _hsl.l > 0.35 && _hsl.l < 0.93 && !(_hsl.h > 0.42 && _hsl.h < 0.75)) return SURF.stone;
  return SURF.none;
}

// Collects pieces into one merged mesh (position, normal, color).
// A small open rowboat in its own frame: long axis +X (bow at +X), keel at
// y = 0, beam along Z. Outer and inner hull skins, a rim, and wood parts
// (floorboards, two seats, a pair of oars).
function rowboat(L = 2.3, B = 0.95, D = 0.5) {
  const NS = 14, NP = 8;
  const half = (t) => (B / 2) * (t < 0 ? Math.sqrt(1 - 0.5 * t * t) : Math.pow(Math.max(0, 1 - t * t), 0.65));
  const ring = (t, k, dy) => {
    const w = half(t) * k;
    const top = D + 0.07 * t * t;
    const bot = 0.1 * Math.pow(Math.abs(t), 3) + dy;
    const pts = [];
    for (let j = 0; j <= NP; j++) {
      const f = -Math.PI / 2 + (Math.PI * j) / NP;
      pts.push(new THREE.Vector3((t * L) / 2, bot + (top - bot) * (1 - Math.cos(f)), w * Math.sin(f)));
    }
    return pts;
  };
  const skin = (k, dy, flip) => {
    const rows = [];
    for (let i = 0; i <= NS; i++) rows.push(ring(-1 + (2 * i) / NS, k, dy));
    const v = [];
    const tri = (a, b, c) => (flip ? v.push(a, c, b) : v.push(a, b, c));
    for (let i = 0; i < NS; i++)
      for (let j = 0; j < NP; j++) {
        const a = rows[i][j], b = rows[i + 1][j], c = rows[i + 1][j + 1], d = rows[i][j + 1];
        tri(a, b, c);
        tri(a, c, d);
      }
    // Transom at the stern.
    const st = rows[0];
    for (let j = 1; j < NP - 1; j++) tri(st[0], st[j + 1], st[j]);
    return { geo: new THREE.BufferGeometry().setFromPoints(v.flatMap((p) => [p])).toNonIndexed(), rows };
  };
  const fin = (g) => {
    g.computeVertexNormals();
    return g;
  };
  const outer = skin(1, 0, false);
  const inner = skin(0.9, 0.04, true);
  // Rim: joins the two skins along the top edge.
  const rv = [];
  for (let i = 0; i < NS; i++)
    for (const j of [0, NP]) {
      const a = outer.rows[i][j], b = outer.rows[i + 1][j], c = inner.rows[i + 1][j], d = inner.rows[i][j];
      if (j === 0) rv.push(a, c, b, a, d, c);
      else rv.push(a, b, c, a, c, d);
    }
  const rim = new THREE.BufferGeometry().setFromPoints(rv);
  const wood = [];
  const box = (x, y, z, sx, sy, sz, c = 'wood') => wood.push([new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z), c]);
  // Floorboards high enough to cover the sea inside the hull.
  for (const [t0, t1, y] of [[-0.82, 0.55, 0.22], [0.55, 0.78, 0.24]]) {
    const wd = Math.min(half(t0), half(t1)) * 1.75;
    box(((t0 + t1) / 2) * (L / 2), y, 0, ((t1 - t0) * L) / 2, 0.03, wd);
  }
  for (const t of [-0.35, 0.3]) box((t * L) / 2, D - 0.14, 0, 0.2, 0.04, half(t) * 1.8);
  // Oars resting along the seats.
  for (const z of [-0.18, 0.18]) {
    wood.push([new THREE.CylinderGeometry(0.02, 0.02, 1.9, 6).rotateZ(Math.PI / 2).translate(0.05, D - 0.1, z), 'wood']);
    box(0.95, D - 0.1, z, 0.36, 0.02, 0.11, 'dark');
  }
  return { outer: fin(outer.geo), inner: fin(inner.geo), rim: fin(rim), wood };
}

class Batch {
  constructor() {
    this.geos = [];
  }
  add(geo, m, col, surf = surfOf(geo, col)) {
    const g = (geo.index ? geo.toNonIndexed() : geo.clone()).applyMatrix4(m);
    g.deleteAttribute('uv');
    const n = g.attributes.position.count;
    // Texture kind and per-face texture coordinates (metres, from the
    // piece's own origin so they stay small and exact).
    const o = new THREE.Vector3().setFromMatrixPosition(m);
    const up = o.clone().normalize();
    const pa = g.attributes.position;
    const uv = [];
    const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), p2 = new THREE.Vector3();
    for (let i = 0; i < n; i += 3) {
      p0.fromBufferAttribute(pa, i);
      p1.fromBufferAttribute(pa, i + 1);
      p2.fromBufferAttribute(pa, i + 2);
      faceUV(p0, p1, p2, up, o, uv);
    }
    g.setAttribute('surfUv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('surf', new THREE.Float32BufferAttribute(new Float32Array(n).fill(surf), 1));
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      // A little per-vertex variation keeps big surfaces from looking flat.
      const k = 0.94 + hash(i, n, this.geos.length) * 0.12;
      c[i * 3] = col.r * k;
      c[i * 3 + 1] = col.g * k;
      c[i * 3 + 2] = col.b * k;
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    this.geos.push(g);
  }
  build(mat) {
    const geo = this.geos.length ? mergeGeometries(this.geos) : new THREE.BufferGeometry();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }
}

// Frame on the planet at unit dir d, x along the tangent hint.
const _x = new THREE.Vector3();
const _z = new THREE.Vector3();
function frameAt(d, hint, r, sx, sy, sz, out = new THREE.Matrix4()) {
  _x.copy(hint).addScaledVector(d, -hint.dot(d));
  if (_x.lengthSq() < 1e-8) _x.set(1, 0, 0).addScaledVector(d, -d.x);
  _x.normalize();
  _z.crossVectors(_x, d);
  out.makeBasis(_x, d, _z);
  out.scale(new THREE.Vector3(sx, sy, sz));
  out.setPosition(d.x * r, d.y * r, d.z * r);
  return out;
}

// Emissive that is on only at night (sun below the local horizon).
function nightGlow(mat, sunDir, key) {
  mat.onBeforeCompile = (s) => {
    s.uniforms.uSunDir = sunDir;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vUpDir;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvUpDir = normalize((modelMatrix * vec4(position, 1.0)).xyz);');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vUpDir;\nuniform vec3 uSunDir;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= 1.0 - smoothstep(-0.12, 0.12, dot(vUpDir, uSunDir));',
      );
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

const MASK_CELL = 0.02; // unit sphere (about 2.8 m)
const mkey = (x, y, z) => (x + 64) * 16384 + (y + 64) * 128 + (z + 64);

export class Village {
  constructor({ grid, buildings, fireDir, sunDir, terrain, local }) {
    TERRAIN = terrain;
    this.local = local;
    this.grid = grid;
    this.buildings = buildings;
    this.fireDir = fireDir.clone();
    this.group = new THREE.Group();
    this.colliders = [];
    this.mats = {
      flat: texturize(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true }), [SURF.stone, SURF.grain, SURF.wood], 0, 'vflat'),
      smooth: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }),
      path: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 1,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
      lamp: nightGlow(
        new THREE.MeshStandardMaterial({ color: '#fff1d0', emissive: '#ffb15e', emissiveIntensity: 2.6, roughness: 0.5 }),
        sunDir,
        'lamp-glow',
      ),
      puff: new THREE.MeshStandardMaterial({ color: COL.smoke, roughness: 1 }),
      gull: new THREE.MeshStandardMaterial({ color: COL.gull, roughness: 0.9, flatShading: true, side: THREE.DoubleSide }),
      cobble: texturize(new THREE.MeshStandardMaterial({ roughness: 0.9 }), [SURF.grain], SURF.grain, 'sett'),
      flow: new THREE.MeshStandardMaterial({ map: flowTexture(), roughness: 0.25, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
      pool: smallWater('pool'),
      water: smallWater('flow'),
      stream: null,
      falling: smallWater('stream'),
    };
    // Fountain streams: pale and see-through, same moving texture.
    this.mats.stream = new THREE.MeshStandardMaterial({
      map: this.mats.flow.map,
      color: '#d8f2ff',
      roughness: 0.15,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      emissive: '#3a6f88',
      emissiveIntensity: 0.25,
    });
    this.time = 0;
  }

  // --- Masks -----------------------------------------------------------------
  // True if dir is on a path (or within `extra` metres of one).
  onPath(d, extra = 0) {
    if (!this.mask) return false;
    const bx = Math.floor(d.x / MASK_CELL), by = Math.floor(d.y / MASK_CELL), bz = Math.floor(d.z / MASK_CELL);
    for (let x = -1; x <= 1; x++)
      for (let y = -1; y <= 1; y++)
        for (let z = -1; z <= 1; z++) {
          const list = this.mask.get(mkey(bx + x, by + y, bz + z));
          if (!list) continue;
          for (const [p, hw] of list) {
            const lim = (hw + extra) / RADIUS;
            if (p.distanceToSquared(d) < lim * lim) return true;
          }
        }
    return false;
  }
  // True if a prop at dir with radius rad (m) would hit something.
  taken(d, rad) {
    for (const [p, r] of this.spots) {
      const lim = (r + rad) / RADIUS;
      if (p.distanceToSquared(d) < lim * lim) return true;
    }
    return false;
  }
  markMask(d, hw) {
    const k = mkey(Math.floor(d.x / MASK_CELL), Math.floor(d.y / MASK_CELL), Math.floor(d.z / MASK_CELL));
    if (!this.mask.has(k)) this.mask.set(k, []);
    this.mask.get(k).push([d.clone(), hw]);
  }
  // Inside a house footprint (or within margin metres of one)? Each grid
  // corner owns the area nearest to it, so test the point and a ring around.
  inBuilding(d, margin = 0.6) {
    if (this.occ.has(this.grid.find(d))) return true;
    if (margin <= 0) return false;
    _tmpA.set(0, 1, 0);
    if (Math.abs(d.y) > 0.9) _tmpA.set(1, 0, 0);
    const e1 = d.clone().cross(_tmpA).normalize();
    const e2 = d.clone().cross(e1);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const q = d.clone().addScaledVector(e1, (Math.cos(a) * margin) / RADIUS).addScaledVector(e2, (Math.sin(a) * margin) / RADIUS).normalize();
      if (this.occ.has(this.grid.find(q))) return true;
    }
    return false;
  }
  // Is dir a good free spot for a prop of radius rad?
  free(d, rad, { path = 0.3, water = 0.4, bld = 0.4 } = {}) {
    if (terrainHeight(d) < SEA + water) return false;
    if (this.onPath(d, rad + path)) return false;
    if (this.inBuilding(d, Math.max(0, rad + bld))) return false;
    if (this.taken(d, rad)) return false;
    for (const n of this.channelPts || []) if (n.distanceTo(d) * RADIUS < rad + 0.3) return false;
    return true;
  }

  // --- Build ---------------------------------------------------------------
  rebuild() {
    for (const c of [...this.group.children]) {
      this.group.remove(c);
      c.geometry?.dispose();
    }
    this.colliders.length = 0;
    // Seabirds are made once; their spots are set again below.
    if (!this.seabirds) this.seabirds = new Seabirds();
    this.seabirds.clear(this.colliders);
    this.group.add(this.seabirds.group);
    this.mask = new Map();
    this.spots = [];
    this.occ = this.buildings.occupiedCorners();
    this.flat = new Batch();
    this.smooth = new Batch();
    this.lamps = new Batch();
    this.pathPos = [];
    this.pathCol = [];
    this.pathNrm = [];

    this.cobbles = [];
    this.cobbleCells = new Set();
    // The channel first, so cobbles keep clear of it.
    this.channelPts = streetSamples(PLAN.channel, 0.35).map(([x, y]) => this.local.dir(x, y));

    const routes = this.buildPaths();
    this.drawPaths(routes);
    this.placeSquare();
    this.placePiers();
    this.placeHarbour();
    this.placeDoorProps();
    this.placeWallPlants();
    this.placeLampsAndWalls(routes);
    this.placeAreas();
    this.placeTrees();
    this.buildCobbles();

    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.Float32BufferAttribute(this.pathPos, 3));
    pg.setAttribute('normal', new THREE.Float32BufferAttribute(this.pathNrm, 3));
    pg.setAttribute('color', new THREE.Float32BufferAttribute(this.pathCol, 3));
    const pm = new THREE.Mesh(pg, this.mats.path);
    pm.receiveShadow = true;
    this.group.add(pm);
    this.group.add(this.flat.build(this.mats.flat));
    this.group.add(this.smooth.build(this.mats.smooth));
    const lm = this.lamps.build(this.mats.lamp);
    lm.castShadow = false;
    this.group.add(lm);
    this.buildSmoke();
    this.buildGulls();
    for (const c of this.group.children) c.frustumCulled = false;
  }

  // --- Streets -----------------------------------------------------------------
  // The town plan's streets, plus a short paved spur from every door to the
  // nearest street (doors face the streets, so spurs are short).
  buildPaths() {
    const L = this.local;
    const doors = this.buildings.doors.map((dr) => {
      // Foot of the door stairs.
      const D = dr.p.length();
      const d0 = dr.p.clone().normalize();
      const [fx, fd] = dr.stairFoot ?? [0, dr.stairOut ?? 1];
      const out = fd + 0.25;
      const foot = d0.clone().addScaledVector(dr.u, fx / D).addScaledVector(dr.n, out / D).normalize();
      // Keep props off the stairs: from the door to the foot.
      const span = Math.hypot(fx, out);
      for (let t = 0; t <= span; t += 0.45) {
        const f = t / Math.max(span, 0.01);
        this.spots.push([d0.clone().addScaledVector(dr.u, (fx * f) / D).addScaledVector(dr.n, Math.max(0.5, out * f) / D).normalize(), 0.85]);
      }
      return { ...dr, foot };
    });
    this.doorFeet = doors;
    const routes = PLAN.streets.map((st) => ({ kind: st.kind, w: st.w, name: st.name, pts: st.pts.map(([x, y]) => L.dir(x, y)) }));
    const town = PLAN.streets.filter((s) => s.kind !== 'track');
    const pz = PLAN.piazza;
    for (const dr of doors) {
      const [fx, fy] = L.loc(dr.foot);
      const e = piazzaE(fx, fy);
      if (e < 1.02) continue; // already on the piazza
      let best = null;
      for (const st of town) {
        const r = distToLine(fx, fy, st.pts);
        const d = r.d - st.w / 2;
        if (!best || d < best.d) best = { d, px: r.px, py: r.py, w: st.w };
      }
      // The piazza edge, if nearer.
      const pd = (e - 1) * Math.min(pz.rx, pz.ry);
      if (!best || pd < best.d) {
        const k = 0.9 / e;
        best = { d: pd, px: pz.c[0] + (fx - pz.c[0]) * k, py: pz.c[1] + (fy - pz.c[1]) * k, w: 0 };
      }
      if (best.d < 0.25 || best.d > 14) continue;
      // End a little inside the street.
      const dx = fx - best.px, dy = fy - best.py;
      const dl = Math.hypot(dx, dy) || 1;
      const inset = Math.max(0, best.w / 2 - 0.25);
      routes.push({ kind: 'spur', w: 1.1, pts: [dr.foot.clone(), L.dir(best.px + (dx / dl) * inset, best.py + (dy / dl) * inset)] });
    }
    return routes;
  }

  drawPaths(routes) {
    const fireCos = Math.cos(1.9 / RADIUS);
    const L = this.local;
    const tang = new THREE.Vector3();
    const side = new THREE.Vector3();
    for (const [ri, rt] of routes.entries()) {
      // Round the corners (Chaikin), keep the ends.
      let pts = rt.pts;
      for (let it = 0; it < 2; it++) {
        const o = [pts[0]];
        for (let i = 0; i + 1 < pts.length; i++) {
          const a = pts[i], b = pts[i + 1];
          o.push(a.clone().lerp(b, 0.25).normalize(), a.clone().lerp(b, 0.75).normalize());
        }
        o.push(pts[pts.length - 1]);
        pts = o;
      }
      // Resample every 0.35 m.
      const samp = [];
      const step = 0.35 / RADIUS;
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i], b = pts[i + 1];
        const n = Math.max(1, Math.ceil(a.distanceTo(b) / step));
        for (let j = 0; j < n; j++) samp.push(a.clone().lerp(b, j / n).normalize());
      }
      samp.push(pts[pts.length - 1].clone());
      const track = rt.kind === 'track';
      let rows = [];
      let lastStep = null;
      const flush = () => {
        if (rows.length > 1) this.ribbon(rows, rt.kind);
        rows = [];
      };
      rt.samples = samp;
      rt.sides = [];
      for (let i = 0; i < samp.length; i++) {
        const d = samp[i];
        const a = samp[Math.max(0, i - 1)], b = samp[Math.min(samp.length - 1, i + 1)];
        tang.subVectors(b, a);
        side.crossVectors(tang, d).normalize();
        rt.sides.push(side.clone());
        const [x, y] = L.loc(d);
        // The piazza and the campfire have their own ground.
        if (d.dot(this.fireDir) > fireCos || piazzaE(x, y) < 0.97) {
          flush();
          continue;
        }
        let hw = rt.w / 2;
        if (track) hw *= 1 + 0.14 * Math.sin(i * 0.37 + ri * 2.1);
        if (rt.kind === 'spur') hw *= Math.min(1, 0.8 + i / 20);
        // Town streets are paved up to the house walls (where a house stands
        // within 4.5 m); elsewhere they keep their width.
        let hwL = hw, hwR = hw;
        if (rt.kind === 'main' || rt.kind === 'lane') {
          const reach = (sgn) => {
            for (let o = hw + 0.2; o <= hw + 4.6; o += 0.2) {
              const q = d.clone().addScaledVector(side, (sgn * o) / RADIUS).normalize();
              if (this.inBuilding(q, 0)) return Math.max(hw, o - 0.15);
            }
            return hw;
          };
          hwL = reach(-1);
          hwR = reach(1);
        }
        const row = [];
        for (const f of [-1, -0.55, 0, 0.55, 1]) {
          const jag = track && Math.abs(f) === 1 ? (hash(ri, i, f + 2) - 0.5) * 0.22 : 0;
          const ext = f < 0 ? hwL : f > 0 ? hwR : hw;
          row.push(d.clone().addScaledVector(side, (f * (ext + jag)) / RADIUS).normalize());
        }
        rows.push(row);
        this.markMask(d, hw);
        if (hwL > hw) this.markMask(d.clone().addScaledVector(side, -(hw + hwL) / 2 / RADIUS).normalize(), (hwL - hw) / 2 + 0.2);
        if (hwR > hw) this.markMask(d.clone().addScaledVector(side, (hw + hwR) / 2 / RADIUS).normalize(), (hwR - hw) / 2 + 0.2);
        if (track) {
          // Stones along the edges.
          if (hash(ri, i, 7) < 0.07) {
            const s = hash(ri, i, 8) < 0.5 ? 1 : -1;
            const q = d.clone().addScaledVector(side, (s * (hw + 0.12)) / RADIUS).normalize();
            const sc = 0.1 + hash(ri, i, 9) * 0.14;
            this.flat.add(G.rock, frameAt(q, side, groundR(q) - sc * 0.3, sc * 1.3, sc * 0.7, sc), hash(ri, i, 10) < 0.5 ? COL.stone : COL.stoneB);
          }
        } else if (rt.kind === 'main') {
          // Cobbles across the street.
          // (setts in rows across the street, each row shifted half a stone)
          const SW = 0.27;
          for (let o = -hwL + 0.12 + (i & 1) * SW * 0.5; o <= hwR - 0.12; o += SW) {
            const q = d.clone().addScaledVector(side, o / RADIUS).normalize();
            this.addCobble(q, tang, ri * 977 + i * 31 + Math.round(o * 10), 0.32, SW - 0.025);
          }
        } else if (rt.kind === 'lane' && i % 2 === 0) {
          // Lanes: big flat flagstones, laid a little at random.
          let o = -hwL + 0.1 + hash(ri, i, 12) * 0.2;
          let j = 0;
          while (o < hwR - 0.2) {
            const wdt = 0.42 + hash(ri, i, j + 13) * 0.22;
            const q = d.clone().addScaledVector(side, (o + wdt / 2) / RADIUS).normalize();
            const t2 = tang.clone().applyAxisAngle(d, (hash(ri, i, j + 40) - 0.5) * 0.1);
            this.addCobble(q, t2, ri * 977 + i * 31 + j, 0.66 + hash(ri, i, j + 60) * 0.06, wdt - 0.05, true);
            o += wdt;
            j++;
          }
        } else if (rt.kind === 'alley') {
          // Steps: a stone lip for every 0.2 m of climb.
          const h = groundR(d);
          if (lastStep === null) lastStep = h;
          if (Math.abs(h - lastStep) > 0.2) {
            lastStep = h;
            this.flat.add(G.box, frameAt(d, side, h - 0.16, hw * 2 + 0.1, 0.24, 0.16), hash(ri, i, 11) < 0.5 ? COL.stone : COL.stoneB);
          }
        }
      }
      flush();
    }
    this.fillLaneEnds();
  }

  // Rows of lane flagstones leave bare ground where a lane widens toward
  // the walls or meets another street: lay more flagstones there, lined up
  // with the nearest lane, wherever the paving has no stone yet.
  fillLaneEnds() {
    const L = this.local;
    const CELL = 0.5;
    const grid = new Map();
    const put = (x, y) => {
      const k = Math.floor(x / CELL) + ',' + Math.floor(y / CELL);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push([x, y]);
    };
    for (const c of this.cobbles) put(...L.loc(c[0]));
    const near = (x, y, r) => {
      const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
      for (let i = -1; i <= 1; i++)
        for (let j = -1; j <= 1; j++)
          for (const [px, py] of grid.get(cx + i + ',' + (cy + j)) || []) if (Math.hypot(px - x, py - y) < r) return true;
      return false;
    };
    const lanes = PLAN.streets.filter((st) => st.kind === 'lane');
    let seed = 90000;
    for (const st of lanes) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of st.pts) {
        x0 = Math.min(x0, x - 4); y0 = Math.min(y0, y - 4);
        x1 = Math.max(x1, x + 4); y1 = Math.max(y1, y + 4);
      }
      for (let x = x0; x <= x1; x += 0.3)
        for (let y = y0; y <= y1; y += 0.3) {
          const near0 = distToLine(x, y, st.pts);
          if (near0.d > st.w / 2 + 3.2 || piazzaE(x, y) < 1.05) continue;
          // Only where this lane is the closest street.
          let closest = true;
          for (const o of PLAN.streets) if (o !== st && o.kind !== 'track' && distToLine(x, y, o.pts).d - o.w / 2 < near0.d - st.w / 2 - 0.3) closest = false;
          if (!closest || near(x, y, 0.5)) continue;
          const q = L.dir(x, y);
          if (!(near0.d <= st.w / 2 || this.onPath(q, -0.3)) || this.inBuilding(q, 0.25)) continue;
          let wet = false;
          for (const n of this.channelPts || []) if (n.distanceTo(q) * RADIUS < 0.6) wet = true;
          if (wet) continue;
          // Line up with the lane: along the direction to the nearest point.
          const ax = x - near0.px, ay = y - near0.py;
          const al = Math.hypot(ax, ay);
          const tx = al > 0.05 ? -ay / al : 1, ty = al > 0.05 ? ax / al : 0;
          const tang = L.dir(x + tx, y + ty).sub(q).normalize();
          this.addCobble(q, tang, seed++, 0.62, 0.48, true);
          put(x, y);
        }
    }
  }

  // One cobble (instanced later); skips spots that already have one.
  // A stone sett: size along the hint (a) and across it (b), in metres.
  addCobble(q, hint, seed, a = 0.27, b = 0.24, force = false) {
    const S = 0.27 / RADIUS;
    const k = Math.floor(q.x / S) + "," + Math.floor(q.y / S) + "," + Math.floor(q.z / S);
    if (!force && this.cobbleCells.has(k)) return;
    for (const n of this.channelPts || []) if (n.distanceTo(q) * RADIUS < 0.32) return;
    this.cobbleCells.add(k);
    this.cobbles.push([q.clone(), hint.clone(), seed, a, b]);
  }
  buildCobbles() {
    const _sd = new THREE.Vector3(), _p1 = new THREE.Vector3(), _p2 = new THREE.Vector3(), _n = new THREE.Vector3();
    // Setts: worn stones with rounded corners and a domed, uneven top, in a
    // few shapes so neighbours differ.
    const list = this.cobbles;
    const VAR = 4;
    // Setts (small) and flagstones (big: flatter, squarer, chamfered edge).
    const geos = [
      ...Array.from({ length: VAR }, (_, i) => settGeometry(i)),
      ...Array.from({ length: VAR }, (_, i) => settGeometry(i + 7, { round: 0.12, dome: 0.03, bump: 0.025, wob: 0.035, lean: 0.06 })),
    ];
    const meshes = geos.map((g) => new THREE.InstancedMesh(g, this.mats.cobble, Math.max(1, list.length)));
    const counts = new Array(geos.length).fill(0);
    const tone = [C('#d3c6aa'), C('#c2b393'), C('#ddd2bb'), C('#b5a78a'), C('#cbbfa3'), C('#a99b80')];
    const m = new THREE.Matrix4();
    for (const [j, [q, hint0, s, a, b]] of list.entries()) {
      const hint = hint0.clone().applyAxisAngle(q, (hash(s, 4) - 0.5) * 0.12);
      const k = 0.97 + hash(s, 3) * 0.03;
      // Tilt each stone to the slope of the ground under it.
      hint.addScaledVector(q, -hint.dot(q)).normalize();
      _sd.crossVectors(hint, q);
      const ha = (a * 0.5) / RADIUS, hb = (b * 0.5) / RADIUS;
      const gA = (groundR(_p1.copy(q).addScaledVector(hint, ha).normalize()) - groundR(_p2.copy(q).addScaledVector(hint, -ha).normalize())) / Math.max(a, 0.1);
      const gB = (groundR(_p1.copy(q).addScaledVector(_sd, hb).normalize()) - groundR(_p2.copy(q).addScaledVector(_sd, -hb).normalize())) / Math.max(b, 0.1);
      _n.copy(q).addScaledVector(hint, -gA).addScaledVector(_sd, -gB).normalize();
      // The street surface bridges small dips in the ground (it joins
      // samples 0.35 m apart), so sit on the highest ground close by.
      let gmax = groundR(q);
      for (const [u, w] of [[ha, 0], [-ha, 0], [0, hb], [0, -hb]]) gmax = Math.max(gmax, groundR(_p1.copy(q).addScaledVector(hint, u).addScaledVector(_sd, w).normalize()));
      const r = Math.min(gmax, groundR(q) + 0.08) - 0.012;
      frameAt(_n, hint, r, a * k, 0.06 + hash(s, 5) * 0.02, b * k, m);
      m.setPosition(q.x * r, q.y * r, q.z * r);
      const vi = (Math.floor(hash(s, 7) * VAR) % VAR) + (a > 0.5 ? VAR : 0);
      const cm = meshes[vi];
      cm.setMatrixAt(counts[vi], m);
      cm.setColorAt(counts[vi], tone[Math.floor(hash(s, 6) * tone.length)]);
      counts[vi]++;
    }
    meshes.forEach((cm, i) => {
      cm.count = counts[i];
      cm.receiveShadow = true;
      this.group.add(cm);
    });
  }

  // Strip of quads between rows of ground points.
  ribbon(rows, kind = 'track') {
    const pave = kind !== 'track';
    const grout = kind === 'main' || kind === 'lane';
    const vtx = (d, edge) => {
      const r = groundR(d) + 0.03;
      this.pathPos.push(d.x * r, d.y * r, d.z * r);
      this.pathNrm.push(d.x, d.y, d.z);
      const c = grout ? COL.grout.clone() : this.groundColor(d.x * r, d.y * r, d.z * r, pave);
      // Darker edge stones on paved streets.
      if (pave && edge) c.multiplyScalar(0.86);
      this.pathCol.push(c.r, c.g, c.b);
    };
    for (let i = 0; i + 1 < rows.length; i++) {
      const A = rows[i], B = rows[i + 1];
      for (let j = 0; j + 1 < A.length; j++) {
        const e0 = j === 0, e1 = j + 1 === A.length - 1;
        vtx(A[j], e0);
        vtx(A[j + 1], e1);
        vtx(B[j + 1], e1);
        vtx(A[j], e0);
        vtx(B[j + 1], e1);
        vtx(B[j], e0);
      }
    }
  }
  // Colour as a function of position only, so overlapping strips match.
  groundColor(x, y, z, pave = false) {
    const t = 0.5 + 0.25 * (Math.sin(x * 0.9 + Math.sin(z * 0.7)) + Math.sin(z * 1.1 - x * 0.5 + y * 0.8));
    const c = (pave ? COL.pave : COL.pathA).clone().lerp(pave ? COL.paveB : COL.pathB, t);
    const s = hash(Math.floor(x * 2.4), Math.floor(y * 2.4), Math.floor(z * 2.4));
    if (s > (pave ? 0.7 : 0.9)) c.lerp(COL.cobble, 0.6);
    return c;
  }

  // The piazza: an oval of cobbles with the fountain in the middle, a stone
  // water channel running from it down the main street, benches, pots and a
  // few café tables.
  placeSquare() {
    const L = this.local;
    const pz = PLAN.piazza;
    const c = L.dir(PLAN.fountain[0], PLAN.fountain[1]);
    const pc = L.dir(pz.c[0], pz.c[1]);
    // Local east / north at the piazza.
    const e1 = L.dir(pz.c[0] + 1, pz.c[1]).sub(pc).normalize();
    const e2 = L.dir(pz.c[0], pz.c[1] + 1).sub(pc).normalize();
    const at = (a, r) => c.clone().addScaledVector(e1, (Math.cos(a) * r) / RADIUS).addScaledVector(e2, (Math.sin(a) * r) / RADIUS).normalize();
    const tangent = (a) => e1.clone().multiplyScalar(-Math.sin(a)).addScaledVector(e2, Math.cos(a));
    const RINGS = 10, SEG = 56;
    const ox = (pz.c[0] - PLAN.fountain[0]), oy = (pz.c[1] - PLAN.fountain[1]);
    // Edge of the oval, as a distance from the fountain at angle a.
    const rimR = (a) => {
      // Ray from the fountain to the ellipse (fountain inside it).
      const dx = Math.cos(a) / pz.rx, dy = Math.sin(a) / pz.ry;
      const px = -ox / pz.rx, py = -oy / pz.ry;
      const A = dx * dx + dy * dy, B = 2 * (px * dx + py * dy), Cc = px * px + py * py - 1;
      const k = Math.round((((a / (Math.PI * 2)) % 1) + 1) % 1 * SEG);
      return ((-B + Math.sqrt(B * B - 4 * A * Cc)) / (2 * A)) * (1 + (hash(k % SEG, 3) - 0.5) * 0.03);
    };
    const vtx = (d) => {
      const r = groundR(d) + 0.035;
      this.pathPos.push(d.x * r, d.y * r, d.z * r);
      this.pathNrm.push(d.x, d.y, d.z);
      this.pathCol.push(COL.grout.r, COL.grout.g, COL.grout.b);
    };
    const pt = (ri, k) => {
      const a = (k / SEG) * Math.PI * 2;
      return at(a, (ri / RINGS) * rimR(a));
    };
    for (let ri = 0; ri < RINGS; ri++)
      for (let k = 0; k < SEG; k++) {
        const a0 = pt(ri, k), b0 = pt(ri, k + 1), a2 = pt(ri + 1, k), b2 = pt(ri + 1, k + 1);
        vtx(a0);
        vtx(a2);
        vtx(b2);
        if (ri > 0) {
          vtx(a0);
          vtx(b2);
          vtx(b0);
        }
      }
    // Mask the oval for grass and plants.
    for (let ri = 0; ri <= 3; ri++)
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * Math.PI * 2;
        this.markMask(at(a, (ri / 3) * rimR(a) * 0.85), 2.2);
      }
    this.square = c;
    const r = groundR(c);
    const BASIN = 1.85;

    // The channel down the main street.
    const line = streetSamples(PLAN.channel, 0.35).map(([x, y]) => L.dir(x, y));
    this.channelPts = line;
    const flowPos = [], flowUv = [], flowN = [];
    const side = new THREE.Vector3();
    let v = 0;
    const rows = [];
    for (let i = 0; i < line.length; i++) {
      const d = line[i];
      side.crossVectors(line[Math.min(line.length - 1, i + 1)].clone().sub(line[Math.max(0, i - 1)]), d).normalize();
      const gr = groundR(d);
      const p = (o, h) => d.clone().addScaledVector(side, o / RADIUS).normalize().multiplyScalar(gr + h);
      rows.push({ wl: p(-0.12, 0.075), wr: p(0.12, 0.075), v });
      // Stone bed under the water.
      this.flat.add(G.box, frameAt(d, side.clone().cross(d), gr - 0.12, 0.37, 0.1, 0.24), COL.stoneB);
      // Curb stones on both sides.
      for (const sgn of [-1, 1]) {
        const q = d.clone().addScaledVector(side, (sgn * 0.17) / RADIUS).normalize();
        this.flat.add(G.box, frameAt(q, side.clone().cross(d), groundR(q) - 0.05, 0.37, 0.16 + hash(i, sgn + 2, 6) * 0.02, 0.12), hash(i, sgn + 2, 5) < 0.5 ? COL.stone : COL.stoneB);
      }
      if (i + 1 < line.length) v += line[i].distanceTo(line[i + 1]) * RADIUS * 0.8;
    }
    for (let i = 0; i + 1 < rows.length; i++) {
      const A = rows[i], B = rows[i + 1];
      for (const [P, U, V] of [
        [A.wl, 0, A.v], [A.wr, 1, A.v], [B.wr, 1, B.v],
        [A.wl, 0, A.v], [B.wr, 1, B.v], [B.wl, 0, B.v],
      ]) {
        flowPos.push(P.x, P.y, P.z);
        flowUv.push(U, -V);
        const n = P.clone().normalize();
        flowN.push(n.x, n.y, n.z);
      }
    }
    const end = line[line.length - 1];
    this.flat.add(G.box, frameAt(end, side, groundR(end) - 0.05, 0.5, 0.14, 0.3), COL.stoneB);
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(flowPos, 3));
    fg.setAttribute('normal', new THREE.Float32BufferAttribute(flowN, 3));
    fg.setAttribute('uv', new THREE.Float32BufferAttribute(flowUv, 2));
    const fm = new THREE.Mesh(fg, this.mats.water);
    fm.receiveShadow = true;
    this.group.add(fm);

    // Setts in rings around the fountain (fan pattern), a band of pale
    // slabs around the basin, and a kerb of long slabs at the edge.
    const STEP = 0.25;
    let seed = 50000;
    for (let rho = BASIN + 0.75; rho < Math.max(pz.rx, pz.ry) * 1.6; rho += STEP) {
      const n = Math.floor((Math.PI * 2 * rho) / 0.27);
      const off = ((rho / STEP) | 0) % 2 ? 0.5 : 0;
      for (let k = 0; k < n; k++) {
        const a = ((k + off) / n) * Math.PI * 2;
        if (rho > rimR(a) - 0.42) continue;
        this.addCobble(at(a, rho), tangent(a), seed++, (Math.PI * 2 * rho) / n - 0.025, STEP - 0.025, true);
      }
    }
    for (const [rho, w, col] of [[BASIN + 0.42, 0.42, 0]]) {
      const n = Math.floor((Math.PI * 2 * rho) / 0.6);
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2;
        this.flat.add(G.box, frameAt(at(a, rho), tangent(a), groundR(at(a, rho)) - 0.08, (Math.PI * 2 * rho) / n - 0.03, 0.12, w), k % 2 ? COL.stone : C('#e6dcc6'));
      }
    }
    // Past the edge: paving reaches out to the houses (up to 4.5 m).
    const EXT = SEG * 2;
    const ext = [];
    for (let k = 0; k <= EXT; k++) {
      const a = (k / EXT) * Math.PI * 2;
      let e = 0;
      for (let o = 0.2; o <= 4.5; o += 0.2) {
        if (this.inBuilding(at(a, rimR(a) + o), 0)) {
          e = Math.max(0, o - 0.15);
          break;
        }
      }
      ext.push(e);
    }
    // Smooth, but never past a house.
    const extS = ext.map((e, k) => (e === 0 ? 0 : Math.min(e, Math.max(ext[(k + EXT - 1) % EXT], ext[(k + 1) % EXT], e * 0.6))));
    const ePt = (k, f) => {
      const a = (k / EXT) * Math.PI * 2;
      return at(a, rimR(a) - 0.05 + f * extS[k % EXT]);
    };
    for (let k = 0; k < EXT; k++) {
      if (extS[k] === 0 && extS[(k + 1) % EXT] === 0) continue;
      for (let j = 0; j < 3; j++) {
        const f0 = j / 3, f1 = (j + 1) / 3;
        for (const q of [ePt(k, f0), ePt(k, f1), ePt(k + 1, f1), ePt(k, f0), ePt(k + 1, f1), ePt(k + 1, f0)]) vtx(q);
      }
      const a = ((k + 0.5) / EXT) * Math.PI * 2;
      const em = (extS[k] + extS[(k + 1) % EXT]) / 2;
      if (em > 0.3) this.markMask(at(a, rimR(a) + em / 2), em / 2 + 0.3);
    }
    for (let o = 0.15; o < 4.5; o += STEP) {
      let a = (o / STEP) % 2 ? 0.07 : 0;
      while (a < Math.PI * 2) {
        const rr = rimR(a) + o;
        const da = 0.27 / rr;
        const k = Math.round((a / (Math.PI * 2)) * EXT) % EXT;
        if (o < extS[k] - 0.12) this.addCobble(at(a, rr), tangent(a), seed++, 0.27 - 0.025, STEP - 0.025, true);
        a += da;
      }
    }
    for (let k = 0; k < SEG * 2; k++) {
      const a = ((k + 0.5) / (SEG * 2)) * Math.PI * 2;
      const rr = rimR(a) - 0.2;
      const q = at(a, rr);
      const [x, y] = L.loc(q);
      if (PLAN.streets.some((st) => distToLine(x, y, st.pts).d < st.w / 2 - 0.2)) continue;
      const len = (Math.PI * 2 * rr) / (SEG * 2) * 1.02;
      this.flat.add(G.box, frameAt(q, tangent(a), groundR(q) - 0.06, len - 0.04, 0.12, 0.36), k % 3 ? C('#d9ceb6') : COL.stone);
    }

    // The fountain: a round basin, a pedestal, a bowl, water falling.
    const ringN = 18;
    for (let k = 0; k < ringN; k++) {
      const a = (k / ringN) * Math.PI * 2;
      const q = at(a, BASIN);
      this.flat.add(G.box, frameAt(q, tangent(a), r - 0.15, 0.68, 0.75, 0.3), k % 2 ? COL.stone : COL.stoneB);
      this.flat.add(G.box, frameAt(at(a, BASIN + 0.02), tangent(a), r + 0.58, 0.72, 0.09, 0.42), C('#e6dcc6'));
    }
    this.flat.add(G.cyl, frameAt(c, e1, r + 0.05, BASIN - 0.1, 0.08, BASIN - 0.1), C('#6f8f96'));
    const pool = new THREE.Mesh(new THREE.CircleGeometry(BASIN - 0.12, 28).rotateX(-Math.PI / 2), this.mats.pool);
    pool.applyMatrix4(frameAt(c, e1, r + 0.42, 1, 1, 1));
    pool.receiveShadow = true;
    this.group.add(pool);
    const stoneW = C('#e6dcc6');
    this.flat.add(G.cyl, frameAt(c, e1, r, 0.32, 0.25 + 0.42, 0.32), COL.stoneB);
    this.flat.add(G.cyl, frameAt(c, e1, r + 0.6, 0.2, 0.7, 0.2), stoneW);
    const bowl = new THREE.CylinderGeometry(0.85, 0.3, 0.32, 12).translate(0, 0.16, 0);
    this.flat.add(bowl, frameAt(c, e1, r + 1.25, 1, 1, 1), stoneW);
    const bowlPool = new THREE.Mesh(new THREE.CircleGeometry(0.76, 16).rotateX(-Math.PI / 2), this.mats.pool);
    bowlPool.applyMatrix4(frameAt(c, e1, r + 1.53, 1, 1, 1));
    this.group.add(bowlPool);
    this.flat.add(G.cyl, frameAt(c, e1, r + 1.5, 0.09, 0.55, 0.09), stoneW);
    this.smooth.add(G.ball, frameAt(c, e1, r + 2.1, 0.13, 0.13, 0.13), stoneW);
    // Water: arcs from the top into the bowl, and from the bowl lip down
    // into the basin. Tubes along curves, the flow texture runs along them.
    const arcTube = (pts, rad) => {
      const curve = new THREE.CatmullRomCurve3(pts);
      const geo = new THREE.TubeGeometry(curve, 14, rad, 6, false);
      const len = curve.getLength();
      const uv = geo.attributes.uv;
      for (let j = 0; j < uv.count; j++) uv.setXY(j, uv.getY(j), -uv.getX(j) * len * 0.8);
      const w = new THREE.Mesh(geo, this.mats.falling);
      this.group.add(w);
    };
    const fp = (a, rr, h) => at(a, rr).multiplyScalar(r + h);
    const topH = 2.12;
    // A short jet up from the top ball.
    arcTube([fp(0, 0, topH), fp(0, 0.001, topH + 0.25), fp(0, 0.002, topH + 0.4)], 0.03);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + 0.3;
      // From the top, out and down into the bowl.
      arcTube([fp(a, 0.02, topH + 0.36), fp(a, 0.22, topH + 0.42), fp(a, 0.45, topH + 0.1), fp(a, 0.6, 1.55)], 0.016);
    }
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      // Over the bowl lip and down into the basin.
      arcTube([fp(a, 0.8, 1.58), fp(a, 0.92, 1.56), fp(a, 1.05, 1.1), fp(a, 1.12, 0.44)], 0.022);
    }
    this.colliders.push({ kind: 'tree', p: c.clone().multiplyScalar(r), r: BASIN + 0.3 });
    this.spots.push([c.clone(), BASIN + 0.4]);
    // Benches facing the fountain, pots and lemon trees around the edge.
    for (const a of [0.35, 0.35 + Math.PI]) this.bench(at(a, 3.4), tangent(a));
    for (let k = 0; k < 9; k++) {
      const a = 1.1 + k * 0.62 + hash(k, 41) * 0.2;
      const q = at(a, rimR(a) - 0.7);
      if (this.free(q, 0.4, { path: -2.5, bld: 0.1 })) this.potPlant(q, k + 50, k % 2 === 0);
    }
    // Café tables with striped umbrellas, clear of the ways across.
    let cafes = 0;
    for (let k = 0; k < 24 && cafes < 3; k++) {
      const a = 2.2 + k * 0.27;
      const q = at(a, rimR(a) - 1.9);
      const [x, y] = L.loc(q);
      const inWay = PLAN.streets.some((st) => distToLine(x, y, st.pts).d < st.w / 2 + 1.3);
      if (!inWay && this.free(q, 0.9, { path: -2.5, bld: 0.2 })) this.cafe(q, tangent(a), cafes++);
    }
  }

  // A round table, two chairs and a striped umbrella.
  cafe(q, tg, seed) {
    const r = groundR(q);
    this.flat.add(G.cyl, frameAt(q, tg, r, 0.05, 0.72, 0.05), COL.iron);
    this.flat.add(G.cyl, frameAt(q, tg, r + 0.72, 0.42, 0.04, 0.42), C('#f3eee4'));
    this.flat.add(G.cyl, frameAt(q, tg, r + 0.76, 0.025, 1.5, 0.025), COL.woodDark);
    const stripe = [C('#d94f3a'), C('#2f6fa6'), C('#3f8a4a')][seed % 3];
    const umb = new THREE.ConeGeometry(1.25, 0.45, 12).translate(0, 0.225, 0);
    const col = umb.toNonIndexed();
    this.flat.add(col, frameAt(q, tg, r + 2.05, 1, 1, 1), stripe);
    this.flat.add(new THREE.ConeGeometry(1.26, 0.45, 12, 1, true, 0, Math.PI / 6).translate(0, 0.225, 0), frameAt(q, tg, r + 2.051, 1, 1, 1), C('#fbf8f0'));
    for (const s of [-1, 1]) {
      const p = q.clone().addScaledVector(tg.clone().normalize(), (s * 0.62) / RADIUS).normalize();
      const rp = groundR(p);
      this.flat.add(G.box, frameAt(p, tg, rp + 0.42, 0.4, 0.05, 0.4), COL.wood);
      this.flat.add(G.box, frameAt(p.clone().addScaledVector(tg.clone().normalize(), (s * 0.2) / RADIUS).normalize(), tg, rp + 0.45, 0.05, 0.45, 0.4), COL.wood);
      for (const [a, b] of [[-0.16, -0.16], [0.16, -0.16], [-0.16, 0.16], [0.16, 0.16]]) {
        const leg = p.clone().addScaledVector(tg.clone().normalize(), a / RADIUS).addScaledVector(tg.clone().cross(q).normalize(), b / RADIUS).normalize();
        this.flat.add(G.cyl5, frameAt(leg, tg, rp, 0.02, 0.43, 0.02), COL.iron);
      }
    }
    this.colliders.push({ kind: 'tree', p: q.clone().multiplyScalar(r), r: 0.7 });
    this.spots.push([q.clone(), 1.3]);
  }

  // --- Harbour and landmarks ---------------------------------------------------
  // Wooden jetties from the plan; a rowboat at the long harbour pier.
  placePiers() {
    const L = this.local;
    for (const j of PLAN.landmarks) {
      if (j.kind !== 'jetty') continue;
      const a = (j.ang * Math.PI) / 180;
      const start = L.dir(j.c[0], j.c[1]);
      const n = L.dir(j.c[0] + Math.cos(a), j.c[1] + Math.sin(a)).sub(start).normalize();
      const u = n.clone().cross(start).normalize();
      const deck = RADIUS + SEA + (j.deck ?? 0.45);
      for (let k = -4; k * 0.42 < j.len; k++) {
        const q = start.clone().addScaledVector(n, (k * 0.42) / RADIUS).normalize();
        const top = Math.max(deck, groundR(q) + 0.05);
        if (k < 0 && groundR(q) > deck + 0.3) continue;
        const tone = hash(k, 77) < 0.5 ? COL.wood : COL.wood.clone().multiplyScalar(0.88);
        this.flat.add(G.box, frameAt(q, u, top, 1.7, 0.08, 0.38), tone);
        if (k % 5 === 0)
          for (const s of [-0.8, 0.8]) {
            const p = q.clone().addScaledVector(u, s / RADIUS).normalize();
            const bot = Math.min(groundR(p), top - 1) - 0.5;
            this.flat.add(G.cyl, frameAt(p, u, bot, 0.1, top + 0.55 - bot, 0.1), COL.woodDark);
            this.colliders.push({ kind: 'tree', p: p.clone().multiplyScalar(top), r: 0.1 });
          }
        this.colliders.push({ kind: 'slab', p: q.clone().multiplyScalar(top + 0.08), u: u.clone(), n: n.clone(), hu: 0.85, hn: 0.22, top: top + 0.08 });
        this.markMask(q, 0.9);
      }
      if (j.len < 8) continue;
      // A little rowboat tied at the end.
      const bq = start.clone().addScaledVector(n, (j.len - 1.5) / RADIUS).addScaledVector(u, 1.7 / RADIUS).normalize();
      // Keel just under the water; floorboards above it hide the sea inside.
      const br = RADIUS + SEA - 0.08;
      const m = frameAt(bq, n, br, 1, 1, 1);
      const hull = rowboat();
      this.flat.add(hull.outer, m, C('#3f6fa6'));
      this.flat.add(hull.inner, m, C('#c9b48e'));
      this.flat.add(hull.rim, m, C('#f1e6cf'));
      for (const [g, c] of hull.wood) this.flat.add(g, m, c === 'dark' ? COL.woodDark : COL.wood);
      for (const t of [-0.55, 0.55]) this.colliders.push({ kind: 'tree', p: bq.clone().addScaledVector(n, t / RADIUS).normalize().multiplyScalar(br), r: 0.4 });
      this.boat = { q: bq, r: br };
      // A fisherman near the end, on the other side from the boat, facing
      // out to sea. (Made once; his group survives rebuilds.)
      if (!this.fisher) this.fisher = new Fisher();
      const fq = start.clone().addScaledVector(n, (j.len - 0.9) / RADIUS).addScaledVector(u, -0.35 / RADIUS).normalize();
      const fr = Math.max(deck, groundR(fq) + 0.05) + 0.08;
      const face = n.clone().applyAxisAngle(fq, -0.35);
      this.fisher.place(fq, face, fr, RADIUS + SEA);
      this.group.add(this.fisher.group);
      this.colliders.push({ kind: 'tree', p: fq.clone().multiplyScalar(fr), r: 0.45 });
      this.spots.push([fq.clone(), 0.8]);
      // A seabird on the middle of the pier.
      const sq = start.clone().addScaledVector(n, (j.len * 0.45) / RADIUS).normalize();
      this.seabirds.add(sq, n, Math.max(deck, groundR(sq) + 0.05) + 0.08, 0.45, j.len * 0.25, 0.31);
    }
  }

  // The quay wall, bollards, the breakwater, the lighthouse and the lookout.
  placeHarbour() {
    const L = this.local;
    const Q = PLAN.quay;
    const edge = streetSamples(Q.edge, 0.55).map(([x, y]) => L.dir(x, y - Q.wallOut));
    const top = RADIUS + SEA + Q.h;
    for (let i = 0; i < edge.length; i++) {
      const d = edge[i];
      const tg = edge[Math.min(edge.length - 1, i + 1)].clone().sub(edge[Math.max(0, i - 1)]);
      const tone = hash(i, 101) < 0.5 ? COL.stone : COL.stoneB;
      this.flat.add(G.box, frameAt(d, tg, RADIUS + SEA - 2.2, 0.56, top - (RADIUS + SEA - 2.2) - 0.02, 0.7), tone);
      this.flat.add(G.box, frameAt(d, tg, top - 0.05, 0.53, 0.16, 0.78), hash(i, 109) < 0.5 ? C('#cfc4ab') : C('#c2b69c'));
      this.markMask(d, 0.6);
      // Solid wall; its cap can be climbed onto and walked along.
      const wu = tg.clone().addScaledVector(d, -tg.dot(d)).normalize();
      this.colliders.push({ kind: 'box', p: d.clone().multiplyScalar(top + 0.11), u: wu, n: wu.clone().cross(d).normalize(), hu: 0.3, hn: 0.39, top: top + 0.11 });
      if (i % 8 === 4) {
        const n = tg.clone().cross(d).normalize();
        const b = d.clone().addScaledVector(n, 0.55 / RADIUS).normalize();
        const br = groundR(b);
        this.flat.add(G.cyl, frameAt(b, tg, br - 0.05, 0.13, 0.5, 0.13), COL.iron);
        this.smooth.add(G.ball, frameAt(b, tg, br + 0.47, 0.16, 0.1, 0.16), COL.iron);
        this.colliders.push({ kind: 'tree', p: b.clone().multiplyScalar(br), r: 0.2 });
      }
    }
    // Two seabirds on the quay wall.
    for (const [f, seed] of [[0.3, 0.62], [0.72, 0.17]]) {
      const i = Math.floor(edge.length * f);
      const tg = edge[Math.min(edge.length - 1, i + 1)].clone().sub(edge[Math.max(0, i - 1)]);
      this.seabirds.add(edge[i], tg, top + 0.11, 0.12, 1.4, seed);
    }
    // Crates and nets on the quay, by the pier.
    for (let k = 0; k < 4; k++) {
      const q = L.dir(13.6 + k * 0.8 + hash(k, 102) * 0.4, -30.6 + hash(k, 103) * 0.5);
      if (!this.free(q, 0.4, { path: -2, bld: 0 })) continue;
      const r = groundR(q);
      const sz = 0.5 + hash(k, 104) * 0.15;
      this.flat.add(G.box, frameAt(q, L.dir(1, 0).sub(this.local.dir(0, 0)), r - 0.03, sz, sz, sz), k === 2 ? C('#3f6fa6') : COL.wood);
      this.colliders.push({ kind: 'tree', p: q.clone().multiplyScalar(r), r: 0.4 });
      this.spots.push([q.clone(), 0.4]);
    }
    // Breakwater: big rough stones.
    for (const lm of PLAN.landmarks) {
      if (lm.kind !== 'wall') continue;
      const S = streetSamples(lm.pts, 0.8).map(([x, y]) => L.dir(x, y));
      for (let i = 0; i < S.length; i++) {
        const d = S[i];
        const tg = S[Math.min(S.length - 1, i + 1)].clone().sub(S[Math.max(0, i - 1)]);
        const n = tg.clone().cross(d).normalize();
        for (const o of [-0.9, 0, 0.9]) {
          const q = d.clone().addScaledVector(n, (o + (hash(i, o + 2, 105) - 0.5) * 0.4) / RADIUS).normalize();
          const s = 0.75 + hash(i, o + 2, 106) * 0.35 - Math.abs(o) * 0.15;
          const bot = Math.min(groundR(q), RADIUS + SEA - 1.5);
          const h = RADIUS + SEA + 0.9 - Math.abs(o) * 0.35 - bot;
          this.flat.add(G.rock, frameAt(q, tg.clone().applyAxisAngle(d, hash(i, o, 107) * 3), bot + h * 0.5, s, h * 0.6, s * 0.9), hash(i, o, 108) < 0.5 ? COL.stone : COL.stoneB);
          // Dome collider like the planet's rocks: walk on top, solid sides.
          this.colliders.push({ kind: 'rock', p: q.clone().multiplyScalar(bot), base: bot, r: s * 0.88, top: h * 1.05 });
        }
      }
    }
    for (const lm of PLAN.landmarks) {
      if (lm.kind === 'lighthouse') this.lighthouse(L.dir(lm.c[0], lm.c[1]), lm.h);
      if (lm.kind === 'lookout') this.lookout(L.dir(lm.c[0], lm.c[1]), lm.size / 2);
      if (lm.kind === 'tower') this.belfry(L.dir(lm.c[0], lm.c[1]));
    }
  }

  lighthouse(q, H) {
    const r = groundR(q) - 0.3;
    const hint = this.local.dir(1, 0).sub(this.local.dir(0, 0));
    const white = C('#f6f2ea'), red = C('#c8442e');
    const body = new THREE.CylinderGeometry(0.95, 1.35, 1, 14).translate(0, 0.5, 0);
    this.smooth.add(new THREE.CylinderGeometry(1.6, 1.75, 1, 14).translate(0, 0.5, 0), frameAt(q, hint, r - 0.2, 1, 0.75, 1), COL.stoneB);
    this.smooth.add(body, frameAt(q, hint, r + 0.5, 1, H, 1), white);
    // Red bands (a little wider than the body).
    for (const [y0, y1] of [[0.3, 0.45], [0.62, 0.77]]) {
      const ra = 1.35 - (1.35 - 0.95) * y0 + 0.02, rb = 1.35 - (1.35 - 0.95) * y1 + 0.02;
      this.smooth.add(new THREE.CylinderGeometry(rb, ra, 1, 14).translate(0, 0.5, 0), frameAt(q, hint, r + 0.5 + y0 * H, 1, (y1 - y0) * H, 1), red);
    }
    const t = r + 0.5 + H;
    // Gallery, railing, lantern room, cap.
    this.flat.add(G.cyl, frameAt(q, hint, t, 1.35, 0.14, 1.35), COL.stoneB);
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const p = q.clone().addScaledVector(hint, (Math.cos(a) * 1.25) / RADIUS).addScaledVector(hint.clone().cross(q), (Math.sin(a) * 1.25) / RADIUS).normalize();
      this.flat.add(G.cyl5, frameAt(p, hint, t + 0.14, 0.025, 0.55, 0.025), COL.iron);
    }
    this.flat.add(new THREE.TorusGeometry(1.25, 0.03, 4, 24).rotateX(Math.PI / 2), frameAt(q, hint, t + 0.68, 1, 1, 1), COL.iron);
    this.lamps.add(G.cyl, frameAt(q, hint, t + 0.14, 0.62, 0.95, 0.62), C('#ffffff'));
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      const p = q.clone().addScaledVector(hint, (Math.cos(a) * 0.62) / RADIUS).addScaledVector(hint.clone().cross(q), (Math.sin(a) * 0.62) / RADIUS).normalize();
      this.flat.add(G.box, frameAt(p, hint, t + 0.14, 0.06, 0.95, 0.06), COL.iron);
    }
    this.flat.add(new THREE.ConeGeometry(0.85, 0.75, 12).translate(0, 0.375, 0), frameAt(q, hint, t + 1.09, 1, 1, 1), red);
    this.smooth.add(G.ball, frameAt(q, hint, t + 1.9, 0.12, 0.12, 0.12), COL.iron);
    this.colliders.push({ kind: 'tree', p: q.clone().multiplyScalar(r + 0.3), r: 1.5 });
    this.spots.push([q.clone(), 2]);
    this.markMask(q, 1.8);
  }

  // Belfry on the bell tower: a cornice, four piers with round arches, a low
  // balustrade, a bronze bell on a beam, and a tiled pyramid roof with a
  // weathervane. Sits on the tower's top floor (which has no roof).
  belfry(q0) {
    const g = this.grid;
    const v = g.find(q0);
    let top = -1;
    for (let L = 0; L < 30; L++) if (this.buildings.has(v, L)) top = L;
    if (top < 0) return;
    const D = this.buildings.floorOf(v, top);
    if (D === undefined) return;
    const q = g.point(v, new THREE.Vector3());
    const r0 = D + (top + 1) * LEVEL_H;
    const L = this.local;
    const [cx, cy] = L.loc(q);
    const e1 = L.dir(cx + 1, cy).sub(q).normalize();
    const e2 = q.clone().cross(e1).normalize();
    const P = (x, z) => q.clone().addScaledVector(e1, x / RADIUS).addScaledVector(e2, z / RADIUS).normalize();
    const stone = C('#e6dcc6'), stoneB = C('#cbbd9f'), tile = C('#c8582e');
    const H = 2.5; // arch stage height
    const S = 1.55; // half width
    // Floor and cornice.
    this.flat.add(G.box, frameAt(q, e1, r0 - 0.25, S * 2 + 0.6, 0.3, S * 2 + 0.6), stone);
    this.flat.add(G.box, frameAt(q, e1, r0 + 0.05, S * 2 + 0.2, 0.12, S * 2 + 0.2), stoneB);
    // Corner piers.
    for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      this.flat.add(G.box, frameAt(P(x * (S - 0.25), z * (S - 0.25)), e1, r0, 0.5, H + 0.5, 0.5), stone);
    }
    // Each side: a round arch, a lintel band and a low balustrade.
    const arch = new THREE.TorusGeometry(S - 0.5, 0.13, 6, 14, Math.PI);
    const sides = [
      [P(0, -S + 0.25), e1],
      [P(0, S - 0.25), e1],
      [P(-S + 0.25, 0), e2],
      [P(S - 0.25, 0), e2],
    ];
    for (const [c, along] of sides) {
      // Torus lies in its own XY plane: x along the side, y up.
      this.flat.add(arch, frameAt(c, along, r0 + H - (S - 0.5) - 0.12, 1, 1, 0.9), stoneB);
      this.flat.add(G.box, frameAt(c, along, r0 + H - 0.12, S * 2, 0.62, 0.42), stone);
      this.flat.add(G.box, frameAt(c, along, r0 + 0.15, S * 2 - 0.7, 0.55, 0.16), stoneB);
      this.flat.add(G.box, frameAt(c, along, r0 + 0.68, S * 2 - 0.6, 0.08, 0.26), stone);
    }
    // Ceiling, then the roof.
    this.flat.add(G.box, frameAt(q, e1, r0 + H + 0.4, S * 2 + 0.5, 0.22, S * 2 + 0.5), stoneB);
    const roof = new THREE.ConeGeometry(1, 1, 4).rotateY(Math.PI / 4).translate(0, 0.5, 0);
    this.flat.add(roof, frameAt(q, e1, r0 + H + 0.6, (S + 0.35) * Math.SQRT2, 1.7, (S + 0.35) * Math.SQRT2), tile);
    this.smooth.add(G.ball, frameAt(q, e1, r0 + H + 2.35, 0.14, 0.14, 0.14), C('#b08a3e'));
    this.flat.add(G.cyl5, frameAt(q, e1, r0 + H + 2.4, 0.025, 1.0, 0.025), COL.iron);
    this.flat.add(G.box, frameAt(q, e1, r0 + H + 3.05, 0.55, 0.03, 0.03), COL.iron);
    this.flat.add(G.box, frameAt(q, e1, r0 + H + 2.85, 0.03, 0.03, 0.4), COL.iron);
    // Beam and bell (the bell swings now and then, see update()).
    const beamR = r0 + H - 0.55;
    this.flat.add(G.box, frameAt(q, e2, beamR, S * 2 - 0.4, 0.16, 0.16), COL.woodDark);
    const prof = [[0, -0.95], [0.55, -0.95], [0.52, -0.85], [0.4, -0.6], [0.3, -0.25], [0.26, -0.08], [0.12, 0], [0, 0]].map(([x, y]) => new THREE.Vector2(x, y));
    const bellGeo = new THREE.LatheGeometry(prof, 14);
    bellGeo.computeVertexNormals();
    const bell = new THREE.Mesh(bellGeo, new THREE.MeshStandardMaterial({ color: '#b5843a', metalness: 0.55, roughness: 0.35, side: THREE.DoubleSide }));
    bell.castShadow = true;
    // Pivot at the beam; swing about the beam's axis (e2).
    const pivot = new THREE.Group();
    pivot.matrixAutoUpdate = false;
    pivot.matrix.copy(frameAt(q, e2, beamR - 0.05, 1, 1, 1));
    pivot.add(bell);
    this.group.add(pivot);
    this.bell = bell;
    this.colliders.push({ kind: 'tree', p: q.clone().multiplyScalar(r0), r: S });
  }

  // A round paved terrace with a low wall, a bench and a telescope.
  lookout(q, R) {
    const L = this.local;
    const [cx, cy] = L.loc(q);
    const r = groundR(q);
    const e1 = L.dir(cx + 1, cy).sub(q).normalize();
    const e2 = L.dir(cx, cy + 1).sub(q).normalize();
    const at = (a, rr) => q.clone().addScaledVector(e1, (Math.cos(a) * rr) / RADIUS).addScaledVector(e2, (Math.sin(a) * rr) / RADIUS).normalize();
    this.flat.add(G.cyl, frameAt(q, e1, r - 0.25, R + 0.15, 0.33, R + 0.15), C('#d9ccb0'));
    // Wall all round but the west side (where the lane comes in).
    for (let k = 0; k < 20; k++) {
      const a = (k / 20) * Math.PI * 2;
      if (Math.cos(a) < -0.75) continue;
      const p = at(a, R);
      const tg = e1.clone().multiplyScalar(-Math.sin(a)).addScaledVector(e2, Math.cos(a));
      this.flat.add(G.box, frameAt(p, tg, r - 0.1, 0.72, 0.8, 0.32), k % 2 ? COL.stone : COL.stoneB);
      this.flat.add(G.box, frameAt(p, tg, r + 0.7, 0.76, 0.1, 0.4), C('#e6dcc6'));
      if (k % 2 === 0) this.colliders.push({ kind: 'tree', p: p.clone().multiplyScalar(r), r: 0.35 });
    }
    // Bench facing the bay (south), telescope at the south-east.
    this.bench(at(Math.PI / 2, 0.9), e1);
    const tp = at(-0.9, R - 0.7);
    const tr = groundR(tp);
    this.flat.add(G.cyl, frameAt(tp, e1, tr, 0.05, 1.1, 0.05), COL.iron);
    const tube = frameAt(tp, e1, tr + 1.15, 1, 1, 1).multiply(new THREE.Matrix4().makeRotationX(1.25)).multiply(new THREE.Matrix4().makeScale(0.07, 0.55, 0.07));
    this.flat.add(G.cyl, tube, C('#b08a3e'));
    this.markMask(q, R + 0.3);
    this.spots.push([q.clone(), R]);
  }

  // Lamp posts along the town streets, dry-stone walls beside the tracks.
  placeLampsAndWalls(routes) {
    for (const [ri, rt] of routes.entries()) {
      const S = rt.samples || [];
      if (rt.kind === 'spur') continue;
      const hw = rt.w / 2;
      let lastLamp = -30;
      let lampSide = ri % 2 ? 1 : -1;
      let wallLeft = 0;
      let wallSide = 1;
      for (let i = 4; i < S.length - 4; i++) {
        const d = S[i];
        if (d.distanceTo(this.fireDir) * RADIUS < 4) continue;
        const side = rt.sides[i];
        if (rt.kind !== 'track' && (i - lastLamp) * 0.35 > 11) {
          const q = d.clone().addScaledVector(side, (lampSide * (hw + 0.45)) / RADIUS).normalize();
          if (this.free(q, 0.25, { path: -0.4, bld: -0.15 }) && !this.onPath(q, 0.05)) {
            this.lamp(q, side.clone().multiplyScalar(-lampSide));
            lastLamp = i;
            lampSide = -lampSide;
          }
        }
        if (rt.kind !== 'track') continue;
        // Dry-stone wall: a stretch now and then.
        if (wallLeft <= 0 && i > 10 && hash(ri, i, 6) < 0.03) {
          wallLeft = 16 + Math.floor(hash(ri, i, 7) * 18);
          wallSide = hash(ri, i, 8) < 0.5 ? 1 : -1;
        }
        if (wallLeft > 0) {
          wallLeft--;
          const q = d.clone().addScaledVector(side, (wallSide * (hw + 0.6)) / RADIUS).normalize();
          if (!this.onPath(q, 0.2) && !this.inBuilding(q, 0.4) && terrainHeight(q) > SEA + 0.3 && !this.taken(q, 0.3)) {
            const r = groundR(q);
            const tg = S[i + 1].clone().sub(S[i - 1]);
            const tone = hash(ri, i, 9) < 0.5 ? COL.stone : COL.stoneB;
            this.flat.add(G.box, frameAt(q, tg, r - 0.15, 0.42, 0.62 + hash(ri, i, 10) * 0.1, 0.42), tone);
            if (i % 2 === 0) this.colliders.push({ kind: 'tree', p: q.clone().multiplyScalar(r), r: 0.3 });
          } else wallLeft = 0;
        }
      }
    }
  }

  // Outside the town: the olive grove, the orchard, the vineyard and the
  // kitchen gardens, as the plan draws them; cypress where it marks them.
  placeAreas() {
    const L = this.local;
    for (const [ai, ar] of PLAN.areas.entries()) {
      const xs = ar.pts.map((p) => p[0]), ys = ar.pts.map((p) => p[1]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      if (ar.kind === 'olive' || ar.kind === 'orchard') {
        const sp = ar.kind === 'olive' ? 5.5 : 4.6;
        for (let y = y0 + 1; y < y1; y += sp * 0.87)
          for (let x = x0 + 1 + (Math.round(y / sp) & 1) * sp * 0.5; x < x1; x += sp) {
            const jx = x + (hash(ai, x * 7, y * 3) - 0.5) * 1.4, jy = y + (hash(ai, x * 5, y * 11) - 0.5) * 1.4;
            if (!inPoly(jx, jy, ar.pts)) continue;
            const q = L.dir(jx, jy);
            if (!this.free(q, 1.5, { path: 0.3, bld: 0.8, water: 0.8 })) continue;
            this.olive(q, ai * 1000 + Math.round(jx * 13 + jy * 7), ar.kind === 'orchard');
          }
      } else if (ar.kind === 'vine') {
        // Rows of vines on posts, across the slope.
        const ang = -0.3;
        const ux = Math.cos(ang), uy = Math.sin(ang);
        for (let o = -20; o < 20; o += 1.9) {
          let run = 0;
          for (let t = -20; t < 20; t += 0.45) {
            const x = (x0 + x1) / 2 + ux * t - uy * o, y = (y0 + y1) / 2 + uy * t + ux * o;
            if (!inPoly(x, y, ar.pts)) {
              run = 0;
              continue;
            }
            const q = L.dir(x, y);
            if (!this.free(q, 0.3, { path: 0.2, bld: 0.6 })) {
              run = 0;
              continue;
            }
            const r = groundR(q);
            const tg = L.dir(x + ux, y + uy).sub(q);
            if (run % 6 === 0) {
              this.flat.add(G.box, frameAt(q, tg, r - 0.1, 0.07, 1.35, 0.07), COL.woodDark);
              this.colliders.push({ kind: 'tree', p: q.clone().multiplyScalar(r), r: 0.25 });
            }
            const s = 0.3 + hash(ai, Math.round(x * 9), Math.round(y * 9)) * 0.1;
            this.smooth.add(G.ball, frameAt(q, tg, r + 0.85, 0.32, s, 0.24), run % 3 ? COL.leaf : COL.leafDark);
            if (hash(ai, x * 3, y * 7) < 0.25) this.smooth.add(G.ball, frameAt(q, tg, r + 0.6, 0.07, 0.11, 0.07), C('#6b3a6e'));
            this.markMask(q, 0.35);
            run++;
          }
        }
      } else if (ar.kind === 'garden') {
        let n = 0;
        for (let y = y0 + 1.8; y < y1 - 1; y += 3.9)
          for (let x = x0 + 1.8; x < x1 - 1; x += 3.4) {
            const q = L.dir(x, y);
            if (!inPoly(x, y, ar.pts) || !this.free(q, 1.9, { path: 0.2, bld: 0.5 })) continue;
            this.garden(q, L.dir(x + 1, y).sub(q).normalize(), ai * 50 + n++);
          }
      }
    }
    for (const [i, [x, y]] of PLAN.cypress.entries()) {
      const q = L.dir(x, y);
      if (this.free(q, 0.6, { path: 0, bld: 0.3 })) this.cypress(q, 300 + i);
    }
  }

  // A few more trees round the edge of the town.
  placeTrees() {
    const L = this.local;
    let n = 0;
    for (let t = 0; t < 300 && n < 16; t++) {
      const x = -6 + hash(t, 72) * 56, y = -26 + hash(t, 73) * 40;
      if (PLAN.areas.some((a) => inPoly(x, y, a.pts))) continue;
      if (streetDist(x, y) < 2.5) continue;
      const q = L.dir(x, y);
      const cypress = hash(t, 74) < 0.5;
      if (terrainHeight(q) > 16) continue;
      if (!this.free(q, cypress ? 0.8 : 1.6, { path: 0.6, bld: 1.2, water: 0.8 })) continue;
      if (cypress) this.cypress(q, t);
      else this.olive(q, t);
      n++;
    }
  }

  bench(q, tg) {
    const r = groundR(q);
    this.flat.add(G.box, frameAt(q, tg, r + 0.42, 1.5, 0.08, 0.42), COL.wood);
    for (const s of [-0.6, 0.6]) {
      const p = q.clone().addScaledVector(tg.clone().normalize(), s / RADIUS).normalize();
      this.flat.add(G.box, frameAt(p, tg, r - 0.1, 0.1, 0.52, 0.38), COL.stoneB);
    }
    this.spots.push([q.clone(), 0.8]);
  }

  // A terracotta pot with a plant (bush, lemon tree, or flowers).
  potPlant(q, seed, big = false) {
    const r = groundR(q) - 0.05;
    const s = (big ? 0.32 : 0.2) + hash(seed, 1) * 0.08;
    const hint = new THREE.Vector3(hash(seed, 2) - 0.5, hash(seed, 3) - 0.5, hash(seed, 4) - 0.5);
    this.flat.add(G.pot, frameAt(q, hint, r, s, s * 1.5, s), hash(seed, 5) < 0.7 ? COL.pot : COL.potDark);
    this.flat.add(G.cyl, frameAt(q, hint, r + s * 1.45, s * 1.08, s * 0.16, s * 1.08), COL.potDark);
    const kind = hash(seed, 6);
    const top = r + s * 1.5;
    if (kind < 0.35) {
      this.smooth.add(G.ball, frameAt(q, hint, top + s * 0.8, s * 1.15, s * 1.0, s * 1.15), COL.leaf);
    } else if (kind < 0.6) {
      // Little lemon tree.
      this.flat.add(G.cyl5, frameAt(q, hint, top, 0.03, s * 2.2, 0.03), COL.trunk);
      this.smooth.add(G.ball, frameAt(q, hint, top + s * 3.0, s * 1.4, s * 1.2, s * 1.4), COL.leafDark);
      for (let k = 0; k < 4; k++) {
        const p = q.clone().addScaledVector(hint.clone().normalize().applyAxisAngle(q, k * 1.6), (s * 1.1) / RADIUS).normalize();
        this.smooth.add(G.ball, frameAt(p, hint, top + s * (2.6 + hash(seed, k) * 0.8), 0.06, 0.07, 0.06), COL.lemon);
      }
    } else {
      // Geraniums.
      this.smooth.add(G.ball, frameAt(q, hint, top + s * 0.4, s * 1.1, s * 0.7, s * 1.1), COL.leaf);
      const bc = [C('#e8475a'), C('#f5a3c0'), C('#ffffff'), C('#ff8a3d')][Math.floor(hash(seed, 9) * 4)];
      for (let k = 0; k < 5; k++) {
        const p = q.clone().addScaledVector(hint.clone().normalize().applyAxisAngle(q, k * 1.3), (s * 0.7 * hash(seed, k, 2)) / RADIUS).normalize();
        this.flat.add(G.rock, frameAt(p, hint, top + s * 0.85, 0.07, 0.06, 0.07), bc);
      }
    }
    this.spots.push([q.clone(), s * 1.2]);
  }

  placeDoorProps() {
    for (const [i, dr] of (this.doorFeet || []).entries()) {
      if (dr.pier) continue;
      // Pots on both sides of the stair foot.
      for (const s of [-1, 1]) {
        if (hash(i, s + 3) < 0.25) continue;
        const q = dr.foot.clone().addScaledVector(dr.u, (s * 1.05) / RADIUS).addScaledVector(dr.n, -0.2 / RADIUS).normalize();
        if (this.free(q, 0.3, { path: 0.05, bld: -0.3 })) this.potPlant(q, i * 10 + s + 5, hash(i, 31) < 0.4);
      }
      // Barrels and a crate by some doors.
      if (hash(i, 37) < 0.6) {
        const s = hash(i, 38) < 0.5 ? -1 : 1;
        const base = dr.p.clone().normalize().addScaledVector(dr.u, (s * 1.9) / RADIUS).addScaledVector(dr.n, 0.75 / RADIUS).normalize();
        const items = 1 + Math.floor(hash(i, 39) * 3);
        for (let k = 0; k < items; k++) {
          const q = base.clone().addScaledVector(dr.u, (s * k * 0.75) / RADIUS).normalize();
          if (!this.free(q, 0.35, { path: 0.05, bld: -0.45 })) continue;
          const r = groundR(q);
          if (k === 2 || hash(i, k, 40) < 0.3) {
            const sz = 0.5 + hash(i, k) * 0.15;
            this.flat.add(G.box, frameAt(q, dr.u.clone().applyAxisAngle(q, hash(i, k, 41)), r - 0.03, sz, sz, sz), COL.wood);
            this.flat.add(G.box, frameAt(q, dr.u.clone().applyAxisAngle(q, hash(i, k, 41)), r + sz * 0.45, sz * 1.03, 0.08, sz * 1.03), COL.woodDark);
          } else {
            this.flat.add(G.cyl, frameAt(q, dr.u, r - 0.03, 0.3, 0.8, 0.3), COL.wood);
            for (const y of [0.15, 0.6]) this.flat.add(G.cyl, frameAt(q, dr.u, r + y, 0.315, 0.06, 0.315), COL.iron);
          }
          this.colliders.push({ kind: 'tree', p: q.clone().multiplyScalar(r), r: 0.4 });
          this.spots.push([q.clone(), 0.4]);
        }
      }
    }
  }

  // Lavender and potted plants along wall feet; bougainvillea on some walls.
  placeWallPlants() {
    for (const wf of this.buildings.wallFeet || []) {
      const h = hash(wf.id, 51);
      if (wf.len < 1.1) continue;
      const d0 = wf.p.clone().normalize();
      const out = (m) => d0.clone().addScaledVector(wf.n, m / RADIUS).normalize();
      if (h < 0.38) {
        // A row of lavender bushes.
        const n = Math.max(2, Math.round(wf.len / 0.55));
        for (let k = 0; k < n; k++) {
          const x = (k / (n - 1) - 0.5) * (wf.len - 0.5);
          const q = out(0.55 + hash(wf.id, k) * 0.15).addScaledVector(wf.u, x / RADIUS).normalize();
          if (!this.free(q, 0.25, { path: 0, bld: -0.7 })) continue;
          this.lavender(q, wf.id * 7 + k);
        }
      } else if (h < 0.58) {
        const q = out(0.5);
        if (this.free(q, 0.3, { path: 0, bld: -0.6 })) this.potPlant(q, wf.id, hash(wf.id, 53) < 0.4);
      } else if (h < 0.72) {
        // Bougainvillea climbing the wall.
        const base = wf.p.length();
        const up = d0;
        // Leafy mass first, then blossoms clustered on its outside.
        const n = 7;
        const reach = Math.min(1.3, wf.len * 0.35);
        for (let k = 0; k < n; k++) {
          const t = k / (n - 1);
          const x = (hash(wf.id, k, 1) - 0.5) * reach * (0.6 + t);
          const y = 0.3 + t * 1.45;
          const q = d0.clone().addScaledVector(wf.u, x / RADIUS).addScaledVector(wf.n, 0.2 / RADIUS).normalize();
          const s = 0.45 - t * 0.14;
          this.smooth.add(G.ball, frameAt(q, wf.u, base + y, s * 1.2, s, s * 0.55), COL.leafDark);
          for (let j = 0; j < 3; j++) {
            const qj = q.clone().addScaledVector(wf.u, ((hash(wf.id, k, j + 5) - 0.5) * s * 1.6) / RADIUS).addScaledVector(wf.n, (s * 0.35) / RADIUS).normalize();
            const sj = s * (0.42 + hash(wf.id, k, j + 9) * 0.2);
            this.smooth.add(G.ball, frameAt(qj, wf.u, base + y + (hash(wf.id, k, j + 13) - 0.5) * s, sj, sj * 0.9, sj * 0.6), j === 2 ? COL.bougain.clone().multiplyScalar(0.85) : COL.bougain);
          }
        }
        const q = out(0.3);
        this.flat.add(G.cyl5, frameAt(q, wf.u, base - 0.3, 0.05, 1.6, 0.05), COL.trunk);
        void up;
      }
    }
  }

  lavender(q, seed) {
    const r = groundR(q);
    const s = 0.24 + hash(seed, 1) * 0.1;
    const hint = new THREE.Vector3(1, hash(seed, 2), 0.3);
    this.smooth.add(G.ball, frameAt(q, hint, r + s * 0.4, s * 1.1, s * 0.8, s * 1.1), COL.lavLeaf);
    for (let k = 0; k < 6; k++) {
      const p = q.clone().addScaledVector(hint.clone().normalize().applyAxisAngle(q, k * 1.05), (s * 0.6) / RADIUS).normalize();
      this.flat.add(G.cone, frameAt(p, hint, r + s * 0.8, 0.06, 0.32 + hash(seed, k) * 0.12, 0.06), COL.lavender);
    }
    this.spots.push([q.clone(), s]);
  }

  lamp(q, toward) {
    const r = groundR(q);
    const H = 2.6;
    this.flat.add(G.cyl, frameAt(q, toward, r - 0.1, 0.12, 0.35, 0.12), COL.iron);
    this.flat.add(G.cyl, frameAt(q, toward, r, 0.05, H, 0.05), COL.iron);
    // Arm and lantern hanging toward the path.
    const arm = q.clone().addScaledVector(toward, 0.25 / RADIUS).normalize();
    this.flat.add(G.box, frameAt(arm, toward, r + H - 0.05, 0.5, 0.05, 0.05), COL.iron);
    const lq = q.clone().addScaledVector(toward, 0.45 / RADIUS).normalize();
    this.flat.add(G.box, frameAt(lq, toward, r + H - 0.2, 0.22, 0.05, 0.22), COL.iron);
    this.lamps.add(G.box, frameAt(lq, toward, r + H - 0.47, 0.16, 0.27, 0.16), C('#ffffff'));
    this.flat.add(G.cone, frameAt(lq, toward, r + H - 0.2, 0.17, 0.16, 0.17), COL.iron);
    this.flat.add(G.box, frameAt(lq, toward, r + H - 0.51, 0.2, 0.04, 0.2), COL.iron);
    this.colliders.push({ kind: 'tree', p: q.clone().multiplyScalar(r), r: 0.18 });
    this.spots.push([q.clone(), 0.4]);
  }

  garden(q, dir, seed) {
    const r = groundR(q);
    const W = 3.0, L = 2.2;
    const ax = dir.clone().addScaledVector(q, -dir.dot(q)).normalize();
    const az = ax.clone().cross(q);
    this.flat.add(G.box, frameAt(q, ax, r - 0.25, L, 0.42, W), COL.soil);
    // Stone edging.
    const edge = (x, z, sx, sz) => {
      const p = q.clone().addScaledVector(ax, x / RADIUS).addScaledVector(az, z / RADIUS).normalize();
      this.flat.add(G.box, frameAt(p, ax, groundR(p) - 0.2, sx, 0.5, sz), COL.stoneB);
    };
    edge(L / 2 + 0.12, 0, 0.22, W + 0.46);
    edge(-L / 2 - 0.12, 0, 0.22, W + 0.46);
    edge(0, W / 2 + 0.12, L, 0.22);
    edge(0, -W / 2 - 0.12, L, 0.22);
    const kinds = [COL.cabbage, COL.tomato, COL.lavender];
    for (let row = 0; row < 3; row++) {
      const x = (row - 1) * 0.65;
      const kind = kinds[Math.floor(hash(seed, row, 1) * 3)];
      for (let k = 0; k < 5; k++) {
        const z = (k - 2) * 0.58;
        const p = q.clone().addScaledVector(ax, x / RADIUS).addScaledVector(az, z / RADIUS).normalize();
        const rr = r + 0.17;
        if (kind === COL.cabbage) this.smooth.add(G.ball, frameAt(p, ax, rr + 0.1, 0.2, 0.16, 0.2), COL.cabbage);
        else if (kind === COL.tomato) {
          this.flat.add(G.cyl5, frameAt(p, ax, rr, 0.025, 0.75, 0.025), COL.trunk);
          this.smooth.add(G.ball, frameAt(p, ax, rr + 0.45, 0.2, 0.32, 0.2), COL.leaf);
          for (let j = 0; j < 3; j++) {
            const pj = p.clone().addScaledVector(az, ((j - 1) * 0.14) / RADIUS).addScaledVector(ax, 0.16 / RADIUS).normalize();
            this.smooth.add(G.ball, frameAt(pj, ax, rr + 0.3 + j * 0.12, 0.06, 0.06, 0.06), COL.tomato);
          }
        } else this.lavender(p, seed * 31 + row * 5 + k);
      }
    }
    this.colliders.push({ kind: 'tree', p: q.clone().multiplyScalar(r), r: 1.0 });
    this.spots.push([q.clone(), 2.2]);
  }

  cypress(q, seed) {
    const r = groundR(q);
    const H = 5 + hash(seed, 1) * 3.5;
    const hint = new THREE.Vector3(hash(seed, 2), 1, 0.2);
    this.flat.add(G.cyl5, frameAt(q, hint, r - 0.2, 0.14, 1.0, 0.14), COL.trunk);
    // Stacked blobs, narrowing to a point.
    for (let k = 0; k < 5; k++) {
      const t = k / 5;
      const w = 0.75 * (1 - t * 0.75) * (0.9 + hash(seed, k) * 0.2);
      this.smooth.add(G.ball, frameAt(q, hint, r + 0.6 + t * H * 0.85 + w * 0.8, w, H * 0.2, w), k % 2 ? COL.cypress : COL.cypress.clone().multiplyScalar(1.12));
    }
    this.flat.add(G.cone, frameAt(q, hint, r + 0.6 + H * 0.82, 0.3, H * 0.28, 0.3), COL.cypress);
    this.colliders.push({ kind: 'tree', p: q.clone().multiplyScalar(r), r: 0.35 });
    this.spots.push([q.clone(), 0.9]);
  }

  olive(q, seed, fruit = false) {
    const r = groundR(q);
    const hint = new THREE.Vector3(1, hash(seed, 2) * 2, hash(seed, 3));
    const lean = hint.clone().addScaledVector(q, -hint.dot(q)).normalize();
    // Twisted trunk: two leaning pieces.
    const m1 = frameAt(q, lean, r - 0.1, 1, 1, 1).multiply(new THREE.Matrix4().makeRotationZ(0.25)).multiply(new THREE.Matrix4().makeScale(0.2, 1.5, 0.2));
    this.flat.add(G.cyl5, m1, COL.trunk);
    const top = q.clone().addScaledVector(lean, -0.35 / RADIUS).normalize();
    const m2 = frameAt(top, lean, r + 1.3, 1, 1, 1).multiply(new THREE.Matrix4().makeRotationZ(-0.35)).multiply(new THREE.Matrix4().makeScale(0.14, 1.0, 0.14));
    this.flat.add(G.cyl5, m2, COL.trunk);
    // Wide, flat, silvery crowns.
    for (let k = 0; k < 4; k++) {
      const off = lean.clone().applyAxisAngle(q, k * 1.7 + hash(seed, k)).multiplyScalar((0.5 + hash(seed, k, 1) * 0.6) / RADIUS);
      const p = top.clone().add(off).normalize();
      const s = 0.85 + hash(seed, k, 2) * 0.45;
      const h = r + 2.3 + hash(seed, k, 3) * 0.5;
      this.smooth.add(G.ball, frameAt(p, lean, h, s * 1.2, s * 0.55, s), fruit ? (k % 2 ? COL.leaf : COL.leafDark) : k % 2 ? COL.olive : COL.oliveDark);
      if (fruit)
        for (let j = 0; j < 4; j++) {
          const pj = p.clone().addScaledVector(lean.clone().applyAxisAngle(q, j * 1.6 + k), (s * 0.95) / RADIUS).normalize();
          this.smooth.add(G.ball, frameAt(pj, lean, h - s * 0.15, 0.09, 0.09, 0.09), COL.lemon.clone().lerp(C('#f08a2c'), 0.7));
        }
    }
    this.colliders.push({ kind: 'tree', p: q.clone().multiplyScalar(r), r: 0.3 });
    this.spots.push([q.clone(), 1.6]);
  }

  // --- Life ------------------------------------------------------------------
  buildSmoke() {
    const tops = this.buildings.chimneys || [];
    const PER = 8;
    const mesh = new THREE.InstancedMesh(G.ball, this.mats.puff, Math.max(1, tops.length * PER));
    mesh.count = tops.length * PER;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    this.smoke = { mesh, tops, PER };
    this.group.add(mesh);
  }

  buildGulls() {
    // A body and two wings per gull; wings flap by turning about the body.
    const body = new THREE.ConeGeometry(0.12, 0.7, 5).rotateX(Math.PI / 2);
    const wing = new THREE.BufferGeometry();
    wing.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([0, 0, 0.18, 0, 0, -0.12, 0.95, 0, -0.18, 0, 0, 0.18, 0.95, 0, -0.18, 0.55, 0, 0.1], 3),
    );
    wing.computeVertexNormals();
    const N = 9;
    const mk = (g) => {
      const m = new THREE.InstancedMesh(g, this.mats.gull, N);
      m.castShadow = true;
      this.group.add(m);
      return m;
    };
    // Circle over the pier if there is one, else over the square.
    const c = (this.boat?.q || this.square || this.fireDir).clone();
    this.gulls = {
      body: mk(body),
      left: mk(wing),
      right: mk(wing.clone().scale(-1, 1, 1)),
      N,
      center: c,
      birds: Array.from({ length: N }, (_, i) => ({
        r: 10 + hash(i, 81) * 16,
        h: 20 + hash(i, 82) * 12,
        w: (0.18 + hash(i, 83) * 0.12) * (i % 3 === 0 ? -1 : 1),
        a: hash(i, 84) * Math.PI * 2,
        f: hash(i, 85) * 10,
      })),
    };
  }

  update(dt, windDir) {
    this.time += dt;
    this.fisher?.update(dt);
    this.seabirds?.update(dt, this.playerPos);
    // The bell rings for a few seconds every minute.
    if (this.bell) {
      const ph = this.time % 60;
      const amp = ph < 7 ? Math.sin((ph / 7) * Math.PI) * 0.6 : 0;
      this.bell.rotation.z = Math.sin(this.time * 3.2) * amp;
    }
    this.mats.flow.map.offset.y = (this.time * 1.4) % 1;
    const t = this.time;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    if (this.smoke) {
      const { mesh, tops, PER } = this.smoke;
      for (let i = 0; i < tops.length; i++) {
        const top = tops[i];
        const upv = top.clone().normalize();
        for (let k = 0; k < PER; k++) {
          const ph = (t * 0.12 + k / PER + hash(i, 91) * 0.5) % 1;
          p.copy(top)
            .addScaledVector(upv, ph * 4.5)
            .addScaledVector(windDir, ph * ph * 3.0);
          p.addScaledVector(windDir.clone().cross(upv), Math.sin(ph * 9 + k) * 0.2);
          const sc = (0.15 + ph * 0.45) * (1 - THREE.MathUtils.smoothstep(ph, 0.6, 1));
          s.setScalar(sc);
          q.identity();
          mesh.setMatrixAt(i * PER + k, m.compose(p, q, s));
        }
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
    if (this.gulls) {
      const G2 = this.gulls;
      const c = G2.center;
      _tmpA.set(0, 1, 0);
      if (Math.abs(c.y) > 0.9) _tmpA.set(1, 0, 0);
      const e1 = c.clone().cross(_tmpA).normalize();
      const e2 = c.clone().cross(e1);
      const base = groundR(c);
      const fwd = new THREE.Vector3(), upv = new THREE.Vector3(), rt = new THREE.Vector3();
      const basis = new THREE.Matrix4();
      const flapM = new THREE.Matrix4();
      for (let i = 0; i < G2.N; i++) {
        const b = G2.birds[i];
        const a = b.a + t * b.w;
        const dirv = c.clone().addScaledVector(e1, (Math.cos(a) * b.r) / RADIUS).addScaledVector(e2, (Math.sin(a) * b.r) / RADIUS).normalize();
        const alt = base + b.h + Math.sin(t * 0.5 + b.f) * 1.5;
        p.copy(dirv).multiplyScalar(Math.max(alt, RADIUS + SEA + 12));
        fwd.copy(e1).multiplyScalar(-Math.sin(a)).addScaledVector(e2, Math.cos(a)).multiplyScalar(Math.sign(b.w));
        upv.copy(dirv);
        fwd.addScaledVector(upv, -fwd.dot(upv)).normalize();
        rt.crossVectors(upv, fwd);
        // Bank into the turn.
        upv.applyAxisAngle(fwd, -0.35 * Math.sign(b.w));
        rt.crossVectors(upv, fwd);
        basis.makeBasis(rt, upv, fwd).setPosition(p);
        G2.body.setMatrixAt(i, basis);
        // Flap in bursts, glide in between.
        const burst = Math.sin(t * 0.7 + b.f) > 0.2 ? 1 : 0.15;
        const ang = Math.sin(t * 9 + b.f) * 0.55 * burst + 0.12;
        G2.left.setMatrixAt(i, m.copy(basis).multiply(flapM.makeRotationZ(ang)));
        G2.right.setMatrixAt(i, m.copy(basis).multiply(flapM.makeRotationZ(-ang)));
      }
      G2.body.instanceMatrix.needsUpdate = true;
      G2.left.instanceMatrix.needsUpdate = true;
      G2.right.instanceMatrix.needsUpdate = true;
    }
  }
}

const _tmpA = new THREE.Vector3();
