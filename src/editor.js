import * as THREE from 'three';
import { surfaceRadius, tangentBasis } from './planet.js';
import { SEA_R } from './water.js';
import { LEVEL_H, WALL_COLORS } from './buildings.js';

// Build mode: a camera that orbits a point on the planet, click a grid corner
// to add a block, right-click a block to remove it.
const STORE = 'tw-build-v1';

export class Editor {
  constructor({ camera, canvas, grid, buildings, onChange }) {
    this.camera = camera;
    this.canvas = canvas;
    this.grid = grid;
    this.buildings = buildings;
    this.onChange = onChange;
    this.active = false;
    this.focus = new THREE.Vector3(0, 1, 0);
    this.heading = new THREE.Vector3(1, 0, 0);
    this.dist = 42;
    this.tilt = 0.85; // from straight down
    this.color = 0;
    this.undo = [];
    this.keys = new Set();
    this.mouse = new THREE.Vector2();
    this.hasMouse = false;
    this.raycaster = new THREE.Raycaster();
    this.target = null;

    // Hover outline: the target block's footprint at its floor and its top.
    const mat = new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, depthTest: false });
    this.outline = new THREE.LineSegments(new THREE.BufferGeometry(), mat);
    this.outline.renderOrder = 20;
    this.outline.frustumCulled = false;
    this.outline.visible = false;

    this.palette = document.createElement('div');
    this.palette.id = 'palette';
    WALL_COLORS.forEach((c, i) => {
      const b = document.createElement('button');
      b.style.background = '#' + c.getHexString();
      b.title = `Colour ${i + 1}`;
      b.addEventListener('click', () => this.setColor(i));
      this.palette.appendChild(b);
    });
    document.body.appendChild(this.palette);
    this.setColor(0);

    this.load();
    this.bind();
  }

  setColor(i) {
    this.color = i;
    [...this.palette.children].forEach((b, j) => b.classList.toggle('on', j === i));
  }

  load() {
    try {
      const list = JSON.parse(localStorage.getItem(STORE) || '[]');
      this.buildings.load(list);
    } catch {
      this.buildings.load([]);
    }
    this.buildings.rebuild();
  }
  save() {
    try {
      localStorage.setItem(STORE, JSON.stringify(this.buildings.list()));
    } catch {}
  }

  enter(playerPos, playerForward) {
    this.active = true;
    this.focus.copy(playerPos).normalize();
    this.heading.copy(playerForward).addScaledVector(this.focus, -playerForward.dot(this.focus)).normalize();
    if (this.heading.lengthSq() < 0.5) tangentBasis(this.focus, this.heading, new THREE.Vector3());
    this.keys.clear();
    document.body.classList.add('editing');
    if (document.pointerLockElement) document.exitPointerLock();
  }
  exit() {
    this.active = false;
    this.outline.visible = false;
    document.body.classList.remove('editing');
  }

  bind() {
    let down = null;
    const c = this.canvas;
    c.addEventListener('contextmenu', (e) => {
      if (this.active) e.preventDefault();
    });
    c.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      down = { x: e.clientX, y: e.clientY, button: e.button, moved: false, lx: e.clientX, ly: e.clientY };
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', (e) => {
      if (!this.active) return;
      this.setMouse(e);
      if (!down) return;
      const dx = e.clientX - down.lx;
      const dy = e.clientY - down.ly;
      down.lx = e.clientX;
      down.ly = e.clientY;
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) down.moved = true;
      if (!down.moved) return;
      if (down.button === 0) this.pan(-dx, dy);
      else if (down.button === 2) {
        this.turn(-dx * 0.006);
        this.tilt = THREE.MathUtils.clamp(this.tilt - dy * 0.005, 0.15, 1.25);
      }
    });
    c.addEventListener('pointerup', (e) => {
      if (!this.active || !down) return;
      const d = down;
      down = null;
      if (d.moved) return;
      this.setMouse(e);
      this.updateTarget();
      if (d.button === 0) this.place();
      if (d.button === 2) this.erase();
    });
    c.addEventListener(
      'wheel',
      (e) => {
        if (!this.active) return;
        e.preventDefault();
        this.dist = THREE.MathUtils.clamp(this.dist * Math.exp(e.deltaY * 0.0012), 8, 160);
      },
      { passive: false },
    );
    window.addEventListener('keydown', (e) => {
      if (!this.active) return;
      this.keys.add(e.code);
      if (e.code.startsWith('Digit')) {
        const n = Number(e.code.slice(5)) - 1;
        if (n >= 0 && n < WALL_COLORS.length) this.setColor(n);
      }
      if (e.code === 'KeyZ' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        this.doUndo();
      }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  setMouse(e) {
    const r = this.canvas.getBoundingClientRect();
    this.mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.hasMouse = true;
  }

  pan(dx, dy) {
    const R = this.groundR();
    const k = (this.dist * 0.0016) / Math.max(R, 1) * 1.0;
    const right = new THREE.Vector3().crossVectors(this.heading, this.focus);
    this.focus.addScaledVector(right, dx * k).addScaledVector(this.heading, dy * k).normalize();
    this.heading.addScaledVector(this.focus, -this.heading.dot(this.focus)).normalize();
  }
  turn(a) {
    this.heading.applyAxisAngle(this.focus, a);
  }
  groundR() {
    return Math.max(surfaceRadius(this.focus), SEA_R);
  }

  // Camera above the focus point; called each frame in build mode.
  update(dt) {
    const k = this.keys;
    const sp = 260 * dt;
    if (k.has('KeyW')) this.pan(0, sp);
    if (k.has('KeyS')) this.pan(0, -sp);
    if (k.has('KeyA')) this.pan(-sp, 0);
    if (k.has('KeyD')) this.pan(sp, 0);
    if (k.has('KeyQ')) this.turn(1.4 * dt);
    if (k.has('KeyE')) this.turn(-1.4 * dt);

    // Smooth the focus height so the camera does not jump over bumps.
    const want = this.groundR();
    this.focusR = this.focusR === undefined ? want : this.focusR + (want - this.focusR) * (1 - Math.exp(-6 * dt));
    const F = this.focus.clone().multiplyScalar(this.focusR);
    const cam = this.camera;
    cam.position
      .copy(F)
      .addScaledVector(this.focus, this.dist * Math.cos(this.tilt))
      .addScaledVector(this.heading, -this.dist * Math.sin(this.tilt));
    // Keep the camera above the ground.
    const cd = cam.position.clone().normalize();
    const minR = Math.max(surfaceRadius(cd), SEA_R) + 10; // above the tree tops
    if (cam.position.length() < minR) cam.position.setLength(minR);
    cam.up.copy(this.focus);
    cam.lookAt(F);
    if (cam.near !== 0.3 || cam.fov !== 55) {
      cam.near = 0.3;
      cam.fov = 55;
      cam.updateProjectionMatrix();
    }
    this.updateTarget();
    return F;
  }

  // What the mouse points at: a block face or the ground.
  updateTarget() {
    this.target = null;
    if (!this.hasMouse) {
      this.outline.visible = false;
      return;
    }
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.mouse, this.camera);
    const ray = this.raycaster.ray;
    const hitB = this.buildings.raycast(this.raycaster);
    const tGround = this.marchGround(ray, hitB ? hitB.dist : 400);
    if (hitB && (tGround === null || hitB.dist <= tGround)) {
      this.target = { add: hitB.add, remove: [hitB.v, hitB.L] };
    } else if (tGround !== null) {
      const p = ray.at(tGround, new THREE.Vector3());
      const v = this.grid.find(p.normalize());
      this.target = { add: [v, 0], remove: null };
    }
    this.drawOutline();
  }

  marchGround(ray, maxT) {
    const p = new THREE.Vector3();
    const d = new THREE.Vector3();
    const below = (t) => {
      ray.at(t, p);
      const r = p.length();
      d.copy(p).divideScalar(r);
      return r < Math.max(surfaceRadius(d), SEA_R);
    };
    let prev = 0;
    const step = 0.6;
    for (let t = step; t <= maxT; t += step) {
      if (below(t)) {
        let a = prev, b = t;
        for (let i = 0; i < 8; i++) {
          const m = (a + b) / 2;
          if (below(m)) b = m;
          else a = m;
        }
        return b;
      }
      prev = t;
    }
    return null;
  }

  drawOutline() {
    const t = this.target;
    if (!t || !t.add) {
      this.outline.visible = false;
      return;
    }
    const [v, L] = t.add;
    const g = this.grid;
    // Floor height: the block below or beside it decides; new ground blocks
    // use the ground at the corner.
    let r0;
    const below = L > 0 ? this.buildings.floorOf(v, L - 1) : undefined;
    let base = below;
    if (base === undefined && t.remove) base = this.buildings.floorOf(t.remove[0], t.remove[1]);
    if (base === undefined) base = Math.max(surfaceRadius(g.point(v)), SEA_R + 0.3) + 0.12;
    r0 = base + L * LEVEL_H;
    const r1 = r0 + LEVEL_H;
    // Footprint ring: edge middle → cell centre → next edge middle ...
    const ring = [];
    const pv = g.point(v);
    const items = g.vertQuads[v].map((qi) => {
      const q = qi >> 2, i = qi & 3;
      const wn = g.quads[q * 4 + ((i + 1) % 4)];
      const c = new THREE.Vector3();
      for (let j = 0; j < 4; j++) c.add(g.point(g.quads[q * 4 + j]));
      return { m: pv.clone().add(g.point(wn)).normalize(), c: c.normalize() };
    });
    // Order quads around the corner by angle.
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    tangentBasis(pv, e1, e2);
    const ang = (x) => Math.atan2(x.dot(e2), x.dot(e1));
    items.sort((a, b) => ang(a.c) - ang(b.c));
    for (const it of items) ring.push(it.c);
    // Insert edge middles between centres.
    const pts = [];
    const mids = items.map((it) => it.m).sort((a, b) => ang(a) - ang(b));
    const all = [...ring.map((p) => ({ p, a: ang(p) })), ...mids.map((p) => ({ p, a: ang(p) }))].sort((a, b) => a.a - b.a);
    for (const r of [r0 + 0.05, r1]) {
      for (let i = 0; i < all.length; i++) {
        const a = all[i].p, b = all[(i + 1) % all.length].p;
        pts.push(a.x * r, a.y * r, a.z * r, b.x * r, b.y * r, b.z * r);
      }
    }
    for (const x of all) {
      pts.push(x.p.x * (r0 + 0.05), x.p.y * (r0 + 0.05), x.p.z * (r0 + 0.05), x.p.x * r1, x.p.y * r1, x.p.z * r1);
    }
    const geo = this.outline.geometry;
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    geo.attributes.position.needsUpdate = true;
    this.outline.visible = true;
  }

  commit(op) {
    this.undo.push(op);
    if (this.undo.length > 200) this.undo.shift();
    this.buildings.rebuild();
    this.save();
    this.onChange?.();
  }
  place() {
    const t = this.target;
    if (!t || !t.add) return;
    const [v, L] = t.add;
    if (this.buildings.add(v, L, this.color)) this.commit({ type: 'add', v, L, c: this.color });
  }
  erase() {
    const t = this.target;
    if (!t || !t.remove) return;
    const [v, L] = t.remove;
    const c = this.buildings.blocks.get(v * 64 + L);
    if (this.buildings.remove(v, L)) this.commit({ type: 'remove', v, L, c });
  }
  doUndo() {
    const op = this.undo.pop();
    if (!op) return;
    if (op.type === 'add') this.buildings.remove(op.v, op.L);
    else this.buildings.add(op.v, op.L, op.c);
    this.buildings.rebuild();
    this.save();
    this.onChange?.();
  }
}
