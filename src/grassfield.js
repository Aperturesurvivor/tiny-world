import * as THREE from 'three';
import { RADIUS, SEA, terrainHeight, surfaceNormal, meshSag, tuftGeometry } from './planet.js';
import { addWind } from './wind.js';

// Dense grass near the player.
// - Tufts come from a fixed grid on an equal-angle cube map of the sphere, so
//   they never move when the field is rebuilt. Each sample belongs to exactly
//   one cube face, so face seams have no gaps.
// - The shader shrinks tufts smoothly with camera distance (FADE_START..FADE_END),
//   so nothing pops in at the edge.
// - Rebuilds are spread over several frames into a second buffer, then swapped,
//   so there is no frame hitch. FADE_END leaves margin for the player moving
//   while a rebuild runs.

const FIELD_R = 62; // metres covered by one build
const FADE_START = 30;
const FADE_END = 48;
const CELL = 0.8; // metres
const PER_CELL = 2;
const REBUILD_AFTER = 5; // metres moved
const MAX = 48000;
const BUDGET_MS = 3; // build time per frame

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
const _gn = new THREE.Vector3();

export class GrassField {
  constructor(clearDir = null, clearMeters = 1.4) {
    const mat = addWind(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1 }), {
      amp: 0.16,
      height: 0.55,
      tint: true,
      fade: [FADE_START, FADE_END],
      groundNormal: true,
    });
    this.buffers = [0, 1].map(() => {
      const geo = tuftGeometry();
      geo.setAttribute('aGroundN', new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3));
      const mesh = new THREE.InstancedMesh(geo, mat, MAX);
      mesh.count = 0;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.setColorAt(0, _c.set(1, 1, 1));
      return mesh;
    });
    this.group = new THREE.Group();
    this.group.add(...this.buffers);
    this.active = 0;
    this.job = null;
    this.last = new THREE.Vector3(1e9, 0, 0);
    this.clearDir = clearDir;
    this.clearCos = Math.cos(clearMeters / RADIUS);
  }

  // Call every frame.
  update(playerPos) {
    if (!this.job && playerPos.distanceTo(this.last) >= REBUILD_AFTER) {
      this.last.copy(playerPos);
      const target = this.buffers[1 - this.active];
      this.job = { target, it: this.build(playerPos.clone().normalize(), target) };
    }
    if (this.job) {
      const t0 = performance.now();
      while (performance.now() - t0 < BUDGET_MS) {
        if (this.job.it.next().done) {
          this.swap();
          break;
        }
      }
    }
  }

  // Build the whole field now (first frame, teleports, tests).
  rebuildNow(playerPos) {
    this.last.copy(playerPos);
    const target = this.buffers[1 - this.active];
    const it = this.build(playerPos.clone().normalize(), target);
    while (!it.next().done);
    this.job = { target };
    this.swap();
    return target.count;
  }

  swap() {
    const { target } = this.job;
    target.instanceMatrix.needsUpdate = true;
    target.instanceColor.needsUpdate = true;
    target.geometry.attributes.aGroundN.needsUpdate = true;
    target.visible = true;
    this.buffers[this.active].visible = false;
    this.active = this.buffers.indexOf(target);
    this.job = null;
  }

  *build(pd, mesh) {
    const maxAng = FIELD_R / RADIUS;
    const cosMax = Math.cos(maxAng);
    const win = Math.ceil((maxAng * K) / STEP) + 2;
    const gn = mesh.geometry.attributes.aGroundN;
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
          let haveN = false; // one ground normal and mesh sag per cell
          let sag = 0;
          for (let k = 0; k < PER_CELL; k++) {
            const u = (i + hash(f, i, j, k * 3)) * STEP;
            const v = (j + hash(f, i, j, k * 3 + 1)) * STEP;
            if (Math.abs(u) > 1 || Math.abs(v) > 1) continue;
            _d.copy(F.n)
              .addScaledVector(F.a, Math.tan(u / K))
              .addScaledVector(F.b, Math.tan(v / K))
              .normalize();
            if (dominantFace(_d) !== f) continue;
            if (_d.dot(pd) < cosMax) continue;
            if (this.clearDir && _d.dot(this.clearDir) > this.clearCos) continue;
            if (this.mask && this.mask(_d)) continue;
            const h = terrainHeight(_d);
            if (h < SEA + 1.5 || h > 17) continue;
            if (n >= MAX) continue;
            const r2 = hash(f, i, j, k * 3 + 2);
            const sc = 0.4 + r2 * 0.7;
            _s.set(sc, sc * (0.7 + hash(f, j, i, k) * 0.9), sc);
            _q.setFromUnitVectors(_Y, _d);
            _qy.setFromAxisAngle(_Y, r2 * 40);
            _q.multiply(_qy);
            if (!haveN) {
              surfaceNormal(_d, _gn);
              sag = meshSag(_d, h);
              haveN = true;
            }
            _p.copy(_d).multiplyScalar(RADIUS + h - 0.04 - sag);
            _m.compose(_p, _q, _s);
            mesh.setMatrixAt(n, _m);
            _c.setHSL(0.22 + hash(j, f, i, k) * 0.07, 0.6, 0.3 + hash(i, j, f, k) * 0.12);
            mesh.setColorAt(n, _c);
            gn.setXYZ(n, _gn.x, _gn.y, _gn.z);
            n++;
          }
        }
        yield;
      }
    }
    mesh.count = n;
  }
}
