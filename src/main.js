import * as THREE from 'three';
import './cel.js';
import {
  RADIUS,
  SEA,
  buildTerrain,
  buildScatter,
  findSpawn,
  surfaceRadius,
  tangentBasis,
} from './planet.js';
import { buildSky, buildCelestial, skyFactors, PALETTE } from './sky.js';
import { Player } from './player.js';
import { buildWater, waterRadius } from './water.js';
import { mulberry32 } from './noise.js';
import { buildClouds } from './clouds.js';
import { wind } from './wind.js';
import { GrassField } from './grassfield.js';
import { Body } from './bodies.js';
import { terrainHeight } from './planet.js';
import { Avatar } from './avatar.js';
import { buildAtmosphere } from './atmosphere.js';
import { buildGrid } from './grid.js';
import { Buildings } from './buildings.js';
import { Editor } from './editor.js';
import { TerrainEdit } from './terrainedit.js';
import { setTerrainOffset, refreshTerrain } from './planet.js';
import { refreshWater } from './water.js';
import { loadLayout, saveLayout, resetLayout } from './layout.js';
import { Village } from './village.js';
import { Interiors } from './interiors.js';
import { makeLocal, streetDist, PLAN } from './townplan.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const canvas = document.querySelector('#scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(PALETTE.horizonDay.clone(), 0.0034);
const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.08, 9000);

// Post: bloom only on very bright pixels (sun, fire, water glints), then tone map.
const composer = new EffectComposer(renderer);
// Two passes share one depth buffer: first the sky and far bodies (lit by a
// plain sun), then the body you are on (lit by the local sun with sunset,
// night and shadows). So a far planet is lit by the sun even when it is
// night where you stand.
const LOCAL = 0;
const FAR = 1;
class LayerPass extends RenderPass {
  constructor(layer, clear) {
    super(scene, camera);
    this.layer = layer;
    this.clear = clear;
  }
  render(...args) {
    camera.layers.set(this.layer);
    super.render(...args);
  }
}
composer.addPass(new LayerPass(FAR, true));
composer.addPass(new LayerPass(LOCAL, false));
function setLayer(obj, layer) {
  obj.traverse((o) => o.layers.set(layer));
}
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.5, 0.55, 1.35);
// Clean invalid pixels (NaN/Inf) before bloom: bloom would spread one bad
// pixel into a flashing black square.
composer.addPass(
  new ShaderPass({
    uniforms: { tDiffuse: { value: null } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      varying vec2 vUv;
      void main() {
        vec4 c = texture2D(tDiffuse, vUv);
        bvec4 bad = bvec4(c.r != c.r || c.r > 1e4, c.g != c.g || c.g > 1e4, c.b != c.b || c.b > 1e4, c.a != c.a);
        if (any(bad)) c = vec4(0.0, 0.0, 0.0, 1.0);
        gl_FragColor = min(c, vec4(64.0));
      }
    `,
  }),
);
composer.addPass(bloom);
composer.addPass(new OutputPass());
// Gentle grade: a touch more saturation, cool shadows, soft vignette.
const grade = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uVignette: { value: 0.28 } },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uVignette;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = mix(vec3(l), c.rgb, 1.2);
      c.rgb += vec3(-0.008, 0.0, 0.014) * (1.0 - smoothstep(0.0, 0.45, l));
      vec2 d = vUv - 0.5;
      c.rgb *= 1.0 - uVignette * smoothstep(0.25, 0.85, dot(d, d) * 2.2);
      gl_FragColor = c;
    }
  `,
});
composer.addPass(grade);

// --- World -----------------------------------------------------------------
// The build grid comes first: ground edits live on its corners and must be
// in place before anything reads the terrain height.
const grid = buildGrid();
const groundEdit = new TerrainEdit(grid);
// Public build (`npm run build:public`): walk only, no build mode, and
// always the repo's layout.
const PUBLIC = import.meta.env.MODE === 'public';
const layout = loadLayout(PUBLIC);
groundEdit.load(layout.ground);
setTerrainOffset(groundEdit.offset);
const spawnDir = findSpawn();
const east = new THREE.Vector3();
const north = new THREE.Vector3();
tangentBasis(spawnDir, east, north);

const fireDir = spawnDir.clone().addScaledVector(north, 3.6 / RADIUS).normalize();
const homeRoot = new THREE.Group();
scene.add(homeRoot);
const terrain = buildTerrain();
homeRoot.add(terrain);
const water = buildWater();
homeRoot.add(water.mesh);
const { group: scatter, colliders } = buildScatter(7, fireDir, 6);
homeRoot.add(scatter);

const fire = buildCampfire(fireDir);
homeRoot.add(fire.group);
colliders.push({ kind: 'tree', p: fireDir.clone().multiplyScalar(surfaceRadius(fireDir)), r: 0.6 });

// Build grid and buildings. Plants and their colliders inside or right next
// to a building are hidden.
const buildings = new Buildings(grid);
// The town plan's frame (local metres east and north of the spawn). Doors
// face the nearest street.
const local = makeLocal(spawnDir, east, north, RADIUS);
// Towers in the plan get a belfry (village.js) instead of a roof.
buildings.openTop = new Set(PLAN.landmarks.filter((l) => l.kind === 'tower').map((l) => grid.find(local.dir(l.c[0], l.c[1]))));
// Distance (m) from a point to the nearest street or the piazza (0 on it),
// so door stairs keep off the paving.
buildings.streetAt = (d) => {
  const [x, y] = local.loc(d);
  return streetDist(x, y);
};
buildings.doorCost = (front) => {
  const [x, y] = local.loc(front);
  return Math.min(6, streetDist(x, y)) * 0.8;
};
homeRoot.add(buildings.group);
const baseColliders = colliders.slice();
const scatterOrig = [];
scatter.traverse((o) => {
  if (!o.isInstancedMesh) return;
  // Nearest grid corner of each plant (they only ever move up and down).
  const m = o.instanceMatrix.array.slice();
  const corner = new Int32Array(o.count);
  const d = new THREE.Vector3();
  for (let i = 0; i < o.count; i++) corner[i] = grid.find(d.set(m[i * 16 + 12], m[i * 16 + 13], m[i * 16 + 14]).normalize());
  scatterOrig.push({ mesh: o, m, corner });
});
const colliderCorner = new Map(colliders.map((c) => [c, grid.find(c.p.clone().normalize())]));
const _cd = new THREE.Vector3();
// Plants on village paths or under village props are hidden too.
let villageHide = null;
function markVillageHide() {
  villageHide = scatterOrig.map(({ mesh, m }) => {
    const f = new Uint8Array(mesh.count);
    if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
    const gr = mesh.geometry.boundingSphere.radius;
    for (let i = 0; i < mesh.count; i++) {
      _cd.set(m[i * 16 + 12], m[i * 16 + 13], m[i * 16 + 14]);
      // Keep a plant's own size clear of paths and props.
      const sc = Math.hypot(m[i * 16], m[i * 16 + 1], m[i * 16 + 2]);
      const margin = 0.3 + Math.min(3.5, gr * sc);
      _cd.normalize();
      f[i] = village.onPath(_cd, margin) || village.taken(_cd, margin) ? 1 : 0;
    }
    return f;
  });
  for (const c of baseColliders) c.villageHide = village.onPath(_cd.copy(c.p).normalize(), 0.4) || village.taken(_cd, 0.3);
}
function applyClearing() {
  const blocked = new Set();
  for (const v of buildings.occupiedCorners()) {
    blocked.add(v);
    for (const w of grid.neighbors[v]) blocked.add(w);
  }
  for (const [si, { mesh, m, corner }] of scatterOrig.entries()) {
    const arr = mesh.instanceMatrix.array;
    const vh = villageHide?.[si];
    for (let i = 0; i < mesh.count; i++) {
      const o = i * 16;
      const hide = (blocked.size > 0 && blocked.has(corner[i])) || (vh && vh[i]);
      for (let j = 0; j < 16; j++) arr[o + j] = hide ? 0 : m[o + j];
    }
    mesh.instanceMatrix.needsUpdate = true;
  }
  colliders.length = 0;
  for (const c of baseColliders) {
    if (blocked.size && blocked.has(colliderCorner.get(c))) continue;
    if (c.villageHide) continue;
    colliders.push(c);
  }
  colliders.push(...buildings.colliders);
  if (village) colliders.push(...village.colliders);
}

const grassField = new GrassField(fireDir, 1.4);
homeRoot.add(grassField.group);

const clouds = buildClouds();
homeRoot.add(clouds.group);
const atmosphere = buildAtmosphere(RADIUS + 2, RADIUS + 90);
homeRoot.add(atmosphere.mesh);

const sky = buildSky();
scene.add(sky.mesh);
const celestial = buildCelestial();
scene.add(celestial.group);
setLayer(sky.mesh, FAR);
setLayer(celestial.group, FAR);

// --- Light -----------------------------------------------------------------
const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
const sc = sun.shadow.camera;
sc.left = -42;
sc.right = 42;
sc.top = 42;
sc.bottom = -42;
sc.near = 1;
sc.far = 320;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.05;
scene.add(sun, sun.target);

const hemi = new THREE.HemisphereLight(0xaaccff, 0x332a20, 1.0);
scene.add(hemi);

// Lights for far bodies: plain sunlight plus a little fill.
const farSun = new THREE.DirectionalLight(0xfff4e6, 3.0);
farSun.layers.set(FAR);
const farFill = new THREE.AmbientLight(0x8a96b0, 0.45);
farFill.layers.set(FAR);
scene.add(farSun, farSun.target, farFill);

// --- Home planet -----------------------------------------------------------
// Home stays at the world origin; its day is the sky turning around it.
// The sun is far away along sunDir (drawn by the sky, lights everything).
const home = new Body({
  name: 'home',
  radius: RADIUS,
  gravity: 7.5,
  gRef: RADIUS + 40, // full gravity up to the mountain tops
  heightFn: terrainHeight,
  waterRadius,
  colliders,
  root: homeRoot,
  atmosphere: true,
});
const bodies = [home];
const interiors = new Interiors();
scene.add(interiors.root);
bodies.push(interiors.body);

// --- Player ----------------------------------------------------------------
const player = new Player(camera, home);
const avatar = new Avatar();
scene.add(avatar.group);
let layersFor = null;
function updateLayers() {
  if (layersFor === player.body) return;
  layersFor = player.body;
  for (const b of bodies) setLayer(b.root, b === player.body ? LOCAL : FAR);
}
// One ground brush tick: change heights, then move everything that sits on
// the ground there (plants, colliders, buildings) and redraw.
const _gd = new THREE.Vector3();
function onGround(dir, mode, radius, target) {
  const R = surfaceRadius(dir);
  const ra = radius / R + 0.04; // plus the blend reach
  const cosR = Math.cos(ra);
  const moved = [];
  for (const { mesh, m } of scatterOrig) {
    for (let i = 0; i < mesh.count; i++) {
      const o = i * 16;
      _gd.set(m[o + 12], m[o + 13], m[o + 14]).normalize();
      if (_gd.dot(dir) < cosR) continue;
      moved.push({ m, o, dir: _gd.clone(), before: surfaceRadius(_gd) });
    }
  }
  const cols = baseColliders
    .filter((c) => _gd.copy(c.p).normalize().dot(dir) >= cosR)
    .map((c) => ({ c, dir: c.p.clone().normalize(), before: surfaceRadius(_gd.copy(c.p).normalize()) }));
  const fireBefore = surfaceRadius(fireDir);

  groundEdit.brush(dir, radius, R, mode, mode === 'raise' || mode === 'lower' ? 0.35 : 1, (d) => Math.max(surfaceRadius(d), 0), target);

  for (const it of moved) {
    const dr = surfaceRadius(it.dir) - it.before;
    it.m[it.o + 12] += it.dir.x * dr;
    it.m[it.o + 13] += it.dir.y * dr;
    it.m[it.o + 14] += it.dir.z * dr;
  }
  for (const { c, dir: d, before } of cols) {
    const dr = surfaceRadius(d) - before;
    c.p.addScaledVector(d, dr);
    if (c.base !== undefined) c.base += dr;
  }
  const fdr = surfaceRadius(fireDir) - fireBefore;
  if (fdr) fire.group.position.addScaledVector(fireDir, fdr);
  refreshTerrain(terrain, dir, ra);
  refreshWater(water.mesh, dir, ra);
  // Buildings take their floor from the ground under them.
  let near = false;
  for (const v of buildings.occupiedCorners()) if (grid.point(v, _gd).dot(dir) > Math.cos(ra + 0.05)) near = true;
  if (near) buildings.rebuild();
  applyClearing();
}
function onGroundEnd() {
  saveWorld();
  rebuildVillage();
}
// The village follows the houses: rebuild it a moment after edits stop.
let village = null;
let villageTimer = 0;
function rebuildVillage() {
  village.rebuild();
  markVillageHide();
  applyClearing();
  grassField.rebuildNow(player.pos);
}
function onBlocksChange() {
  applyClearing();
  clearTimeout(villageTimer);
  villageTimer = setTimeout(rebuildVillage, 500);
}

function saveWorld() {
  saveLayout(buildings.list(), groundEdit.list());
}
const editor = new Editor({ camera, canvas, grid, buildings, onChange: onBlocksChange, onGround, onGroundEnd, onSave: saveWorld });
editor.load(layout.blocks);
if (PUBLIC) {
  editor.toolbar.remove();
  editor.palette.remove();
  document.querySelector('#buildhint')?.remove();
  const hint = document.querySelector('#hint');
  if (hint) hint.textContent = hint.textContent.replace(/ · B build$/, '');
}
village = new Village({ grid, buildings, fireDir, sunDir: buildings.sunDir, terrain, local });
homeRoot.add(village.group);
village.rebuild();
markVillageHide();
grassField.mask = (d) => village.onPath(d, 0.05) || village.taken(d, 0.1);
homeRoot.add(editor.outline, editor.ring);
applyClearing();
player.spawn(spawnDir, fire.group.position);
grassField.rebuildNow(player.pos);

// --- Time of day -----------------------------------------------------------
const axis = new THREE.Vector3().crossVectors(spawnDir, east).normalize();
// A painted moon in the sky (light only, nothing to visit): opposite the sun,
// a little behind it, so it rises after sunset and lights the night.
const moonBase = spawnDir.clone().negate().applyAxisAngle(axis, -0.55);
const moonDir = new THREE.Vector3();
const MOON_LIGHT = new THREE.Color(0.55, 0.66, 1.0);
const DAY_SECONDS = 480;
let dayAngle = -1.32; // early morning at spawn
let timeScale = 1;
const params = new URLSearchParams(location.search);
if (params.has('t')) dayAngle = Number(params.get('t'));
const celestialQ = new THREE.Quaternion();
const sunDir = new THREE.Vector3();
const shadowCenter = new THREE.Vector3();
buildings.sunDir.value = sunDir;
const warm = new THREE.Color(1.0, 0.46, 0.2);
const celInv = new THREE.Quaternion();
const tmpMat4 = new THREE.Matrix4();
const white = new THREE.Color(1.0, 0.96, 0.9);
const tmpColor = new THREE.Color();
const tmpDir = new THREE.Vector3();
let waterTime = 0;

function updateSky(dt) {
  dayAngle += (dt * timeScale * Math.PI * 2) / DAY_SECONDS;
  celestialQ.setFromAxisAngle(axis, dayAngle);
  sunDir.copy(spawnDir).applyQuaternion(celestialQ);
  moonDir.copy(moonBase).applyQuaternion(celestialQ);

  const body = player.body;
  const up = player.worldUp;
  // Horizon dip: from higher up you see (and get light from) a sun that is
  // already below the local horizon.
  const eyeR = camera.position.distanceTo(body.position);
  // The horizon you see is the land around you, not the far sea: on this
  // small planet the sea horizon from a hilltop is ~25 degrees down, which
  // would keep the sky bright long after the sun sets behind the hills.
  // So measure the dip from just below the ground under the eye.
  const groundR = body.surfaceRadius(tmpDir.copy(camera.position).sub(body.position).normalize());
  const horizonR = Math.max(body === home ? RADIUS + SEA : body.radius, groundR - 2);
  // Near the ground, hills and trees make the horizon you see higher than a
  // smooth sphere's: use less dip there; the full value higher up.
  const dipScale = THREE.MathUtils.lerp(0.4, 1, THREE.MathUtils.smoothstep(eyeR - groundR, 5, 60));
  const dip = dipScale * Math.sqrt(Math.max(0, 1 - (horizonR / Math.max(eyeR, horizonR)) ** 2));
  const sunUp = sunDir.dot(up) + dip;
  const { day, dusk } = skyFactors(sunUp);
  // Air: 1 near home, gone just above the clouds (48-74 m).
  const atm = body.atmosphere ? 1 - THREE.MathUtils.smoothstep(eyeR - RADIUS, 60, 160) : 0;

  sky.mesh.position.copy(camera.position);
  sky.uniforms.uUp.value.copy(up);
  sky.uniforms.uSun.value.copy(sunDir);
  sky.uniforms.uDip.value = dip;
  sky.uniforms.uCelInv.value.setFromMatrix4(tmpMat4.makeRotationFromQuaternion(celInv.copy(celestialQ).invert()));
  sky.uniforms.uNight.value = 1 - day;
  sky.uniforms.uMoon.value.copy(moonDir);
  sky.uniforms.uMoonVis.value = 1 - THREE.MathUtils.smoothstep(day, 0.3, 0.8) * atm;
  sky.uniforms.uAtm.value = atm;
  atmosphere.uniforms.uSun.value.copy(sunDir);
  atmosphere.uniforms.uStrength.value = body === home ? 1 - atm : 1;

  celestial.group.position.copy(camera.position);
  celestial.group.quaternion.copy(celestialQ);
  // Stars only once the sun is down (day < ~0.4), full at night.
  celestial.starMat.opacity = 1 - THREE.MathUtils.smoothstep(day, 0.05, 0.4) * 0.97 * atm;

  // Fog follows the horizon colour.
  const fog = scene.fog.color;
  fog.copy(PALETTE.horizonNight).lerp(PALETTE.horizonDay, day);
  fog.add(tmpColor.copy(PALETTE.dusk).multiplyScalar(dusk * 0.42));

  // Sun
  const sunStrength = THREE.MathUtils.smoothstep(sunUp, -0.06, 0.18);
  // Moonlight once the sun has gone (no overlap, so the light never jumps).
  const moonUp = moonDir.dot(up) + dip;
  const moonK = (1 - THREE.MathUtils.smoothstep(sunUp, -0.25, -0.06)) * THREE.MathUtils.smoothstep(moonUp, -0.04, 0.15) * atm;
  const lightDir = sunStrength > 0 ? sunDir : moonDir;
  if (sunStrength > 0) {
    sun.intensity = 3.2 * sunStrength;
    sun.color.copy(warm).lerp(white, THREE.MathUtils.smoothstep(sunUp, 0.06, 0.55));
  } else {
    sun.intensity = 0.6 * moonK;
    sun.color.copy(MOON_LIGHT);
  }
  sun.position.copy(shadowCenter).addScaledVector(lightDir, 150);
  sun.target.position.copy(shadowCenter);
  // Shadows stay on (switching them rebuilds every shader and can flash).
  farSun.position.copy(sunDir).multiplyScalar(1000);
  farSun.target.position.set(0, 0, 0);

  hemi.position.copy(up);
  hemi.color.setRGB(0.09, 0.12, 0.24).lerp(tmpColor.setRGB(0.55, 0.68, 0.95), day);
  hemi.groundColor.setRGB(0.02, 0.02, 0.03).lerp(tmpColor.setRGB(0.34, 0.29, 0.2), day);
  hemi.intensity = 0.7 + 0.45 * day;
  // Dusk: sky light turns from blue toward lavender, and dims a little, so
  // the warm sun reads.
  hemi.color.lerp(tmpColor.setRGB(0.6, 0.48, 0.6), dusk * 0.45);
  hemi.intensity *= 1 - dusk * day * 0.25;
  // In space there is no sky light: dim, neutral fill only.
  hemi.color.lerp(tmpColor.setRGB(0.22, 0.24, 0.3), 1 - atm);
  hemi.groundColor.lerp(tmpColor.setRGB(0.05, 0.05, 0.06), 1 - atm);
  hemi.intensity = THREE.MathUtils.lerp(0.45, hemi.intensity, atm);
  renderer.toneMappingExposure = 1.0 + (1 - day) * 0.5 * atm;

  // Water lighting follows the same sun and sky.
  const wu = water.uniforms;
  wu.uTime.value = waterTime;
  wu.uSun.value.copy(lightDir);
  const homeFar = body !== home;
  wu.uSunColor.value.copy(sun.color).multiplyScalar(sun.intensity / 3.2);
  // Moonlight is weaker on the sea, so the water does not glow at night.
  wu.uSunColor.value.multiplyScalar(0.45 + 0.55 * sunStrength);
  if (homeFar) wu.uSunColor.value.copy(white);
  wu.uAmbient.value.copy(hemi.color).multiplyScalar(hemi.intensity * 0.55);
  if (homeFar) wu.uAmbient.value.setRGB(0.18, 0.2, 0.26);
  wu.uSkyColor.value.copy(fog);

  // Clouds share the light.
  const cu = clouds.uniforms;
  cu.uSun.value.copy(lightDir);
  if (sunStrength > 0) cu.uSunColor.value.copy(sun.color).multiplyScalar(sunStrength);
  else cu.uSunColor.value.copy(MOON_LIGHT).multiplyScalar(0.12 * moonK);
  // Night clouds: only a little lighter than the night sky, not glowing.
  cu.uAmbient.value.setRGB(0.012, 0.016, 0.034).lerp(tmpColor.setRGB(0.6, 0.67, 0.8), day);
  cu.uDusk.value.copy(PALETTE.dusk).multiplyScalar(dusk * 0.55);
  if (homeFar) {
    cu.uSunColor.value.copy(white);
    cu.uAmbient.value.setRGB(0.12, 0.13, 0.17);
    cu.uDusk.value.setRGB(0, 0, 0);
  }

  // Under water: close blue haze.
  const camDir = tmpDir.copy(camera.position).normalize();
  const under = body === home && eyeR < waterRadius(camDir, waterTime);
  if (under) {
    fog.setRGB(0.02, 0.16, 0.24).multiplyScalar(0.25 + 0.75 * day);
    scene.fog.density = 0.09;
  } else {
    scene.fog.density = 0.0034 * atm;
  }
  return day;
}

// --- Campfire ----------------------------------------------------------------
function buildCampfire(dir) {
  const group = new THREE.Group();
  group.position.copy(dir).multiplyScalar(surfaceRadius(dir) - 0.05);
  group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);

  const stoneMat = new THREE.MeshStandardMaterial({ color: '#77716a', roughness: 1, flatShading: true });
  const stoneGeo = new THREE.IcosahedronGeometry(0.16, 0);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const s = new THREE.Mesh(stoneGeo, stoneMat);
    s.position.set(Math.cos(a) * 0.62, 0.05, Math.sin(a) * 0.62);
    s.rotation.set(a, a * 2, 0);
    s.scale.set(1.2, 0.8, 1);
    s.castShadow = true;
    group.add(s);
  }
  const logMat = new THREE.MeshStandardMaterial({ color: '#4a3324', roughness: 1 });
  const logGeo = new THREE.CylinderGeometry(0.07, 0.08, 0.9, 6);
  for (let i = 0; i < 4; i++) {
    const log = new THREE.Mesh(logGeo, logMat);
    const a = (i / 4) * Math.PI * 2;
    log.position.set(Math.cos(a) * 0.18, 0.22, Math.sin(a) * 0.18);
    log.rotation.set(0, -a, 0);
    log.rotateZ(Math.PI / 2 - 0.55);
    log.castShadow = true;
    group.add(log);
  }

  const flameMat = new THREE.MeshBasicMaterial({
    color: '#ff8a2a',
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  flameMat.color.multiplyScalar(2.2);
  const innerMat = flameMat.clone();
  innerMat.color.set('#ffd27a').multiplyScalar(2.6);
  const outer = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.85, 8, 1, true), flameMat);
  outer.position.y = 0.5;
  const inner = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.55, 8, 1, true), innerMat);
  inner.position.y = 0.4;
  group.add(outer, inner);

  const light = new THREE.PointLight('#ff8a3d', 18, 22, 1.6);
  light.position.y = 0.8;
  group.add(light);

  // Embers
  const emberCount = 48;
  const emberPos = new Float32Array(emberCount * 3);
  const emberLife = new Float32Array(emberCount);
  const rand = mulberry32(17);
  for (let i = 0; i < emberCount; i++) emberLife[i] = rand() * 2.5;
  const emberGeo = new THREE.BufferGeometry();
  emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPos, 3));
  const embers = new THREE.Points(
    emberGeo,
    new THREE.PointsMaterial({
      color: new THREE.Color('#ff9a3c').multiplyScalar(3),
      size: 0.022,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
  );
  embers.frustumCulled = false;
  group.add(embers);

  let t = 0;
  function update(dt) {
    t += dt;
    const f = 0.82 + Math.sin(t * 11.3) * 0.08 + Math.sin(t * 23.7) * 0.06 + (Math.random() - 0.5) * 0.08;
    light.intensity = 18 * f;
    outer.scale.set(1 + (f - 0.85) * 0.6, f * 1.1, 1 + (0.85 - f) * 0.4);
    inner.scale.set(1, 0.9 + (f - 0.8) * 0.8, 1);
    outer.rotation.y += dt * 1.3;
    inner.rotation.y -= dt * 2.1;
    for (let i = 0; i < emberCount; i++) {
      emberLife[i] += dt;
      if (emberLife[i] > 2.5) {
        emberLife[i] = 0;
        emberPos[i * 3] = (rand() - 0.5) * 0.3;
        emberPos[i * 3 + 1] = 0.3;
        emberPos[i * 3 + 2] = (rand() - 0.5) * 0.3;
      }
      emberPos[i * 3] += Math.sin(t * 2 + i) * dt * 0.15;
      emberPos[i * 3 + 1] += dt * (0.7 + (i % 5) * 0.12);
      emberPos[i * 3 + 2] += Math.cos(t * 1.7 + i) * dt * 0.15;
    }
    emberGeo.attributes.position.needsUpdate = true;
  }
  return { group, update };
}

// --- Input -----------------------------------------------------------------
const intro = document.querySelector('#intro');
intro.addEventListener('click', () => {
  if (!editor.active) canvas.requestPointerLock?.();
});
canvas.addEventListener('click', () => {
  if (!editor.active && document.pointerLockElement !== canvas) canvas.requestPointerLock?.();
});
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  document.body.classList.toggle('playing', locked);
  if (!locked) player.keys.clear();
});
document.addEventListener('mousemove', (e) => {
  if (document.pointerLockElement === canvas) player.look(e.movementX, e.movementY);
});
function toggleBuild() {
  if (PUBLIC || interiors.inside) return;
  if (editor.active) {
    editor.exit();
    player.keys.clear();
    canvas.requestPointerLock?.();
  } else {
    editor.enter(player.pos, player.forward);
    player.keys.clear();
  }
}
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyB' && !e.repeat) {
    toggleBuild();
    return;
  }
  if (editor.active) {
    if (e.code === 'BracketLeft') dayAngle -= 0.15;
    if (e.code === 'BracketRight') dayAngle += 0.15;
    if (e.code === 'KeyT') timeScale = timeScale === 0 ? 1 : 0;
    return;
  }
  player.keys.add(e.code);
  if (e.code === 'Space') {
    player.jumpQueued = true;
    e.preventDefault();
  }
  if (e.code === 'BracketLeft') dayAngle -= 0.15;
  if (e.code === 'BracketRight') dayAngle += 0.15;
  if (e.code === 'KeyT') timeScale = timeScale === 0 ? 1 : 0;
  if (e.code === 'KeyV') player.thirdPerson = !player.thirdPerson;
});

window.addEventListener('keyup', (e) => player.keys.delete(e.code));
window.addEventListener('blur', () => player.keys.clear());
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});

// --- Loop ------------------------------------------------------------------
const clock = new THREE.Clock();
function frame() {
  step(Math.min(clock.getDelta(), 1 / 20));
  requestAnimationFrame(frame);
}

function step(dt) {
  waterTime += dt;
  wind.uTime.value += dt;
  player.waterTime = waterTime;
  updateLayers();
  if (editor.active) shadowCenter.copy(editor.update(dt));
  else {
    player.update(dt);
    shadowCenter.copy(player.worldPos);
  }
  avatar.group.position.copy(player.worldPos);
  avatar.group.quaternion.copy(player.modelQuat);
  const radial = player.pos.clone().normalize();
  avatar.animate(dt, {
    s: Math.sqrt(Math.max(0, player.vel.lengthSq() - player.vel.dot(radial) ** 2)),
    run: player.keys.has('ShiftLeft') || player.keys.has('ShiftRight'),
    grounded: player.grounded,
    swimming: player.swimming,
    vr: player.vel.dot(radial),
    landDip: player.landDip,
    pitch: player.thirdPerson ? player.pitch : 0,
    firstPerson: !player.thirdPerson && !editor.active,
    seatH: player.seat ? player.seat.h : null,
  });
  if (player.body === home && player.altitude() < 60) grassField.update(player.pos);
  const day = updateSky(dt);
  // Inside a room the windows light it; the sun would leak through the
  // thin walls at the shadow edges.
  if (interiors.inside) sun.intensity = 0;
  if (!editor.active) interiors.update(dt, { player, home, buildings, day });
  fire.update(dt);
  village.playerPos = player.body === home ? player.pos : null;
  village.update(dt, east);
  clouds.group.rotateOnAxis(axis, dt * 0.004);
  composer.render();
}
frame();

// Debug handle for tuning from the console.
window.__world = {
  player,
  scene,
  renderer,
  bloom,
  grassField,
  bodies,
  home,
  grid,
  buildings,
  village,
  interiors,
  editor,
  groundEdit,
  // Layout as JSON (to copy into src/layout.json), or back to the repo's.
  exportLayout: (version) => JSON.stringify({ version, blocks: buildings.list(), ground: groundEdit.list() }),
  resetLayout,
  step,
  sunDir,
  setTime: (a) => (dayAngle = a),
  get time() {
    return dayAngle;
  },
  set timeScale(v) {
    timeScale = v;
  },
};
