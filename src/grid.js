import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from './noise.js';

// An uneven grid of four-sided cells over the whole sphere (unit radius).
// 1. Start from a subdivided icosahedron (all triangles).
// 2. Join random pairs of neighbouring triangles into quads.
// 3. Split every polygon into quads (corner, edge middle, centre, edge middle),
//    so every cell has four sides.
// 4. Relax: pull each quad toward a square, many times.
// Buildings sit on the grid's corners (vertices); each cell takes its shape
// from which of its four corners are full.
export function buildGrid({ detail = 23, seed = 5, relax = 40 } = {}) {
  let geo = new THREE.IcosahedronGeometry(1, detail);
  geo.deleteAttribute('normal');
  geo.deleteAttribute('uv');
  geo = mergeVertices(geo, 1e-5);
  const p0 = geo.attributes.position;
  const idx = geo.index.array;
  const pts = [];
  for (let i = 0; i < p0.count; i++) pts.push(new THREE.Vector3().fromBufferAttribute(p0, i).normalize());

  // Triangles, all counter-clockwise seen from outside.
  const tris = [];
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  for (let i = 0; i < idx.length; i += 3) {
    let a = idx[i], b = idx[i + 1], c = idx[i + 2];
    e1.subVectors(pts[b], pts[a]);
    e2.subVectors(pts[c], pts[a]);
    if (e1.cross(e2).dot(pts[a]) < 0) [b, c] = [c, b];
    tris.push([a, b, c]);
  }
  const ekey = (a, b) => (a < b ? a * 1e6 + b : b * 1e6 + a);
  const edgeTris = new Map();
  tris.forEach((t, ti) => {
    for (let k = 0; k < 3; k++) {
      const key = ekey(t[k], t[(k + 1) % 3]);
      if (!edgeTris.has(key)) edgeTris.set(key, []);
      edgeTris.get(key).push(ti);
    }
  });

  // Pair triangles at random.
  const rand = mulberry32(seed);
  const order = tris.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const used = new Uint8Array(tris.length);
  const polys = [];
  for (const ti of order) {
    if (used[ti]) continue;
    const t = tris[ti];
    const options = [];
    for (let k = 0; k < 3; k++) {
      for (const o of edgeTris.get(ekey(t[k], t[(k + 1) % 3]))) if (o !== ti && !used[o]) options.push([k, o]);
    }
    used[ti] = 1;
    if (!options.length) {
      polys.push(t);
      continue;
    }
    const [k, o] = options[Math.floor(rand() * options.length)];
    used[o] = 1;
    const a = t[k], b = t[(k + 1) % 3], c = t[(k + 2) % 3];
    const y = tris[o].find((v) => v !== a && v !== b);
    polys.push([a, y, b, c]);
  }

  // Split each polygon into quads.
  const mids = new Map();
  const mid = (a, b) => {
    const key = ekey(a, b);
    let m = mids.get(key);
    if (m === undefined) {
      m = pts.length;
      pts.push(pts[a].clone().add(pts[b]).normalize());
      mids.set(key, m);
    }
    return m;
  };
  const quads = [];
  for (const poly of polys) {
    const cen = pts.length;
    const c = new THREE.Vector3();
    for (const v of poly) c.add(pts[v]);
    pts.push(c.normalize());
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      quads.push(poly[i], mid(poly[i], poly[(i + 1) % n]), cen, mid(poly[(i + n - 1) % n], poly[i]));
    }
  }

  const N = pts.length;
  const Q = quads.length / 4;
  const pos = new Float32Array(N * 3);
  pts.forEach((p, i) => p.toArray(pos, i * 3));

  // Relax toward squares.
  const force = new Float32Array(N * 3);
  const count = new Uint8Array(N);
  for (let q = 0; q < Q * 4; q++) count[quads[q]]++;
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  const s = new THREE.Vector3();
  const d = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const corner = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let it = 0; it < relax; it++) {
    force.fill(0);
    for (let q = 0; q < Q; q++) {
      c.set(0, 0, 0);
      for (let i = 0; i < 4; i++) {
        corner[i].fromArray(pos, quads[q * 4 + i] * 3);
        c.add(corner[i]);
      }
      c.multiplyScalar(0.25);
      n.copy(c).normalize();
      // Average of the corners, each turned back by i quarter turns.
      s.set(0, 0, 0);
      for (let i = 0; i < 4; i++) {
        d.subVectors(corner[i], c);
        d.addScaledVector(n, -d.dot(n));
        for (let k = 0; k < i; k++) d.cross(n); // v × n = a quarter turn back
        s.add(d);
      }
      s.multiplyScalar(0.25);
      // Ideal square corners: s turned forward by i quarter turns.
      d.copy(s);
      for (let i = 0; i < 4; i++) {
        const v = quads[q * 4 + i];
        tmp.copy(c).add(d).sub(corner[i]);
        force[v * 3] += tmp.x;
        force[v * 3 + 1] += tmp.y;
        force[v * 3 + 2] += tmp.z;
        d.crossVectors(n, d); // n × v = a quarter turn forward
      }
    }
    for (let v = 0; v < N; v++) {
      const k = 0.5 / count[v];
      tmp.fromArray(pos, v * 3);
      tmp.x += force[v * 3] * k;
      tmp.y += force[v * 3 + 1] * k;
      tmp.z += force[v * 3 + 2] * k;
      tmp.normalize().toArray(pos, v * 3);
    }
  }

  // Corners → (quad, corner index) and corner → neighbour corners.
  const vq = Array.from({ length: N }, () => []);
  const vn = Array.from({ length: N }, () => new Set());
  for (let q = 0; q < Q; q++) {
    for (let i = 0; i < 4; i++) {
      const v = quads[q * 4 + i];
      vq[v].push(q * 4 + i);
      vn[v].add(quads[q * 4 + ((i + 1) % 4)]);
      vn[v].add(quads[q * 4 + ((i + 3) % 4)]);
    }
  }
  const neighbors = vn.map((set) => [...set]);

  // Find the nearest corner to a direction (hash of small boxes).
  const CELL = 0.04;
  const buckets = new Map();
  const bkey = (x, y, z) => (x + 64) * 16384 + (y + 64) * 128 + (z + 64);
  for (let v = 0; v < N; v++) {
    const k = bkey(
      Math.floor(pos[v * 3] / CELL),
      Math.floor(pos[v * 3 + 1] / CELL),
      Math.floor(pos[v * 3 + 2] / CELL),
    );
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(v);
  }
  function find(dir) {
    const bx = Math.floor(dir.x / CELL), by = Math.floor(dir.y / CELL), bz = Math.floor(dir.z / CELL);
    let best = -1;
    let bestD = -Infinity;
    for (let x = -1; x <= 1; x++)
      for (let y = -1; y <= 1; y++)
        for (let z = -1; z <= 1; z++) {
          const list = buckets.get(bkey(bx + x, by + y, bz + z));
          if (!list) continue;
          for (const v of list) {
            const dd = pos[v * 3] * dir.x + pos[v * 3 + 1] * dir.y + pos[v * 3 + 2] * dir.z;
            if (dd > bestD) {
              bestD = dd;
              best = v;
            }
          }
        }
    return best;
  }

  const point = (v, out = new THREE.Vector3()) => out.fromArray(pos, v * 3);
  return { pos, quads: Int32Array.from(quads), vertQuads: vq, neighbors, find, point, count: N, quadCount: Q };
}
