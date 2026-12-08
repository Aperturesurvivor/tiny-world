// Shared wind: bends instanced plants in the vertex shader. Gusts travel
// across the land because the phase depends on each plant's world position.
export const wind = { uTime: { value: 0 } };

export function addWind(mat, { amp = 0.1, height = 1, tint = false, fade = null, groundNormal = false } = {}) {
  const a = amp.toFixed(4);
  const b = (amp * 0.6).toFixed(4);
  const hgt = height.toFixed(4);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = wind.uTime;
    let vs = shader.vertexShader;
    if (groundNormal) {
      // Shade like the ground under the plant (per-instance world normal),
      // so blades on a hill facing away from the sun are not lit.
      vs = 'attribute vec3 aGroundN;\n' + vs.replace(
        '#include <defaultnormal_vertex>',
        '#include <defaultnormal_vertex>\n  transformedNormal = normalize(mat3(viewMatrix) * aGroundN);',
      );
    }
    shader.vertexShader =
      'uniform float uTime;\nvarying float vWindH;\n' +
      vs.replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        float hN = clamp(position.y / ${hgt}, 0.0, 1.0);
        vWindH = hN;
        #ifdef USE_INSTANCING
          vec3 wBase = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        #else
          vec3 wBase = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        #endif
        ${fade ? `// Shrink smoothly with distance so plants never pop in.
        float wDist = distance(wBase, cameraPosition);
        transformed *= 1.0 - smoothstep(${fade[0].toFixed(2)}, ${fade[1].toFixed(2)}, wDist);` : ''}
        float wPh = dot(wBase, vec3(0.11, 0.07, 0.13));
        float gust = 0.5 + 0.5 * sin(uTime * 0.4 + dot(wBase, vec3(0.021, 0.013, 0.027)));
        float sw = (sin(uTime * 1.9 + wPh) * 0.65 + sin(uTime * 3.3 + wPh * 1.7) * 0.35) * (0.35 + 0.65 * gust);
        transformed.x += sw * ${a} * hN * hN;
        transformed.z += sw * ${b} * hN * hN;`,
      );
    if (tint) {
      shader.fragmentShader =
        'varying float vWindH;\n' +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          '#include <color_fragment>\n  diffuseColor.rgb *= mix(0.45, 1.0, vWindH);',
        );
    }
  };
  mat.customProgramCacheKey = () => `wind-${a}-${hgt}-${tint}-${fade}-${groundNormal}`;
  return mat;
}
