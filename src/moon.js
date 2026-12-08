import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { fbm, mulberry32 } from './noise.js';
import { jitteredRock } from './planet.js';
import { addWind } from './wind.js';

// A small cratered moon you can fly to and walk on.
export const MOON_RADIUS = 46;

const rand = mulberry32(404);
const craters = [];
for (let i = 0; i < 46; i++) {
  const u = rand() * 2 - 1;
  const t = rand() * Math.PI * 2;
  const s = Math.sqrt(1 - u * u);
  const size = Math.pow(rand(), 2.2); // many small, few big
  const a = 0.07 + size * 0.42; // angular radius
  craters.push({ c: new THREE.Vector3(s * Math.cos(t), u, s * Math.sin(t)), a, cosMax: Math.cos(a * 1.6), depth: a * MOON_RADIUS * 0.22 });
}

export function moonHeight(d) {
  let h = fbm(d.x * 2.2 + 4, d.y * 2.2, d.z * 2.2 - 1, 4, 91) * 3.2;
  h += fbm(d.x * 11, d.y * 11, d.z * 11, 3, 93) * 0.9;
  for (const k of craters) {
    const cd = d.dot(k.c);
    if (cd < k.cosMax) continue;
    const t = Math.acos(Math.min(1, cd)) / k.a;
    // Bowl inside, raised rim around it.
    if (t < 1) h += k.depth * (t * t - 1) * (1 - 0.25 * (1 - t) * (1 - t));
    h += k.depth * 0.42 * Math.exp(-(((t - 1) / 0.28) ** 2));
  }
  return h;
}

// Darkness of crater floors, for the vertex colours.
function craterFloor(d) {
  let f = 0;
  for (const k of craters) {
    const cd = d.dot(k.c);
    if (cd < k.cosMax) continue;
    const t = Math.acos(Math.min(1, cd)) / k.a;
    f = Math.max(f, 1 - THREE.MathUtils.smoothstep(t, 0.55, 1.0));
  }
  return f;
}

const DUST = new THREE.Color('#a8a299');
const DUST_DARK = new THREE.Color('#6b6863');
const FLOOR = new THREE.Color('#5f5b57');

export function buildMoon() {
  const root = new THREE.Group();
  let geo = new THREE.IcosahedronGeometry(1, 64);
  geo.deleteAttribute('normal');
  geo.deleteAttribute('uv');
  geo = mergeVertices(geo);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  const col = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    const grain = fbm(v.x * 40, v.y * 40, v.z * 40, 2, 97) * 0.5 + 0.5;
    const patch = fbm(v.x * 3, v.y * 3, v.z * 3, 3, 95) * 0.5 + 0.5;
    col.copy(DUST).lerp(DUST_DARK, THREE.MathUtils.smoothstep(patch, 0.45, 0.75) * 0.7);
    col.lerp(FLOOR, craterFloor(v) * 0.75);
    col.multiplyScalar(0.8 + grain * 0.4);
    colors.set([col.r, col.g, col.b], i * 3);
    v.multiplyScalar(MOON_RADIUS + moonHeight(v));
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const ground = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, fog: false, flatShading: true }));
  ground.receiveShadow = true;
  ground.castShadow = true;
  root.add(ground);

  // Boulders you can climb on.
  const colliders = [];
  const count = 160;
  const rocks = new THREE.InstancedMesh(
    jitteredRock(),
    addWind(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, flatShading: true, fog: false }), {
      amp: 0,
      base: [-0.55, 0.45],
    }),
    count,
  );
  const r2 = mulberry32(77);
  const d = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const qy = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const Y = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < count; i++) {
    const u = r2() * 2 - 1;
    const t = r2() * Math.PI * 2;
    const sq = Math.sqrt(1 - u * u);
    d.set(sq * Math.cos(t), u, sq * Math.sin(t));
    const big = r2() < 0.15;
    const sc = big ? 1.4 + r2() * 1.8 : 0.3 + r2() * 0.6;
    s.set(sc * (0.8 + r2() * 0.6), sc * (0.5 + r2() * 0.5), sc * (0.8 + r2() * 0.6));
    q.setFromUnitVectors(Y, d).multiply(qy.setFromAxisAngle(Y, r2() * 6.28));
    const base = MOON_RADIUS + moonHeight(d);
    m.compose(d.clone().multiplyScalar(base - sc * 0.25), q, s);
    rocks.setMatrixAt(i, m);
    const g = 0.5 + r2() * 0.18;
    rocks.setColorAt(i, col.setRGB(g, g * 0.97, g * 0.94));
    if (sc > 0.3) {
      colliders.push({
        kind: 'rock',
        p: d.clone().multiplyScalar(base),
        base,
        r: ((s.x + s.z) / 2) * 0.92,
        top: Math.max(0.1, s.y * 0.97 - sc * 0.25),
      });
    }
  }
  rocks.castShadow = true;
  rocks.receiveShadow = true;
  root.add(rocks);

  return { root, colliders };
}
