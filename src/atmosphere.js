import * as THREE from 'three';

// Air glow seen from outside: for each pixel, find how close the view ray
// passes to the planet centre. Rays that just miss the ground cross the most
// air, so the glow is brightest right at the planet's edge and fades out with
// height (no visible shell edge). Rays that hit the ground get a thin haze,
// stronger toward the edge. Blue on the day side, warm at the terminator.
export function buildAtmosphere(groundR, topR) {
  const uniforms = {
    uSun: { value: new THREE.Vector3(0, 1, 0) },
    uCenter: { value: new THREE.Vector3() },
    uGround: { value: groundR },
    uTop: { value: topR },
    uStrength: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    // The shell is outside the ground, so its front faces pass the depth test
    // over the disc, while nearer things (moon, the player) still cover it.
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec3 vW;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSun, uCenter;
      uniform float uGround, uTop, uStrength;
      varying vec3 vW;
      void main() {
        vec3 dir = normalize(vW - cameraPosition);
        vec3 oc = uCenter - cameraPosition;
        float t = dot(oc, dir);
        vec3 closest = cameraPosition + dir * t;
        float b = length(closest - uCenter);
        float a;
        vec3 n;
        if (b < uGround) {
          // Ray hits the planet: haze over the disc, more near the edge.
          float x = b / uGround;
          a = 0.05 + 0.55 * pow(x, 10.0);
          // Point on the ground the ray hits, for lighting.
          float th = sqrt(max(uGround * uGround - b * b, 0.0));
          n = normalize(cameraPosition + dir * (t - th) - uCenter);
        } else {
          float x = (b - uGround) / (uTop - uGround); // 0 at the ground, 1 at the top
          a = 0.6 * exp(-x * 5.5) * (1.0 - smoothstep(0.7, 1.0, x));
          n = normalize(closest - uCenter);
        }
        float sd = dot(n, uSun);
        float lit = smoothstep(-0.25, 0.3, sd);
        vec3 day = vec3(0.34, 0.6, 1.0);
        vec3 dusk = vec3(1.0, 0.45, 0.2);
        vec3 col = mix(dusk, day, smoothstep(-0.05, 0.3, sd));
        float fwd = pow(max(dot(dir, uSun), 0.0), 8.0);
        a *= lit * (1.0 + fwd * 1.5) * uStrength;
        gl_FragColor = vec4(col * a, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(topR, 96, 64), mat);
  mesh.renderOrder = 5;
  return { mesh, uniforms };
}
