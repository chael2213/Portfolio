// Turns one storey plan (from plan.js) into an SVG string.
// statusOf(keys) returns 'fail' | 'warn' | 'pass' | 'skip' | null for an element.

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const f = (n) => (Math.round(n * 1000) / 1000).toString();

function segPath(segs) {
  let d = '';
  for (const s of segs) d += `M${f(s[0])} ${f(-s[1])}L${f(s[2])} ${f(-s[3])}`;
  return d;
}
function loopPath(loops) {
  let d = '';
  for (const l of loops) {
    if (l.length < 3) continue;
    d += `M${f(l[0][0])} ${f(-l[0][1])}`;
    for (let i = 1; i < l.length; i++) d += `L${f(l[i][0])} ${f(-l[i][1])}`;
    d += 'Z';
  }
  return d;
}
// scalloped revision cloud around (cx, cy)
function cloudPath(cx, cy, r, bump) {
  const k = Math.max(10, Math.min(64, Math.round((2 * Math.PI * r) / bump)));
  let d = '';
  for (let i = 0; i <= k; i++) {
    const a = (i / k) * Math.PI * 2;
    const x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
    if (i === 0) { d += `M${f(x)} ${f(y)}`; continue; }
    const chord = 2 * r * Math.sin(Math.PI / k);
    d += `A${f(chord * 0.62)} ${f(chord * 0.62)} 0 0 1 ${f(x)} ${f(y)}`;
  }
  return d + 'Z';
}
function area(l) { let a = 0; for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }
function centroid(l) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < l.length; i++) {
    const p = l[i], q = l[(i + 1) % l.length]; const k = p[0] * q[1] - q[0] * p[1];
    a += k; cx += (p[0] + q[0]) * k; cy += (p[1] + q[1]) * k;
  }
  if (Math.abs(a) < 1e-12) return l[0];
  return [cx / (3 * a), cy / (3 * a)];
}
function boxOf(segs, loops) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const g = (x, y) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
  for (const s of segs || []) { g(s[0], s[1]); g(s[2], s[3]); }
  for (const l of loops || []) for (const p of l) g(p[0], p[1]);
  return isFinite(x0) ? [x0, y0, x1, y1] : null;
}

export function planBoxes(plan, points = []) {
  // bounding box of each checked element on this storey, keyed by every key it carries
  const boxes = new Map();
  const add = (keys, b) => {
    if (!b) return;
    for (const k of keys) {
      const o = boxes.get(k);
      boxes.set(k, o ? [Math.min(o[0], b[0]), Math.min(o[1], b[1]), Math.max(o[2], b[2]), Math.max(o[3], b[3])] : b);
    }
  };
  for (const L of plan.lines) if (L.kind === 'door' || L.kind === 'swing' || L.kind === 'rail') add(L.keys, boxOf(L.segs));
  for (const s of plan.stairs) add(s.keys, boxOf([...s.segs, ...s.treads]));
  for (const s of plan.spaces) add([s.guid], boxOf(null, s.loops));
  // results located by a point (penetrations, pinch points, compartments) that have no drawn element
  for (const p of points) if (!boxes.has(p.guid)) add([p.guid], [p.x - 0.6, p.y - 0.6, p.x + 0.6, p.y + 0.6]);
  return boxes;
}

export function planSvg(plan, statusOf, { showLabels = true, issueOf = null, acceptedOf = null, nameOf = null, overlay = null, points = [] } = {}) {
  const [x0, y0, x1, y1] = plan.bbox;
  const w = x1 - x0, h = y1 - y0;
  const pad = Math.max(w, h) * 0.04 + 0.5;
  const vb = [x0 - pad, -y1 - pad, w + pad * 2, h + pad * 2];
  const fs = Math.min(0.6, Math.max(0.2, Math.hypot(w, h) / 75));
  const parts = [];

  // rooms
  for (const s of plan.spaces) {
    const st = statusOf([s.guid]);
    parts.push(`<path class="room${st ? ' st-' + st : ''}" data-guid="${esc(s.guid)}" fill-rule="evenodd" d="${loopPath(s.loops)}"/>`);
  }
  // travel distance overlay (an image laid under the walls)
  if (overlay && overlay.href) {
    parts.push(`<image class="heat" href="${overlay.href}" x="${f(overlay.x0)}" y="${f(-(overlay.y0 + overlay.h * overlay.res))}" width="${f(overlay.w * overlay.res)}" height="${f(overlay.h * overlay.res)}" preserveAspectRatio="none"/>`);
  }
  // furniture, curtain walls, misc
  const misc = plan.lines.filter((L) => L.kind === 'other');
  if (misc.length) parts.push(`<path class="misc" d="${misc.map((L) => segPath(L.segs)).join('')}"/>`);
  // walls (cut, filled) with openings masked out
  // one path per wall, so overlapping walls at junctions stay solid
  for (const p of plan.poche) parts.push(`<path class="poche" fill-rule="evenodd" d="${loopPath(p.loops)}"/>`);
  const wallLines = plan.lines.filter((L) => L.kind === 'wall');
  if (wallLines.length) parts.push(`<path class="wall-line" d="${wallLines.map((L) => segPath(L.segs)).join('')}"/>`);
  if (plan.masks.length) parts.push(`<path class="mask" d="${loopPath(plan.masks)}"/>`);
  const win = plan.lines.filter((L) => L.kind === 'window');
  if (win.length) parts.push(`<path class="win" d="${win.map((L) => segPath(L.segs)).join('')}"/>`);

  // stairs
  for (const s of plan.stairs) {
    const st = statusOf(s.keys);
    const d = segPath(s.treads) + segPath(s.segs);
    parts.push(`<g class="el stair${st ? ' st-' + st : ''}" data-guid="${esc(s.guid)}" data-keys="${esc(s.keys.join(' '))}"><path class="hit" d="${d}"/><path class="ink" d="${d}"/></g>`);
  }
  // railings
  for (const L of plan.lines.filter((x) => x.kind === 'rail')) {
    const st = statusOf(L.keys);
    const d = segPath(L.segs);
    parts.push(`<g class="el rail${st ? ' st-' + st : ''}" data-guid="${esc(L.guid)}" data-keys="${esc(L.keys.join(' '))}"><path class="hit" d="${d}"/><path class="ink" d="${d}"/></g>`);
  }
  // doors: cut geometry + swing, grouped per door
  const doors = new Map();
  for (const L of plan.lines) {
    if (L.kind !== 'door' && L.kind !== 'swing') continue;
    const k = L.guid;
    const o = doors.get(k) || { keys: L.keys, segs: [], swing: [] };
    (L.kind === 'swing' ? o.swing : o.segs).push(...L.segs);
    doors.set(k, o);
  }
  for (const [guid, o] of doors) {
    const st = statusOf(o.keys);
    const d = segPath(o.segs), ds = segPath(o.swing);
    parts.push(`<g class="el door${st ? ' st-' + st : ''}" data-guid="${esc(guid)}" data-keys="${esc(o.keys.join(' '))}"><path class="hit" d="${d}${ds}"/>${ds ? `<path class="swing" d="${ds}"/>` : ''}<path class="ink" d="${d}"/></g>`);
  }

  // room labels
  if (showLabels) {
    for (const s of plan.spaces) {
      const big = s.loops.reduce((a, l) => (Math.abs(area(l)) > Math.abs(area(a)) ? l : a), s.loops[0]);
      if (Math.abs(area(big)) < 2) continue;
      const c = centroid(big);
      let bx0 = Infinity, bx1 = -Infinity;
      for (const p of big) { bx0 = Math.min(bx0, p[0]); bx1 = Math.max(bx1, p[0]); }
      const size = Math.min(fs, ((bx1 - bx0) * 0.84) / (0.6 * Math.max(1, s.name.length)));
      if (size < fs * 0.55) continue;
      parts.push(`<text class="label" x="${f(c[0])}" y="${f(-c[1] + size * 0.35)}" font-size="${f(size)}">${esc(s.name)}</text>`);
    }
  }

  // door tags, shown when zoomed in
  for (const [guid, o] of doors) {
    const b = boxOf(o.segs.length ? o.segs : o.swing);
    if (!b) continue;
    const lbl = nameOf ? nameOf(o.keys) : '';
    if (lbl) parts.push(`<text class="dtag" x="${f((b[0] + b[2]) / 2)}" y="${f(-b[3] - fs * 0.5)}" font-size="${f(fs * 0.62)}">${esc(lbl)}</text>`);
  }

  // revision clouds and numbered issue tags on elements that fail or need review
  const boxes = planBoxes(plan, points);
  const marks = [];
  const done = new Set();
  const targets = [
    ...[...doors.entries()].map(([guid, o]) => ({ guid, keys: o.keys, cloud: true })),
    ...plan.stairs.map((s) => ({ guid: s.guid, keys: s.keys, cloud: true })),
    ...plan.lines.filter((L) => L.kind === 'rail').map((L) => ({ guid: L.guid, keys: L.keys, cloud: true })),
    ...plan.spaces.map((s) => ({ guid: s.guid, keys: [s.guid], cloud: false, loops: s.loops })),
    ...points.map((p) => ({ guid: p.guid, keys: [p.guid], cloud: true })),
  ];
  for (const t of targets) {
    const st = statusOf(t.keys);
    if (st !== 'fail' && st !== 'warn') continue;
    const no = issueOf ? issueOf(t.keys) : null;
    const id = no != null ? `n${no}` : t.guid;
    if (done.has(id)) continue;
    done.add(id);
    const b = boxes.get(t.guid);
    if (!b) continue;
    const resolved = acceptedOf ? acceptedOf(t.keys) : false;
    const cx = (b[0] + b[2]) / 2, cy = -(b[1] + b[3]) / 2;
    const r = t.cloud ? Math.max(Math.hypot(b[2] - b[0], b[3] - b[1]) / 2 * 1.08 + fs * 0.5, fs * 1.6) : 0;
    let tx = cx + r * 0.71, ty = cy - r * 0.71;
    if (!t.cloud) {
      const big = t.loops.reduce((a, l) => (Math.abs(area(l)) > Math.abs(area(a)) ? l : a), t.loops[0]);
      const c = centroid(big);
      tx = c[0]; ty = -c[1] - fs * 1.6;
    }
    const nm = nameOf ? nameOf(t.keys) : '';
    const label = `Issue ${no ?? ''}${nm ? `, ${nm}` : ''}, ${resolved ? 'accepted' : (st === 'fail' ? 'fails' : 'needs review')}`;
    // tags are drawn in screen pixels; plan-view scales them so they stay the same size at any zoom
    const tag = `<g class="tag" data-x="${f(tx)}" data-y="${f(ty)}" transform="translate(${f(tx)} ${f(ty)}) scale(${f(fs / 11)})"><circle r="11"/><text font-size="12" y="4.3">${no ?? (st === 'fail' ? '!' : '?')}</text></g>`;
    marks.push(`<g class="marker st-${st}${resolved ? ' resolved' : ''}" data-guid="${esc(t.guid)}" data-keys="${esc(t.keys.join(' '))}" data-no="${no ?? ''}" tabindex="0" role="button" aria-label="${esc(label)}">${t.cloud ? `<path class="cloud" d="${cloudPath(cx, cy, r, fs * 0.9)}"/>` : ''}${tag}</g>`);
  }
  parts.push(...marks);

  return { viewBox: vb, svg: parts.join('') };
}
