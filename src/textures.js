import * as THREE from 'three';

// Surface textures made in code (no image files): each is a light grey
// detail map that multiplies the vertex colours, plus a normal map from the
// same height field so the light picks out the relief.
//
// Every generator fills a height field h (0..1) and a shade field s (the
// colour multiplier) on an N×N tiling grid.

function rand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Tiling value noise (period p cells over the texture).
function noise2(N, p, seed) {
  const r = rand(seed);
  const g = new Float32Array(p * p).map(() => r());
  const out = new Float32Array(N * N);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const fx = (x / N) * p, fy = (y / N) * p;
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      const tx = fx - x0, ty = fy - y0;
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const v = (i, j) => g[((j + p) % p) * p + ((i + p) % p)];
      const a = v(x0, y0) + (v(x0 + 1, y0) - v(x0, y0)) * sx;
      const b = v(x0, y0 + 1) + (v(x0 + 1, y0 + 1) - v(x0, y0 + 1)) * sx;
      out[y * N + x] = a + (b - a) * sy;
    }
  return out;
}
function fbm(N, seed, octaves = [[4, 0.5], [8, 0.25], [16, 0.15], [32, 0.1]]) {
  const out = new Float32Array(N * N);
  for (const [p, w] of octaves) {
    const n = noise2(N, p, seed + p);
    for (let i = 0; i < N * N; i++) out[i] += n[i] * w;
  }
  return out;
}

// Packs one surface into an RGBA DataTexture: r, g = the height slope
// (so the shader can tilt the normal), a = the colour multiplier / 1.3.
function finish(N, h, s, strength) {
  const d = new Uint8Array(N * N * 4);
  const H = (x, y) => h[((y + N) % N) * N + ((x + N) % N)];
  const b = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      const gx = (H(x + 1, y) - H(x - 1, y)) * strength;
      const gy = (H(x, y + 1) - H(x, y - 1)) * strength;
      d[i] = b(0.5 - gx * 0.5);
      d[i + 1] = b(0.5 - gy * 0.5);
      d[i + 2] = b(h[y * N + x]);
      d[i + 3] = b(s[y * N + x] / 1.3);
    }
  const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

// Clay roof tiles (curved channel tiles in rows). u across the slope, v up
// the slope; one texture repeat = 4 tiles across, 4 rows up.
export function roofTiles(N = 256) {
  const h = new Float32Array(N * N), s = new Float32Array(N * N);
  const n = fbm(N, 11);
  const r = rand(5);
  const COLS = 4, ROWS = 4;
  const rowShade = Array.from({ length: COLS * ROWS }, () => 0.9 + r() * 0.16);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const u = (x / N) * COLS, v = (y / N) * ROWS;
      // Rows run in a half-tile offset every other row.
      const row = Math.floor(v);
      const uu = u + (row % 2) * 0.5;
      const col = Math.floor(uu) % COLS;
      const fu = uu - Math.floor(uu);
      const fv = v - row;
      // Round tile profile across; each row's lower edge laps over the next.
      const arch = Math.sin(fu * Math.PI);
      const lap = fv < 0.1 ? fv / 0.1 : 1 - (fv - 0.1) * 0.25;
      const i = y * N + x;
      h[i] = arch * 0.7 + lap * 0.3 + n[i] * 0.08;
      const gap = Math.min(1, Math.min(fu, 1 - fu) * 14);
      s[i] = (0.62 + arch * 0.38) * (0.55 + 0.45 * gap) * (fv < 0.08 ? 0.72 : 1) * rowShade[(row % ROWS) * COLS + col] * (0.92 + n[i] * 0.16);
    }
  return finish(N, h, s, 6);
}

// Rubble stone in courses with mortar joints. One repeat ≈ 1.6 m.
export function stoneBlocks(N = 256) {
  const h = new Float32Array(N * N), s = new Float32Array(N * N);
  const n = fbm(N, 23);
  const fine = noise2(N, 64, 29);
  const r = rand(17);
  // Courses of varying height, each split into blocks of varying width.
  const courses = [];
  let y0 = 0;
  while (y0 < N) {
    const hh = Math.round(N * (0.13 + r() * 0.1));
    courses.push([y0, Math.min(N, y0 + hh)]);
    y0 += hh;
  }
  courses[courses.length - 1][1] = N;
  const blocks = courses.map(([a, b]) => {
    const xs = [];
    let x = Math.floor(r() * N * 0.2);
    const start = x;
    while (x < start + N) {
      const w = Math.round(N * (0.16 + r() * 0.2));
      xs.push([x, Math.min(start + N, x + w), 0.85 + r() * 0.25, r()]);
      x += w;
    }
    return { a, b, xs };
  });
  for (const c of blocks)
    for (let y = c.a; y < c.b; y++)
      for (const [xa, xb, tone, bulge] of c.xs)
        for (let x = xa; x < xb; x++) {
          const xx = x % N;
          const i = y * N + xx;
          // Distance to the block edge, rounded corners.
          const ex = Math.min(x - xa, xb - 1 - x), ey = Math.min(y - c.a, c.b - 1 - y);
          const e = Math.min(ex, ey) / (N * 0.035);
          const inside = Math.min(1, e);
          const dome = Math.min(1, e * 0.5) * (0.6 + bulge * 0.4);
          h[i] = inside < 0.35 ? 0 : 0.35 + dome * 0.45 + n[i] * 0.25 + fine[i] * 0.06;
          s[i] = inside < 0.35 ? 0.74 + fine[i] * 0.1 : tone * (0.8 + n[i] * 0.3 + fine[i] * 0.08) * (0.86 + dome * 0.14);
        }
  return finish(N, h, s, 5);
}

// Lime plaster: soft blotches, a few hairline marks, stains at the foot.
export function plaster(N = 256) {
  const h = new Float32Array(N * N), s = new Float32Array(N * N);
  const big = fbm(N, 41, [[2, 0.5], [4, 0.3], [8, 0.2]]);
  const fine = fbm(N, 43, [[32, 0.6], [64, 0.4]]);
  for (let i = 0; i < N * N; i++) {
    h[i] = big[i] * 0.3 + fine[i] * 0.7;
    s[i] = 0.88 + big[i] * 0.14 + (fine[i] - 0.5) * 0.06;
  }
  return finish(N, h, s, 1.2);
}

// Granite / limestone grain for setts and rocks.
export function grain(N = 128) {
  const h = new Float32Array(N * N), s = new Float32Array(N * N);
  const a = fbm(N, 61, [[4, 0.4], [8, 0.3], [16, 0.2], [32, 0.1]]);
  const b = noise2(N, 64, 67);
  const r = rand(71);
  for (let i = 0; i < N * N; i++) {
    const speck = r() < 0.04 ? -0.12 : r() < 0.04 ? 0.08 : 0;
    h[i] = a[i] * 0.8 + b[i] * 0.2;
    s[i] = 0.8 + a[i] * 0.28 + (b[i] - 0.5) * 0.08 + speck;
  }
  return finish(N, h, s, 2.5);
}

// Wood planks with grain (u across the grain, v along it).
export function woodGrain(N = 128) {
  const h = new Float32Array(N * N), s = new Float32Array(N * N);
  const n = fbm(N, 81, [[2, 0.5], [4, 0.3], [16, 0.2]]);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      const lines = Math.sin((x / N) * Math.PI * 2 * 9 + n[i] * 6) * 0.5 + 0.5;
      h[i] = lines * 0.4 + n[i] * 0.6;
      s[i] = 0.82 + lines * 0.12 + n[i] * 0.1;
    }
  return finish(N, h, s, 1.5);
}

// Surface kinds (the `surf` vertex attribute, or one kind for a whole
// material).
export const SURF = { none: 0, plaster: 1, stone: 2, roof: 3, grain: 4, wood: 5 };

let TEX = null;
function tex() {
  if (!TEX)
    TEX = {
      1: plaster(),
      2: stoneBlocks(),
      3: roofTiles(),
      4: grain(),
      5: woodGrain(),
    };
  return TEX;
}

// Per kind: texture repeat size in metres (u, v), colour contrast, relief.
const LOOK = {
  1: [2.6, 2.6, 0.8, 0.12],
  2: [1.7, 1.7, 1.0, 0.9],
  3: [1.15, 1.5, 1.0, 1.0],
  4: [0.55, 0.55, 0.9, 0.5],
  5: [0.9, 2.2, 0.85, 0.35],
};

// Adds the code textures to a standard material. The geometry carries
// `surf` (the kind) and `surfUv` (texture coordinates in metres, made per
// face on the CPU: a planet this small is too curved to work them out from
// the world position in the shader). fixed: one kind for every vertex.
export function texturize(mat, kinds, fixed = 0, key = '') {
  const T = tex();
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (s, r) => {
    if (prev) prev(s, r);
    for (const k of kinds) s.uniforms['tSurf' + k] = { value: T[k] };
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
${fixed ? '' : 'attribute float surf;'}
attribute vec2 surfUv;
varying vec2 vSurfUv;
varying float vSurf;`,
      )
      .replace(
        '#include <project_vertex>',
        `vSurfUv = surfUv;
vSurf = ${fixed ? fixed.toFixed(1) : 'surf'};
#include <project_vertex>`,
      );
    const samp = kinds.map((k) => `uniform sampler2D tSurf${k};`).join('\n');
    const pick = kinds
      .map(
        (k, i) =>
          `${i ? 'else ' : ''}if (abs(kind - ${k}.0) < 0.5) { sc = vec2(${(1 / LOOK[k][0]).toFixed(4)}, ${(1 / LOOK[k][1]).toFixed(4)}); look = vec2(${LOOK[k][2]}, ${LOOK[k][3]}); texS = textureGrad(tSurf${k}, uv * sc, duvx * sc, duvy * sc); }`,
      )
      .join('\n    ');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec2 vSurfUv;
varying float vSurf;
${samp}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
  vec4 texS = vec4(0.5, 0.5, 0.5, 1.0 / 1.3);
  vec2 look = vec2(0.0);
  vec2 sc = vec2(1.0);
  float kind = floor(vSurf + 0.5);
  vec2 uv = vSurfUv;
  vec2 duvx = dFdx(uv), duvy = dFdy(uv);
  if (kind > 0.5) {
    ${pick}
    diffuseColor.rgb *= mix(1.0, texS.a * 1.3, look.x);
  }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
  if (look.y > 0.0) {
    // Tangent frame from screen derivatives (as three does for normal maps
    // without tangents).
    vec3 q0 = dFdx(-vViewPosition), q1 = dFdy(-vViewPosition);
    vec2 st0 = duvx * sc, st1 = duvy * sc;
    vec3 q1p = cross(q1, normal), q0p = cross(normal, q0);
    vec3 T = q1p * st0.x + q0p * st1.x;
    vec3 B = q1p * st0.y + q0p * st1.y;
    float det = max(dot(T, T), dot(B, B));
    if (det > 0.0) {
      float isc = inversesqrt(det);
      vec2 g = (texS.rg - 0.5) * 2.0 * look.y;
      normal = normalize(T * isc * g.x + B * isc * g.y + normal);
    }
  }`,
      );
  };
  const base = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => `surf-${kinds.join('')}-${fixed}-${key}`;
  return mat;
}

// Texture coordinates (metres) for one flat triangle, from its own frame:
// sloped faces run u along the level line and v up the slope; walls run
// v straight up; level faces use a fixed pair of tangents. up: the local
// up (constant for one house or piece); o: an origin near the piece.
const _n = new THREE.Vector3(), _e1 = new THREE.Vector3(), _e2 = new THREE.Vector3();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Vector3();
export function faceUV(p0, p1, p2, up, o, out) {
  _e1.subVectors(p1, p0);
  _e2.subVectors(p2, p0);
  _n.crossVectors(_e1, _e2);
  if (_n.lengthSq() < 1e-12) {
    out.push(0, 0, 0, 0, 0, 0);
    return 0;
  }
  _n.normalize();
  const nu = _n.dot(up);
  if (Math.abs(nu) < 0.97) {
    _b.copy(up).addScaledVector(_n, -nu).normalize();
    _a.crossVectors(_b, _n);
  } else {
    _a.set(0, 0, 1).addScaledVector(up, -up.z);
    if (_a.lengthSq() < 0.01) _a.set(1, 0, 0).addScaledVector(up, -up.x);
    _a.normalize();
    _b.crossVectors(up, _a);
  }
  for (const p of [p0, p1, p2]) {
    _q.subVectors(p, o);
    out.push(_q.dot(_a), _q.dot(_b));
  }
  return nu;
}
