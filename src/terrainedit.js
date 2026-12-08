import * as THREE from 'three';

// Ground edits: a height change stored on each build-grid corner, blended
// smoothly between corners, added on top of the planet's own height.
const CELL = 0.04; // bucket size (unit sphere)
const K = 0.034; // blend radius (unit sphere), about 1.5 grid cells
const STORE = 'tw-ground-v1';

const bkey = (x, y, z) => (x + 64) * 16384 + (y + 64) * 128 + (z + 64);

export class TerrainEdit {
  constructor(grid) {
    this.grid = grid;
    this.h = new Float32Array(grid.count);
    this.buckets = new Map();
    const p = grid.pos;
    for (let v = 0; v < grid.count; v++) {
      const k = bkey(Math.floor(p[v * 3] / CELL), Math.floor(p[v * 3 + 1] / CELL), Math.floor(p[v * 3 + 2] / CELL));
      if (!this.buckets.has(k)) this.buckets.set(k, []);
      this.buckets.get(k).push(v);
    }
    this.hot = new Set(); // buckets near any changed corner
    this.offset = this.offset.bind(this);
  }

  // Height change at a unit direction.
  offset(d) {
    if (this.hot.size === 0) return 0;
    const bx = Math.floor(d.x / CELL), by = Math.floor(d.y / CELL), bz = Math.floor(d.z / CELL);
    if (!this.hot.has(bkey(bx, by, bz))) return 0;
    const p = this.grid.pos;
    const h = this.h;
    let sw = 0, sh = 0;
    for (let x = -1; x <= 1; x++)
      for (let y = -1; y <= 1; y++)
        for (let z = -1; z <= 1; z++) {
          const list = this.buckets.get(bkey(bx + x, by + y, bz + z));
          if (!list) continue;
          for (const v of list) {
            const dx = p[v * 3] - d.x, dy = p[v * 3 + 1] - d.y, dz = p[v * 3 + 2] - d.z;
            const q = 1 - (dx * dx + dy * dy + dz * dz) / (K * K);
            if (q <= 0) continue;
            const w = q * q * q;
            sw += w;
            sh += w * h[v];
          }
        }
    return sw > 0 ? sh / sw : 0;
  }

  markHot(v) {
    const p = this.grid.pos;
    const bx = Math.floor(p[v * 3] / CELL), by = Math.floor(p[v * 3 + 1] / CELL), bz = Math.floor(p[v * 3 + 2] / CELL);
    for (let x = -1; x <= 1; x++)
      for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) this.hot.add(bkey(bx + x, by + y, bz + z));
  }

  // Corners within angle radius `ra` of dir, with a soft falloff weight.
  corners(dir, ra) {
    const p = this.grid.pos;
    const n = Math.ceil(ra / CELL) + 1;
    const bx = Math.floor(dir.x / CELL), by = Math.floor(dir.y / CELL), bz = Math.floor(dir.z / CELL);
    const out = [];
    for (let x = -n; x <= n; x++)
      for (let y = -n; y <= n; y++)
        for (let z = -n; z <= n; z++) {
          const list = this.buckets.get(bkey(bx + x, by + y, bz + z));
          if (!list) continue;
          for (const v of list) {
            const dx = p[v * 3] - dir.x, dy = p[v * 3 + 1] - dir.y, dz = p[v * 3 + 2] - dir.z;
            const d = Math.sqrt(dx * dx + dy * dy + dz * dz) / ra;
            if (d >= 1) continue;
            const f = 1 - d * d;
            out.push([v, f * f]);
          }
        }
    return out;
  }

  // One brush tick. mode: raise | lower | flatten | smooth.
  // surface(dir) gives the current ground radius; target is for flatten.
  brush(dir, radiusM, R, mode, strength, surface, target) {
    const ra = radiusM / R;
    const list = this.corners(dir, ra);
    const g = this.grid;
    const tmp = new THREE.Vector3();
    const tmp2 = new THREE.Vector3();
    const changes = [];
    for (const [v, f] of list) {
      let dh = 0;
      if (mode === 'raise') dh = strength * f;
      else if (mode === 'lower') dh = -strength * f;
      else if (mode === 'flatten') {
        const now = surface(g.point(v, tmp));
        dh = (target - now) * Math.min(1, f * 0.35);
      } else if (mode === 'smooth') {
        const now = surface(g.point(v, tmp));
        let avg = 0;
        const nb = g.neighbors[v];
        for (const w of nb) avg += surface(g.point(w, tmp2));
        avg /= nb.length;
        dh = (avg - now) * Math.min(1, f * 0.5);
      }
      changes.push([v, dh]);
    }
    for (const [v, dh] of changes) {
      this.h[v] = THREE.MathUtils.clamp(this.h[v] + dh, -30, 45);
      this.markHot(v);
    }
    return ra;
  }

  load() {
    try {
      const list = JSON.parse(localStorage.getItem(STORE) || '[]');
      for (const [v, h] of list) {
        if (v >= 0 && v < this.h.length) {
          this.h[v] = h;
          this.markHot(v);
        }
      }
    } catch {}
  }
  save() {
    const list = [];
    for (let v = 0; v < this.h.length; v++) if (Math.abs(this.h[v]) > 0.005) list.push([v, Math.round(this.h[v] * 100) / 100]);
    try {
      localStorage.setItem(STORE, JSON.stringify(list));
    } catch {}
  }
}
