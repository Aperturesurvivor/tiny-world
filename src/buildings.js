import * as THREE from 'three';
import { surfaceRadius } from './planet.js';
import { SEA_R } from './water.js';
import { texturize, faceUV, SURF } from './textures.js';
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
const OVERHANG = 0.42;
const FILLET = 0.5; // corner rounding radius (m)
const FASCIA = 0.24; // roof edge thickness (m)
const MAX_LEVEL = 30;
const ARCH = LEVEL_H * 0.8; // how far an arch drops below its block
const AN = 5; // arch subdivisions

export const WALL_COLORS = ['#f6ead2', '#e8875a', '#f0c25e', '#a9cc8c', '#8ab9db', '#eca3a0', '#b7a3dc', '#f3f0e6'].map(
  (c) => new THREE.Color(c),
);
const STONE = new THREE.Color('#a39a88');
const STONE_DARK = new THREE.Color('#6f675a');
const TRIM = new THREE.Color('#f3eee4');
const DOOR = new THREE.Color('#7a4a2c');
const SOFFIT = new THREE.Color('#5c4232');
const WOOD = new THREE.Color('#8a5a36');
const WOOD_DARK = new THREE.Color('#5e3b22');
const IRON = new THREE.Color('#3a3430');
const LEAF = [new THREE.Color('#4f9a3e'), new THREE.Color('#3d8236'), new THREE.Color('#67ad48')];
const BLOOM = ['#e8475a', '#f5a3c0', '#ffd34d', '#ffffff', '#b77fe0', '#ff8a3d'].map((c) => new THREE.Color(c));
const C = (list) => list.map((c) => new THREE.Color(c));
// Per-house palettes (see houseStyle).
const SHUTTER_COLS = C(['#4f7f5a', '#3e6f8f', '#6b4a32', '#8e3b2f', '#2f7a78', '#7c8a96', '#c9a94e', '#5d7a3a']);
const DOOR_COLS = C(['#7a4a2c', '#3f6b4a', '#2f5d86', '#8e3b2f', '#2f7a78', '#5a4636', '#b8862f', '#5c3a5e']);
const WOODS = new Set([WOOD, WOOD_DARK, DOOR, SOFFIT, ...SHUTTER_COLS, ...DOOR_COLS]);
const ROOF_SET = C(['#c8582e', '#d06a3a', '#b8502c', '#a8492a', '#d9825b', '#8a4f34', '#7d8a92', '#9c5a3c']);
const TERRACE = new THREE.Color('#c99a74');
const POT = new THREE.Color('#b5653a');
const CLOTH = C(['#ffffff', '#e8475a', '#3e6f8f', '#ffd34d', '#f5a3c0', '#8ab9db', '#f3eee4']);
const SHOPS = [
  { name: 'bakery', a: '#d9a441', b: '#fff3d6', icon: ['#c98a3e', '#e0b060'] },
  { name: 'cafe', a: '#2f6b4f', b: '#f3eee4', icon: ['#5a3a24', '#f3eee4'] },
  { name: 'fish', a: '#2f5d86', b: '#ffffff', icon: ['#8ab9db', '#c0d4e0'] },
  { name: 'grocer', a: '#b83a2e', b: '#ffffff', icon: ['#e67e22', '#5fa344', '#e8475a'] },
  { name: 'wine', a: '#6b2340', b: '#f3e2c8', icon: ['#6b2340', '#3d5a2a'] },
  { name: 'books', a: '#1f3d5c', b: '#e9d8a6', icon: ['#e9d8a6', '#8e3b2f'] },
].map((s) => ({ ...s, a: new THREE.Color(s.a), b: new THREE.Color(s.b), icon: C(s.icon) }));

// One look per house, picked from a seed that stays the same while the house
// is not changed. A type sets the main character; the seed varies the rest.
function houseStyle(seed, top, tower) {
  const R = (n) => hash(seed, 101, n);
  const pick = (arr, n) => arr[Math.floor(R(n) * arr.length) % arr.length];
  const t = R(1);
  let type;
  if (tower) type = 'palazzo';
  else if (top >= 2) type = t < 0.3 ? 'palazzo' : t < 0.68 ? 'townhouse' : t < 0.84 ? 'terrace' : 'fisher';
  else if (top === 1) type = t < 0.28 ? 'cottage' : t < 0.55 ? 'townhouse' : t < 0.78 ? 'fisher' : 'terrace';
  else type = t < 0.42 ? 'cottage' : t < 0.72 ? 'fisher' : 'terrace';
  const s = {
    type,
    seed,
    flat: false,
    roofH: 1.25,
    overhang: OVERHANG,
    roof: pick(ROOF_SET, 2),
    win: 'square',
    surround: 'trim',
    bars: 'cross',
    winRate: 0.78,
    shutterRate: 0.35,
    shutter: pick(SHUTTER_COLS, 3),
    boxRate: 0.45,
    balconyRate: 0.2,
    base: 'stone',
    bands: true,
    cornice: false,
    corbels: false,
    door: 'plank',
    doorCol: pick(DOOR_COLS, 4),
    canopy: 'lean',
    lantern: R(5) < 0.75 ? (R(6) < 0.5 ? 1 : -1) : 0,
    chimneyRate: 0.2,
    chimney: 'stone',
    ivy: 0.1,
    vine: false,
    laundry: 0,
    awningRate: 0.3,
    // Wall colour shift so two houses of one colour still differ.
    dh: (R(7) - 0.5) * 0.03,
    dl: (R(8) - 0.5) * 0.09,
    twoTone: R(9) < 0.28,
    pergola: false,
    shop: R(10) < 0.34 ? pick(SHOPS, 11) : null,
  };
  if (type === 'cottage') {
    Object.assign(s, {
      roofH: 1.55 + R(12) * 0.35,
      overhang: 0.52,
      win: 'small',
      surround: 'stone',
      shutterRate: 0.75,
      boxRate: 0.55,
      balconyRate: 0,
      base: 'rustic',
      bands: false,
      door: R(13) < 0.5 ? 'arched' : 'plank',
      canopy: pick(['lean', 'none', 'vine'], 14),
      chimneyRate: 0.55,
      chimney: 'stone',
      ivy: 0.45,
      roof: pick([ROOF_SET[0], ROOF_SET[2], ROOF_SET[5], ROOF_SET[7]], 15),
      awningRate: 0,
    });
  } else if (type === 'townhouse') {
    Object.assign(s, {
      roofH: 1.0 + R(12) * 0.35,
      win: R(13) < 0.6 ? 'tall' : 'square',
      bars: R(14) < 0.5 ? 'grid' : 'cross',
      winRate: 0.88,
      shutterRate: R(15) < 0.5 ? 0.85 : 0.2,
      boxRate: 0.35,
      balconyRate: 0.3,
      cornice: R(16) < 0.6,
      door: 'double',
      canopy: R(17) < 0.6 ? 'hood' : 'lean',
      chimneyRate: 0.25,
      chimney: 'plaster',
      laundry: 0.12,
    });
  } else if (type === 'palazzo') {
    Object.assign(s, {
      roofH: 0.7 + R(12) * 0.25,
      overhang: 0.66,
      win: 'arched',
      surround: R(13) < 0.5 ? 'stone' : 'trim',
      winRate: 0.92,
      shutterRate: R(14) < 0.5 ? 0.9 : 0,
      boxRate: 0.2,
      balconyRate: 0.32,
      base: 'rustic',
      cornice: true,
      corbels: true,
      door: 'arched',
      canopy: 'none',
      chimneyRate: 0.2,
      chimney: 'pot',
      ivy: 0,
      roof: pick([ROOF_SET[3], ROOF_SET[5], ROOF_SET[2], ROOF_SET[4]], 15),
      awningRate: 0.1,
    });
  } else if (type === 'terrace') {
    Object.assign(s, {
      flat: !tower,
      win: R(12) < 0.55 ? 'arched' : 'square',
      surround: 'paint',
      bars: 'none',
      shutterRate: 0.45,
      boxRate: 0.65,
      balconyRate: 0.15,
      base: 'plaster',
      bands: false,
      door: 'plank',
      canopy: R(13) < 0.5 ? 'awning' : 'vine',
      chimneyRate: 0.12,
      chimney: 'plaster',
      ivy: 0.35,
      vine: true,
      laundry: 0.25,
      pergola: true,
    });
  } else if (type === 'fisher') {
    Object.assign(s, {
      roofH: 1.1 + R(12) * 0.3,
      overhang: 0.4,
      surround: 'paint',
      winRate: 0.7,
      shutterRate: 0.85,
      boxRate: 0.3,
      balconyRate: 0.08,
      bands: false,
      canopy: 'lean',
      chimneyRate: 0.35,
      laundry: 0.45,
      awningRate: 0.4,
    });
  }
  return s;
}

const key = (v, L) => v * 64 + L;
function hash(a, b = 0, c = 0) {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export class Buildings {
  constructor(grid) {
    this.grid = grid;
    this.blocks = new Map(); // key → colour index
    this.group = new THREE.Group();
    this.colliders = [];

    // Cel lighting: a few soft-edged bands of light instead of a smooth fade.
    // (The bands come from the world-wide cel lighting in cel.js.)
    const wallMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
    const flatMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true });
    // Roofs are closed slabs (top, edge, underside), so front faces only;
    // both sides cast shadows so the top shades the underside.
    const roofMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true });
    roofMat.shadowSide = THREE.DoubleSide;
    // Closed curved walls: cast shadows from back faces (no stripes).
    wallMat.shadowSide = THREE.BackSide;
    // Code textures: plaster and stone on walls, tiles on roofs, wood grain.
    texturize(wallMat, [SURF.plaster, SURF.stone], 0, 'bwall');
    texturize(flatMat, [SURF.plaster, SURF.stone, SURF.wood], 0, 'bflat');
    texturize(roofMat, [SURF.roof], 0, 'broof');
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
    // Records for the village decor (paths, props, smoke).
    this.doors = [];
    this.chimneys = [];
    this.wallFeet = [];
    const P = (v) => g.point(v, new THREE.Vector3());
    const ground = (d) => Math.max(surfaceRadius(d), SEA_R + 0.3);

    // Clusters of connected blocks → floor height and stone base depth.
    this.datum = new Map();
    this.upOf = new Map();
    const base = new Map();
    const seen = new Set();
    const clusterOf = new Map();
    const styles = [];
    this.styles = styles;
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
        // Up and down always join; side by side only in the same colour, so
        // a row of coloured houses stays a row of separate houses (each
        // with its own floor, door and roof).
        const next = [key(v, L + 1), L > 0 ? key(v, L - 1) : -1];
        const col = this.blocks.get(k);
        for (const w of g.neighbors[v]) if (this.blocks.get(key(w, L)) === col) next.push(key(w, L));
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
      let seedV = Infinity, top = 0, tower = false;
      for (const k of members) {
        const v = Math.floor(k / 64);
        seedV = Math.min(seedV, v);
        top = Math.max(top, k % 64);
        if (this.openTop?.has(v)) tower = true;
      }
      styles.push(houseStyle(seedV, top, tower));
      for (const k of members) {
        this.upOf.set(k, upv);
        this.datum.set(k, hi + 0.12);
        base.set(k, lo - 0.6);
        clusterOf.set(k, clusterId);
      }
      clusterId++;
    }

    // House look and colours.
    const styleOf = (k) => styles[clusterOf.get(k)];
    const colCache = new Map();
    const houseCol = (k, color) => {
      const ck = clusterOf.get(k) * 16 + color;
      if (!colCache.has(ck)) {
        const st = styles[clusterOf.get(k)];
        colCache.set(ck, WALL_COLORS[color % WALL_COLORS.length].clone().offsetHSL(st.dh, 0, st.dl));
      }
      return colCache.get(ck);
    };

    const out = {
      wall: { pos: [], col: [], pick: [], surf: [], uv: [] },
      smooth: { pos: [], col: [], nrm: [], pick: [], surf: [], uv: [] },
      roof: { pos: [], col: [], pick: [], surf: [], uv: [] },
      detail: { pos: [], col: [], surf: [], uv: [] },
      lit: { pos: [] },
      dark: { pos: [] },
    };
    // Surface kind for the texture shader: set S.surf around a group of
    // calls, else it comes from the colour (stone, wood) or the mesh.
    const S = { surf: null };
    const _org = new THREE.Vector3();
    const kindOf = (o, c) => {
      if (o === out.roof) return SURF.roof;
      if (S.surf !== null) return S.surf;
      if (WOODS.has(c)) return SURF.wood;
      if (c === STONE || c === STONE_DARK) return SURF.stone;
      return o === out.detail ? SURF.none : SURF.plaster;
    };
    const tri = (o, a, b, c, col, pick) => {
      o.pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      if (o.col) {
        const cols = Array.isArray(col) ? col : [col, col, col];
        for (const k of cols) o.col.push(k.r, k.g, k.b);
      }
      if (o.surf) {
        const nu = faceUV(a, b, c, cur.up, _org.copy(cur.up).multiplyScalar(cur.D), o.uv);
        let k = kindOf(o, Array.isArray(col) ? col[0] : col);
        if (o === out.roof) k = nu > 0.2 && nu < 0.97 ? SURF.roof : SURF.none;
        o.surf.push(k, k, k);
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
    const vault = (v, L, q, i, flat = false) => {
      const corners = [0, 1, 2, 3].map((j) => g.quads[q * 4 + j]);
      const wn = corners[(i + 1) % 4];
      const wp = corners[(i + 3) % 4];
      const fA = supported(wn, L) ? 1 : 0;
      const fB = supported(wp, L) ? 1 : 0;
      // The outer corner stands on a column (see the roofs pass) unless the
      // whole quarter is this house.
      const column = !corners.every((x) => same(x, L, key(v, L)));
      const fC = column || corners.some((x) => x !== v && supported(x, L)) ? 1 : 0;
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
        // Along each outer edge of the quarter, an edge supported at both
        // ends gets a round arch (full drop at the ends, none in the
        // middle); one end only, a quarter arch. The inside blends the two.
        const g = (e0, e1, x) => (e0 && e1 ? Math.abs(2 * x - 1) : e0 ? 1 - x : e1 ? x : 0);
        const f = flat ? 0 : Math.min(1, Math.max(s * g(fA, fC, t), t * g(fB, fC, s)));
        return at(dir, r0 - ARCH * (1 - Math.sqrt(Math.max(0, 1 - f * f))));
      };
    };

    // Same house (cluster) at (x, L) as block k?
    const same = (x, L, k) => {
      const kk = key(x, L);
      return this.blocks.has(kk) && clusterOf.get(kk) === clusterOf.get(k);
    };
    // A wall between two houses: only the higher one draws it (where both
    // stand at the same height the wall is hidden).
    const needWall = (x, L, k) => {
      const kk = key(x, L);
      if (!this.blocks.has(kk)) return true;
      if (clusterOf.get(kk) === clusterOf.get(k)) return false;
      return this.datum.get(k) > this.datum.get(kk) + 0.03;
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
        if (needWall(wn, L, k))
          walls.push({ k, v, L, q, i, side: 0, color, a: mid(v, wn), b: c, ak: mk(v, wn), bk: 'c' + q, to: wn, id: wallId(v, q, 0) });
        if (needWall(wp, L, k))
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
      if (this.has(w.to, 0)) continue; // against the next house
      let s = hash(w.id, 7) + Math.max(0, drop) * 0.35 + (w.a.distanceTo(w.b) * D < 1.2 ? 9 : 0);
      // Face the street (the town plan says where the streets are).
      if (this.doorCost) s += this.doorCost(front);
      // Stairs that would run out onto the street count against a wall.
      if (this.streetAt && drop > 0.3) {
        const flight = 1 + (drop / 0.19) * 0.34;
        const gap = this.streetAt(cdir.clone().addScaledVector(tmp2, 0.5 / D).normalize()) + 0.5;
        if (flight > gap) s += (flight - gap) * 0.6;
      }
      if (!doorScore.has(cl) || s < doorScore.get(cl)) {
        doorScore.set(cl, s);
        doorFor.set(cl, w.id);
      }
    }

    const up = new THREE.Vector3();
    const u = new THREE.Vector3();
    const nrm = new THREE.Vector3();
    const tmp = new THREE.Vector3();
    const _e1 = new THREE.Vector3();
    const _e2 = new THREE.Vector3();
    // Quad / triangle that faces `outv` (winding fixed to match).
    const oq = (o, a, b, c, d, outv, col) => {
      _e1.subVectors(b, a);
      _e2.subVectors(c, a);
      if (_e1.cross(_e2).dot(outv) < 0) quad(o, d, c, b, a, col);
      else quad(o, a, b, c, d, col);
    };
    const ot = (o, a, b, c, outv, col) => {
      _e1.subVectors(b, a);
      _e2.subVectors(c, a);
      if (_e1.cross(_e2).dot(outv) < 0) tri(o, a, c, b, col);
      else tri(o, a, b, c, col);
    };
    // Box on the wall frame (u across, up, nrm out). p = bottom centre.
    const bx = (o, p, hu, hn, h, col, bottom = false) => {
      const c = (x, y, z) => p.clone().addScaledVector(u, x * hu).addScaledVector(up, y * h).addScaledVector(nrm, z * hn);
      const top = col.clone().multiplyScalar(1.1);
      oq(o, c(-1, 1, -1), c(1, 1, -1), c(1, 1, 1), c(-1, 1, 1), up, top);
      oq(o, c(-1, 0, 1), c(1, 0, 1), c(1, 1, 1), c(-1, 1, 1), nrm, col);
      oq(o, c(-1, 0, -1), c(1, 0, -1), c(1, 1, -1), c(-1, 1, -1), nrm.clone().negate(), col);
      oq(o, c(1, 0, -1), c(1, 0, 1), c(1, 1, 1), c(1, 1, -1), u, col);
      oq(o, c(-1, 0, -1), c(-1, 0, 1), c(-1, 1, 1), c(-1, 1, -1), u.clone().negate(), col);
      if (bottom) oq(o, c(-1, 0, -1), c(1, 0, -1), c(1, 0, 1), c(-1, 0, 1), up.clone().negate(), col.clone().multiplyScalar(0.7));
    };
    // A small eight-sided gem (flower heads, leaves).
    const gem = (o, p, s, col) => {
      const P6 = [u, up, nrm].flatMap((a) => [a.clone().multiplyScalar(s), a.clone().multiplyScalar(-s)]);
      P6[2].multiplyScalar(0.8);
      P6[3].multiplyScalar(0.8);
      const X = [P6[0], P6[1]], Y = [P6[2], P6[3]], Z = [P6[4], P6[5]];
      for (const x of X)
        for (const y of Y)
          for (const z of Z) {
            const outv = x.clone().add(y).add(z);
            ot(o, p.clone().add(x), p.clone().add(y), p.clone().add(z), outv, col);
          }
    };
    // Flowers in a row above point p (along u), width w.
    const flowers = (o, p, w, seed) => {
      const n = Math.max(3, Math.round(w / 0.16));
      for (let j = 0; j < n; j++) {
        const x = (j / (n - 1) - 0.5) * w;
        const q = p.clone().addScaledVector(u, x).addScaledVector(nrm, (hash(seed, j, 1) - 0.5) * 0.1);
        gem(o, q.clone().addScaledVector(up, 0.04), 0.09, LEAF[j % 3]);
        if (hash(seed, j, 2) < 0.8) {
          const bc = BLOOM[Math.floor(hash(seed, 3) * BLOOM.length + (hash(seed, j, 4) < 0.25 ? 1 : 0)) % BLOOM.length];
          gem(o, q.addScaledVector(up, 0.11 + hash(seed, j, 5) * 0.06), 0.055, bc);
        }
      }
    };
    // Sloped roof piece sticking out of the wall: back edge at height r,
    // reaching out by depth and dropping by drop. Striped if stripes > 0.
    const lean = (o, cdir, r, w, depth, drop, col, col2 = null, stripes = 0) => {
      const p = at(cdir, r).addScaledVector(nrm, 0.02);
      const th = 0.07;
      const n = stripes || 1;
      const outTop = up.clone().multiplyScalar(depth).addScaledVector(nrm, drop);
      for (let j = 0; j < n; j++) {
        const x0 = -w / 2 + (w * j) / n, x1 = -w / 2 + (w * (j + 1)) / n;
        const c = col2 && j % 2 ? col2 : col;
        const b0 = p.clone().addScaledVector(u, x0), b1 = p.clone().addScaledVector(u, x1);
        const f0 = b0.clone().addScaledVector(nrm, depth).addScaledVector(up, -drop);
        const f1 = b1.clone().addScaledVector(nrm, depth).addScaledVector(up, -drop);
        oq(o, b0, b1, f1, f0, outTop, c);
        const dn = (x) => x.clone().addScaledVector(up, -th);
        oq(o, dn(b0), dn(b1), dn(f1), dn(f0), outTop.clone().negate(), SOFFIT);
        // Front edge (a short hanging strip on striped awnings).
        const hang = stripes ? 0.14 : th;
        oq(o, f0, f1, f1.clone().addScaledVector(up, -hang), f0.clone().addScaledVector(up, -hang), nrm, c.clone().multiplyScalar(0.85));
      }
      // Sides.
      for (const sx of [-w / 2, w / 2]) {
        const b = p.clone().addScaledVector(u, sx);
        const f = b.clone().addScaledVector(nrm, depth).addScaledVector(up, -drop);
        const sideOut = u.clone().multiplyScalar(Math.sign(sx));
        oq(o, b, f, f.clone().addScaledVector(up, -th), b.clone().addScaledVector(up, -th), sideOut, col.clone().multiplyScalar(0.75));
      }
    };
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
    // Half disc on a wall (round window and door tops): centre on the wall
    // line at radius r, radius rad, pushed out by off.
    const arc = (o, cdir, r, rad, off, col, from = 0, to = Math.PI, n = 10) => {
      const c = at(cdir, r).addScaledVector(nrm, off);
      const pt = (a) => c.clone().addScaledVector(u, Math.cos(a) * rad).addScaledVector(up, Math.sin(a) * rad);
      for (let j = 0; j < n; j++) tri(o, c, pt(from + ((to - from) * j) / n), pt(from + ((to - from) * (j + 1)) / n), col);
    };
    // A window or door shape with a round top: total height h.
    const archPanel = (o, cdir, r, w, h, off, col) => {
      const rect = Math.max(0.05, h - w / 2);
      panel(o, cdir, r, w, rect, off, col);
      arc(o, cdir, r + rect, w / 2, off, col);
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
    const box = (x0, x1, d0, d1, cdir, top, col, topCol = col.clone().multiplyScalar(1.08)) => {
      const pt = (x, d, r) => at(cdir, r).addScaledVector(u, x).addScaledVector(nrm, d);
      let bot = Infinity;
      for (const [x, d] of [[x0, d0], [x1, d0], [x0, d1], [x1, d1]]) bot = Math.min(bot, groundAt(pt(x, d, top)));
      bot -= 0.4;
      const a = (r) => pt(x0, d0, r), a2 = (r) => pt(x0, d1, r), b2 = (r) => pt(x1, d1, r), b = (r) => pt(x1, d0, r);
      quad(out.detail, a(top), a2(top), b2(top), b(top), topCol);
      quad(out.detail, a2(bot), b2(bot), b2(top), a2(top), col);
      quad(out.detail, a(bot), a2(bot), a2(top), a(top), col);
      quad(out.detail, b2(bot), b(bot), b(top), b2(top), col);
      quad(out.detail, b(bot), a(bot), a(top), b(top), col);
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
    // A thin slab with no collider (tread edges, copings).
    const slab = (x0, x1, d0, d1, cdir, r, th, col) => {
      const pt = (x, d, rr) => at(cdir, rr).addScaledVector(u, x).addScaledVector(nrm, d);
      const a = (rr) => pt(x0, d0, rr), a2 = (rr) => pt(x0, d1, rr), b2 = (rr) => pt(x1, d1, rr), b = (rr) => pt(x1, d0, rr);
      const t = r + th;
      quad(out.detail, a(t), a2(t), b2(t), b(t), col.clone().multiplyScalar(1.1));
      quad(out.detail, a2(r), b2(r), b2(t), a2(t), col);
      quad(out.detail, a(r), a2(r), a2(t), a(t), col);
      quad(out.detail, b2(r), b(r), b(t), b2(t), col);
      quad(out.detail, b(r), a(r), a(t), b(t), col);
    };
    // A post from the ground (or a step) up to a height (rails).
    const post = (x, d, cdir, r, h, w, col) => bx(out.detail, at(cdir, r).addScaledVector(u, x).addScaledVector(nrm, d), w, w, h, col);
    // A sloping bar between two points (stair rails).
    const bar = (p0, p1, w, col) => {
      const ax = new THREE.Vector3().subVectors(p1, p0);
      const s1 = new THREE.Vector3().crossVectors(ax, up).normalize().multiplyScalar(w);
      if (s1.lengthSq() < 1e-8) s1.copy(u).multiplyScalar(w);
      const s2 = new THREE.Vector3().crossVectors(ax, s1).normalize().multiplyScalar(w);
      const c = (p, a, b) => p.clone().addScaledVector(s1, a).addScaledVector(s2, b);
      for (const [a0, b0, a1, b1] of [[1, 1, -1, 1], [-1, 1, -1, -1], [-1, -1, 1, -1], [1, -1, 1, 1]])
        quad(out.detail, c(p0, a0, b0), c(p0, a1, b1), c(p1, a1, b1), c(p1, a0, b0), col);
    };

    // Door stairs, one design per house type (palazzo: a wide flight with
    // stone cheek walls; townhouse: iron rails; cottage: a flight that runs
    // along the facade when there is room; fisher: narrow, rough steps;
    // terrace: tiled treads on plastered risers). room: free facade length
    // left and right of the door centre. Returns how far out the stairs go
    // and where their foot is (x along the wall, d out from it).
    const stairs = (cdir, r0, st, wcol, room) => {
      const R = (n) => hash(st.seed, 311, n);
      const T = st.type;
      const hw = T === 'palazzo' ? 0.95 : T === 'fisher' ? 0.58 : T === 'townhouse' ? 0.75 : 0.68;
      let LAND = T === 'palazzo' ? 1.15 : T === 'fisher' ? 0.85 : 0.95;
      let RISE = T === 'palazzo' ? 0.16 : T === 'fisher' ? 0.22 : 0.19;
      let RUN = T === 'palazzo' ? 0.4 : T === 'fisher' ? 0.3 : 0.34;
      const tread = T === 'terrace' ? TERRACE : T === 'fisher' ? STONE_DARK.clone().lerp(STONE, 0.6) : STONE;
      const riser = T === 'terrace' || T === 'cottage' ? wcol.clone().multiplyScalar(0.92) : tread;
      const plastered = riser !== tread;
      const ptAt = (x, d, r) => at(cdir, r).addScaledVector(u, x).addScaledVector(nrm, d);
      // True if a rectangle reaches onto a street or the piazza.
      const inWay = (x0, x1, d0, d1) => {
        if (!this.streetAt) return false;
        for (const [x, d] of [[x0, d1], [x1, d1], [(x0 + x1) / 2, d1], [x0, d0], [x1, d0]])
          if (this.streetAt(ptAt(x, d, r0).normalize()) < 0.05) return true;
        return false;
      };
      // Lay out a flight: side 0 runs straight out, ±1 runs along the wall.
      const plan = (side) => {
        const g0 = groundAt(ptAt(0, LAND + 0.5, r0));
        const drop = r0 - g0;
        const steps = [];
        if (drop < 0.12) return { steps, drop, ok: !inWay(-hw, hw, 0, LAND) };
        const n = Math.min(30, Math.ceil(drop / RISE - 0.3));
        let ok = !inWay(-hw, hw, 0, LAND);
        for (let k = 1; k <= n; k++) {
          const top = r0 - k * RISE;
          const jx = T === 'fisher' && !side ? (R(k) - 0.5) * 0.12 : 0;
          const nw = T === 'fisher' && !side ? (R(k + 40) - 0.5) * 0.1 : 0;
          let x0, x1, d0, d1;
          if (side) {
            x0 = side > 0 ? hw + (k - 1) * RUN : -hw - k * RUN;
            x1 = x0 + RUN;
            d0 = 0;
            d1 = LAND - 0.05;
          } else {
            x0 = -hw + jx - nw;
            x1 = hw + jx + nw;
            d0 = LAND + (k - 1) * RUN;
            d1 = d0 + RUN;
          }
          const gr = groundAt(ptAt((x0 + x1) / 2, (d0 + d1) / 2, top));
          if (top < gr - 0.05) break;
          if (inWay(x0, x1, d0, d1)) ok = false;
          steps.push({ x0, x1, d0, d1, top, gr });
          if (top - gr < RISE) break;
        }
        // A side flight must fit along this house's own facade.
        if (side && steps.length) {
          const need = hw + steps.length * RUN + 0.1;
          if ((side > 0 ? room[1] : room[0]) < need) ok = false;
        }
        return { steps, drop, ok };
      };
      // Straight out if it keeps clear of the street (cottages prefer to
      // turn along the wall); else along the wall on a side with room; else
      // a shallower landing and steeper, shorter steps.
      const sides = R(5) < 0.5 ? [1, -1] : [-1, 1];
      const order = T === 'cottage' ? [...sides, 0] : [0, ...sides];
      let side = 0, pl = null;
      for (const sd of order) {
        const p = plan(sd);
        if (sd && p.steps.length === 0) continue;
        if (p.ok) {
          side = sd;
          pl = p;
          break;
        }
      }
      if (!pl) {
        // The wall stands at the street edge: a shallow doorstep, and any
        // flight turned along the wall (or, failing that, steep and short).
        LAND = 0.5;
        RISE = 0.24;
        RUN = 0.28;
        for (const sd of sides) {
          const p = plan(sd);
          if (p.ok && p.steps.length) {
            side = sd;
            pl = p;
            break;
          }
        }
        if (!pl) {
          side = 0;
          pl = plan(0);
        }
      }
      const { steps, drop } = pl;
      // Landing.
      S.surf = plastered ? SURF.plaster : null;
      box(-hw, hw, 0, LAND, cdir, r0, riser, tread.clone().multiplyScalar(1.06));
      S.surf = null;
      slab(-hw - 0.03, hw + 0.03, LAND - 0.3, LAND + 0.04, cdir, r0, 0.04, tread);
      if (!steps.length) return { out: LAND, foot: [0, LAND] };
      for (const [k, sp] of steps.entries()) {
        const tc = T === 'fisher' ? tread.clone().multiplyScalar(0.92 + R(k + 81) * 0.16) : tread;
        S.surf = plastered ? SURF.plaster : null;
        box(sp.x0, sp.x1, sp.d0, sp.d1, cdir, sp.top, plastered ? riser : tc, tc.clone().multiplyScalar(1.06));
        S.surf = null;
        // A stone tread with a nosing on the open edges.
        if (side) slab(side > 0 ? sp.x0 : sp.x0 - 0.03, side > 0 ? sp.x1 + 0.03 : sp.x1, sp.d0, sp.d1 + 0.04, cdir, sp.top, 0.04, tc);
        else slab(sp.x0 - 0.02, sp.x1 + 0.02, sp.d0 - 0.02, sp.d1 + 0.04, cdir, sp.top, 0.04, tc);
      }
      const last = steps[steps.length - 1];
      const end = side ? LAND : last.d1;
      const foot = side ? [side > 0 ? last.x1 + 0.3 : last.x0 - 0.3, LAND * 0.5] : [0, last.d1];
      // Guards: palazzo stone walls, cottage plastered walls, iron rails.
      const guard = T === 'palazzo' ? 'stone' : T === 'cottage' ? 'plaster' : 'rail';
      if (drop < 0.35) return { out: end, foot };
      const wallOf = (x0, x1, d0, d1, r, h) => {
        S.surf = guard === 'plaster' ? SURF.plaster : SURF.stone;
        box(x0, x1, d0, d1, cdir, r + h, guard === 'plaster' ? riser : STONE);
        S.surf = null;
        slab(x0 - 0.03, x1 + 0.03, d0 - 0.02, d1 + 0.03, cdir, r + h, 0.06, STONE.clone().multiplyScalar(1.06));
      };
      const H = guard === 'stone' ? 0.45 : 0.42;
      if (guard === 'rail') {
        // Posts on every step and a sloping hand rail along each open side.
        const RH = 0.85;
        const lines = [];
        if (side) {
          const xs = [{ x: -side * (hw - 0.06), d: LAND * 0.5, r: r0 }];
          lines.push([{ x: side * (hw - 0.3), d: LAND - 0.06, r: r0 }, ...steps.map((sp) => ({ x: (sp.x0 + sp.x1) / 2, d: LAND - 0.11, r: sp.top }))]);
          void xs;
        } else {
          for (const sx of T === 'fisher' ? [R(90) < 0.5 ? -1 : 1] : [-1, 1]) {
            const x = sx * (hw - 0.06);
            lines.push([{ x, d: LAND * 0.5, r: r0 }, { x, d: LAND - 0.1, r: r0 }, ...steps.map((sp) => ({ x, d: (sp.d0 + sp.d1) / 2, r: sp.top }))]);
          }
        }
        for (const pts of lines) {
          for (const q of pts) post(q.x, q.d, cdir, q.r, RH, 0.018, IRON);
          for (let j = 0; j + 1 < pts.length; j++) bar(ptAt(pts[j].x, pts[j].d, pts[j].r + RH), ptAt(pts[j + 1].x, pts[j + 1].d, pts[j + 1].r + RH), 0.025, IRON);
        }
      } else if (side) {
        // Low wall across the landing front, at its far end and along the flight.
        wallOf(-hw, hw, LAND - 0.05, LAND + 0.15, r0, H);
        wallOf(side > 0 ? -hw - 0.2 : hw, side > 0 ? -hw : hw + 0.2, 0, LAND + 0.15, r0, H);
        for (const sp of steps) wallOf(sp.x0, sp.x1, LAND - 0.05, LAND + 0.15, sp.top, H);
      } else {
        const tw = guard === 'stone' ? 0.24 : 0.18;
        for (const sx of [-1, 1]) {
          const x0 = sx < 0 ? -hw - tw : hw, x1 = sx < 0 ? -hw : hw + tw;
          wallOf(x0, x1, 0, LAND, r0, H);
          for (const sp of steps) wallOf(x0, x1, sp.d0, sp.d1, sp.top, H);
        }
        if (guard === 'stone') for (const sx of [-1, 1]) gem(out.detail, ptAt(sx * (hw + 0.12), last.d1 - 0.12, last.top + H + 0.2), 0.11, STONE);
      }
      return { out: end, foot };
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
      // Texture u: distance along the wall, so it runs on round corners.
      let su = 0;
      for (let i = 0; i < last; i++) {
        const j = (i + 1) % n;
        const w = ring[i].w;
        const segU = [su, su + pt(i, rA).distanceTo(pt(j, rA))];
        su = segU[1];
        const qu = [segU[0], segU[1], segU[1], segU[0]];
        const qv = [rA - cur.D, rA - cur.D, rB - cur.D, rB - cur.D];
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
            out.smooth.surf.push(S.surf ?? SURF.plaster);
            out.smooth.uv.push(qu[k], qv[k]);
          }
          out.smooth.pick.push(pick);
        }
      }
    };
    // Parts of a ring whose walls pass a test, as open rings (or the whole
    // ring when every wall passes).
    const runsOf = (ring, closed, ok) => {
      const n = ring.length;
      const good = ring.map((p) => ok(p.w));
      if (good.every(Boolean)) return [{ ring, closed }];
      const runs = [];
      const segs = closed ? n : n - 1;
      let s0 = good.findIndex((g) => !g);
      if (!closed) s0 = -1;
      let cur2 = null;
      for (let j = 1; j <= segs; j++) {
        const i = closed ? (s0 + j) % n : j - 1;
        if (good[i]) {
          if (!cur2) cur2 = [ring[i]];
          cur2.push(ring[(i + 1) % n]);
        } else if (cur2) {
          runs.push({ ring: cur2, closed: false });
          cur2 = null;
        }
      }
      if (cur2) runs.push({ ring: cur2, closed: false });
      return runs;
    };
    for (const lp of loops) {
      const w0 = lp.walls[0];
      setCur(w0.k);
      const st = styleOf(w0.k);
      const D = this.datum.get(w0.k);
      const L = w0.L;
      const r0 = D + L * LEVEL_H;
      const r1 = r0 + LEVEL_H;
      const ring = roundLoop(lp);
      const wc = (w) => houseCol(w.k, w.color);
      const tone = (w) => (st.twoTone ? wc(w).clone().lerp(TRIM, 0.55) : wc(w).clone().multiplyScalar(0.84));
      const foot = (w) => (L === 0 ? tone(w) : wc(w));
      const pk = (w) => ({ v: w.v, L, add: [w.to, L] });
      extrude(ring, lp.closed, r0, r1, foot, wc, 0, pk);
      if (L > 0) {
        if (st.bands) {
          // A rounded trim band at the floor line (stone on a palazzo).
          const bc = st.type === 'palazzo' ? STONE : TRIM;
          const th = st.type === 'palazzo' ? 0.26 : 0.16;
          S.surf = st.type === 'palazzo' ? SURF.stone : SURF.plaster;
          extrude(ring, lp.closed, r0 - th, r0 + 0.02, bc, bc, 0.05, pk);
          cap(ring, lp.closed, r0 + 0.02, 0, 0.05, bc, pk);
          S.surf = null;
        }
      } else {
        const b0 = base.get(w0.k);
        const pk0 = (w) => ({ v: w.v, L: 0, add: [w.to, 0] });
        S.surf = st.base === 'plaster' ? SURF.plaster : SURF.stone;
        if (st.base === 'rustic') {
          // Tall stone base with joints.
          extrude(ring, lp.closed, b0, r0 + 0.95, STONE_DARK, STONE, 0.08, pk0);
          cap(ring, lp.closed, r0 + 0.95, 0, 0.08, STONE.clone().multiplyScalar(1.08), pk0);
          for (const jy of [0.32, 0.64]) extrude(ring, lp.closed, r0 + jy, r0 + jy + 0.035, STONE_DARK, STONE_DARK, 0.085, pk0);
        } else if (st.base === 'plaster') {
          // A painted plinth.
          const pc = (w) => wc(w).clone().multiplyScalar(0.7);
          extrude(ring, lp.closed, b0, r0 + 0.45, pc, pc, 0.05, pk0);
          cap(ring, lp.closed, r0 + 0.45, 0, 0.05, TRIM, pk0);
        } else {
          // Stone base, a little proud of the wall.
          extrude(ring, lp.closed, b0, r0 + 0.1, STONE_DARK, STONE, 0.08, pk0);
          cap(ring, lp.closed, r0 + 0.1, 0, 0.08, STONE, pk0);
        }
        S.surf = null;
      }
      // Top of the wall where nothing stands above it.
      const topRuns = runsOf(ring, lp.closed, (w) => !this.has(w.v, L + 1) && !this.openTop?.has(w.v));
      for (const run of topRuns) {
        if (st.flat) {
          // Parapet around a roof terrace: outer face, inner face, top.
          extrude(run.ring, run.closed, r1, r1 + 0.72, wc, wc, 0, pk);
          const back = [...run.ring].reverse();
          const inner = (w) => wc(w).clone().multiplyScalar(0.86);
          extrude(back, run.closed, r1 - 0.1, r1 + 0.72, inner, inner, 0.16, pk);
          cap(run.ring, run.closed, r1 + 0.72, -0.18, 0.06, TRIM, pk);
        } else if (st.cornice) {
          // A moulded cornice under the eaves.
          const cc = st.surround === 'stone' ? STONE : TRIM;
          extrude(run.ring, run.closed, r1 - 0.42, r1 - 0.3, cc, cc, 0.05, pk);
          cap(run.ring, run.closed, r1 - 0.3, 0, 0.05, cc, pk);
          extrude(run.ring, run.closed, r1 - 0.3, r1 - 0.1, cc, cc.clone().multiplyScalar(1.05), 0.12, pk);
          cap(run.ring, run.closed, r1 - 0.1, 0, 0.12, cc, pk);
        }
      }
    }

    // Free facade length left and right of a ground-floor wall's centre:
    // its own half length plus straight walls of the same house that carry
    // on in line with it.
    const ekey = (p) => `${Math.round(p.x * 1e5)},${Math.round(p.y * 1e5)},${Math.round(p.z * 1e5)}`;
    const ends = new Map();
    for (const w2 of walls) {
      if (w2.L !== 0) continue;
      for (const p of [w2.a, w2.b]) {
        const k = ekey(p);
        if (!ends.has(k)) ends.set(k, []);
        ends.get(k).push(w2);
      }
    }
    const facadeRoom = (w, D) => {
      const res = [];
      const dir = u.clone();
      for (const [start, sgn] of [[u.dot(w.b) < u.dot(w.a) ? w.b : w.a, -1], [u.dot(w.b) < u.dot(w.a) ? w.a : w.b, 1]]) {
        let total = (w.a.distanceTo(w.b) * D) / 2;
        let cur2 = w, p = start;
        for (let guard = 0; guard < 6; guard++) {
          const nx = (ends.get(ekey(p)) || []).find((o) => o !== cur2 && clusterOf.get(o.k) === clusterOf.get(w.k));
          if (!nx) break;
          const e = new THREE.Vector3().subVectors(nx.b, nx.a);
          const l = e.length();
          if (Math.abs(e.dot(dir)) < l * 0.97) break;
          total += l * D;
          p = ekey(nx.a) === ekey(p) ? nx.b : nx.a;
          cur2 = nx;
        }
        res.push(total - 0.15);
      }
      return res;
    };

    // Street in front of a wall (shops open onto streets).
    const onStreet = (cdir, D) => {
      if (!this.doorCost) return true;
      const front = cdir.clone().addScaledVector(nrm, 1.8 / D).normalize();
      // A shop front only at street level: not on top of a tall stone base.
      if (surfaceRadius(front) < D - 0.75) return false;
      return this.doorCost(front) < 1.7;
    };
    const shopDone = new Set();
    for (const w of walls) {
      setCur(w.k);
      const st = styleOf(w.k);
      const D = this.datum.get(w.k);
      const r0 = D + w.L * LEVEL_H;
      const r1 = r0 + LEVEL_H;
      const col = houseCol(w.k, w.color);
      const roofCol = st.roof;
      const isTop = !this.has(w.v, w.L + 1);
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

      // Stone brackets under the eaves.
      if (st.corbels && isTop && !st.flat && len > 1.0 && !this.openTop?.has(w.v)) {
        const n = Math.max(1, Math.floor((len - 0.8) / 0.5));
        for (let j = 0; j <= n; j++) {
          const x = -(len / 2 - 0.45) + ((len - 0.9) * j) / Math.max(1, n);
          bx(out.detail, at(cdir, r1 - 0.62).addScaledVector(u, x), 0.07, 0.16, 0.2, STONE, true);
        }
      }

      const isDoor = w.L === 0 && doorFor.get(clusterOf.get(w.k)) === w.id;
      const wallBase = w.L === 0 && !isDoor;
      if (wallBase) this.wallFeet.push({ p: at(cdir, r0), n: nrm.clone(), u: u.clone(), len, color: w.color, id: w.id });
      const shop = st.shop && w.L === 0 && len > 1.35 && onStreet(cdir, D) ? st.shop : null;
      if (isDoor && len > 1.1) {
        const dc = st.doorCol;
        const kind = st.door === 'double' && len < 1.45 ? 'plank' : st.door;
        let topY = r0 + 2.12;
        if (kind === 'arched') {
          // Round-topped door in a stone arch.
          archPanel(out.detail, cdir, r0, 1.22, 2.5, 0.02, STONE);
          archPanel(out.detail, cdir, r0, 0.94, 2.3, 0.04, dc);
          for (const x of [-0.24, 0, 0.24]) {
            const cd = cdir.clone().addScaledVector(u, x / D).normalize();
            panel(out.detail, cd, r0 + 0.05, 0.03, 1.8, 0.05, dc.clone().multiplyScalar(0.7));
          }
          // Keystone.
          bx(out.detail, at(cdir, r0 + 2.38).addScaledVector(nrm, 0.02), 0.1, 0.05, 0.2, STONE.clone().multiplyScalar(1.1));
          topY = r0 + 2.55;
        } else if (kind === 'double') {
          // Two panelled leaves and a fanlight.
          panel(out.detail, cdir, r0, 1.4, 2.55, 0.02, TRIM);
          panel(out.detail, cdir, r0, 1.16, 1.95, 0.04, dc);
          panel(out.lit, cdir, r0 + 2.02, 1.16, 0.4, 0.04, null);
          panel(out.detail, cdir, r0 + 1.95, 1.16, 0.07, 0.05, TRIM);
          const inset = dc.clone().multiplyScalar(0.78);
          for (const x of [-0.29, 0.29]) {
            const cd = cdir.clone().addScaledVector(u, x / D).normalize();
            panel(out.detail, cd, r0 + 0.18, 0.4, 0.62, 0.05, inset);
            panel(out.detail, cd, r0 + 1.0, 0.4, 0.78, 0.05, inset);
          }
          panel(out.detail, cdir, r0 + 0.02, 0.03, 1.92, 0.055, dc.clone().multiplyScalar(0.6));
          for (const x of [-0.08, 0.08]) gem(out.detail, at(cdir, r0 + 1.0).addScaledVector(u, x).addScaledVector(nrm, 0.08), 0.035, IRON);
          topY = r0 + 2.55;
        } else if (shop) {
          // Shop door: glass in the top half.
          panel(out.detail, cdir, r0, 1.06, 2.2, 0.02, shop.a);
          panel(out.detail, cdir, r0, 0.86, 2.04, 0.04, dc);
          panel(out.lit, cdir, r0 + 1.0, 0.62, 0.86, 0.05, null);
          gem(out.detail, at(cdir, r0 + 1.0).addScaledVector(u, 0.32).addScaledVector(nrm, 0.07), 0.04, IRON);
        } else {
          panel(out.detail, cdir, r0, 1.06, 2.12, 0.02, TRIM);
          panel(out.detail, cdir, r0, 0.86, 1.98, 0.04, dc);
          // Planks and a knob.
          for (const x of [-0.22, 0, 0.22]) {
            const cd = cdir.clone().addScaledVector(u, x / D).normalize();
            panel(out.detail, cd, r0 + 0.05, 0.03, 1.86, 0.05, dc.clone().multiplyScalar(0.72));
          }
          gem(out.detail, at(cdir, r0 + 1.0).addScaledVector(u, 0.3).addScaledVector(nrm, 0.07), 0.04, IRON);
        }
        const room = facadeRoom(w, D);
        const sr = stairs(cdir, r0, st, col, room);
        const stairOut = sr.out;
        const canopy = shop ? 'awning' : st.canopy;
        if (canopy === 'lean') {
          // A little roof over the door on two brackets.
          lean(out.detail, cdir, topY + 0.3, 1.6, 0.8, 0.3, roofCol.clone().multiplyScalar(0.95));
          for (const sx of [-0.68, 0.68]) {
            const bp = at(cdir, topY - 0.17).addScaledVector(u, sx);
            bx(out.detail, bp.addScaledVector(nrm, 0.3), 0.04, 0.3, 0.12, WOOD_DARK, true);
          }
        } else if (canopy === 'hood') {
          // A stone hood on two scrolls.
          ledge(out.detail, cdir, topY + 0.08, 1.7, 0.3, 0.12, STONE);
          ledge(out.detail, cdir, topY + 0.2, 1.8, 0.36, 0.07, STONE.clone().multiplyScalar(1.1));
          for (const sx of [-0.72, 0.72]) bx(out.detail, at(cdir, topY - 0.25).addScaledVector(u, sx), 0.06, 0.13, 0.33, STONE, true);
        } else if (canopy === 'awning') {
          const sc = shop || { a: roofCol, b: TRIM };
          lean(out.detail, cdir, topY + 0.32, 1.5, 0.85, 0.38, sc.a, sc.b, 5);
        } else if (canopy === 'vine') {
          // Flowering vine over the door.
          const bc = BLOOM[Math.floor(hash(w.id, 41) * 2) === 0 ? 1 : 4];
          for (let j = 0; j < 110; j++) {
            const a = (hash(w.id, j, 40) * 1.04 - 0.02) * Math.PI;
            const rr = 0.82 + hash(w.id, j, 42) * 0.38;
            const p = at(cdir, topY - 0.35)
              .addScaledVector(u, Math.cos(a) * rr)
              .addScaledVector(up, Math.sin(a) * rr * 0.75 + 0.05)
              .addScaledVector(nrm, 0.08 + hash(w.id, j, 43) * 0.1);
            gem(out.detail, p, 0.07 + hash(w.id, j, 44) * 0.04, hash(w.id, j, 45) < 0.5 ? bc : LEAF[j % 3]);
          }
          for (const sx of [-1, 1])
            for (let j = 0; j < 20; j++) {
              const p = at(cdir, r0 + 0.1 + j * 0.1).addScaledVector(u, sx * (0.9 + hash(w.id, j, sx + 47) * 0.16)).addScaledVector(nrm, 0.06 + hash(w.id, j, sx + 48) * 0.08);
              gem(out.detail, p, 0.07, LEAF[(j + 1) % 3]);
            }
        }
        if (shop && !shopDone.has(clusterOf.get(w.k))) {
          // A hanging sign beside the door.
          shopDone.add(clusterOf.get(w.k));
          const sx = st.lantern === 1 ? -0.95 : 0.95;
          bx(out.detail, at(cdir, r0 + 2.62).addScaledVector(u, sx), 0.025, 0.36, 0.04, IRON, true);
          const sp = at(cdir, r0 + 2.08).addScaledVector(u, sx).addScaledVector(nrm, 0.46);
          bx(out.detail, sp, 0.03, 0.24, 0.48, shop.a, true);
          for (const s2 of [-1, 1]) {
            const ip = sp.clone().addScaledVector(up, 0.24).addScaledVector(u, s2 * 0.045);
            gem(out.detail, ip, 0.11, shop.icon[0]);
            if (shop.icon[1]) gem(out.detail, ip.clone().addScaledVector(nrm, 0.09).addScaledVector(up, 0.07), 0.06, shop.icon[1]);
          }
        }
        if (st.lantern) {
          // Lantern beside the door.
          const lx = st.lantern * (kind === 'double' || kind === 'arched' ? 0.92 : 0.82);
          const lp = at(cdir, r0 + 1.45).addScaledVector(u, lx).addScaledVector(nrm, 0.16);
          bx(out.detail, lp.clone().addScaledVector(up, -0.05), 0.09, 0.09, 0.05, IRON, true);
          bx(out.detail, lp.clone().addScaledVector(up, 0.24), 0.1, 0.1, 0.05, IRON, true);
          bx(out.detail, at(cdir, r0 + 1.55).addScaledVector(u, lx).addScaledVector(nrm, 0.04), 0.025, 0.06, 0.03, IRON, true);
          bx(out.lit, lp, 0.07, 0.07, 0.24, new THREE.Color(1, 1, 1));
        }
        this.doors.push({ p: at(cdir, r0), n: nrm.clone(), u: u.clone(), up: up.clone(), r0, stairOut, stairFoot: sr.foot, cluster: clusterOf.get(w.k), color: w.color, shop: !!shop });
      } else if (shop) {
        // Shop window: a wide display with a stall riser, a striped awning
        // and a name board.
        const ww = Math.min(len * 0.72, 1.6);
        const wy = r0 + 0.55;
        const wh = 1.45;
        panel(out.detail, cdir, r0 + 0.1, ww + 0.24, wh + 0.6, 0.025, shop.a);
        panel(out.lit, cdir, wy, ww, wh, 0.04, null);
        panel(out.detail, cdir, wy, 0.05, wh, 0.05, shop.a);
        panel(out.detail, cdir, r0 + 0.16, ww - 0.04, 0.3, 0.045, shop.a.clone().multiplyScalar(0.75));
        ledge(out.detail, cdir, wy - 0.08, ww + 0.2, 0.14, 0.07, shop.b);
        lean(out.detail, cdir, wy + wh + 0.32, ww + 0.5, 0.95, 0.42, shop.a, shop.b, 6);
        panel(out.detail, cdir, wy + wh + 0.42, ww + 0.2, 0.36, 0.03, shop.b);
        panel(out.detail, cdir, wy + wh + 0.47, ww, 0.26, 0.04, shop.a);
        // Lettering: small marks along the board.
        const nl = Math.max(3, Math.round(ww / 0.17));
        for (let j = 0; j < nl; j++) {
          const x = -ww / 2 + 0.12 + ((ww - 0.24) * j) / (nl - 1);
          const cd = cdir.clone().addScaledVector(u, x / D).normalize();
          panel(out.detail, cd, wy + wh + 0.52, 0.07, 0.14 + hash(w.id, j, 51) * 0.04, 0.05, shop.b);
        }
        // Goods on a stand outside (not where the street is far below).
        // (legs reach down to the street below the floor)
        const sp = at(cdir, r0).addScaledVector(nrm, 0.42);
        const gr = Math.min(r0, groundAt(sp)) - 0.05;
        if (r0 - gr < 0.55) {
        const standTop = Math.max(r0, gr + 0.75);
        const sb = at(cdir, standTop - 0.12).addScaledVector(nrm, 0.42);
        bx(out.detail, sb, ww * 0.42, 0.26, 0.12, WOOD, true);
        for (const lx of [-1, 1])
          for (const lz of [-1, 1])
            bx(out.detail, at(cdir, gr).addScaledVector(nrm, 0.42 + lz * 0.2).addScaledVector(u, lx * (ww * 0.42 - 0.05)), 0.03, 0.03, standTop - gr - 0.12, WOOD_DARK);
        for (let j = 0; j < 9; j++) {
          const p = at(cdir, standTop)
            .addScaledVector(nrm, 0.42)
            .addScaledVector(up, 0.06)
            .addScaledVector(u, (j / 8 - 0.5) * ww * 0.72)
            .addScaledVector(nrm, (hash(w.id, j, 52) - 0.5) * 0.25);
          gem(out.detail, p, 0.08 + hash(w.id, j, 53) * 0.04, shop.icon[j % shop.icon.length]);
        }
        }
      } else if (len > 1.0 && hash(w.id, w.L, 3) < st.winRate) {
        const balcony = w.L > 0 && len > 1.7 && hash(w.id, w.L, 13) < st.balconyRate && !this.has(w.to, w.L - 1);
        const kind = balcony ? 'balcony' : st.win === 'tall' && w.L === 0 ? 'square' : st.win;
        let wy, ww, wh;
        if (kind === 'balcony') (wy = r0 + 0.12), (ww = Math.min(0.7, len * 0.4)), (wh = 1.85);
        else if (kind === 'tall') (wy = r0 + 0.14), (ww = Math.min(0.66, len * 0.42)), (wh = 1.95);
        else if (kind === 'small') (wy = r0 + (w.L === 0 ? 1.15 : 0.95)), (ww = Math.min(0.5, len * 0.4)), (wh = 0.7);
        else if (kind === 'arched') (wy = r0 + (w.L === 0 ? 1.0 : 0.7)), (ww = Math.min(0.64, len * 0.42)), (wh = w.L === 0 ? 1.15 : 1.4);
        else (wy = r0 + (w.L === 0 ? 0.95 : 0.85)), (ww = Math.min(0.62, len * 0.45)), (wh = 1.0);
        const round = kind === 'arched';
        const shape = round ? archPanel : panel;
        // Surround.
        const fr = st.surround === 'stone' ? 0.24 : 0.16;
        const frCol =
          st.surround === 'stone' ? STONE : st.surround === 'paint' ? col.clone().lerp(st.shutter, 0.18).multiplyScalar(0.8) : TRIM;
        if (st.surround !== 'none') shape(out.detail, cdir, wy - fr / 2, ww + fr, wh + fr, 0.025, frCol);
        const lit = hash(w.id, w.L, 5) < 0.62;
        shape(lit ? out.lit : out.dark, cdir, wy, ww, wh, 0.04, null);
        // Glazing bars.
        const rect = round ? wh - ww / 2 : wh;
        if (st.bars !== 'none') {
          panel(out.detail, cdir, wy, 0.04, rect, 0.05, TRIM);
          if (st.bars === 'grid') for (const f of [0.33, 0.66]) panel(out.detail, cdir, wy + rect * f, ww, 0.04, 0.05, TRIM);
          else panel(out.detail, cdir, wy + rect * (round ? 0.98 : 0.47), ww, 0.05, 0.05, TRIM);
        }
        if (st.type === 'palazzo' && w.L === 0) {
          // Iron grille on ground-floor windows.
          for (const x of [-0.3, -0.1, 0.1, 0.3]) {
            const cd = cdir.clone().addScaledVector(u, (x * ww) / D).normalize();
            panel(out.detail, cd, wy, 0.03, rect, 0.09, IRON);
          }
          panel(out.detail, cdir, wy + rect * 0.5, ww, 0.03, 0.09, IRON);
        }
        if (kind === 'tall' && w.L > 0) {
          // Juliet railing across the lower part.
          const rw = ww + 0.2;
          for (let j = 0; j <= 6; j++) bx(out.detail, at(cdir, r0 + 0.1).addScaledVector(nrm, 0.14).addScaledVector(u, -rw / 2 + (rw * j) / 6), 0.018, 0.018, 0.8, IRON);
          bx(out.detail, at(cdir, r0 + 0.88).addScaledVector(nrm, 0.14), rw / 2 + 0.02, 0.035, 0.05, IRON, true);
          ledge(out.detail, cdir, r0 + 0.02, rw + 0.1, 0.22, 0.08, STONE);
        }
        if (kind === 'balcony') {
          // Balcony: a stone slab, railing posts and a top rail.
          const bw = ww + 0.9, bd = 0.62;
          const bp = at(cdir, r0 - 0.14).addScaledVector(nrm, bd / 2);
          bx(out.detail, bp, bw / 2, bd / 2, 0.14, STONE, true);
          const railTop = 0.82;
          const posts = Math.round(bw / 0.22);
          for (let j = 0; j <= posts; j++) {
            const x = -bw / 2 + 0.04 + ((bw - 0.08) * j) / posts;
            bx(out.detail, at(cdir, r0).addScaledVector(nrm, bd - 0.05).addScaledVector(u, x), 0.022, 0.022, railTop, IRON);
          }
          for (const sx of [-1, 1])
            for (let j = 0; j < 3; j++)
              bx(out.detail, at(cdir, r0).addScaledVector(nrm, 0.12 + j * 0.2).addScaledVector(u, sx * (bw / 2 - 0.04)), 0.022, 0.022, railTop, IRON);
          bx(out.detail, at(cdir, r0 + railTop).addScaledVector(nrm, bd - 0.05), bw / 2, 0.04, 0.05, IRON, true);
          for (const sx of [-1, 1])
            bx(out.detail, at(cdir, r0 + railTop).addScaledVector(nrm, bd / 2).addScaledVector(u, sx * (bw / 2 - 0.04)), 0.04, bd / 2, 0.05, IRON, true);
          if (hash(w.id, 17) < 0.6) {
            // A flower box on the rail.
            const fp = at(cdir, r0 + railTop - 0.22).addScaledVector(nrm, bd + 0.07);
            bx(out.detail, fp, bw * 0.3, 0.09, 0.2, WOOD, true);
            flowers(out.detail, fp.clone().addScaledVector(up, 0.2), bw * 0.55, w.id + 1);
          }
        } else if (kind !== 'tall') {
          ledge(out.detail, cdir, wy - 0.12, ww + 0.24, 0.12, 0.06, st.surround === 'stone' ? STONE : TRIM);
          const laundry = w.L > 0 && len > 1.6 && hash(w.id, w.L, 31) < st.laundry;
          const box = !laundry && hash(w.id, w.L, 21) < st.boxRate;
          const awning = !box && !laundry && w.L === 0 && len > 1.3 && hash(w.id, 23) < st.awningRate;
          if (box) {
            // Window box with flowers.
            const fp = at(cdir, wy - 0.42).addScaledVector(nrm, 0.16);
            bx(out.detail, fp, (ww + 0.22) / 2, 0.15, 0.3, WOOD, true);
            bx(out.detail, fp.clone().addScaledVector(up, 0.27), (ww + 0.26) / 2, 0.17, 0.04, WOOD_DARK, false);
            flowers(out.detail, fp.clone().addScaledVector(up, 0.3), ww + 0.1, w.id);
          }
          if (awning) {
            const ac = hash(w.id, 29) < 0.5 ? roofCol : col.clone().multiplyScalar(0.8);
            lean(out.detail, cdir, wy + wh + 0.22, ww + 0.5, 0.62, 0.36, ac, TRIM, 5);
          }
          if (laundry) {
            // Washing on a line below the window.
            const lw = Math.min(len - 0.5, 1.6);
            const ly = wy - 0.3;
            for (const sx of [-1, 1]) bx(out.detail, at(cdir, ly).addScaledVector(u, (sx * lw) / 2), 0.02, 0.3, 0.03, IRON, true);
            bx(out.detail, at(cdir, ly + 0.02).addScaledVector(nrm, 0.58), lw / 2, 0.01, 0.012, IRON, true);
            let x = -lw / 2 + 0.12;
            let j = 0;
            while (x < lw / 2 - 0.2) {
              const cw = 0.2 + hash(w.id, j, 33) * 0.26;
              const ch = 0.3 + hash(w.id, j, 34) * 0.35;
              const cc = CLOTH[Math.floor(hash(w.id, j, 35) * CLOTH.length)];
              const cp = at(cdir, ly + 0.02 - ch).addScaledVector(nrm, 0.58).addScaledVector(u, x + cw / 2);
              bx(out.detail, cp, cw / 2, 0.012, ch, cc, true);
              x += cw + 0.07;
              j++;
            }
          }
        }
        if (kind !== 'balcony' && hash(w.id, w.L, 9) < st.shutterRate && len > 1.5) {
          // Shutters, with slats.
          const sh = st.shutter;
          const side = ww / 2 + 0.2 + (st.surround === 'stone' ? 0.05 : 0);
          const sw = Math.min(0.34, ww / 2 + 0.02);
          for (const sgn of [-1, 1]) {
            const cd = cdir.clone().addScaledVector(u, (sgn * side) / D).normalize();
            panel(out.detail, cd, wy, sw, rect, 0.035, sh);
            const ns = Math.max(3, Math.round(rect / 0.17));
            for (let j = 1; j < ns; j++) panel(out.detail, cd, wy + (j * rect) / ns - 0.012, sw - 0.04, 0.024, 0.045, sh.clone().multiplyScalar(0.8));
          }
        }
      }
      // Climbing plants on some walls (blooms on terrace houses).
      if (w.L === 0 && !isDoor && !shop && len > 1.2 && hash(w.id, 61) < st.ivy) {
        const sx = (hash(w.id, 62) < 0.5 ? -1 : 1) * (len / 2 - 0.35);
        const hgt = Math.min(2.2 + hash(w.id, 63) * 2.6, this.has(w.v, 1) ? 4.8 : 2.5);
        // A woody stem, then clumps of small leaves around it.
        const stemX = sx - Math.sign(sx) * 0.1;
        bx(out.detail, at(cdir, r0 - 0.2).addScaledVector(u, stemX).addScaledVector(nrm, 0.05), 0.035, 0.035, hgt * 0.8, WOOD_DARK);
        const nc = Math.round(hgt * 4.5);
        let j = 0;
        for (let c = 0; c < nc; c++) {
          const y = 0.25 + hash(w.id, c, 64) * (hgt - 0.25);
          const spread = 0.12 + 0.42 * Math.sin(Math.min(1, y / hgt + 0.2) * Math.PI) * (st.vine ? 1.25 : 1);
          const cx = stemX + (hash(w.id, c, 65) - 0.5) * 2 * spread;
          const bloomy = st.vine && hash(w.id, c, 67) < 0.5;
          for (let m = 0; m < 6; m++, j++) {
            const p = at(cdir, r0 + y + (hash(w.id, j, 70) - 0.5) * 0.3)
              .addScaledVector(u, cx + (hash(w.id, j, 71) - 0.5) * 0.3)
              .addScaledVector(nrm, 0.06 + hash(w.id, j, 66) * 0.1);
            const bloom = bloomy && m % 2 === 0;
            gem(out.detail, p, 0.065 + hash(w.id, j, 68) * 0.035, bloom ? BLOOM[hash(w.id, 69) < 0.5 ? 1 : 4] : LEAF[j % 3]);
          }
        }
      }
    }

    // Roofs, and undersides of blocks with nothing below.
    const pergolaDone = new Set();
    const pillarAt = new Set();
    for (const [k, color] of this.blocks) {
      const v = Math.floor(k / 64), L = k % 64;
      setCur(k);
      const st = styleOf(k);
      const D = this.datum.get(k);
      const r0 = D + L * LEVEL_H;
      const r1 = r0 + LEVEL_H;
      const RH = st.roofH;
      const roofCol = st.roof;
      const pv = P(v);
      // No roof where something else crowns the block (the belfry).
      const hasRoof = !this.has(v, L + 1) && !this.openTop?.has(v);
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
          const dark = houseCol(k, color).clone().multiplyScalar(0.72);
          // A flat ceiling; the arches are on the open sides (walls pass).
          const f = vault(v, L, q, i, true);
          const grid = [];
          for (let a = 0; a <= AN; a++) {
            grid.push([]);
            for (let b = 0; b <= AN; b++) grid[a].push(f(a / AN, b / AN));
          }
          // Facing down: reverse of the quarter's order.
          for (let a = 0; a < AN; a++)
            for (let b = 0; b < AN; b++)
              quad(out.wall, grid[a][b], grid[a][b + 1], grid[a + 1][b + 1], grid[a + 1][b], dark, { v, L, add: [v, L - 1] });
          // A column under each outer corner of an open ground floor.
          if (!corners.every((x) => same(x, L, k)) && !pillarAt.has(q)) {
            pillarAt.add(q);
            up.copy(cur.up);
            u.copy(mA).sub(pv);
            u.addScaledVector(up, -u.dot(up)).normalize();
            nrm.crossVectors(u, up);
            const pc = pv.clone().lerp(c, 0.86).normalize();
            const topR = grid[AN][AN].clone().sub(at(pc, r0)).dot(up) + r0;
            const gr = groundAt(at(pc, r0)) - 0.3;
            const sc = STONE.clone().multiplyScalar(1.05);
            bx(out.detail, at(pc, gr), 0.2, 0.2, topR - gr, sc, true);
            bx(out.detail, at(pc, topR - 0.22), 0.28, 0.28, 0.22, STONE, true);
            bx(out.detail, at(pc, gr), 0.27, 0.27, 0.62 + (r0 - LEVEL_H - gr > 0 ? r0 - LEVEL_H - gr : 0), STONE_DARK, true);
            this.colliders.push({ kind: 'tree', p: at(pc, r0 - LEVEL_H + 0.5), r: 0.3 });
          }
        }
        if (!hasRoof) continue;
        const full = corners.map((x) => same(x, L, k));
        const highA = same(wn, L, k);
        const highB = same(wp, L, k);
        const highC = full.every(Boolean);
        if (st.flat) {
          // Tiled terrace floor inside the parapet.
          const rf = r1 + 0.05;
          let n = 0;
          for (let j = 0; j < 4; j++) if (full[j]) n++;
          const cc = n === 1 && !highA && !highB ? pv.clone().lerp(c, 0.92).normalize() : c;
          const tc = TERRACE.clone().multiplyScalar(0.94 + hash(v, L, q) * 0.1);
          tri(out.roof, at(pv, rf), at(mA, rf), at(cc, rf), tc, { v, L, add: [v, L + 1] });
          tri(out.roof, at(pv, rf), at(cc, rf), at(mB, rf), tc, { v, L, add: [v, L + 1] });
          continue;
        }
        // Low points reach out past the wall.
        const eave = (p, away) => {
          const r = r1 - 0.12;
          const pt = at(p, r);
          tmp.copy(away).addScaledVector(cur.up, -away.dot(cur.up));
          if (tmp.lengthSq() > 1e-12) pt.addScaledVector(tmp.normalize(), st.overhang);
          return pt;
        };
        const V = at(pv, r1 + RH);
        const A = highA ? at(mA, r1 + RH) : eave(mA, tmp.copy(mA).sub(pv).clone());
        const B = highB ? at(mB, r1 + RH) : eave(mB, tmp.copy(mB).sub(pv).clone());
        let C;
        if (highC) C = at(c, r1 + RH);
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
        // Thick roof edge along the eaves, and a darker underside.
        const edgeCol = roofCol.clone().multiplyScalar(0.62);
        const down = (x) => x.clone().addScaledVector(cur.up, -FASCIA);
        tri(out.roof, down(V), down(C), down(A), SOFFIT, { v, L, add: [v, L + 1] });
        tri(out.roof, down(V), down(B), down(C), SOFFIT, { v, L, add: [v, L + 1] });
        const lowA = !highA, lowB = !highB, lowC = !highC;
        if (lowA && lowC) quad(out.roof, C, A, down(A), down(C), edgeCol, { v, L, add: [v, L + 1] });
        if (lowC && lowB) quad(out.roof, B, C, down(C), down(B), edgeCol, { v, L, add: [v, L + 1] });
      }
      if (!hasRoof) continue;
      // Local frame on top of the block for roof things.
      up.copy(cur.up);
      u.copy(P(g.neighbors[v][0])).sub(pv);
      u.addScaledVector(up, -u.dot(up)).normalize();
      nrm.crossVectors(u, up);
      if (st.flat) {
        const rf = r1 + 0.05;
        const top = (x, z) => at(pv, rf).addScaledVector(u, x).addScaledVector(nrm, z);
        if (st.pergola && !pergolaDone.has(clusterOf.get(k))) {
          // Pergola with a vine, a table and two stools.
          pergolaDone.add(clusterOf.get(k));
          const h = 2.15, e = 0.95;
          for (const [x, z] of [[-e, -e], [e, -e], [e, e], [-e, e]]) bx(out.detail, top(x, z), 0.05, 0.05, h, WOOD_DARK, true);
          for (const z of [-e, e]) bx(out.detail, top(0, z).addScaledVector(up, h), e + 0.15, 0.05, 0.09, WOOD_DARK, true);
          for (let j = 0; j < 7; j++) bx(out.detail, top(-e + (2 * e * j) / 6, 0).addScaledVector(up, h + 0.09), 0.03, e + 0.18, 0.06, WOOD, true);
          for (let j = 0; j < 90; j++) {
            const p = top((hash(v, j, 71) - 0.5) * 2.3, (hash(v, j, 72) - 0.5) * 2.3).addScaledVector(up, h + 0.14 + hash(v, j, 73) * 0.14);
            gem(out.detail, p, 0.09 + hash(v, j, 74) * 0.05, hash(v, j, 75) < 0.22 ? BLOOM[4] : LEAF[j % 3]);
          }
          // Vine up one post.
          for (let j = 0; j < 24; j++) {
            const p = top(-e + (hash(v, j, 76) - 0.5) * 0.2, -e + (hash(v, j, 77) - 0.5) * 0.2).addScaledVector(up, (j / 24) * h);
            gem(out.detail, p, 0.08, LEAF[j % 3]);
          }
          bx(out.detail, top(0, 0), 0.05, 0.05, 0.7, IRON, true);
          bx(out.detail, top(0, 0).addScaledVector(up, 0.7), 0.36, 0.36, 0.05, TRIM, true);
          for (const x of [-0.6, 0.6]) bx(out.detail, top(x, 0.1), 0.15, 0.15, 0.42, WOOD, true);
        } else {
          // Potted plants and a water tank.
          for (let j = 0; j < 3; j++) {
            const x = (hash(v, j, 76) - 0.5) * 2.2, z = (hash(v, j, 77) - 0.5) * 2.2;
            bx(out.detail, top(x, z), 0.16, 0.16, 0.32, POT, true);
            for (let m = 0; m < 5; m++)
              gem(out.detail, top(x + (hash(v, j * 9 + m, 78) - 0.5) * 0.25, z + (hash(v, j * 9 + m, 79) - 0.5) * 0.25).addScaledVector(up, 0.42 + m * 0.05), 0.12, m === 4 ? BLOOM[(j + v) % BLOOM.length] : LEAF[m % 3]);
          }
          if (hash(v, L, 80) < 0.5) {
            bx(out.detail, top(0.4, -0.5), 0.36, 0.36, 0.7, STONE, true);
            bx(out.detail, top(0.4, -0.5).addScaledVector(up, 0.7), 0.4, 0.4, 0.06, STONE_DARK, true);
          }
        }
      }
      // A chimney on some tops (smoke from some of them).
      const smoke = (p) => hash(v * 7 + 3, L, 93) < 0.5 && this.chimneys.push(p);
      if (hash(v, L, 11) < st.chimneyRate) {
        const off = 0.55;
        const cp = pv.clone().addScaledVector(u, off / D).normalize();
        const bot = st.flat ? r1 : r1 + RH * 0.3;
        const tall = st.chimney === 'pot' ? 0.55 : st.chimney === 'plaster' ? 0.85 : 0.75;
        const topR = (st.flat ? r1 + 1.0 : r1 + RH) + tall;
        if (st.chimney === 'plaster') {
          // Plastered stack in the wall colour with a little roof.
          const cc = houseCol(k, color);
          const s2 = 0.3;
          bx(out.detail, at(cp, bot), s2, s2, topR - bot, cc);
          bx(out.detail, at(cp, topR), s2 + 0.06, s2 + 0.06, 0.06, TRIM);
          for (const sx of [-1, 1]) bx(out.detail, at(cp, topR + 0.06).addScaledVector(u, sx * 0.18), 0.04, s2, 0.22, cc);
          bx(out.detail, at(cp, topR + 0.28), s2 + 0.1, s2 + 0.1, 0.07, roofCol);
          smoke(at(cp, topR + 0.4));
        } else if (st.chimney === 'pot') {
          // Square stack with round clay pots.
          bx(out.detail, at(cp, bot), 0.32, 0.22, topR - bot, STONE.clone().multiplyScalar(1.1));
          bx(out.detail, at(cp, topR), 0.36, 0.26, 0.08, STONE_DARK);
          for (const sx of [-0.15, 0.15]) bx(out.detail, at(cp, topR + 0.08).addScaledVector(u, sx), 0.08, 0.08, 0.32, POT, true);
          smoke(at(cp, topR + 0.45));
        } else {
          const s2 = 0.22;
          bx(out.detail, at(cp, bot), s2, s2, topR - bot, STONE.clone().multiplyScalar(1.1));
          bx(out.detail, at(cp, topR), s2 + 0.04, s2 + 0.04, 0.06, STONE_DARK);
          smoke(at(cp, topR + 0.1));
        }
      }
    }

    // Upload.
    const set = (mesh, o) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(o.pos, 3));
      if (o.col) geo.setAttribute('color', new THREE.Float32BufferAttribute(o.col, 3));
      if (o.nrm) geo.setAttribute('normal', new THREE.Float32BufferAttribute(o.nrm, 3));
      else geo.computeVertexNormals();
      if (o.surf) geo.setAttribute('surf', new THREE.Float32BufferAttribute(o.surf, 1));
      if (o.uv) geo.setAttribute('surfUv', new THREE.Float32BufferAttribute(o.uv, 2));
      geo.computeBoundingSphere();
      mesh.geometry.dispose();
      mesh.geometry = geo;
    };
    for (const name of Object.keys(out)) set(this.meshes[name], out[name]);
    this.pick.wall = out.wall.pick;
    this.pick.roof = out.roof.pick;
    this.pick.smooth = out.smooth.pick;

    // Colliders: the footprint of every ground-floor block, one convex
    // quarter (corner, edge middle, cell centre, edge middle) at a time, so
    // walls are solid right up to the corners.
    for (const k of this.blocks.keys()) {
      const v = Math.floor(k / 64), L = k % 64;
      if (L !== 0) continue;
      const D = this.datum.get(k);
      for (const qi of g.vertQuads[v]) {
        const q = qi >> 2, i = qi & 3;
        const corners = [0, 1, 2, 3].map((j) => g.quads[q * 4 + j]);
        const pts = [P(v), mid(v, corners[(i + 1) % 4]), center(q), mid(corners[(i + 3) % 4], v)].map((d) => d.multiplyScalar(D));
        const cen = pts.reduce((a, b) => a.add(b), new THREE.Vector3()).multiplyScalar(0.25);
        const up = cen.clone().normalize();
        const ns = [], ds = [];
        for (let j = 0; j < 4; j++) {
          const a = pts[j], b = pts[(j + 1) % 4];
          const n = new THREE.Vector3().subVectors(b, a).cross(up).normalize();
          if (n.dot(cen.clone().sub(a)) > 0) n.negate();
          ns.push(n);
          ds.push(n.dot(a));
        }
        this.colliders.push({ kind: 'poly', p: cen, ns, ds, top: D + LEVEL_H });
      }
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
