import * as THREE from 'three';
import { RADIUS, SEA, terrainHeight, tuftGeometry } from './planet.js';
import { addWind } from './wind.js';

// Dense grass near the player. Tufts come from a fixed grid on an
// equal-angle cube map of the sphere, so they are stable as the field moves.
// Each sample belongs to exactly one cube face, so face seams have no gaps.

const FIELD_R = 26; // metres
const CELL = 0.75; // metres
const PER_CELL = 2;
const REBUILD_AFTER = 4; // metres moved
const MAX = 12000;

const FACES = [
  { n: new THREE.Vector3(1, 0, 0), a: new THREE.Vector3(0, 0, -1), b: new THREE.Vector3(0, 1, 0) },
  { n: new THREE.Vector3(-1, 0, 0), a: new THREE.Vector3(0, 0, 1), b: new THREE.Vector3(0, 1, 0) },
  { n: new THREE.Vector3(0, 1, 0), a: new THREE.Vector3(1, 0, 0), b: new THREE.Vector3(0, 0, -1) },
  { n: new THREE.Vector3(0, -1, 0), a: new THREE.Vector3(1, 0, 0), b: new THREE.Vector3(0, 0, 1) },
  { n: new THREE.Vector3(0, 0, 1), a: new THREE.Vector3(1, 0, 0), b: new THREE.Vector3(0, 1, 0) },
  { n: new THREE.Vector3(0, 0, -1), a: new THREE.Vector3(-1, 0, 0), b: new THREE.Vector3(0, 1, 0) },
];

const K = 4 / Math.PI;
const STEP = (K * CELL) / RADIUS; // grid step in equal-angle uv units

function dominantFace(d) {
  const ax = Math.abs(d.x);
  const ay = Math.abs(d.y);
  const az = Math.abs(d.z);
  if (ax >= ay && ax >= az) return d.x > 0 ? 0 : 1;
  if (ay >= az) return d.y > 0 ? 2 : 3;
  return d.z > 0 ? 4 : 5;
}

function hash(f, i, j, k) {
  let h = Math.imul(f + 1, 0x27d4eb2d) ^ Math.imul(i, 0x165667b1) ^ Math.imul(j, 0x9e3779b1) ^ Math.imul(k + 7, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qy = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _Y = new THREE.Vector3(0, 1, 0);
const _c = new THREE.Color();

export class GrassField {
  constructor(clearDir = null, clearMeters = 1.4) {
    this.mesh = new THREE.InstancedMesh(
      tuftGeometry(),
      addWind(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1 }), { amp: 0.16, height: 0.55, tint: true }),
      MAX,
    );
    this.mesh.count = 0;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.setColorAt(0, _c.set(1, 1, 1));
    this.last = new THREE.Vector3(1e9, 0, 0);
    this.clearDir = clearDir;
    this.clearCos = Math.cos(clearMeters / RADIUS);
  }

  update(playerPos, force = false) {
    if (!force && playerPos.distanceTo(this.last) < REBUILD_AFTER) return;
    this.last.copy(playerPos);
    const pd = playerPos.clone().normalize();
    const maxAng = FIELD_R / RADIUS;
    const cosMax = Math.cos(maxAng);
    const win = Math.ceil(maxAng * K / STEP) + 2;
    let n = 0;
    for (let f = 0; f < 6; f++) {
      const F = FACES[f];
      const dn = pd.dot(F.n);
      if (dn < 0.3) continue;
      const u0 = K * Math.atan(pd.dot(F.a) / dn);
      const v0 = K * Math.atan(pd.dot(F.b) / dn);
      const ic = Math.round(u0 / STEP);
      const jc = Math.round(v0 / STEP);
      for (let i = ic - win; i <= ic + win; i++) {
        for (let j = jc - win; j <= jc + win; j++) {
          for (let k = 0; k < PER_CELL; k++) {
            const u = (i + hash(f, i, j, k * 3)) * STEP;
            const v = (j + hash(f, i, j, k * 3 + 1)) * STEP;
            if (Math.abs(u) > 1 || Math.abs(v) > 1) continue;
            _d.copy(F.n)
              .addScaledVector(F.a, Math.tan(u / K))
              .addScaledVector(F.b, Math.tan(v / K))
              .normalize();
            if (dominantFace(_d) !== f) continue;
            const c = _d.dot(pd);
            if (c < cosMax) continue;
            if (this.clearDir && _d.dot(this.clearDir) > this.clearCos) continue;
            // Thin out toward the edge so the field blends into the sparse grass.
            const dist = Math.acos(Math.min(1, c)) * RADIUS;
            const keep = 1 - THREE.MathUtils.smoothstep(dist, FIELD_R * 0.55, FIELD_R);
            const r2 = hash(f, i, j, k * 3 + 2);
            if (r2 > keep) continue;
            const h = terrainHeight(_d);
            if (h < SEA + 1.5 || h > 17) continue;
            if (n >= MAX) break;
            const sc = 0.4 + r2 * 0.7;
            _s.set(sc, sc * (0.7 + hash(f, j, i, k) * 0.9), sc);
            _q.setFromUnitVectors(_Y, _d);
            _qy.setFromAxisAngle(_Y, r2 * 40);
            _q.multiply(_qy);
            _p.copy(_d).multiplyScalar(RADIUS + h - 0.04);
            _m.compose(_p, _q, _s);
            this.mesh.setMatrixAt(n, _m);
            _c.setHSL(0.22 + hash(j, f, i, k) * 0.07, 0.6, 0.3 + hash(i, j, f, k) * 0.12);
            this.mesh.setColorAt(n, _c);
            n++;
          }
        }
      }
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor.needsUpdate = true;
    return n;
  }
}
