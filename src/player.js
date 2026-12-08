import * as THREE from 'three';
import { RADIUS, SEA, surfaceRadius, tangentBasis } from './planet.js';

const GRAVITY = 7.5;
const WALK = 4.2;
const RUN = 8.2;
const JUMP = 4.8;
const EYE = 1.65;
const BODY_RADIUS = 0.35;
const SENS = 0.0022;

const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _wish = new THREE.Vector3();
const _vt = new THREE.Vector3();
const _diff = new THREE.Vector3();
const _back = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _qp = new THREE.Quaternion();
const _x = new THREE.Vector3(1, 0, 0);

export class Player {
  constructor(camera, colliders) {
    this.camera = camera;
    this.colliders = colliders;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.forward = new THREE.Vector3();
    this.pitch = 0;
    this.grounded = false;
    this.keys = new Set();
    this.jumpQueued = false;
    this.bobPhase = 0;
    this.bobAmp = 0;
    this.landDip = 0;
    this.fov = camera.fov;
    this.up = new THREE.Vector3(0, 1, 0);
  }

  spawn(dir, faceToward) {
    this.pos.copy(dir).multiplyScalar(surfaceRadius(dir));
    this.vel.set(0, 0, 0);
    this.up.copy(dir);
    if (faceToward) {
      this.forward.copy(faceToward).sub(this.pos);
      this.forward.addScaledVector(dir, -this.forward.dot(dir)).normalize();
    } else {
      tangentBasis(dir, this.forward, _right);
    }
    this.pitch = -0.05;
    this.grounded = true;
  }

  look(dx, dy) {
    this.forward.applyAxisAngle(this.up, -dx * SENS);
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * SENS, -1.45, 1.45);
  }

  update(dt) {
    const up = _up.copy(this.pos).normalize();
    this.up.copy(up);
    // Keep forward on the local tangent plane as we move around the sphere.
    this.forward.addScaledVector(up, -this.forward.dot(up)).normalize();
    _right.crossVectors(this.forward, up).normalize();

    const k = this.keys;
    _wish.set(0, 0, 0);
    if (k.has('KeyW') || k.has('ArrowUp')) _wish.add(this.forward);
    if (k.has('KeyS') || k.has('ArrowDown')) _wish.sub(this.forward);
    if (k.has('KeyD') || k.has('ArrowRight')) _wish.add(_right);
    if (k.has('KeyA') || k.has('ArrowLeft')) _wish.sub(_right);
    const moving = _wish.lengthSq() > 0;
    if (moving) _wish.normalize();

    const running = k.has('ShiftLeft') || k.has('ShiftRight');
    const inWater = this.pos.length() < RADIUS + SEA - 0.6;
    const speed = (running ? RUN : WALK) * (inWater ? 0.5 : 1);

    let vr = this.vel.dot(up);
    _vt.copy(this.vel).addScaledVector(up, -vr);
    const accel = this.grounded ? 11 : 1.6;
    _vt.lerp(_wish.multiplyScalar(speed), 1 - Math.exp(-accel * dt));

    let jumped = false;
    if (this.jumpQueued && this.grounded) {
      vr = JUMP;
      this.grounded = false;
      jumped = true;
    }
    this.jumpQueued = false;
    vr -= GRAVITY * (inWater ? 0.35 : 1) * dt;
    this.vel.copy(_vt).addScaledVector(up, vr);
    this.pos.addScaledVector(this.vel, dt);

    // Push out of tree trunks and large rocks (cylinders along local up).
    for (const c of this.colliders) {
      _diff.copy(this.pos).sub(c.p);
      if (_diff.lengthSq() > 25) continue;
      _diff.addScaledVector(up, -_diff.dot(up));
      const min = c.r + BODY_RADIUS;
      const dist = _diff.length();
      if (dist < min && dist > 1e-5) {
        this.pos.addScaledVector(_diff, (min - dist) / dist);
        const into = this.vel.dot(_diff) / dist;
        if (into < 0) this.vel.addScaledVector(_diff, -into / dist);
      }
    }

    // Ground: snap and stick when walking downhill.
    const newUp = _up.copy(this.pos).normalize();
    const ground = surfaceRadius(newUp);
    const r = this.pos.length();
    const vrNow = this.vel.dot(newUp);
    const stick = this.grounded && !jumped && r - ground < 0.45 && vrNow <= 0.5;
    if (r <= ground || stick) {
      if (!this.grounded && vrNow < -3) this.landDip = Math.min(0.28, -vrNow * 0.028);
      this.pos.setLength(ground);
      this.vel.addScaledVector(newUp, -vrNow);
      this.grounded = true;
    } else {
      this.grounded = false;
    }

    // Camera feel: bob, landing dip, run FOV.
    const tangentSpeed = Math.sqrt(Math.max(0, this.vel.lengthSq() - this.vel.dot(newUp) ** 2));
    const bobTarget = this.grounded ? Math.min(1, tangentSpeed / RUN) : 0;
    this.bobAmp += (bobTarget - this.bobAmp) * (1 - Math.exp(-8 * dt));
    this.bobPhase += dt * (4 + tangentSpeed * 1.25);
    this.landDip *= Math.exp(-7 * dt);
    const bob = Math.sin(this.bobPhase * 2) * 0.045 * this.bobAmp;
    const sway = Math.cos(this.bobPhase) * 0.025 * this.bobAmp;

    const targetFov = running && moving ? 78 : 70;
    this.fov += (targetFov - this.fov) * (1 - Math.exp(-5 * dt));
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }

    this.up.copy(newUp);
    _right.crossVectors(this.forward, newUp).normalize();
    this.camera.position
      .copy(this.pos)
      .addScaledVector(newUp, EYE + bob - this.landDip)
      .addScaledVector(_right, sway);
    _back.copy(this.forward).negate();
    _m.makeBasis(_right, newUp, _back);
    _q.setFromRotationMatrix(_m);
    _qp.setFromAxisAngle(_x, this.pitch);
    this.camera.quaternion.copy(_q).multiply(_qp);
  }
}
