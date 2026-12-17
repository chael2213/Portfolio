// Builds 2D floor plans by cutting the model's 3D geometry with a horizontal plane
// on every storey (1.2 m above the floor, as on a normal architectural plan).
// Output is in metres.

import { Geometry, sliceFace, chain, faceNormal } from './geometry.js';
import { hull } from './raster.js';

const FIXTURE = /\bwc\b|toilet|w\.c|pan\b|basin|sink|urinal|lavatory|shower|bath|sanitary|grab|vanity|washbasin|wash hand/i;

const KINDS = {
  wall: ['IFCWALL', 'IFCWALLSTANDARDCASE', 'IFCWALLELEMENTEDCASE', 'IFCCOLUMN', 'IFCCOLUMNSTANDARDCASE'],
  door: ['IFCDOOR', 'IFCDOORSTANDARDCASE'],
  window: ['IFCWINDOW', 'IFCWINDOWSTANDARDCASE'],
  stair: ['IFCSTAIR', 'IFCSTAIRFLIGHT', 'IFCRAMP', 'IFCRAMPFLIGHT'],
  rail: ['IFCRAILING'],
  other: ['IFCCURTAINWALL', 'IFCPLATE', 'IFCMEMBER', 'IFCBUILDINGELEMENTPROXY', 'IFCFURNISHINGELEMENT',
    'IFCFURNITURE', 'IFCSANITARYTERMINAL', 'IFCFLOWTERMINAL', 'IFCSYSTEMFURNITUREELEMENT'],
};

function zRange(faces) {
  let lo = Infinity, hi = -Infinity;
  for (const f of faces) for (const p of f[0]) { if (p[2] < lo) lo = p[2]; if (p[2] > hi) hi = p[2]; }
  return [lo, hi];
}

export function buildPlans(model, { cutMm = 1200, onProgress, keep } = {}) {
  const t0 = Date.now();
  const g = new Geometry(model);
  const toM = model.lengthToMm / 1000;
  const cut = cutMm / model.lengthToMm;
  const tol = 0.5 / model.lengthToMm;
  const eps = 50 / model.lengthToMm;

  // children (flights) of each stair, so a stair can show its flights' status
  const children = new Map();
  for (const [part, whole] of model.parent) {
    let l = children.get(whole); if (!l) children.set(whole, (l = [])); l.push(part);
  }
  const guidOf = (id) => { const e = model.get(id); return e ? e.args[0] : null; };

  const items = [];
  let faceCount = 0;
  for (const [kind, types] of Object.entries(KINDS)) {
    for (const e of model.ofType(...types)) {
      let faces = [];
      try { faces = g.productFaces(e); } catch { faces = []; }
      const swing = kind === 'door' ? g.planCurves(e) : [];
      if (!faces.length && !swing.length) continue;
      faceCount += faces.length;
      const [zmin, zmax] = faces.length ? zRange(faces) : [Infinity, -Infinity];
      const keys = [e.args[0], ...(children.get(e.id) || []).map(guidOf)];
      const p = model.parent.get(e.id);
      if (p != null) keys.push(guidOf(p));
      items.push({ id: e.id, type: e.type, kind, faces, swing, zmin, zmax, keys: keys.filter(Boolean), name: e.args[2] || '', tag: e.args[7] || '' });
    }
  }

  // openings that cut walls, and the door or window filling each one
  const fillOf = new Map();
  for (const rel of model.ofType('IFCRELFILLSELEMENT')) {
    const op = rel.args[4], el = rel.args[5];
    if (op && el) { const ee = model.get(el); if (ee) fillOf.set(op.id, ee); }
  }
  const openings = new Map();
  for (const rel of model.ofType('IFCRELVOIDSELEMENT')) {
    const host = rel.args[4], op = rel.args[5];
    if (!host || !op) continue;
    const oe = model.get(op);
    if (!oe) continue;
    let faces = [];
    try { faces = g.productFaces(oe); } catch { faces = []; }
    if (!faces.length) continue;
    let l = openings.get(host.id); if (!l) openings.set(host.id, (l = [])); l.push({ id: op.id, faces, z: zRange(faces), fill: fillOf.get(op.id) || null });
  }

  const spaces = [];
  for (const sp of model.ofType('IFCSPACE')) {
    let faces = [];
    try { faces = g.productFaces(sp); } catch { faces = []; }
    if (!faces.length) continue;
    const [zmin, zmax] = zRange(faces);
    spaces.push({ id: sp.id, guid: sp.args[0], name: sp.args[7] || sp.args[2] || '', number: sp.args[2] || '', faces, zmin, zmax });
  }

  // storeys, sorted by height
  let storeys = model.ofType('IFCBUILDINGSTOREY').map((s) => {
    const pl = g.placement(s.args[5]);
    const z = s.args[5] ? pl[11] : (typeof s.args[9] === 'number' ? s.args[9] : 0);
    return { id: s.id, name: s.args[2] || s.args[7] || 'Storey', z };
  }).sort((a, b) => a.z - b.z);
  if (!storeys.length) {
    const all = items.flatMap((i) => (isFinite(i.zmin) ? [i.zmin] : []));
    storeys = [{ id: 0, name: 'Plan', z: all.length ? Math.min(...all) : 0 }];
  }

  const m2 = (x) => Math.round(x * toM * 1000) / 1000;
  const segsToM = (segs) => segs.map((s) => [m2(s[0]), m2(s[1]), m2(s[2]), m2(s[3])]);
  const loopsToM = (loops) => loops.map((l) => l.map((p) => [m2(p[0]), m2(p[1])]));

  const sliceAll = (faces, h) => {
    const segs = [];
    for (const f of faces) {
      let lo = Infinity, hi = -Infinity;
      for (const loop of f) for (const p of loop) { if (p[2] < lo) lo = p[2]; if (p[2] > hi) hi = p[2]; }
      if (lo < h && hi > h) sliceFace(f, h, segs);
    }
    return segs;
  };

  const plans = storeys.map((st, i) => {
    const next = storeys[i + 1];
    let h = st.z + cut;
    if (next && h >= next.z - eps) h = (st.z + next.z) / 2;
    const out = { name: st.name, elevation: m2(st.z), cutHeight: m2(h), spaces: [], poche: [], masks: [], lines: [], stairs: [], doorOps: [], winOps: [], fixtures: [] };

    for (const sp of spaces) {
      if (!(sp.zmin < h && sp.zmax > h && sp.zmin > st.z - 10 * eps)) continue;
      const { loops } = chain(sliceAll(sp.faces, h), tol);
      if (loops.length) out.spaces.push({ guid: sp.guid, name: sp.name, number: sp.number, loops: loopsToM(loops) });
    }

    for (const it of items) {
      const base = { guid: it.keys[0], keys: it.keys, kind: it.kind, name: it.name, tag: it.tag, cls: it.type };
      if (it.kind === 'stair') {
        if (!(it.zmax > st.z - eps && it.zmin < h)) continue;
        const segs = it.zmax > h ? sliceAll(it.faces, h) : [];
        const seen = new Set(), treads = [];
        for (const f of it.faces) {
          const n = faceNormal(f[0]);
          if (Math.abs(n[2]) < 0.95) continue;
          const z = f[0][0][2];
          if (z < st.z - eps || z > h) continue;
          const loop = f[0];
          for (let k = 0; k < loop.length; k++) {
            const a = loop[k], b = loop[(k + 1) % loop.length];
            const key = [m2(a[0]), m2(a[1]), m2(b[0]), m2(b[1])];
            const id1 = key.join(','), id2 = [key[2], key[3], key[0], key[1]].join(',');
            if (seen.has(id1) || seen.has(id2)) continue;
            seen.add(id1); treads.push(key);
          }
        }
        if (segs.length || treads.length) out.stairs.push({ ...base, segs: segsToM(segs), treads });
        continue;
      }
      if (it.kind === 'rail') {
        if (!(it.zmax > st.z - eps && it.zmin < h)) continue;
        // railings are usually lower than the cut: draw their outline from above
        const seen = new Set(), segs = [];
        for (const f of it.faces) {
          const n = faceNormal(f[0]);
          if (Math.abs(n[2]) < 0.95) continue;
          const loop = f[0];
          for (let k = 0; k < loop.length; k++) {
            const a = loop[k], b = loop[(k + 1) % loop.length];
            const key = [m2(a[0]), m2(a[1]), m2(b[0]), m2(b[1])];
            const id1 = key.join(','), id2 = [key[2], key[3], key[0], key[1]].join(',');
            if (seen.has(id1) || seen.has(id2)) continue;
            seen.add(id1); segs.push(key);
          }
        }
        if (!segs.length && it.zmin < h && it.zmax > h) segs.push(...segsToM(sliceAll(it.faces, h)));
        if (segs.length) out.lines.push({ ...base, segs });
        continue;
      }
      if (it.kind === 'other' && it.faces.length && it.zmin >= st.z - eps && it.zmin < h && (it.type === 'IFCSANITARYTERMINAL' || FIXTURE.test(it.name))) {
        const top = st.z + 1500 / model.lengthToMm, pts = [];
        for (const f of it.faces) for (const p of f[0]) if (p[2] <= top) pts.push([m2(p[0]), m2(p[1])]);
        const hl = hull(pts);
        if (hl.length >= 3) out.fixtures.push({ guid: it.keys[0], name: it.name, hull: hl });
      }
      const cutsHere = it.zmin < h && it.zmax > h;
      if (it.kind === 'door' && it.swing.length && (cutsHere || (it.zmin >= st.z - eps && it.zmin < h))) {
        const segs = [];
        for (const pl of it.swing) {
          if (pl[0][2] < st.z - eps || pl[0][2] > h + cut) continue;
          for (let k = 0; k + 1 < pl.length; k++) segs.push([pl[k][0], pl[k][1], pl[k + 1][0], pl[k + 1][1]]);
        }
        if (segs.length) out.lines.push({ ...base, kind: 'swing', segs: segsToM(segs) });
      }
      if (!cutsHere) continue;
      const segs = sliceAll(it.faces, h);
      if (!segs.length) continue;
      if (it.kind === 'wall') {
        const { loops, open } = chain(segs, tol);
        if (loops.length) out.poche.push({ ...base, loops: loopsToM(loops) });
        if (open.length) out.lines.push({ ...base, segs: segsToM(open.flatMap((p) => p.slice(1).map((q, k) => [p[k][0], p[k][1], q[0], q[1]]))) });
        for (const op of openings.get(it.id) || []) {
          if (!(op.z[0] < h && op.z[1] > h)) continue;
          const ol = chain(sliceAll(op.faces, h), tol).loops;
          if (!ol.length) continue;
          out.masks.push(...loopsToM(ol));
          if (op.fill && /DOOR/.test(op.fill.type)) out.doorOps.push({ guid: op.fill.args[0], wall: it.keys[0], loops: loopsToM(ol) });
          else if (op.fill && /WINDOW/.test(op.fill.type)) out.winOps.push({ guid: op.fill.args[0], wall: it.keys[0], loops: loopsToM(ol) });
          else if (!op.fill && op.z[0] <= st.z + eps * 2) out.doorOps.push({ guid: null, wall: it.keys[0], loops: loopsToM(ol) }); // open doorway
        }
      } else {
        out.lines.push({ ...base, segs: segsToM(segs) });
      }
    }

    // bounds
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const grow = (x, y) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
    // frame the building itself (walls, rooms, doors, windows, stairs); stray objects far away don't stretch the view
    for (const p of out.poche) for (const l of p.loops) for (const q of l) grow(q[0], q[1]);
    for (const s of out.spaces) for (const l of s.loops) for (const q of l) grow(q[0], q[1]);
    const core = out.lines.filter((L) => L.kind !== 'other');
    for (const L of [...core, ...out.stairs]) for (const s of [...L.segs, ...(L.treads || [])]) { grow(s[0], s[1]); grow(s[2], s[3]); }
    if (!isFinite(x0)) for (const L of out.lines) for (const s of L.segs) { grow(s[0], s[1]); grow(s[2], s[3]); }
    out.bbox = isFinite(x0) ? [x0, y0, x1, y1] : null;
    if (onProgress) onProgress(i + 1, storeys.length);
    return out;
  }).filter((p) => p.bbox);

  if (keep) Object.assign(keep, { geometry: g, items, openings, spaces, storeys, toM });
  return { storeys: plans, stats: { elements: items.length, faces: faceCount, ms: Date.now() - t0 } };
}
