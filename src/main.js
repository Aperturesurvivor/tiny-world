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
import { Body, dominantBody } from './bodies.js';
import { buildMoon, moonHeight, MOON_RADIUS } from './moon.js';
import { terrainHeight } from './planet.js';
import { Avatar } from './avatar.js';
import { buildAtmosphere } from './atmosphere.js';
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
scene.fog = new THREE.FogExp2(PALETTE.horizonDay.clone(), 0.0028);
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
      c.rgb = mix(vec3(l), c.rgb, 1.1);
      c.rgb += vec3(-0.008, 0.0, 0.014) * (1.0 - smoothstep(0.0, 0.45, l));
      vec2 d = vUv - 0.5;
      c.rgb *= 1.0 - uVignette * smoothstep(0.25, 0.85, dot(d, d) * 2.2);
      gl_FragColor = c;
    }
  `,
});
composer.addPass(grade);

// --- World -----------------------------------------------------------------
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
sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);

const hemi = new THREE.HemisphereLight(0xaaccff, 0x332a20, 1.0);
scene.add(hemi);

// Lights for far bodies (and the far giant): plain sunlight plus a little fill.
const farSun = new THREE.DirectionalLight(0xfff4e6, 3.0);
farSun.layers.set(FAR);
const farFill = new THREE.AmbientLight(0x8a96b0, 0.45);
farFill.layers.set(FAR);
scene.add(farSun, farSun.target, farFill);

// --- Solar system ----------------------------------------------------------
// Home stays at the world origin; its day is the sky turning around it.
// The sun is far away along sunDir (drawn by the sky, lights everything).
// The moon is a real body on an orbit you can fly to with the jetpack.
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
const moonParts = buildMoon();
scene.add(moonParts.root);
const moon = new Body({
  name: 'moon',
  radius: MOON_RADIUS,
  gravity: 3.0,
  gRef: MOON_RADIUS + 8,
  heightFn: moonHeight,
  colliders: moonParts.colliders,
  root: moonParts.root,
});
const bodies = [home, moon];

const MOON_ORBIT = 660; // metres, centre to centre
const MOON_PERIOD = 720; // seconds
const orbitA = spawnDir.clone().multiplyScalar(0.55).addScaledVector(north, 0.83).normalize();
const orbitB = east.clone().multiplyScalar(0.94).addScaledVector(spawnDir, 0.2);
orbitB.addScaledVector(orbitA, -orbitB.dot(orbitA)).normalize();
const orbitN = new THREE.Vector3().crossVectors(orbitA, orbitB);
let orbitAngle = 0.25;
const _mp = new THREE.Vector3();
const _mq = new THREE.Quaternion();
function placeMoon(dt) {
  orbitAngle += (dt * Math.PI * 2) / MOON_PERIOD;
  _mp.copy(orbitA).multiplyScalar(Math.cos(orbitAngle) * MOON_ORBIT).addScaledVector(orbitB, Math.sin(orbitAngle) * MOON_ORBIT);
  _mq.setFromAxisAngle(orbitN, orbitAngle); // tidally locked: one face toward home
  moon.place(_mp, _mq, dt);
}
placeMoon(0);
moon.velocity.set(0, 0, 0);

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

  const body = player.body;
  const up = player.worldUp;
  // Horizon dip: from higher up you see (and get light from) a sun that is
  // already below the local horizon.
  const eyeR = camera.position.distanceTo(body.position);
  const horizonR = body === home ? RADIUS + SEA : body.radius;
  const dip = Math.sqrt(Math.max(0, 1 - (horizonR / Math.max(eyeR, horizonR)) ** 2));
  const sunUp = sunDir.dot(up) + dip;
  const { day, dusk } = skyFactors(sunUp);
  // Air: 1 near home, gone just above the clouds (48-74 m); none on the moon.
  const atm = body.atmosphere ? 1 - THREE.MathUtils.smoothstep(eyeR - RADIUS, 60, 160) : 0;

  sky.mesh.position.copy(camera.position);
  sky.uniforms.uUp.value.copy(up);
  sky.uniforms.uSun.value.copy(sunDir);
  sky.uniforms.uDip.value = dip;
  sky.uniforms.uCelInv.value.setFromMatrix4(tmpMat4.makeRotationFromQuaternion(celInv.copy(celestialQ).invert()));
  sky.uniforms.uNight.value = 1 - day;
  sky.uniforms.uAtm.value = atm;
  atmosphere.uniforms.uSun.value.copy(sunDir);
  atmosphere.uniforms.uStrength.value = body === home ? 1 - atm : 1;

  celestial.group.position.copy(camera.position);
  celestial.group.quaternion.copy(celestialQ);
  celestial.starMat.opacity = 1 - day * 0.97 * atm;
  // Daytime atmosphere washes out the giant.
  for (const mat of celestial.hazed) mat.opacity = 1 - day * 0.45 * atm;

  // Fog follows the horizon colour.
  const fog = scene.fog.color;
  fog.copy(PALETTE.horizonNight).lerp(PALETTE.horizonDay, day);
  fog.add(tmpColor.copy(PALETTE.dusk).multiplyScalar(dusk * 0.42));

  // Sun
  const sunStrength = THREE.MathUtils.smoothstep(sunUp, -0.06, 0.18);
  sun.intensity = 3.2 * sunStrength;
  sun.color.copy(warm).lerp(white, THREE.MathUtils.smoothstep(sunUp, 0.06, 0.55));
  sun.position.copy(player.worldPos).addScaledVector(sunDir, 150);
  sun.target.position.copy(player.worldPos);
  // Shadows stay on (switching them rebuilds every shader and can flash).
  farSun.position.copy(sunDir).multiplyScalar(1000);
  farSun.target.position.set(0, 0, 0);

  hemi.position.copy(up);
  hemi.color.setRGB(0.07, 0.09, 0.18).lerp(tmpColor.setRGB(0.55, 0.68, 0.95), day);
  hemi.groundColor.setRGB(0.02, 0.02, 0.03).lerp(tmpColor.setRGB(0.34, 0.29, 0.2), day);
  hemi.intensity = 0.55 + 0.6 * day;
  // In space there is no sky light: dim, neutral fill only.
  hemi.color.lerp(tmpColor.setRGB(0.22, 0.24, 0.3), 1 - atm);
  hemi.groundColor.lerp(tmpColor.setRGB(0.05, 0.05, 0.06), 1 - atm);
  hemi.intensity = THREE.MathUtils.lerp(0.45, hemi.intensity, atm);
  renderer.toneMappingExposure = 1.0 + (1 - day) * 0.5 * atm;

  // Water lighting follows the same sun and sky.
  const wu = water.uniforms;
  wu.uTime.value = waterTime;
  wu.uSun.value.copy(sunDir);
  const homeFar = body !== home;
  wu.uSunColor.value.copy(sun.color).multiplyScalar(sun.intensity / 3.2);
  if (homeFar) wu.uSunColor.value.copy(white);
  wu.uAmbient.value.copy(hemi.color).multiplyScalar(hemi.intensity * 0.55);
  if (homeFar) wu.uAmbient.value.setRGB(0.18, 0.2, 0.26);
  wu.uSkyColor.value.copy(fog);

  // Clouds share the light.
  const cu = clouds.uniforms;
  cu.uSun.value.copy(sunDir);
  cu.uSunColor.value.copy(sun.color).multiplyScalar(sunStrength);
  cu.uAmbient.value.setRGB(0.045, 0.055, 0.1).lerp(tmpColor.setRGB(0.6, 0.67, 0.8), day);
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
    scene.fog.density = 0.0028 * atm;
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
  if (e.code === 'KeyV') player.thirdPerson = !player.thirdPerson;
  if (e.code === 'KeyF') lockTarget();
});

// F: lock the body nearest the crosshair (its edge counts), or unlock.
const _fwd = new THREE.Vector3();
const _to = new THREE.Vector3();
function lockTarget() {
  _fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
  let best = null;
  let bestA = 0.2; // about 11 degrees outside the body's edge
  for (const b of bodies) {
    _to.copy(b.position).sub(camera.position);
    const d = _to.length();
    const edge = Math.asin(Math.min(1, b.radius / Math.max(d, b.radius)));
    const a = Math.max(0, _fwd.angleTo(_to) - edge);
    if (a < bestA) {
      bestA = a;
      best = b;
    }
  }
  player.target = best && best !== player.target ? best : null;
}
window.addEventListener('keyup', (e) => player.keys.delete(e.code));
window.addEventListener('blur', () => player.keys.clear());
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});

// --- HUD -------------------------------------------------------------------
// Target marker: corner brackets around the locked body, its name, distance
// to the surface and closing speed. Off screen: an arrow at the edge.
const overlay = document.getElementById('overlay');
const octx = overlay.getContext('2d');
function sizeOverlay() {
  overlay.width = window.innerWidth * devicePixelRatio;
  overlay.height = window.innerHeight * devicePixelRatio;
  octx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
}
sizeOverlay();
window.addEventListener('resize', sizeOverlay);
const _tp = new THREE.Vector3();
const _rel = new THREE.Vector3();
function drawTarget() {
  const W = window.innerWidth;
  const H = window.innerHeight;
  const c = octx;
  c.clearRect(0, 0, W, H);
  const t = player.target;
  if (!t) return;
  _to.copy(t.position).sub(camera.position);
  const dist = _to.length();
  const surf = Math.max(0, dist - t.radius);
  // Closing speed: relative velocity (world) along the line to the target.
  player.body.toWorldDir(_rel.copy(player.relVel));
  const closing = _rel.dot(_to) / Math.max(dist, 1e-3);
  _tp.copy(t.position).project(camera);
  const behind = _tp.z > 1;
  let x = (_tp.x * 0.5 + 0.5) * W;
  let y = (-_tp.y * 0.5 + 0.5) * H;
  if (behind) {
    x = W - x;
    y = H - y;
  }
  const m = 40;
  const on = !behind && x > m && x < W - m && y > m && y < H - m;
  c.shadowColor = 'rgba(0,0,0,0.55)';
  c.shadowBlur = 5;
  c.strokeStyle = player.matching ? '#8cc8ff' : 'rgba(243,239,230,0.85)';
  c.fillStyle = c.strokeStyle;
  c.lineWidth = 1.5;
  if (on) {
    // Bracket size from the body's size on screen, kept readable.
    const ang = Math.asin(Math.min(1, t.radius / Math.max(dist, t.radius)));
    const px = (Math.tan(ang) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) * (H / 2);
    const r = THREE.MathUtils.clamp(px + 6, 14, Math.min(W, H) * 0.3);
    const k = Math.min(10, r * 0.5);
    c.beginPath();
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const cx = x + sx * r;
      const cy = y + sy * r;
      c.moveTo(cx - sx * k, cy);
      c.lineTo(cx, cy);
      c.lineTo(cx, cy - sy * k);
    }
    c.stroke();
    label(x, y + r + 16);
  } else {
    // Arrow on the edge, pointing at the target.
    const dx = x - W / 2;
    const dy = y - H / 2;
    const s = Math.min((W / 2 - m) / Math.abs(dx || 1e-3), (H / 2 - m) / Math.abs(dy || 1e-3));
    const ax = W / 2 + dx * s;
    const ay = H / 2 + dy * s;
    const a = Math.atan2(dy, dx);
    c.save();
    c.translate(ax, ay);
    c.rotate(a);
    c.beginPath();
    c.moveTo(10, 0);
    c.lineTo(-6, -7);
    c.lineTo(-3, 0);
    c.lineTo(-6, 7);
    c.closePath();
    c.fill();
    c.restore();
    label(ax, THREE.MathUtils.clamp(ay + (ay > H / 2 ? -22 : 24), 20, H - 20));
  }
  function label(lx, ly) {
    c.font = '12px ui-sans-serif, system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const d = surf < 1000 ? `${Math.round(surf)} m` : `${(surf / 1000).toFixed(2)} km`;
    const v = Math.abs(closing) < 0.05 ? 'matched' : `${closing > 0 ? 'closing' : 'opening'} ${Math.abs(closing).toFixed(1)} m/s`;
    const text = `${t.name[0].toUpperCase()}${t.name.slice(1)} · ${d} · ${v}`;
    const hw = c.measureText(text).width / 2 + 10;
    c.fillText(text, THREE.MathUtils.clamp(lx, hw, W - hw), ly);
  }
}
const hudFuel = document.querySelector('#fuel');
const hudFuelBar = hudFuel.querySelector('span');
const hudFuelText = document.querySelector('#fuelText');
const hudSpeed = document.querySelector('#speed');
const hudBody = document.querySelector('#bodyName');
let hudT = 0;
// Thrust gauge: a small 3D gizmo in the nearest body's frame, seen through
// the camera, so it turns as you pitch, roll and yaw. The solid arm points
// down to the body, the ring is the horizon. Arms light orange with thrust
// along them; the blue diamond is your drift (front half bright, back dim).
const gaugeCanvas = document.getElementById('gauge');
const gctx = gaugeCanvas.getContext('2d');
const GW = 150;
const GH = 110;
gaugeCanvas.width = GW * devicePixelRatio;
gaugeCanvas.height = GH * devicePixelRatio;
gctx.scale(devicePixelRatio, devicePixelRatio);
const gs = { thrust: new THREE.Vector3(), vel: new THREE.Vector3(), on: 0 };
const gv = {
  look: new THREE.Vector3(), right: new THREE.Vector3(), camUp: new THREE.Vector3(),
  U: new THREE.Vector3(), N: new THREE.Vector3(), E: new THREE.Vector3(), a: new THREE.Vector3(),
};
const POLE = new THREE.Vector3(0, 1, 0);
const POLE2 = new THREE.Vector3(1, 0, 0);
const GAUGE_THRUST = 7; // m/s^2 that fills an arm
function drawGauge(dt) {
  const k = 1 - Math.exp(-14 * dt);
  gs.thrust.lerp(player.thrustVec, k);
  gs.vel.lerp(player.vel, k);
  gs.on += ((player.jet ? 1 : 0) - gs.on) * (1 - Math.exp(-5 * dt));

  // Camera axes (body frame).
  const { look, right, camUp, U, N, E, a } = gv;
  look.copy(player.forward).multiplyScalar(Math.cos(player.pitch)).addScaledVector(player.up, Math.sin(player.pitch));
  right.crossVectors(player.forward, player.up).normalize();
  camUp.crossVectors(right, look).normalize();
  // Body frame at the player: U radial up, N toward the body's north pole, E east.
  U.copy(player.pos).normalize();
  N.copy(Math.abs(U.y) > 0.98 ? POLE2 : POLE).addScaledVector(U, -(Math.abs(U.y) > 0.98 ? U.x : U.y)).normalize();
  E.crossVectors(N, U);

  const cx = GW / 2;
  const cy = GH / 2;
  const L = 36;
  // Project a body-frame direction (scaled by len) to the canvas, with a little perspective.
  const proj = (v, len = 1) => {
    const x = v.dot(right) * len;
    const y = v.dot(camUp) * len;
    const z = v.dot(look) * len;
    const s = 1 / (1 + 0.35 * z);
    return { x: cx + x * L * s, y: cy - y * L * s, z };
  };

  const c = gctx;
  c.clearRect(0, 0, GW, GH);
  c.globalAlpha = 0.35 + 0.65 * gs.on;
  c.shadowColor = 'rgba(0,0,0,0.55)';
  c.shadowBlur = 5;
  c.lineCap = 'round';

  // Horizon ring.
  c.beginPath();
  for (let i = 0; i <= 48; i++) {
    const t = (i / 48) * Math.PI * 2;
    a.copy(N).multiplyScalar(Math.cos(t)).addScaledVector(E, Math.sin(t));
    const q = proj(a, 0.78);
    if (i === 0) c.moveTo(q.x, q.y);
    else c.lineTo(q.x, q.y);
  }
  c.strokeStyle = 'rgba(243,239,230,0.3)';
  c.lineWidth = 1;
  c.stroke();

  // Six arms, far ones first.
  const arms = [
    { d: U, s: 1 }, { d: U, s: -1, down: true },
    { d: N, s: 1, north: true }, { d: N, s: -1 },
    { d: E, s: 1 }, { d: E, s: -1 },
  ].map((o) => {
    a.copy(o.d).multiplyScalar(o.s);
    const tip = proj(a);
    const amt = Math.max(0, gs.thrust.dot(a)) / GAUGE_THRUST;
    return { ...o, tip, amt, z: tip.z };
  });
  arms.sort((p, q) => q.z - p.z);
  const o0 = { x: cx, y: cy };
  for (const arm of arms) {
    const fade = 0.55 + 0.45 * (1 - (arm.z + 1) / 2); // away from you = dimmer
    const from = { x: o0.x + (arm.tip.x - cx) * 0.16, y: o0.y + (arm.tip.y - cy) * 0.16 };
    c.strokeStyle = arm.down ? `rgba(150,205,140,${0.9 * fade})` : `rgba(243,239,230,${0.4 * fade})`;
    c.lineWidth = arm.down ? 2.4 : 1.8;
    c.beginPath();
    c.moveTo(from.x, from.y);
    c.lineTo(arm.tip.x, arm.tip.y);
    c.stroke();
    if (arm.amt > 0.02) {
      const t = 0.16 + 0.84 * Math.min(arm.amt, 1);
      c.strokeStyle = '#ff9a52';
      c.lineWidth = 3.4;
      c.beginPath();
      c.moveTo(from.x, from.y);
      c.lineTo(cx + (arm.tip.x - cx) * t, cy + (arm.tip.y - cy) * t);
      c.stroke();
    }
    // Tips: a disc for the body below, a small N, dots for the rest.
    if (arm.down) {
      c.beginPath();
      c.arc(arm.tip.x, arm.tip.y, 4.5, 0, 6.283);
      c.fillStyle = `rgba(150,205,140,${fade})`;
      c.fill();
    } else if (arm.north) {
      c.fillStyle = `rgba(243,239,230,${0.75 * fade})`;
      c.font = '600 9px ui-sans-serif, system-ui, sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('N', cx + (arm.tip.x - cx) * 1.22, cy + (arm.tip.y - cy) * 1.22);
    } else {
      c.beginPath();
      c.arc(arm.tip.x, arm.tip.y, 1.6, 0, 6.283);
      c.fillStyle = `rgba(243,239,230,${0.45 * fade})`;
      c.fill();
    }
  }

  // Centre: you.
  c.strokeStyle = 'rgba(243,239,230,0.8)';
  c.lineWidth = 1.5;
  c.beginPath();
  c.arc(cx, cy, 4, 0, 6.283);
  c.stroke();

  // Drift.
  const sp = gs.vel.length();
  if (sp > 0.05) {
    a.copy(gs.vel).divideScalar(sp);
    const q = proj(a, Math.tanh(sp / 12) * 0.95);
    const front = q.z >= 0;
    c.strokeStyle = 'rgba(140,200,255,0.5)';
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(cx, cy);
    c.lineTo(q.x, q.y);
    c.stroke();
    c.beginPath();
    c.moveTo(q.x, q.y - 4.5);
    c.lineTo(q.x + 4.5, q.y);
    c.lineTo(q.x, q.y + 4.5);
    c.lineTo(q.x - 4.5, q.y);
    c.closePath();
    c.strokeStyle = '#8cc8ff';
    c.lineWidth = 1.5;
    c.stroke();
    if (front) {
      c.fillStyle = '#8cc8ff';
      c.fill();
    }
  }
  c.globalAlpha = 1;
}

function updateHud(dt) {
  drawGauge(dt);
  drawTarget();
  hudT += dt;
  if (hudT < 0.1) return;
  hudT = 0;
  const f = player.fuel / player.fuelMax;
  hudFuelBar.style.transform = `scaleX(${f.toFixed(3)})`;
  hudFuel.classList.toggle('low', f < 0.2);
  hudFuelText.textContent = `${Math.round(f * 100)}%`;
  hudSpeed.textContent = `${player.vel.length().toFixed(player.vel.length() < 10 ? 1 : 0)} m/s`;
  const alt = player.altitude();
  const name = player.body === home ? 'Home' : 'Moon';
  hudBody.textContent = player.grounded || alt < 2 ? name : `${name} · ${Math.round(alt)} m up`;
}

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
  placeMoon(dt);
  player.switchBody(dominantBody(bodies, player.worldPos));
  updateLayers();
  player.update(dt);
  avatar.group.position.copy(player.worldPos);
  avatar.group.quaternion.copy(player.modelQuat);
  const radial = player.pos.clone().normalize();
  avatar.animate(dt, {
    s: Math.sqrt(Math.max(0, player.vel.lengthSq() - player.vel.dot(radial) ** 2)),
    run: player.keys.has('ShiftLeft') || player.keys.has('ShiftRight'),
    boost: player.thrusting && (player.keys.has('ShiftLeft') || player.keys.has('ShiftRight')),
    grounded: player.grounded,
    swimming: player.swimming,
    jet: player.jet,
    thrust: player.thrusting,
    thrustDir: player.thrustDir,
    vr: player.vel.dot(radial),
    landDip: player.landDip,
    pitch: player.thirdPerson ? player.pitch : 0,
    firstPerson: !player.thirdPerson,
  });
  if (player.body === home && player.altitude() < 60) grassField.update(player.pos);
  updateHud(dt);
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
  bodies,
  home,
  moon,
  step,
  setTime: (a) => (dayAngle = a),
  get time() {
    return dayAngle;
  },
  set timeScale(v) {
    timeScale = v;
  },
};
