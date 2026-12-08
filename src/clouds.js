import * as THREE from 'three';
import { RADIUS } from './planet.js';
import { mulberry32 } from './noise.js';

// Soft cumulus clouds: smooth puffs in one InstancedMesh, lit by a small
// stylized shader (wrapped sun light, cool undersides, silver lining, dusk tint).
export function buildClouds(seed = 31) {
  const rand = mulberry32(seed);
  const Y = new THREE.Vector3(0, 1, 0);
  const matrices = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const local = new THREE.Vector3();

  for (let i = 0; i < 64; i++) {
    const u = rand() * 2 - 1;
    const a = rand() * Math.PI * 2;
    const sq = Math.sqrt(1 - u * u);
    const d = new THREE.Vector3(sq * Math.cos(a), u, sq * Math.sin(a));
    const alt = RADIUS + 48 + rand() * 26;
    const qc = new THREE.Quaternion().setFromUnitVectors(Y, d);
    qc.multiply(new THREE.Quaternion().setFromAxisAngle(Y, rand() * Math.PI * 2));
    const size = 3.5 + rand() * 4.5;
    const length = size * (1.6 + rand() * 1.6);
    const n = 8 + Math.floor(rand() * 8);
    for (let k = 0; k < n; k++) {
      const t = (k / (n - 1)) * 2 - 1; // along the cloud
      const centre = 1 - Math.abs(t);
      const r = size * (0.45 + centre * 0.55) * (0.8 + rand() * 0.4);
      local.set(t * length * 0.5, r * 0.25 + centre * size * 0.35 * rand(), (rand() - 0.5) * size * 0.9);
      // A flat base: puffs sit on a common floor.
      p.copy(local).applyQuaternion(qc).addScaledVector(d, alt);
      s.set(r, r * (0.75 + rand() * 0.2), r * (0.85 + rand() * 0.3));
      q.copy(qc);
      m.compose(p, q, s);
      matrices.push(m.clone());
    }
  }

  const uniforms = THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    {
      uSun: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(1, 1, 1) },
      uAmbient: { value: new THREE.Color(0.6, 0.68, 0.8) },
      uDusk: { value: new THREE.Color(0, 0, 0) },
    },
  ]);
  const mat = new THREE.ShaderMaterial({
    uniforms,
    fog: true,
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vWorld;
      #include <fog_pars_vertex>
      void main() {
        mat4 m = modelMatrix;
        #ifdef USE_INSTANCING
          m = modelMatrix * instanceMatrix;
        #endif
        vec4 wp = m * vec4(position, 1.0);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(m) * normal);
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSun, uSunColor, uAmbient, uDusk;
      varying vec3 vNormal;
      varying vec3 vWorld;
      #include <fog_pars_fragment>
      void main() {
        vec3 n = normalize(vNormal);
        vec3 V = normalize(cameraPosition - vWorld);
        vec3 up = normalize(vWorld);
        float ndl = dot(n, uSun);
        float wrap = smoothstep(-0.45, 0.8, ndl);
        // Cooler, darker undersides.
        float under = smoothstep(-0.6, 0.4, dot(n, up));
        vec3 col = uAmbient * mix(0.72, 1.0, under) + uSunColor * wrap * 0.95;
        // Silver lining when looking toward the sun.
        float rim = pow(1.0 - abs(dot(n, V)), 3.0);
        float back = pow(max(dot(-V, uSun), 0.0), 6.0);
        col += uSunColor * rim * (0.25 + back * 1.6);
        // Sunset tint, strongest on the lit side.
        col += uDusk * (0.35 + 0.65 * wrap);
        // Never bright enough to bloom (seen from space there is no fog to soften them).
        col = min(col, vec3(1.15));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });

  const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 20, 14), mat, matrices.length);
  matrices.forEach((mx, i) => mesh.setMatrixAt(i, mx));
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  const group = new THREE.Group();
  group.add(mesh);
  return { group, uniforms: mat.uniforms };
}
