import * as THREE from 'three';
import { tangentBasis } from './planet.js';

// A body in the solar system: a planet or moon you can stand on.
// - Terrain, colliders and the player's physics live in the body's local frame
//   (centre at the origin).
// - position / quaternion / velocity place that frame in the world. The home
//   planet stays at the world origin; the day cycle is the sky turning around it.
// - Gravity is full strength up to gRef metres from the centre, then falls off
//   with distance squared. The player feels only the strongest body
//   (patched conics, like Outer Wilds-style small systems).
const _t1 = new THREE.Vector3();
const _t2 = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();

export class Body {
  constructor({ name, radius, gravity, gRef = radius, heightFn, waterRadius = null, colliders = [], root, atmosphere = false }) {
    this.name = name;
    this.radius = radius;
    this.gravity = gravity;
    this.gRef = gRef;
    this.heightFn = heightFn;
    this.waterRadius = waterRadius;
    this.colliders = colliders;
    this.root = root;
    this.atmosphere = atmosphere;
    this.position = new THREE.Vector3();
    this.quaternion = new THREE.Quaternion();
    this.qInv = new THREE.Quaternion();
    this.velocity = new THREE.Vector3();
  }

  surfaceRadius(d) {
    return this.radius + this.heightFn(d);
  }

  surfaceNormal(d, out = new THREE.Vector3()) {
    tangentBasis(d, _t1, _t2);
    const e = 0.004 * (140 / this.radius);
    const p0 = _a.copy(d).multiplyScalar(this.surfaceRadius(d));
    const d1 = _b.copy(d).addScaledVector(_t1, e).normalize();
    const p1 = d1.multiplyScalar(this.surfaceRadius(d1)).sub(p0);
    const d2 = _c.copy(d).addScaledVector(_t2, e).normalize();
    const p2 = d2.multiplyScalar(this.surfaceRadius(d2)).sub(p0);
    return out.crossVectors(p1, p2).normalize();
  }

  gravityAt(localPos) {
    const r = Math.max(localPos.length(), 1);
    return this.gravity * Math.min(1, (this.gRef / r) ** 2);
  }

  // Set the world transform; velocity comes from the change since last time.
  place(pos, quat, dt) {
    if (dt > 0) this.velocity.copy(pos).sub(this.position).divideScalar(dt);
    this.position.copy(pos);
    this.quaternion.copy(quat);
    this.qInv.copy(quat).invert();
    if (this.root) {
      this.root.position.copy(pos);
      this.root.quaternion.copy(quat);
    }
  }

  toWorldPoint(v) {
    return v.applyQuaternion(this.quaternion).add(this.position);
  }
  toLocalPoint(v) {
    return v.sub(this.position).applyQuaternion(this.qInv);
  }
  toWorldDir(v) {
    return v.applyQuaternion(this.quaternion);
  }
  toLocalDir(v) {
    return v.applyQuaternion(this.qInv);
  }
}

// The body whose gravity is strongest at a world position.
const _l = new THREE.Vector3();
export function dominantBody(bodies, worldPos) {
  let best = bodies[0];
  let bestA = -1;
  for (const b of bodies) {
    const a = b.gravityAt(b.toLocalPoint(_l.copy(worldPos)));
    if (a > bestA) {
      bestA = a;
      best = b;
    }
  }
  return best;
}
