import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Big cartoon seabirds that stand about the harbour (public/models/seabird.glb,
// a plain textured mesh). Each gets a neck joint at load time so the head can
// turn; the rest is moved by code: they breathe, look round, preen, waddle to
// a new spot now and then, turn to watch you, and hop away if you come close.
//
// Bird space: origin at the feet, +Y up, facing +Z. A bird lives in an anchor
// frame (a flat patch of deck or quay); it wanders inside a box ax by az
// metres round the anchor.

const URL = `${import.meta.env.BASE_URL}models/seabird.glb`;
const HEIGHT = 0.85;
const ease = (x) => x * x * (3 - 2 * x);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class Seabirds {
  constructor() {
    this.group = new THREE.Group();
    this.birds = [];
    this.geo = null;
    this.mat = null;
    this.t = 0;
    new GLTFLoader().load(URL, (g) => this.load(g), undefined, (e) => console.warn('seabird model:', e));
  }

  // Forget the old spots (the village is rebuilding).
  // colliders: the list the player checks; each bird keeps one there.
  clear(colliders) {
    for (const b of this.birds) this.group.remove(b.anchor);
    this.birds = [];
    this.colliders = colliders;
  }

  // A bird on a flat patch at dir (unit vector), radius r. along: tangent the
  // patch runs along; ax, az: half sizes across and along it; seed: 0..1.
  add(dir, along, r, ax, az, seed) {
    const up = dir.clone().normalize();
    const f = along.clone().addScaledVector(up, -along.dot(up)).normalize();
    const x = new THREE.Vector3().crossVectors(up, f).normalize();
    const anchor = new THREE.Group();
    anchor.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, up, f));
    anchor.position.copy(up).multiplyScalar(r);
    const inner = new THREE.Group();
    anchor.add(inner);
    this.group.add(anchor);
    const b = {
      anchor,
      inner,
      ax,
      az,
      seed,
      pos: new THREE.Vector2((seed - 0.5) * ax, (((seed * 7.31) % 1) - 0.5) * az),
      heading: seed * Math.PI * 2,
      state: 'idle',
      timer: 1 + seed * 4,
      target: new THREE.Vector2(),
      speed: 0,
      hop: 0,
      look: { y: 0, x: 0, cy: 0, cx: 0, t: seed * 3 },
      phase: seed * 10,
      col: { kind: 'tree', p: new THREE.Vector3(), r: 0.22 },
    };
    this.colliders?.push(b.col);
    this.birds.push(b);
    if (this.geo) this.makeMesh(b);
  }

  load(gltf) {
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
    // Neck joint: the middle of the thin part of the neck.
    let nz = 0, nc = 0;
    for (let i = 0; i < n; i++) {
      const y = pos.getY(i);
      if (y > 0.15 && y < 0.25) {
        nz += pos.getZ(i);
        nc++;
      }
    }
    const neck = new THREE.Vector3(0, 0.2, nc ? nz / nc : 0);
    // Head weight rises up the neck.
    const skinIndex = new Uint16Array(n * 4);
    const skinWeight = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const w = THREE.MathUtils.smoothstep(pos.getY(i), 0.12, 0.42);
      skinIndex.set([0, 1, 0, 0], i * 4);
      skinWeight.set([1 - w, w, 0, 0], i * 4);
    }
    const s = HEIGHT / (bb.max.y - bb.min.y);
    const toB = new THREE.Matrix4().makeScale(s, s, s).multiply(new THREE.Matrix4().makeTranslation(0, -bb.min.y, 0));
    geo.applyMatrix4(toB);
    geo.computeVertexNormals();
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
    this.neckAt = neck.applyMatrix4(toB);
    this.geo = geo;
    this.mat = new THREE.MeshStandardMaterial({ map: src.material.map, roughness: 0.9, metalness: 0 });
    for (const b of this.birds) this.makeMesh(b);
  }

  makeMesh(b) {
    const root = new THREE.Group();
    const head = new THREE.Group();
    head.position.copy(this.neckAt);
    root.add(head);
    const mesh = new THREE.SkinnedMesh(this.geo, this.mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    b.inner.add(root, mesh);
    b.inner.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton([root, head]));
    b.root = root;
    b.head = head;
    b.mesh = mesh;
  }

  // player: position in the planet frame, or null when away.
  update(dt, player) {
    if (dt <= 0) return;
    this.t += dt;
    const _p = new THREE.Vector3();
    const _q = new THREE.Quaternion();
    for (const b of this.birds) {
      b.phase += dt;
      // Where is the player, in this bird's patch?
      let near = Infinity, pl = null;
      if (player) {
        _p.copy(player).sub(b.anchor.position).applyQuaternion(_q.copy(b.anchor.quaternion).invert());
        if (Math.abs(_p.y) < 2) {
          pl = new THREE.Vector2(_p.x, _p.z);
          near = pl.distanceTo(b.pos);
        }
      }
      const clampPos = (v) => v.set(THREE.MathUtils.clamp(v.x, -b.ax, b.ax), THREE.MathUtils.clamp(v.y, -b.az, b.az));
      b.timer -= dt;
      // Too close: hop away from the player.
      if (near < 1.3 && b.state !== 'flee') {
        const away = b.pos.clone().sub(pl).normalize();
        b.target.copy(b.pos).addScaledVector(away, 1.4);
        clampPos(b.target);
        if (b.target.distanceTo(b.pos) < 0.4) b.target.set(-Math.sign(pl.x || 1) * b.ax, -Math.sign(pl.y || 1) * b.az);
        b.state = 'flee';
        b.timer = 2;
      }
      if (b.state === 'idle' && b.timer < 0) {
        // Waddle to a new spot.
        b.target.set((Math.random() * 2 - 1) * b.ax, (Math.random() * 2 - 1) * b.az);
        b.state = 'walk';
        b.timer = 8;
      }
      let moving = false;
      if (b.state === 'walk' || b.state === 'flee') {
        const d = b.target.clone().sub(b.pos);
        const L = d.length();
        const want = Math.atan2(d.x, d.y);
        const turn = wrap(want - b.heading);
        b.heading += turn * (1 - Math.exp(-(b.state === 'flee' ? 10 : 4) * dt));
        if (L < 0.06 || b.timer < 0) {
          b.state = 'idle';
          b.timer = 4 + Math.random() * 8;
        } else if (Math.abs(turn) < 0.6) {
          const sp = b.state === 'flee' ? 1.5 : 0.35;
          b.pos.addScaledVector(d, Math.min(L, sp * dt) / L);
          moving = true;
        }
      } else if (pl && near < 3.5) {
        // Watch the player: turn the body a little, the head the rest.
        const want = Math.atan2(pl.x - b.pos.x, pl.y - b.pos.y);
        const turn = wrap(want - b.heading);
        if (Math.abs(turn) > 0.9) b.heading += Math.sign(turn) * Math.min(Math.abs(turn) - 0.9, dt * 2);
      }
      // Hops when fleeing; waddle when walking.
      if (b.state === 'flee' && moving) b.hop = (b.hop + dt * 3.2) % 1;
      else b.hop = 0;
      const hopY = b.hop ? Math.sin(b.hop * Math.PI) * 0.22 : 0;
      const w = moving && b.state === 'walk' ? Math.sin(b.phase * 9) : 0;
      b.inner.position.set(b.pos.x, hopY + Math.abs(w) * 0.015, b.pos.y);
      b.inner.rotation.set(moving ? 0.08 : 0, b.heading, w * 0.1, 'YXZ');
      b.col.p.set(b.pos.x, 0, b.pos.y).applyQuaternion(b.anchor.quaternion).add(b.anchor.position);
      // Head.
      const L = b.look;
      L.t -= dt;
      if (pl && near < 3.5 && b.state !== 'flee') {
        const want = wrap(Math.atan2(pl.x - b.pos.x, pl.y - b.pos.y) - b.heading);
        L.y = THREE.MathUtils.clamp(want, -1.2, 1.2);
        L.x = -0.1;
      } else if (L.t < 0) {
        const r = Math.random();
        if (r < 0.18) {
          // Preen: head down and round to the side.
          L.y = (Math.random() < 0.5 ? -1 : 1) * 1.1;
          L.x = 0.9;
          L.t = 1.2 + Math.random();
        } else {
          L.y = (Math.random() - 0.5) * 1.6;
          L.x = (Math.random() - 0.5) * 0.3;
          L.t = 1 + Math.random() * 3;
        }
      }
      const k = 1 - Math.exp(-(b.state === 'flee' ? 10 : 5) * dt);
      L.cy += (L.y - L.cy) * k;
      L.cx += (L.x - L.cx) * k;
      if (b.head) {
        const breathe = Math.sin(b.phase * 2.1);
        b.head.rotation.set(L.cx + breathe * 0.02 + (moving ? Math.sin(b.phase * 9) * 0.06 : 0), L.cy, 0, 'YXZ');
        b.root.scale.set(1, 1 + breathe * 0.008, 1);
      }
    }
  }
}
