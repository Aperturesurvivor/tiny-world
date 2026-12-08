import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { fbm, mulberry32 } from './noise.js';
import { addWind } from './wind.js';
import { texturize, faceUV, SURF } from './textures.js';

export const RADIUS = 140;
export const SEA = 0; // sea level, as height above RADIUS

// Ground edits from the editor (a function of direction), added last.
let editOffset = null;
export function setTerrainOffset(fn) {
  editOffset = fn;
}

// Height above RADIUS for a unit direction. Used for both the mesh and collision.
export function terrainHeight(d) {
  const h = baseHeight(d);
  return editOffset ? h + editOffset(d) : h;
}

function baseHeight(d) {
  const c = fbm(d.x * 1.3 + 3.1, d.y * 1.3 - 1.7, d.z * 1.3 + 0.5, 5, 11);
  let h = c * 22 + 1.6;
  // Ridged mountains, softened: fewer octaves (no fine teeth) and a rounded
  // crease (sqrt(n^2 + e) instead of |n|), so ridges are smooth crests.
  const rn = fbm(d.x * 3.1 + 9.2, d.y * 3.1, d.z * 3.1 - 4.4, 2, 23);
  const r = 1 - Math.sqrt(rn * rn + 0.0025);
  h += Math.max(0, c + 0.04) * Math.pow(Math.max(r, 0), 2.6) * 46;
  h += fbm(d.x * 14, d.y * 14, d.z * 14, 3, 37) * 0.7;
  // Sea floor drops away from the coast: gentle beaches, deep open water.
  if (h < SEA) h -= (h - SEA) * (h - SEA) * 0.22;
  return h;
}

export function surfaceRadius(d) {
  return RADIUS + terrainHeight(d);
}

const _t1 = new THREE.Vector3();
const _t2 = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();

export function tangentBasis(up, outA, outB) {
  const ref = Math.abs(up.y) < 0.9 ? _c.set(0, 1, 0) : _c.set(1, 0, 0);
  outA.crossVectors(ref, up).normalize();
  outB.crossVectors(up, outA).normalize();
}

// Geometric surface normal at a unit direction, by finite differences.
export function surfaceNormal(d, out = new THREE.Vector3()) {
  tangentBasis(d, _t1, _t2);
  const e = 0.004;
  const p0 = _a.copy(d).multiplyScalar(surfaceRadius(d));
  const d1 = _b.copy(d).addScaledVector(_t1, e).normalize();
  const p1 = d1.multiplyScalar(surfaceRadius(d1)).sub(p0);
  const d2 = _c.copy(d).addScaledVector(_t2, e).normalize();
  const p2 = d2.multiplyScalar(surfaceRadius(d2)).sub(p0);
  return out.crossVectors(p1, p2).normalize();
}

const SAND = new THREE.Color('#d8c592');
const WET_SAND = new THREE.Color('#9c8a62');
const SAND_DARK = new THREE.Color('#c4ad78');
const SAND_LIGHT = new THREE.Color('#e9dcb2');
const GRASS_A = new THREE.Color('#5d8a3a');
const GRASS_B = new THREE.Color('#8aa64a');
const MEADOW = new THREE.Color('#b2b35a');
const ROCK = new THREE.Color('#6a635b');
const ROCK_DARK = new THREE.Color('#3f3935');
const SNOW = new THREE.Color('#f2f0ea');
const ROCK_WARM = new THREE.Color('#7a6650');
const ROCK_LIGHT = new THREE.Color('#8f877c');
const SCREE = new THREE.Color('#9a9283');
const FOREST_FLOOR = new THREE.Color('#3f6330');


const _sv = new THREE.Vector3();
const _sn = new THREE.Vector3();
const _scol = new THREE.Color();
const _stmp = new THREE.Color();
// Colour and rock amount for one terrain vertex (from its height and slope).
function shadeTerrainVertex(i, pos, normal, colors, rockAttr) {
  const v = _sv, n = _sn, col = _scol, tmp = _stmp;
  v.fromBufferAttribute(pos, i);
  const h = v.length() - RADIUS;
  v.normalize();
  n.fromBufferAttribute(normal, i);
  const slope = n.dot(v); // 1 = flat
  const patch = fbm(v.x * 9, v.y * 9, v.z * 9, 3, 51) * 0.5 + 0.5;
  const grain = fbm(v.x * 60, v.y * 60, v.z * 60, 2, 61) * 0.5 + 0.5;

  if (h < SEA - 0.3) {
    col.copy(WET_SAND).lerp(ROCK_DARK, THREE.MathUtils.clamp(-h / 10, 0, 1));
  } else if (h < SEA + 1.1) {
    // Dry sand with soft light/dark drifts; darker and wetter at the water line.
    const drift = fbm(v.x * 34, v.y * 34, v.z * 34, 2, 57) * 0.5 + 0.5;
    col.copy(SAND).lerp(SAND_DARK, THREE.MathUtils.smoothstep(drift, 0.4, 0.75) * 0.7);
    col.lerp(SAND_LIGHT, THREE.MathUtils.smoothstep(grain, 0.55, 0.85) * 0.55);
    col.lerp(WET_SAND, (1 - THREE.MathUtils.smoothstep(h, SEA - 0.3, SEA + 0.45)) * 0.75);
  } else {
    col.copy(GRASS_A).lerp(GRASS_B, patch);
    col.lerp(MEADOW, THREE.MathUtils.smoothstep(patch, 0.68, 0.9) * 0.7);
    const forest = fbm(v.x * 4.5 + 2, v.y * 4.5, v.z * 4.5, 3, 71);
    col.lerp(FOREST_FLOOR, THREE.MathUtils.smoothstep(forest, -0.02, 0.12) * 0.55);
    const sandBlend = 1 - THREE.MathUtils.smoothstep(h, SEA + 1.0, SEA + 2.4);
    col.lerp(SAND, sandBlend);
  }
  const rockiness = 1 - THREE.MathUtils.smoothstep(slope + (patch - 0.5) * 0.06, 0.72, 0.93);
  const high = THREE.MathUtils.smoothstep(h, 14, 22);
  const rockAmt = Math.max(rockiness, high * 0.85);
  // Rock: layered bands that wobble with the land, warm and cool tones,
  // lighter along ridge lines.
  const band = Math.sin(h * 1.25 + patch * 5.0 + grain * 1.5) * 0.5 + 0.5;
  const ridge = 1 - Math.abs(fbm(v.x * 3.1 + 9.2, v.y * 3.1, v.z * 3.1 - 4.4, 2, 23));
  tmp.copy(ROCK).lerp(ROCK_WARM, THREE.MathUtils.smoothstep(patch, 0.45, 0.8) * 0.6);
  tmp.lerp(ROCK_DARK, THREE.MathUtils.smoothstep(band, 0.5, 0.85) * 0.75 + grain * 0.15);
  tmp.lerp(ROCK_LIGHT, THREE.MathUtils.smoothstep(ridge, 0.82, 0.97) * 0.6);
  // Loose stone at the foot of steep ground.
  const scree = THREE.MathUtils.smoothstep(rockiness, 0.15, 0.45) * (1 - THREE.MathUtils.smoothstep(rockiness, 0.55, 0.85)) * (h > SEA + 1.5 ? 1 : 0);
  col.lerp(SCREE, scree * 0.55 * (0.6 + grain * 0.4));
  col.lerp(tmp, rockAmt);
  rockAttr[i] = THREE.MathUtils.smoothstep(rockAmt, 0.35, 0.8);
  // Snow caps with an uneven line; high up it also clings to steeper rock.
  const snowLine = h + (patch - 0.5) * 7 + (grain - 0.5) * 2;
  const snowSlope = THREE.MathUtils.lerp(0.78, 0.5, THREE.MathUtils.smoothstep(h, 28, 36));
  const snow = THREE.MathUtils.smoothstep(snowLine, 25, 28.5) * THREE.MathUtils.smoothstep(slope, snowSlope - 0.12, snowSlope);
  col.lerp(SNOW, snow);
  if (snow > 0.5) rockAttr[i] *= 0.4;
  col.multiplyScalar(0.9 + grain * 0.2);
  colors[i * 3] = col.r;
  colors[i * 3 + 1] = col.g;
  colors[i * 3 + 2] = col.b;
}

// Redraw the terrain near dir (unit) within angle ra after ground edits.
export function refreshTerrain(mesh, dir, ra) {
  const geo = mesh.geometry;
  const pos = geo.attributes.position;
  if (!geo.userData.buckets) {
    const b = new Map();
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).normalize();
      const k = `${Math.floor(v.x / 0.04)},${Math.floor(v.y / 0.04)},${Math.floor(v.z / 0.04)}`;
      if (!b.has(k)) b.set(k, []);
      b.get(k).push(i);
    }
    geo.userData.buckets = b;
  }
  const list = [];
  const n = Math.ceil(ra / 0.04) + 1;
  const bx = Math.floor(dir.x / 0.04), by = Math.floor(dir.y / 0.04), bz = Math.floor(dir.z / 0.04);
  const cosR = Math.cos(ra);
  const v = new THREE.Vector3();
  for (let x = -n; x <= n; x++)
    for (let y = -n; y <= n; y++)
      for (let z = -n; z <= n; z++) {
        const l = geo.userData.buckets.get(`${bx + x},${by + y},${bz + z}`);
        if (!l) continue;
        for (const i of l) {
          v.fromBufferAttribute(pos, i).normalize();
          if (v.dot(dir) < cosR) continue;
          list.push(i);
          v.multiplyScalar(RADIUS + terrainHeight(v));
          pos.setXYZ(i, v.x, v.y, v.z);
        }
      }
  pos.needsUpdate = true;
  // Normals only around the changed vertices (vertex → triangle lists).
  const index = geo.index.array;
  if (!geo.userData.vt) {
    const cnt = new Uint32Array(pos.count + 1);
    for (let i = 0; i < index.length; i++) cnt[index[i] + 1]++;
    for (let i = 0; i < pos.count; i++) cnt[i + 1] += cnt[i];
    const fill = cnt.slice();
    const list = new Uint32Array(index.length);
    for (let i = 0; i < index.length; i++) list[fill[index[i]]++] = (i / 3) | 0;
    geo.userData.vt = { start: cnt, list };
  }
  const { start, list: vt } = geo.userData.vt;
  const nrm = geo.attributes.normal;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), acc = new THREE.Vector3();
  for (const i of list) {
    acc.set(0, 0, 0);
    for (let k = start[i]; k < start[i + 1]; k++) {
      const t = vt[k] * 3;
      a.fromBufferAttribute(pos, index[t]);
      b.fromBufferAttribute(pos, index[t + 1]);
      c.fromBufferAttribute(pos, index[t + 2]);
      c.sub(b);
      a.sub(b);
      acc.add(c.cross(a));
    }
    acc.normalize();
    nrm.setXYZ(i, acc.x, acc.y, acc.z);
  }
  nrm.needsUpdate = true;
  const colors = geo.attributes.color.array;
  const rock = geo.attributes.aRock.array;
  for (const i of list) shadeTerrainVertex(i, pos, geo.attributes.normal, colors, rock);
  geo.attributes.color.needsUpdate = true;
  geo.attributes.aRock.needsUpdate = true;
}

export function buildTerrain() {
  let geo = new THREE.IcosahedronGeometry(1, 128);
  geo.deleteAttribute('normal');
  geo.deleteAttribute('uv');
  geo = mergeVertices(geo);

  const pos = geo.attributes.position;
  const heights = new Float32Array(pos.count);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    const h = terrainHeight(v);
    heights[i] = h;
    v.multiplyScalar(RADIUS + h);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();

  const normal = geo.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  const rockAttr = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) shadeTerrainVertex(i, pos, normal, colors, rockAttr);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aRock', new THREE.BufferAttribute(rockAttr, 1));

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  // Rock areas get faceted (flat) shading like the boulders and trees; grass
  // and sand stay smooth.
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = 'attribute float aRock;\nvarying float vRock;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n  vRock = aRock;',
    );
    shader.fragmentShader = 'varying float vRock;\n' + shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
  vec3 facetN = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
  normal = normalize(mix(normal, facetN, vRock * 0.6));`,
    );
  };
  mat.customProgramCacheKey = () => 'terrain-facets';
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  return mesh;
}

const _up = new THREE.Vector3(0, 1, 0);
const _s1 = new THREE.Vector3();
const _s2 = new THREE.Vector3();
const _s3 = new THREE.Vector3();

// How far the ground mesh lies below the exact height here. The mesh is flat
// between vertices (~1.1 m apart), so on ridges it cuts below the noise
// surface; plants placed at the exact height would float.
export function meshSag(d, h = terrainHeight(d)) {
  tangentBasis(d, _s1, _s2);
  const e = 0.6 / RADIUS;
  let avg = 0;
  for (const [a, b] of [[e, 0], [-e, 0], [0, e], [0, -e]]) {
    _s3.copy(d).addScaledVector(_s1, a).addScaledVector(_s2, b).normalize();
    avg += terrainHeight(_s3);
  }
  return Math.max(0, h - avg / 4) * 1.2;
}

function placeOnSurface(d, sink, scale, yaw, out) {
  const q = new THREE.Quaternion().setFromUnitVectors(_up, d);
  const qy = new THREE.Quaternion().setFromAxisAngle(_up, yaw);
  q.multiply(qy);
  const h = terrainHeight(d);
  const p = d.clone().multiplyScalar(RADIUS + h - sink - meshSag(d, h));
  out.compose(p, q, scale);
  return out;
}

function randomDir(rand, out) {
  const u = rand() * 2 - 1;
  const t = rand() * Math.PI * 2;
  const s = Math.sqrt(1 - u * u);
  return out.set(s * Math.cos(t), u, s * Math.sin(t));
}

// Trees, rocks and grass tufts. Returns the group and simple cylinder colliders.
export function buildScatter(seed = 7, clearDir = null, clearMeters = 7) {
  const rand = mulberry32(seed);
  const clearCos = Math.cos(clearMeters / RADIUS);
  const blocked = (dir) => clearDir && dir.dot(clearDir) > clearCos;
  const group = new THREE.Group();
  const colliders = [];
  const d = new THREE.Vector3();
  const n = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const s = new THREE.Vector3();

  let placed = 0;
  // Trees: pines up high and in dense forest, round leafy trees in the low
  // meadows (some in autumn colours), bushes along forest edges.
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#5a4a3d', roughness: 1 });
  const pineCount = 1300;
  const roundCount = 700;
  const pineTrunks = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.16, 0.26, 2.2, 6).translate(0, 1.1, 0), trunkMat, pineCount);
  const pineCrowns = new THREE.InstancedMesh(
    mergeCones(),
    addWind(new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.9, flatShading: true }), { amp: 0.09, height: 5 }),
    pineCount);
  const roundTrunks = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.13, 0.22, 2.6, 6).translate(0, 1.3, 0), trunkMat, roundCount);
  const roundCrowns = new THREE.InstancedMesh(
    blobGeometry([[0, 3.3, 0, 1.35], [0.75, 2.9, 0.3, 0.95], [-0.7, 3.0, -0.35, 1.0], [0.1, 4.05, -0.1, 0.9]], 5, true, 2),
    addWind(new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.9 }), { amp: 0.1, height: 4.5 }),
    roundCount);
  const crownColor = new THREE.Color();
  let pines = 0;
  let rounds = 0;
  for (let tries = 0; (pines < pineCount || rounds < roundCount) && tries < 90000; tries++) {
    randomDir(rand, d);
    if (blocked(d)) continue;
    const h = terrainHeight(d);
    if (h < SEA + 1.8 || h > 20) continue;
    const forest = fbm(d.x * 4.5 + 2, d.y * 4.5, d.z * 4.5, 3, 71);
    if (forest < 0.02 && rand() > 0.04) continue;
    surfaceNormal(d, n);
    if (n.dot(d) < 0.9) continue;
    const kind = fbm(d.x * 7 - 5, d.y * 7, d.z * 7 + 1, 2, 81) + (h - 7) * 0.05;
    const round = kind < -0.02;
    const sc = 0.75 + rand() * 0.9;
    s.set(sc, sc * (0.85 + rand() * 0.4), sc);
    placeOnSurface(d, 0.15, s, rand() * Math.PI * 2, m);
    if (round) {
      if (rounds >= roundCount) continue;
      roundTrunks.setMatrixAt(rounds, m);
      roundCrowns.setMatrixAt(rounds, m);
      if (rand() < 0.14) crownColor.setHSL(0.07 + rand() * 0.06, 0.65, 0.42 + rand() * 0.08);
      else crownColor.setHSL(0.22 + rand() * 0.07, 0.45 + rand() * 0.15, 0.33 + rand() * 0.09);
      roundCrowns.setColorAt(rounds, crownColor);
      rounds++;
    } else {
      if (pines >= pineCount) continue;
      pineTrunks.setMatrixAt(pines, m);
      pineCrowns.setMatrixAt(pines, m);
      crownColor.setHSL(0.27 + rand() * 0.07, 0.42 + rand() * 0.15, 0.25 + rand() * 0.08);
      pineCrowns.setColorAt(pines, crownColor);
      pines++;
    }
    colliders.push({ kind: 'tree', p: d.clone().multiplyScalar(surfaceRadius(d)), r: 0.28 * sc });
  }
  pineTrunks.count = pineCrowns.count = pines;
  roundTrunks.count = roundCrowns.count = rounds;
  for (const mesh of [pineTrunks, pineCrowns, roundTrunks, roundCrowns]) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  const bushCount = 1400;
  const bushes = new THREE.InstancedMesh(
    blobGeometry([[0, 0.45, 0, 0.6], [0.45, 0.35, 0.15, 0.45], [-0.4, 0.38, -0.2, 0.5]], 9),
    addWind(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95 }), { amp: 0.04, height: 1, base: [0.0, 0.55] }),
    bushCount);
  placed = 0;
  for (let tries = 0; placed < bushCount && tries < 40000; tries++) {
    randomDir(rand, d);
    if (blocked(d)) continue;
    const h = terrainHeight(d);
    if (h < SEA + 1.6 || h > 16) continue;
    const forest = fbm(d.x * 4.5 + 2, d.y * 4.5, d.z * 4.5, 3, 71);
    if (Math.abs(forest - 0.02) > 0.09 && rand() > 0.15) continue;
    surfaceNormal(d, n);
    if (n.dot(d) < 0.85) continue;
    const sc = 0.6 + rand() * 0.8;
    s.set(sc, sc * (0.7 + rand() * 0.4), sc);
    placeOnSurface(d, 0.1, s, rand() * Math.PI * 2, m);
    bushes.setMatrixAt(placed, m);
    crownColor.setHSL(0.24 + rand() * 0.07, 0.4 + rand() * 0.15, 0.22 + rand() * 0.08);
    bushes.setColorAt(placed, crownColor);
    placed++;
  }
  bushes.count = placed;
  bushes.castShadow = true;
  bushes.receiveShadow = true;
  group.add(bushes);

  // Rocks
  const rockCount = 700;
  const rockGeo = jitteredRock();
  rockGeo.computeBoundingBox();
  const rockTop = rockGeo.boundingBox.max.y;
  const rockSide = (rockGeo.boundingBox.max.x - rockGeo.boundingBox.min.x + rockGeo.boundingBox.max.z - rockGeo.boundingBox.min.z) / 4;
  const rocks = new THREE.InstancedMesh(
    rockGeo,
    texturize(
      addWind(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95, flatShading: true }), {
        amp: 0,
        base: [-0.55, 0.45],
        moss: true,
      }),
      [SURF.grain],
      SURF.grain,
      'rock',
    ),
    rockCount,
  );
  const rockColor = new THREE.Color();
  placed = 0;
  for (let tries = 0; placed < rockCount && tries < 20000; tries++) {
    randomDir(rand, d);
    if (blocked(d)) continue;
    const h = terrainHeight(d);
    if (h < SEA - 2) continue;
    const big = rand() < 0.12;
    const sc = big ? 1.6 + rand() * 2.2 : 0.25 + rand() * 0.7;
    s.set(sc * (0.8 + rand() * 0.6), sc * (0.5 + rand() * 0.5), sc * (0.8 + rand() * 0.6));
    placeOnSurface(d, sc * 0.25, s, rand() * Math.PI * 2, m);
    rocks.setMatrixAt(placed, m);
    const g = 0.42 + rand() * 0.16;
    rockColor.setRGB(g, g * 0.96, g * 0.9);
    rocks.setColorAt(placed, rockColor);
    if (sc > 0.3) {
      // Dome collider: walkable top, solid sides.
      const base = surfaceRadius(d);
      colliders.push({
        kind: 'rock',
        p: d.clone().multiplyScalar(base),
        base,
        r: ((s.x + s.z) / 2) * rockSide * 0.92,
        top: Math.max(0.1, s.y * rockTop * 0.97 - sc * 0.25),
      });
    }
    placed++;
  }
  rocks.count = placed;
  rocks.castShadow = true;
  rocks.receiveShadow = true;
  group.add(rocks);

  // Grass tufts: dense, darker at the base, bending in the wind.
  const tuftCount = 46000;
  const tuftGeo = tuftGeometry();
  const tuftN = new THREE.InstancedBufferAttribute(new Float32Array(tuftCount * 3), 3);
  tuftGeo.setAttribute('aGroundN', tuftN);
  const tufts = new THREE.InstancedMesh(
    tuftGeo,
    addWind(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1 }), {
      amp: 0.16,
      height: 0.55,
      tint: true,
      groundNormal: true,
      fade: [110, 190], // sub-pixel from further away: they would read as dark grain
    }),
    tuftCount,
  );
  const tuftColor = new THREE.Color();
  placed = 0;
  for (let tries = 0; placed < tuftCount && tries < 260000; tries++) {
    randomDir(rand, d);
    if (blocked(d)) continue;
    const h = terrainHeight(d);
    if (h < SEA + 1.5 || h > 17) continue;
    surfaceNormal(d, n);
    if (n.dot(d) < 0.88) continue;
    const sc = 0.45 + rand() * 0.75;
    s.set(sc, sc * (0.7 + rand() * 0.9), sc);
    placeOnSurface(d, 0.04, s, rand() * Math.PI * 2, m);
    tufts.setMatrixAt(placed, m);
    tuftColor.setHSL(0.22 + rand() * 0.07, 0.55 + rand() * 0.12, 0.3 + rand() * 0.12);
    tufts.setColorAt(placed, tuftColor);
    tuftN.setXYZ(placed, n.x, n.y, n.z);
    placed++;
  }
  tufts.count = placed;
  tufts.receiveShadow = true;
  group.add(tufts);

  // Flowers in small meadow patches.
  const flowerCount = 4200;
  const stemMat = addWind(new THREE.MeshStandardMaterial({ color: '#5f8a3a', roughness: 1 }), { amp: 0.08, height: 0.36, fade: [90, 160] });
  const headMat = addWind(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.8 }), { amp: 0.08, height: 0.36, fade: [90, 160] });
  const stems = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.008, 0.012, 0.34, 3).translate(0, 0.17, 0), stemMat, flowerCount);
  const heads = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.055, 0).scale(1, 0.6, 1).translate(0, 0.35, 0), headMat, flowerCount);
  const palette = ['#f6f2e6', '#f4c94a', '#a184d8', '#e8746e', '#f6f2e6', '#f0a6c4'].map((c) => new THREE.Color(c));
  const centre = new THREE.Vector3();
  const ta = new THREE.Vector3();
  const tb = new THREE.Vector3();
  placed = 0;
  for (let tries = 0; placed < flowerCount && tries < 30000; tries++) {
    randomDir(rand, centre);
    if (blocked(centre)) continue;
    const h = terrainHeight(centre);
    if (h < SEA + 1.8 || h > 12) continue;
    const meadow = fbm(centre.x * 9, centre.y * 9, centre.z * 9, 3, 51);
    if (meadow < 0.08) continue;
    const forest = fbm(centre.x * 4.5 + 2, centre.y * 4.5, centre.z * 4.5, 3, 71);
    if (forest > 0.05) continue;
    tangentBasis(centre, ta, tb);
    const col = palette[Math.floor(rand() * palette.length)];
    const count = 5 + Math.floor(rand() * 12);
    for (let k = 0; k < count && placed < flowerCount; k++) {
      const r = Math.sqrt(rand()) * 2.2 / RADIUS;
      const ang = rand() * Math.PI * 2;
      d.copy(centre).addScaledVector(ta, Math.cos(ang) * r).addScaledVector(tb, Math.sin(ang) * r).normalize();
      const sc = 0.7 + rand() * 0.7;
      s.set(sc, sc * (0.8 + rand() * 0.5), sc);
      placeOnSurface(d, 0.02, s, rand() * Math.PI * 2, m);
      stems.setMatrixAt(placed, m);
      heads.setMatrixAt(placed, m);
      heads.setColorAt(placed, col);
      placed++;
    }
  }
  stems.count = heads.count = placed;
  stems.receiveShadow = heads.receiveShadow = true;
  group.add(stems, heads);

  return { group, colliders };
}

function blobGeometry(blobs, seed, shade = false, detail = 1) {
  const rand = mulberry32(seed);
  const parts = blobs.map(([x, y, z, r]) => {
    const g = new THREE.IcosahedronGeometry(r, detail);
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      p.setXYZ(i, v.x, v.y * 0.85, v.z);
      // Smooth puffy normals (for a squashed sphere).
      v.set(v.x, v.y / 0.85, v.z).normalize();
      n.setXYZ(i, v.x, v.y, v.z);
    }
    return g.translate(x, y, z);
  });
  const merged = mergeGeometriesSimple(parts);
  // Small random dents so the blobs read as foliage, not spheres.
  const p = merged.attributes.position;
  const v = new THREE.Vector3();
  const seen = new Map();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const key = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;
    let k = seen.get(key);
    if (k === undefined) {
      k = 0.9 + rand() * 0.2;
      seen.set(key, k);
    }
    p.setXYZ(i, v.x * k, v.y * (0.95 + (k - 0.9) * 0.5), v.z * k);
  }
  if (shade) {
    // Darker low down and toward the middle (inside the crown), lighter on top.
    merged.computeBoundingBox();
    const bb = merged.boundingBox;
    const cx = (bb.min.x + bb.max.x) / 2;
    const cz = (bb.min.z + bb.max.z) / 2;
    const rMax = Math.max(bb.max.x - cx, bb.max.z - cz);
    const shaded = shadeGeometry(merged, (x, y, z) => {
      const up = THREE.MathUtils.smoothstep(y, bb.min.y, bb.max.y);
      const out = Math.min(1, Math.hypot(x - cx, z - cz) / rMax);
      return 0.5 + 0.38 * Math.pow(up, 0.8) + 0.12 * out;
    });
    merged.setAttribute('color', shaded.attributes.color);
  }
  merged.computeVertexNormals();
  return merged;
}

// Baked light: a grey vertex colour per vertex (multiplied with the
// instance colour), so crowns are darker inside and underneath.
function shadeGeometry(geo, f) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const p = g.attributes.position;
  const c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const k = f(p.getX(i), p.getY(i), p.getZ(i));
    c[i * 3] = c[i * 3 + 1] = c[i * 3 + 2] = k;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

function mergeCones() {
  // Each tier: dark at its rim (in the shade of the tier above), lit at the
  // tip. The whole tree is also lighter toward the top.
  const tiers = [
    [1.25, 2.2, 2.6],
    [1.0, 1.9, 3.5],
    [0.7, 1.6, 4.4],
  ];
  const parts = tiers.map(([r, h, y]) =>
    shadeGeometry(new THREE.ConeGeometry(r, h, 7).translate(0, y, 0), (x, vy) => {
      const t = THREE.MathUtils.clamp((vy - (y - h / 2)) / h, 0, 1);
      const tree = THREE.MathUtils.smoothstep(vy, 1.5, 5.2);
      return (0.55 + 0.45 * Math.pow(t, 0.7)) * (0.78 + 0.22 * tree);
    }));
  const merged = mergeGeometriesSimple(parts);
  merged.computeVertexNormals();
  return merged;
}

function mergeGeometriesSimple(geos) {
  const nonIndexed = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  const withColor = nonIndexed.every((g) => g.attributes.color);
  const withNormal = nonIndexed.every((g) => g.attributes.normal);
  let total = 0;
  for (const g of nonIndexed) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3);
  const col = withColor ? new Float32Array(total * 3) : null;
  const nrm = withNormal ? new Float32Array(total * 3) : null;
  let o = 0;
  for (const g of nonIndexed) {
    pos.set(g.attributes.position.array, o);
    if (col) col.set(g.attributes.color.array, o);
    if (nrm) nrm.set(g.attributes.normal.array, o);
    o += g.attributes.position.array.length;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (nrm) out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  return out;
}

export function jitteredRock() {
  // A boulder: a lumpy sphere cut by a few planes, so it has flat chiselled
  // faces and edges (and a flat-ish base), not a smooth potato.
  const geo = new THREE.IcosahedronGeometry(1, 2);
  const p = geo.attributes.position;
  const v = new THREE.Vector3();
  const rand = mulberry32(99);
  const cuts = [];
  for (let i = 0; i < 7; i++) {
    const u = rand() * 1.6 - 0.6; // mostly sideways and up
    const t = rand() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    cuts.push({ n: new THREE.Vector3(s * Math.cos(t), u, s * Math.sin(t)), d: 0.68 + rand() * 0.18 });
  }
  cuts.push({ n: new THREE.Vector3(0, -1, 0), d: 0.55 }); // base
  const seen = new Map();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const key = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;
    let k = seen.get(key);
    if (k === undefined) {
      k = 0.88 + rand() * 0.2;
      seen.set(key, k);
    }
    v.multiplyScalar(k);
    for (const c of cuts) {
      const over = v.dot(c.n) - c.d;
      if (over > 0) v.addScaledVector(c.n, -over);
    }
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  // Texture coordinates for the stone grain, per chiselled face.
  const uv = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0), o = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1);
    c.fromBufferAttribute(p, i + 2);
    faceUV(a, b, c, up, o, uv);
  }
  geo.setAttribute('surfUv', new THREE.Float32BufferAttribute(uv, 2));
  return geo;
}

export function tuftGeometry() {
  // Three crossed blades.
  const blades = [];
  for (let i = 0; i < 4; i++) {
    const g = new THREE.BufferGeometry();
    const w = 0.07;
    g.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-w, 0, 0, w, 0, 0, 0.03, 0.55, 0]), 3),
    );
    g.rotateY((i / 4) * Math.PI + i * 0.3);
    g.rotateZ((i - 1.5) * 0.2);
    blades.push(g);
  }
  // Add each blade again with reversed winding so both sides are front faces
  // (DoubleSide would flip the normal and darken the back).
  const reversed = blades.map((g) => {
    const a = g.attributes.position.array;
    const r = new Float32Array(a.length);
    for (let i = 0; i < a.length; i += 9) {
      r.set(a.subarray(i, i + 3), i);
      r.set(a.subarray(i + 6, i + 9), i + 3);
      r.set(a.subarray(i + 3, i + 6), i + 6);
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(r, 3));
    return out;
  });
  const merged = mergeGeometriesSimple([...blades, ...reversed]);
  // Normals point "up" so tufts shade like the ground under them.
  const normals = new Float32Array(merged.attributes.position.count * 3);
  for (let i = 0; i < normals.length; i += 3) normals[i + 1] = 1;
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return merged;
}

// Find a calm grassy spawn direction.
export function findSpawn(seed = 3) {
  const rand = mulberry32(seed);
  const d = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < 20000; i++) {
    randomDir(rand, d);
    const h = terrainHeight(d);
    if (h < SEA + 2.5 || h > 6) continue;
    if (surfaceNormal(d, n).dot(d) < 0.97) continue;
    // Prefer a spot with sea nearby for a view.
    let seaNear = false;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    tangentBasis(d, a, b);
    for (let k = 0; k < 12; k++) {
      const ang = (k / 12) * Math.PI * 2;
      const probe = d.clone().addScaledVector(a, Math.cos(ang) * 0.2).addScaledVector(b, Math.sin(ang) * 0.2).normalize();
      if (terrainHeight(probe) < SEA - 1) seaNear = true;
    }
    if (seaNear) return d.clone();
  }
  return new THREE.Vector3(0, 1, 0);
}

// Exact radius of the rendered ground mesh along unit dir d (the mesh is flat
// between vertices). Triangles are found through a hash of their centre
// directions, built once; heights come from the live positions, so ground
// edits are followed.
const MR_CELL = 0.01;
const mrKey = (x, y, z) => (x + 128) * 65536 + (y + 128) * 256 + (z + 128);
let mrIndex = null;
const _ma = new THREE.Vector3();
const _mb = new THREE.Vector3();
const _mc = new THREE.Vector3();
const _mn = new THREE.Vector3();
const _mx = new THREE.Vector3();
export function meshRadius(mesh, d) {
  const geo = mesh.geometry;
  const idx = geo.index.array;
  const pos = geo.attributes.position;
  if (!mrIndex || mrIndex.geo !== geo) {
    const map = new Map();
    for (let t = 0; t < idx.length; t += 3) {
      _ma.fromBufferAttribute(pos, idx[t]).add(_mb.fromBufferAttribute(pos, idx[t + 1])).add(_mc.fromBufferAttribute(pos, idx[t + 2])).normalize();
      const k = mrKey(Math.floor(_ma.x / MR_CELL), Math.floor(_ma.y / MR_CELL), Math.floor(_ma.z / MR_CELL));
      let l = map.get(k);
      if (!l) map.set(k, (l = []));
      l.push(t);
    }
    mrIndex = { geo, map };
  }
  const bx = Math.floor(d.x / MR_CELL), by = Math.floor(d.y / MR_CELL), bz = Math.floor(d.z / MR_CELL);
  for (let x = -1; x <= 1; x++)
    for (let y = -1; y <= 1; y++)
      for (let z = -1; z <= 1; z++) {
        const l = mrIndex.map.get(mrKey(bx + x, by + y, bz + z));
        if (!l) continue;
        for (const t of l) {
          _ma.fromBufferAttribute(pos, idx[t]);
          _mb.fromBufferAttribute(pos, idx[t + 1]);
          _mc.fromBufferAttribute(pos, idx[t + 2]);
          // Ray from the centre along d: inside the triangle's three edge planes?
          if (_mx.crossVectors(_ma, _mb).dot(d) * _mn.crossVectors(_ma, _mb).dot(_mc) < 0) continue;
          if (_mx.crossVectors(_mb, _mc).dot(d) * _mn.crossVectors(_mb, _mc).dot(_ma) < 0) continue;
          if (_mx.crossVectors(_mc, _ma).dot(d) * _mn.crossVectors(_mc, _ma).dot(_mb) < 0) continue;
          _mn.subVectors(_mb, _ma).cross(_mx.subVectors(_mc, _ma));
          const den = _mn.dot(d);
          if (Math.abs(den) < 1e-9) continue;
          return _mn.dot(_ma) / den;
        }
      }
  const h = terrainHeight(d);
  return RADIUS + h - meshSag(d, h);
}
