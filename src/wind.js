// Shared wind: bends instanced plants in the vertex shader. Gusts travel
// across the land because the phase depends on each plant's world position.
export const wind = { uTime: { value: 0 } };

export function addWind(mat, { amp = 0.1, height = 1, tint = false, fade = null, groundNormal = false, base = null, moss = false } = {}) {
  const a = amp.toFixed(4);
  const b = (amp * 0.6).toFixed(4);
  const hgt = height.toFixed(4);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = wind.uTime;
    let vs = shader.vertexShader;
    if (base) {
      // Near the ground: bend normals toward "up" (no bright undersides in a
      // low sun) and darken, like the base of the grass.
      const [b0, b1] = base.map((x) => x.toFixed(3));
      // Done in the fragment shader so it also works with flatShading.
      vs = 'varying float vBaseH;\nvarying vec3 vBaseUp;\n' + vs.replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
  vBaseH = smoothstep(${b0}, ${b1}, position.y);
  #ifdef USE_INSTANCING
    vBaseUp = normalize(mat3(viewMatrix) * mat3(modelMatrix) * mat3(instanceMatrix) * vec3(0.0, 1.0, 0.0));
  #else
    vBaseUp = normalize(mat3(viewMatrix) * mat3(modelMatrix) * vec3(0.0, 1.0, 0.0));
  #endif`,
      );
    }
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
    if (base) {
      shader.fragmentShader =
        'varying float vBaseH;\nvarying vec3 vBaseUp;\n' +
        shader.fragmentShader
          .replace('#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.rgb *= mix(0.5, 1.0, vBaseH);')
          .replace(
            '#include <normal_fragment_begin>',
            '#include <normal_fragment_begin>\n  normal = normalize(mix(normalize(vBaseUp), normal, 0.3 + 0.7 * vBaseH));',
          );
    }
    if (moss && base) {
      // Moss on faces that point up (patchy), after the normal is known.
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
  float mUp = dot(normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition))), normalize(vBaseUp));
  float mossK = smoothstep(0.72, 0.97, mUp) * vBaseH;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.19, 0.24, 0.1), mossK * 0.45);`,
      );
    }
    if (tint) {
      shader.fragmentShader =
        'varying float vWindH;\n' +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          '#include <color_fragment>\n  diffuseColor.rgb *= mix(0.45, 1.0, vWindH);',
        );
    }
  };
  mat.customProgramCacheKey = () => `wind-${a}-${hgt}-${tint}-${fade}-${groundNormal}-${base}-${moss}`;
  return mat;
}
