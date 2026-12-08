import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Body } from './bodies.js';
import { texturize, faceUV, SURF } from './textures.js';

// House interiors. Walk into a door and the screen fades to a room built for
// that house (its type, its colours, its shop); walk back out through the
// room's door and you stand on the landing again.
//
// A room lives on its own body: a very large, flat sphere far above the
// house, turned so its "up" is the house's up (so day and night through the
// windows match outside). The player just switches body.
const R = 2000; // body radius: the floor is flat to within a centimetre
const C = (c) => new THREE.Color(c);

function hash(a, b = 0, c = 0) {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const COL = {
  plank: C('#9a6b45'),
  plankB: C('#8a5c3a'),
  plankC: C('#a87a50'),
  beam: C('#5e3b22'),
  wood: C('#8a5a36'),
  woodDark: C('#5e3b22'),
  woodLight: C('#b88a5c'),
  tileA: C('#c46e46'),
  tileB: C('#b5613c'),
  cream: C('#f1e6cf'),
  stone: C('#b8ab92'),
  stoneDark: C('#7d7362'),
  iron: C('#3a3430'),
  linen: C('#f4efe4'),
  soot: C('#2a2320'),
  pot: C('#c8673c'),
  leaf: C('#4f9a3e'),
  glass: C('#3d6b4a'),
  wine: C('#5a1f30'),
  bread: C('#d69a4c'),
  fish: C('#b9c8d2'),
  ice: C('#e8f4f8'),
};
const CLOTHS = ['#b83a2e', '#2f5d86', '#d9a441', '#3f6b4a', '#7d4f8e', '#c96b4a'].map(C);
const BOOKS = ['#8e3b2f', '#1f3d5c', '#3f6b4a', '#b8862f', '#5c3a5e', '#e9d8a6', '#2d2a28'].map(C);
const FRUIT = ['#e67e22', '#5fa344', '#e8475a', '#f2d04a', '#8cc063'].map(C);

// Unit pieces (base at y = 0 where it matters).
const G = {
  box: new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0).toNonIndexed(),
  cyl: new THREE.CylinderGeometry(1, 1, 1, 12).translate(0, 0.5, 0).toNonIndexed(),
  cyl6: new THREE.CylinderGeometry(1, 1, 1, 6).translate(0, 0.5, 0).toNonIndexed(),
  barrel: new THREE.CylinderGeometry(0.85, 0.85, 1, 12, 4).translate(0, 0.5, 0),
  ball: new THREE.IcosahedronGeometry(1, 1).toNonIndexed(),
  cone: new THREE.ConeGeometry(1, 1, 10).translate(0, 0.5, 0).toNonIndexed(),
  dome: new THREE.SphereGeometry(1, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2).toNonIndexed(),
};
// A round-topped opening (oven mouth): width 1, height 1, base at y = 0.
function archGeometry(w, h) {
  const s = new THREE.Shape();
  const r = w / 2;
  s.moveTo(-r, 0);
  s.lineTo(r, 0);
  s.lineTo(r, h - r);
  s.absarc(0, h - r, r, 0, Math.PI, false);
  s.lineTo(-r, 0);
  return new THREE.ShapeGeometry(s, 10);
}
// Barrel bulge.
{
  const p = G.barrel.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const k = 1 + 0.18 * Math.sin(Math.PI * y);
    p.setX(i, p.getX(i) * k);
    p.setZ(i, p.getZ(i) * k);
  }
  G.barrel = G.barrel.toNonIndexed();
  G.barrel.computeVertexNormals();
}

// Collects pieces (colour, texture kind) into one mesh.
class Pieces {
  constructor() {
    this.geos = [];
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
  }
  // Piece at (x, y, z) in room metres (y up from the floor), size (sx, sy, sz),
  // turned ry about the vertical.
  add(geo, x, y, z, sx, sy, sz, col, surf = SURF.none, ry = 0, rx = 0) {
    this._q.setFromEuler(this._e.set(rx, ry, 0));
    this._m.compose(new THREE.Vector3(x, R + y, z), this._q, new THREE.Vector3(sx, sy, sz));
    const g = geo.clone().applyMatrix4(this._m);
    g.deleteAttribute('uv');
    if (!g.attributes.normal) g.computeVertexNormals();
    const n = g.attributes.position.count;
    const c = new Float32Array(n * 3);
    const k = 0.95 + hash(this.geos.length, 3) * 0.1;
    for (let i = 0; i < n; i++) {
      c[i * 3] = col.r * k;
      c[i * 3 + 1] = col.g * k;
      c[i * 3 + 2] = col.b * k;
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    const uv = [];
    const pa = g.attributes.position;
    const o = new THREE.Vector3(x, R + y, z);
    const up = new THREE.Vector3(0, 1, 0);
    const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3();
    for (let i = 0; i < n; i += 3) {
      a.fromBufferAttribute(pa, i);
      b.fromBufferAttribute(pa, i + 1);
      d.fromBufferAttribute(pa, i + 2);
      faceUV(a, b, d, up, o, uv);
    }
    g.setAttribute('surfUv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('surf', new THREE.Float32BufferAttribute(new Float32Array(n).fill(surf), 1));
    this.geos.push(g);
  }
  // Axis box from corner ranges (room metres).
  box(x0, x1, y0, y1, z0, z1, col, surf = SURF.none) {
    this.add(G.box, (x0 + x1) / 2, y0, (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0, col, surf);
  }
  build(mat) {
    const mesh = new THREE.Mesh(mergeGeometries(this.geos), mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }
}

export class Interiors {
  constructor() {
    this.root = new THREE.Group();
    this.body = new Body({ name: 'interior', radius: R, gravity: 7.5, heightFn: () => 0, colliders: [], root: this.root });
    this.body.ceiling = R + 2.6;
    this.mat = texturize(
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true }),
      [SURF.plaster, SURF.stone, SURF.wood],
      0,
      'room',
    );
    this.skyMat = new THREE.MeshBasicMaterial({ color: '#cfe6ff', toneMapped: true });
    this.glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffc27a').multiplyScalar(2.4) });
    this.fireMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff8a2a').multiplyScalar(3), transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending });
    this.lights = [];
    this.door = null;
    this.t = 0;
    this.day = 1;
    // Fade between outside and inside.
    this.fade = document.createElement('div');
    this.fade.style.cssText = 'position:fixed;inset:0;background:#0b0907;opacity:0;pointer-events:none;transition:opacity .28s ease;z-index:5';
    document.body.appendChild(this.fade);
    this.busy = false;
  }

  get inside() {
    return !!this.door;
  }

  // --- Room ------------------------------------------------------------------
  build(dr, st) {
    for (const o of [...this.root.children]) {
      this.root.remove(o);
      o.geometry?.dispose();
    }
    this.lights = [];
    this.seats = [];
    const cols = (this.body.colliders = []);
    const rnd = (n) => hash(st.seed, 701, n);
    const type = st.type;
    const shop = dr.shop ? st.shop : null;
    const big = type === 'palazzo';
    const W = big ? 7.2 : type === 'fisher' ? 4.6 : 5.6 + rnd(1) * 0.8;
    const D = big ? 6.4 : type === 'fisher' ? 4.2 : 4.8 + rnd(2) * 0.6;
    const H = big ? 3.2 : 2.6;
    this.body.ceiling = R + H - 1.45;
    this.body.clampCam = (v) => {
      v.x = THREE.MathUtils.clamp(v.x, -W / 2 + 0.3, W / 2 - 0.3);
      v.z = THREE.MathUtils.clamp(v.z, -D / 2 + 0.3, D / 2 - 0.3);
      v.y = Math.min(v.y, R + H - 0.3);
    };
    this.W = W;
    this.D = D;
    const P = new Pieces();
    const hw = W / 2, hd = D / 2;
    // Walls in a light tint of the house colour.
    const wallCol = (dr.wallCol || COL.cream).clone().lerp(COL.cream, big ? 0.55 : 0.65);
    const lower = wallCol.clone().multiplyScalar(0.82);

    // Floor.
    if (big || type === 'terrace' || shop?.name === 'cafe' || shop?.name === 'fish') {
      // Terracotta tiles (or pale stone for the fish shop).
      const S = 0.5;
      for (let x = -hw; x < hw - 0.01; x += S)
        for (let z = -hd; z < hd - 0.01; z += S) {
          const odd = (Math.round((x + hw) / S) + Math.round((z + hd) / S)) & 1;
          const base = shop?.name === 'fish' ? (odd ? COL.stone : COL.cream) : odd ? COL.tileA : COL.tileB;
          P.box(x + 0.01, Math.min(hw, x + S) - 0.01, -0.06, 0, z + 0.01, Math.min(hd, z + S) - 0.01, base.clone().multiplyScalar(0.94 + hash(x * 10, z * 10, 5) * 0.12), SURF.stone);
        }
      P.box(-hw, hw, -0.1, -0.055, -hd, hd, COL.stoneDark);
    } else {
      // Planks along x, in boards of random length.
      const BW = 0.2;
      let row = 0;
      for (let z = -hd; z < hd - 0.01; z += BW, row++) {
        let x = -hw + (row % 3) * 0.4 - 0.8;
        while (x < hw) {
          const L = 1.1 + hash(row, x * 10, 9) * 1.2;
          const a = Math.max(-hw, x), b = Math.min(hw, x + L);
          if (b - a > 0.05) {
            const t = hash(row, Math.floor(x * 10), 11);
            const pc = t < 0.33 ? COL.plank : t < 0.66 ? COL.plankB : COL.plankC;
            P.box(a + 0.005, b - 0.005, -0.06, 0, z + 0.006, Math.min(hd, z + BW) - 0.006, pc, SURF.wood);
          }
          x += L;
        }
      }
      P.box(-hw, hw, -0.1, -0.055, -hd, hd, COL.woodDark);
    }

    // Walls (outer shell), a darker lower band, a skirting board.
    const T = 0.2;
    P.box(-hw - T, hw + T, 0, H, -hd - T, -hd, wallCol, SURF.plaster);
    P.box(-hw - T, hw + T, 0, H, hd, hd + T, wallCol, SURF.plaster);
    P.box(-hw - T, -hw, 0, H, -hd, hd, wallCol, SURF.plaster);
    P.box(hw, hw + T, 0, H, -hd, hd, wallCol, SURF.plaster);
    const band = big ? 1.0 : 0.9;
    const bandCol = big ? COL.woodDark : lower;
    const bandSurf = big ? SURF.wood : SURF.plaster;
    P.box(-hw, hw, 0, band, -hd, -hd + 0.03, bandCol, bandSurf);
    P.box(-hw, hw, 0, band, hd - 0.03, hd, bandCol, bandSurf);
    P.box(-hw, -hw + 0.03, 0, band, -hd, hd, bandCol, bandSurf);
    P.box(hw - 0.03, hw, 0, band, -hd, hd, bandCol, bandSurf);
    for (const [x0, x1, z0, z1] of [[-hw, hw, -hd, -hd + 0.05], [-hw, hw, hd - 0.05, hd], [-hw, -hw + 0.05, -hd, hd], [hw - 0.05, hw, -hd, hd]])
      P.box(x0, x1, 0, 0.12, z0, z1, COL.woodDark, SURF.wood);
    if (big) for (const [x0, x1, z0, z1] of [[-hw, hw, -hd, -hd + 0.05], [-hw, hw, hd - 0.05, hd], [-hw, -hw + 0.05, -hd, hd], [hw - 0.05, hw, -hd, hd]]) P.box(x0, x1, band, band + 0.06, z0, z1, COL.woodLight, SURF.wood);
    // Ceiling with beams.
    P.box(-hw - T, hw + T, H, H + 0.2, -hd - T, hd + T, wallCol.clone().multiplyScalar(0.95), SURF.plaster);
    for (let x = -hw + 0.6; x < hw - 0.3; x += big ? 1.2 : 0.9) P.box(x - 0.09, x + 0.09, H - 0.2, H, -hd, hd, COL.beam, SURF.wood);
    P.box(-hw, hw, H - 0.26, H - 0.2, -0.12, 0.12, COL.beam, SURF.wood);
    // Wall colliders.
    const wall = (x, z, hu, hn) => cols.push({ kind: 'box', p: new THREE.Vector3(x, R, z), u: new THREE.Vector3(1, 0, 0), n: new THREE.Vector3(0, 0, 1), hu, hn, top: R + 10, reach: 900 });
    wall(0, -hd - 0.5, hw + 1, 0.5);
    wall(0, hd + 0.5, hw + 1, 0.5);
    wall(-hw - 0.5, 0, 0.5, hd + 1);
    wall(hw + 0.5, 0, 0.5, hd + 1);
    const solid = (x0, x1, z0, z1, h) => cols.push({ kind: 'box', p: new THREE.Vector3((x0 + x1) / 2, R, (z0 + z1) / 2), u: new THREE.Vector3(1, 0, 0), n: new THREE.Vector3(0, 0, 1), hu: (x1 - x0) / 2, hn: (z1 - z0) / 2, top: R + h });

    // The door you came in by (on the +z wall), with its frame.
    const dc = st.doorCol || COL.wood;
    P.box(-0.62, 0.62, 0, 2.2, hd - 0.06, hd - 0.02, COL.cream, SURF.plaster);
    P.box(-0.5, 0.5, 0, 2.05, hd - 0.1, hd - 0.05, dc, SURF.wood);
    for (const x of [-0.25, 0, 0.25]) P.box(x - 0.015, x + 0.015, 0.05, 2.0, hd - 0.12, hd - 0.1, dc.clone().multiplyScalar(0.75), SURF.wood);
    P.add(G.ball, 0.38, 1.0, hd - 0.14, 0.04, 0.04, 0.04, COL.iron);
    P.box(-0.6, 0.6, 0, 0.02, hd - 0.5, hd - 0.05, COL.linen.clone().lerp(CLOTHS[Math.floor(rnd(3) * CLOTHS.length)], 0.6));

    // Windows: light comes in from the sky colour.
    const winMeshes = [];
    const win = (x, z, alongX, w = 0.9, h = 1.2, y0 = 1.0) => {
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), this.skyMat);
      const ins = alongX ? (z < 0 ? 1 : -1) : x < 0 ? 1 : -1;
      pane.position.set(alongX ? x : x + ins * 0.012, R + y0 + h / 2, alongX ? z + ins * 0.012 : z);
      if (!alongX) pane.rotation.y = Math.PI / 2 * (x < 0 ? 1 : -1);
      else pane.rotation.y = z > 0 ? Math.PI : 0;
      winMeshes.push(pane);
      // Frame, glazing bars, sill and open shutters.
      const inward = alongX ? (z < 0 ? 1 : -1) : x < 0 ? 1 : -1;
      const fx = (dx, dz) => (alongX ? [x + dx, z + dz * inward] : [x + dz * inward, z + dx]);
      const bar = (dx0, dx1, y0b, y1b, d0, d1, col) => {
        const [ax, az] = fx(dx0, d0), [bx, bz] = fx(dx1, d1);
        P.box(Math.min(ax, bx), Math.max(ax, bx), y0b, y1b, Math.min(az, bz), Math.max(az, bz), col, SURF.wood);
      };
      const fc = COL.cream.clone().multiplyScalar(0.98);
      bar(-w / 2 - 0.08, -w / 2, y0, y0 + h, 0, 0.08, fc);
      bar(w / 2, w / 2 + 0.08, y0, y0 + h, 0, 0.08, fc);
      bar(-w / 2 - 0.08, w / 2 + 0.08, y0 + h, y0 + h + 0.08, 0, 0.08, fc);
      bar(-0.02, 0.02, y0, y0 + h, 0.01, 0.04, fc);
      bar(-w / 2, w / 2, y0 + h * 0.55, y0 + h * 0.55 + 0.03, 0.01, 0.04, fc);
      bar(-w / 2 - 0.12, w / 2 + 0.12, y0 - 0.06, y0, 0, 0.2, COL.stone);
      const shc = st.shutter || COL.wood;
      bar(-w / 2 - 0.08 - w / 2, -w / 2 - 0.08, y0, y0 + h, 0.02, 0.06, shc);
      bar(w / 2 + 0.08, w / 2 + 0.08 + w / 2, y0, y0 + h, 0.02, 0.06, shc);
      // A pot on some sills.
      if (hash(x * 7, z * 7, 13) < 0.5) {
        const [px, pz] = fx(0.25, 0.1);
        P.add(G.cyl, px, y0, pz, 0.08, 0.14, 0.08, COL.pot);
        P.add(G.ball, px, y0 + 0.22, pz, 0.12, 0.1, 0.12, COL.leaf);
      }
      // Daylight from the window.
      const lp = new THREE.PointLight('#dfeaff', 0, 7, 1.6);
      const [lx, lz] = fx(0, 0.8);
      lp.position.set(lx, R + y0 + h * 0.6, lz);
      lp.userData.kind = 'window';
      this.lights.push(lp);
    };
    const nWin = big ? 2 : 1 + (W > 5.8 ? 1 : 0);
    if (shop) {
      // Shops: shelves fill the back wall, so its windows sit high above them.
      const y0 = (shop.name === 'books' || shop.name === 'wine' ? 4 : 3) * 0.45 + 0.32;
      const h = Math.min(0.9, H - 0.28 - y0);
      if (h > 0.35) for (let i = 0; i < nWin; i++) win(-hw + (W * (i + 1)) / (nWin + 1), -hd, true, 0.85, h, y0);
    } else for (let i = 0; i < nWin; i++) win(-hw + (W * (i + 1)) / (nWin + 1), -hd, true, big ? 1.0 : 0.85, big ? 1.6 : 1.15, big ? 0.9 : 1.0);
    // One side window.
    const sideX = rnd(4) < 0.5 ? -hw : hw;
    if (shop?.name !== 'books') win(sideX, -hd * 0.2, false, 0.8, 1.1, 1.0);
    for (const m of winMeshes) this.root.add(m);

    // Light: a hanging lamp (and the fire, if any).
    const lamp = (x, z, drop = 0.7) => {
      P.box(x - 0.01, x + 0.01, H - drop, H, z - 0.01, z + 0.01, COL.iron);
      P.add(G.cone, x, H - drop - 0.02, z, 0.2, 0.16, 0.2, COL.iron, SURF.none, 0, Math.PI);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), this.glowMat);
      bulb.position.set(x, R + H - drop - 0.12, z);
      this.root.add(bulb);
      const l = new THREE.PointLight('#ffc58a', 7, 11, 1.5);
      l.position.copy(bulb.position);
      l.userData.kind = 'lamp';
      this.lights.push(l);
    };

    // --- Furniture -------------------------------------------------------------
    const table = (x, z, w, d, h = 0.76, round = false) => {
      if (round) {
        P.add(G.cyl, x, h - 0.04, z, w / 2, 0.04, w / 2, COL.woodLight, SURF.wood);
        P.add(G.cyl6, x, 0, z, 0.04, h - 0.04, 0.04, COL.iron);
        P.add(G.cyl, x, 0, z, 0.22, 0.03, 0.22, COL.iron);
        solid(x - w / 2, x + w / 2, z - w / 2, z + w / 2, h);
        return;
      }
      P.box(x - w / 2, x + w / 2, h - 0.05, h, z - d / 2, z + d / 2, COL.wood, SURF.wood);
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) P.box(x + sx * (w / 2 - 0.08) - 0.03, x + sx * (w / 2 - 0.08) + 0.03, 0, h - 0.05, z + sz * (d / 2 - 0.08) - 0.03, z + sz * (d / 2 - 0.08) + 0.03, COL.woodDark, SURF.wood);
      solid(x - w / 2, x + w / 2, z - d / 2, z + d / 2, h);
    };
    const chair = (x, z, face) => {
      // face: angle the sitter looks along (0 = toward -z).
      const c = Math.cos(face), s = Math.sin(face);
      const at = (dx, dz) => [x + dx * c - dz * s, z + dx * s + dz * c];
      const leg = (dx, dz, h) => {
        const [px, pz] = at(dx, dz);
        P.add(G.box, px, 0, pz, 0.04, h, 0.04, COL.woodDark, SURF.wood, -face);
      };
      for (const [dx, dz] of [[-0.18, -0.18], [0.18, -0.18]]) leg(dx, dz, 0.45);
      for (const [dx, dz] of [[-0.18, 0.18], [0.18, 0.18]]) leg(dx, dz, 0.95);
      const [sx, sz] = at(0, 0);
      P.add(G.box, sx, 0.43, sz, 0.42, 0.04, 0.42, COL.wood, SURF.wood, -face);
      const [bx, bz] = at(0, 0.18);
      P.add(G.box, bx, 0.7, bz, 0.4, 0.06, 0.03, COL.wood, SURF.wood, -face);
      P.add(G.box, bx, 0.85, bz, 0.4, 0.06, 0.03, COL.wood, SURF.wood, -face);
      // Solid, and a seat you can take (E).
      cols.push({ kind: 'box', p: new THREE.Vector3(sx, R, sz), u: new THREE.Vector3(c, 0, s), n: new THREE.Vector3(-s, 0, c), hu: 0.21, hn: 0.21, top: R + 0.47 });
      this.seats.push({ x: sx, z: sz, face: new THREE.Vector3(s, 0, -c), back: new THREE.Vector3(-s, 0, c) });
    };
    const bed = (x, z, alongX) => {
      const L = 2.0, Wd = 1.3;
      const [sx, sz] = alongX ? [L, Wd] : [Wd, L];
      P.box(x - sx / 2, x + sx / 2, 0, 0.35, z - sz / 2, z + sz / 2, COL.wood, SURF.wood);
      P.box(x - sx / 2 + 0.04, x + sx / 2 - 0.04, 0.35, 0.55, z - sz / 2 + 0.04, z + sz / 2 - 0.04, COL.linen, SURF.plaster);
      const bc = CLOTHS[Math.floor(rnd(20) * CLOTHS.length)];
      if (alongX) P.box(x - sx / 2 + 0.6, x + sx / 2 + 0.02, 0.5, 0.6, z - sz / 2 - 0.02, z + sz / 2 + 0.02, bc);
      else P.box(x - sx / 2 - 0.02, x + sx / 2 + 0.02, 0.5, 0.6, z - sz / 2 + 0.6, z + sz / 2 + 0.02, bc);
      // Headboard and pillow at the wall end.
      if (alongX) {
        const hx = x - sx / 2;
        P.box(hx - 0.06, hx, 0, 1.1, z - sz / 2, z + sz / 2, COL.woodDark, SURF.wood);
        P.add(G.ball, hx + 0.3, 0.62, z, 0.22, 0.09, 0.4, COL.linen);
      } else {
        const hz = z - sz / 2;
        P.box(x - sx / 2, x + sx / 2, 0, 1.1, hz - 0.06, hz, COL.woodDark, SURF.wood);
        P.add(G.ball, x, 0.62, hz + 0.3, 0.4, 0.09, 0.22, COL.linen);
      }
      solid(x - sx / 2, x + sx / 2, z - sz / 2, z + sz / 2, 0.6);
    };
    // Shelf against a wall (side: which wall, along: position along it).
    const shelf = (x0, x1, z, rows, items) => {
      const back = z < 0 ? -1 : 1;
      const zf = z - back * 0.32;
      const top = rows * 0.45 + 0.2;
      // The back panel stands clear of the wall band and skirting (no
      // two faces in one place).
      const za = z - back * 0.06, zb = z - back * 0.09;
      P.box(x0, x1, 0, top, Math.min(za, zb), Math.max(za, zb), COL.woodDark, SURF.wood);
      for (const x of [x0, x1 - 0.04]) P.box(x, x + 0.04, 0, top, Math.min(z, zf), Math.max(z, zf), COL.wood, SURF.wood);
      P.box(x0 - 0.02, x1 + 0.02, top, top + 0.05, Math.min(z, zf) - 0.02, Math.max(z, zf) + 0.02, COL.wood, SURF.wood);
      P.box(x0, x1, 0, 0.17, Math.min(zf, zf + back * 0.02), Math.max(zf, zf + back * 0.02), COL.woodDark, SURF.wood);
      for (let r = 0; r <= rows; r++) {
        const y = 0.2 + r * 0.45;
        P.box(x0 + 0.03, x1 - 0.03, y - 0.03, y, Math.min(z, zf) - 0.02, Math.max(z, zf) + 0.02, COL.wood, SURF.wood);
        if (r < rows) items(y, (z + zf) / 2 - back * 0.02, r, x0, x1);
      }
      solid(x0, x1, Math.min(z, zf), Math.max(z, zf), 2);
    };
    const jars = () => (y, z, r, x0, x1) => {
      for (let x = x0 + 0.12; x < x1 - 0.1; x += 0.16 + hash(x * 9, r, 3) * 0.08) {
        const k = hash(x * 13, r, 4);
        if (k < 0.15) continue;
        if (k < 0.5) P.add(G.cyl, x, y, z, 0.05, 0.12 + k * 0.1, 0.05, k < 0.3 ? COL.pot : COL.glass);
        else P.add(G.cyl, x, y, z, 0.09, 0.03, 0.09, COL.cream);
      }
    };
    const books = () => (y, z, r, x0, x1) => {
      let x = x0 + 0.06;
      while (x < x1 - 0.08) {
        const bw = 0.03 + hash(x * 31, r, 5) * 0.04;
        const bh = 0.24 + hash(x * 17, r, 6) * 0.12;
        const lean = hash(x * 5, r, 7) < 0.08 ? 0.3 : 0;
        P.add(G.box, x + bw / 2, y, z, bw, bh, 0.2, BOOKS[Math.floor(hash(x * 3, r, 8) * BOOKS.length)], SURF.none, 0, 0);
        x += bw + 0.005 + lean * 0.05;
      }
    };
    const rug = (x, z, w, d) => {
      const c = CLOTHS[Math.floor(rnd(30) * CLOTHS.length)];
      P.box(x - w / 2, x + w / 2, 0, 0.015, z - d / 2, z + d / 2, c.clone().multiplyScalar(0.8));
      P.box(x - w / 2 + 0.12, x + w / 2 - 0.12, 0.015, 0.02, z - d / 2 + 0.12, z + d / 2 - 0.12, c.clone().lerp(COL.cream, 0.3));
    };
    const fireplace = (x, z) => {
      // On the -z wall.
      const zb = z;
      P.box(x - 0.8, x + 0.8, 0, 1.25, zb, zb + 0.5, COL.stone, SURF.stone);
      P.box(x - 0.5, x + 0.5, 0, 0.85, zb + 0.3, zb + 0.51, COL.soot);
      P.box(x - 0.95, x + 0.95, 1.25, 1.33, zb, zb + 0.6, COL.woodDark, SURF.wood);
      P.box(x - 0.55, x + 0.55, 1.33, H, zb, zb + 0.4, COL.stone, SURF.stone);
      P.box(x - 0.9, x + 0.9, 0, 0.05, zb + 0.5, zb + 0.9, COL.stoneDark, SURF.stone);
      for (const lx of [-0.15, 0.12]) P.add(G.cyl6, x + lx, 0.08, zb + 0.55, 0.06, 0.5, 0.06, COL.woodDark, SURF.wood, 0, Math.PI / 2 - 0.2);
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.5, 8, 1, true), this.fireMat);
      flame.position.set(x, R + 0.32, zb + 0.6);
      this.root.add(flame);
      this.flame = flame;
      const l = new THREE.PointLight('#ff8a3d', 5, 8, 1.6);
      l.position.set(x, R + 0.5, zb + 0.9);
      l.userData.kind = 'fire';
      this.lights.push(l);
      // Things on the mantel.
      P.add(G.cyl, x - 0.6, 1.33, zb + 0.3, 0.07, 0.18, 0.07, COL.pot);
      P.add(G.cyl, x + 0.55, 1.33, zb + 0.3, 0.05, 0.22, 0.05, COL.glass);
      P.add(G.cyl, x + 0.1, 1.33, zb + 0.3, 0.025, 0.14, 0.025, COL.linen);
      solid(x - 0.8, x + 0.8, zb, zb + 0.55, 1.4);
    };
    const barrel = (x, z, s = 1) => {
      P.add(G.barrel, x, 0, z, 0.32 * s, 0.8 * s, 0.32 * s, COL.wood, SURF.wood);
      for (const y of [0.15, 0.62]) P.add(G.cyl, x, y * s, z, 0.335 * s, 0.04, 0.335 * s, COL.iron);
      cols.push({ kind: 'tree', p: new THREE.Vector3(x, R, z), r: 0.32 * s });
    };
    const crate = (x, z, fill) => {
      P.box(x - 0.3, x + 0.3, 0, 0.32, z - 0.22, z + 0.22, COL.woodLight, SURF.wood);
      if (fill) for (let i = 0; i < 9; i++) P.add(G.ball, x - 0.2 + (i % 3) * 0.2, 0.34, z - 0.12 + Math.floor(i / 3) * 0.12, 0.07, 0.07, 0.07, fill[(i + Math.floor(x * 10)) % fill.length]);
    };
    const painting = (x, z, w, h, y) => {
      const back = z < 0 ? 1 : -1;
      P.box(x - w / 2 - 0.05, x + w / 2 + 0.05, y - 0.05, y + h + 0.05, z, z + back * 0.04, COL.woodDark, SURF.wood);
      const a = CLOTHS[Math.floor(rnd(x * 10) * CLOTHS.length)];
      P.box(x - w / 2, x + w / 2, y, y + h, Math.min(z, z + back * 0.05), Math.max(z, z + back * 0.05), a.clone().lerp(COL.cream, 0.5));
      P.box(x - w / 2, x + w / 2, y, y + h * 0.4, Math.min(z, z + back * 0.055), Math.max(z, z + back * 0.055), COL.leaf.clone().lerp(COL.cream, 0.3));
      P.add(G.ball, x + w * 0.2, y + h * 0.7, z + back * 0.055, 0.06, 0.06, 0.01, COL.bread);
    };
    const plant = (x, z, s = 1) => {
      P.add(G.cyl, x, 0, z, 0.18 * s, 0.32 * s, 0.18 * s, COL.pot);
      P.add(G.ball, x, 0.45 * s, z, 0.28 * s, 0.3 * s, 0.28 * s, COL.leaf);
      P.add(G.ball, x + 0.1, 0.7 * s, z, 0.18 * s, 0.2 * s, 0.18 * s, COL.leaf.clone().multiplyScalar(0.85));
    };

    if (shop) {
      // A shop: counter across the room, goods on the back wall and in crates.
      const cz = -hd + 1.5;
      const cc = shop.a;
      // The counter runs from the left wall; the gap on the right lets the
      // keeper behind it.
      const cx1 = shop.name === 'bakery' ? hw - 1.9 : hw * 0.25;
      P.box(-hw + 0.6, cx1, 0, 0.92, cz - 0.3, cz + 0.3, cc.clone().multiplyScalar(0.85), SURF.wood);
      for (let x = -hw + 0.75; x < cx1 - 0.1; x += 0.45) P.box(x, x + 0.3, 0.12, 0.8, cz + 0.3, cz + 0.32, cc.clone().lerp(COL.cream, 0.25), SURF.wood);
      P.box(-hw + 0.55, cx1 + 0.05, 0.92, 0.97, cz - 0.35, cz + 0.35, COL.woodLight, SURF.wood);
      solid(-hw + 0.6, cx1, cz - 0.3, cz + 0.3, 1.0);
      const goods = shop.icon;
      if (shop.name === 'books') {
        shelf(-hw + 0.2, hw - 0.2, -hd, 4, books());
        for (const sx of [-1, 1]) {
          const x0 = sx < 0 ? -hw : hw - 0.34;
          const bx0 = sx < 0 ? x0 + 0.06 : x0 + 0.25;
          P.box(bx0, bx0 + 0.03, 0, 2.0, -hd + 1.2, hd - 1.2, COL.woodDark, SURF.wood);
          for (const z of [-hd + 1.2, hd - 1.24]) P.box(x0, x0 + 0.34, 0, 2.0, z, z + 0.04, COL.wood, SURF.wood);
          for (let r = 0; r <= 4; r++) P.box(x0, x0 + 0.34, 0.17 + r * 0.45, 0.2 + r * 0.45, -hd + 1.2, hd - 1.2, COL.wood, SURF.wood);
          solid(x0, x0 + 0.34, -hd + 1.2, hd - 1.2, 2);
          for (let r = 0; r < 4; r++) for (let z = -hd + 1.3; z < hd - 1.3; z += 0.05) P.add(G.box, x0 + 0.17, 0.2 + r * 0.45, z, 0.2, 0.24 + hash(z * 50, r, 2) * 0.1, 0.04, BOOKS[Math.floor(hash(z * 70, r, 1) * BOOKS.length)]);
        }
      } else if (shop.name === 'wine') {
        shelf(-hw + 0.2, hw - 0.2, -hd, 4, (y, z, r) => {
          for (let x = -hw + 0.35; x < hw - 0.35; x += 0.12) P.add(G.cyl, x, y + 0.04, z, 0.035, 0.08, 0.035, r % 2 ? COL.wine : COL.glass, SURF.none, 0, Math.PI / 2);
        });
        for (let i = 0; i < 3; i++) barrel(-hw + 0.5, -0.3 + i * 0.8, 0.9);
        for (let i = 0; i < 2; i++) barrel(hw - 0.5, 0.2 + i * 0.8, 0.9);
      } else {
        shelf(-hw + 0.2, hw - 0.2, -hd, 3, (y, z, r) => {
          for (let x = -hw + 0.35; x < hw - 0.35; x += 0.22) {
            if (shop.name === 'bakery') P.add(G.ball, x, y + 0.06, z, 0.12, 0.07, 0.07, COL.bread.clone().multiplyScalar(0.85 + hash(x * 9, r, 1) * 0.25));
            else if (shop.name === 'cafe') P.add(G.cyl, x, y, z, 0.05, 0.1, 0.05, r % 2 ? COL.linen : goods[0]);
            else if (shop.name === 'fish') P.add(G.cyl, x, y, z, 0.08, 0.16, 0.08, COL.glass);
            else P.add(G.ball, x, y + 0.08, z, 0.08, 0.08, 0.08, FRUIT[Math.floor(hash(x * 7, r, 2) * FRUIT.length)]);
          }
        });
        if (shop.name === 'bakery') {
          // A brick oven in the corner: a stone base, a round dome, and an
          // arched mouth facing the room with the fire glowing inside.
          const ox = hw - 0.9, oz = -hd + 0.9;
          P.box(ox - 0.8, ox + 0.8, 0, 0.9, oz - 0.8, oz + 0.8, COL.stone, SURF.stone);
          P.add(G.dome, ox, 0.9, oz, 0.74, 0.7, 0.74, COL.tileA, SURF.stone);
          const face = -Math.PI / 4; // toward the room (−x, +z)
          const fx = -Math.SQRT1_2, fz = Math.SQRT1_2;
          // Brick rim, a dark inside, then the glow at the back.
          const rim = new THREE.Mesh(archGeometry(0.58, 0.46), new THREE.MeshStandardMaterial({ color: COL.stone, roughness: 0.9 }));
          rim.position.set(ox + fx * 0.69, R + 0.9, oz + fz * 0.69);
          rim.rotation.y = face;
          this.root.add(rim);
          const hole = new THREE.Mesh(archGeometry(0.44, 0.36), new THREE.MeshBasicMaterial({ color: '#1a0c06' }));
          hole.position.set(ox + fx * 0.705, R + 0.9, oz + fz * 0.705);
          hole.rotation.y = face;
          this.root.add(hole);
          const mouth = new THREE.Mesh(archGeometry(0.3, 0.22), this.glowMat);
          mouth.position.set(ox + fx * 0.715, R + 0.9, oz + fz * 0.715);
          mouth.rotation.y = face;
          this.root.add(mouth);
          solid(ox - 0.8, ox + 0.8, oz - 0.8, oz + 0.8, 1.6);
          for (let i = 0; i < 5; i++) P.add(G.ball, -hw + 0.9 + i * 0.32, 1.02, cz, 0.13, 0.08, 0.08, COL.bread);
        } else if (shop.name === 'cafe') {
          P.box(cx1 - 0.6, cx1 - 0.1, 0.97, 1.4, cz - 0.2, cz + 0.2, COL.iron);
          for (const [x, z] of [[-hw + 1.0, 0.9], [hw - 1.2, 1.1]]) {
            table(x, z, 0.7, 0.7, 0.74, true);
            chair(x - 0.55, z, Math.PI / 2);
            chair(x + 0.55, z, -Math.PI / 2);
            P.add(G.cyl, x, 0.74, z, 0.05, 0.07, 0.05, COL.linen);
          }
        } else if (shop.name === 'fish') {
          // Fish on ice along the counter.
          P.box(-hw + 0.65, cx1 - 0.05, 0.97, 1.03, cz - 0.3, cz + 0.3, COL.ice);
          for (let x = -hw + 0.8; x < cx1 - 0.2; x += 0.3) P.add(G.ball, x, 1.05, cz + (hash(x * 9, 1) - 0.5) * 0.2, 0.13, 0.04, 0.05, COL.fish, SURF.none, hash(x * 3, 2) - 0.5);
          crate(hw - 0.6, 0.4, null);
          crate(hw - 0.6, 1.0, null);
        }
        if (shop.name === 'grocer' || shop.name === 'fish') {
          for (let i = 0; i < 3; i++) crate(-hw + 0.7 + i * 0.7, hd - 1.4, shop.name === 'grocer' ? FRUIT.slice(i, i + 2) : null);
        }
      }
      lamp(-hw * 0.4, cz + 0.2, 0.75);
      lamp(hw * 0.4, 0.6, 0.75);
      plant(hw - 0.5, hd - 0.6);
    } else {
      // A home.
      const fx = big ? 0 : rnd(5) < 0.5 ? -hw * 0.35 : hw * 0.35;
      if (type !== 'terrace') fireplace(fx, -hd);
      const tx = -fx * 0.6, tz = big ? 0.3 : 0.2;
      rug(tx, tz, big ? 2.6 : 2.0, big ? 2.0 : 1.6);
      table(tx, tz, big ? 1.6 : 1.2, big ? 0.9 : 0.8);
      const seats = big ? [[-0.55, -1], [0.55, -1], [-0.55, 1], [0.55, 1]] : [[0, -1], [0, 1], [-1, 0]];
      for (const [dx, dz] of seats) {
        if (dz === 0) chair(tx + dx * 0.9, tz, Math.PI / 2);
        else chair(tx + dx, tz + dz * 0.65, dz < 0 ? 0 : Math.PI);
      }
      // Things on the table.
      P.add(G.cyl, tx, 0.76, tz, 0.16, 0.06, 0.16, COL.pot);
      for (let i = 0; i < 4; i++) P.add(G.ball, tx - 0.05 + (i % 2) * 0.09, 0.85, tz - 0.04 + Math.floor(i / 2) * 0.08, 0.05, 0.05, 0.05, FRUIT[(i + Math.floor(rnd(9) * 5)) % 5]);
      P.add(G.cyl, tx + 0.35, 0.76, tz + 0.1, 0.03, 0.2, 0.03, COL.wine);
      // Bed in a back corner, away from the fire.
      const bx = fx < 0 || big ? hw - 0.75 : -hw + 0.75;
      if (type !== 'terrace' || rnd(6) < 0.5) bed(bx, -hd + 1.1, false);
      // Shelves and a cupboard on the side walls.
      const side = bx > 0 ? -1 : 1;
      shelf(side < 0 ? -hw + 0.05 : hw - 1.45, side < 0 ? -hw + 1.45 : hw - 0.05, hd - 0.05, 3, big ? books() : jars());
      if (big) {
        painting(side < 0 ? hw * 0.55 : -hw * 0.55, hd - 0.01, 0.9, 0.7, 1.35);
        // A sofa facing the fire.
        // A sofa along the side wall, facing into the room.
        const sx0 = -hw + 0.05, sz0 = 0.5, sz1 = Math.min(2.4, hd - 0.9);
        P.box(sx0, sx0 + 0.8, 0, 0.45, sz0, sz1, CLOTHS[1]);
        P.box(sx0, sx0 + 0.22, 0.45, 0.95, sz0, sz1, CLOTHS[1].clone().multiplyScalar(0.85));
        for (const z of [sz0, sz1 - 0.16]) P.box(sx0, sx0 + 0.8, 0.45, 0.65, z, z + 0.16, CLOTHS[1].clone().multiplyScalar(0.9));
        solid(sx0, sx0 + 0.8, sz0, sz1, 0.5);
        // A picture above it.
        const pz = (sz0 + sz1) / 2, pc = CLOTHS[Math.floor(rnd(31) * CLOTHS.length)];
        P.box(-hw, -hw + 0.04, 1.2, 2.05, pz - 0.6, pz + 0.6, COL.woodDark, SURF.wood);
        P.box(-hw, -hw + 0.05, 1.25, 2.0, pz - 0.55, pz + 0.55, pc.clone().lerp(COL.cream, 0.55));
        P.box(-hw, -hw + 0.055, 1.25, 1.55, pz - 0.55, pz + 0.55, COL.leaf.clone().lerp(COL.cream, 0.3));
        P.add(G.ball, -hw + 0.055, 1.8, pz + 0.25, 0.01, 0.08, 0.08, COL.bread);
        lamp(-1.2, 0.3, 0.9);
        lamp(1.2, 0.3, 0.9);
      } else lamp(tx, tz, 0.8);
      if (type === 'fisher') {
        // Nets on a wall, crossed oars, a barrel.
        const wx = side < 0 ? hw - 0.04 : -hw + 0.04;
        for (let i = 0; i < 8; i++) P.box(wx - 0.012, wx + 0.012, 0.9, 2.0, -1.6 + i * 0.2, -1.6 + i * 0.2 + 0.02, COL.glass.clone().multiplyScalar(0.6));
        for (let j = 0; j < 6; j++) P.box(wx - 0.012, wx + 0.012, 0.9 + j * 0.22, 0.92 + j * 0.22, -1.6, -0.2, COL.glass.clone().multiplyScalar(0.6));
        for (const a of [-0.5, 0.5]) P.add(G.box, wx, 0.6, 0.6, 0.04, 2.0, 0.08, COL.woodLight, SURF.wood, 0, a);
        barrel(side < 0 ? hw - 0.45 : -hw + 0.45, hd - 1.6, 0.8);
      } else {
        plant(side < 0 ? hw - 0.45 : -hw + 0.45, hd - 0.6, big ? 1.3 : 1);
      }
      if (type === 'terrace') {
        for (let i = 0; i < 3; i++) plant(-hw + 0.5 + i * 0.6, -hd + 0.5, 0.8 + i * 0.15);
      }
    }

    this.root.add(P.build(this.mat));
    for (const l of this.lights) this.root.add(l);
  }

  // --- Going in and out -------------------------------------------------------
  // Each frame: walk into a door to go in; walk into the room's door to go out.
  update(dt, { player, home, buildings, day }) {
    this.t += dt;
    this.day = day;
    if (this.inside) {
      // Daylight through the windows, a warmer lamp at night.
      this.skyMat.color.setRGB(0.05, 0.07, 0.14).lerp(new THREE.Color(0.62, 0.74, 0.88), day);
      for (const l of this.lights) {
        if (l.userData.kind === 'window') l.intensity = 1.6 * day;
        else if (l.userData.kind === 'lamp') l.intensity = 2.4 + 2 * (1 - day);
        else if (l.userData.kind === 'fire') l.intensity = 2.2 * (0.85 + Math.sin(this.t * 11) * 0.08 + Math.sin(this.t * 23) * 0.06);
      }
      if (this.flame) this.flame.scale.set(1, 0.9 + Math.sin(this.t * 9) * 0.12, 1);
    }
    // The door you are near (outside: within 1.8 m on its landing; inside:
    // by the room's door), its prompt, and E or walking into it to go through.
    let near = null;
    if (!this.busy && !this.inside && player.body === home) {
      const r = player.pos.length();
      const up = player.pos.clone().normalize();
      let best = 1.8;
      for (const [i, dr] of buildings.doors.entries()) {
        if (Math.abs(r - dr.r0) > 0.8) continue;
        const d = player.pos.clone().sub(dr.p.clone().addScaledVector(dr.n, 0.2));
        d.addScaledVector(up, -d.dot(up));
        const L = d.length();
        if (L < best && d.dot(dr.n) > -0.1 && player.forward.dot(dr.n) < 0) (best = L), (near = { i, dr, L });
      }
    } else if (!this.busy && this.inside && player.body === this.body) {
      const p = player.pos;
      if (player.seat) near = { stand: true, L: 0 };
      else {
        if (p.z > this.D / 2 - 1.6 && Math.abs(p.x) < 1.0 && player.forward.z > 0) near = { exit: true, L: this.D / 2 - p.z };
        // A chair within reach, the nearest one you look toward.
        for (const st of this.seats) {
          const dx = st.x - p.x, dz = st.z - p.z;
          const L = Math.hypot(dx, dz);
          if (L > 1.0 || (near && L >= near.L)) continue;
          if (L > 0.3 && (player.forward.x * dx + player.forward.z * dz) / L < 0.2) continue;
          near = { seat: st, L };
        }
      }
    }
    this.showPrompt(near, buildings);
    const k = player.keys;
    const press = k.has('KeyE') && !this.eHeld;
    this.eHeld = k.has('KeyE');
    if (!near) return;
    const fwd = k.has('KeyW') || k.has('ArrowUp');
    if (near.stand) {
      if (press) player.standUp();
      return;
    }
    if (near.seat) {
      if (press) {
        const st = near.seat;
        const at = (x, z) => new THREE.Vector3(x, R, z);
        player.sit({
          pos: at(st.x + st.back.x * 0.05, st.z + st.back.z * 0.05),
          face: st.face.clone(),
          stand: at(st.x + st.face.x * 0.6, st.z + st.face.z * 0.6),
          h: 0.47,
          drop: 0.42,
        });
      }
      return;
    }
    if (near.exit) {
      if (press || (fwd && player.pos.z > this.D / 2 - 0.75 && player.forward.z > 0.45)) this.go(() => this.exit(player, home));
    } else if (press || (fwd && near.L < 1.05 && player.forward.dot(near.dr.n) < -0.45)) {
      this.go(() => this.enter(near.i, near.dr, player, buildings));
    }
  }

  // "E  Enter" by a door, faded in and out.
  showPrompt(near, buildings) {
    if (!this.prompt) {
      const el = document.createElement('div');
      el.id = 'doorprompt';
      el.innerHTML = '<span class="key">E</span><span class="label"></span>';
      document.body.appendChild(el);
      this.prompt = el;
      this.promptLabel = el.querySelector('.label');
    }
    let text = '';
    if (near?.exit) text = 'Leave';
    else if (near?.seat) text = 'Sit';
    else if (near?.stand) text = 'Stand up';
    else if (near) {
      const st = buildings.styles[near.dr.cluster];
      text = near.dr.shop && st?.shop ? `Enter the ${st.shop.name === 'books' ? 'bookshop' : st.shop.name === 'fish' ? 'fish shop' : st.shop.name === 'wine' ? 'wine shop' : st.shop.name}` : 'Enter';
    }
    if (text && this.promptLabel.textContent !== text) this.promptLabel.textContent = text;
    this.prompt.classList.toggle('on', !!text);
  }

  go(fn) {
    this.busy = true;
    this.fade.style.opacity = '1';
    setTimeout(() => {
      fn();
      setTimeout(() => {
        this.fade.style.opacity = '0';
        this.busy = false;
      }, 120);
    }, 300);
  }

  enter(i, dr, player, buildings) {
    const st = buildings.styles[dr.cluster];
    this.build({ ...dr, wallCol: dr.color?.isColor ? dr.color : null }, st);
    // Place the room's body far above the house, turned to the house's up.
    const up = (dr.up || dr.p).clone().normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
    this.body.place(up.clone().multiplyScalar(3000 - R), q, 0);
    this.body.velocity.set(0, 0, 0);
    this.root.position.copy(this.body.position);
    this.root.quaternion.copy(q);
    this.door = dr;
    player.body = this.body;
    player.pos.set(0, R, this.D / 2 - 0.9);
    player.vel.set(0, 0, 0);
    player.up.set(0, 1, 0);
    player.forward.set(0, 0, -1);
    player.pitch = -0.08;
    player.grounded = true;
  }

  exit(player, home) {
    player.seat = null;
    const dr = this.door;
    this.door = null;
    player.body = home;
    const p = dr.p.clone().addScaledVector(dr.n, 0.7);
    p.setLength(dr.r0 + 0.05);
    player.pos.copy(p);
    player.vel.set(0, 0, 0);
    player.up.copy(p).normalize();
    player.forward.copy(dr.n).addScaledVector(player.up, -dr.n.dot(player.up)).normalize();
    player.pitch = -0.05;
    player.grounded = true;
  }
}
