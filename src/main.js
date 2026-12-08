import * as THREE from 'three';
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
scene.fog = new THREE.FogExp2(PALETTE.horizonDay.clone(), 0.0028);
const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.08, 9000);

// Post: bloom only on very bright pixels (sun, fire, water glints), then tone map.
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.5, 0.55, 1.35);
composer.addPass(bloom);
composer.addPass(new OutputPass());

// --- World -----------------------------------------------------------------
const spawnDir = findSpawn();
const east = new THREE.Vector3();
const north = new THREE.Vector3();
tangentBasis(spawnDir, east, north);

const fireDir = spawnDir.clone().addScaledVector(north, 3.6 / RADIUS).normalize();
const terrain = buildTerrain();
scene.add(terrain);
const water = buildWater();
scene.add(water.mesh);
const { group: scatter, colliders } = buildScatter(7, fireDir, 6);
scene.add(scatter);

const fire = buildCampfire(fireDir);
scene.add(fire.group);
colliders.push({ kind: 'tree', p: fireDir.clone().multiplyScalar(surfaceRadius(fireDir)), r: 0.6 });

const grassField = new GrassField(fireDir, 1.4);
scene.add(grassField.group);

const clouds = buildClouds();
scene.add(clouds.group);

const sky = buildSky();
scene.add(sky.mesh);
const celestial = buildCelestial();
scene.add(celestial.group);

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
sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);

const hemi = new THREE.HemisphereLight(0xaaccff, 0x332a20, 1.0);
scene.add(hemi);

// --- Player ----------------------------------------------------------------
const player = new Player(camera, colliders);
player.spawn(spawnDir, fire.group.position);
grassField.rebuildNow(player.pos);

// --- Time of day -----------------------------------------------------------
const axis = new THREE.Vector3().crossVectors(spawnDir, east).normalize();
const DAY_SECONDS = 480;
let dayAngle = -1.32; // early morning at spawn
let timeScale = 1;
const params = new URLSearchParams(location.search);
if (params.has('t')) dayAngle = Number(params.get('t'));
const celestialQ = new THREE.Quaternion();
const sunDir = new THREE.Vector3();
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

  const up = player.up;
  // Horizon dip: from higher up you see (and get light from) a sun that is
  // already below the local horizon.
  const eyeR = camera.position.length();
  const dip = Math.sqrt(Math.max(0, 1 - ((RADIUS + SEA) / Math.max(eyeR, RADIUS + SEA)) ** 2));
  const sunUp = sunDir.dot(up) + dip;
  const { day, dusk } = skyFactors(sunUp);

  sky.mesh.position.copy(camera.position);
  sky.uniforms.uUp.value.copy(up);
  sky.uniforms.uSun.value.copy(sunDir);
  sky.uniforms.uDip.value = dip;
  sky.uniforms.uCelInv.value.setFromMatrix4(tmpMat4.makeRotationFromQuaternion(celInv.copy(celestialQ).invert()));
  sky.uniforms.uNight.value = 1 - day;

  celestial.group.position.copy(camera.position);
  celestial.group.quaternion.copy(celestialQ);
  celestial.starMat.opacity = 1 - day * 0.97;
  // Daytime atmosphere washes out the giant and the moon.
  for (const mat of celestial.hazed) mat.opacity = 1 - day * 0.45;

  // Fog follows the horizon colour.
  const fog = scene.fog.color;
  fog.copy(PALETTE.horizonNight).lerp(PALETTE.horizonDay, day);
  fog.add(tmpColor.copy(PALETTE.dusk).multiplyScalar(dusk * 0.42));

  // Sun
  const sunStrength = THREE.MathUtils.smoothstep(sunUp, -0.06, 0.18);
  sun.intensity = 3.2 * sunStrength;
  sun.color.copy(warm).lerp(white, THREE.MathUtils.smoothstep(sunUp, 0.06, 0.55));
  sun.position.copy(player.pos).addScaledVector(sunDir, 150);
  sun.target.position.copy(player.pos);
  sun.castShadow = sunStrength > 0.01;

  hemi.position.copy(up);
  hemi.color.setRGB(0.07, 0.09, 0.18).lerp(tmpColor.setRGB(0.55, 0.68, 0.95), day);
  hemi.groundColor.setRGB(0.02, 0.02, 0.03).lerp(tmpColor.setRGB(0.34, 0.29, 0.2), day);
  hemi.intensity = 0.55 + 0.6 * day;
  renderer.toneMappingExposure = 1.0 + (1 - day) * 0.5;

  // Water lighting follows the same sun and sky.
  const wu = water.uniforms;
  wu.uTime.value = waterTime;
  wu.uSun.value.copy(sunDir);
  wu.uSunColor.value.copy(sun.color).multiplyScalar(sun.intensity / 3.2);
  wu.uAmbient.value.copy(hemi.color).multiplyScalar(hemi.intensity * 0.55);
  wu.uSkyColor.value.copy(fog);

  // Clouds share the light.
  const cu = clouds.uniforms;
  cu.uSun.value.copy(sunDir);
  cu.uSunColor.value.copy(sun.color).multiplyScalar(sunStrength);
  cu.uAmbient.value.setRGB(0.045, 0.055, 0.1).lerp(tmpColor.setRGB(0.6, 0.67, 0.8), day);
  cu.uDusk.value.copy(PALETTE.dusk).multiplyScalar(dusk * 0.55);

  // Under water: close blue haze.
  const camDir = tmpDir.copy(camera.position).normalize();
  const under = eyeR < waterRadius(camDir, waterTime);
  if (under) {
    fog.setRGB(0.02, 0.16, 0.24).multiplyScalar(0.25 + 0.75 * day);
    scene.fog.density = 0.09;
  } else {
    scene.fog.density = 0.0028;
  }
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
intro.addEventListener('click', () => canvas.requestPointerLock?.());
canvas.addEventListener('click', () => {
  if (document.pointerLockElement !== canvas) canvas.requestPointerLock?.();
});
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  document.body.classList.toggle('playing', locked);
  if (!locked) player.keys.clear();
});
document.addEventListener('mousemove', (e) => {
  if (document.pointerLockElement === canvas) player.look(e.movementX, e.movementY);
});
window.addEventListener('keydown', (e) => {
  player.keys.add(e.code);
  if (e.code === 'Space') {
    player.jumpQueued = true;
    e.preventDefault();
  }
  if (e.code === 'BracketLeft') dayAngle -= 0.15;
  if (e.code === 'BracketRight') dayAngle += 0.15;
  if (e.code === 'KeyT') timeScale = timeScale === 0 ? 1 : 0;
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
  player.update(dt);
  grassField.update(player.pos);
  updateSky(dt);
  fire.update(dt);
  clouds.group.rotateOnAxis(axis, dt * 0.004);
  celestial.giant.rotation.y += dt * 0.004;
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
  step,
  setTime: (a) => (dayAngle = a),
  get time() {
    return dayAngle;
  },
  set timeScale(v) {
    timeScale = v;
  },
};
