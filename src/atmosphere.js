import * as THREE from 'three';

// Thin glowing shell seen from outside the air: blue on the day side, warm at
// the terminator, strongest at the limb. Only front faces draw, so from inside
// the air you never see it.
export function buildAtmosphere(radius) {
  const uniforms = {
    uSun: { value: new THREE.Vector3(0, 1, 0) },
    uStrength: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vW;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSun;
      uniform float uStrength;
      varying vec3 vN;
      varying vec3 vW;
      void main() {
        vec3 N = normalize(vN);
        vec3 V = normalize(cameraPosition - vW);
        float f = 1.0 - max(dot(N, V), 0.0);
        // Brightest just inside the limb, fading to nothing at the outer edge.
        float rim = pow(f, 3.5) * (1.0 - pow(f, 18.0)) * 1.5 + 0.03;
        float sd = dot(N, uSun);
        float lit = smoothstep(-0.22, 0.3, sd);
        vec3 day = vec3(0.32, 0.58, 1.0);
        vec3 dusk = vec3(1.0, 0.42, 0.18);
        vec3 col = mix(dusk, day, smoothstep(-0.08, 0.22, sd));
        // Forward scatter: brighter limb when looking toward the sun.
        float fwd = pow(max(dot(-V, uSun), 0.0), 6.0);
        float a = rim * lit * (1.0 + fwd * 1.5) * uStrength;
        gl_FragColor = vec4(col * a, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 96, 64), mat);
  mesh.renderOrder = 5;
  return { mesh, uniforms };
}
