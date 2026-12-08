import * as THREE from 'three';
import { tangentBasis } from './planet.js';

// The player lives in the local frame of the body whose gravity is strongest
// (see bodies.js). pos / vel / forward / up are in that frame; the camera is
// placed in the world through the body's transform.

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
// Jetpack: hold Space in the air to light it. Then WASD thrusts where you look,
// Space thrusts up, C / Ctrl thrusts down, Shift boosts, X brakes.
const JET_DELAY = 0.28; // seconds in the air before holding Space lights it
const JET_UP = 9; // just beats home gravity (7.5)
const JET_DOWN = 5;
const JET_MOVE = 3.2;
const JET_BOOST = 1.9;
const JET_BRAKE = 5; // X: slow down against the nearest body
const ROLL_SPEED = 1.6; // Q / E in free flight, rad/s
const MATCH_ACC = 6; // R: match velocity with the locked target, m/s^2
const NEAR_IN = 60; // below this altitude the body stays upright
const NEAR_OUT = 70;
// Fuel: seconds of plain thrust. Boost burns 2.5x. Refills on the ground.
const FUEL_MAX = 14;
const FUEL_DELAY = 2.5; // seconds without thrust before it refills
const FUEL_REFILL_AIR = 0.7; // per second, in the air: slow
const FUEL_REFILL_GROUND = 3; // per second, standing
// In flight the mouse turns the whole body (pitch and yaw), Q / E roll.

const _radial = new THREE.Vector3();
const _right = new THREE.Vector3();
const _wish = new THREE.Vector3();
const _vt = new THREE.Vector3();
const _diff = new THREE.Vector3();
const _down = new THREE.Vector3();
const _back = new THREE.Vector3();
const _look = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _thrust = new THREE.Vector3();
const _cam = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _qa = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _qp = new THREE.Quaternion();
const _qr = new THREE.Quaternion();
const _x = new THREE.Vector3(1, 0, 0);
const _z = new THREE.Vector3(0, 0, 1);

export class Player {
  constructor(camera, body) {
    this.camera = camera;
    this.body = body;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.forward = new THREE.Vector3();
    this.pitch = 0;
    this.grounded = false;
    this.swimming = false;
    this.sliding = false;
    this.jet = false;
    this.thrusting = false;
    this.airTime = 0;
    this.groundNormal = new THREE.Vector3(0, 1, 0);
    this.keys = new Set();
    this.jumpQueued = false;
    this.bobPhase = 0;
    this.bobAmp = 0;
    this.landDip = 0;
    this.roll = 0;
    this.fov = camera.fov;
    this.up = new THREE.Vector3(0, 1, 0); // smoothed "up" for the view and controls
    this.waterTime = 0;
    this.worldPos = new THREE.Vector3();
    this.worldUp = new THREE.Vector3(0, 1, 0);
    this.modelQuat = new THREE.Quaternion(); // world orientation of the body model (yaw only)
    this.thirdPerson = false;
    this.facing = new THREE.Vector3(0, 0, -1); // body model heading (third person turns to the movement)
    this.thrustDir = { f: 0, r: 0, u: 0 };
    // For the HUD: the jet's thrust (m/s^2) in the body's frame.
    this.thrustVec = new THREE.Vector3();
    this.fuel = FUEL_MAX;
    this.sinceThrust = 99;
    this.nearBody = true;
    this.target = null; // locked body (F)
    this.matching = false; // R held and still closing the gap
    this.relVel = new THREE.Vector3(); // velocity relative to the target, local frame
    this.fuelMax = FUEL_MAX;
  }

  spawn(dir, faceToward) {
    this.pos.copy(dir).multiplyScalar(this.body.surfaceRadius(dir));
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
    this.jet = false;
    this.updateCamera(0, dir, false, false);
  }

  look(dx, dy) {
    this.forward.applyAxisAngle(this.up, -dx * SENS);
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * SENS, -1.45, 1.45);
  }

  // Move into another body's frame without a jump in position or speed.
  switchBody(nb) {
    const ob = this.body;
    if (nb === ob) return;
    const wp = ob.toWorldPoint(this.pos.clone());
    const wv = ob.toWorldDir(this.vel.clone()).add(ob.velocity);
    const wf = ob.toWorldDir(this.forward.clone());
    const wu = ob.toWorldDir(this.up.clone());
    this.body = nb;
    this.pos.copy(nb.toLocalPoint(wp));
    this.vel.copy(nb.toLocalDir(wv.sub(nb.velocity)));
    this.forward.copy(nb.toLocalDir(wf));
    this.up.copy(nb.toLocalDir(wu));
    this.grounded = false;
  }

  update(dt) {
    const body = this.body;
    const radial = _radial.copy(this.pos).normalize();
    const g = body.gravityAt(this.pos);
    // Near a body (below ~60 m, out again above ~70 m) the body stays upright
    // and the mouse only turns the head. Higher up it is free 6-axis flight.
    const alt = this.altitude();
    if (alt < NEAR_IN) this.nearBody = true;
    else if (alt > NEAR_OUT) this.nearBody = false;
    this.alignUp(radial, dt);
    // Free flight: all mouse pitch turns the body, Q / E roll.
    if (this.jet && !this.nearBody) {
      const excess = this.pitch;
      const roll = (this.keys.has('KeyE') ? 1 : 0) - (this.keys.has('KeyQ') ? 1 : 0);
      if (roll) {
        _qa.setFromAxisAngle(this.forward, roll * ROLL_SPEED * dt);
        this.up.applyQuaternion(_qa).normalize();
      }
      if (excess !== 0) {
        _axis.crossVectors(this.forward, this.up).normalize(); // right
        _qa.setFromAxisAngle(_axis, excess);
        this.up.applyQuaternion(_qa).normalize();
        this.forward.applyQuaternion(_qa).normalize();
        this.pitch -= excess;
      }
    }
    const up = this.up;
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
    const downKey = k.has('KeyC') || k.has('ControlLeft');

    // Water state
    const surf = body.waterRadius ? body.waterRadius(radial, this.waterTime) : -1e9;
    const feetR = this.pos.length();
    const depth = surf - feetR;
    this.swimming = depth > SWIM_DEPTH;
    const wading = !this.swimming && depth > 0.35;

    // Jetpack
    const airborne = !this.grounded && !this.swimming;
    if (airborne) this.airTime += dt;
    else {
      this.airTime = 0;
      this.jet = false;
    }
    const matchKey = k.has('KeyR') && this.target;
    if (airborne && (k.has('Space') || matchKey) && this.airTime > JET_DELAY && this.fuel > 0) this.jet = true;
    this.updateRelVel();
    this.matching = false;
    // Refill after a pause: slowly in the air, faster standing. You cannot
    // keep thrusting forever.
    this.sinceThrust += dt;
    if (this.sinceThrust > FUEL_DELAY) {
      this.fuel = Math.min(FUEL_MAX, this.fuel + (this.grounded ? FUEL_REFILL_GROUND : FUEL_REFILL_AIR) * dt);
    }
    this.thrusting = false;
    this.thrustDir.f = this.thrustDir.r = 0;
    this.thrustVec.set(0, 0, 0);

    let jumped = false;
    if (this.jet) {
      // Near a body: thrust in the upright body frame (W/S along the ground,
      // Space/C straight up/down). Free flight: in the camera frame.
      // No drag, only gravity.
      if (this.nearBody) _look.copy(this.forward);
      else _look.copy(this.forward).multiplyScalar(Math.cos(this.pitch)).addScaledVector(up, Math.sin(this.pitch));
      _thrust.set(0, 0, 0);
      if (k.has('KeyW') || k.has('ArrowUp')) _thrust.add(_look);
      if (k.has('KeyS') || k.has('ArrowDown')) _thrust.sub(_look);
      if (k.has('KeyD') || k.has('ArrowRight')) _thrust.add(_right);
      if (k.has('KeyA') || k.has('ArrowLeft')) _thrust.sub(_right);
      this.thrustDir.f = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
      this.thrustDir.r = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
      if (_thrust.lengthSq() > 0) _thrust.normalize().multiplyScalar(JET_MOVE * (running ? JET_BOOST : 1));
      if (k.has('Space')) _thrust.addScaledVector(up, JET_UP);
      if (downKey) _thrust.addScaledVector(up, -JET_DOWN);
      // R: thrust against the velocity relative to the locked target.
      if (matchKey) {
        const m = this.relVel.length();
        if (m > 0.02) {
          _thrust.addScaledVector(this.relVel, -Math.min(MATCH_ACC, m / dt) / m);
          this.matching = true;
        }
      }
      const sp = this.vel.length();
      if (k.has('KeyX') && sp > 0.01) _thrust.addScaledVector(this.vel, -Math.min(JET_BRAKE, sp / dt) / sp);
      // Fuel burns with thrust; boost burns more. Empty: no thrust at all.
      const burn = Math.min(_thrust.length() / JET_UP, 1.6);
      if (this.fuel <= 0) _thrust.set(0, 0, 0);
      else this.fuel = Math.max(0, this.fuel - burn * (running ? 1.5 : 1) * dt);
      this.thrusting = _thrust.lengthSq() > 0;
      if (this.thrusting) this.sinceThrust = 0;
      this.thrustVec.copy(_thrust);
      this.vel.addScaledVector(_thrust, dt).addScaledVector(radial, -g * dt);
      this.pos.addScaledVector(this.vel, dt);
    } else {
      let speed;
      if (this.swimming) speed = running ? SWIM_FAST : SWIM;
      else speed = (running ? RUN : WALK) * (wading ? 0.62 : 1);

      // Uphill slowdown: the closer the slope is to the limit, the slower you go up it.
      let slowed = false;
      if (this.grounded && !this.swimming && moving) {
        _down.copy(this.groundNormal).addScaledVector(radial, -this.groundNormal.dot(radial));
        if (_down.lengthSq() > 1e-6) {
          _down.normalize();
          const uphill = Math.max(0, -_wish.dot(_down)); // 1 = straight uphill
          const steep = THREE.MathUtils.smoothstep(1 - this.groundNormal.dot(radial), 1 - SLOW_FROM, 1 - MAX_SLOPE);
          speed *= 1 - uphill * steep * 0.8;
          slowed = uphill * steep > 0.05;
        }
      }

      let vr = this.vel.dot(radial);
      _vt.copy(this.vel).addScaledVector(radial, -vr);
      // On too-steep ground the legs cannot push uphill, only across or down.
      if (this.grounded && this.sliding) {
        _down.copy(this.groundNormal).addScaledVector(radial, -this.groundNormal.dot(radial));
        if (_down.lengthSq() > 1e-6) {
          _down.normalize();
          const u = _wish.dot(_down);
          if (u < 0) _wish.addScaledVector(_down, -u);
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
        _down.copy(this.groundNormal).addScaledVector(radial, -this.groundNormal.dot(radial));
        if (_down.lengthSq() > 1e-6) {
          _down.normalize();
          const c = this.groundNormal.dot(radial);
          _vt.addScaledVector(_down, g * Math.sqrt(1 - c * c) * dt);
        }
      }

      if (this.swimming) {
        // Float at the surface; Space swims up, C or Ctrl dives.
        let target;
        if (k.has('Space')) target = 2.4;
        else if (downKey) target = -2.4;
        else target = THREE.MathUtils.clamp((surf - FLOAT_DEPTH - feetR) * 3, -2, 2);
        vr += (target - vr) * (1 - Math.exp(-4 * dt));
        this.grounded = false;
      } else {
        if (this.jumpQueued && this.grounded && !this.sliding) {
          vr = JUMP * Math.sqrt(g / 7.5); // same jump height on every body, longer hang in low gravity
          this.grounded = false;
          jumped = true;
        }
        vr -= g * (wading ? 0.8 : 1) * dt;
      }
      this.vel.copy(_vt).addScaledVector(radial, vr);
      this.pos.addScaledVector(this.vel, dt);
    }
    this.jumpQueued = false;

    // Collisions and ground
    const newUp = _radial.copy(this.pos).normalize();
    let ground = body.surfaceRadius(newUp);
    let onRock = false;
    const fr = this.pos.length();
    for (const c of body.colliders) {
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
    const stick = this.grounded && !jumped && !this.thrusting && r - ground < 0.45 && vrNow <= 0.5;
    if (r <= ground || stick) {
      if (!this.grounded && vrNow < -3) this.landDip = Math.min(0.28, -vrNow * 0.028);
      this.pos.setLength(ground);
      this.vel.addScaledVector(newUp, -vrNow);
      if (!this.grounded && this.jet) this.vel.multiplyScalar(0.3); // landing scrubs flight speed
      this.grounded = true;
    } else {
      this.grounded = false;
    }
    if (this.grounded && !onRock) {
      body.surfaceNormal(newUp, this.groundNormal);
      this.sliding = this.groundNormal.dot(newUp) < MAX_SLOPE;
    } else {
      this.groundNormal.copy(newUp);
      this.sliding = false;
    }

    this.updateCamera(dt, newUp, running, moving);
  }

  // Near a body, turn the body upright (its "up" toward the radial up). The
  // head keeps looking where it looked: only the roll eases out, as the
  // pitch moves into the head. In free flight nothing turns you.
  alignUp(radial, dt) {
    const angle = this.up.angleTo(radial);
    if (angle < 1e-5) return;
    const settled = this.grounded || this.swimming;
    if (!settled && !this.nearBody) return;
    const rate = settled ? 7 : 3;
    const step = Math.min(angle, Math.max(angle * (1 - Math.exp(-rate * dt)), 0.4 * dt));
    _look.copy(this.forward).multiplyScalar(Math.cos(this.pitch)).addScaledVector(this.up, Math.sin(this.pitch));
    _axis.crossVectors(this.up, radial);
    if (_axis.lengthSq() < 1e-10) _axis.crossVectors(this.up, this.forward); // exactly upside down
    _qa.setFromAxisAngle(_axis.normalize(), step);
    this.up.applyQuaternion(_qa).normalize();
    this.forward.applyQuaternion(_qa);
    // Keep the look direction: new forward is the look flattened, new pitch
    // its angle above the horizon.
    const s = _look.dot(this.up);
    _tmp.copy(_look).addScaledVector(this.up, -s);
    if (_tmp.lengthSq() > 1e-6) {
      this.forward.copy(_tmp.normalize());
      this.pitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(s, -1, 1)), -1.45, 1.45);
    }
  }

  pushOut(dx, min, up) {
    if (dx >= min || dx < 1e-5) return;
    this.pos.addScaledVector(_diff, (min - dx) / dx);
    const into = this.vel.dot(_diff) / dx;
    if (into < 0) this.vel.addScaledVector(_diff, -into / dx);
  }

  // Velocity relative to the locked target, in this body's local frame.
  updateRelVel() {
    const t = this.target;
    if (!t || t === this.body) {
      this.relVel.copy(this.vel);
      return;
    }
    this.body.toWorldDir(this.relVel.copy(this.vel)).add(this.body.velocity).sub(t.velocity);
    this.body.toLocalDir(this.relVel);
  }

  // Altitude of the feet above the body's surface.
  altitude() {
    const d = _cam.copy(this.pos).normalize();
    return this.pos.length() - this.body.surfaceRadius(d);
  }

  updateCamera(dt, radial, running, moving) {
    const tangentSpeed = Math.sqrt(Math.max(0, this.vel.lengthSq() - this.vel.dot(radial) ** 2));
    const bobTarget = this.grounded ? Math.min(1, tangentSpeed / RUN) : 0;
    this.bobAmp += (bobTarget - this.bobAmp) * (1 - Math.exp(-8 * dt));
    this.bobPhase += dt * (4 + tangentSpeed * 1.25);
    this.landDip *= Math.exp(-7 * dt);
    const bob = Math.sin(this.bobPhase * 2) * 0.045 * this.bobAmp;
    const sway = Math.cos(this.bobPhase) * 0.025 * this.bobAmp;
    // Gentle roll while swimming.
    const rollTarget = this.swimming ? Math.sin(this.waterTime * 1.3) * 0.035 : 0;
    this.roll += (rollTarget - this.roll) * (1 - Math.exp(-3 * dt));

    const boosting = this.jet && running && this.thrusting;
    const targetFov = (running && moving && !this.swimming && this.grounded) || boosting ? 78 : 70;
    this.fov += (targetFov - this.fov) * (1 - Math.exp(-5 * dt));
    // Near plane grows with height: better depth precision when far from the ground.
    const near = THREE.MathUtils.clamp(this.altitude() * 0.01, 0.08, 2);
    if (Math.abs(this.camera.fov - this.fov) > 0.01 || Math.abs(this.camera.near - near) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.near = near;
      this.camera.updateProjectionMatrix();
    }

    const up = this.up;
    _right.crossVectors(this.forward, up).normalize();
    // Local camera position, then into the world through the body.
    _cam
      .copy(this.pos)
      .addScaledVector(radial, EYE + bob - this.landDip)
      .addScaledVector(_right, sway);
    if (this.thirdPerson) {
      // Behind and a little above the head, along the look direction.
      _look.copy(this.forward).multiplyScalar(Math.cos(this.pitch)).addScaledVector(up, Math.sin(this.pitch));
      _cam.addScaledVector(_look, -4.2).addScaledVector(up, 0.5);
      // Keep the camera above the ground.
      const cr = _cam.length();
      const minR = this.body.surfaceRadius(_diff.copy(_cam).normalize()) + 0.5;
      if (cr < minR) _cam.setLength(minR);
    }
    this.camera.position.copy(this.body.toWorldPoint(_cam));
    _back.copy(this.forward).negate();
    _m.makeBasis(_right, up, _back);
    _q.setFromRotationMatrix(_m);
    // Body heading: first person and flight face the view; third person on the
    // ground turns toward where you move.
    this.facing.addScaledVector(up, -this.facing.dot(up));
    if (this.facing.lengthSq() < 1e-6) this.facing.copy(this.forward);
    this.facing.normalize();
    let want = this.forward;
    if (this.thirdPerson && !this.jet && tangentSpeed > 0.6) {
      want = _diff.copy(this.vel).addScaledVector(up, -this.vel.dot(up)).normalize();
    }
    if (this.thirdPerson && !this.jet && tangentSpeed <= 0.6) want = this.facing;
    this.facing.lerp(want, 1 - Math.exp(-(this.thirdPerson ? 9 : 30) * dt)).normalize();
    _diff.crossVectors(this.facing, up).normalize();
    _m.makeBasis(_diff, up, _look.copy(this.facing).negate());
    this.modelQuat.copy(this.body.quaternion).multiply(_qa.setFromRotationMatrix(_m));
    _qp.setFromAxisAngle(_x, this.pitch);
    _qr.setFromAxisAngle(_z, this.roll);
    this.camera.quaternion.copy(this.body.quaternion).multiply(_q).multiply(_qp).multiply(_qr);

    this.worldPos.copy(this.body.toWorldPoint(_cam.copy(this.pos)));
    this.worldUp.copy(this.body.toWorldDir(_cam.copy(up)));
  }
}
