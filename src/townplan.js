// The town plan, in local metres around the spawn: x = east, y = north
// (fire at (0, 3.6)). The layout generator (tools/build-town.mjs) places the
// houses and shapes the ground from it; the village (src/village.js) lays
// the streets, the piazza and the landmarks from it; tools/town-plan.mjs
// draws it as a map.
// Concept: a small harbour town on the saddle between the lake (north) and
// the bay (south). One main street runs down the saddle from the lake
// landing, through the piazza, to the harbour. The upper town climbs the
// ridge to the east, to a lookout. Farmland and olive groves sit outside.
export const PLAN = {
  fire: [0, 3.6],
  streets: [
    // Main street: lake landing → piazza → harbour (cobbled, 2.6 m).
    { name: 'Main street', kind: 'main', w: 2.6, pts: [[9, 13], [11, 7], [14, 1], [15, -8], [16, -15], [18, -22], [18, -27]] },
    // From the campfire gate to the piazza, lined with cypress (2 m).
    { name: 'Cypress walk', kind: 'main', w: 2.0, pts: [[1.6, 3.2], [5, 4.6], [9.6, 3.3]] },
    // Upper town lane: up the ridge in a gentle curve to the lookout (1.6 m).
    { name: 'Upper lane', kind: 'lane', w: 1.6, pts: [[20, -1], [25, -3], [30, -5], [35, -7], [39, -8]] },
    { name: 'Ridge lane', kind: 'lane', w: 1.4, pts: [[25, -3], [28, 1], [34, 3], [41, 2]] },
    // Harbour front: a promenade along the quay (2.4 m).
    { name: 'Quay', kind: 'main', w: 5.0, pts: [[4.5, -28.7], [12, -28.7], [18, -28.7], [25, -29.1], [32, -29.5]] },
    // Alley from the harbour up to the upper town (stepped, 1.2 m).
    { name: 'Steps', kind: 'alley', w: 1.2, pts: [[27, -29.5], [28, -22], [30, -15], [31.5, -6.6]] },
    // Farm tracks (dirt).
    { name: 'Track east', kind: 'track', w: 1.4, pts: [[41, 2], [48, -2], [55, -6], [62, -8]] },
    { name: 'Track west', kind: 'track', w: 1.4, pts: [[1.2, 2.4], [-4, -4], [-8, -12]] },
    { name: 'Lighthouse path', kind: 'track', w: 1.2, pts: [[32, -30], [37, -30], [39.8, -32.4]] },
  ],
  piazza: { c: [14, -1], rx: 7, ry: 6 },
  // Stone quay: level at h above the sea, the basin in front dug to depth.
  // The wall stands wallOut metres seaward of the edge line.
  quay: { h: 1.4, depth: -6, x0: 4, x1: 33, wallOut: 0.8, edge: [[4, -31.2], [12, -31.2], [18, -31.2], [25, -31.6], [32, -32]] },
  fountain: [14, -1],
  // Stone water channel from the fountain down the main street.
  channel: [[14.1, -3.0], [14.5, -5.5], [15, -8], [16, -15], [18, -22], [18, -27.2]],
  landmarks: [
    { name: 'Bell tower', c: [22, 1], kind: 'tower', size: 3.2, levels: 4 }, // + a belfry on top
    { name: 'Lookout', c: [40, -8], kind: 'lookout', size: 4 },
    { name: 'Lighthouse', c: [42, -34], kind: 'lighthouse', size: 2.6, h: 9 },
    { name: 'Lake jetty', c: [8, 17], kind: 'jetty', len: 6, ang: 100 },
    { name: 'Harbour pier', c: [17, -32.4], kind: 'jetty', len: 10, ang: -95, deck: 1.25 },
    { name: 'Breakwater', kind: 'wall', pts: [[30, -32], [31, -37], [27, -41], [22, -42]] },
  ],
  // House rows: a row of joined houses along a street side. a → b is the
  // street-facing front; depth goes away from the street; levels by height.
  rows: [
    // Piazza
    { name: 'Piazza west', a: [7, 1.6], b: [7, -6], depth: 4, levels: [2, 3], face: 'east' },
    { name: 'Piazza north', a: [10, 7.5], b: [19, 7.5], depth: 4, levels: [2, 3], face: 'south' },
    { name: 'Piazza south-west', a: [9, -7], b: [12, -12], depth: 4, levels: [2, 3], face: 'east' },
    // Main street down to the harbour
    { name: 'Main street west', a: [12, -14], b: [14, -22], depth: 4, levels: [2, 3], face: 'east' },
    { name: 'Main street east', a: [19, -9], b: [21, -20], depth: 4, levels: [2, 3], face: 'west' },
    // Harbour front: tall, narrow, colourful, arcades at the quay
    { name: 'Harbour row', a: [4, -25.5], b: [15, -25.5], depth: 6, levels: [3, 4], face: 'south', arcade: true },
    { name: 'Harbour row east', a: [21, -25.5], b: [25.5, -26], depth: 6, levels: [3, 4], face: 'south', arcade: true },
    // Upper town
    { name: 'Upper lane north', a: [25, 0], b: [36, -4.5], depth: 3.5, levels: [2, 3], face: 'south' },
    { name: 'Upper lane south', a: [24, -6.5], b: [34, -10.5], depth: 3.5, levels: [2, 2], face: 'north' },
    { name: 'Ridge lane', a: [31, 6], b: [39, 5.5], depth: 3.5, levels: [1, 2], face: 'south' },
    // Lake landing
    { name: 'Lake landing', a: [3, 10], b: [7, 12], depth: 3.5, levels: [1, 2], face: 'east' },
  ],
  // Outside the town.
  areas: [
    { name: 'Olive grove', kind: 'olive', pts: [[-14, -4], [-2, -2], [0, -12], [-6, -20], [-16, -16]] },
    { name: 'Kitchen gardens', kind: 'garden', pts: [[1, -8], [8, -9], [8, -18], [2, -20], [-1, -14]] },
    { name: 'Vineyard', kind: 'vine', pts: [[46, -8], [60, -12], [62, -20], [48, -18]] },
    { name: 'Orchard', kind: 'orchard', pts: [[44, 6], [58, 2], [60, 10], [46, 14]] },
    { name: 'Beach', kind: 'beach', pts: [[-4, -26], [4, -31], [6, -36], [-2, -38], [-8, -32]] },
  ],
  cypress: [[3, 5.8], [5.5, 6.7], [7.8, 6.6], [3.6, 1.6], [6.4, 1.0], [38, -5], [42, -5.5], [21.5, 4.5], [24.5, 4.5]],
};


// Points along a polyline every `step` metres.
export function streetSamples(pts, step = 0.5) {
  const out = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
    for (let j = 0; j < n; j++) out.push([ax + ((bx - ax) * j) / n, ay + ((by - ay) * j) / n]);
  }
  out.push(pts[pts.length - 1].slice());
  return out;
}

// Nearest point on a polyline: distance d, the point (px, py), and the
// distance s along the line to it.
export function distToLine(x, y, pts) {
  let best = { d: Infinity, px: 0, py: 0, s: 0 };
  let acc = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    const dx = bx - ax, dy = by - ay;
    const L2 = dx * dx + dy * dy;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
    const px = ax + dx * t, py = ay + dy * t;
    const d = Math.hypot(x - px, y - py);
    if (d < best.d) best = { d, px, py, s: acc + Math.sqrt(L2) * t };
    acc += Math.sqrt(L2);
  }
  return best;
}

// Local metres ↔ unit directions on the planet (the plan's frame).
export function makeLocal(spawn, east, north, R = 140) {
  return {
    dir: (x, y, out) =>
      (out || spawn.clone()).copy(spawn).multiplyScalar(R).addScaledVector(east, x).addScaledVector(north, y).normalize(),
    loc: (d) => {
      const k = R / d.dot(spawn);
      return [d.dot(east) * k, d.dot(north) * k];
    },
  };
}

// Inside a plan polygon?
export function inPoly(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Piazza "radius" coordinate: below 1 is inside the ellipse.
export function piazzaE(x, y) {
  const p = PLAN.piazza;
  return Math.hypot((x - p.c[0]) / p.rx, (y - p.c[1]) / p.ry);
}

// Metres from (x, y) to the nearest town street edge, the piazza or the quay.
export function streetDist(x, y) {
  let d = Math.max(0, (piazzaE(x, y) - 1) * Math.min(PLAN.piazza.rx, PLAN.piazza.ry));
  for (const st of PLAN.streets) {
    if (st.kind === 'track') continue;
    d = Math.min(d, Math.max(0, distToLine(x, y, st.pts).d - st.w / 2));
  }
  return d;
}
