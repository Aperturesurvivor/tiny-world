import * as THREE from 'three';
import { surfaceRadius, surfaceNormal, tangentBasis } from './planet.js';
import { waterRadius } from './water.js';

const GRAVITY = 7.5;
const WALK = 4.2;
const RUN = 8.2;
const SWIM = 2.8;
const SWIM_FAST = 4.4;
const JUMP = 4.8;
const EYE = 1.65;
const BODY_RADIUS = 0.35;
const SENS = 0.0022;
const STEP = 0.4; // rocks lower than this can be stepped onto
const MAX_SLOPE = 0.5; // cos(60 deg): steeper ground cannot be walked up
const SLOW_FROM = 0.91; // cos(~25 deg): uphill slowdown starts here
const SWIM_DEPTH = 1.3; // feet this far under the surface -> swimming
const FLOAT_DEPTH = 1.38; // where the feet float when idle (eye just above water)

const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _wish = new THREE.Vector3();
const _vt = new THREE.Vector3();
const _diff = new THREE.Vector3();
const _down = new THREE.Vector3();
const _back = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _qp = new THREE.Quaternion();
const _qr = new THREE.Quaternion();
const _x = new THREE.Vector3(1, 0, 0);
const _z = new THREE.Vector3(0, 0, 1);

export class Player {
  constructor(camera, colliders) {
    this.camera = camera;
    this.colliders = colliders;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.forward = new THREE.Vector3();
    this.pitch = 0;
    this.grounded = false;
    this.swimming = false;
    this.sliding = false;
    this.groundNormal = new THREE.Vector3(0, 1, 0);
    this.keys = new Set();
    this.jumpQueued = false;
    this.bobPhase = 0;
    this.bobAmp = 0;
    this.landDip = 0;
    this.roll = 0;
    this.fov = camera.fov;
    this.up = new THREE.Vector3(0, 1, 0);
    this.waterTime = 0;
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

    // Water state
    const surf = waterRadius(up, this.waterTime);
    const feetR = this.pos.length();
    const depth = surf - feetR;
    this.swimming = depth > SWIM_DEPTH;
    const wading = !this.swimming && depth > 0.35;

    let speed;
    if (this.swimming) speed = running ? SWIM_FAST : SWIM;
    else speed = (running ? RUN : WALK) * (wading ? 0.62 : 1);

    let slowed = false;
    // Uphill slowdown: the closer the slope is to the limit, the slower you go up it.
    if (this.grounded && !this.swimming && moving) {
      _down.copy(this.groundNormal).addScaledVector(up, -this.groundNormal.dot(up));
      if (_down.lengthSq() > 1e-6) {
        _down.normalize();
        const uphill = Math.max(0, -_wish.dot(_down)); // 1 = straight uphill
        const steep = THREE.MathUtils.smoothstep(1 - this.groundNormal.dot(up), 1 - SLOW_FROM, 1 - MAX_SLOPE);
        speed *= 1 - uphill * steep * 0.8;
        slowed = uphill * steep > 0.05;
      }
    }

    let vr = this.vel.dot(up);
    _vt.copy(this.vel).addScaledVector(up, -vr);
    // On too-steep ground the legs cannot push uphill, only across or down.
    if (this.grounded && this.sliding) {
      _down.copy(this.groundNormal).addScaledVector(up, -this.groundNormal.dot(up));
      if (_down.lengthSq() > 1e-6) {
        _down.normalize();
        const up_ = _wish.dot(_down);
        if (up_ < 0) _wish.addScaledVector(_down, -up_);
      }
    }
    let accel = this.swimming ? 3.2 : this.grounded && !this.sliding ? 11 : 1.6;
    if (this.grounded && this.sliding) accel = 0.8; // little grip: carried speed lasts
    // Uphill with more speed than the slope allows: lose it gradually, so a
    // run-up carries you further up.
    else if (this.grounded && !this.swimming && slowed && _vt.length() > speed) accel = 2.5;
    _vt.lerp(_wish.multiplyScalar(speed), 1 - Math.exp(-accel * dt));

    // Too steep: gravity pulls you down the slope. Speed you carry in keeps
    // you going up for a moment, then it runs out and you slide back.
    if (this.grounded && this.sliding) {
      _down.copy(this.groundNormal).addScaledVector(up, -this.groundNormal.dot(up));
      if (_down.lengthSq() > 1e-6) {
        _down.normalize();
        const c = this.groundNormal.dot(up);
        _vt.addScaledVector(_down, GRAVITY * Math.sqrt(1 - c * c) * dt);
      }
    }

    let jumped = false;
    if (this.swimming) {
      // Float at the surface; Space swims up, C or Ctrl dives.
      const upKey = k.has('Space');
      const downKey = k.has('KeyC') || k.has('ControlLeft');
      let target;
      if (upKey) target = 2.4;
      else if (downKey) target = -2.4;
      else target = THREE.MathUtils.clamp((surf - FLOAT_DEPTH - feetR) * 3, -2, 2);
      vr += (target - vr) * (1 - Math.exp(-4 * dt));
      this.grounded = false;
    } else {
      if (this.jumpQueued && this.grounded && !this.sliding) {
        vr = JUMP;
        this.grounded = false;
        jumped = true;
      }
      vr -= GRAVITY * (wading ? 0.8 : 1) * dt;
    }
    this.jumpQueued = false;

    this.vel.copy(_vt).addScaledVector(up, vr);
    this.pos.addScaledVector(this.vel, dt);

    // Collisions and ground
    const newUp = _up.copy(this.pos).normalize();
    let ground = surfaceRadius(newUp);
    let onRock = false;
    const fr = this.pos.length();
    for (const c of this.colliders) {
      _diff.copy(this.pos).sub(c.p);
      if (_diff.lengthSq() > 64) continue;
      _diff.addScaledVector(newUp, -_diff.dot(newUp));
      const dx = _diff.length();
      if (c.kind === 'rock') {
        const feetH = fr - c.base;
        if (feetH >= c.top) continue; // above it: nothing to hit
        const surfH = dx < c.r ? c.top * Math.sqrt(1 - (dx / c.r) ** 2) : 0;
        // On top (landed from above, or walking along it).
        if (dx < c.r && feetH >= surfH - 0.12) {
          if (c.base + surfH > ground) {
            ground = c.base + surfH;
            onRock = true;
          }
          continue;
        }
        // Low rocks are stepped onto.
        if (c.top - Math.max(feetH, 0) <= STEP) {
          if (dx < c.r && c.base + surfH > ground) {
            ground = c.base + surfH;
            onRock = true;
          }
          continue;
        }
        const h = Math.max(feetH, 0) / c.top;
        const wallR = c.r * Math.sqrt(Math.max(0, 1 - h * h));
        this.pushOut(dx, wallR + BODY_RADIUS * 0.7, newUp);
      } else {
        this.pushOut(dx, c.r + BODY_RADIUS, newUp);
      }
    }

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
    if (this.grounded && !onRock) {
      surfaceNormal(newUp, this.groundNormal);
      this.sliding = this.groundNormal.dot(newUp) < MAX_SLOPE;
    } else {
      this.groundNormal.copy(newUp);
      this.sliding = false;
    }

    this.updateCamera(dt, newUp, running, moving);
  }

  pushOut(dx, min, up) {
    if (dx >= min || dx < 1e-5) return;
    this.pos.addScaledVector(_diff, (min - dx) / dx);
    const into = this.vel.dot(_diff) / dx;
    if (into < 0) this.vel.addScaledVector(_diff, -into / dx);
  }

  updateCamera(dt, up, running, moving) {
    const tangentSpeed = Math.sqrt(Math.max(0, this.vel.lengthSq() - this.vel.dot(up) ** 2));
    const bobTarget = this.grounded ? Math.min(1, tangentSpeed / RUN) : 0;
    this.bobAmp += (bobTarget - this.bobAmp) * (1 - Math.exp(-8 * dt));
    this.bobPhase += dt * (4 + tangentSpeed * 1.25);
    this.landDip *= Math.exp(-7 * dt);
    const bob = Math.sin(this.bobPhase * 2) * 0.045 * this.bobAmp;
    const sway = Math.cos(this.bobPhase) * 0.025 * this.bobAmp;
    // Gentle roll while swimming.
    const rollTarget = this.swimming ? Math.sin(this.waterTime * 1.3) * 0.035 : 0;
    this.roll += (rollTarget - this.roll) * (1 - Math.exp(-3 * dt));

    const targetFov = running && moving && !this.swimming ? 78 : 70;
    this.fov += (targetFov - this.fov) * (1 - Math.exp(-5 * dt));
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }

    this.up.copy(up);
    _right.crossVectors(this.forward, up).normalize();
    this.camera.position
      .copy(this.pos)
      .addScaledVector(up, EYE + bob - this.landDip)
      .addScaledVector(_right, sway);
    _back.copy(this.forward).negate();
    _m.makeBasis(_right, up, _back);
    _q.setFromRotationMatrix(_m);
    _qp.setFromAxisAngle(_x, this.pitch);
    _qr.setFromAxisAngle(_z, this.roll);
    this.camera.quaternion.copy(_q).multiply(_qp).multiply(_qr);
  }
}
