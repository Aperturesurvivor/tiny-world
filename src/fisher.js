import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// The fisherman on the harbour pier (public/models/fisher.glb, a plain
// textured mesh), rigged here at load time like the player (see avatar.js)
// and animated by code: he holds a rod in one hand and his basket of fish
// in the other, casts now and then, waits, watches the float and reels in.
//
// Fisher space: origin at the feet, facing -Z, +Y up. A joint's rotation.x
// that is positive swings the limb forward.

const URL = `${import.meta.env.BASE_URL}models/fisher.glb`;
const HEIGHT = 1.7;

// Joints in model units (x, y); z comes from the mesh. The model faces +Z,
// arms held out and down (A pose). The basket hangs on the model's +x side.
const J = {
  hips: [0, -0.42],
  spine: [0, -0.2],
  chest: [0, 0.1],
  neck: [0, 0.5],
  thigh: [0.17, -0.45],
  knee: [0.17, -0.72],
  ankle: [0.18, -0.92],
  toe: [0.2, -1.0],
  shoulder: [0.27, 0.28],
  elbow: [0.5, 0.11],
  hand: [0.72, -0.07],
};
const CAPS = [
  ['hips', [0, -0.5], [0, -0.2], 0.24, 0],
  ['spine', [0, -0.2], [0, 0.1], 0.26, 0],
  ['chest', [0, 0.1], [0, 0.46], 0.24, 0],
  ['head', [0, 0.56], [0, 0.95], 0.22, 0],
];
for (const s of [1, -1]) {
  const m = ([x, y]) => [x * s, y];
  CAPS.push(
    [`thigh${s}`, m(J.thigh), m(J.knee), 0.11, s],
    [`knee${s}`, m(J.knee), m(J.ankle), 0.1, s],
    [`ankle${s}`, m(J.ankle), m(J.toe), 0.1, s],
    [`shoulder${s}`, m(J.shoulder), m(J.elbow), 0.08, s],
    [`elbow${s}`, m(J.elbow), [J.hand[0] * s * 1.03, J.hand[1] - 0.02], 0.07, s],
  );
}
// Arms come down this far from the A pose.
const ARM_DOWN = 0.8;

function pivot(parent, at, parentAt) {
  const g = new THREE.Group();
  g.position.copy(at).sub(parentAt || new THREE.Vector3());
  parent.add(g);
  return g;
}
const _ab = new THREE.Vector3();
const _ap = new THREE.Vector3();
function segDist(p, a, b) {
  _ab.subVectors(b, a);
  _ap.subVectors(p, a);
  const t = THREE.MathUtils.clamp(_ap.dot(_ab) / _ab.lengthSq(), 0, 1);
  return _ap.addScaledVector(_ab, -t).length();
}
const ease = (x) => x * x * (3 - 2 * x);

export class Fisher {
  constructor() {
    this.group = new THREE.Group();
    this.ready = false;
    this.t = 0;
    this.waterY = -1.3; // water level in fisher space (set by place)
    this.cycle = 6 + Math.random() * 4; // time into the fishing loop
    this.look = { t: 3, y: 0, x: 0, cy: 0, cx: 0 };
    this.buildProps();
    new GLTFLoader().load(URL, (gltf) => this.build(gltf), undefined, (e) => console.warn('fisher model:', e));
  }

  // Stand at dir (unit vector from the planet centre) on a deck at radius r,
  // facing fwd (a tangent). waterR: radius of the sea surface.
  place(dir, fwd, r, waterR) {
    const up = dir.clone().normalize();
    const f = fwd.clone().addScaledVector(up, -fwd.dot(up)).normalize();
    const x = new THREE.Vector3().crossVectors(up, f.clone().negate()).normalize();
    const m = new THREE.Matrix4().makeBasis(x, up, f.clone().negate());
    this.group.quaternion.setFromRotationMatrix(m);
    this.group.position.copy(up).multiplyScalar(r);
    this.R = r;
    this.waterY = waterR - r;
  }

  buildProps() {
    const wood = new THREE.MeshStandardMaterial({ color: '#6b4a2c', roughness: 0.8 });
    const dark = new THREE.MeshStandardMaterial({ color: '#2d2a28', roughness: 0.6 });
    // Rod: a tapered pole with a cork grip and a reel, along +Y of its group
    // (the group sits at the hand; tilted each frame).
    this.rod = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.016, 2.6, 6).translate(0, 1.3 - 0.3, 0), wood);
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.32, 8).translate(0, -0.08, 0), new THREE.MeshStandardMaterial({ color: '#b89064', roughness: 0.9 }));
    const reel = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.04, 10).rotateZ(Math.PI / 2).translate(0, 0.12, 0.05), dark);
    for (const m of [pole, grip, reel]) {
      m.castShadow = true;
      this.rod.add(m);
    }
    this.reel = reel;
    this.tipLocal = new THREE.Vector3(0, 2.3, 0);
    this.group.add(this.rod);
    // Line and float.
    this.LN = 18;
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(this.LN * 3), 3));
    this.line = new THREE.Line(lg, new THREE.LineBasicMaterial({ color: '#e9e4d8', transparent: true, opacity: 0.7 }));
    this.line.frustumCulled = false;
    this.group.add(this.line);
    this.float = new THREE.Group();
    const fl = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), new THREE.MeshStandardMaterial({ color: '#e8402f', roughness: 0.5 }));
    const fw = new THREE.Mesh(new THREE.SphereGeometry(0.051, 10, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.5 }));
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.12).translate(0, 0.07, 0), dark);
    this.float.add(fl, fw, stick);
    this.group.add(this.float);
    // Bucket by his feet.
    const bucket = new THREE.Group();
    const bw = new THREE.MeshStandardMaterial({ color: '#8a5a36', roughness: 0.85 });
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.14, 0.32, 12, 1, true).translate(0, 0.16, 0), bw);
    b.material.side = THREE.DoubleSide;
    const bot = new THREE.Mesh(new THREE.CircleGeometry(0.14, 12).rotateX(-Math.PI / 2).translate(0, 0.01, 0), bw);
    const water = new THREE.Mesh(new THREE.CircleGeometry(0.16, 12).rotateX(-Math.PI / 2).translate(0, 0.24, 0), new THREE.MeshStandardMaterial({ color: '#4f8fae', roughness: 0.2 }));
    for (const y of [0.06, 0.26]) bucket.add(new THREE.Mesh(new THREE.TorusGeometry(0.15 + y * 0.07, 0.008, 4, 16).rotateX(Math.PI / 2).translate(0, y, 0), dark));
    // A fish tail sticking out.
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.14, 4).rotateZ(0.5).translate(0.04, 0.33, 0), new THREE.MeshStandardMaterial({ color: '#9fb4c0', roughness: 0.4, metalness: 0.3 }));
    bucket.add(b, bot, water, tail);
    bucket.traverse((o) => o.isMesh && (o.castShadow = true));
    bucket.position.set(-0.55, 0, -0.1);
    this.group.add(bucket);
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

    const caps = CAPS.map(([name, a, b, r, side]) => ({ name, a: M(...a), b: M(...b), r, side }));
    const names = [...new Set(caps.map((c) => c.name))];
    const skinIndex = new Uint16Array(n * 4);
    const skinWeight = new Float32Array(n * 4);
    const p = new THREE.Vector3();
    const cand = [];
    const hipsI = names.indexOf('hips');
    for (let i = 0; i < n; i++) {
      p.fromBufferAttribute(pos, i);
      // The basket moves with the body (its arm stays still).
      if (p.x > 0.27 && p.x < 0.56 && p.y < 0.02 && p.y > -0.42) {
        skinIndex.set([hipsI, 0, 0, 0], i * 4);
        skinWeight.set([1, 0, 0, 0], i * 4);
        continue;
      }
      cand.length = 0;
      for (const c of caps) {
        if (c.side && Math.sign(p.x) !== c.side && Math.abs(p.x) > 0.03) continue;
        if (c.name === 'head' && p.y < 0.44) continue;
        if (c.name !== 'head' && p.y > 0.6) continue;
        const d = Math.max(0, segDist(p, c.a, c.b) - c.r);
        let w = 1 / Math.pow(d + 0.012, 4);
        if (c.name === 'head') w *= THREE.MathUtils.smoothstep(p.y, 0.44, 0.56) + 1e-6;
        if (c.name === 'chest' && p.y > 0.46) w *= 1 - THREE.MathUtils.smoothstep(p.y, 0.46, 0.58) + 1e-6;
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

    // Model → fisher space: face -Z, feet at 0, scale to HEIGHT.
    const s = HEIGHT / (bb.max.y - bb.min.y);
    const toA = new THREE.Matrix4()
      .makeScale(s, s, s)
      .multiply(new THREE.Matrix4().makeRotationY(Math.PI))
      .multiply(new THREE.Matrix4().makeTranslation(0, -bb.min.y, 0));
    geo.applyMatrix4(toA);
    // The model has no normals (they would light as NaN and blow out).
    geo.computeVertexNormals();
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
    const A = (x, y) => M(x, y).applyMatrix4(toA);

    const root = new THREE.Group();
    this.group.add(root);
    this.body = root;
    const at = { hips: A(...J.hips), spine: A(...J.spine), chest: A(...J.chest), neck: A(...J.neck) };
    this.hipY = at.hips.y;
    this.hips = pivot(root, at.hips);
    this.spine = pivot(this.hips, at.spine, at.hips);
    this.chest = pivot(this.spine, at.chest, at.spine);
    this.neck = pivot(this.chest, at.neck, at.chest);
    const bones = { hips: this.hips, spine: this.spine, chest: this.chest, head: this.neck };
    this.legs = [];
    this.arms = [];
    // Model +x (ms = 1) is the avatar's -x side after the turn.
    for (const ms of [1, -1]) {
      const m = (k) => A(J[k][0] * ms, J[k][1]);
      const thigh = pivot(this.hips, m('thigh'), at.hips);
      const knee = pivot(thigh, m('knee'), m('thigh'));
      const ankle = pivot(knee, m('ankle'), m('knee'));
      const sh = pivot(this.chest, m('shoulder'), at.chest);
      const elbow = pivot(sh, m('elbow'), m('shoulder'));
      const hand = pivot(elbow, m('hand'), m('elbow'));
      Object.assign(bones, { [`thigh${ms}`]: thigh, [`knee${ms}`]: knee, [`ankle${ms}`]: ankle, [`shoulder${ms}`]: sh, [`elbow${ms}`]: elbow });
      this.legs.push({ thigh, knee, ankle });
      this.arms.push({ sh, elbow, hand, side: -ms });
    }
    // arms[0]: basket arm (avatar -x); arms[1]: rod arm (avatar +x).

    const mat = new THREE.MeshStandardMaterial({ map: src.material.map, roughness: 0.85, metalness: 0 });
    const mesh = new THREE.SkinnedMesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    root.add(mesh);
    root.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton(names.map((k) => bones[k])));
    this.mesh = mesh;
    this.ready = true;
  }

  // The fishing loop (seconds): cast, wait, reel in, rest, cast again.
  // Returns rod pitch (from straight up, toward the sea), the float's
  // distance out, and whether the float is out on the water.
  loop(t) {
    const CAST = 1.6, WAIT = 14, REEL = 6, REST = 3;
    const T = CAST + WAIT + REEL + REST;
    const c = t % T;
    const k = Math.floor(t / T);
    const far = 4.2 + ((k * 0.618) % 1) * 1.6;
    if (c < CAST) {
      // Back over the shoulder, then a quick flick forward.
      const back = 0.9;
      if (c < back) return { pitch: 0.75 - 0.95 * ease(c / back), dist: 0, out: false, fly: 0 };
      const f = (c - back) / (CAST - back);
      return { pitch: -0.2 + 1.4 * ease(Math.min(1, f * 1.6)), dist: far, out: f > 0.25, fly: THREE.MathUtils.clamp((f - 0.25) / 0.75, 0, 1) };
    }
    if (c < CAST + WAIT) {
      const w = c - CAST;
      // A small twitch of the rod now and then.
      const tw = Math.max(0, Math.sin(w * 0.9) - 0.9) * 2;
      return { pitch: 1.1 - tw * 0.15, dist: far, out: true, fly: 1, bite: w > WAIT - 3 ? (w - (WAIT - 3)) / 3 : 0 };
    }
    if (c < CAST + WAIT + REEL) {
      const r = (c - CAST - WAIT) / REEL;
      return { pitch: 1.1 - 0.35 * ease(r), dist: THREE.MathUtils.lerp(far, 0.8, ease(r)), out: r < 0.96, fly: 1, reel: 1 };
    }
    return { pitch: 0.75, dist: 0, out: false, fly: 0 };
  }

  update(dt) {
    if (dt <= 0) return;
    this.t += dt;
    this.cycle += dt;
    const t = this.t;
    const st = this.loop(this.cycle);
    const sm = 1 - Math.exp(-10 * dt);
    this.pitch = this.pitch === undefined ? st.pitch : this.pitch + (st.pitch - this.pitch) * (st.fly && st.fly < 1 ? 1 : sm);

    // --- Body.
    if (this.ready) {
      const breathe = Math.sin(t * 1.6);
      const shift = Math.sin(t * 0.33) + 0.4 * Math.sin(t * 0.8);
      const castLean = this.pitch < 0.6 ? (0.6 - this.pitch) * 0.12 : 0;
      this.hips.position.y = this.hipY - 0.01 + breathe * 0.004;
      this.hips.position.x = shift * 0.012;
      this.hips.rotation.set(0, -0.08, shift * 0.025);
      this.spine.rotation.set(0.04 - castLean, 0, -shift * 0.025);
      this.chest.rotation.set(0.03 + breathe * 0.02, 0.05, 0);
      // Head: mostly watches the float, sometimes looks round.
      const L = this.look;
      L.t -= dt;
      if (L.t < 0) {
        const round = Math.random() < 0.3;
        L.y = round ? (Math.random() - 0.5) * 1.4 : 0.05;
        L.x = round ? (Math.random() - 0.5) * 0.2 : 0.28;
        L.t = round ? 1.5 + Math.random() * 2 : 3 + Math.random() * 5;
      }
      const kl = 1 - Math.exp(-3 * dt);
      L.cy += (L.y - L.cy) * kl;
      L.cx += (L.x - L.cx) * kl;
      this.neck.rotation.set(L.cx + breathe * 0.01 - 0.04, L.cy, -shift * 0.02);
      for (const [i, lg] of this.legs.entries()) {
        const sgn = i ? 1 : -1;
        lg.thigh.rotation.set(0, 0, sgn * (0.05 + shift * 0.02));
        lg.knee.rotation.x = -0.04;
        lg.ankle.rotation.x = 0;
      }
      // Basket arm: down at the side, a little bent, still.
      const [AB, AR] = this.arms;
      AB.sh.rotation.set(0.05, 0, AB.side * (0.18 - ARM_DOWN));
      AB.elbow.rotation.x = 0.35 + breathe * 0.01;
      // Rod arm: forearm forward holding the rod; it follows the cast.
      const lift = THREE.MathUtils.clamp(1.1 - this.pitch, -0.3, 1.5);
      const reelTurn = st.reel ? Math.sin(t * 9) * 0.05 : 0;
      AR.sh.rotation.set(0.35 + lift * 0.85 + reelTurn, 0, AR.side * (0.25 - ARM_DOWN));
      AR.elbow.rotation.x = 1.05 + lift * 0.25 - reelTurn;
      this.body.updateMatrixWorld(true);
    }

    // --- Rod at the hand, tilted toward the sea by pitch.
    const hand = new THREE.Vector3();
    if (this.ready) {
      this.arms[1].hand.getWorldPosition(hand);
      this.group.worldToLocal(hand);
    } else hand.set(0.32, 1.0, -0.3);
    this.rod.position.copy(hand);
    // pitch: 0 = straight up, π/2 = level toward -Z; a little out to the side.
    this.rod.rotation.set(-this.pitch, 0, -0.12, 'YXZ');
    this.reel.rotation.x = st.reel ? t * 14 : 0;
    this.rod.updateMatrix();
    const tip = this.tipLocal.clone().applyMatrix4(this.rod.matrix);

    // --- Float: on the water out in front, flying out, or hanging at the tip.
    const fwd = new THREE.Vector3(0, 0, -1);
    let fp;
    if (st.out) {
      const d = st.dist;
      const water = new THREE.Vector3(0.25, 0, 0).addScaledVector(fwd, d);
      water.y = this.waterY - (d * d) / (2 * (this.R || 140)) + 0.02;
      // Bob on the waves; dips when a fish nibbles.
      const bite = st.bite ? Math.max(0, Math.sin(t * 11)) * 0.05 * st.bite : 0;
      water.y += Math.sin(t * 1.9) * 0.025 + Math.sin(t * 3.1) * 0.01 - bite;
      if (st.fly < 1) {
        fp = tip.clone().lerp(water, st.fly);
        fp.y += Math.sin(st.fly * Math.PI) * 1.2;
      } else fp = water;
    } else {
      fp = tip.clone();
      fp.y -= 0.45;
      fp.x += Math.sin(t * 1.3) * 0.03;
    }
    this.float.position.copy(fp);

    // --- Line from the tip to the float, with a little sag.
    const arr = this.line.geometry.attributes.position;
    const span = tip.distanceTo(fp);
    const sag = st.out && st.fly >= 1 ? Math.min(0.5, span * 0.06) * (st.reel ? 0.3 : 1) : 0;
    for (let i = 0; i < this.LN; i++) {
      const a = i / (this.LN - 1);
      const q = tip.clone().lerp(fp, a);
      q.y -= Math.sin(a * Math.PI) * sag;
      arr.setXYZ(i, q.x, q.y + (i === this.LN - 1 ? 0.04 : 0), q.z);
    }
    arr.needsUpdate = true;
  }
}
