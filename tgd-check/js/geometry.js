// Reads IFC shape geometry into planar faces (world coordinates, project units).
// Supports what common exporters (Revit, ArchiCAD, xBIM, SketchUp) write for building elements:
// extruded profiles, faceted breps, face sets, polygonal/triangulated face sets, mapped items
// and boolean results (first operand only, which is enough for floor plans).

import { Ref, Enum, Typed } from './ifc-parser.js';

// ---------- 3D transforms: [x axis, y axis, z axis, origin] as 12 numbers ----------
export const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

export function mul(a, b) { // apply b, then a
  const r = new Array(12);
  for (let c = 0; c < 4; c++) {
    const x = b[c * 3], y = b[c * 3 + 1], z = b[c * 3 + 2];
    r[c * 3] = a[0] * x + a[3] * y + a[6] * z;
    r[c * 3 + 1] = a[1] * x + a[4] * y + a[7] * z;
    r[c * 3 + 2] = a[2] * x + a[5] * y + a[8] * z;
  }
  r[9] += a[9]; r[10] += a[10]; r[11] += a[11];
  return r;
}
export function apply(m, p) {
  const x = p[0], y = p[1], z = p[2] || 0;
  return [m[9] + m[0] * x + m[3] * y + m[6] * z, m[10] + m[1] * x + m[4] * y + m[7] * z, m[11] + m[2] * x + m[5] * y + m[8] * z];
}
const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2] || 0) || 1; return [v[0] / l, v[1] / l, (v[2] || 0) / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const SEG = Math.PI / 16; // arc tessellation step

export class Geometry {
  constructor(model) {
    this.m = model;
    this.placementCache = new Map();
    this.curveCache = new Map();
    this.mapCache = new Map();
  }

  pt(ref) {
    const e = this.m.get(ref);
    if (!e) return [0, 0, 0];
    const c = e.args[0] || [];
    return [c[0] || 0, c[1] || 0, c[2] || 0];
  }
  dir(ref, fallback) {
    const e = ref ? this.m.get(ref) : null;
    if (!e) return fallback;
    const d = e.args[0] || [];
    return [d[0] || 0, d[1] || 0, d[2] || 0];
  }

  // IfcAxis2Placement2D / 3D -> transform
  axis(ref) {
    const e = ref ? this.m.get(ref) : null;
    if (!e) return IDENTITY;
    const o = this.pt(e.args[0]);
    if (e.type === 'IFCAXIS2PLACEMENT2D') {
      const x = norm(this.dir(e.args[1], [1, 0, 0]));
      return [x[0], x[1], 0, -x[1], x[0], 0, 0, 0, 1, o[0], o[1], 0];
    }
    if (e.type === 'IFCAXIS1PLACEMENT') return [1, 0, 0, 0, 1, 0, 0, 0, 1, o[0], o[1], o[2]];
    const z = norm(this.dir(e.args[1], [0, 0, 1]));
    let x = e.args[2] ? this.dir(e.args[2], [1, 0, 0]) : (Math.abs(z[0]) < 0.99 ? [1, 0, 0] : [0, 0, 1]);
    const k = dot(x, z);
    x = norm([x[0] - k * z[0], x[1] - k * z[1], x[2] - k * z[2]]);
    const y = cross(z, x);
    return [x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2], o[0], o[1], o[2]];
  }

  // IfcLocalPlacement chain -> world transform
  placement(ref) {
    if (!ref) return IDENTITY;
    const id = ref instanceof Ref ? ref.id : ref;
    if (this.placementCache.has(id)) return this.placementCache.get(id);
    const e = this.m.get(id);
    let t = IDENTITY;
    if (e && e.type === 'IFCLOCALPLACEMENT') {
      this.placementCache.set(id, IDENTITY); // guard against cycles
      t = mul(e.args[0] ? this.placement(e.args[0]) : IDENTITY, this.axis(e.args[1]));
    }
    this.placementCache.set(id, t);
    return t;
  }

  // IfcCartesianTransformationOperator2D/3D (+ non-uniform)
  operator(ref) {
    const e = ref ? this.m.get(ref) : null;
    if (!e) return IDENTITY;
    const is3 = e.type.includes('3D');
    let x = norm(this.dir(e.args[0], [1, 0, 0]));
    let z = is3 ? (e.args[4] ? norm(this.dir(e.args[4], [0, 0, 1])) : null) : [0, 0, 1];
    let y = e.args[1] ? norm(this.dir(e.args[1], [0, 1, 0])) : null;
    if (!z) z = y ? norm(cross(x, y)) : [0, 0, 1];
    if (Math.abs(dot(x, z)) > 0.99) x = [1, 0, 0];
    y = norm(cross(z, x));
    x = norm(cross(y, z));
    const o = this.pt(e.args[2]);
    const s = typeof e.args[3] === 'number' ? e.args[3] : 1;
    let s2 = s, s3 = s;
    if (e.type.includes('NONUNIFORM')) {
      if (typeof e.args[is3 ? 5 : 4] === 'number') s2 = e.args[is3 ? 5 : 4];
      if (is3 && typeof e.args[6] === 'number') s3 = e.args[6];
    }
    return [x[0] * s, x[1] * s, x[2] * s, y[0] * s2, y[1] * s2, y[2] * s2, z[0] * s3, z[1] * s3, z[2] * s3, o[0], o[1], o[2]];
  }

  // ---------- curves -> point lists ----------
  curve(ref) {
    const id = ref instanceof Ref ? ref.id : ref;
    if (this.curveCache.has(id)) return this.curveCache.get(id);
    const pts = this._curve(id);
    this.curveCache.set(id, pts);
    return pts;
  }

  _curve(id) {
    const e = this.m.get(id);
    if (!e) return [];
    switch (e.type) {
      case 'IFCPOLYLINE': return (e.args[0] || []).map((p) => this.pt(p));
      case 'IFCCOMPOSITECURVE': case 'IFCCOMPOSITECURVEONSURFACE': {
        const out = [];
        for (const sref of e.args[0] || []) {
          const s = this.m.get(sref);
          if (!s) continue;
          let p = this.curve(s.args[2]).slice();
          if (s.args[1] instanceof Enum && s.args[1].value === 'F') p.reverse();
          if (out.length && p.length && near(out[out.length - 1], p[0])) p = p.slice(1);
          out.push(...p);
        }
        return out;
      }
      case 'IFCTRIMMEDCURVE': return this.trimmed(e);
      case 'IFCINDEXEDPOLYCURVE': return this.indexedPolyCurve(e);
      case 'IFCCIRCLE': case 'IFCELLIPSE': {
        const m = this.axis(e.args[0]);
        const r1 = e.args[1], r2 = e.type === 'IFCELLIPSE' ? e.args[2] : r1;
        const out = [];
        for (let a = 0; a <= Math.PI * 2 + 1e-9; a += SEG) out.push(apply(m, [r1 * Math.cos(a), r2 * Math.sin(a), 0]));
        return out;
      }
      default: return [];
    }
  }

  trimmed(e) {
    const basis = this.m.get(e.args[0]);
    if (!basis) return [];
    const sense = !(e.args[3] instanceof Enum && e.args[3].value === 'F');
    const pickPoint = (trim) => (trim || []).find((t) => t instanceof Ref);
    const pickParam = (trim) => (trim || []).find((t) => t instanceof Typed);
    if (basis.type === 'IFCLINE') {
      const p0 = this.pt(basis.args[0]);
      const vec = this.m.get(basis.args[1]);
      const d = vec ? this.dir(vec.args[0], [1, 0, 0]) : [1, 0, 0];
      const mag = vec && typeof vec.args[1] === 'number' ? vec.args[1] : 1;
      const at = (trim) => {
        const r = pickPoint(trim);
        if (r) return this.pt(r);
        const t = pickParam(trim);
        const v = t ? t.value : 0;
        return [p0[0] + d[0] * mag * v, p0[1] + d[1] * mag * v, p0[2] + d[2] * mag * v];
      };
      return [at(e.args[1]), at(e.args[2])];
    }
    if (basis.type === 'IFCCIRCLE' || basis.type === 'IFCELLIPSE') {
      const m = this.axis(basis.args[0]);
      const r1 = basis.args[1], r2 = basis.type === 'IFCELLIPSE' ? basis.args[2] : r1;
      const angle = (trim) => {
        const r = pickPoint(trim);
        if (r) {
          const p = this.pt(r);
          const d = [p[0] - m[9], p[1] - m[10], p[2] - m[11]];
          return Math.atan2(dot(d, [m[3], m[4], m[5]]) / r2, dot(d, [m[0], m[1], m[2]]) / r1);
        }
        const t = pickParam(trim);
        return t ? t.value * this.m.angleToRad : 0;
      };
      const a1 = angle(e.args[1]);
      let a2 = angle(e.args[2]);
      if (sense) { while (a2 <= a1 + 1e-9) a2 += Math.PI * 2; } else { while (a2 >= a1 - 1e-9) a2 -= Math.PI * 2; }
      const n = Math.max(2, Math.ceil(Math.abs(a2 - a1) / SEG));
      const out = [];
      for (let i = 0; i <= n; i++) {
        const a = a1 + (a2 - a1) * (i / n);
        out.push(apply(m, [r1 * Math.cos(a), r2 * Math.sin(a), 0]));
      }
      return out;
    }
    return this.curve(basis.id);
  }

  indexedPolyCurve(e) {
    const list = this.m.get(e.args[0]);
    if (!list) return [];
    const P = (list.args[0] || []).map((c) => [c[0] || 0, c[1] || 0, c[2] || 0]);
    const segs = e.args[1];
    if (!segs) return P.slice();
    const out = [];
    const push = (p) => { if (!out.length || !near(out[out.length - 1], p)) out.push(p); };
    for (const s of segs) {
      if (!(s instanceof Typed)) continue;
      const idx = (s.value || []).map((i) => P[i - 1]).filter(Boolean);
      if (s.type === 'IFCARCINDEX' && idx.length === 3) arc3(idx[0], idx[1], idx[2]).forEach(push);
      else idx.forEach(push);
    }
    return out;
  }

  // ---------- profiles -> { loops: [[x,y,0]...], open: [...] } ----------
  profile(ref) {
    const e = this.m.get(ref);
    if (!e) return { loops: [] };
    const rect = (w, h, place) => {
      const m = this.axis(place);
      return [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map((p) => apply(m, p));
    };
    const circ = (r, place) => {
      const m = this.axis(place);
      const out = [];
      for (let a = 0; a < Math.PI * 2 - 1e-9; a += SEG) out.push(apply(m, [r * Math.cos(a), r * Math.sin(a)]));
      return out;
    };
    switch (e.type) {
      case 'IFCRECTANGLEPROFILEDEF': case 'IFCROUNDEDRECTANGLEPROFILEDEF':
        return { loops: [rect(e.args[3], e.args[4], e.args[2])] };
      case 'IFCRECTANGLEHOLLOWPROFILEDEF': {
        const t = e.args[5] || 0;
        return { loops: [rect(e.args[3], e.args[4], e.args[2]), rect(e.args[3] - 2 * t, e.args[4] - 2 * t, e.args[2])] };
      }
      case 'IFCCIRCLEPROFILEDEF': return { loops: [circ(e.args[3], e.args[2])] };
      case 'IFCCIRCLEHOLLOWPROFILEDEF': return { loops: [circ(e.args[3], e.args[2]), circ(e.args[3] - (e.args[4] || 0), e.args[2])] };
      case 'IFCELLIPSEPROFILEDEF': {
        const m = this.axis(e.args[2]); const out = [];
        for (let a = 0; a < Math.PI * 2 - 1e-9; a += SEG) out.push(apply(m, [e.args[3] * Math.cos(a), e.args[4] * Math.sin(a)]));
        return { loops: [out] };
      }
      case 'IFCISHAPEPROFILEDEF': case 'IFCASYMMETRICISHAPEPROFILEDEF':
        return { loops: [rect(e.args[3], e.args[4], e.args[2])] };
      case 'IFCLSHAPEPROFILEDEF': case 'IFCUSHAPEPROFILEDEF': case 'IFCTSHAPEPROFILEDEF':
      case 'IFCCSHAPEPROFILEDEF': case 'IFCZSHAPEPROFILEDEF':
        return { loops: [rect(e.args[4] || e.args[3], e.args[3], e.args[2])] };
      case 'IFCARBITRARYCLOSEDPROFILEDEF':
        return { loops: [closeLoop(this.curve(e.args[2]))] };
      case 'IFCARBITRARYPROFILEDEFWITHVOIDS':
        return { loops: [closeLoop(this.curve(e.args[2])), ...(e.args[3] || []).map((c) => closeLoop(this.curve(c)))] };
      case 'IFCARBITRARYOPENPROFILEDEF': case 'IFCCENTERLINEPROFILEDEF':
        return { loops: [], open: this.curve(e.args[2]) };
      case 'IFCCOMPOSITEPROFILEDEF': {
        const loops = [];
        for (const p of e.args[2] || []) loops.push(...this.profile(p).loops);
        return { loops };
      }
      case 'IFCDERIVEDPROFILEDEF': {
        const parent = this.profile(e.args[2]);
        const t = this.operator(e.args[3]);
        return { loops: parent.loops.map((l) => l.map((p) => apply(t, p))), open: parent.open && parent.open.map((p) => apply(t, p)) };
      }
      default: return { loops: [] };
    }
  }

  // ---------- representation items -> faces ----------
  // A face is an array of loops; a loop is an array of [x,y,z] world points.
  item(ref, m, out) {
    const e = this.m.get(ref);
    if (!e) return;
    switch (e.type) {
      case 'IFCEXTRUDEDAREASOLID': case 'IFCEXTRUDEDAREASOLIDTAPERED': {
        const pm = mul(m, this.axis(e.args[1]));
        const d0 = this.dir(e.args[2], [0, 0, 1]);
        const depth = e.args[3] || 0;
        const d = [d0[0] * depth, d0[1] * depth, d0[2] * depth];
        const prof = this.profile(e.args[0]);
        const up = (p) => [p[0] + d[0], p[1] + d[1], (p[2] || 0) + d[2]];
        const sides = (loop, closed) => {
          const n = loop.length;
          for (let i = 0; i < (closed ? n : n - 1); i++) {
            const a = loop[i], b = loop[(i + 1) % n];
            out.push([[apply(pm, a), apply(pm, b), apply(pm, up(b)), apply(pm, up(a))]]);
          }
        };
        if (prof.loops.length) {
          out.push(prof.loops.map((l) => l.map((p) => apply(pm, p))));
          out.push(prof.loops.map((l) => l.map((p) => apply(pm, up(p)))));
          for (const l of prof.loops) sides(l, true);
        }
        if (prof.open && prof.open.length > 1) sides(prof.open, false);
        return;
      }
      case 'IFCSURFACEOFLINEAREXTRUSION': {
        const pm = mul(m, this.axis(e.args[1]));
        const d0 = this.dir(e.args[2], [0, 0, 1]);
        const depth = e.args[3] || 0;
        const prof = this.profile(e.args[0]);
        const pts = prof.open || prof.loops[0] || [];
        for (let i = 0; i < pts.length - 1; i++) {
          const a = pts[i], b = pts[i + 1];
          const up = (p) => [p[0] + d0[0] * depth, p[1] + d0[1] * depth, (p[2] || 0) + d0[2] * depth];
          out.push([[apply(pm, a), apply(pm, b), apply(pm, up(b)), apply(pm, up(a))]]);
        }
        return;
      }
      case 'IFCFACETEDBREP': case 'IFCFACETEDBREPWITHVOIDS': case 'IFCMANIFOLDSOLIDBREP': case 'IFCADVANCEDBREP':
        this.shell(e.args[0], m, out); return;
      case 'IFCCLOSEDSHELL': case 'IFCOPENSHELL': case 'IFCCONNECTEDFACESET':
        this.shell(e.id, m, out); return;
      case 'IFCFACEBASEDSURFACEMODEL':
        for (const s of e.args[0] || []) this.shell(s, m, out); return;
      case 'IFCSHELLBASEDSURFACEMODEL':
        for (const s of e.args[0] || []) this.shell(s, m, out); return;
      case 'IFCPOLYGONALFACESET': {
        const P = this.pointList(e.args[0], m, e.args[3]);
        for (const fref of e.args[2] || []) {
          const f = this.m.get(fref);
          if (!f) continue;
          const loops = [(f.args[0] || []).map((i) => P[i - 1]).filter(Boolean)];
          if (f.type === 'IFCINDEXEDPOLYGONALFACEWITHVOIDS') for (const inner of f.args[1] || []) loops.push(inner.map((i) => P[i - 1]).filter(Boolean));
          if (loops[0].length >= 3) out.push(loops);
        }
        return;
      }
      case 'IFCTRIANGULATEDFACESET': case 'IFCTRIANGULATEDIRREGULARNETWORK': {
        const P = this.pointList(e.args[0], m, e.args[4]);
        for (const t of e.args[3] || []) {
          const tri = t.map((i) => P[i - 1]).filter(Boolean);
          if (tri.length === 3) out.push([tri]);
        }
        return;
      }
      case 'IFCMAPPEDITEM': {
        const src = this.m.get(e.args[0]);
        if (!src) return;
        // read each shared representation (a window type, say) once, then place copies of it
        let local = this.mapCache.get(src.id);
        if (!local) {
          local = [];
          const rep = this.m.get(src.args[1]);
          for (const it of (rep && rep.args[3]) || []) this.item(it, IDENTITY, local);
          this.mapCache.set(src.id, local);
        }
        const mm = mul(m, mul(this.operator(e.args[1]), this.axis(src.args[0])));
        for (const face of local) out.push(face.map((loop) => loop.map((p) => apply(mm, p))));
        return;
      }
      case 'IFCBOOLEANRESULT': case 'IFCBOOLEANCLIPPINGRESULT': {
        this.item(e.args[1], m, out);
        if (e.args[0] instanceof Enum && e.args[0].value === 'UNION') this.item(e.args[2], m, out);
        return;
      }
      default: return;
    }
  }

  pointList(ref, m, pnIndex) {
    const l = this.m.get(ref);
    if (!l) return [];
    let P = (l.args[0] || []).map((c) => apply(m, [c[0] || 0, c[1] || 0, c[2] || 0]));
    if (Array.isArray(pnIndex) && pnIndex.length) P = pnIndex.map((i) => P[i - 1]);
    return P;
  }

  shell(ref, m, out) {
    const s = this.m.get(ref);
    if (!s) return;
    for (const fref of s.args[0] || []) {
      const f = this.m.get(fref);
      if (!f) continue;
      const loops = [];
      for (const bref of f.args[0] || []) {
        const b = this.m.get(bref);
        if (!b) continue;
        const loop = this.m.get(b.args[0]);
        if (loop && loop.type === 'IFCPOLYLOOP') loops.push((loop.args[0] || []).map((p) => apply(m, this.pt(p))));
      }
      if (loops.length && loops[0].length >= 3) out.push(loops);
    }
  }

  // Body faces of a product, in world coordinates.
  productFaces(e) {
    const shape = this.m.get(e.args[6]);
    if (!shape) return [];
    const reps = (shape.args[2] || []).map((r) => this.m.get(r)).filter(Boolean);
    const skip = /^(axis|footprint|plan|box|annotation|profile|clearance|surface|reference|lighting)/i;
    let chosen = reps.filter((r) => /^body$/i.test(r.args[1] || ''));
    if (!chosen.length) chosen = reps.filter((r) => !skip.test(r.args[1] || '') && !/curve|annotation|boundingbox/i.test(r.args[2] || ''));
    const m = this.placement(e.args[5]);
    const out = [];
    for (const r of chosen) for (const it of r.args[3] || []) this.item(it, m, out);
    return out;
  }

  // 2D curves from a 'Plan' / 'FootPrint' / 'Annotation' representation (e.g. door swings)
  planCurves(e) {
    const shape = this.m.get(e.args[6]);
    if (!shape) return [];
    const m = this.placement(e.args[5]);
    const out = [];
    const walk = (ref, mm) => {
      const it = this.m.get(ref);
      if (!it) return;
      if (it.type === 'IFCGEOMETRICCURVESET' || it.type === 'IFCGEOMETRICSET') { for (const x of it.args[0] || []) walk(x, mm); return; }
      if (it.type === 'IFCMAPPEDITEM') {
        const src = this.m.get(it.args[0]);
        if (!src) return;
        const m2 = mul(mm, mul(this.operator(it.args[1]), this.axis(src.args[0])));
        const rep = this.m.get(src.args[1]);
        for (const x of (rep && rep.args[3]) || []) walk(x, m2);
        return;
      }
      const pts = this.curve(it.id);
      if (pts.length > 1) out.push(pts.map((p) => apply(mm, p)));
    };
    for (const rref of shape.args[2] || []) {
      const r = this.m.get(rref);
      if (r && /^(plan|footprint|annotation)/i.test(r.args[1] || '') && /curve|geometricset|annotation|mapped/i.test(r.args[2] || '')) {
        for (const it of r.args[3] || []) walk(it, m);
      }
    }
    return out;
  }
}

// ---------- helpers ----------
function near(a, b) { return Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9 && Math.abs((a[2] || 0) - (b[2] || 0)) < 1e-9; }
function closeLoop(pts) { return pts.length > 1 && near(pts[0], pts[pts.length - 1]) ? pts.slice(0, -1) : pts; }

function arc3(p1, p2, p3) {
  const ax = p1[0], ay = p1[1], bx = p2[0], by = p2[1], cx = p3[0], cy = p3[1];
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-12) return [p1, p3];
  const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
  const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
  const r = Math.hypot(ax - ux, ay - uy);
  const a1 = Math.atan2(ay - uy, ax - ux), am = Math.atan2(by - uy, bx - ux);
  let a3 = Math.atan2(cy - uy, cx - ux);
  const norm2 = (a) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const ccw = norm2(am - a1) < norm2(a3 - a1);
  let sweep = ccw ? norm2(a3 - a1) : -norm2(a1 - a3);
  const n = Math.max(2, Math.ceil(Math.abs(sweep) / SEG));
  const out = [];
  for (let i = 0; i <= n; i++) { const a = a1 + sweep * (i / n); out.push([ux + r * Math.cos(a), uy + r * Math.sin(a), p1[2] || 0]); }
  return out;
}

// Newell normal of a loop
export function faceNormal(loop) {
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length];
    x += (a[1] - b[1]) * (a[2] + b[2]);
    y += (a[2] - b[2]) * (a[0] + b[0]);
    z += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const l = Math.hypot(x, y, z);
  return l ? [x / l, y / l, z / l] : [0, 0, 0];
}

// Intersect a planar face with the horizontal plane z = h. Returns 2D segments [x1,y1,x2,y2].
export function sliceFace(face, h, out) {
  const pts = [];
  for (const loop of face) {
    const n = loop.length;
    for (let i = 0; i < n; i++) {
      const a = loop[i], b = loop[(i + 1) % n];
      const da = a[2] - h, db = b[2] - h;
      if ((da < 0 && db >= 0) || (da >= 0 && db < 0)) {
        const t = da / (da - db);
        pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
  }
  if (pts.length < 2) return;
  const nrm = faceNormal(face[0]);
  let dx = nrm[1], dy = -nrm[0];
  if (Math.hypot(dx, dy) < 1e-9) return; // horizontal face
  pts.sort((p, q) => (p[0] * dx + p[1] * dy) - (q[0] * dx + q[1] * dy));
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const p = pts[i], q = pts[i + 1];
    if (Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) > 1e-9) out.push([p[0], p[1], q[0], q[1]]);
  }
}

// Join segments into closed loops (and leftover open polylines).
export function chain(segs, tol) {
  const key = (x, y) => `${Math.round(x / tol)},${Math.round(y / tol)}`;
  const adj = new Map();
  const used = new Uint8Array(segs.length);
  segs.forEach((s, i) => {
    for (const k of [key(s[0], s[1]), key(s[2], s[3])]) {
      let l = adj.get(k); if (!l) adj.set(k, (l = [])); l.push(i);
    }
  });
  const loops = [], open = [];
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const s = segs[i];
    const path = [[s[0], s[1]], [s[2], s[3]]];
    const startKey = key(s[0], s[1]);
    let closed = false;
    for (let guard = 0; guard < segs.length; guard++) {
      const last = path[path.length - 1];
      const k = key(last[0], last[1]);
      if (k === startKey && path.length > 3) { closed = true; path.pop(); break; }
      const next = (adj.get(k) || []).find((j) => !used[j]);
      if (next == null) break;
      used[next] = 1;
      const t = segs[next];
      path.push(key(t[0], t[1]) === k ? [t[2], t[3]] : [t[0], t[1]]);
    }
    (closed ? loops : open).push(path);
  }
  return { loops, open };
}
