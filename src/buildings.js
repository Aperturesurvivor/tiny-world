import * as THREE from 'three';
import { surfaceRadius } from './planet.js';
import { SEA_R } from './water.js';
const RADIUS_FALLBACK = 140;

// Blocks sit on grid corners, stacked in levels. Every shape comes from the
// neighbours (marching squares on the uneven grid):
// - a corner owns the quarter of each cell around it (corner, edge middle,
//   centre, edge middle);
// - a wall stands between a full quarter and an empty one;
// - roofs rise toward full corners and toward edges shared with a full
//   neighbour, so rows of blocks get one ridge and inner corners a valley;
// - connected blocks share one floor height (the highest ground under them),
//   with a stone base down to the ground.
export const LEVEL_H = 2.7;
const ROOF_H = 1.25;
const OVERHANG = 0.42;
const FILLET = 0.5; // corner rounding radius (m)
const FASCIA = 0.24; // roof edge thickness (m)
const MAX_LEVEL = 30;
const ARCH = LEVEL_H * 0.8; // how far an arch drops below its block
const AN = 5; // arch subdivisions

export const WALL_COLORS = ['#f6ead2', '#e8875a', '#f0c25e', '#a9cc8c', '#8ab9db', '#eca3a0', '#b7a3dc', '#f3f0e6'].map(
  (c) => new THREE.Color(c),
);
const ROOF_COLORS = ['#c8502e', '#3e6da8', '#2f8a6c', '#c8502e', '#3e6da8', '#2f8a6c', '#3e6da8', '#c8502e'].map(
  (c) => new THREE.Color(c),
);
const STONE = new THREE.Color('#a39a88');
const STONE_DARK = new THREE.Color('#6f675a');
const TRIM = new THREE.Color('#f3eee4');
const DOOR = new THREE.Color('#7a4a2c');

const key = (v, L) => v * 64 + L;
function hash(a, b = 0, c = 0) {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function toonRamp() {
  const n = 64;
  const data = new Uint8Array(n * 4);
  const ss = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1);
    const v = 0.46 + 0.3 * ss(0.22, 0.3, x) + 0.24 * ss(0.55, 0.63, x);
    data.set([v * 255, v * 255, v * 255, 255], i * 4);
  }
  const t = new THREE.DataTexture(data, n, 1);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

export class Buildings {
  constructor(grid) {
    this.grid = grid;
    this.blocks = new Map(); // key → colour index
    this.group = new THREE.Group();
    this.colliders = [];

    // Cel lighting: a few soft-edged bands of light instead of a smooth fade.
    const ramp = toonRamp();
    const wallMat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: ramp });
    const flatMat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: ramp });
    const roofMat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: ramp, side: THREE.DoubleSide });
    // Closed curved walls: cast shadows from back faces (no stripes).
    wallMat.shadowSide = THREE.BackSide;
    this.sunDir = { value: new THREE.Vector3(0, 1, 0) };
    const glassMat = (lit) => {
      const m = new THREE.MeshStandardMaterial({
        color: '#2c3a4a',
        roughness: 0.25,
        metalness: 0.2,
        emissive: lit ? new THREE.Color('#ffb15e') : new THREE.Color(0, 0, 0),
        emissiveIntensity: lit ? 2.2 : 0,
      });
      if (lit) {
        // Lit only where the sun is down.
        m.onBeforeCompile = (s) => {
          s.uniforms.uSunDir = this.sunDir;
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
        m.customProgramCacheKey = () => 'window-lit';
      }
      return m;
    };
    this.meshes = {
      smooth: new THREE.Mesh(new THREE.BufferGeometry(), wallMat),
      wall: new THREE.Mesh(new THREE.BufferGeometry(), flatMat),
      roof: new THREE.Mesh(new THREE.BufferGeometry(), roofMat),
      detail: new THREE.Mesh(new THREE.BufferGeometry(), flatMat),
      lit: new THREE.Mesh(new THREE.BufferGeometry(), glassMat(true)),
      dark: new THREE.Mesh(new THREE.BufferGeometry(), glassMat(false)),
    };
    for (const m of Object.values(this.meshes)) {
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
      this.group.add(m);
    }
    this.meshes.lit.castShadow = false;
    this.meshes.dark.castShadow = false;
    // For picking: one entry per triangle of wall + roof meshes.
    this.pick = { wall: [], roof: [], smooth: [] };
  }

  has(v, L) {
    return this.blocks.has(key(v, L));
  }
  add(v, L, color) {
    if (L < 0 || L >= MAX_LEVEL || v < 0) return false;
    if (this.has(v, L)) return false;
    this.blocks.set(key(v, L), color);
    return true;
  }
  remove(v, L) {
    return this.blocks.delete(key(v, L));
  }
  list() {
    return [...this.blocks].map(([k, c]) => [Math.floor(k / 64), k % 64, c]);
  }
  load(list) {
    this.blocks.clear();
    for (const [v, L, c] of list) if (v >= 0 && v < this.grid.count) this.blocks.set(key(v, L), c);
  }
  // Floor radius of a block's cluster (connected blocks share one height).
  floorOf(v, L) {
    return this.datum?.get(key(v, L));
  }
  occupiedCorners() {
    const s = new Set();
    for (const k of this.blocks.keys()) s.add(Math.floor(k / 64));
    return s;
  }

  rebuild() {
    const g = this.grid;
    const P = (v) => g.point(v, new THREE.Vector3());
    const ground = (d) => Math.max(surfaceRadius(d), SEA_R + 0.3);

    // Clusters of connected blocks → floor height and stone base depth.
    this.datum = new Map();
    this.upOf = new Map();
    const base = new Map();
    const seen = new Set();
    const clusterOf = new Map();
    let clusterId = 0;
    for (const k0 of this.blocks.keys()) {
      if (seen.has(k0)) continue;
      const stack = [k0];
      seen.add(k0);
      const members = [];
      while (stack.length) {
        const k = stack.pop();
        members.push(k);
        const v = Math.floor(k / 64), L = k % 64;
        const next = [key(v, L + 1), L > 0 ? key(v, L - 1) : -1];
        for (const w of g.neighbors[v]) next.push(key(w, L));
        for (const n of next) {
          if (n >= 0 && this.blocks.has(n) && !seen.has(n)) {
            seen.add(n);
            stack.push(n);
          }
        }
      }
      let hi = -Infinity;
      let lo = Infinity;
      const d = new THREE.Vector3();
      for (const k of members) {
        const v = Math.floor(k / 64);
        for (const qi of g.vertQuads[v]) {
          const q = qi >> 2;
          for (let i = 0; i < 4; i++) {
            d.copy(P(v)).add(P(g.quads[q * 4 + i])).normalize();
            hi = Math.max(hi, ground(d));
            lo = Math.min(lo, surfaceRadius(d));
          }
        }
        hi = Math.max(hi, ground(P(v)));
      }
      // One up direction per cluster: walls stay parallel, so tall towers do
      // not fan out with the planet's curve.
      const upv = new THREE.Vector3();
      for (const k of members) upv.add(P(Math.floor(k / 64)));
      upv.normalize();
      for (const k of members) {
        this.upOf.set(k, upv);
        this.datum.set(k, hi + 0.12);
        base.set(k, lo - 0.6);
        clusterOf.set(k, clusterId);
      }
      clusterId++;
    }

    const out = {
      wall: { pos: [], col: [], pick: [] },
      smooth: { pos: [], col: [], nrm: [], pick: [] },
      roof: { pos: [], col: [], pick: [] },
      detail: { pos: [], col: [] },
      lit: { pos: [] },
      dark: { pos: [] },
    };
    const tri = (o, a, b, c, col, pick) => {
      o.pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      if (o.col) {
        const cols = Array.isArray(col) ? col : [col, col, col];
        for (const k of cols) o.col.push(k.r, k.g, k.b);
      }
      if (o.pick) o.pick.push(pick);
    };
    const quad = (o, a, b, c, d, col, pick) => {
      // col: one colour or [ca, cb, cc, cd]
      const cs = Array.isArray(col) ? col : [col, col, col, col];
      tri(o, a, b, c, [cs[0], cs[1], cs[2]], pick);
      tri(o, a, c, d, [cs[0], cs[2], cs[3]], pick);
    };

    const center = (q) => {
      const c = new THREE.Vector3();
      for (let i = 0; i < 4; i++) c.add(P(g.quads[q * 4 + i]));
      return c.normalize();
    };
    const mid = (a, b) => P(a).add(P(b)).normalize();
    // Point above a footprint direction: on the floor sphere, then straight
    // up along the cluster's up direction.
    const cur = { D: RADIUS_FALLBACK, up: new THREE.Vector3(0, 1, 0) };
    const setCur = (k) => {
      cur.D = this.datum.get(k);
      cur.up = this.upOf.get(k);
    };
    const at = (dir, r) => dir.clone().multiplyScalar(cur.D).addScaledVector(cur.up, r - cur.D);
    // Move a point along up to the height r (in floor-sphere terms).
    // p = dir*D + up*(r' - D): keep the part across up, rebuild the part
    // along up for height r.
    const liftTo = (p, r) => {
      const base = p.clone().addScaledVector(cur.up, -p.dot(cur.up));
      const along = Math.sqrt(Math.max(0, cur.D * cur.D - base.lengthSq()));
      return base.addScaledVector(cur.up, along + r - cur.D);
    };
    const groundAt = (p) => Math.max(surfaceRadius(tmp2.copy(p).normalize()), SEA_R - 0.6);
    const tmp2 = new THREE.Vector3();
    const supported = (x, L) => L > 0 && this.has(x, L - 1) && this.has(x, L);
    // Underside of a block with nothing below: a vault that drops toward
    // neighbours standing on something (round arch between towers).
    const vault = (v, L, q, i) => {
      const corners = [0, 1, 2, 3].map((j) => g.quads[q * 4 + j]);
      const wn = corners[(i + 1) % 4];
      const wp = corners[(i + 3) % 4];
      const fA = supported(wn, L) ? 1 : 0;
      const fB = supported(wp, L) ? 1 : 0;
      const fC = corners.some((x) => x !== v && supported(x, L)) ? 1 : 0;
      const pv = P(v), mA = mid(v, wn), c = center(q), mB = mid(wp, v);
      const r0 = this.datum.get(key(v, L)) + L * LEVEL_H;
      return (s, t) => {
        const a = (1 - s) * (1 - t), b = s * (1 - t), cc = s * t, d = (1 - s) * t;
        const dir = new THREE.Vector3()
          .addScaledVector(pv, a)
          .addScaledVector(mA, b)
          .addScaledVector(c, cc)
          .addScaledVector(mB, d)
          .normalize();
        const f = Math.min(1, fA * b + fC * cc + fB * d);
        return at(dir, r0 - ARCH * (1 - Math.sqrt(Math.max(0, 1 - f * f))));
      };
    };

    // Door: one per cluster, on a ground-level wall.
    const doorFor = new Map(); // cluster → best wall id
    const doorScore = new Map();
    const wallId = (v, q, side) => v * 1e5 + q * 2 + side;

    // First pass: collect walls so doors can be chosen.
    const walls = [];
    for (const [k, color] of this.blocks) {
      const v = Math.floor(k / 64), L = k % 64;
      for (const qi of g.vertQuads[v]) {
        const q = qi >> 2, i = qi & 3;
        const wn = g.quads[q * 4 + ((i + 1) % 4)];
        const wp = g.quads[q * 4 + ((i + 3) % 4)];
        const c = center(q);
        const mk = (x, y) => 'm' + Math.min(x, y) + '_' + Math.max(x, y);
        if (!this.has(wn, L))
          walls.push({ k, v, L, q, i, side: 0, color, a: mid(v, wn), b: c, ak: mk(v, wn), bk: 'c' + q, to: wn, id: wallId(v, q, 0) });
        if (!this.has(wp, L))
          walls.push({ k, v, L, q, i, side: 1, color, a: c, b: mid(wp, v), ak: 'c' + q, bk: mk(wp, v), to: wp, id: wallId(v, q, 1) });
      }
    }
    for (const w of walls) {
      if (w.L !== 0) continue;
      const cl = clusterOf.get(w.k);
      // Prefer a door close to the ground in front of it.
      const D = this.datum.get(w.k);
      const cdir = w.a.clone().add(w.b).normalize();
      tmp2.subVectors(P(w.to), P(w.v));
      tmp2.addScaledVector(cdir, -tmp2.dot(cdir)).normalize();
      const front = cdir.clone().addScaledVector(tmp2, 1.6 / D).normalize();
      const drop = D - Math.max(surfaceRadius(front), SEA_R - 0.6);
      const s = hash(w.id, 7) + Math.max(0, drop) * 0.35 + (w.a.distanceTo(w.b) * D < 1.2 ? 9 : 0);
      if (!doorScore.has(cl) || s < doorScore.get(cl)) {
        doorScore.set(cl, s);
        doorFor.set(cl, w.id);
      }
    }

    const up = new THREE.Vector3();
    const u = new THREE.Vector3();
    const nrm = new THREE.Vector3();
    const tmp = new THREE.Vector3();
    // A flat rectangle on a wall: centre point on the wall line at radius r,
    // width w, height h, pushed out by off.
    const panel = (o, cdir, r, w, h, off, col) => {
      const p = at(cdir, r).addScaledVector(nrm, off);
      const a = p.clone().addScaledVector(u, -w / 2);
      const b = p.clone().addScaledVector(u, w / 2);
      const c = b.clone().addScaledVector(up, h);
      const d = a.clone().addScaledVector(up, h);
      quad(o, a, b, c, d, col);
    };
    // A small box sticking out of the wall (sills, steps).
    const ledge = (o, cdir, r, w, depth, thick, col) => {
      const p = at(cdir, r);
      const a = p.clone().addScaledVector(u, -w / 2);
      const b = p.clone().addScaledVector(u, w / 2);
      const a2 = a.clone().addScaledVector(nrm, depth);
      const b2 = b.clone().addScaledVector(nrm, depth);
      const lift = (x) => x.clone().addScaledVector(up, thick);
      quad(o, lift(a), lift(a2), lift(b2), lift(b), col); // top
      quad(o, a2, b2, lift(b2), lift(a2), col); // front
      quad(o, a, a2, lift(a2), lift(a), col);
      quad(o, b2, b, lift(b), lift(b2), col);
    };

    // Door stairs: a landing, then steps out from the wall down to the
    // ground (or into the water). Each step is walkable.
    this.colliders.length = 0;
    const box = (x0, x1, d0, d1, cdir, top, col) => {
      const pt = (x, d, r) => at(cdir, r).addScaledVector(u, x).addScaledVector(nrm, d);
      let bot = Infinity;
      for (const [x, d] of [[x0, d0], [x1, d0], [x0, d1], [x1, d1]]) bot = Math.min(bot, groundAt(pt(x, d, top)));
      bot -= 0.4;
      const a = (r) => pt(x0, d0, r), a2 = (r) => pt(x0, d1, r), b2 = (r) => pt(x1, d1, r), b = (r) => pt(x1, d0, r);
      const topCol = col.clone().multiplyScalar(1.08);
      quad(out.detail, a(top), a2(top), b2(top), b(top), topCol);
      quad(out.detail, a2(bot), b2(bot), b2(top), a2(top), col);
      quad(out.detail, a(bot), a2(bot), a2(top), a(top), col);
      quad(out.detail, b2(bot), b(bot), b(top), b2(top), col);
      this.colliders.push({
        kind: 'slab',
        p: pt((x0 + x1) / 2, (d0 + d1) / 2, top),
        u: u.clone(),
        n: nrm.clone(),
        hu: (x1 - x0) / 2,
        hn: (d1 - d0) / 2,
        top: pt((x0 + x1) / 2, (d0 + d1) / 2, top).length(),
      });
      return bot + 0.4;
    };
    const stairs = (cdir, r0) => {
      const hw = 0.7;
      const LAND = 1.0, RISE = 0.2, RUN = 0.34;
      const g0 = box(-hw, hw, 0, LAND, cdir, r0, STONE);
      if (r0 - g0 < 0.12) return;
      for (let k = 1; k <= 30; k++) {
        const top = r0 - k * RISE;
        const d0 = LAND + (k - 1) * RUN;
        const gr = groundAt(at(cdir, top).addScaledVector(nrm, d0 + RUN / 2));
        if (top < gr - 0.05) break;
        box(-hw, hw, d0, d0 + RUN, cdir, top, STONE);
        if (top - gr < RISE) break;
      }
    };

    // Orient every wall so it runs with the outside on its right; then chain
    // walls of one cluster and level into loops.
    for (const w of walls) {
      setCur(w.k);
      const upv = cur.up;
      u.subVectors(w.b, w.a);
      u.addScaledVector(upv, -u.dot(upv));
      nrm.crossVectors(u, upv);
      tmp.subVectors(P(w.to), P(w.v));
      w.flip = nrm.dot(tmp) < 0;
      w.A = w.flip ? w.b : w.a;
      w.B = w.flip ? w.a : w.b;
      w.Ak = w.flip ? w.bk : w.ak;
      w.Bk = w.flip ? w.ak : w.bk;
    }
    const groups = new Map();
    for (const w of walls) {
      const gk = clusterOf.get(w.k) * 64 + w.L;
      if (!groups.has(gk)) groups.set(gk, []);
      groups.get(gk).push(w);
    }
    const loops = [];
    for (const list of groups.values()) {
      const starts = new Map();
      for (const w of list) {
        if (!starts.has(w.Ak)) starts.set(w.Ak, []);
        starts.get(w.Ak).push(w);
      }
      const used = new Set();
      for (const w0 of list) {
        if (used.has(w0)) continue;
        const loop = [];
        let w = w0;
        while (w && !used.has(w)) {
          used.add(w);
          loop.push(w);
          const nx = starts.get(w.Bk) || [];
          w = nx.find((x) => !used.has(x)) || null;
        }
        // Points where two loops touch (diagonal blocks) stay sharp.
        loop.pinch = loop.map((x) => (starts.get(x.Ak) || []).length > 1);
        const closed = loop.length > 2 && loop[loop.length - 1].Bk === loop[0].Ak;
        loops.push({ walls: loop, closed });
      }
    }

    // Rounded outline of a loop at the floor sphere: corners become short
    // curves. Returns [{p, w}] with p a 3D point (radius D) and w its wall.
    const roundLoop = (lp) => {
      const ws = lp.walls;
      const D = cur.D;
      const pts = ws.map((w) => w.A.clone().multiplyScalar(D));
      if (!lp.closed) pts.push(ws[ws.length - 1].B.clone().multiplyScalar(D));
      const n = pts.length;
      const out = [];
      const din = new THREE.Vector3(), dout = new THREE.Vector3();
      for (let i = 0; i < n; i++) {
        const w = ws[Math.min(i, ws.length - 1)];
        const wPrev = ws[(i + ws.length - 1) % ws.length];
        const open = !lp.closed && (i === 0 || i === n - 1);
        if (open || ws.pinch?.[i]) {
          out.push({ p: pts[i], w });
          continue;
        }
        const Q = pts[i], Pp = pts[(i + n - 1) % n], Pn = pts[(i + 1) % n];
        din.subVectors(Q, Pp);
        dout.subVectors(Pn, Q);
        const lin = din.length(), lout = dout.length();
        din.normalize();
        dout.normalize();
        const ang = Math.acos(THREE.MathUtils.clamp(din.dot(dout), -1, 1));
        if (ang < 0.2) {
          out.push({ p: Q, w });
          continue;
        }
        const t = Math.min(FILLET * Math.tan(ang / 2), 0.32 * lin, 0.32 * lout);
        const S = Q.clone().addScaledVector(din, -t);
        const E = Q.clone().addScaledVector(dout, t);
        const K = 4;
        for (let k = 0; k <= K; k++) {
          const a = k / K;
          const p = S.clone()
            .multiplyScalar((1 - a) * (1 - a))
            .addScaledVector(Q, 2 * a * (1 - a))
            .addScaledVector(E, a * a);
          out.push({ p, w: k < K / 2 ? wPrev : w });
        }
      }
      return out;
    };
    // Extrude a rounded outline between two heights with smooth normals.
    // Flat ring facing up between two offsets (tops of bases and bands).
    const cap = (ring, closed, r, offIn, offOut, col, pickFn) => {
      const n = ring.length;
      const norms = ringNormals(ring, closed);
      const pt = (i, off) => at(ring[i].p.clone().normalize(), r).addScaledVector(norms[i], off);
      const last = closed ? n : n - 1;
      for (let i = 0; i < last; i++) {
        const j = (i + 1) % n;
        quad(out.wall, pt(i, offIn), pt(i, offOut), pt(j, offOut), pt(j, offIn), col, pickFn(ring[i].w));
      }
    };
    const ringNormals = (ring, closed) => {
      const n = ring.length;
      const norms = [];
      const e = new THREE.Vector3();
      for (let i = 0; i < n; i++) {
        const nn = new THREE.Vector3();
        for (const j of [i - 1, i]) {
          if (!closed && (j < 0 || j >= n - 1)) continue;
          const a = ring[(j + n) % n].p, b = ring[(j + 1) % n].p;
          e.subVectors(b, a);
          nn.add(e.clone().cross(cur.up).normalize());
        }
        norms.push(nn.normalize());
      }
      return norms;
    };
    const extrude = (ring, closed, rA, rB, colA, colB, off, pickFn) => {
      const n = ring.length;
      const norms = [];
      const e = new THREE.Vector3();
      for (let i = 0; i < n; i++) {
        const nn = new THREE.Vector3();
        for (const j of [i - 1, i]) {
          if (!closed && (j < 0 || j >= n - 1)) continue;
          const a = ring[(j + n) % n].p, b = ring[(j + 1) % n].p;
          e.subVectors(b, a);
          nn.add(e.clone().cross(cur.up).normalize());
        }
        norms.push(nn.normalize());
      }
      const pt = (i, r) => {
        const d = ring[i].p.clone().normalize();
        return at(d, r).addScaledVector(norms[i], off);
      };
      const last = closed ? n : n - 1;
      for (let i = 0; i < last; i++) {
        const j = (i + 1) % n;
        const w = ring[i].w;
        const cA = typeof colA === 'function' ? colA(w) : colA;
        const cB = typeof colB === 'function' ? colB(w) : colB;
        const quadPts = [pt(i, rA), pt(j, rA), pt(j, rB), pt(i, rB)];
        const qn = [norms[i], norms[j], norms[j], norms[i]];
        const qc = [cA, cA, cB, cB];
        const pick = pickFn(w);
        for (const [x, y, z] of [
          [0, 1, 2],
          [0, 2, 3],
        ]) {
          for (const k of [x, y, z]) {
            const q = quadPts[k];
            out.smooth.pos.push(q.x, q.y, q.z);
            out.smooth.nrm.push(qn[k].x, qn[k].y, qn[k].z);
            out.smooth.col.push(qc[k].r, qc[k].g, qc[k].b);
          }
          out.smooth.pick.push(pick);
        }
      }
    };
    for (const lp of loops) {
      const w0 = lp.walls[0];
      setCur(w0.k);
      const D = this.datum.get(w0.k);
      const L = w0.L;
      const r0 = D + L * LEVEL_H;
      const r1 = r0 + LEVEL_H;
      const ring = roundLoop(lp);
      const wc = (w) => WALL_COLORS[w.color % WALL_COLORS.length];
      const foot = (w) => (L === 0 ? wc(w).clone().multiplyScalar(0.84) : wc(w));
      extrude(ring, lp.closed, r0, r1, foot, wc, 0, (w) => ({ v: w.v, L, add: [w.to, L] }));
      if (L > 0) {
        // A rounded trim band at the floor line.
        const pk = (w) => ({ v: w.v, L, add: [w.to, L] });
        extrude(ring, lp.closed, r0 - 0.16, r0 + 0.02, TRIM, TRIM, 0.05, pk);
        cap(ring, lp.closed, r0 + 0.02, 0, 0.05, TRIM, pk);
      } else {
        // Stone base, a little proud of the wall.
        const b0 = base.get(w0.k);
        extrude(ring, lp.closed, b0, r0 + 0.1, STONE_DARK, STONE, 0.08, (w) => ({ v: w.v, L: 0, add: [w.to, 0] }));
        cap(ring, lp.closed, r0 + 0.1, 0, 0.08, STONE, (w) => ({ v: w.v, L: 0, add: [w.to, 0] }));
      }
    }

    for (const w of walls) {
      setCur(w.k);
      const D = this.datum.get(w.k);
      const r0 = D + w.L * LEVEL_H;
      const r1 = r0 + LEVEL_H;
      const col = WALL_COLORS[w.color % WALL_COLORS.length];
      const roofCol = ROOF_COLORS[w.color % ROOF_COLORS.length];
      // Outward normal points from the block toward the empty neighbour.
      const cdir = w.a.clone().add(w.b).normalize();
      up.copy(cur.up);
      u.subVectors(w.b, w.a);
      u.addScaledVector(up, -u.dot(up)).normalize();
      nrm.crossVectors(u, up);
      tmp.subVectors(P(w.to), P(w.v));
      let A = w.a, B = w.b;
      if (nrm.dot(tmp) < 0) {
        nrm.negate();
        u.negate();
        [A, B] = [B, A];
      }
      const len = A.distanceTo(B) * D;
      const swapped = A !== w.a;
      // Below a block with nothing under it, the wall follows the arch.
      if (w.L > 0 && !this.has(w.v, w.L - 1)) {
        const f = vault(w.v, w.L, w.q, w.i);
        const edge = [];
        for (let k = 0; k <= AN; k++) {
          const x = k / AN;
          edge.push(w.side === 0 ? f(1, x) : f(1 - x, 1));
        }
        if (swapped) edge.reverse();
        const dark = col.clone().multiplyScalar(0.9);
        for (let k = 0; k < AN; k++) {
          const e0 = edge[k], e1 = edge[k + 1];
          quad(out.wall, e0, e1, liftTo(e1, r0), liftTo(e0, r0), dark, { v: w.v, L: w.L, add: [w.to, w.L] });
        }
      }

      const isDoor = w.L === 0 && doorFor.get(clusterOf.get(w.k)) === w.id;
      if (isDoor && len > 1.1) {
        panel(out.detail, cdir, r0, 1.06, 2.12, 0.02, TRIM);
        panel(out.detail, cdir, r0, 0.86, 1.98, 0.04, DOOR);
        stairs(cdir, r0);
        // Small lamp over the door.
        panel(out.lit, cdir, r0 + 2.3, 0.18, 0.22, 0.09, null);
      } else if (len > 1.0 && hash(w.id, w.L, 3) < 0.78) {
        const wy = r0 + (w.L === 0 ? 0.95 : 0.85);
        const ww = Math.min(0.62, len * 0.45);
        panel(out.detail, cdir, wy - 0.08, ww + 0.16, 1.16, 0.025, TRIM);
        const lit = hash(w.id, w.L, 5) < 0.62;
        panel(lit ? out.lit : out.dark, cdir, wy, ww, 1.0, 0.04, null);
        // Glazing bar.
        panel(out.detail, cdir, wy + 0.47, ww, 0.05, 0.05, TRIM);
        ledge(out.detail, cdir, wy - 0.12, ww + 0.24, 0.12, 0.06, TRIM);
        if (hash(w.id, w.L, 9) < 0.35 && len > 1.5) {
          // Shutters.
          const sh = roofCol.clone().lerp(col, 0.25);
          tmp.copy(u);
          const side = ww / 2 + 0.2;
          for (const sgn of [-1, 1]) {
            const cd = cdir.clone().addScaledVector(tmp, (sgn * side) / D).normalize();
            panel(out.detail, cd, wy, 0.3, 1.0, 0.035, sh);
          }
        }
      }
    }

    // Roofs, and undersides of blocks with nothing below.
    for (const [k, color] of this.blocks) {
      const v = Math.floor(k / 64), L = k % 64;
      setCur(k);
      const D = this.datum.get(k);
      const r0 = D + L * LEVEL_H;
      const r1 = r0 + LEVEL_H;
      const roofCol = ROOF_COLORS[color % ROOF_COLORS.length];
      const pv = P(v);
      const hasRoof = !this.has(v, L + 1);
      const floating = L > 0 && !this.has(v, L - 1);
      for (const qi of g.vertQuads[v]) {
        const q = qi >> 2, i = qi & 3;
        const corners = [0, 1, 2, 3].map((j) => g.quads[q * 4 + j]);
        const wn = corners[(i + 1) % 4];
        const wp = corners[(i + 3) % 4];
        const mA = mid(v, wn);
        const mB = mid(wp, v);
        const c = center(q);
        if (floating) {
          const dark = WALL_COLORS[color % WALL_COLORS.length].clone().multiplyScalar(0.72);
          const f = vault(v, L, q, i);
          const grid = [];
          for (let a = 0; a <= AN; a++) {
            grid.push([]);
            for (let b = 0; b <= AN; b++) grid[a].push(f(a / AN, b / AN));
          }
          // Facing down: reverse of the quarter's order.
          for (let a = 0; a < AN; a++)
            for (let b = 0; b < AN; b++)
              quad(out.wall, grid[a][b], grid[a][b + 1], grid[a + 1][b + 1], grid[a + 1][b], dark, { v, L, add: [v, L - 1] });
        }
        if (!hasRoof) continue;
        const full = corners.map((x) => this.has(x, L));
        const highA = this.has(wn, L);
        const highB = this.has(wp, L);
        const highC = full.every(Boolean);
        // Low points reach out past the wall.
        const eave = (p, away) => {
          const r = r1 - 0.12;
          const pt = at(p, r);
          tmp.copy(away).addScaledVector(cur.up, -away.dot(cur.up));
          if (tmp.lengthSq() > 1e-12) pt.addScaledVector(tmp.normalize(), OVERHANG);
          return pt;
        };
        const V = at(pv, r1 + ROOF_H);
        const A = highA ? at(mA, r1 + ROOF_H) : eave(mA, tmp.copy(mA).sub(pv).clone());
        const B = highB ? at(mB, r1 + ROOF_H) : eave(mB, tmp.copy(mB).sub(pv).clone());
        let C;
        if (highC) C = at(c, r1 + ROOF_H);
        else {
          const away = c.clone();
          const cen = new THREE.Vector3();
          let n = 0;
          for (let j = 0; j < 4; j++) if (full[j]) cen.add(P(corners[j])), n++;
          away.sub(cen.multiplyScalar(1 / n));
          // Inner corner of an L: the valley ends at the wall corner.
          C = n === 3 ? at(c, r1 - 0.12) : eave(c, away);
        }
        const shade = 0.92 + hash(v, L, q) * 0.16;
        const rc = roofCol.clone().multiplyScalar(shade);
        tri(out.roof, V, A, C, rc, { v, L, add: [v, L + 1] });
        tri(out.roof, V, C, B, rc, { v, L, add: [v, L + 1] });
        // Thick roof edge along the eaves.
        const edgeCol = roofCol.clone().multiplyScalar(0.62);
        const down = (x) => x.clone().addScaledVector(cur.up, -FASCIA);
        const lowA = !highA, lowB = !highB, lowC = !highC;
        if (lowA && lowC) quad(out.roof, C, A, down(A), down(C), edgeCol, { v, L, add: [v, L + 1] });
        if (lowC && lowB) quad(out.roof, B, C, down(C), down(B), edgeCol, { v, L, add: [v, L + 1] });
      }
      // A chimney on some tops.
      if (hasRoof && hash(v, L, 11) < 0.18) {
        const p = pv.clone();
        const s = 0.22;
        tmp.set(0, 1, 0);
        if (Math.abs(tmp.dot(cur.up)) > 0.9) tmp.set(1, 0, 0);
        const e1 = tmp.cross(cur.up).normalize().clone();
        const e2 = new THREE.Vector3().crossVectors(cur.up, e1);
        const off = 0.55 / D;
        const cp = p.clone().addScaledVector(e1, off).normalize();
        const bot = r1 + ROOF_H * 0.3;
        const top = r1 + ROOF_H + 0.75;
        const cc = STONE.clone().multiplyScalar(1.1);
        const pts = [
          [-s, -s],
          [s, -s],
          [s, s],
          [-s, s],
        ].map(([x, y]) => cp.clone().addScaledVector(e1, x / D).addScaledVector(e2, y / D).normalize());
        for (let j = 0; j < 4; j++) {
          const a = pts[j], b = pts[(j + 1) % 4];
          quad(out.detail, at(a, bot), at(b, bot), at(b, top), at(a, top), cc);
        }
        quad(out.detail, at(pts[0], top), at(pts[1], top), at(pts[2], top), at(pts[3], top), STONE_DARK);
      }
    }

    // Upload.
    const set = (mesh, o) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(o.pos, 3));
      if (o.col) geo.setAttribute('color', new THREE.Float32BufferAttribute(o.col, 3));
      if (o.nrm) geo.setAttribute('normal', new THREE.Float32BufferAttribute(o.nrm, 3));
      else geo.computeVertexNormals();
      geo.computeBoundingSphere();
      mesh.geometry.dispose();
      mesh.geometry = geo;
    };
    for (const name of Object.keys(out)) set(this.meshes[name], out[name]);
    this.pick.wall = out.wall.pick;
    this.pick.roof = out.roof.pick;
    this.pick.smooth = out.smooth.pick;

    // Colliders: one round post per corner with a ground-floor block.
    for (const k of this.blocks.keys()) {
      const v = Math.floor(k / 64), L = k % 64;
      if (L !== 0) continue;
      let r = 0;
      const nb = g.neighbors[v];
      for (const w of nb) r += P(v).distanceTo(mid(v, w));
      r = (r / nb.length) * this.datum.get(k) * 0.95;
      this.colliders.push({ kind: 'tree', p: P(v).multiplyScalar(this.datum.get(k)), r });
    }
  }

  // Ray against walls and roofs. Returns {dist, v, L, add} or null.
  raycast(raycaster) {
    let best = null;
    for (const name of ['smooth', 'wall', 'roof']) {
      const hit = raycaster.intersectObject(this.meshes[name], false)[0];
      if (hit && (!best || hit.distance < best.dist)) {
        const info = this.pick[name][hit.faceIndex];
        if (info) best = { dist: hit.distance, point: hit.point, ...info };
      }
    }
    return best;
  }
}
