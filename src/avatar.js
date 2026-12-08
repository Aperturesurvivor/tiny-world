import * as THREE from 'three';

// A small explorer in a padded suit, with a jointed rig and blended poses
// (idle, walk/run, jump/fall, jetpack, swim, landing). Origin at the feet,
// facing -Z, +Y up. Rotation x on a limb pivot: + swings it forward.
const C = {
  suit: '#d4693a',
  suitShade: '#b5532c',
  pad: '#ece3cf',
  strap: '#3a3f45',
  boot: '#4a3a2e',
  pack: '#5d6b70',
  glow: '#7fe6d8',
};

const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, ...o });

function part(geo, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  return m;
}

function pivot(parent, x, y, z) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}

const JOINTS = ['hipsY', 'spineX', 'spineY', 'spineZ', 'neckX', 'thighL', 'thighR', 'kneeL', 'kneeR', 'shXL', 'shXR', 'shZL', 'shZR', 'elbL', 'elbR'];

export class Avatar {
  constructor() {
    const M = {
      suit: std(C.suit),
      suitShade: std(C.suitShade),
      pad: std(C.pad, { roughness: 0.6 }),
      strap: std(C.strap, { roughness: 0.9 }),
      boot: std(C.boot, { roughness: 0.95 }),
      pack: std(C.pack, { roughness: 0.55, metalness: 0.2 }),
      glow: std(C.glow, { emissive: C.glow, emissiveIntensity: 1.4 }),
      visor: new THREE.MeshPhysicalMaterial({
        color: '#12202e',
        roughness: 0.08,
        metalness: 0.1,
        clearcoat: 1,
        clearcoatRoughness: 0.05,
        emissive: '#0d3a4a',
        emissiveIntensity: 0.35,
      }),
    };
    this.group = new THREE.Group();
    const root = this.group;

    // Hips
    this.hips = pivot(root, 0, 0.92, 0);
    this.hips.add(part(new THREE.CapsuleGeometry(0.17, 0.08, 4, 10).rotateZ(Math.PI / 2).scale(1, 1, 0.75), M.suitShade, 0, -0.02, 0));
    this.hips.add(part(new THREE.CylinderGeometry(0.205, 0.2, 0.07, 14).scale(1, 1, 0.78), M.strap, 0, 0.06, 0));
    this.hips.add(part(new THREE.BoxGeometry(0.09, 0.08, 0.05), M.pad, -0.13, 0.05, -0.15)); // pouch

    // Legs: thigh -> knee -> shin -> boot
    this.legs = [-1, 1].map((s) => {
      const thigh = pivot(this.hips, 0.1 * s, -0.03, 0);
      thigh.add(part(new THREE.CapsuleGeometry(0.085, 0.27, 4, 10), M.suit, 0, -0.2, 0));
      const knee = pivot(thigh, 0, -0.41, 0);
      knee.add(part(new THREE.SphereGeometry(0.085, 12, 8), M.pad, 0, 0, -0.025));
      knee.add(part(new THREE.CapsuleGeometry(0.075, 0.25, 4, 10), M.suit, 0, -0.19, 0));
      const ankle = pivot(knee, 0, -0.4, 0);
      ankle.add(part(new THREE.CapsuleGeometry(0.085, 0.1, 4, 10).rotateX(Math.PI / 2).scale(1, 0.75, 1), M.boot, 0, -0.04, -0.04));
      ankle.add(part(new THREE.CylinderGeometry(0.086, 0.09, 0.05, 12), M.strap, 0, 0.03, 0));
      return { thigh, knee, ankle };
    });

    // Spine -> chest -> neck/head, shoulders -> arms
    this.spine = pivot(this.hips, 0, 0.08, 0);
    this.chest = pivot(this.spine, 0, 0, 0);
    this.chest.add(part(new THREE.CapsuleGeometry(0.2, 0.2, 4, 12).scale(1.05, 1, 0.78), M.suit, 0, 0.24, 0));
    this.chest.add(part(new THREE.BoxGeometry(0.2, 0.13, 0.05), M.pad, 0, 0.29, -0.155)); // chest panel
    this.chest.add(part(new THREE.SphereGeometry(0.022, 8, 6), M.glow, 0.05, 0.3, -0.18));
    this.chest.add(part(new THREE.SphereGeometry(0.016, 8, 6), M.glow, -0.02, 0.3, -0.18));
    // Harness straps over the shoulders
    for (const s of [-1, 1]) {
      this.chest.add(part(new THREE.BoxGeometry(0.045, 0.36, 0.33), M.strap, 0.11 * s, 0.27, 0.0));
    }
    // Backpack with two tanks and nozzles
    const pack = pivot(this.chest, 0, 0.26, 0.2);
    pack.add(part(new THREE.BoxGeometry(0.32, 0.4, 0.14), M.pack));
    for (const s of [-1, 1]) {
      pack.add(part(new THREE.CapsuleGeometry(0.06, 0.26, 4, 10), M.pad, 0.1 * s, 0.01, 0.09));
      pack.add(part(new THREE.CylinderGeometry(0.035, 0.05, 0.08, 10), M.strap, 0.1 * s, -0.24, 0.08));
    }
    this.nozzles = [-1, 1].map((s) => new THREE.Vector3(0.1 * s, -0.28, 0.08));
    this.pack = pack;

    // Head: helmet shell, visor, antenna. Hidden in first person.
    this.neck = pivot(this.chest, 0, 0.47, 0);
    this.head = new THREE.Group();
    this.neck.add(this.head);
    this.head.add(part(new THREE.CylinderGeometry(0.11, 0.13, 0.06, 14), M.strap, 0, 0.0, 0));
    this.head.add(part(new THREE.SphereGeometry(0.235, 24, 18), M.pad, 0, 0.17, 0));
    const visor = part(new THREE.SphereGeometry(0.205, 24, 16, Math.PI * 0.18, Math.PI * 0.64, Math.PI * 0.28, Math.PI * 0.38), M.visor, 0, 0.17, -0.045);
    visor.rotation.y = Math.PI;
    visor.scale.setScalar(1.04);
    this.head.add(visor);
    this.head.add(part(new THREE.CylinderGeometry(0.01, 0.01, 0.2, 6), M.strap, 0.14, 0.38, 0.06));
    this.head.add(part(new THREE.SphereGeometry(0.026, 8, 6), M.glow, 0.14, 0.48, 0.06));
    for (const s of [-1, 1]) this.head.add(part(new THREE.CylinderGeometry(0.05, 0.05, 0.05, 12).rotateZ(Math.PI / 2), M.suitShade, 0.235 * s, 0.17, 0));

    // Arms: shoulder -> upper arm -> elbow -> forearm -> glove
    this.arms = [-1, 1].map((s) => {
      const sh = pivot(this.chest, 0.27 * s, 0.38, 0);
      sh.add(part(new THREE.SphereGeometry(0.09, 12, 8), M.pad, 0.01 * s, 0.01, 0));
      sh.add(part(new THREE.CapsuleGeometry(0.068, 0.18, 4, 10), M.suit, 0, -0.15, 0));
      const elbow = pivot(sh, 0, -0.3, 0);
      elbow.add(part(new THREE.SphereGeometry(0.066, 10, 8), M.pad, 0, 0, 0.01));
      elbow.add(part(new THREE.CapsuleGeometry(0.062, 0.16, 4, 10), M.suit, 0, -0.13, 0));
      elbow.add(part(new THREE.SphereGeometry(0.075, 10, 8).scale(0.9, 1.1, 0.8), M.pad, 0, -0.29, 0));
      return { sh, elbow };
    });

    // Jet flames (one per nozzle), in pack space.
    const flameMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffb25c').multiplyScalar(2.4),
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreMat = flameMat.clone();
    coreMat.color = new THREE.Color('#fff1c9').multiplyScalar(3);
    const flameGeo = new THREE.ConeGeometry(0.05, 0.5, 10, 1, true).rotateX(Math.PI).translate(0, -0.25, 0);
    const coreGeo = new THREE.ConeGeometry(0.025, 0.28, 8, 1, true).rotateX(Math.PI).translate(0, -0.14, 0);
    this.flames = this.nozzles.map((n) => {
      const f = new THREE.Group();
      f.position.copy(n);
      f.add(new THREE.Mesh(flameGeo, flameMat), new THREE.Mesh(coreGeo, coreMat));
      f.visible = false;
      pack.add(f);
      return f;
    });

    root.traverse((o) => {
      if (o.isMesh && o.material !== flameMat && o.material !== coreMat) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });

    // Materials of the body, for first person (see setFirstPerson).
    this.materials = new Set();
    root.traverse((o) => o.isMesh && this.materials.add(o.material));
    this.firstPerson = null;

    this.t = 0;
    this.phase = 0;
    this.pose = Object.fromEntries(JOINTS.map((j) => [j, 0]));
    this.w = { idle: 1, walk: 0, air: 0, jet: 0, swim: 0 };
    this.flame = 0;
  }

  // First person: draw nothing (no colour, no depth) so the body never blocks
  // the view, but keep casting a shadow (the shadow pass uses its own depth
  // material, which ignores these flags).
  setFirstPerson(on) {
    if (on === this.firstPerson) return;
    this.firstPerson = on;
    for (const m of this.materials) {
      if (m.blending === THREE.AdditiveBlending) continue;
      m.colorWrite = !on;
      m.depthWrite = !on;
      m.depthTest = true;
    }
    for (const f of this.flames) f.children.forEach((c) => (c.material.visible = !on));
  }

  // s: ground speed; run; grounded; swimming; jet; thrust (bool);
  // thrustDir: {f, r, u} in body axes (-1..1); vr: vertical speed;
  // landDip; pitch (camera); firstPerson.
  animate(dt, a) {
    this.t += dt;
    const t = this.t;
    const k = 1 - Math.exp(-10 * dt);
    const airborne = !a.grounded && !a.swimming;
    const target = {
      idle: a.grounded ? 1 - THREE.MathUtils.smoothstep(a.s, 0.15, 1.2) : 0,
      walk: a.grounded ? THREE.MathUtils.smoothstep(a.s, 0.15, 1.2) : 0,
      air: airborne && !a.jet ? 1 : 0,
      jet: a.jet ? 1 : 0,
      swim: a.swimming ? 1 : 0,
    };
    for (const key in this.w) this.w[key] += (target[key] - this.w[key]) * k;

    // Walk cycle advances with distance covered.
    this.phase += dt * Math.max(a.s, 0) * 1.55;
    const ph = this.phase;
    const amp = THREE.MathUtils.lerp(0.5, 0.85, a.run ? 1 : THREE.MathUtils.smoothstep(a.s, 4, 8));
    const P = {};
    for (const j of JOINTS) P[j] = 0;
    const add = (w, pose) => {
      if (w < 0.001) return;
      for (const j in pose) P[j] += pose[j] * w;
    };

    const breathe = Math.sin(t * 1.8);
    add(this.w.idle, {
      hipsY: -0.005 + breathe * 0.004,
      spineX: 0.03 + breathe * 0.012,
      spineZ: Math.sin(t * 0.7) * 0.015,
      neckX: Math.sin(t * 0.5) * 0.04,
      shZL: 0.12,
      shZR: -0.12,
      shXL: 0.05,
      shXR: 0.05,
      elbL: 0.2,
      elbR: 0.2,
      kneeL: -0.06,
      kneeR: -0.06,
    });
    const sL = Math.sin(ph);
    const cL = Math.cos(ph);
    add(this.w.walk, {
      hipsY: -0.035 * amp + Math.abs(cL) * 0.05 * amp,
      spineX: -(0.08 * amp + (amp - 0.5) * 0.5),
      spineY: sL * 0.14 * amp,
      thighL: sL * amp,
      thighR: -sL * amp,
      kneeL: -(0.12 + 1.25 * amp * Math.max(0, cL)),
      kneeR: -(0.12 + 1.25 * amp * Math.max(0, -cL)),
      shXL: -sL * amp * 0.85,
      shXR: sL * amp * 0.85,
      shZL: 0.1,
      shZR: -0.1,
      elbL: 0.35 + amp * 0.5,
      elbR: 0.35 + amp * 0.5,
      neckX: 0.06 * amp,
    });
    // Rising: knees tucked; falling: legs reach down.
    const rise = THREE.MathUtils.clamp(a.vr / 4, -1, 1);
    add(this.w.air, {
      hipsY: 0,
      spineX: -0.08,
      thighL: 0.55 + rise * 0.25,
      thighR: 0.05 + rise * 0.15,
      kneeL: -(0.9 + rise * 0.3),
      kneeR: -(0.35 + rise * 0.2),
      shXL: 0.35,
      shXR: -0.25,
      shZL: 0.55,
      shZR: -0.55,
      elbL: 0.5,
      elbR: 0.4,
    });
    // Jetpack: legs trail behind the thrust, body leans into it.
    const tf = a.thrustDir.f;
    const tr = a.thrustDir.r;
    add(this.w.jet, {
      spineX: -0.35 * tf,
      spineZ: -0.25 * tr,
      thighL: -0.18 - 0.35 * tf + Math.sin(t * 2.1) * 0.05,
      thighR: -0.08 - 0.3 * tf + Math.sin(t * 2.1 + 1) * 0.05,
      kneeL: -0.45 - 0.2 * tf,
      kneeR: -0.3 - 0.2 * tf,
      shXL: 0.15,
      shXR: 0.15,
      shZL: 0.45 - 0.2 * tr,
      shZR: -0.45 - 0.2 * tr,
      elbL: 0.45,
      elbR: 0.45,
      neckX: 0.1,
    });
    // Treading water.
    const sw = Math.sin(t * 3.2);
    add(this.w.swim, {
      hipsY: -0.02,
      spineX: -0.2,
      thighL: 0.35 + sw * 0.35,
      thighR: 0.35 - sw * 0.35,
      kneeL: -0.7 - sw * 0.2,
      kneeR: -0.7 + sw * 0.2,
      shXL: 0.6,
      shXR: 0.6,
      shZL: 0.9 + sw * 0.35,
      shZR: -0.9 - sw * 0.35,
      elbL: 0.5,
      elbR: 0.5,
    });
    // Landing squash.
    const dip = a.landDip;
    P.hipsY -= dip * 0.45;
    P.kneeL -= dip * 2.6;
    P.kneeR -= dip * 2.6;
    P.thighL += dip * 1.3;
    P.thighR += dip * 1.3;
    P.spineX -= dip * 0.8;
    // Head follows the camera pitch a little (third person).
    P.neckX += THREE.MathUtils.clamp(a.pitch, -0.8, 0.8) * 0.45;

    const pose = this.pose;
    const ks = 1 - Math.exp(-18 * dt);
    for (const j of JOINTS) pose[j] += (P[j] - pose[j]) * ks;

    this.hips.position.y = 0.92 + pose.hipsY;
    this.spine.rotation.set(pose.spineX, pose.spineY, pose.spineZ);
    this.neck.rotation.x = pose.neckX - pose.spineX * 0.6; // keep the head steadier than the body
    const [L, R] = this.legs;
    L.thigh.rotation.x = pose.thighL;
    R.thigh.rotation.x = pose.thighR;
    L.knee.rotation.x = pose.kneeL;
    R.knee.rotation.x = pose.kneeR;
    // Feet stay roughly level.
    L.ankle.rotation.x = -(pose.thighL + pose.kneeL) * 0.7;
    R.ankle.rotation.x = -(pose.thighR + pose.kneeR) * 0.7;
    this.hips.rotation.y = -pose.spineY * 0.6;
    const [AL, AR] = this.arms;
    AL.sh.rotation.set(pose.shXL, 0, pose.shZL);
    AR.sh.rotation.set(pose.shXR, 0, pose.shZR);
    AL.elbow.rotation.x = pose.elbL;
    AR.elbow.rotation.x = pose.elbR;

    this.setFirstPerson(a.firstPerson);
    // Flames grow and shrink smoothly; flicker on top.
    this.flame += ((a.thrust ? 1 : 0) - this.flame) * (1 - Math.exp(-14 * dt));
    for (const f of this.flames) {
      f.visible = this.flame > 0.02;
      const fl = this.flame * (0.85 + Math.random() * 0.3) * (a.boost ? 1.5 : 1);
      f.scale.set(0.8 + this.flame * 0.4, fl, 0.8 + this.flame * 0.4);
    }
  }
}
