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
  const floors = [];
  const sizes = [];

  for (let i = 0; i < 100; i++) {
    const u = rand() * 2 - 1;
    const a = rand() * Math.PI * 2;
    const sq = Math.sqrt(1 - u * u);
    const d = new THREE.Vector3(sq * Math.cos(a), u, sq * Math.sin(a));
    const alt = RADIUS + 48 + rand() * 26;
    const qc = new THREE.Quaternion().setFromUnitVectors(Y, d);
    qc.multiply(new THREE.Quaternion().setFromAxisAngle(Y, rand() * Math.PI * 2));
    const size = 3.5 + rand() * 4.5;
    const length = size * (2.4 + rand() * 2.4);
    const width = size * (1.2 + rand() * 1.0);
    const n = 14 + Math.floor(rand() * 12);
    for (let k = 0; k < n; k++) {
      // Spread over an oval footprint; big puffs in the middle, small ones
      // at the edges, so the top is a lumpy dome and the base is flat.
      const ang = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand());
      const fx = Math.cos(ang) * rr;
      const fz = Math.sin(ang) * rr;
      const centre = 1 - rr;
      const r = size * (0.35 + centre * 0.65) * (0.75 + rand() * 0.45);
      local.set(fx * length * 0.5, r * 0.35 + centre * size * 0.45 * rand(), fz * width * 0.5);
      // A flat base: puffs sit on a common floor.
      p.copy(local).applyQuaternion(qc).addScaledVector(d, alt);
      s.set(r * (1.1 + rand() * 0.3), r * (0.6 + rand() * 0.2), r * (0.9 + rand() * 0.3));
      q.copy(qc);
      m.compose(p, q, s);
      matrices.push(m.clone());
      floors.push(alt);
      sizes.push(size);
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
      attribute float aFloor;
      attribute float aSize;
      varying vec3 vNormal;
      varying vec3 vWorld;
      varying float vBase;
      #include <fog_pars_vertex>
      void main() {
        mat4 m = modelMatrix;
        #ifdef USE_INSTANCING
          m = modelMatrix * instanceMatrix;
        #endif
        vec4 wp = m * vec4(position, 1.0);
        vWorld = wp.xyz;
        // Height above the whole cloud's flat floor, in cloud sizes.
        vBase = (length(wp.xyz) - aFloor) / aSize;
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
      varying float vBase;
      #include <fog_pars_fragment>
      void main() {
        vec3 n = normalize(vNormal);
        vec3 V = normalize(cameraPosition - vWorld);
        vec3 up = normalize(vWorld);
        float ndl = dot(n, uSun);
        // Cel: a lit side and a shade side, with a soft but short edge.
        float wrap = smoothstep(-0.08, 0.04, ndl) * 0.75 + smoothstep(0.45, 0.55, ndl) * 0.25;
        // Cooler, darker undersides: mostly from the whole cloud's flat base,
        // a little from each puff, so a cloud reads as one shape.
        float under = smoothstep(-0.6, 0.4, dot(n, up));
        float base = smoothstep(0.12, 0.22, vBase);
        float lift = mix(under, base, 0.7);
        vec3 col = uAmbient * mix(0.6, 1.0, lift) + uSunColor * wrap * mix(0.7, 1.0, base) * 0.95;
        // Silver lining when looking toward the sun.
        float rim = smoothstep(0.6, 0.66, pow(1.0 - abs(dot(n, V)), 3.0));
        float back = pow(max(dot(-V, uSun), 0.0), 6.0);
        col += uSunColor * rim * (0.12 + back * 1.2);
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
  mesh.geometry.setAttribute('aFloor', new THREE.InstancedBufferAttribute(new Float32Array(floors), 1));
  mesh.geometry.setAttribute('aSize', new THREE.InstancedBufferAttribute(new Float32Array(sizes), 1));
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  const group = new THREE.Group();
  group.add(mesh);
  return { group, uniforms: mat.uniforms };
}
