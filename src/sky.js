import * as THREE from 'three';
import { mulberry32 } from './noise.js';

// Shared palette so the sky shader and the CPU-side fog agree.
export const PALETTE = {
  zenithDay: new THREE.Color(0.16, 0.38, 0.82),
  horizonDay: new THREE.Color(0.66, 0.8, 0.95),
  zenithNight: new THREE.Color(0.003, 0.005, 0.016),
  horizonNight: new THREE.Color(0.016, 0.024, 0.055),
  dusk: new THREE.Color(1.0, 0.42, 0.16),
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
    uDip: { value: 0 },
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
      uniform float uDip;
      uniform vec3 uUp, uSun, uZenithDay, uHorizonDay, uZenithNight, uHorizonNight, uDusk;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = dot(d, uUp) + uDip;
        float s = dot(uSun, uUp) + uDip;
        float day = smoothstep(-0.22, 0.25, s);
        float dusk = 1.0 - smoothstep(0.0, 0.42, abs(s + 0.04));
        float hz = pow(1.0 - clamp(h, 0.0, 1.0), 5.0);
        vec3 zen = mix(uZenithNight, uZenithDay, day);
        vec3 hor = mix(uHorizonNight, uHorizonDay, day);
        vec3 col = mix(zen, hor, hz);
        float toward = max(dot(d, uSun), 0.0);
        // Dusk glow, strongest low on the horizon toward the sun.
        col += uDusk * dusk * hz * (0.18 + 1.3 * pow(toward, 4.0));
        // Sun disk and halo.
        col += vec3(1.0, 0.92, 0.75) * smoothstep(0.99965, 0.99985, toward) * 12.0;
        col += vec3(1.0, 0.75, 0.45) * pow(toward, 64.0) * 0.6;
        col += vec3(1.0, 0.8, 0.55) * pow(toward, 8.0) * 0.12 * day;
        // Below the horizon fades to a deeper tone (mostly hidden by terrain).
        col *= mix(0.55, 1.0, smoothstep(-0.25, 0.02, h));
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

// Stars, a ringed giant and a small moon, all on one rotating celestial sphere.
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
  const ringMat = new THREE.MeshStandardMaterial({
    map: ringTexture(),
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

  // Small grey moon
  const moon = new THREE.Mesh(
    new THREE.IcosahedronGeometry(60, 4),
    new THREE.MeshStandardMaterial({
      color: '#b9b4ac',
      emissive: '#3a3a44',
      roughness: 1,
      flatShading: true,
      fog: false,
      transparent: true,
    }),
  );
  moon.position.set(-2200, -600, 1400);
  group.add(moon);

  return { group, stars, starMat, giant, moon, hazed: [giantMat, ringMat, moon.material] };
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
