import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// The player character: a young explorer (public/models/character.glb, a
// plain textured mesh), rigged here at load time and animated by code.
//
// Rig: joints are placed at measured spots on the model (in the model's own
// units, see J below). Every vertex is skinned to the nearest limb "capsules"
// (a bone segment with a thickness), up to four bones, with smooth blends at
// the joints. Legs and arms only take vertices on their own side; the head
// only takes vertices above the neck.
//
// Avatar space: origin at the feet, facing -Z, +Y up. A joint's rotation.x
// that is positive swings the limb forward.

const URL = `${import.meta.env.BASE_URL}models/character.glb`;
export const HEIGHT = 1.32; // metres (20% smaller than the old explorer)

// Joints in model units (x, y); z comes from the mesh. The model faces +Z.
const J = {
  hips: [0, -0.4],
  spine: [0, -0.22],
  chest: [0, 0.05],
  neck: [0, 0.36],
  thigh: [0.13, -0.42],
  knee: [0.15, -0.68],
  ankle: [0.16, -0.9],
  toe: [0.19, -1.0],
  shoulder: [0.22, 0.17],
  elbow: [0.37, 0.03],
  hand: [0.6, -0.22],
};
// Bone capsules for skinning: [bone, from, to, radius, side].
// side: 0 both, 1 / -1 only vertices with that x sign (model space).
const CAPS = [
  ['hips', [0, -0.5], [0, -0.22], 0.2, 0],
  ['spine', [0, -0.22], [0, 0.05], 0.21, 0],
  ['chest', [0, 0.05], [0, 0.33], 0.21, 0],
  ['head', [0, 0.38], [0, 0.95], 0.28, 0],
];
for (const s of [1, -1]) {
  const m = ([x, y]) => [x * s, y];
  CAPS.push(
    [`thigh${s}`, m(J.thigh), m(J.knee), 0.09, s],
    [`knee${s}`, m(J.knee), m(J.ankle), 0.075, s],
    [`ankle${s}`, m(J.ankle), [J.toe[0] * s, J.toe[1]], 0.09, s],
    [`shoulder${s}`, m(J.shoulder), m(J.elbow), 0.06, s],
    [`elbow${s}`, m(J.elbow), m(J.hand), 0.06, s],
  );
}

const POSE_KEYS = [
  'hipsY', 'hipsX', 'hipsRX', 'hipsRY', 'hipsRZ',
  'spineX', 'spineY', 'spineZ', 'chestX', 'chestY', 'chestZ',
  'neckX', 'neckY', 'neckZ',
  'thighL', 'thighR', 'thighZL', 'thighZR', 'kneeL', 'kneeR', 'ankleL', 'ankleR',
  'shXL', 'shXR', 'shZL', 'shZR', 'shYL', 'shYR', 'elbL', 'elbR',
];
// The model's arms are raised (A pose); this brings them to the sides.
const ARM_DOWN = 0.72;

function pivot(parent, at, parentAt) {
  const g = new THREE.Group();
  g.position.copy(at).sub(parentAt || new THREE.Vector3());
  parent.add(g);
  return g;
}

// Distance from p to segment ab.
const _ab = new THREE.Vector3();
const _ap = new THREE.Vector3();
function segDist(p, a, b) {
  _ab.subVectors(b, a);
  _ap.subVectors(p, a);
  const t = THREE.MathUtils.clamp(_ap.dot(_ab) / _ab.lengthSq(), 0, 1);
  return _ap.addScaledVector(_ab, -t).length();
}

export class Avatar {
  constructor() {
    this.group = new THREE.Group();
    this.materials = new Set();
    this.firstPerson = null;
    this.ready = false;
    this.t = 0;
    this.phase = 0;
    this.swimPh = 0;
    this.pose = Object.fromEntries(POSE_KEYS.map((j) => [j, 0]));
    this.w = { idle: 1, walk: 0, air: 0, swim: 0, sit: 0 };
    this.prevFwd = null;
    this.turn = 0;
    this.look = { t: 4, y: 0, x: 0 };
    this.lookY = 0;
    this.lookX = 0;
    new GLTFLoader().load(URL, (gltf) => this.build(gltf), undefined, (e) => console.warn('character model:', e));
  }

  build(gltf) {
    let src = null;
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => {
      if (o.isMesh && !src) src = o;
    });
    const geo = src.geometry.clone();
    geo.applyMatrix4(src.matrixWorld);
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    const pos = geo.attributes.position;
    const n = pos.count;

    // Depth (z) of each joint: the middle of the mesh around it.
    const zAt = (x, y, r = 0.05) => {
      let s = 0, c = 0;
      for (let i = 0; i < n; i++) {
        if (Math.abs(pos.getX(i) - x) < r && Math.abs(pos.getY(i) - y) < r) {
          s += pos.getZ(i);
          c++;
        }
      }
      return c ? s / c : 0;
    };
    const zCache = new Map();
    const M = (x, y) => {
      const k = x + ',' + y;
      if (!zCache.has(k)) zCache.set(k, zAt(x, y));
      return new THREE.Vector3(x, y, zCache.get(k));
    };

    // Skin weights in model space.
    const caps = CAPS.map(([name, a, b, r, side]) => ({ name, a: M(...a), b: M(...b), r, side }));
    const names = [...new Set(caps.map((c) => c.name))];
    const skinIndex = new Uint16Array(n * 4);
    const skinWeight = new Float32Array(n * 4);
    const p = new THREE.Vector3();
    const cand = [];
    for (let i = 0; i < n; i++) {
      p.fromBufferAttribute(pos, i);
      cand.length = 0;
      for (const c of caps) {
        if (c.side && Math.sign(p.x) !== c.side && Math.abs(p.x) > 0.03) continue;
        if (c.name === 'head' && p.y < 0.3) continue;
        if (c.name !== 'head' && p.y > 0.5) continue;
        const d = Math.max(0, segDist(p, c.a, c.b) - c.r);
        let w = 1 / Math.pow(d + 0.012, 4);
        // Soft neck: blend head ↔ chest between 0.3 and 0.45.
        if (c.name === 'head') w *= THREE.MathUtils.smoothstep(p.y, 0.3, 0.42) + 1e-6;
        if (c.name === 'chest' && p.y > 0.33) w *= 1 - THREE.MathUtils.smoothstep(p.y, 0.33, 0.45) + 1e-6;
        cand.push([names.indexOf(c.name), w]);
      }
      cand.sort((x, y) => y[1] - x[1]);
      let sum = 0;
      for (let k = 0; k < 4 && k < cand.length; k++) sum += cand[k][1];
      for (let k = 0; k < 4; k++) {
        skinIndex[i * 4 + k] = k < cand.length ? cand[k][0] : 0;
        skinWeight[i * 4 + k] = k < cand.length && sum > 0 ? cand[k][1] / sum : 0;
      }
    }

    // Model → avatar space: turn to face -Z, feet at 0, scale to HEIGHT.
    const s = HEIGHT / (bb.max.y - bb.min.y);
    const toA = new THREE.Matrix4()
      .makeScale(s, s, s)
      .multiply(new THREE.Matrix4().makeRotationY(Math.PI))
      .multiply(new THREE.Matrix4().makeTranslation(0, -bb.min.y, 0));
    geo.applyMatrix4(toA);
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
    const A = (x, y) => M(x, y).applyMatrix4(toA);

    // Joint pivots. After the turn, the model's +x side is the avatar's -x
    // side; legs[0] / arms[0] ("L") are on the avatar's -x side.
    const root = this.group;
    const at = { hips: A(...J.hips), spine: A(...J.spine), chest: A(...J.chest), neck: A(...J.neck) };
    this.hipY = at.hips.y;
    this.hips = pivot(root, at.hips);
    this.spine = pivot(this.hips, at.spine, at.hips);
    this.chest = pivot(this.spine, at.chest, at.spine);
    this.neck = pivot(this.chest, at.neck, at.chest);
    this.head = this.neck;
    const bones = { hips: this.hips, spine: this.spine, chest: this.chest, head: this.neck };
    this.legs = [];
    this.arms = [];
    for (const ms of [1, -1]) {
      const m = (k) => A(J[k][0] * ms, J[k][1]);
      const thigh = pivot(this.hips, m('thigh'), at.hips);
      const knee = pivot(thigh, m('knee'), m('thigh'));
      const ankle = pivot(knee, m('ankle'), m('knee'));
      const sh = pivot(this.chest, m('shoulder'), at.chest);
      const elbow = pivot(sh, m('elbow'), m('shoulder'));
      Object.assign(bones, { [`thigh${ms}`]: thigh, [`knee${ms}`]: knee, [`ankle${ms}`]: ankle, [`shoulder${ms}`]: sh, [`elbow${ms}`]: elbow });
      this.legs.push({ thigh, knee, ankle });
      this.arms.push({ sh, elbow, side: -ms });
    }

    // A matte look that suits the cel lighting.
    const mat = new THREE.MeshStandardMaterial({ map: src.material.map, roughness: 0.85, metalness: 0 });
    const mesh = new THREE.SkinnedMesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    root.add(mesh);
    // Bind in the rest pose (all joints at zero).
    const saved = root.matrixWorld.clone();
    root.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton(names.map((k) => bones[k])));
    void saved;
    this.mesh = mesh;
    this.materials.add(mat);
    const fp = this.firstPerson;
    this.firstPerson = null;
    if (fp !== null) this.setFirstPerson(fp);
    this.ready = true;
  }

  // First person: draw nothing (no colour, no depth) so the body never blocks
  // the view, but keep casting a shadow (the shadow pass uses its own depth
  // material, which ignores these flags).
  setFirstPerson(on) {
    if (on === this.firstPerson) return;
    this.firstPerson = on;
    for (const m of this.materials) {
      m.colorWrite = !on;
      m.depthWrite = !on;
      m.depthTest = true;
    }
  }

  // s: ground speed; run; grounded; swimming; vr: vertical speed;
  // landDip; pitch (camera); firstPerson.
  animate(dt, a) {
    this.setFirstPerson(a.firstPerson);
    if (!this.ready || dt <= 0) return;
    this.t += dt;
    const t = this.t;
    const { smoothstep, clamp, lerp } = THREE.MathUtils;

    // Turn rate (for leaning into turns), from the body's heading.
    const q = this.group.quaternion;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    if (this.prevFwd) {
      const turn = Math.atan2(new THREE.Vector3().crossVectors(this.prevFwd, fwd).dot(up), this.prevFwd.dot(fwd)) / dt;
      this.turn += (clamp(turn, -4, 4) - this.turn) * (1 - Math.exp(-6 * dt));
    }
    this.prevFwd = fwd;

    const k = 1 - Math.exp(-9 * dt);
    const airborne = !a.grounded && !a.swimming;
    const move = smoothstep(a.s, 0.15, 1.0);
    const sitting = a.seatH !== undefined && a.seatH !== null;
    const target = sitting
      ? { idle: 0, walk: 0, air: 0, swim: 0, sit: 1 }
      : {
          idle: a.grounded ? 1 - move : 0,
          walk: a.grounded ? move : 0,
          air: airborne ? 1 : 0,
          swim: a.swimming ? 1 : 0,
          sit: 0,
        };
    for (const key in this.w) this.w[key] += (target[key] - this.w[key]) * k;

    // Stride: a full cycle (two steps) every ~3 m; short legs, quick steps.
    this.phase += dt * Math.max(a.s, 0) * 2.1;
    const ph = this.phase;
    const run = a.run ? 1 : smoothstep(a.s, 3.5, 7);
    const amp = lerp(0.42, 0.78, run);
    const P = {};
    for (const j of POSE_KEYS) P[j] = 0;
    const add = (w, pose) => {
      if (w < 0.001) return;
      for (const j in pose) P[j] += pose[j] * w;
    };

    // --- Idle: breathing, a slow shift of weight, now and then a look round.
    const breathe = Math.sin(t * 1.7);
    const shift = Math.sin(t * 0.37) + 0.4 * Math.sin(t * 0.91);
    const L = this.look;
    L.t -= dt;
    if (L.t < 0) {
      L.y = Math.random() < 0.35 ? 0 : (Math.random() - 0.5) * 1.3;
      L.x = (Math.random() - 0.6) * 0.25;
      L.t = 2.5 + Math.random() * 4;
    }
    const kl = 1 - Math.exp(-3 * dt);
    this.lookY += (L.y - this.lookY) * kl;
    this.lookX += (L.x - this.lookX) * kl;
    add(this.w.idle, {
      hipsY: -0.008 + breathe * 0.003,
      hipsX: shift * 0.012,
      hipsRZ: shift * 0.03,
      thighZL: -shift * 0.03,
      thighZR: shift * 0.03,
      kneeL: -0.05 - Math.max(0, -shift) * 0.12,
      kneeR: -0.05 - Math.max(0, shift) * 0.12,
      spineZ: -shift * 0.03,
      chestX: 0.02 + breathe * 0.025,
      neckY: this.lookY,
      neckX: this.lookX + breathe * 0.01,
      neckZ: -shift * 0.02,
      shZL: 0.04 + breathe * 0.015,
      shZR: 0.04 + breathe * 0.015,
      shXL: 0.04 + Math.sin(t * 0.8) * 0.02,
      shXR: 0.04 + Math.sin(t * 0.8 + 1) * 0.02,
      elbL: 0.18,
      elbR: 0.18,
    });

    // --- Walk / run: heel strike, roll, push off; hips sway and twist, the
    // chest twists against them, arms swing opposite the legs.
    const sL = Math.sin(ph);
    const cL = Math.cos(ph);
    // Knee: bends most in mid-swing (leg moving forward), a little at contact.
    const swingL = Math.pow(Math.max(0, cL), 1.4);
    const swingR = Math.pow(Math.max(0, -cL), 1.4);
    const kneeB = lerp(1.05, 1.7, run);
    const lean = lerp(0.06, 0.32, run);
    add(this.w.walk, {
      hipsY: -0.012 - 0.02 * run + Math.cos(2 * ph) * lerp(0.012, 0.03, run),
      hipsX: sL * 0.018 * (1 - run * 0.5),
      hipsRY: sL * lerp(0.16, 0.22, run),
      hipsRZ: -sL * 0.06,
      hipsRX: -lean * 0.4,
      spineX: -lean * 0.6,
      spineY: -sL * lerp(0.1, 0.14, run),
      chestY: -sL * lerp(0.1, 0.16, run),
      chestX: -lean * 0.3 + Math.cos(2 * ph) * 0.02,
      spineZ: sL * 0.03,
      neckX: lean * 0.9,
      neckY: sL * lerp(0.12, 0.2, run), // keep looking ahead
      thighL: sL * amp + 0.06 + run * 0.12,
      thighR: -sL * amp + 0.06 + run * 0.12,
      kneeL: -(0.08 + kneeB * swingL * amp + 0.12 * Math.max(0, sL) * (1 - run)),
      kneeR: -(0.08 + kneeB * swingR * amp + 0.12 * Math.max(0, -sL) * (1 - run)),
      // Toe up at heel strike, toe down at push off.
      ankleL: 0.25 * Math.sin(ph + 0.5) * amp,
      ankleR: -0.25 * Math.sin(ph + 0.5) * amp,
      shXL: -sL * amp * lerp(0.75, 1.1, run) + run * 0.1,
      shXR: sL * amp * lerp(0.75, 1.1, run) + run * 0.1,
      shZL: 0.06 + run * 0.08,
      shZR: 0.06 + run * 0.08,
      elbL: lerp(0.3, 1.25, run) + Math.max(0, -sL) * 0.35 * amp,
      elbR: lerp(0.3, 1.25, run) + Math.max(0, sL) * 0.35 * amp,
    });
    // Lean into turns while moving.
    const bank = clamp(this.turn * 0.07, -0.25, 0.25) * this.w.walk;
    P.hipsRZ += bank;
    P.spineZ += bank * 0.6;
    P.neckZ -= bank * 0.8;

    // --- Air: rising tucks the knees and lifts the arms; falling reaches
    // the legs down and spreads the arms.
    const rise = clamp(a.vr / 4, -1, 1);
    const up01 = Math.max(0, rise), down01 = Math.max(0, -rise);
    const flail = Math.sin(t * 9) * 0.12 * down01;
    add(this.w.air, {
      hipsY: 0.02 * up01,
      spineX: -0.12 * up01 + 0.08 * down01,
      chestX: 0.06 * down01,
      neckX: 0.15 * down01 - 0.05 * up01,
      thighL: 0.85 * up01 + 0.25 * down01,
      thighR: 0.3 * up01 - 0.05 * down01,
      kneeL: -(1.2 * up01 + 0.25 * down01),
      kneeR: -(0.7 * up01 + 0.1 * down01),
      ankleL: -0.3 * up01,
      ankleR: -0.2 * up01 - 0.15 * down01,
      shXL: 0.5 * up01 - 0.1 * down01 + flail,
      shXR: -0.2 * up01 - 0.1 * down01 - flail,
      shZL: 0.35 * up01 + 0.95 * down01,
      shZR: 0.5 * up01 + 0.95 * down01,
      elbL: 0.7 * up01 + 0.3 * down01,
      elbR: 0.45 * up01 + 0.3 * down01,
    });

    // --- Swim: a slow breaststroke while treading, faster when moving.
    this.swimPh += dt * lerp(2.2, 3.6, smoothstep(a.s, 0.3, 2.5));
    const sp = this.swimPh;
    const pull = Math.sin(sp), reach = Math.cos(sp), kick = Math.sin(sp + 1.6);
    const moving = smoothstep(a.s, 0.3, 2);
    add(this.w.swim, {
      // Lift the body so the head stays clear of the water while leaning in.
      hipsY: 0.1 + 0.3 * moving,
      hipsRX: -0.28 * moving,
      spineX: -0.2 - 0.22 * moving,
      neckX: 0.3 + 0.4 * moving,
      shXL: 1.0 + 0.35 * reach,
      shXR: 1.0 + 0.35 * reach,
      shZL: 0.35 + 0.55 * pull,
      shZR: 0.35 + 0.55 * pull,
      elbL: 0.6 - 0.35 * reach,
      elbR: 0.6 - 0.35 * reach,
      thighL: 0.45 + 0.35 * kick,
      thighR: 0.45 + 0.35 * kick,
      thighZL: 0.25 + 0.2 * kick,
      thighZR: 0.25 + 0.2 * kick,
      kneeL: -0.8 - 0.5 * Math.max(0, kick),
      kneeR: -0.8 - 0.5 * Math.max(0, kick),
      ankleL: -0.4,
      ankleR: -0.4,
    });

    // --- Sitting: hips down on the seat, thighs level, shins down, hands
    // on the knees, a slow breath and a look round.
    if (sitting) this.seatH = a.seatH;
    add(this.w.sit, {
      hipsY: ((this.seatH ?? 0.47) + 0.06 - this.hipY) / (HEIGHT / 1.65) + breathe * 0.002,
      thighL: 1.5,
      thighR: 1.5,
      thighZL: 0.08,
      thighZR: 0.08,
      kneeL: -1.45,
      kneeR: -1.45,
      spineX: -0.05,
      chestX: 0.04 + breathe * 0.02,
      neckY: this.lookY,
      neckX: this.lookX,
      shXL: 0.55,
      shXR: 0.55,
      shZL: 0.12,
      shZR: 0.12,
      elbL: 0.55,
      elbR: 0.55,
    });

    // Landing squash.
    const dip = a.landDip;
    P.hipsY -= dip * 0.4;
    P.kneeL -= dip * 2.4;
    P.kneeR -= dip * 2.4;
    P.thighL += dip * 1.2;
    P.thighR += dip * 1.2;
    P.ankleL += dip * 1.1;
    P.ankleR += dip * 1.1;
    P.spineX -= dip * 0.7;
    P.shZL += dip * 0.6;
    P.shZR += dip * 0.6;
    // Head follows the camera pitch a little (third person).
    P.neckX += clamp(a.pitch, -0.8, 0.8) * 0.4;

    const pose = this.pose;
    const ks = 1 - Math.exp(-16 * dt);
    for (const j of POSE_KEYS) pose[j] += (P[j] - pose[j]) * ks;
    this.applyPose(pose);
  }

  applyPose(pose) {
    const hs = HEIGHT / 1.65; // poses were tuned for the old, taller body
    this.hips.position.x = pose.hipsX * hs;
    this.hips.position.y = this.hipY + pose.hipsY * hs;
    this.hips.rotation.set(pose.hipsRX, pose.hipsRY, pose.hipsRZ);
    this.spine.rotation.set(pose.spineX, pose.spineY, pose.spineZ);
    this.chest.rotation.set(pose.chestX, pose.chestY, pose.chestZ);
    // The head stays steadier than the body.
    this.neck.rotation.set(
      pose.neckX - (pose.spineX + pose.chestX + pose.hipsRX) * 0.6,
      pose.neckY - (pose.hipsRY + pose.spineY + pose.chestY) * 0.5,
      pose.neckZ - (pose.hipsRZ + pose.spineZ) * 0.5,
    );
    const [LL, LR] = this.legs;
    // thighZ > 0 spreads a leg outward.
    LL.thigh.rotation.set(pose.thighL, 0, -pose.thighZL);
    LR.thigh.rotation.set(pose.thighR, 0, pose.thighZR);
    LL.knee.rotation.x = pose.kneeL;
    LR.knee.rotation.x = pose.kneeR;
    // Feet stay roughly level, plus the heel-toe roll.
    LL.ankle.rotation.x = -(pose.thighL + pose.kneeL + pose.hipsRX) * 0.85 + pose.ankleL;
    LR.ankle.rotation.x = -(pose.thighR + pose.kneeR + pose.hipsRX) * 0.85 + pose.ankleR;
    // Arms: side = avatar x sign of the arm. shZ > 0 lifts an arm outward.
    const [AL, AR] = this.arms;
    AL.sh.rotation.set(pose.shXL, pose.shYL, AL.side * (pose.shZL - ARM_DOWN));
    AR.sh.rotation.set(pose.shXR, pose.shYR, AR.side * (pose.shZR - ARM_DOWN));
    AL.elbow.rotation.x = pose.elbL;
    AR.elbow.rotation.x = pose.elbR;
  }
}
