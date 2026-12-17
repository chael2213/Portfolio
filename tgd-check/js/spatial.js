// Checks that need the shape of the building rather than its properties: corridor widths,
// turning spaces, clear space beside doors, stair widths and headroom, ramps (TGD M and K),
// and escape routes, occupancy, exits and compartments (TGD B Volume 1).
// They work on the storey plans from plan.js (in metres) and the 3D faces kept from building them.

import { Grid, edt, chebyshev, geodesic, components, hull, polyArea, bboxOf } from './raster.js';
import { faceNormal } from './geometry.js';
import { doorWidth, isExternal, fireMinutes, PURPOSE_GROUPS } from './rules.js';
export { PURPOSE_GROUPS };

const PASS = 'pass', FAIL = 'fail', WARN = 'warn', SKIP = 'skip';
const mm = (m) => Math.round(m * 1000);
const ctxOf = (ctx) => ({ exclusions: {}, external: {}, stairCategory: {}, ...(ctx || {}) });
const reOr = (src, fallback) => { try { return new RegExp(src, 'i'); } catch { return fallback; } };

// ---------------- TGD B tables ----------------

// Table 2, occupancy load factor (m² per person), matched on room names. 0 = circulation and
// ancillary rooms that add nobody; null = depends on the number of seats.
export const LOAD_FACTORS = [
  [/stair|corridor|circulation|lobby|landing|passage|hallway|lift|elevator|shaft|riser|duct|plant|wc\b|w\.c|toilet|shower|changing|clean|janitor|\bcupboard|hot press|void/i, 0, 'Circulation or ancillary room'],
  [/auditor|lecture|theatre|cinema|tiered/i, null, 'Seating: number of seats'],
  [/bar\b|lounge|dance|arcade/i, 0.5, 'Bar, lounge or dance area'],
  [/meeting|conference|board ?room|committee|staff ?room|canteen|dining|restaurant|caf[eé]/i, 1.0, 'Restaurant, dining, meeting or staff room'],
  [/studio/i, 1.4, 'Studio'],
  [/exhibition/i, 1.5, 'Exhibition area'],
  [/class|seminar|day ?room|training/i, 2.0, 'Classroom or day centre room'],
  [/\bshop|retail|sales|reception|waiting/i, 4.0, 'Shop or reception area'],
  [/open.?plan|workshop|production|factory|museum|gallery|sports|gym/i, 5.0, 'Open-plan office, workshop, gallery or gym'],
  [/office|library|kitchen|study\b|edp|labor|lab\b/i, 7.0, 'Office, library or kitchen'],
  [/bed ?room|bedsit/i, 8.0, 'Bedroom'],
  [/billiard|snooker|bowling/i, 10, 'Billiards or bowling'],
  [/store|storage|stock|archive|warehouse|car ?park|garage/i, 30, 'Storage or car park'],
];

// Table 5: the most people an exit of a given width can serve (widths under 1050 mm are not interpolated)
export function exitCapacity(widthMm) {
  if (widthMm > 1050) return Math.floor(widthMm / 5) > 220 ? Math.floor(widthMm / 5) : 220;
  if (widthMm >= 1050) return 220;
  if (widthMm >= 950) return 150;
  if (widthMm >= 850) return 100;
  if (widthMm >= 800) return 60;
  return 0;
}

// TGD M Table 2: steepest ramp gradient (as 1:n) for a given going, interpolating between 2, 5 and 10 m
export function rampLimit(goingM) {
  if (goingM <= 2) return 12;
  if (goingM <= 5) return 12 + ((goingM - 2) / 3) * 3;
  if (goingM <= 10) return 15 + ((goingM - 5) / 5) * 5;
  return null;
}

// ---------------- shared ----------------

export function storeyRaster(p, res, maxCells, { spaces = true } = {}) {
  const [bx0, by0, bx1, by1] = p.bbox;
  const g = new Grid(bx0 - 1, by0 - 1, bx1 + 1, by1 + 1, res, maxCells);
  const wall = new Uint8Array(g.n);
  for (const w of p.poche) g.fill(wall, w.loops, 1);
  // curtain walls and glazing panels are drawn as lines; they enclose rooms too
  for (const L of p.lines) if (L.kind === 'window' || (L.kind === 'other' && /CURTAINWALL|PLATE|MEMBER/.test(L.cls || ''))) for (const sg of L.segs) g.line(wall, sg[0], sg[1], sg[2], sg[3], 1);
  const door = new Int32Array(g.n).fill(-1);
  p.doorOps.forEach((d, k) => g.fill(door, d.loops, k));
  if (!spaces) { for (let i = 0; i < g.n; i++) if (door[i] >= 0) wall[i] = 0; return { g, wall, door }; }
  // inside the building: everything the outside cannot reach with the doors shut
  const outside = new Uint8Array(g.n);
  const stack = [];
  for (let c = 0; c < g.w; c++) { stack.push(c, (g.h - 1) * g.w + c); }
  for (let r = 0; r < g.h; r++) { stack.push(r * g.w, r * g.w + g.w - 1); }
  while (stack.length) {
    const i = stack.pop();
    if (outside[i] || wall[i] || door[i] >= 0) continue;
    outside[i] = 1;
    const c = i % g.w;
    if (c > 0) stack.push(i - 1);
    if (c < g.w - 1) stack.push(i + 1);
    if (i >= g.w) stack.push(i - g.w);
    if (i + g.w < g.n) stack.push(i + g.w);
  }
  for (let i = 0; i < g.n; i++) if (door[i] >= 0) wall[i] = 0;
  const space = new Int32Array(g.n).fill(-1);
  p.spaces.forEach((s, k) => g.fill(space, s.loops, k));
  // walkable: rooms, door openings, and gaps in walls between rooms (open archways)
  const notSpace = new Uint8Array(g.n);
  for (let i = 0; i < g.n; i++) notSpace[i] = space[i] >= 0 ? 0 : 1;
  const toSpace = edt(notSpace.map((v) => 1 - v), g.w, g.h);
  const reach = 0.3 / g.res;
  const free = new Uint8Array(g.n);
  for (let i = 0; i < g.n; i++) free[i] = !wall[i] && (space[i] >= 0 || door[i] >= 0 || !outside[i] || toSpace[i] <= reach) ? 1 : 0;
  // which rooms each door opening opens into
  const adj = p.doorOps.map(() => new Set());
  const offs = [1, -1, g.w, -g.w, 2, -2, 2 * g.w, -2 * g.w];
  for (let i = 0; i < g.n; i++) {
    const k = door[i];
    if (k < 0) continue;
    for (const o of offs) { const j = i + o; if (j >= 0 && j < g.n && door[j] < 0 && space[j] >= 0) adj[k].add(space[j]); }
  }
  return { g, wall, door, space, free, adj };
}

const loopArea = (loops) => Math.abs(loops.reduce((a, l) => a + polyArea(l), 0));
const nameOfSpace = (s) => `${s.name || ''} ${s.number || ''}`.trim();

// ---------------- TGD M: corridors ----------------

// Narrowest clear width of a room shape: the widest disc-swept width with no pinch points
function corridorWidth(space, walls) {
  const res = 0.05;
  const [x0, y0, x1, y1] = bboxOf(space.loops);
  const g = new Grid(x0 - 0.2, y0 - 0.2, x1 + 0.2, y1 + 0.2, res, 3e6);
  const inside = new Uint8Array(g.n);
  g.fill(inside, space.loops, 1);
  for (const w of walls) {
    const b = bboxOf(w.loops);
    if (b[2] < x0 - 0.3 || b[0] > x1 + 0.3 || b[3] < y0 - 0.3 || b[1] > y1 + 0.3) continue;
    g.fill(inside, w.loops, 0);
  }
  const blocked = new Uint8Array(g.n);
  let cells = 0;
  for (let i = 0; i < g.n; i++) { blocked[i] = inside[i] ? 0 : 1; cells += inside[i]; }
  if (cells < 40) return null;
  const D = edt(blocked, g.w, g.h);
  const pinch = (W) => {
    const r = W / 2 / g.res;
    const centres = new Uint8Array(g.n);
    let any = 0;
    for (let i = 0; i < g.n; i++) if (D[i] >= r + 0.5) { centres[i] = 1; any = 1; }
    if (!any) return { at: null, all: true };
    const notC = new Uint8Array(g.n);
    for (let i = 0; i < g.n; i++) notC[i] = centres[i] ? 1 : 0;
    const toC = edt(notC, g.w, g.h);
    let worst = null, wd = -1;
    for (let i = 0; i < g.n; i++) {
      if (!inside[i] || toC[i] <= r + 0.5) continue;
      if (D[i] > 0.32 * r + 1 && D[i] > wd) { wd = D[i]; worst = i; }
    }
    return worst == null ? null : { at: [g.cx(worst), g.cy(worst)] };
  };
  // binary search the largest width that sweeps the whole room
  let lo = 0.3, hi = 4.0;
  if (pinch(lo)) return { width: null, at: null };
  if (!pinch(hi)) return { width: hi, at: null, wide: true };
  let at = null;
  while (hi - lo > 0.02) {
    const mid = (lo + hi) / 2;
    const p = pinch(mid);
    if (p) { hi = mid; at = p.at; } else lo = mid;
  }
  // cell centres sit half a cell in from each wall, so add one cell back
  return { width: lo + g.res, at, area: cells * g.res * g.res };
}

export function checkCorridors(plans, s, ctx, out) {
  const c = ctxOf(ctx);
  const re = reOr(s.corridorPattern, /corridor/i);
  const req = s.corridorMin / 1000;
  const dwelling = s.buildingType === 'dwelling';
  for (const p of plans.storeys) {
    for (const sp of p.spaces) {
      const nm = nameOfSpace(sp);
      if (!re.test(nm)) continue;
      const base = { guid: sp.guid, name: sp.name || sp.number, tag: sp.number, storey: p.name, kind: 'room', doc: 'M',
        clause: dwelling ? 'TGD M 3.3.2.1' : 'TGD M 1.3.3.3', partial: 'Measured between walls on the plan cut. Furniture, radiators and other obstructions are not included.' };
      if (c.exclusions[sp.guid] != null) { out.push({ ...base, check: 'Corridor width', status: SKIP, value: '—', required: '—', note: `Excluded: ${c.exclusions[sp.guid] || 'no reason given'}`, excludedBy: 'user' }); continue; }
      const r = corridorWidth(sp, p.poche);
      if (!r) continue;
      if (r.width == null) { out.push({ ...base, check: 'Corridor width', status: WARN, value: 'under 300 mm', required: `≥ ${s.corridorMin} mm`, note: 'Part of this room is very narrow on the plan. Check the room boundary in the model.' }); continue; }
      const w = mm(r.width);
      const status = w >= s.corridorMin ? PASS : (w >= s.corridorMin - 25 ? WARN : FAIL);
      out.push({ ...base, check: 'Corridor width', status, value: r.wide ? `over ${w} mm` : `${w} mm`, required: `≥ ${s.corridorMin} mm`, estimated: true,
        at: r.at, note: status === PASS ? 'Narrowest clear width between walls.' : status === WARN ? 'Within 25 mm of the minimum, which is closer than this measurement can tell. Check the dimension on the drawing.' : 'Narrowest point marked on the plan.' });
      if (!dwelling && r.width < 1.8 && r.area && r.area / (r.width * r.width) > 4) {
        const len = r.area / Math.max(r.width, req);
        if (len > 20) out.push({ ...base, check: 'Passing places', status: WARN, value: `about ${Math.round(len)} m long`, required: '1800 × 1800 mm every 20 m',
          note: 'Corridors under 1800 mm wide need passing places at most 20 m apart, at junctions and at corridor ends. Check the plan.' });
      }
    }
  }
}

// ---------------- TGD M: turning space in accessible WCs ----------------

function largestSquare(space, walls, fixtures) {
  // work in the room's own direction (its longest edge)
  const big = space.loops.reduce((a, l) => (Math.abs(polyArea(l)) > Math.abs(polyArea(a)) ? l : a), space.loops[0]);
  let best = 0, ang = 0;
  for (let k = 0; k < big.length; k++) {
    const a = big[k], b = big[(k + 1) % big.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L > best) { best = L; ang = Math.atan2(b[1] - a[1], b[0] - a[0]); }
  }
  const cs = Math.cos(-ang), sn = Math.sin(-ang);
  const [ox, oy] = big[0];
  const tf = (p) => [(p[0] - ox) * cs - (p[1] - oy) * sn, (p[0] - ox) * sn + (p[1] - oy) * cs];
  const rl = space.loops.map((l) => l.map(tf));
  const [x0, y0, x1, y1] = bboxOf(rl);
  const g = new Grid(x0 - 0.1, y0 - 0.1, x1 + 0.1, y1 + 0.1, 0.025, 2e6);
  const inside = new Uint8Array(g.n);
  g.fill(inside, rl, 1);
  const wb = bboxOf(space.loops);
  const near = (b) => !(b[2] < wb[0] - 0.3 || b[0] > wb[2] + 0.3 || b[3] < wb[1] - 0.3 || b[1] > wb[3] + 0.3);
  for (const w of walls) if (near(bboxOf(w.loops))) g.fill(inside, w.loops.map((l) => l.map(tf)), 0);
  const found = [];
  for (const f of fixtures) {
    if (!near(bboxOf([f.hull]))) continue;
    const before = inside.reduce((a, v) => a + v, 0);
    g.fill(inside, [f.hull.map(tf)], 0);
    if (inside.reduce((a, v) => a + v, 0) < before) found.push(f.name);
  }
  const blocked = new Uint8Array(g.n);
  for (let i = 0; i < g.n; i++) blocked[i] = inside[i] ? 0 : 1;
  const d = chebyshev(blocked, g.w, g.h);
  let m = 0;
  for (let i = 0; i < g.n; i++) if (d[i] > m) m = d[i];
  return { side: Math.max(0, (2 * m - 1) * g.res), fixtures: found };
}

export function checkTurning(plans, s, ctx, out) {
  if (s.buildingType === 'dwelling') return;
  const c = ctxOf(ctx);
  const re = reOr(s.wcPattern, /accessible wc/i);
  let total = 0;
  for (const p of plans.storeys) for (const sp of p.spaces) total += loopArea(sp.loops);
  const side = s.turningSize === 'auto' ? (total > 0 && total <= 200 ? 1500 : 1800) : Number(s.turningSize);
  for (const p of plans.storeys) {
    for (const sp of p.spaces) {
      if (!re.test(sp.name || '') && !re.test(sp.number || '')) continue;
      const base = { guid: sp.guid, name: sp.name || sp.number, tag: sp.number, storey: p.name, kind: 'room', doc: 'M', clause: side >= 1800 ? 'TGD M 1.4.3' : 'TGD M 1.4.3.1',
        check: 'Turning space', partial: 'Checks walls and the sanitary fittings in the model. Grab rails, heaters and the door swing are not included.' };
      if (c.exclusions[sp.guid] != null) continue;
      const r = largestSquare(sp, p.poche, p.fixtures);
      const got = mm(r.side);
      const why = s.turningSize === 'auto' ? (side === 1500 ? ` The building’s rooms total ${Math.round(total)} m², so the 1500 mm space for buildings of 200 m² or less applies.` : '') : '';
      const req = `${side} × ${side} mm`;
      if (!r.fixtures.length) {
        out.push({ ...base, status: WARN, value: `${got} × ${got} mm`, required: req, estimated: true,
          note: `No WC, basin or other sanitary fittings were found in this room, so only the walls were considered. Model the fittings, or check the layout on the drawing.${why}` });
        continue;
      }
      const status = got >= side ? PASS : (got >= side - 25 ? WARN : FAIL);
      out.push({ ...base, status, value: `${got} × ${got} mm`, required: req, estimated: true,
        note: `Largest clear square clear of walls and ${r.fixtures.length} ${r.fixtures.length === 1 ? 'fitting' : 'fittings'}.${why}` });
    }
  }
}

// ---------------- TGD M: clear space beside the leading edge of doors ----------------

// Find each leaf in a door's plan swing: hinge, closed leading edge and the side it opens to
export function leavesOf(segs) {
  const leaves = [];
  const pts = [];
  for (const s of segs) { pts.push([s[0], s[1]], [s[2], s[3]]); }
  for (const s of segs) {
    const len = Math.hypot(s[2] - s[0], s[3] - s[1]);
    if (len < 0.45 || len > 1.6) continue;
    let bestEnd = null, bestCount = 0, bestArc = null;
    for (const end of [0, 1]) {
      const H = end ? [s[2], s[3]] : [s[0], s[1]], T = end ? [s[0], s[1]] : [s[2], s[3]];
      const arc = pts.filter((q) => Math.abs(Math.hypot(q[0] - H[0], q[1] - H[1]) - len) < 0.02 * len + 0.01 && Math.hypot(q[0] - T[0], q[1] - T[1]) > 0.02);
      if (arc.length > bestCount) { bestCount = arc.length; bestEnd = [H, T]; bestArc = arc; }
    }
    if (!bestEnd || bestCount < 3) continue;
    const [H, T] = bestEnd;
    let L = null, ld = -1;
    for (const q of bestArc) { const d = Math.hypot(q[0] - T[0], q[1] - T[1]); if (d > ld) { ld = d; L = q; } }
    const u = [(L[0] - H[0]) / len, (L[1] - H[1]) / len];
    const t = [T[0] - H[0], T[1] - H[1]];
    const along = t[0] * u[0] + t[1] * u[1];
    const nx = t[0] - along * u[0], ny = t[1] - along * u[1];
    const nl = Math.hypot(nx, ny);
    if (nl < 0.5 * len) continue; // not a quarter swing
    if (leaves.some((l) => Math.hypot(l.H[0] - H[0], l.H[1] - H[1]) < 0.05)) continue;
    leaves.push({ H, L, u, n: [nx / nl, ny / nl], width: len });
  }
  return leaves;
}

export function checkLeadingEdge(model, plans, s, ctx, out, doorsByGuid) {
  if (s.buildingType === 'dwelling') return;
  const c = ctxOf(ctx);
  const exclude = reOr(s.doorExcludePattern, null);
  const need = s.nibMin / 1000;
  for (const p of plans.storeys) {
    const swings = p.lines.filter((L) => L.kind === 'swing');
    if (!swings.length) continue;
    const R = storeyRaster(p, 0.03, 5e6, { spaces: false });
    const { g, wall, door } = R;
    const opOf = new Map(p.doorOps.map((d, k) => [d.guid, k]));
    for (const L of swings) {
      const d = doorsByGuid.get(L.guid);
      if (!d) continue;
      const name = d.args[2] || '';
      if (c.exclusions[L.guid] != null || (exclude && exclude.test(name))) continue;
      if (isExternal(model, d) && c.external[L.guid] !== false) continue; // approach side of external doors is outside the model
      const leaves = leavesOf(L.segs);
      if (!leaves.length) continue;
      const own = opOf.get(L.guid);
      let worst = Infinity, at = null;
      for (const lf of leaves) {
        // step out through the opening to the face of the wall on the pull side
        let t0 = null;
        for (let t = 0; t <= 0.8; t += g.res / 2) {
          const i = g.at(lf.L[0] - lf.u[0] * 0.03 + lf.n[0] * t, lf.L[1] - lf.u[1] * 0.03 + lf.n[1] * t);
          if (i < 0) break;
          if (!wall[i] && door[i] !== own) { t0 = t; break; }
        }
        if (t0 == null) continue;
        let clear = need + 0.05;
        for (let a = 0; a <= need + 0.05; a += g.res / 2) {
          let hit = false;
          for (let b = t0 + 0.05; b <= t0 + 0.45; b += g.res / 2) {
            const i = g.at(lf.L[0] + lf.u[0] * a + lf.n[0] * b, lf.L[1] + lf.u[1] * a + lf.n[1] * b);
            if (i >= 0 && wall[i]) { hit = true; break; }
          }
          if (hit) { clear = a; break; }
        }
        if (clear < worst) { worst = clear; at = lf.L; }
      }
      if (!isFinite(worst)) continue;
      const got = Math.min(mm(worst), s.nibMin);
      const base = { guid: L.guid, name: name || '(unnamed door)', tag: d.args[7] || '', storey: p.name, kind: 'door', doc: 'M', clause: 'TGD M 1.2.4.2, Diagram 10',
        check: 'Leading-edge space', required: `≥ ${s.nibMin} mm`, estimated: true, at,
        partial: 'Measured on the plan beside the leading edge, on the side the door opens towards. Power-operated doors do not need this space.' };
      if (worst >= need + 0.04 || got >= s.nibMin) { out.push({ ...base, status: PASS, value: `${s.nibMin} mm or more`, note: 'Clear of walls beside the leading edge on the pull side.' }); continue; }
      const status = got >= s.nibMin - 25 ? WARN : FAIL;
      out.push({ ...base, status, value: `${got} mm`, note: status === WARN ? 'Close to the minimum. Check the dimension on the drawing.' : 'A wall is closer than 300 mm to the leading edge on the pull side. Unless the door is power operated, move the door or the wall.' });
    }
  }
}

// ---------------- TGD K and M: stair widths, headroom, ramps ----------------

function rectDims(loop2) {
  // minimum-area bounding rectangle of a convex polygon (rotating calipers over its edges)
  const h = hull(loop2);
  if (h.length < 3) return null;
  let best = null;
  for (let k = 0; k < h.length; k++) {
    const a = h[k], b = h[(k + 1) % h.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-6) continue;
    const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of h) {
      const u = p[0] * ux + p[1] * uy, v = -p[0] * uy + p[1] * ux;
      if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
    }
    const A = (u1 - u0) * (v1 - v0);
    if (!best || A < best.A) best = { A, a: Math.min(u1 - u0, v1 - v0), b: Math.max(u1 - u0, v1 - v0) };
  }
  return best;
}

function pointInPoly(x, y, loop) {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const xi = loop[i][0], yi = loop[i][1], xj = loop[j][0], yj = loop[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Bucketed horizontal-ish faces that could be overhead, for vertical ray tests (model units)
function overheadIndex(model, keep, bucket) {
  const g = keep.geometry;
  const idx = new Map();
  const add = (owner, faces) => {
    for (const f of faces) {
      const loop = f[0];
      if (loop.length < 3) continue;
      const n = faceNormal(loop);
      if (Math.abs(n[2]) < 0.05) continue;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of loop) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
      const rec = { owner, loop, holes: f.slice(1), n, d: n[0] * loop[0][0] + n[1] * loop[0][1] + n[2] * loop[0][2] };
      for (let i = Math.floor(x0 / bucket); i <= Math.floor(x1 / bucket); i++) for (let j = Math.floor(y0 / bucket); j <= Math.floor(y1 / bucket); j++) {
        const k = `${i},${j}`; let l = idx.get(k); if (!l) idx.set(k, (l = [])); l.push(rec);
      }
    }
  };
  for (const e of model.ofType('IFCSLAB', 'IFCBEAM', 'IFCCOVERING', 'IFCROOF', 'IFCMEMBER', 'IFCPLATE', 'IFCDUCTSEGMENT', 'IFCFLOWSEGMENT')) {
    let faces = [];
    try { faces = g.productFaces(e); } catch { faces = []; }
    if (faces.length && faces.length < 20000) add(e.id, faces);
  }
  for (const it of keep.items) if (it.kind === 'stair') add(it.id, it.faces);
  // openings that cut slabs: a point inside one is not covered
  const holes = new Map();
  for (const [host, ops] of keep.openings) {
    for (const op of ops) {
      const pts = [];
      for (const f of op.faces) for (const p of f[0]) pts.push([p[0], p[1]]);
      const h = hull(pts);
      if (h.length >= 3) { let l = holes.get(host); if (!l) holes.set(host, (l = [])); l.push({ hull: h, z: op.z }); }
    }
  }
  return { idx, holes, bucket };
}

function overheadAt(O, x, y, zFrom, skip) {
  const list = O.idx.get(`${Math.floor(x / O.bucket)},${Math.floor(y / O.bucket)}`) || [];
  let best = Infinity;
  for (const r of list) {
    if (skip.has(r.owner)) continue;
    if (!pointInPoly(x, y, r.loop)) continue;
    if (r.holes.some((h) => pointInPoly(x, y, h))) continue;
    const z = (r.d - r.n[0] * x - r.n[1] * y) / r.n[2];
    if (z <= zFrom || z >= best) continue;
    const hs = O.holes.get(r.owner);
    if (hs && hs.some((h) => z >= h.z[0] - 1e-6 && z <= h.z[1] + 1e-6 && pointInPoly(x, y, h.hull))) continue;
    best = z;
  }
  return best;
}

export function checkStairSpace(model, keep, s, ctx, out) {
  const c = ctxOf(ctx);
  const toM = keep.toM;
  const unit = 1 / toM; // model units per metre
  const O = overheadIndex(model, keep, 1 * unit);
  const kids = new Map();
  for (const [part, whole] of model.parent) { let l = kids.get(whole); if (!l) kids.set(whole, (l = [])); l.push(part); }
  const facesOf = new Map(keep.items.filter((i) => i.kind === 'stair').map((i) => [i.id, i]));
  // the same elements checkStairs reports on
  const flights = model.ofType('IFCSTAIRFLIGHT');
  const withFlights = new Set(flights.map((f) => model.parent.get(f.id)).filter((x) => x != null));
  const items = [...flights, ...model.ofType('IFCSTAIR').filter((st) => !withFlights.has(st.id))];
  for (const el of items) {
    const parentId = model.parent.get(el.id);
    const parent = parentId != null ? model.get(parentId) : null;
    const stairGuid = parent && parent.type === 'IFCSTAIR' ? parent.args[0] : el.args[0];
    const guid = el.args[0];
    if (c.exclusions[guid] != null || c.exclusions[stairGuid] != null) continue;
    let faces = (facesOf.get(el.id) || {}).faces || [];
    const skip = new Set([el.id]);
    if (el.type === 'IFCSTAIR') for (const k of kids.get(el.id) || []) { skip.add(k); faces = faces.concat((facesOf.get(k) || {}).faces || []); }
    if (!faces.length && parent && parent.type === 'IFCSTAIR' && (facesOf.get(parent.id) || {}).faces) continue;
    if (!faces.length) continue;
    // treads: level faces facing up
    const level = new Map();
    for (const f of faces) {
      const n = faceNormal(f[0]);
      if (Math.abs(n[2]) < 0.95) continue;
      const pts = f[0];
      const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length * toM, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length * toM;
      const key = `${Math.round(cx * 20)},${Math.round(cy * 20)}`;
      const o = level.get(key);
      if (!o || pts[0][2] > o[0][0][2]) level.set(key, f);
    }
    const treads = [];
    for (const f of level.values()) {
      const pts = f[0].map((p) => [p[0] * toM, p[1] * toM]);
      const dims = rectDims(pts);
      if (!dims || dims.A < 0.03) continue;
      const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
      treads.push({ z: f[0][0][2] * toM, dims, cx, cy, landing: dims.a > 0.6 });
    }
    if (treads.length < 2) continue;
    const name = (parent && parent.args[2]) || el.args[2] || '(unnamed stair)';
    const base = { guid, stairGuid, name, tag: el.type === 'IFCSTAIRFLIGHT' ? 'Flight' : 'Whole stair', storey: model.storeyOf(el.id), kind: 'stair', estimated: true };
    const catKey = c.stairCategory[stairGuid] || s.stairCategory;
    // width: the long side of the steps
    const steps = treads.filter((t) => !t.landing && t.dims.a >= 0.15).map((t) => t.dims.b).sort((a, b) => a - b);
    if (steps.length) {
      const w = mm(steps[Math.floor(steps.length / 2)]);
      let need = null, clause = '', doc = 'K';
      if (catKey === 'private') { need = 800; clause = 'TGD K 1.1.10'; }
      else if (s.checkAmbulant) { need = s.stairWidthMin; clause = 'TGD M 1.3.4.3'; doc = 'M'; }
      if (need) {
        const status = w >= need ? PASS : (w >= need - 25 ? WARN : FAIL);
        out.push({ ...base, check: 'Width', status, value: `${w} mm`, required: `≥ ${need} mm`, clause, doc,
          note: 'Length of the treads, measured from the model. Handrails that project more than 100 mm reduce the clear width.' });
      }
    }
    // headroom above each tread, measured from the pitch line
    const zs = [...new Set(treads.filter((t) => !t.landing).map((t) => Math.round(t.z * 200) / 200))].sort((a, b) => a - b);
    const diffs = zs.slice(1).map((z, k) => z - zs[k]).filter((d) => d > 0.08 && d < 0.26).sort((a, b) => a - b);
    const rise = diffs.length ? diffs[Math.floor(diffs.length / 2)] : 0.17;
    let low = Infinity, lowAt = null;
    for (const t of treads) {
      const top = overheadAt(O, t.cx * unit, t.cy * unit, (t.z + 1.0) * unit, skip); // lower hits are the floor the stair arrives at
      if (!isFinite(top)) continue;
      const hr = top * toM - (t.z + (t.landing ? 0 : rise / 2));
      if (hr < low) { low = hr; lowAt = [t.cx, t.cy]; }
    }
    const need = s.headroomMin;
    if (!isFinite(low) || low > 6) out.push({ ...base, check: 'Headroom', status: PASS, value: 'clear', required: `≥ ${need} mm`, clause: 'TGD K 1.1.9', doc: 'K', note: 'Nothing in the model is above the stair within 6 m.' });
    else {
      const got = mm(low);
      const status = got >= need ? PASS : (got >= need - 25 ? WARN : FAIL);
      out.push({ ...base, check: 'Headroom', status, value: `${got} mm`, required: `≥ ${need} mm`, clause: 'TGD K 1.1.9', doc: 'K', at: lowAt,
        note: status === PASS ? 'Lowest point above the pitch line or landings, from floors, beams, ceilings and other flights in the model.' : 'Measured from the pitch line to the lowest floor, beam, ceiling or flight above. Check the section.' });
    }
  }
  // ramps
  for (const it of keep.items.filter((i) => i.kind === 'stair' && /RAMP/.test(i.type))) {
    if (c.exclusions[it.keys[0]] != null) continue;
    if (it.type === 'IFCRAMP' && (kids.get(it.id) || []).some((k) => (facesOf.get(k) || {}).faces?.length)) continue;
    let bestF = null, bestA = 0;
    for (const f of it.faces) {
      const n = faceNormal(f[0]);
      if (n[2] < 0.9 || n[2] > 0.99995) continue;
      const A = Math.abs(polyArea(f[0].map((p) => [p[0], p[1]])));
      if (A > bestA) { bestA = A; bestF = { f, n }; }
    }
    const base = { guid: it.keys[0], name: it.name || '(unnamed ramp)', tag: 'Ramp', storey: model.storeyOf(it.id), kind: 'stair', estimated: true, doc: 'M',
      partial: 'Gradient, going and rise of the sloping surface. Landings and handrails are not checked.' };
    if (!bestF) { out.push({ ...base, check: 'Gradient', status: WARN, value: 'not found', required: 'TGD M Table 2', clause: 'TGD M 1.1.3.4', note: 'No sloping surface was found in the ramp’s geometry.' }); continue; }
    const { f, n } = bestF;
    const grad = Math.hypot(n[0], n[1]) / n[2];
    const dl = Math.hypot(n[0], n[1]);
    const dx = n[0] / dl, dy = n[1] / dl;
    let t0 = Infinity, t1 = -Infinity, s0 = Infinity, s1 = -Infinity;
    for (const p of f[0]) { const t = (p[0] * dx + p[1] * dy) * toM, q = (-p[0] * dy + p[1] * dx) * toM; t0 = Math.min(t0, t); t1 = Math.max(t1, t); s0 = Math.min(s0, q); s1 = Math.max(s1, q); }
    const going = t1 - t0, width = s1 - s0, rise = going * grad;
    const oneIn = 1 / grad;
    if (oneIn > 20) { out.push({ ...base, check: 'Gradient', status: PASS, value: `1:${oneIn.toFixed(0)}`, required: 'Gentler than 1:20 is not a ramp', clause: 'TGD M 1.3.4.4', note: `Going ${going.toFixed(1)} m. A level rest area 1800 mm long is needed for every 500 mm of rise on gently sloping routes.` }); continue; }
    const lim = rampLimit(going);
    const req = lim ? `1:${lim.toFixed(1)} or gentler for a ${going.toFixed(1)} m going` : 'going ≤ 10 m';
    const ok = lim != null && oneIn >= lim - 1e-6 && rise <= 0.5 + 1e-6;
    out.push({ ...base, check: 'Gradient', status: ok ? PASS : FAIL, value: `1:${oneIn.toFixed(1)}, rise ${mm(rise)} mm`, required: req, clause: 'TGD M 1.1.3.4, Table 2',
      note: lim == null ? 'A ramp flight should not have a going over 10 m. Add a landing.' : (rise > 0.5 ? 'A ramp flight should not rise more than 500 mm.' : `Width about ${mm(width)} mm. Ramps need 1500 mm clear between walls or kerbs.`) });
  }
}

// ---------------- TGD B: escape ----------------

function loadFactor(name, s) {
  for (const [re, f, label] of LOAD_FACTORS) if (re.test(name)) return { factor: f, label };
  return { factor: s.defaultLoadFactor, label: 'Not recognised from the name, so the default is used', assumed: true };
}

export function checkEscape(model, plans, s, ctx, out, overlays, doorsByGuid, wallsByGuid) {
  if (s.checkEscape === false || s.buildingType === 'dwelling') return;
  const c = ctxOf(ctx);
  const pg = PURPOSE_GROUPS[s.purposeGroup] || PURPOSE_GROUPS.office;
  const [L1, L2] = [s.travelOneWay, s.travelTwoWay];
  const stairRe = reOr(s.stairSpacePattern, /stair/i);
  const multi = plans.storeys.length > 1;
  const PARTIAL = 'Measured as walking distance over the floor plan, around walls and through doors, ignoring furniture. Exits are external doors on the storey, or the stairs on storeys without one.';
  const doorClear = (guid) => { const d = doorsByGuid.get(guid); if (!d) return null; const w = doorWidth(model, d, s); return w ? w.value : null; };
  const doorExternal = (guid) => { if (c.external[guid] != null) return c.external[guid]; const d = doorsByGuid.get(guid); return d ? !!isExternal(model, d) : false; };

  for (const p of plans.storeys) {
    if (!p.spaces.length) continue;
    const R = storeyRaster(p, 0.1, 4e6);
    const { g, door, space, free } = R;
    void door;
    const isStair = p.spaces.map((sp) => stairRe.test(nameOfSpace(sp)));
    // exit groups
    const groups = [];
    const extDoors = p.doorOps.map((d, k) => ({ d, k })).filter(({ d }) => doorExternal(d.guid));
    if (extDoors.length) {
      for (const { d, k } of extDoors) groups.push({ label: `External door ${doorsByGuid.get(d.guid)?.args[7] || doorsByGuid.get(d.guid)?.args[2] || ''}`.trim(), guid: d.guid, cells: [], width: doorClear(d.guid), final: true, k });
      for (let i = 0; i < g.n; i++) if (door[i] >= 0) { const gr = groups.find((x) => x.k === door[i]); if (gr) gr.cells.push(i); }
    } else {
      p.spaces.forEach((sp, k) => { if (isStair[k]) groups.push({ label: `Stair ${sp.name || sp.number}`, guid: sp.guid, cells: [], k, space: true, width: null }); });
      for (let i = 0; i < g.n; i++) if (space[i] >= 0 && isStair[space[i]]) { const gr = groups.find((x) => x.space && x.k === space[i]); if (gr) gr.cells.push(i); }
      if (!groups.length) {
        // no stair rooms: use the stairs' footprints
        for (const st of p.stairs) {
          const pts = [];
          for (const t of [...st.treads, ...st.segs]) pts.push([t[0], t[1]], [t[2], t[3]]);
          const h = hull(pts);
          if (h.length < 3) continue;
          const m = new Uint8Array(g.n);
          g.fill(m, [h], 1);
          const cells = [];
          for (let i = 0; i < g.n; i++) if (m[i]) { cells.push(i); free[i] = 1; }
          if (cells.length) groups.push({ label: `Stair ${st.name}`, guid: st.guid, cells, width: null });
        }
      }
      // the doors into each stair room are its exits; their widths set the capacity
      for (const gr of groups) {
        if (!gr.space) continue;
        const ws = [];
        p.doorOps.forEach((d, k) => { if (R.adj[k].has(gr.k)) { const w = doorClear(d.guid); if (w) ws.push(w); } });
        gr.width = ws.length ? Math.max(...ws) : null;
      }
    }
    // distance from every exit
    // nearest exit everywhere; with up to 8 exits, the second exit too (for routes in one direction only)
    const allCells = [], allLab = [];
    groups.forEach((gr, q) => { for (const i of gr.cells) { allCells.push(i); allLab.push(q); } });
    const nearLab = new Int32Array(g.n).fill(-1);
    const D1 = geodesic(free, g.w, g.h, allCells, g.res, allLab, nearLab);
    const fields = groups.length >= 2 && groups.length <= 8 ? groups.map((gr) => geodesic(free, g.w, g.h, gr.cells, g.res)) : [];
    const G = fields.length;
    const E = fields.map((F) => groups.map((gr) => gr.cells.reduce((m, i) => Math.min(m, F[i]), Infinity)));
    const many = groups.length > 8;

    // overlay: walking distance to the nearest exit
    const step = Math.max(1, Math.round(0.2 / g.res));
    const ow = Math.ceil(g.w / step), oh = Math.ceil(g.h / step);
    const data = new Uint8Array(ow * oh).fill(255);

    // per room
    let storeyPeople = 0, unknownSeats = false;
    const roomRows = [];
    const agg = p.spaces.map(() => ({ d1max: -1, s1max: 0, reach: 0, worstAt: null, one: true }));
    for (let i = 0; i < g.n; i++) {
      const k = space[i];
      if (k < 0 || !free[i] || isStair[k]) continue;
      const a = D1[i];
      if (!isFinite(a)) continue;
      let b = Infinity, ia = nearLab[i], ib = -1;
      for (let q = 0; q < G; q++) { if (q === ia) continue; const v = fields[q][i]; if (v < b) { b = v; ib = q; } }
      const A = agg[k];
      A.reach++;
      if (many) A.one = false;
      const oi = Math.floor((i % g.w) / step) + Math.floor(Math.floor(i / g.w) / step) * ow;
      data[oi] = Math.min(254, Math.round(a * 2));
      if (a > A.d1max) { A.d1max = a; A.worstAt = [g.cx(i), g.cy(i)]; }
      if (isFinite(b)) { A.one = false; const sh = Math.max(0, (a + b - E[ia][ib]) / 2); if (sh > A.s1max) A.s1max = sh; }
    }
    p.spaces.forEach((sp, k) => {
      if (isStair[k]) return;
      const nm = nameOfSpace(sp);
      const { d1max, s1max, reach, worstAt, one } = agg[k];
      const areaM2 = loopArea(sp.loops);
      const lf = loadFactor(nm, s);
      const people = lf.factor == null ? null : (lf.factor === 0 ? 0 : Math.ceil(areaM2 / lf.factor));
      if (people == null) unknownSeats = true; else storeyPeople += people;
      if (c.exclusions[sp.guid] != null) return;
      const base = { guid: sp.guid, name: sp.name || sp.number, tag: sp.number, storey: p.name, kind: 'room', doc: 'B', partial: PARTIAL,
        meta: { area: areaM2, factor: lf.factor, factorLabel: lf.label, people, d1: d1max, dead: s1max, exits: one ? 1 : 2 } };
      // occupancy (shown for the FSC schedule; not an issue in itself)
      if (people) roomRows.push({ ...base, check: 'Occupancy', status: lf.assumed ? WARN : PASS, value: `${people} ${people === 1 ? 'person' : 'people'}`, required: `${lf.factor} m² per person`,
        clause: 'TGD B Vol 1 Table 2', note: `${areaM2.toFixed(1)} m². ${lf.label}.${lf.assumed ? ' Check the room’s use.' : ''}` });
      else if (people == null) roomRows.push({ ...base, check: 'Occupancy', status: WARN, value: 'number of seats', required: 'Number of seats', clause: 'TGD B Vol 1 Table 2', note: `${areaM2.toFixed(1)} m². Seated rooms are counted by seats, which the model does not record.` });
      if (!reach || !groups.length) {
        if (lf.factor === 0) return;
        roomRows.push({ ...base, check: 'Travel distance', status: WARN, value: 'no route found', required: `≤ ${L2} m`, clause: 'TGD B Vol 1 Table 3',
          note: groups.length ? 'No walking route from this room to an exit was found on the plan. Check its doors in the model.' : 'No exits were found on this storey: no external doors, stair rooms or stairs.' });
        return;
      }
      const d = d1max.toFixed(1);
      if (one) {
        const ok = d1max <= L1;
        roomRows.push({ ...base, at: worstAt, check: 'Travel distance', status: ok ? PASS : FAIL, value: `${d} m, one direction`, required: `≤ ${L1} m`, clause: 'TGD B Vol 1 Table 3',
          note: ok ? `Farthest point to the only exit reachable on this storey.` : `Only one exit can be reached on this storey, and the farthest point is more than ${L1} m from it.` });
      } else {
        const okTotal = Math.round(d1max * 10) / 10 <= L2, okDead = Math.round(s1max * 10) / 10 <= L1;
        roomRows.push({ ...base, at: worstAt, check: 'Travel distance', status: okTotal && okDead ? PASS : FAIL, value: `${d} m`, required: `≤ ${L2} m`, clause: 'TGD B Vol 1 Table 3',
          note: !okTotal ? `The farthest point is more than ${L2} m from the nearest exit.` : `Farthest point to the nearest exit.${s1max > 1 ? ` About ${s1max.toFixed(1)} m of the route is in one direction only (limit ${L1} m)${okDead ? '' : ', which is too long'}.` : ''}` });
      }
      // exits from the room itself
      if (people != null && people > 0) {
        const ws = [];
        p.doorOps.forEach((dd, kk) => { if (R.adj[kk].has(k)) { const w = doorClear(dd.guid); if (w) ws.push(w); } });
        if (ws.length) {
          const needTwo = people > 60;
          const caps = ws.map(exitCapacity);
          const total = caps.reduce((a, b) => a + b, 0);
          const discounted = ws.length > 1 ? Math.min(...caps.map((cp) => total - cp)) : total;
          const ok = (!needTwo || ws.length >= 2) && (ws.length > 1 ? discounted : total) >= people;
          roomRows.push({ ...base, check: 'Room exits', status: ok ? PASS : FAIL, value: `${ws.length} ${ws.length === 1 ? 'door' : 'doors'}, ${ws.map((w) => Math.round(w)).join(' + ')} mm`,
            required: `${needTwo ? '2 exits, ' : ''}width for ${people}`, clause: needTwo ? 'TGD B Vol 1 1.4.2.5, Table 5' : 'TGD B Vol 1 Table 5', estimated: true,
            note: ok ? `Exit width serves ${ws.length > 1 ? discounted : total} people${ws.length > 1 ? ' with any one door blocked' : ''}.` : (needTwo && ws.length < 2 ? `More than 60 people need at least two exits.` : (Math.max(...ws) < 800 ? `An escape route door needs at least 800 mm clear (Table 5).` : `The doors serve ${ws.length > 1 ? discounted : total} people${ws.length > 1 ? ' with any one door blocked' : ''}, fewer than ${people}.`)) });
        }
      }
    });
    out.push(...roomRows);

    // storey exits (Table 4 and Table 5)
    const key = `storey:${p.name}`;
    if (storeyPeople > 0 || groups.length) {
      const n = groups.length;
      const widths = groups.map((gr) => gr.width).filter((w) => w != null);
      const caps = widths.map(exitCapacity);
      const total = caps.reduce((a, b) => a + b, 0);
      const allFinal = groups.every((gr) => gr.final);
      const usable = n > 1 && !allFinal ? Math.min(...caps.map((cp) => total - cp)) : total;
      const minExits = storeyPeople > 500 ? 3 : (storeyPeople > 60 ? 2 : 1);
      const base = { guid: key, name: `${p.name} exits`, tag: `${storeyPeople}${unknownSeats ? '+' : ''} people`, storey: p.name, kind: 'storey', doc: 'B', partial: PARTIAL,
        meta: { people: storeyPeople, exits: groups.map((gr) => ({ label: gr.label, width: gr.width })) } };
      out.push({ ...base, check: 'Number of exits', status: n >= minExits ? PASS : (n === 0 ? WARN : FAIL), value: `${n}`, required: `≥ ${minExits}`, clause: minExits === 1 ? 'TGD B Vol 1 1.4.2.5' : 'TGD B Vol 1 Table 4',
        note: n === 0 ? 'No external doors, stair rooms or stairs were found on this storey.' : `${groups.map((gr) => gr.label).join(', ')}.${minExits === 1 ? ' One exit is enough for up to 60 people if the one-direction travel limit is met.' : ''}` });
      if (widths.length && storeyPeople > 0) {
        out.push({ ...base, check: 'Exit capacity', status: usable >= storeyPeople ? PASS : FAIL, value: `${usable} people`, required: `≥ ${storeyPeople}`, clause: 'TGD B Vol 1 1.4.3.1, Table 5', estimated: true,
          note: `${widths.map((w) => `${Math.round(w)} mm`).join(', ')}.${n > 1 && !allFinal ? ' Each exit is discounted in turn.' : ''}` });
      }
    }

    overlays[p.name] = { x0: g.x0, y0: g.y0, res: g.res * step, w: ow, h: oh, data, limits: [L1, L2] };
  }

  // compartments: floor areas enclosed by fire-resisting walls
  if (s.checkCompartments !== false) {
    const lim = (s.sprinklered && pg.areaSprinklered) ? pg.areaSprinklered : pg.area;
    const limit = lim[multi ? 1 : 0];
    const factor = s.sprinklered && !pg.noDouble ? 2 : 1;
    for (const p of plans.storeys) {
      if (!p.spaces.length) continue;
      const [bx0, by0, bx1, by1] = p.bbox;
      const g = new Grid(bx0 - 1, by0 - 1, bx1 + 1, by1 + 1, 0.1, 4e6);
      const domain = new Uint8Array(g.n);
      for (const sp of p.spaces) g.fill(domain, sp.loops, 1);
      for (const d of p.doorOps) g.fill(domain, d.loops, 1);
      const barrier = new Uint8Array(g.n);
      let rated = 0;
      for (const w of p.poche) {
        const e = wallsByGuid.get(w.guid);
        if (!e) continue;
        const fp = model.findProp(e.id, ['FireRating']);
        const minutes = fp ? fireMinutes(fp.value) : null;
        if (minutes != null && minutes >= s.compartmentMinRating) { g.fill(barrier, w.loops, 1); rated++; }
        else g.fill(domain, w.loops, 1);
      }
      if (!rated && !multi) continue;
      const freeC = new Uint8Array(g.n);
      for (let i = 0; i < g.n; i++) freeC[i] = domain[i] && !barrier[i] ? 1 : 0;
      const { lab, count } = components(freeC, g.w, g.h);
      const areas = new Float64Array(count);
      for (let i = 0; i < g.n; i++) if (lab[i] >= 0) areas[lab[i]] += g.res * g.res;
      const order = [...areas.keys()].filter((k) => areas[k] >= 20).sort((a, b) => areas[b] - areas[a]);
      order.forEach((k, n) => {
        const a = areas[k];
        // rooms in this compartment, to name it
        const names = new Set();
        let sx = 0, sy = 0, cnt = 0;
        for (let i = 0; i < g.n; i++) if (lab[i] === k) { sx += g.cx(i); sy += g.cy(i); cnt++; }
        for (const sp of p.spaces) {
          const b = bboxOf(sp.loops);
          const i = g.at((b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
          if (i >= 0 && lab[i] === k) names.add(sp.name || sp.number);
        }
        const base = { guid: `compartment:${p.name}:${n + 1}`, name: `${p.name} compartment ${n + 1}`, tag: [...names].slice(0, 4).join(', ') + (names.size > 4 ? ` and ${names.size - 4} more` : ''),
          storey: p.name, kind: 'zone', doc: 'B', clause: 'TGD B Vol 1 Table 15', at: cnt ? [sx / cnt, sy / cnt] : null, meta: { area: a },
          partial: `Areas enclosed by walls with a fire rating of ${s.compartmentMinRating} minutes or more on this storey. Compartment floors and cubic capacity are not checked.` };
        if (limit == null) out.push({ ...base, check: 'Compartment area', status: PASS, value: `${Math.round(a)} m²`, required: 'No limit', note: `${pg.label}, ${multi ? 'more than one storey' : 'single storey'}.` });
        else {
          const L = limit * factor;
          out.push({ ...base, check: 'Compartment area', status: a <= L ? PASS : FAIL, value: `${Math.round(a)} m²`, required: `≤ ${L} m²`,
            note: `${pg.label}, ${multi ? 'more than one storey' : 'single storey'}${factor > 1 ? ', doubled for sprinklers' : ''}.${rated ? '' : ' No fire-rated walls were found on this storey, so the whole floor is one compartment.'}` });
        }
      });
    }
  }
}


// ---------------- TGD F: purge ventilation ----------------

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function edgeDist(x, y, loops) {
  let d = Infinity;
  for (const l of loops) for (let i = 0; i < l.length; i++) { const a = l[i], b = l[(i + 1) % l.length]; d = Math.min(d, segDist(x, y, a[0], a[1], b[0], b[1])); }
  return d;
}

// Every room people use should have an opening window for purge ventilation, with an openable
// area of at least 1/20 of the floor area (TGD F). Windows are matched to the room whose edge
// they sit in on the plan; the openable share of each window is an assumption set in Rules.
export function checkVentilation(model, plans, s, ctx, out) {
  if (s.checkVent === false) return;
  const c = ctxOf(ctx);
  const skip = reOr(s.ventExcludePattern, /corridor|stair|wc|toilet|store|plant|riser/i);
  const winsByGuid = new Map(model.ofType('IFCWINDOW', 'IFCWINDOWSTANDARDCASE').map((w) => [w.args[0], w]));
  const toM = model.lengthToMm / 1000;
  const div = Number(s.purgeDivisor) || 20, share = Math.max(0, Math.min(100, Number(s.openablePct) || 0)) / 100;
  const PARTIAL = `Windows are matched to rooms on the plan. The openable part is taken as ${Math.round(share * 100)}% of each window, since models rarely record opening sashes; background ventilation and mechanical systems are not checked.`;
  for (const p of plans.storeys) {
    if (!p.spaces.length) continue;
    const win = new Map();   // space index -> [{guid, area}]
    for (const w of p.winOps || []) {
      const pts = w.loops.flat();
      if (!pts.length) continue;
      const cx = pts.reduce((a, q) => a + q[0], 0) / pts.length, cy = pts.reduce((a, q) => a + q[1], 0) / pts.length;
      let best = -1, bd = Infinity;
      p.spaces.forEach((sp, k) => { const d = edgeDist(cx, cy, sp.loops); if (d < bd) { bd = d; best = k; } });
      if (best < 0 || bd > 0.7) continue;
      const e = winsByGuid.get(w.guid);
      const h = e && typeof e.args[8] === 'number' ? e.args[8] * toM : null, wd = e && typeof e.args[9] === 'number' ? e.args[9] * toM : null;
      if (!h || !wd) continue;
      let l = win.get(best); if (!l) win.set(best, (l = []));
      if (!l.some((x) => x.guid === w.guid)) l.push({ guid: w.guid, tag: e.args[7] || e.args[2] || '', area: h * wd });
    }
    p.spaces.forEach((sp, k) => {
      const nm = nameOfSpace(sp);
      if (!nm || skip.test(nm)) return;
      const area = loopArea(sp.loops);
      if (area < 4) return;
      const base = { guid: sp.guid, name: sp.name || sp.number, tag: sp.number, storey: p.name, kind: 'room', check: 'Purge ventilation', clause: 'TGD F 2019, 1.2 / 1.3', doc: 'F', partial: PARTIAL };
      if (c.exclusions[sp.guid] != null) { out.push({ ...base, status: SKIP, value: '—', required: '—', clause: '', note: `Excluded: ${c.exclusions[sp.guid] || 'no reason given'}`, excludedBy: 'user' }); return; }
      const need = area / div;
      const ws = win.get(k) || [];
      if (!ws.length) {
        out.push({ ...base, status: WARN, value: 'no window', required: `≥ ${need.toFixed(2)} m² openable`,
          note: `${area.toFixed(1)} m² room with no window on the plan. It needs mechanical purge ventilation, or an opening window.` });
        return;
      }
      const glazed = ws.reduce((a, w) => a + w.area, 0), open = glazed * share;
      out.push({ ...base, status: open >= need - 1e-6 ? PASS : FAIL, value: `${open.toFixed(2)} m² openable`, required: `≥ ${need.toFixed(2)} m² (1/${div} of ${area.toFixed(1)} m²)`, estimated: true,
        meta: { area, glazed, windows: ws.map((w) => w.tag) },
        note: `${ws.length} ${ws.length === 1 ? 'window' : 'windows'} (${ws.map((w) => w.tag).filter(Boolean).join(', ') || 'untagged'}), ${glazed.toFixed(2)} m² in all.${open >= need - 1e-6 ? '' : ' Larger or more opening windows are needed, or mechanical purge ventilation.'}` });
    });
  }
}

// ---------------- entry point ----------------

export function runSpatial(model, plans, keep, s, ctx) {
  const space = [], stairs = [], escape = [], vent = [], overlays = {};
  if (!plans || !plans.storeys) return { space, stairs, escape, vent, overlays };
  const doorsByGuid = new Map(model.ofType('IFCDOOR', 'IFCDOORSTANDARDCASE').map((d) => [d.args[0], d]));
  const wallsByGuid = new Map(model.ofType('IFCWALL', 'IFCWALLSTANDARDCASE', 'IFCWALLELEMENTEDCASE', 'IFCCOLUMN', 'IFCCOLUMNSTANDARDCASE').map((d) => [d.args[0], d]));
  const safe = (name, fn) => { try { fn(); } catch (e) { space.push({ guid: `error:${name}`, name: `${name} could not run`, storey: '', kind: 'note', check: name, status: WARN, value: '—', required: '—', note: String(e && e.message || e) }); } };
  if (s.checkGeometry !== false) {
    safe('Corridor widths', () => checkCorridors(plans, s, ctx, space));
    safe('Turning spaces', () => checkTurning(plans, s, ctx, space));
    safe('Leading-edge space', () => checkLeadingEdge(model, plans, s, ctx, space, doorsByGuid));
    if (keep && keep.items) safe('Stair widths and headroom', () => checkStairSpace(model, keep, s, ctx, stairs));
  }
  safe('Escape routes', () => checkEscape(model, plans, s, ctx, escape, overlays, doorsByGuid, wallsByGuid));
  safe('Purge ventilation', () => checkVentilation(model, plans, s, ctx, vent));
  return { space, stairs, escape, vent, overlays };
}
