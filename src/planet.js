import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { fbm, mulberry32 } from './noise.js';

export const RADIUS = 140;
export const SEA = 0; // sea level, as height above RADIUS

// Height above RADIUS for a unit direction. Used for both the mesh and collision.
export function terrainHeight(d) {
  const c = fbm(d.x * 1.3 + 3.1, d.y * 1.3 - 1.7, d.z * 1.3 + 0.5, 5, 11);
  let h = c * 22 + 1.6;
  const r = 1 - Math.abs(fbm(d.x * 3.1 + 9.2, d.y * 3.1, d.z * 3.1 - 4.4, 4, 23));
  h += Math.max(0, c + 0.04) * r * r * r * 46;
  h += fbm(d.x * 14, d.y * 14, d.z * 14, 3, 37) * 0.7;
  return h;
}

export function surfaceRadius(d) {
  return RADIUS + terrainHeight(d);
}

const _t1 = new THREE.Vector3();
const _t2 = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();

export function tangentBasis(up, outA, outB) {
  const ref = Math.abs(up.y) < 0.9 ? _c.set(0, 1, 0) : _c.set(1, 0, 0);
  outA.crossVectors(ref, up).normalize();
  outB.crossVectors(up, outA).normalize();
}

// Geometric surface normal at a unit direction, by finite differences.
export function surfaceNormal(d, out = new THREE.Vector3()) {
  tangentBasis(d, _t1, _t2);
  const e = 0.004;
  const p0 = _a.copy(d).multiplyScalar(surfaceRadius(d));
  const d1 = _b.copy(d).addScaledVector(_t1, e).normalize();
  const p1 = d1.multiplyScalar(surfaceRadius(d1)).sub(p0);
  const d2 = _c.copy(d).addScaledVector(_t2, e).normalize();
  const p2 = d2.multiplyScalar(surfaceRadius(d2)).sub(p0);
  return out.crossVectors(p1, p2).normalize();
}

const SAND = new THREE.Color('#d8c592');
const WET_SAND = new THREE.Color('#9c8a62');
const GRASS_A = new THREE.Color('#5d8a3a');
const GRASS_B = new THREE.Color('#8aa64a');
const MEADOW = new THREE.Color('#b2b35a');
const ROCK = new THREE.Color('#7b7368');
const ROCK_DARK = new THREE.Color('#544e48');
const SNOW = new THREE.Color('#f2f0ea');

export function buildTerrain() {
  let geo = new THREE.IcosahedronGeometry(1, 128);
  geo.deleteAttribute('normal');
  geo.deleteAttribute('uv');
  geo = mergeVertices(geo);

  const pos = geo.attributes.position;
  const heights = new Float32Array(pos.count);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    const h = terrainHeight(v);
    heights[i] = h;
    v.multiplyScalar(RADIUS + h);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();

  const normal = geo.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  const n = new THREE.Vector3();
  const col = new THREE.Color();
  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    n.fromBufferAttribute(normal, i);
    const h = heights[i];
    const slope = n.dot(v); // 1 = flat
    const patch = fbm(v.x * 9, v.y * 9, v.z * 9, 3, 51) * 0.5 + 0.5;
    const grain = fbm(v.x * 60, v.y * 60, v.z * 60, 2, 61) * 0.5 + 0.5;

    if (h < SEA - 0.3) {
      col.copy(WET_SAND).lerp(ROCK_DARK, THREE.MathUtils.clamp(-h / 10, 0, 1));
    } else if (h < SEA + 1.1) {
      col.copy(SAND);
    } else {
      col.copy(GRASS_A).lerp(GRASS_B, patch);
      col.lerp(MEADOW, THREE.MathUtils.smoothstep(patch, 0.68, 0.9) * 0.7);
      const sandBlend = 1 - THREE.MathUtils.smoothstep(h, SEA + 1.1, SEA + 2.0);
      col.lerp(SAND, sandBlend);
    }
    const rockiness = 1 - THREE.MathUtils.smoothstep(slope, 0.78, 0.9);
    const high = THREE.MathUtils.smoothstep(h, 14, 22);
    tmp.copy(ROCK).lerp(ROCK_DARK, grain);
    col.lerp(tmp, Math.max(rockiness, high * 0.85));
    const snow = THREE.MathUtils.smoothstep(h + patch * 4, 26, 30) * THREE.MathUtils.smoothstep(slope, 0.7, 0.85);
    col.lerp(SNOW, snow);
    col.multiplyScalar(0.9 + grain * 0.2);
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }),
  );
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  return mesh;
}

export function buildWater() {
  const geo = new THREE.SphereGeometry(RADIUS + SEA, 160, 120);
  const mat = new THREE.MeshStandardMaterial({
    color: '#2f8c96',
    roughness: 0.12,
    metalness: 0.0,
    transparent: true,
    opacity: 0.78,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;
  return mesh;
}

const _up = new THREE.Vector3(0, 1, 0);

function placeOnSurface(d, sink, scale, yaw, out) {
  const q = new THREE.Quaternion().setFromUnitVectors(_up, d);
  const qy = new THREE.Quaternion().setFromAxisAngle(_up, yaw);
  q.multiply(qy);
  const p = d.clone().multiplyScalar(surfaceRadius(d) - sink);
  out.compose(p, q, scale);
  return out;
}

function randomDir(rand, out) {
  const u = rand() * 2 - 1;
  const t = rand() * Math.PI * 2;
  const s = Math.sqrt(1 - u * u);
  return out.set(s * Math.cos(t), u, s * Math.sin(t));
}

// Trees, rocks and grass tufts. Returns the group and simple cylinder colliders.
export function buildScatter(seed = 7, clearDir = null, clearMeters = 7) {
  const rand = mulberry32(seed);
  const clearCos = Math.cos(clearMeters / RADIUS);
  const blocked = (dir) => clearDir && dir.dot(clearDir) > clearCos;
  const group = new THREE.Group();
  const colliders = [];
  const d = new THREE.Vector3();
  const n = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const s = new THREE.Vector3();

  // Trees: trunk + three stacked cones, shared instance matrices.
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.26, 2.2, 6).translate(0, 1.1, 0);
  const crownGeo = mergeCones();
  const treeCount = 1400;
  const trunks = new THREE.InstancedMesh(
    trunkGeo,
    new THREE.MeshStandardMaterial({ color: '#5b4130', roughness: 1 }),
    treeCount,
  );
  const crowns = new THREE.InstancedMesh(
    crownGeo,
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, flatShading: true }),
    treeCount,
  );
  const crownColor = new THREE.Color();
  let placed = 0;
  for (let tries = 0; placed < treeCount && tries < 60000; tries++) {
    randomDir(rand, d);
    if (blocked(d)) continue;
    const h = terrainHeight(d);
    if (h < SEA + 1.8 || h > 20) continue;
    const forest = fbm(d.x * 4.5 + 2, d.y * 4.5, d.z * 4.5, 3, 71);
    if (forest < 0.02 && rand() > 0.04) continue;
    surfaceNormal(d, n);
    if (n.dot(d) < 0.9) continue;
    const sc = 0.75 + rand() * 0.9;
    s.set(sc, sc * (0.85 + rand() * 0.4), sc);
    placeOnSurface(d, 0.15, s, rand() * Math.PI * 2, m);
    trunks.setMatrixAt(placed, m);
    crowns.setMatrixAt(placed, m);
    crownColor.setHSL(0.27 + rand() * 0.07, 0.45 + rand() * 0.15, 0.2 + rand() * 0.08);
    crowns.setColorAt(placed, crownColor);
    colliders.push({ p: d.clone().multiplyScalar(surfaceRadius(d)), r: 0.28 * sc });
    placed++;
  }
  trunks.count = placed;
  crowns.count = placed;
  for (const mesh of [trunks, crowns]) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // Rocks
  const rockCount = 700;
  const rocks = new THREE.InstancedMesh(
    jitteredRock(),
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95, flatShading: true }),
    rockCount,
  );
  const rockColor = new THREE.Color();
  placed = 0;
  for (let tries = 0; placed < rockCount && tries < 20000; tries++) {
    randomDir(rand, d);
    if (blocked(d)) continue;
    const h = terrainHeight(d);
    if (h < SEA - 2) continue;
    const big = rand() < 0.12;
    const sc = big ? 1.6 + rand() * 2.2 : 0.25 + rand() * 0.7;
    s.set(sc * (0.8 + rand() * 0.6), sc * (0.5 + rand() * 0.5), sc * (0.8 + rand() * 0.6));
    placeOnSurface(d, sc * 0.25, s, rand() * Math.PI * 2, m);
    rocks.setMatrixAt(placed, m);
    const g = 0.42 + rand() * 0.16;
    rockColor.setRGB(g, g * 0.96, g * 0.9);
    rocks.setColorAt(placed, rockColor);
    if (sc > 0.7) colliders.push({ p: d.clone().multiplyScalar(surfaceRadius(d)), r: sc * 0.85 });
    placed++;
  }
  rocks.count = placed;
  rocks.castShadow = true;
  rocks.receiveShadow = true;
  group.add(rocks);

  // Grass tufts
  const tuftCount = 16000;
  const tufts = new THREE.InstancedMesh(
    tuftGeometry(),
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1 }),
    tuftCount,
  );
  const tuftColor = new THREE.Color();
  placed = 0;
  for (let tries = 0; placed < tuftCount && tries < 120000; tries++) {
    randomDir(rand, d);
    if (blocked(d)) continue;
    const h = terrainHeight(d);
    if (h < SEA + 1.6 || h > 16) continue;
    surfaceNormal(d, n);
    if (n.dot(d) < 0.9) continue;
    const sc = 0.5 + rand() * 0.8;
    s.set(sc, sc * (0.7 + rand() * 0.8), sc);
    placeOnSurface(d, 0.05, s, rand() * Math.PI * 2, m);
    tufts.setMatrixAt(placed, m);
    tuftColor.setHSL(0.21 + rand() * 0.07, 0.55, 0.36 + rand() * 0.14);
    tufts.setColorAt(placed, tuftColor);
    placed++;
  }
  tufts.count = placed;
  tufts.receiveShadow = true;
  group.add(tufts);

  return { group, colliders };
}

function mergeCones() {
  const parts = [
    new THREE.ConeGeometry(1.25, 2.2, 7).translate(0, 2.6, 0),
    new THREE.ConeGeometry(1.0, 1.9, 7).translate(0, 3.5, 0),
    new THREE.ConeGeometry(0.7, 1.6, 7).translate(0, 4.4, 0),
  ];
  const merged = mergeGeometriesSimple(parts);
  merged.computeVertexNormals();
  return merged;
}

function mergeGeometriesSimple(geos) {
  const nonIndexed = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  let total = 0;
  for (const g of nonIndexed) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3);
  let o = 0;
  for (const g of nonIndexed) {
    pos.set(g.attributes.position.array, o);
    o += g.attributes.position.array.length;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  return out;
}

function jitteredRock() {
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const p = geo.attributes.position;
  const v = new THREE.Vector3();
  const rand = mulberry32(99);
  const seen = new Map();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const key = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;
    let k = seen.get(key);
    if (k === undefined) {
      k = 0.75 + rand() * 0.45;
      seen.set(key, k);
    }
    v.multiplyScalar(k);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

function tuftGeometry() {
  // Three crossed blades.
  const blades = [];
  for (let i = 0; i < 3; i++) {
    const g = new THREE.BufferGeometry();
    const w = 0.09;
    g.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-w, 0, 0, w, 0, 0, 0.03, 0.55, 0]), 3),
    );
    g.rotateY((i / 3) * Math.PI);
    g.rotateZ((i - 1) * 0.25);
    blades.push(g);
  }
  // Add each blade again with reversed winding so both sides are front faces
  // (DoubleSide would flip the normal and darken the back).
  const reversed = blades.map((g) => {
    const a = g.attributes.position.array;
    const r = new Float32Array(a.length);
    for (let i = 0; i < a.length; i += 9) {
      r.set(a.subarray(i, i + 3), i);
      r.set(a.subarray(i + 6, i + 9), i + 3);
      r.set(a.subarray(i + 3, i + 6), i + 6);
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(r, 3));
    return out;
  });
  const merged = mergeGeometriesSimple([...blades, ...reversed]);
  // Normals point "up" so tufts shade like the ground under them.
  const normals = new Float32Array(merged.attributes.position.count * 3);
  for (let i = 0; i < normals.length; i += 3) normals[i + 1] = 1;
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return merged;
}

// Find a calm grassy spawn direction.
export function findSpawn(seed = 3) {
  const rand = mulberry32(seed);
  const d = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < 20000; i++) {
    randomDir(rand, d);
    const h = terrainHeight(d);
    if (h < SEA + 2.5 || h > 6) continue;
    if (surfaceNormal(d, n).dot(d) < 0.97) continue;
    // Prefer a spot with sea nearby for a view.
    let seaNear = false;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    tangentBasis(d, a, b);
    for (let k = 0; k < 12; k++) {
      const ang = (k / 12) * Math.PI * 2;
      const probe = d.clone().addScaledVector(a, Math.cos(ang) * 0.2).addScaledVector(b, Math.sin(ang) * 0.2).normalize();
      if (terrainHeight(probe) < SEA - 1) seaNear = true;
    }
    if (seaNear) return d.clone();
  }
  return new THREE.Vector3(0, 1, 0);
}
