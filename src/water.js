import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RADIUS, SEA, terrainHeight } from './planet.js';

export const SEA_R = RADIUS + SEA;

// Swell directions (unit vectors) and settings. Shared by the shader and the CPU
// so swimming floats on the same waves you see.
const K1 = new THREE.Vector3(0.62, 0.15, 0.77).normalize();
const K2 = new THREE.Vector3(-0.35, 0.8, 0.48).normalize();
const K3 = new THREE.Vector3(0.9, -0.3, -0.31).normalize();

const smooth = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

function rawWave(x, y, z, t) {
  return (
    0.2 * Math.sin((x * K1.x + y * K1.y + z * K1.z) * 0.3 + t * 1.1) +
    0.11 * Math.sin((x * K2.x + y * K2.y + z * K2.z) * 0.55 + t * 1.7) +
    0.05 * Math.sin((x * K3.x + y * K3.y + z * K3.z) * 1.15 + t * 2.5)
  );
}

// Water surface radius for a unit direction at time t.
export function waterRadius(dir, t) {
  const depth = SEA - terrainHeight(dir);
  const amp = smooth(0, 3, depth);
  return SEA_R + rawWave(dir.x * SEA_R, dir.y * SEA_R, dir.z * SEA_R, t) * amp;
}

const v3 = (v) => `vec3(${v.x.toFixed(5)}, ${v.y.toFixed(5)}, ${v.z.toFixed(5)})`;

// Light and time shared by the sea and the small waters (fountain, channel),
// so they all move and shine together.
const SHARED = {
  uTime: { value: 0 },
  uSun: { value: new THREE.Vector3(0, 1, 0) },
  uSunColor: { value: new THREE.Color(1, 1, 1) },
  uAmbient: { value: new THREE.Color(0.3, 0.35, 0.45) },
  uSkyColor: { value: new THREE.Color(0.6, 0.75, 0.9) },
};

// Water for small places, in the sea's style (cel colour, ripples, sun
// glint, sky at grazing angles, foam):
// - 'pool': a still basin (CircleGeometry uvs), foam ring at the rim;
// - 'flow': a channel (u across, v along), foam streaks running down it;
// - 'stream': falling water (tubes, v along), pale and quick.
export function smallWater(mode) {
  const M = { pool: 0, flow: 1, stream: 2 }[mode];
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uMode: { value: M } }]),
    fog: true,
    transparent: true,
    depthWrite: M === 2 ? false : true,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorld;
      varying vec3 vNormal;
      #include <fog_pars_vertex>
      void main() {
        vUv = uv;
        vNormal = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime, uMode;
      uniform vec3 uSun, uSunColor, uAmbient, uSkyColor;
      varying vec2 vUv;
      varying vec3 vWorld;
      varying vec3 vNormal;
      #include <fog_pars_fragment>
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
        vec3 n = normalize(vNormal);
        if (!gl_FrontFacing) n = -n;
        vec3 V = normalize(cameraPosition - vWorld);
        // Ripples: finer and quicker than the sea's (small water).
        float sp = uMode > 0.5 ? 2.0 : 1.0;
        vec3 rq = vWorld * 3.0 + vec3(uTime * 0.5 * sp, -uTime * 0.3, uTime * 0.4 * sp);
        float r0 = vnoise(rq);
        vec3 rg = (vec3(vnoise(rq + vec3(0.15, 0.0, 0.0)), vnoise(rq + vec3(0.0, 0.15, 0.0)), vnoise(rq + vec3(0.0, 0.0, 0.15))) - r0) / 0.15;
        rg -= n * dot(rg, n);
        n = normalize(n - rg * 0.07);

        vec3 col = vec3(0.1, 0.56, 0.6);
        float foam = 0.0;
        float alpha = 0.82;
        if (uMode < 0.5) {
          // Basin: a darker middle, a foam ring at the stone edge, rings
          // spreading from where the water falls in.
          float d = length(vUv - 0.5) * 2.0;
          col = mix(vec3(0.03, 0.4, 0.55), col, smoothstep(0.3, 0.85, d));
          float rimN = vnoise(vWorld * 4.0 + vec3(uTime * 0.6));
          float aa = fwidth(d) * 1.5;
          foam = 1.0 - smoothstep(0.9 - rimN * 0.06, 0.94 - rimN * 0.06 + aa, d);
          foam = 1.0 - foam;
          float ring = fract(d * 3.0 - uTime * 0.35);
          float rw = fwidth(d * 3.0) * 1.5 + 0.03;
          float rings = smoothstep(0.88 - rw, 0.88, ring) * (1.0 - smoothstep(0.88, 0.88 + rw, ring));
          rings *= smoothstep(0.3, 0.55, vnoise(vWorld * 2.5 + vec3(0.0, uTime * 0.2, 0.0))) * 0.6;
          foam = max(foam, rings * smoothstep(0.95, 0.55, d));
        } else {
          // Running water: streaks that run along v, broken by noise, and
          // foam along both edges.
          float along = vUv.y * (uMode > 1.5 ? 2.5 : 1.6) + uTime * (uMode > 1.5 ? 3.0 : 1.4);
          float st = fract(along + vnoise(vec3(vUv.x * 6.0, along * 0.5, 0.0)) * 0.6);
          float sw = fwidth(along) * 1.5 + 0.04;
          float streak = smoothstep(0.86 - sw, 0.86, st) * (1.0 - smoothstep(0.9, 0.9 + sw, st));
          streak *= smoothstep(0.5, 0.7, vnoise(vec3(vUv.x * 14.0, along * 2.0, 1.0)));
          foam = streak * 0.7;
          if (uMode < 1.5) {
            float e = min(vUv.x, 1.0 - vUv.x);
            float eN = vnoise(vec3(vUv.x * 4.0, along * 2.0, 3.0));
            foam = max(foam, 1.0 - smoothstep(0.06 + eN * 0.05, 0.12 + eN * 0.05 + fwidth(vUv.x), e));
          } else {
            col = vec3(0.55, 0.82, 0.92);
            alpha = 0.68;
          }
        }

        float ndl = max(dot(n, uSun), 0.0);
        float litBand = smoothstep(0.04, 0.12, ndl) * 0.55 + smoothstep(0.38, 0.48, ndl) * 0.45;
        vec3 lit = col * (uAmbient + uSunColor * litBand);
        vec3 H = normalize(uSun + V);
        float spec = pow(max(dot(n, H), 0.0), 160.0);
        spec = smoothstep(0.5, 0.56, spec) * 0.9;
        float fres = pow(1.0 - max(dot(n, V), 0.0), 3.0);
        lit = mix(lit, uSkyColor * (0.6 + 0.4 * litBand), smoothstep(0.42, 0.5, fres) * 0.35);
        lit += uSunColor * spec;
        vec3 foamCol = vec3(0.96, 0.98, 1.0) * min(uAmbient * 1.2 + uSunColor * 0.7, vec3(1.05));
        lit = mix(lit, foamCol, foam);
        gl_FragColor = vec4(lit, max(alpha, foam));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });
  Object.assign(mat.uniforms, SHARED);
  return mat;
}

export function buildWater() {
  let geo = new THREE.IcosahedronGeometry(SEA_R, 110);
  geo.deleteAttribute('normal');
  geo.deleteAttribute('uv');
  geo = mergeVertices(geo);
  const pos = geo.attributes.position;
  const depth = new Float32Array(pos.count);
  const d = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    d.fromBufferAttribute(pos, i).normalize();
    depth[i] = SEA - terrainHeight(d);
  }
  geo.setAttribute('aDepth', new THREE.BufferAttribute(depth, 1));

  const uniforms = THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    {
      uTime: { value: 0 },
      uSun: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(1, 1, 1) },
      uAmbient: { value: new THREE.Color(0.3, 0.35, 0.45) },
      uSkyColor: { value: new THREE.Color(0.6, 0.75, 0.9) },
    },
  ]);
  Object.assign(uniforms, SHARED);

  const waveGlsl = /* glsl */ `
    float wave(vec3 p) {
      return 0.2 * sin(dot(p, ${v3(K1)}) * 0.3 + uTime * 1.1)
           + 0.11 * sin(dot(p, ${v3(K2)}) * 0.55 + uTime * 1.7)
           + 0.05 * sin(dot(p, ${v3(K3)}) * 1.15 + uTime * 2.5);
    }
  `;

  const mat = new THREE.ShaderMaterial({
    uniforms,
    fog: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      uniform float uTime;
      attribute float aDepth;
      varying float vDepth;
      varying vec3 vWorld;
      varying vec3 vNormal;
      #include <fog_pars_vertex>
      ${waveGlsl}
      void main() {
        vec3 n = normalize(position);
        float amp = smoothstep(0.0, 3.0, aDepth);
        vec3 t1 = normalize(cross(n, abs(n.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
        vec3 t2 = cross(n, t1);
        float e = 0.5;
        float h0 = wave(position);
        float h1 = wave(position + t1 * e);
        float h2 = wave(position + t2 * e);
        vNormal = normalize(n - (t1 * (h1 - h0) + t2 * (h2 - h0)) / e * amp);
        vec3 p = position + n * h0 * amp;
        vDepth = aDepth;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorld = wp.xyz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSun, uSunColor, uAmbient, uSkyColor;
      varying float vDepth;
      varying vec3 vWorld;
      varying vec3 vNormal;
      #include <fog_pars_fragment>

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
        vec3 n = normalize(vNormal);
        if (!gl_FrontFacing) n = -n;
        vec3 V = normalize(cameraPosition - vWorld);
        float depth = max(vDepth, 0.0);
        // Far away (from orbit or the moon) the thin lines would alias into
        // speckles: fade them out and soften the rim.
        float camDist = length(cameraPosition - vWorld);
        float detail = 1.0 - smoothstep(90.0, 220.0, camDist);

        // Small ripples: bend the normal by a drifting noise gradient, so light
        // and reflections vary across the water (faded with distance).
        vec3 rq = vWorld * 1.1 + vec3(uTime * 0.35, -uTime * 0.2, uTime * 0.27);
        float r0 = vnoise(rq);
        vec3 rg = vec3(vnoise(rq + vec3(0.15, 0.0, 0.0)), vnoise(rq + vec3(0.0, 0.15, 0.0)), vnoise(rq + vec3(0.0, 0.0, 0.15))) - r0;
        rg = rg / 0.15;
        rg -= n * dot(rg, n);
        n = normalize(n - rg * 0.05 * detail * smoothstep(0.2, 1.5, depth));

        vec3 shallow = vec3(0.1, 0.56, 0.6);
        vec3 mid = vec3(0.03, 0.36, 0.55);
        vec3 deep = vec3(0.01, 0.13, 0.42);
        // Cel: crisp depth bands instead of a smooth fade.
        float dw = fwidth(depth) + 0.02;
        vec3 col = mix(shallow, mid, smoothstep(1.1 - dw, 1.1 + dw, depth));
        col = mix(col, deep, smoothstep(3.7, 4.7, depth));

        // Open-water swirl lines: thin contours of slow drifting noise.
        vec3 q = vWorld * 0.12;
        float sw = vnoise(q + vec3(uTime * 0.05, 0.0, uTime * 0.03)) * 0.7
                 + vnoise(q * 2.1 - vec3(0.0, uTime * 0.07, 0.0)) * 0.3;
        float lineW = fwidth(sw) * 1.6 + 0.009;
        float line = 1.0 - smoothstep(lineW * 0.5, lineW, abs(sw - 0.5));
        float mask = smoothstep(0.5, 0.68, vnoise(vWorld * 0.04 + vec3(uTime * 0.01)));
        float foamOpen = line * mask * smoothstep(1.5, 5.0, depth) * detail;

        // Shore: bands that roll in toward the beach, plus a bright rim.
        float band = fract(depth * 0.42 + uTime * 0.2);
        float bandW = fwidth(depth * 0.42) * 1.5 + 0.02;
        float shore = smoothstep(0.86 - bandW, 0.86, band) * (1.0 - smoothstep(0.86, 0.86 + bandW, band));
        shore *= (1.0 - smoothstep(0.3, 3.4, depth)) * detail;
        // Break the bands into pieces, so they read as foam, not outlines.
        shore *= smoothstep(0.35, 0.65, vnoise(vWorld * 0.35 + vec3(0.0, uTime * 0.15, 0.0))) * 0.75;
        float rimN = mix(0.5, vnoise(vWorld * 0.8 + vec3(uTime * 0.3)), detail);
        float rimAA = fwidth(depth) * 1.5;
        float rim = 1.0 - smoothstep(0.18 + rimN * 0.22, 0.3 + rimN * 0.25 + rimAA, depth);
        rim *= mix(0.55, 1.0, detail);
        float foam = clamp(max(max(foamOpen, shore), rim), 0.0, 1.0);

        // Lighting with a cartoon sun glint.
        float ndl = max(dot(n, uSun), 0.0);
        float litBand = smoothstep(0.04, 0.12, ndl) * 0.55 + smoothstep(0.38, 0.48, ndl) * 0.45;
        vec3 lit = col * (uAmbient + uSunColor * litBand);
        vec3 H = normalize(uSun + V);
        float spec = pow(max(dot(n, H), 0.0), 220.0);
        spec = smoothstep(0.5, 0.56, spec) * 0.9;
        float fres = pow(1.0 - max(dot(n, V), 0.0), 3.0);
        // Sky reflection only at grazing angles, as one flat band.
        lit = mix(lit, uSkyColor * (0.6 + 0.4 * litBand), smoothstep(0.42, 0.5, fres) * 0.35);
        lit += uSunColor * spec;

        vec3 foamCol = vec3(0.96, 0.98, 1.0) * min(uAmbient * 1.2 + uSunColor * 0.7, vec3(1.05));
        lit = mix(lit, foamCol, foam);

        float alpha = mix(0.62, 0.96, smoothstep(0.0, 2.5, depth));
        alpha = max(alpha, foam);
        gl_FragColor = vec4(lit, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });
  mat.extensions = { derivatives: true };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 2;
  return { mesh, uniforms: mat.uniforms };
}

// Update the water's depth (shore foam, colour) near dir after ground edits.
export function refreshWater(mesh, dir, ra) {
  const geo = mesh.geometry;
  const pos = geo.attributes.position;
  const depth = geo.attributes.aDepth;
  const cosR = Math.cos(ra);
  const d = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    d.fromBufferAttribute(pos, i).normalize();
    if (d.dot(dir) < cosR) continue;
    depth.array[i] = SEA - terrainHeight(d);
  }
  depth.needsUpdate = true;
}
