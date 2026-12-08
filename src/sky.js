import * as THREE from 'three';
import { mulberry32 } from './noise.js';

// Shared palette so the sky shader and the CPU-side fog agree.
export const PALETTE = {
  zenithDay: new THREE.Color(0.16, 0.38, 0.82),
  horizonDay: new THREE.Color(0.6, 0.76, 0.94),
  zenithNight: new THREE.Color(0.003, 0.005, 0.016),
  horizonNight: new THREE.Color(0.016, 0.024, 0.055),
  dusk: new THREE.Color(1.0, 0.24, 0.03),
  duskHigh: new THREE.Color(0.07, 0.05, 0.16),
};

const smooth = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

export function skyFactors(sunUp) {
  return {
    day: smooth(-0.22, 0.25, sunUp),
    dusk: 1 - smooth(0.0, 0.42, Math.abs(sunUp + 0.04)),
  };
}

export function buildSky() {
  const uniforms = {
    uUp: { value: new THREE.Vector3(0, 1, 0) },
    uSun: { value: new THREE.Vector3(0, 1, 0) },
    uMoon: { value: new THREE.Vector3(0, -1, 0) },
    uMoonVis: { value: 0 },
    uDip: { value: 0 },
    uNight: { value: 0 },
    uAtm: { value: 1 },
    uCelInv: { value: new THREE.Matrix3() },
    uDuskHigh: { value: PALETTE.duskHigh },
    uZenithDay: { value: PALETTE.zenithDay },
    uHorizonDay: { value: PALETTE.horizonDay },
    uZenithNight: { value: PALETTE.zenithNight },
    uHorizonNight: { value: PALETTE.horizonNight },
    uDusk: { value: PALETTE.dusk },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vDir = wp.xyz - cameraPosition;
        gl_Position = projectionMatrix * viewMatrix * wp;
        gl_Position.z = gl_Position.w;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uDip, uNight, uAtm, uMoonVis;
      uniform vec3 uMoon;
      uniform mat3 uCelInv;
      uniform vec3 uDuskHigh;
      uniform vec3 uUp, uSun, uZenithDay, uHorizonDay, uZenithNight, uHorizonNight, uDusk;
      varying vec3 vDir;
      float hash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float vnoise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
          mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
          f.z);
      }
      void main() {
        vec3 d = normalize(vDir);
        float h = dot(d, uUp) + uDip;
        float s = dot(uSun, uUp) + uDip;
        float day = smoothstep(-0.22, 0.25, s);
        float dusk = 1.0 - smoothstep(0.0, 0.42, abs(s + 0.04));
        float hz = pow(1.0 - clamp(h, 0.0, 1.0), 5.0);
        vec3 zen = mix(uZenithNight, uZenithDay, day);
        vec3 hor = mix(uHorizonNight, uHorizonDay, day);
        // Dusk: purple high sky, wide warm band low down toward the sun.
        zen = mix(zen, uDuskHigh, dusk * 0.6);
        float toward = max(dot(d, uSun), 0.0);
        // Let the warm glow win over the blue horizon near the sun at dusk.
        hor *= mix(1.0, 0.4, dusk * (0.35 + 0.65 * pow(toward, 2.0)));
        // Golden hour: peach horizon on the sun side.
        hor = mix(hor, vec3(1.0, 0.66, 0.42), dusk * day * 0.55 * pow(toward, 1.5));
        vec3 col = mix(zen, hor, hz);
        float hzWide = pow(1.0 - clamp(h, 0.0, 1.0), 2.5);
        col += uDusk * dusk * (hz * 0.42 + hzWide * 0.9 * pow(toward, 2.0) + pow(toward, 10.0) * 0.3);
        col += vec3(0.9, 0.3, 0.35) * dusk * hzWide * 0.05;
        // A broad warm glow around a low sun.
        col += vec3(1.0, 0.5, 0.2) * dusk * pow(toward, 4.0) * (0.25 + 0.35 * hzWide);
        // Sun disk and halo; orange near the horizon (white in space).
        vec3 sunCol = mix(vec3(1.0, 0.36, 0.08), vec3(1.0, 0.92, 0.78), max(smoothstep(-0.02, 0.45, s), 1.0 - uAtm));
        col += sunCol * pow(toward, 64.0) * 0.45;
        col += sunCol * pow(toward, 8.0) * 0.14 * day;
        // Galaxy band that turns with the stars.
        vec3 cd = uCelInv * d;
        float bandD = dot(cd, normalize(vec3(0.35, 0.82, -0.45)));
        float band = exp(-bandD * bandD / 0.02);
        float clump = vnoise(cd * 7.0) * 0.6 + vnoise(cd * 19.0) * 0.4;
        float dust = smoothstep(0.35, 0.75, vnoise(cd * 11.0 + 3.0));
        vec3 galaxy = vec3(0.045, 0.05, 0.08) * band * clump * (1.0 - dust * 0.7);
        col += galaxy * uNight * smoothstep(-0.1, 0.15, h);
        // Moon: a pale disc with soft shading and a faint glow.
        float md = dot(d, uMoon);
        float disc = smoothstep(0.99955, 0.99972, md);
        float shade = 0.75 + 0.25 * vnoise(d * 900.0);
        vec3 moonCol = vec3(0.85, 0.9, 1.0);
        col += moonCol * (disc * 0.9 * shade + pow(max(md, 0.0), 300.0) * 0.06 + pow(max(md, 0.0), 30.0) * 0.015) * uMoonVis;
        // Below the horizon fades to a deeper tone (mostly hidden by terrain).
        col *= mix(0.55, 1.0, smoothstep(-0.25, 0.02, h));
        // Out of the air: black space, the galaxy and a sharp sun.
        // A soft round corona drawn here, so the sun does not depend on bloom
        // (bloom alone makes a blocky square glow around a tiny bright disc).
        vec3 space = vec3(0.002, 0.003, 0.008) + galaxy * 1.3
          + sunCol * (pow(toward, 2500.0) * 0.9 + pow(toward, 300.0) * 0.35 + pow(toward, 40.0) * 0.06);
        col = mix(space, col, uAtm);
        col += sunCol * smoothstep(0.99935, 0.9996, toward) * mix(1.25, 14.0, uAtm);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(100, 48, 32), mat);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}

// Stars and a far ringed giant on one rotating celestial sphere. (The moon is a real body: moon.js.)
export function buildCelestial() {
  const group = new THREE.Group();
  const rand = mulberry32(42);

  const count = 4000;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const u = rand() * 2 - 1;
    const t = rand() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    positions.set([s * Math.cos(t) * 4000, u * 4000, s * Math.sin(t) * 4000], i * 3);
    const b = Math.pow(rand(), 3) * 1.6 + 0.2;
    c.setHSL(0.55 + (rand() - 0.5) * 0.25, 0.4, 0.75).multiplyScalar(b);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  starGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const starMat = new THREE.PointsMaterial({
    size: 2.2,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    fog: false,
    opacity: 1,
  });
  const stars = new THREE.Points(starGeo, starMat);
  stars.renderOrder = -9;
  stars.frustumCulled = false;
  group.add(stars);

  // Ringed giant
  const giant = new THREE.Group();
  const bands = bandTexture();
  const giantMat = new THREE.MeshStandardMaterial({
    map: bands,
    emissiveMap: bands,
    emissive: '#ffffff',
    emissiveIntensity: 0.22,
    roughness: 1,
    fog: false,
    transparent: true,
  });
  const body = new THREE.Mesh(new THREE.SphereGeometry(320, 64, 48), giantMat);
  giant.add(body);
  const ringGeo = new THREE.RingGeometry(420, 640, 128, 1);
  const ringTex = ringTexture();
  const ringMat = new THREE.MeshStandardMaterial({
    map: ringTex,
    emissiveMap: ringTex,
    emissive: '#ffffff',
    emissiveIntensity: 0.35,
    side: THREE.DoubleSide,
    transparent: true,
    roughness: 1,
    fog: false,
    depthWrite: false,
  });
  fixRingUVs(ringGeo, 420, 640);
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.rotation.x = Math.PI / 2;
  giant.add(ring);
  giant.rotation.set(0.35, 0.2, 0.42);
  giant.position.set(1500, 900, -2600);
  group.add(giant);

  return { group, stars, starMat, giant, hazed: [giantMat, ringMat] };
}

function bandTexture() {
  const cvs = document.createElement('canvas');
  cvs.width = 64;
  cvs.height = 512;
  const ctx = cvs.getContext('2d');
  const rand = mulberry32(5);
  const palette = ['#e9e1cf', '#cfd9d2', '#b9cdca', '#e3d3b4', '#a9c0c4', '#f1ebde'];
  ctx.fillStyle = palette[0];
  ctx.fillRect(0, 0, 64, 512);
  ctx.filter = 'blur(5px)';
  let y = 0;
  while (y < 512) {
    const h = 8 + rand() * 46;
    ctx.fillStyle = palette[Math.floor(rand() * palette.length)];
    ctx.globalAlpha = 0.45 + rand() * 0.4;
    ctx.fillRect(-10, y, 84, h);
    y += h;
  }
  ctx.filter = 'none';
  const tex = new THREE.CanvasTexture(cvs);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function ringTexture() {
  const cvs = document.createElement('canvas');
  cvs.width = 512;
  cvs.height = 4;
  const ctx = cvs.getContext('2d');
  const rand = mulberry32(9);
  for (let x = 0; x < 512; x++) {
    const a = (0.15 + rand() * 0.55) * Math.sin((x / 512) * Math.PI);
    const g = 200 + Math.floor(rand() * 40);
    ctx.fillStyle = `rgba(${g},${g - 10},${g - 30},${a})`;
    ctx.fillRect(x, 0, 1, 4);
  }
  const tex = new THREE.CanvasTexture(cvs);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function fixRingUVs(geo, inner, outer) {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    uv.setXY(i, (v.length() - inner) / (outer - inner), 0.5);
  }
}
