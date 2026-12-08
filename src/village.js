import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RADIUS, SEA, terrainHeight, meshSag, meshRadius } from './planet.js';

// Village life around the houses (temperate Mediterranean):
// - dirt paths from every door to the campfire, merging like desire lines;
// - a small paved square with a well where paths meet;
// - terracotta pots, lavender, climbing bougainvillea, barrels and crates;
// - dry-stone walls along some paths, lamp posts that glow at night;
// - cypress and olive trees, kitchen gardens, a wooden pier into the bay;
// - chimney smoke and gulls circling overhead.
// Everything comes from the buildings, so it follows the layout.

const C = (h) => new THREE.Color(h);
const COL = {
  pathA: C('#e2cb9a'),
  pathB: C('#cdae7b'),
  cobble: C('#b89c70'),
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

// Collects pieces into one merged mesh (position, normal, color).
class Batch {
  constructor() {
    this.geos = [];
  }
  add(geo, m, col) {
    const g = (geo.index ? geo.toNonIndexed() : geo.clone()).applyMatrix4(m);
    g.deleteAttribute('uv');
    const n = g.attributes.position.count;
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

// Min-heap for path search.
class Heap {
  constructor() {
    this.k = [];
    this.v = [];
  }
  get size() {
    return this.k.length;
  }
  push(key, val) {
    const k = this.k, v = this.v;
    let i = k.length;
    k.push(key);
    v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= k[i]) break;
      [k[p], k[i]] = [k[i], k[p]];
      [v[p], v[i]] = [v[i], v[p]];
      i = p;
    }
  }
  pop() {
    const k = this.k, v = this.v;
    const top = v[0];
    const lk = k.pop(), lv = v.pop();
    if (k.length) {
      k[0] = lk;
      v[0] = lv;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < k.length && k[l] < k[m]) m = l;
        if (r < k.length && k[r] < k[m]) m = r;
        if (m === i) break;
        [k[m], k[i]] = [k[i], k[m]];
        [v[m], v[i]] = [v[i], v[m]];
        i = m;
      }
    }
    return top;
  }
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
  constructor({ grid, buildings, fireDir, sunDir, terrain }) {
    TERRAIN = terrain;
    this.grid = grid;
    this.buildings = buildings;
    this.fireDir = fireDir.clone();
    this.group = new THREE.Group();
    this.colliders = [];
    this.mats = {
      flat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true }),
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
      cobble: new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true }),
      flow: new THREE.MeshStandardMaterial({ map: flowTexture(), roughness: 0.25, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
      pool: new THREE.MeshStandardMaterial({ color: '#58aed6', roughness: 0.2 }),
    };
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
    return true;
  }

  // --- Build ---------------------------------------------------------------
  rebuild() {
    for (const c of [...this.group.children]) {
      this.group.remove(c);
      c.geometry?.dispose();
    }
    this.colliders.length = 0;
    this.mask = new Map();
    this.spots = [];
    this.occ = this.buildings.occupiedCorners();
    this.flat = new Batch();
    this.smooth = new Batch();
    this.lamps = new Batch();
    this.pathPos = [];
    this.pathCol = [];
    this.pathNrm = [];

    const routes = this.buildPaths();
    this.drawPaths(routes);
    this.placeSquare(routes);
    this.placePiers();
    this.placeDoorProps();
    this.placeWallPlants();
    this.placeLampsAndWalls(routes);
    this.placeGardens();
    this.placeTrees();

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

  // Routes from each door to the campfire over the grid corners. Later
  // routes stop where they meet earlier ones, and walking on a path is
  // cheaper, so paths merge.
  buildPaths() {
    const g = this.grid;
    const pos = g.pos;
    const P = (v, o = new THREE.Vector3()) => g.point(v, o);
    const H = new Map();
    const hOf = (v) => {
      let h = H.get(v);
      if (h === undefined) {
        h = terrainHeight(P(v, _tmpA));
        H.set(v, h);
      }
      return h;
    };
    const nearB = new Set();
    for (const v of this.occ) for (const w of g.neighbors[v]) nearB.add(w);
    const fireV = g.find(this.fireDir);
    const net = new Set([fireV]);
    const edgeUse = new Map();
    const ek = (a, b) => (a < b ? a * 1e6 + b : b * 1e6 + a);
    const routes = [];
    const doors = this.buildings.doors
      .map((dr) => {
        // Foot of the door stairs.
        const D = dr.p.length();
        const d0 = dr.p.clone().normalize();
        const out = (dr.stairOut ?? 1) + 0.25;
        const foot = d0.clone().addScaledVector(dr.n, out / D).normalize();
        for (let x = 0; x < out; x += 0.45) this.spots.push([d0.clone().addScaledVector(dr.n, x / D).normalize(), 0.85]);
        // A pier only where the stairs end in water that gets deep ahead.
        const ahead = foot.clone().addScaledVector(dr.n, 7 / D).normalize();
        const pier = terrainHeight(foot) < SEA + 0.3 && terrainHeight(ahead) < SEA - 0.8;
        return { ...dr, foot, pier, dist: foot.distanceTo(this.fireDir) };
      })
      .sort((a, b) => a.dist - b.dist);
    this.doorFeet = doors;

    for (const dr of doors) {
      if (dr.pier) continue; // stairs into the bay: a pier instead
      let start = g.find(dr.foot);
      if (this.occ.has(start)) {
        let best = -1, bd = Infinity;
        for (const w of g.neighbors[start]) {
          if (this.occ.has(w)) continue;
          const dd = P(w).distanceTo(dr.foot);
          if (dd < bd) (bd = dd), (best = w);
        }
        if (best < 0) continue;
        start = best;
      }
      // Dijkstra until any network corner.
      const dist = new Map([[start, 0]]);
      const prev = new Map();
      const heap = new Heap();
      heap.push(0, start);
      let hit = -1, n = 0;
      while (heap.size && n < 9000) {
        const v = heap.pop();
        n++;
        if (net.has(v)) {
          hit = v;
          break;
        }
        const dv = dist.get(v);
        const hv = hOf(v);
        for (const w of g.neighbors[v]) {
          if (this.occ.has(w)) continue;
          const hw = hOf(w);
          if (hw < SEA + 0.5) continue;
          const len =
            Math.hypot(pos[v * 3] - pos[w * 3], pos[v * 3 + 1] - pos[w * 3 + 1], pos[v * 3 + 2] - pos[w * 3 + 2]) * RADIUS;
          const slope = Math.abs(hw - hv) / len;
          if (slope > 0.6) continue;
          let c = len * (1 + slope * 5) * (0.85 + hash(Math.min(v, w), Math.max(v, w)) * 0.3);
          if (nearB.has(w)) c *= 1.35;
          if (edgeUse.has(ek(v, w))) c *= 0.4;
          const nd = dv + c;
          if (nd < (dist.get(w) ?? Infinity)) {
            dist.set(w, nd);
            prev.set(w, v);
            heap.push(nd, w);
          }
        }
      }
      if (hit < 0) continue;
      const chain = [hit];
      while (chain[chain.length - 1] !== start) chain.push(prev.get(chain[chain.length - 1]));
      chain.reverse();
      for (let i = 0; i + 1 < chain.length; i++) {
        const k = ek(chain[i], chain[i + 1]);
        edgeUse.set(k, (edgeUse.get(k) || 0) + 1);
        net.add(chain[i]);
      }
      net.add(hit);
      routes.push({ door: dr, chain, pts: [dr.foot.clone(), ...chain.map((v) => P(v))], endsAtFire: hit === fireV });
    }
    this.edgeUse = edgeUse;
    this.ek = ek;
    // Junctions: corners where three or more route edges meet.
    const deg = new Map();
    for (const k of edgeUse.keys()) {
      const a = Math.floor(k / 1e6), b = k % 1e6;
      deg.set(a, (deg.get(a) || 0) + 1);
      deg.set(b, (deg.get(b) || 0) + 1);
    }
    this.junctions = [...deg].filter(([, n]) => n >= 3).map(([v]) => v);
    this.fireV = fireV;
    return routes;
  }

  drawPaths(routes) {
    const fireCos = Math.cos(1.9 / RADIUS);
    for (const [ri, rt] of routes.entries()) {
      // Smooth the corner chain (Chaikin), keep the ends.
      let pts = rt.pts;
      for (let it = 0; it < 3; it++) {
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
        const len = a.distanceTo(b);
        const n = Math.max(1, Math.ceil(len / step));
        for (let j = 0; j < n; j++) samp.push(a.clone().lerp(b, j / n).normalize());
      }
      samp.push(pts[pts.length - 1].clone());
      // Width from how many routes share the way.
      const use = (i) => {
        const v = rt.chain[Math.min(rt.chain.length - 1, Math.floor((i / samp.length) * rt.chain.length))];
        const w = rt.chain[Math.min(rt.chain.length - 1, Math.floor((i / samp.length) * rt.chain.length) + 1)];
        return this.edgeUse.get(this.ek(v, w)) || 1;
      };
      const tang = new THREE.Vector3();
      const side = new THREE.Vector3();
      const rows = [];
      for (let i = 0; i < samp.length; i++) {
        const d = samp[i];
        if (rt.endsAtFire && d.dot(this.fireDir) > fireCos) break;
        const a = samp[Math.max(0, i - 1)], b = samp[Math.min(samp.length - 1, i + 1)];
        tang.subVectors(b, a);
        side.crossVectors(tang, d).normalize();
        // Narrow at the door, wider where routes share the way.
        const t0 = Math.min(1, i / 6);
        const hw = (0.55 + 0.16 * Math.min(use(i) - 1, 3)) * (0.75 + 0.25 * t0) * (1 + 0.14 * Math.sin(i * 0.37 + ri * 2.1));
        const row = [];
        for (const f of [-1, -0.55, 0, 0.55, 1]) {
          const jag = Math.abs(f) === 1 ? (hash(ri, i, f + 2) - 0.5) * 0.22 : 0;
          const q = d.clone().addScaledVector(side, (f * (hw + jag)) / RADIUS).normalize();
          row.push(q);
        }
        rows.push(row);
        this.markMask(d, hw);
        // Stones along the edges.
        if (hash(ri, i, 7) < 0.07) {
          const s = hash(ri, i, 8) < 0.5 ? 1 : -1;
          const q = d.clone().addScaledVector(side, (s * (hw + 0.12)) / RADIUS).normalize();
          const sc = 0.1 + hash(ri, i, 9) * 0.14;
          this.flat.add(G.rock, frameAt(q, side, groundR(q) - sc * 0.3, sc * 1.3, sc * 0.7, sc), hash(ri, i, 10) < 0.5 ? COL.stone : COL.stoneB);
        }
      }
      this.ribbon(rows);
      rt.samples = samp;
    }
  }

  // Strip of quads between rows of ground points.
  ribbon(rows) {
    const vtx = (d) => {
      const r = groundR(d) + 0.03;
      this.pathPos.push(d.x * r, d.y * r, d.z * r);
      this.pathNrm.push(d.x, d.y, d.z);
      const c = this.groundColor(d.x * r, d.y * r, d.z * r);
      this.pathCol.push(c.r, c.g, c.b);
    };
    for (let i = 0; i + 1 < rows.length; i++) {
      const A = rows[i], B = rows[i + 1];
      for (let j = 0; j + 1 < A.length; j++) {
        vtx(A[j]);
        vtx(A[j + 1]);
        vtx(B[j + 1]);
        vtx(A[j]);
        vtx(B[j + 1]);
        vtx(B[j]);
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

  // A round cobbled square with a fountain at the busiest junction, and
  // stone water channels running from it down the streets.
  placeSquare(routes) {
    const g = this.grid;
    let best = -1, bs = -Infinity;
    for (const v of this.junctions) {
      const d = g.point(v, new THREE.Vector3());
      const fd = d.distanceTo(this.fireDir) * RADIUS;
      if (fd < 8) continue;
      if (this.inBuilding(d, 3.0)) continue;
      const s = -fd * 0.05 + hash(v) * 0.5;
      if (s > bs) (bs = s), (best = v);
    }
    if (best < 0) return;
    const c = g.point(best, new THREE.Vector3());
    const e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
    _tmpA.set(0, 1, 0);
    if (Math.abs(c.y) > 0.9) _tmpA.set(1, 0, 0);
    e1.crossVectors(c, _tmpA).normalize();
    e2.crossVectors(c, e1);
    const at = (a, r) => c.clone().addScaledVector(e1, (Math.cos(a) * r) / RADIUS).addScaledVector(e2, (Math.sin(a) * r) / RADIUS).normalize();
    const tangent = (a) => e1.clone().multiplyScalar(-Math.sin(a)).addScaledVector(e2, Math.cos(a));
    const R0 = 4.4, RINGS = 8, SEG = 36;
    const rimR = (k) => R0 * (1 + 0.06 * Math.sin(k * 2.3) + (hash(k, 3) - 0.5) * 0.06);
    const GROUT = C('#9c8f78');
    const vtx = (d) => {
      const r = groundR(d) + 0.035;
      this.pathPos.push(d.x * r, d.y * r, d.z * r);
      this.pathNrm.push(d.x, d.y, d.z);
      this.pathCol.push(GROUT.r, GROUT.g, GROUT.b);
    };
    const pt = (ri, k) => at((k / SEG) * Math.PI * 2, (ri / RINGS) * rimR(k % SEG));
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
    this.markMask(c, R0);
    this.square = c;
    const r = groundR(c);
    const BASIN = 1.85;

    // Channels: from the basin down the streets that leave the square
    // going downhill (at most two), along the middle of the path.
    const chans = [];
    for (const rt of routes) {
      const S = rt.samples || [];
      let i0 = -1;
      for (let i = 0; i < S.length; i++) if (S[i].distanceTo(c) * RADIUS < 0.8) i0 = i;
      if (i0 < 0) continue;
      for (const dir of [-1, 1]) {
        const line = [];
        for (let i = i0; i >= 0 && i < S.length; i += dir) {
          if (S[i].distanceTo(c) * RADIUS < BASIN - 0.05) continue;
          line.push(S[i]);
          if (line.length > 46) break;
        }
        // Stop short of the ends (door stairs, campfire).
        line.splice(Math.max(4, line.length - 5));
        if (line.length < 14) continue;
        const drop = terrainHeight(line[0]) - terrainHeight(line[line.length - 1]);
        const ang = Math.atan2(line[6].clone().sub(c).dot(e2), line[6].clone().sub(c).dot(e1));
        if (chans.some((ch) => Math.abs(Math.atan2(Math.sin(ch.ang - ang), Math.cos(ch.ang - ang))) < 0.6)) continue;
        chans.push({ line, drop, ang });
      }
    }
    chans.sort((x, y) => y.drop - x.drop);
    chans.length = Math.min(chans.length, 2);
    const flowPos = [], flowUv = [], flowN = [];
    const nearChannel = [];
    const side = new THREE.Vector3();
    for (const ch of chans) {
      const L = ch.line;
      let v = 0;
      const rows = [];
      for (let i = 0; i < L.length; i++) {
        const d = L[i];
        side.crossVectors(L[Math.min(L.length - 1, i + 1)].clone().sub(L[Math.max(0, i - 1)]), d).normalize();
        const gr = groundR(d);
        const p = (o, h) => {
          const q = d.clone().addScaledVector(side, o / RADIUS).normalize();
          return q.multiplyScalar(gr + h);
        };
        rows.push({ d, side: side.clone(), wl: p(-0.11, 0.05), wr: p(0.11, 0.05), v });
        if (i < 12) nearChannel.push(d);
        // Curb stones on both sides.
        if (i % 1 === 0)
          for (const sgn of [-1, 1]) {
            const q = d.clone().addScaledVector(side, (sgn * 0.17) / RADIUS).normalize();
            this.flat.add(G.box, frameAt(q, side.clone().cross(d), groundR(q) - 0.05, 0.12, 0.17, 0.36), hash(i, sgn + 2, 5) < 0.5 ? COL.stone : COL.stoneB);
          }
        if (i + 1 < L.length) v += L[i].distanceTo(L[i + 1]) * RADIUS * 0.8;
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
      // A little drain stone at the end.
      const e = L[L.length - 1];
      this.flat.add(G.box, frameAt(e, side, groundR(e) - 0.05, 0.5, 0.14, 0.3), COL.stoneB);
    }
    if (flowPos.length) {
      const fg = new THREE.BufferGeometry();
      fg.setAttribute('position', new THREE.Float32BufferAttribute(flowPos, 3));
      fg.setAttribute('normal', new THREE.Float32BufferAttribute(flowN, 3));
      fg.setAttribute('uv', new THREE.Float32BufferAttribute(flowUv, 2));
      const fm = new THREE.Mesh(fg, this.mats.flow);
      fm.receiveShadow = true;
      this.group.add(fm);
    }

    // Cobbles: small stone tops on a hex pattern, with gaps of grout.
    const cob = new THREE.CylinderGeometry(1, 0.85, 1, 6).translate(0, 0.5, 0);
    const SP = 0.3;
    const list = [];
    for (let iy = -16; iy <= 16; iy++)
      for (let ix = -16; ix <= 16; ix++) {
        const x = (ix + (iy & 1) * 0.5) * SP + (hash(ix, iy, 1) - 0.5) * 0.05;
        const y = iy * SP * 0.866 + (hash(ix, iy, 2) - 0.5) * 0.05;
        const rr = Math.hypot(x, y);
        const a = Math.atan2(y, x);
        const k = Math.round((((a / (Math.PI * 2)) % 1) + 1) % 1 * SEG) % SEG;
        if (rr > rimR(k) - 0.12 || rr < BASIN + 0.1) continue;
        const q = c.clone().addScaledVector(e1, x / RADIUS).addScaledVector(e2, y / RADIUS).normalize();
        let skip = false;
        for (const n of nearChannel) if (n.distanceTo(q) * RADIUS < 0.32) skip = true;
        if (!skip) list.push([q, ix, iy]);
      }
    const cm = new THREE.InstancedMesh(cob, this.mats.cobble, Math.max(1, list.length));
    const tone = [C('#d9ccb0'), C('#c9b996'), C('#e2d7c0'), C('#bcae90'), C('#cfc3a6')];
    const m = new THREE.Matrix4();
    for (const [j, [q, ix, iy]] of list.entries()) {
      const sz = 0.13 + hash(ix, iy, 3) * 0.02;
      const hint = e1.clone().applyAxisAngle(q, hash(ix, iy, 4) * 3);
      frameAt(q, hint, groundR(q) - 0.02, sz, 0.08 + hash(ix, iy, 5) * 0.025, sz, m);
      cm.setMatrixAt(j, m);
      cm.setColorAt(j, tone[Math.floor(hash(ix, iy, 6) * tone.length)]);
    }
    cm.count = list.length;
    cm.receiveShadow = true;
    this.group.add(cm);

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
    // Falling water: a jet from the top, and a curtain from the bowl edge.
    const jet = new THREE.CylinderGeometry(0.035, 0.06, 1, 6, 1, true).translate(0, 0.5, 0);
    const stream = new THREE.CylinderGeometry(0.035, 0.05, 1, 5, 1, true).translate(0, 0.5, 0);
    const pours = [[jet, frameAt(c, e1, r + 1.52, 1, 0.55, 1)]];
    for (let k = 0; k < 8; k++) pours.push([stream, frameAt(at((k / 8) * Math.PI * 2, 0.9), e1, r + 0.42, 1, 1.1, 1)]);
    for (const [geo, m2] of pours) {
      const w = new THREE.Mesh(geo, this.mats.flow);
      w.applyMatrix4(m2);
      this.group.add(w);
    }
    this.colliders.push({ kind: 'tree', p: c.clone().multiplyScalar(r), r: BASIN + 0.3 });
    this.spots.push([c.clone(), BASIN + 0.4]);
    // Benches facing the fountain, pots around the edge.
    for (const a of [0.8, 0.8 + Math.PI]) this.bench(at(a, 3.3), tangent(a));
    for (let k = 0; k < 6; k++) {
      const a = 2.2 + k * 0.95 + hash(k, 41) * 0.3;
      const q = at(a, R0 + 0.3);
      if (this.free(q, 0.4, { path: -0.2 })) this.potPlant(q, k + 50, k % 2 === 0);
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

  // Wooden pier out from doors whose stairs end in the water.
  placePiers() {
    for (const dr of this.doorFeet || []) {
      if (!dr.pier) continue;
      const n = dr.n.clone();
      const u = dr.u.clone();
      const len = 9;
      const deck = RADIUS + SEA + 0.45;
      for (let k = 0; k * 0.42 < len; k++) {
        const q = dr.foot.clone().addScaledVector(n, (-0.3 + k * 0.42) / RADIUS).normalize();
        const tone = hash(k, 77) < 0.5 ? COL.wood : COL.wood.clone().multiplyScalar(0.88);
        this.flat.add(G.box, frameAt(q, u, deck, 1.7, 0.08, 0.38), tone);
        if (k % 5 === 0)
          for (const s of [-0.8, 0.8]) {
            const p = q.clone().addScaledVector(u, s / RADIUS).normalize();
            const bot = Math.min(groundR(p), deck - 1) - 0.5;
            this.flat.add(G.cyl, frameAt(p, u, bot, 0.1, deck + 0.55 - bot, 0.1), COL.woodDark);
          }
        this.colliders.push({
          kind: 'slab',
          p: q.clone().multiplyScalar(deck + 0.08),
          u: u.clone(),
          n: n.clone(),
          hu: 0.85,
          hn: 0.22,
          top: deck + 0.08,
        });
      }
      // A little rowboat tied at the end.
      const bq = dr.foot.clone().addScaledVector(n, (len - 1.5) / RADIUS).addScaledVector(u, 1.7 / RADIUS).normalize();
      const br = RADIUS + SEA - 0.05;
      const m = frameAt(bq, n, br, 0.7, 0.42, 1.6).multiply(new THREE.Matrix4().makeScale(1, 1, 1));
      this.flat.add(G.pot, m.clone().multiply(new THREE.Matrix4().makeRotationX(Math.PI)).multiply(new THREE.Matrix4().makeTranslation(0, -1, 0)), C('#3f6fa6'));
      this.flat.add(G.box, frameAt(bq, u, br + 0.36, 1.2, 0.06, 0.3), COL.wood);
      this.boat = { q: bq, r: br };
    }
  }

  placeDoorProps() {
    for (const [i, dr] of (this.doorFeet || []).entries()) {
      if (dr.pier) continue;
      // Pots on both sides of the stair foot.
      for (const s of [-1, 1]) {
        if (hash(i, s + 3) < 0.25) continue;
        const q = dr.foot.clone().addScaledVector(dr.u, (s * 1.05) / RADIUS).addScaledVector(dr.n, -0.2 / RADIUS).normalize();
        if (this.free(q, 0.3, { path: -0.35, bld: -0.3 })) this.potPlant(q, i * 10 + s + 5, hash(i, 31) < 0.4);
      }
      // Barrels and a crate by some doors.
      if (hash(i, 37) < 0.6) {
        const s = hash(i, 38) < 0.5 ? -1 : 1;
        const base = dr.p.clone().normalize().addScaledVector(dr.u, (s * 1.9) / RADIUS).addScaledVector(dr.n, 0.75 / RADIUS).normalize();
        const items = 1 + Math.floor(hash(i, 39) * 3);
        for (let k = 0; k < items; k++) {
          const q = base.clone().addScaledVector(dr.u, (s * k * 0.75) / RADIUS).normalize();
          if (!this.free(q, 0.35, { path: -0.2, bld: -0.45 })) continue;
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

  // Lamp posts along the paths, and dry-stone walls beside some stretches.
  placeLampsAndWalls(routes) {
    const side = new THREE.Vector3();
    for (const [ri, rt] of routes.entries()) {
      const S = rt.samples || [];
      let lastLamp = -30;
      let wallLeft = 0;
      let wallSide = 1;
      for (let i = 6; i < S.length - 4; i++) {
        const d = S[i];
        const fd = d.distanceTo(this.fireDir) * RADIUS;
        if (fd < 4) continue;
        side.crossVectors(S[i + 1].clone().sub(S[i - 1]), d).normalize();
        // Lamps every ~15 m.
        if ((i - lastLamp) * 0.35 > 15 && hash(ri, i, 3) < 0.4) {
          const s = hash(ri, i, 4) < 0.5 ? 1 : -1;
          const q = d.clone().addScaledVector(side, (s * 1.25) / RADIUS).normalize();
          if (this.free(q, 0.3, { path: -0.9, bld: 0 }) && !this.onPath(q, 0.05)) {
            this.lamp(q, side.clone().multiplyScalar(-s));
            lastLamp = i;
          }
        }
        // Dry-stone wall: start a stretch now and then, away from doors.
        if (wallLeft <= 0 && i > 14 && hash(ri, i, 6) < 0.012) {
          wallLeft = 14 + Math.floor(hash(ri, i, 7) * 14);
          wallSide = hash(ri, i, 8) < 0.5 ? 1 : -1;
        }
        if (wallLeft > 0) {
          wallLeft--;
          const q = d.clone().addScaledVector(side, (wallSide * 1.45) / RADIUS).normalize();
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

  // Kitchen gardens near a few houses: a raised soil bed with rows.
  placeGardens() {
    let made = 0;
    for (const [i, dr] of (this.doorFeet || []).entries()) {
      if (made >= 4 || hash(i, 61) < 0.35) continue;
      for (let t = 0; t < 10; t++) {
        const a = hash(i, t, 62) * Math.PI * 2;
        const dist = 4.5 + hash(i, t, 63) * 5;
        const dir = dr.n.clone().applyAxisAngle(dr.foot, a);
        const q = dr.foot.clone().addScaledVector(dir, dist / RADIUS).normalize();
        if (!this.free(q, 2.4, { path: 0.3, bld: 0.6 })) continue;
        // Not too steep.
        const e = 1.6 / RADIUS;
        const hs = [[e, 0], [-e, 0], [0, e], [0, -e]].map(([x, y]) =>
          terrainHeight(q.clone().addScaledVector(dir, x).addScaledVector(dir.clone().cross(q), y).normalize()),
        );
        if (Math.max(...hs) - Math.min(...hs) > 0.9) continue;
        this.garden(q, dir, i);
        made++;
        break;
      }
    }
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

  // Cypress and olive trees around the village.
  placeTrees() {
    const centers = (this.doorFeet || []).map((d) => d.foot);
    if (this.square) centers.push(this.square);
    let n = 0;
    for (let t = 0; t < 400 && n < 34; t++) {
      const c = centers[Math.floor(hash(t, 71) * centers.length)];
      if (!c) break;
      const a = hash(t, 72) * Math.PI * 2;
      const dist = 5 + hash(t, 73) * 18;
      _tmpA.set(0, 1, 0);
      if (Math.abs(c.y) > 0.9) _tmpA.set(1, 0, 0);
      const e1 = c.clone().cross(_tmpA).normalize();
      const dir = e1.applyAxisAngle(c, a);
      const q = c.clone().addScaledVector(dir, dist / RADIUS).normalize();
      const cypress = hash(t, 74) < 0.55;
      if (terrainHeight(q) > 16) continue;
      if (!this.free(q, cypress ? 0.8 : 1.6, { path: 0.4, bld: 0.8, water: 0.8 })) continue;
      if (cypress) this.cypress(q, t);
      else this.olive(q, t);
      n++;
    }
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

  olive(q, seed) {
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
      this.smooth.add(G.ball, frameAt(p, lean, r + 2.3 + hash(seed, k, 3) * 0.5, s * 1.2, s * 0.55, s), k % 2 ? COL.olive : COL.oliveDark);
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
