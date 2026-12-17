// Linked models: ducts, pipes and cable trays from a services (MEP) model that pass through
// fire-resisting walls and floors in the architectural model, and whether a fire damper,
// collar or seal is modelled where they cross.

import { Geometry, faceNormal } from './geometry.js';
import { fireMinutes } from './rules.js';

const SERVICE_TYPES = ['IFCDUCTSEGMENT', 'IFCPIPESEGMENT', 'IFCCABLECARRIERSEGMENT', 'IFCCABLESEGMENT', 'IFCFLOWSEGMENT'];
const STOP_TYPES = ['IFCDAMPER', 'IFCFLOWCONTROLLER', 'IFCDISCRETEACCESSORY', 'IFCBUILDINGELEMENTPROXY', 'IFCFLOWFITTING', 'IFCPIPEFITTING', 'IFCDUCTFITTING', 'IFCDISTRIBUTIONCONTROLELEMENT', 'IFCFIRESUPPRESSIONTERMINAL', 'IFCCOVERING'];
const STOP_NAME = /fire|damper|collar|sleeve|wrap|seal|intumescent|pillow|batt|mastic|stopping/i;

function kindOf(e) {
  const n = `${e.type} ${e.args[2] || ''}`.toLowerCase();
  if (/duct/.test(n)) return 'Duct';
  if (/pipe/.test(n)) return 'Pipe';
  if (/cable/.test(n)) return 'Cable tray';
  return 'Service';
}

function meshOf(faces, k) {
  const tris = [];
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (const f of faces) {
    const loop = f[0].map((p) => [p[0] * k, p[1] * k, p[2] * k]);
    if (loop.length < 3) continue;
    for (const p of loop) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]); }
    for (let i = 1; i + 1 < loop.length; i++) tris.push([loop[0], loop[i], loop[i + 1]]);
  }
  return { tris, box: [x0, y0, z0, x1, y1, z1] };
}

// Ray along +X from p, counting crossings (Möller–Trumbore); odd = inside a closed mesh
function inside(mesh, p) {
  const b = mesh.box;
  if (p[0] < b[0] || p[0] > b[3] || p[1] < b[1] || p[1] > b[4] || p[2] < b[2] || p[2] > b[5]) return false;
  let n = 0;
  const d = [1, 0.000123, 0.000071];
  for (const [a, b1, c] of mesh.tris) {
    const e1 = [b1[0] - a[0], b1[1] - a[1], b1[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const h = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
    const det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
    if (Math.abs(det) < 1e-12) continue;
    const f = 1 / det;
    const s = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
    const u = f * (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]);
    if (u < 0 || u > 1) continue;
    const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
    const v = f * (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]);
    if (v < 0 || u + v > 1) continue;
    const t = f * (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]);
    if (t > 1e-9) n++;
  }
  return n % 2 === 1;
}

// Centre line of a straight segment from its vertices (principal axis)
function axisOf(faces, k) {
  const pts = [];
  for (const f of faces) for (const p of f[0]) pts.push([p[0] * k, p[1] * k, p[2] * k]);
  if (pts.length < 4) return null;
  const c = [0, 0, 0];
  for (const p of pts) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; }
  c[0] /= pts.length; c[1] /= pts.length; c[2] /= pts.length;
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of pts) { const d = [p[0] - c[0], p[1] - c[1], p[2] - c[2]]; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += d[i] * d[j]; }
  let v = [1, 0.3, 0.2];
  for (let it = 0; it < 40; it++) {
    const w = [C[0][0] * v[0] + C[0][1] * v[1] + C[0][2] * v[2], C[1][0] * v[0] + C[1][1] * v[1] + C[1][2] * v[2], C[2][0] * v[0] + C[2][1] * v[1] + C[2][2] * v[2]];
    const l = Math.hypot(...w); if (l < 1e-12) return null; v = w.map((x) => x / l);
  }
  // cross-section axes: one horizontal, one at right angles to it
  let u = [v[1], -v[0], 0];
  if (Math.hypot(...u) < 1e-6) u = [1, 0, 0];
  const ul = Math.hypot(...u); u = u.map((x) => x / ul);
  const w = [v[1] * u[2] - v[2] * u[1], v[2] * u[0] - v[0] * u[2], v[0] * u[1] - v[1] * u[0]];
  let t0 = Infinity, t1 = -Infinity, r = 0, a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
  for (const p of pts) {
    const d = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    const t = d[0] * v[0] + d[1] * v[1] + d[2] * v[2];
    t0 = Math.min(t0, t); t1 = Math.max(t1, t);
    r = Math.max(r, Math.hypot(d[0] - t * v[0], d[1] - t * v[1], d[2] - t * v[2]));
    const a = d[0] * u[0] + d[1] * u[1] + d[2] * u[2], b = d[0] * w[0] + d[1] * w[1] + d[2] * w[2];
    a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b);
  }
  return { c, v, t0, t1, r, dims: [a1 - a0, b1 - b0] };
}

// main: { model, keep } for the architectural model; linked: [{ model, name }]
export function checkServices(model, keep, linked, s, ctx) {
  const rows = [];
  if (!linked || !linked.length || s.checkServices === false) return rows;
  const c = { exclusions: {}, ...(ctx || {}) };
  const kMain = model.lengthToMm / 1000;
  const g = (keep && keep.geometry) || new Geometry(model);
  // fire-resisting walls and floors
  const barriers = [];
  for (const e of model.ofType('IFCWALL', 'IFCWALLSTANDARDCASE', 'IFCWALLELEMENTEDCASE', 'IFCSLAB')) {
    const fp = model.findProp(e.id, ['FireRating']);
    const minutes = fp ? fireMinutes(fp.value) : null;
    if (minutes == null) continue;
    let faces = [];
    try { faces = g.productFaces(e); } catch { faces = []; }
    if (!faces.length) continue;
    barriers.push({ e, minutes, mesh: meshOf(faces, kMain), kind: e.type === 'IFCSLAB' ? 'floor' : 'wall' });
  }
  if (!barriers.length) return rows;
  let archBox = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const b of barriers) for (let i = 0; i < 3; i++) { archBox[i] = Math.min(archBox[i], b.mesh.box[i]); archBox[i + 3] = Math.max(archBox[i + 3], b.mesh.box[i + 3]); }

  for (const L of linked) {
    const m = L.model;
    const k = m.lengthToMm / 1000;
    const lg = new Geometry(m);
    // fire stopping and dampers in the linked model
    const stops = [];
    for (const e of m.ofType(...STOP_TYPES)) {
      const name = `${e.args[2] || ''} ${e.args[4] || ''}`;
      const t = m.typeOf.get(e.id);
      const tn = t != null ? String(m.get(t)?.args[2] || '') : '';
      if (e.type !== 'IFCDAMPER' && !STOP_NAME.test(`${name} ${tn}`)) continue;
      let faces = [];
      try { faces = lg.productFaces(e); } catch { faces = []; }
      if (!faces.length) continue;
      const mb = meshOf(faces, k).box;
      stops.push({ name: (e.args[2] || tn || e.type).replace(/:\d+$/, ''), c: [(mb[0] + mb[3]) / 2, (mb[1] + mb[4]) / 2, (mb[2] + mb[5]) / 2] });
    }
    let overlap = false;
    for (const e of m.ofType(...SERVICE_TYPES)) {
      let faces = [];
      try { faces = lg.productFaces(e); } catch { faces = []; }
      if (!faces.length) continue;
      const ax = axisOf(faces, k);
      if (!ax) continue;
      const mb = meshOf(faces, k).box;
      if (mb[3] >= archBox[0] && mb[0] <= archBox[3] && mb[4] >= archBox[1] && mb[1] <= archBox[4]) overlap = true;
      const guid = e.args[0];
      for (const b of barriers) {
        const bb = b.mesh.box;
        if (mb[3] < bb[0] || mb[0] > bb[3] || mb[4] < bb[1] || mb[1] > bb[4] || mb[5] < bb[2] || mb[2] > bb[5]) continue;
        // walk the centre line; a point inside the barrier is a crossing
        let hit = null;
        const step = 0.05;
        for (let t = ax.t0; t <= ax.t1; t += step) {
          const p = [ax.c[0] + ax.v[0] * t, ax.c[1] + ax.v[1] * t, ax.c[2] + ax.v[2] * t];
          if (inside(b.mesh, p)) { hit = p; break; }
        }
        if (!hit) continue;
        const key = `${guid}|${b.e.args[0]}`;
        if (c.exclusions[key] != null) continue;
        const near = stops.find((st) => Math.hypot(st.c[0] - hit[0], st.c[1] - hit[1], st.c[2] - hit[2]) <= 0.6 + ax.r);
        const what = kindOf(e);
        const [da, db] = ax.dims.map((x) => Math.round(x * 1000));
        const size = Math.abs(da - db) <= Math.max(da, db) * 0.05 ? `${Math.max(da, db)} mm` : `${Math.max(da, db)} × ${Math.min(da, db)} mm`;
        const wallName = String(b.e.args[2] || '(unnamed)').replace(/:\d+$/, '');
        rows.push({
          guid: key, name: `${what} ${String(e.args[2] || '').replace(/:\d+$/, '') || guid}`, tag: `through ${wallName}`, storey: model.storeyOf(b.e.id), kind: 'penetration',
          check: 'Fire stopping', doc: 'B', clause: 'TGD B Vol 1 Section 3', value: near ? near.name : 'none found', required: `Fire stopping to ${b.minutes} min`,
          status: near ? 'pass' : 'warn', estimated: true, at: [hit[0], hit[1]], z: hit[2], linked: L.name, wallGuid: b.e.args[0], serviceGuid: guid, instances: [guid, b.e.args[0]],
          partial: 'Finds crossings from the two models’ geometry and looks for a damper, collar or seal modelled within 600 mm. It cannot see fire stopping that is not modelled.',
          note: near ? `${what} ${size}, through a ${b.minutes}-minute ${b.kind}. ${near.name} is modelled at the crossing.`
            : `${what} ${size} passes through a ${b.minutes}-minute ${b.kind}${what === 'Duct' ? '. Ducts through fire-resisting construction usually need a fire damper' : ''}. No damper, collar or seal is modelled at the crossing. Confirm the fire stopping detail.`,
        });
      }
    }
    if (!overlap) rows.push({ guid: `link:${L.name}`, name: L.name, tag: 'Linked model', storey: '', kind: 'note', check: 'Coordinates', doc: 'B', status: 'warn', value: 'does not line up', required: 'Shared coordinates',
      note: 'The linked model’s services do not overlap the architectural model. Export both models with shared coordinates (in Revit: IFC export › Coordinate Base › Shared Coordinates).' });
  }
  return rows;
}

export function linkedSummary(m, name) {
  const n = SERVICE_TYPES.reduce((a, t) => a + m.count(t), 0);
  return { name, schema: m.schema, services: n, application: m.info().application };
}
void faceNormal;
