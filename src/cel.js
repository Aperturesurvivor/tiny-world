import * as THREE from 'three';

// Cel lighting for every standard material: the sun's light falls into a few
// soft-edged bands (lit, half-lit, shade) instead of a smooth fade, and there
// are no shiny highlights. Import before any material is drawn.
const chunk = THREE.ShaderChunk.lights_physical_pars_fragment;
const ramp = /* glsl */ `
float celBand( float x ) {
	return smoothstep( 0.04, 0.12, x ) * 0.55 + smoothstep( 0.38, 0.48, x ) * 0.45;
}
void RE_Direct_Physical(`;
THREE.ShaderChunk.lights_physical_pars_fragment = chunk
  .replace('void RE_Direct_Physical(', ramp)
  .replace('vec3 irradiance = dotNL * directLight.color;', 'vec3 irradiance = celBand( dotNL ) * directLight.color;')
  .replace(
    'reflectedLight.directSpecular += irradiance * BRDF_GGX(',
    'reflectedLight.directSpecular += 0.0 * irradiance * BRDF_GGX(',
  );
if (THREE.ShaderChunk.lights_physical_pars_fragment === chunk) console.warn('cel: lighting patch did not apply');
