// Interactive floor-plan sheet: drawing list, zoom/pan, hover, keyboard, issue navigation, scale bar and north arrow.
import { planSvg, planBoxes } from './plan-svg.js';
import { worstOf, issueOf, acceptedOf, LABEL } from './issues.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TAG_PX = 26;   // issue tag diameter on screen

export function createPlanView({ onSelect, onReady }) {
  const $ = (id) => document.getElementById(id);
  const stage = $('stage'), svg = $('planSvg'), msg = $('planMsg'), hover = $('hover');
  let plans = null, boxes = [], idx = 0, vb = null, fitVb = null, lastBox = null, selected = null, north = null;
  let index = null;
  let overlays = {}, showHeat = false;
  const heatCache = new Map();
  const statusOf = (keys) => (index ? worstOf(index, keys) : null);
  const numberOf = (keys) => (index ? issueOf(index, keys) : null);
  const accOf = (keys) => (index ? acceptedOf(index, keys) : false);
  const rowsOf = (keys) => keys.flatMap((k) => (index && index.rows.get(k)) || []);
  const nameOf = (keys) => { const r = rowsOf(keys)[0]; return r ? r.name : ''; };
  const tagOf = (keys) => { const r = rowsOf(keys)[0]; return r ? (r.tag || '') : ''; };

  // results that are placed by a point rather than a drawn element (service crossings, compartments)
  function pointsFor(storeyName) {
    if (!index) return [];
    const out = [];
    for (const [g, rows] of index.rows) {
      const r = rows.find((x) => x.at && x.storey === storeyName && (x.kind === 'penetration' || x.kind === 'zone'));
      if (r) out.push({ guid: g, x: r.at[0], y: r.at[1] });
    }
    return out;
  }
  function rebuildBoxes() { boxes = plans.storeys.map((pl) => planBoxes(pl, pointsFor(pl.name))); }

  // travel distance overlay: walking distance to the nearest exit, banded against the TGD B limits
  function heatImage(name) {
    const o = overlays[name];
    if (!o) return null;
    if (heatCache.has(name)) return heatCache.get(name);
    // resolve the theme colours through the DOM, so any CSS colour syntax works
    const rgb = (v) => {
      const el = document.createElement('span');
      el.style.color = `var(${v})`; el.style.display = 'none';
      document.body.appendChild(el);
      const m = getComputedStyle(el).color.match(/[\d.]+/g) || [128, 128, 128];
      el.remove();
      return m.slice(0, 3).map(Number);
    };
    const [pass, warn, fail] = [rgb('--pass'), rgb('--warn'), rgb('--fail')];
    const cv = document.createElement('canvas');
    cv.width = o.w; cv.height = o.h;
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(o.w, o.h);
    const [L1, L2] = o.limits;
    for (let r = 0; r < o.h; r++) for (let c = 0; c < o.w; c++) {
      const v = o.data[r * o.w + c];
      if (v === 255) continue;
      const d = v / 2;
      const col = d <= L1 ? pass : d <= L2 ? warn : fail;
      const k = ((o.h - 1 - r) * o.w + c) * 4;
      img.data[k] = col[0]; img.data[k + 1] = col[1]; img.data[k + 2] = col[2];
      img.data[k + 3] = d <= L1 ? Math.round(25 + 130 * (d / L1)) : d <= L2 ? Math.round(120 + 60 * ((d - L1) / (L2 - L1))) : 190;
    }
    ctx.putImageData(img, 0, 0);
    const out = { ...o, href: cv.toDataURL('image/png') };
    heatCache.set(name, out);
    return out;
  }
  function setOverlays(o) { overlays = o || {}; heatCache.clear(); }

  function showMessage(html) { msg.hidden = false; msg.innerHTML = html; }

  function reset(idxData) {
    plans = null; selected = null; index = idxData; setOverlays({}); showHeat = false;
    svg.innerHTML = '';
    $('storeys').innerHTML = ''; $('dwgCell').hidden = true;
    $('scalebar').innerHTML = ''; $('north').hidden = true; $('caption').textContent = '';
    $('issueNav').hidden = true; $('heatBtn').hidden = true; $('heatKey').hidden = true;
  }

  function setPlans(p, idxData, northDeg) {
    plans = p; index = idxData; north = northDeg;
    if (!plans || !plans.storeys.length) {
      showMessage('<strong>No floor plans to show</strong><span>This model has no 3D geometry that TGD Check can read. The issue register below still lists every check.</span>');
      if (onReady) onReady();
      return;
    }
    rebuildBoxes();
    let best = 0, bestScore = -1;
    plans.storeys.forEach((pl, i) => { const s = failsOn(i) * 1000 + pl.spaces.length + pl.poche.length; if (s > bestScore) { best = i; bestScore = s; } });
    idx = best;
    msg.hidden = true;
    $('dwgCell').hidden = false;
    if (north != null && Math.abs(north) > 0.01) { $('north').hidden = false; $('north').querySelector('svg').style.transform = `rotate(${-north}deg)`; }
    else { $('north').hidden = false; $('north').querySelector('svg').style.transform = 'none'; $('north').title = 'Project north (the model does not record true north)'; }
    render(true);
    if (onReady) onReady();
  }

  function update(idxData, ov) {
    index = idxData;
    if (ov !== undefined) setOverlays(ov);
    if (plans && plans.storeys.length) { rebuildBoxes(); render(false); }
  }

  function failsOn(i) {
    const seen = new Set();
    for (const [k] of boxes[i] || []) if (index && index.worst.get(k) === 'fail' && !(index.triage || {})[k]) seen.add(index.issueNo.get(k));
    return seen.size;
  }

  function render(refit) {
    const p = plans.storeys[idx];
    $('storeys').innerHTML = plans.storeys.map((s, i) => {
      const n = failsOn(i);
      return `<li><button type="button" data-i="${i}" aria-current="${i === idx}"><span>${esc(s.name)}</span>${n ? `<em>${n} ${n === 1 ? 'fail' : 'fails'}</em>` : ''}</button></li>`;
    }).join('');
    const ov = overlays[p.name];
    $('heatBtn').hidden = !ov;
    $('heatBtn').setAttribute('aria-pressed', String(showHeat && !!ov));
    $('heatKey').hidden = !(showHeat && ov);
    if (ov) $('heatKey').innerHTML = `<b>Walking distance to the nearest exit</b><span><i class="k-pass"></i>up to ${ov.limits[0]} m</span><span><i class="k-warn"></i>${ov.limits[0]}–${ov.limits[1]} m</span><span><i class="k-fail"></i>over ${ov.limits[1]} m</span>`;
    $('caption').textContent = `${p.name}, cut ${(p.cutHeight - p.elevation).toFixed(1)} m above floor`;
    const out = planSvg(p, statusOf, { issueOf: numberOf, acceptedOf: accOf, nameOf: tagOf, overlay: showHeat ? heatImage(p.name) : null, points: pointsFor(p.name) });
    svg.innerHTML = out.svg;
    lastBox = out.viewBox;
    fitVb = fitTo(out.viewBox);
    if (refit || !vb) vb = fitVb.slice();
    applyVb();
    $('issueNav').hidden = !(index && index.issueNo.size);
    if (selected) markSelected(selected[0]);
  }

  function fitTo(box) {
    const r = stage.getBoundingClientRect();
    const ar = (r.width || 800) / (r.height || 600);
    let [x, y, w, h] = box;
    if (w / h > ar) { const nh = w / ar; y -= (nh - h) / 2; h = nh; } else { const nw = h * ar; x -= (nw - w) / 2; w = nw; }
    return [x, y, w, h];
  }

  function applyVb() {
    svg.setAttribute('viewBox', vb.map((v) => v.toFixed(3)).join(' '));
    const r = stage.getBoundingClientRect();
    if (!r.width) return;
    const mPerPx = vb[2] / r.width;
    // issue tags stay the same size on screen
    const k = (TAG_PX / 22) * mPerPx;
    for (const t of svg.querySelectorAll('.tag')) t.setAttribute('transform', `translate(${t.dataset.x} ${t.dataset.y}) scale(${k.toFixed(5)})`);
    svg.classList.toggle('near', mPerPx < 0.025);
    const target = mPerPx * 120;
    const steps = [0.5, 1, 2, 5, 10, 20, 50, 100, 200];
    const len = steps.find((s) => s >= target * 0.6) || 200;
    $('scalebar').innerHTML = `<i style="width:${Math.round(len / mPerPx)}px"></i>${len} m`;
  }

  function zoomAt(f, cx, cy) {
    const r = stage.getBoundingClientRect();
    const px = vb[0] + (cx / r.width) * vb[2], py = vb[1] + (cy / r.height) * vb[3];
    const w = Math.min(Math.max(vb[2] * f, fitVb[2] / 80), fitVb[2] * 4);
    const k = w / vb[2];
    vb = [px - (px - vb[0]) * k, py - (py - vb[1]) * k, vb[2] * k, vb[3] * k];
    applyVb();
  }

  // ----- selection -----
  function markSelected(guid) {
    svg.querySelectorAll('.sel').forEach((n) => n.classList.remove('sel'));
    if (!guid) return;
    svg.querySelectorAll('[data-guid]').forEach((n) => { if ((n.dataset.keys || n.dataset.guid).split(' ').includes(guid)) n.classList.add('sel'); });
  }
  function select(keys, kind) {
    selected = keys;
    markSelected(keys[0]);
    onSelect(keys, kind);
  }
  function clearSelection() { selected = null; markSelected(null); onSelect(null); }

  function zoomTo(guid) {
    const b = boxes[idx].get(guid);
    if (!b) return;
    // frame the element with about 4 m around it, but never closer than an 8 m wide view
    const cx = (b[0] + b[2]) / 2, cy = -(b[1] + b[3]) / 2;
    const w = Math.max(b[2] - b[0] + 8, 8), h = Math.max(b[3] - b[1] + 8, 8);
    vb = fitTo([cx - w / 2, cy - h / 2, w, h]);
    applyVb();
  }

  function focus(guid, storeyName, { scroll = true } = {}) {
    if (!plans || !plans.storeys.length) return false;
    let target = -1;
    plans.storeys.forEach((p, i) => { if (boxes[i].has(guid) && (target < 0 || p.name === storeyName)) target = i; });
    if (target < 0) return false;
    if (target !== idx) { idx = target; render(true); }
    zoomTo(guid);
    select([guid], 'element');
    if (scroll) $('sheet').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    const m = svg.querySelector(`.marker[data-guid="${CSS.escape(guid)}"]`) || [...svg.querySelectorAll('.marker')].find((n) => n.dataset.keys.split(' ').includes(guid));
    if (m) m.focus({ preventScroll: true });
    return true;
  }
  const hasPlan = (guid) => !!plans && boxes.some((b) => b.has(guid));

  // Previous / next issue in issue-number order
  function step(dir) {
    if (!index || !index.issueNo.size) return;
    const byNo = [...index.issueNo.entries()].sort((a, b) => a[1] - b[1]).filter(([g]) => hasPlan(g));
    if (!byNo.length) return;
    const cur = selected ? numberOf(selected) : null;
    let i = cur == null ? (dir > 0 ? 0 : byNo.length - 1) : byNo.findIndex(([, n]) => n === cur) + dir;
    if (i < 0) i = byNo.length - 1;
    if (i >= byNo.length) i = 0;
    const [g] = byNo[i];
    const row = (index.rows.get(g) || [])[0];
    focus(g, row && row.storey, { scroll: false });
    $('issuePos').textContent = `Issue ${byNo[i][1]} of ${index.issueNo.size}`;
  }

  // Location of an element in model coordinates (metres), for BCF viewpoints
  function locate(guid) {
    if (!plans) return null;
    for (let i = 0; i < plans.storeys.length; i++) {
      const b = boxes[i].get(guid);
      if (b) return { x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2, z: plans.storeys[i].elevation + 1.2, storey: plans.storeys[i].name };
    }
    return null;
  }

  // ----- events -----
  $('storeys').addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (!b) return;
    idx = +b.dataset.i; clearSelection(); render(true);
  });
  $('zoomIn').addEventListener('click', () => { if (!vb) return; const r = stage.getBoundingClientRect(); zoomAt(0.7, r.width / 2, r.height / 2); });
  $('zoomOut').addEventListener('click', () => { if (!vb) return; const r = stage.getBoundingClientRect(); zoomAt(1 / 0.7, r.width / 2, r.height / 2); });
  $('zoomFit').addEventListener('click', () => { if (fitVb) { vb = fitVb.slice(); applyVb(); } });
  $('heatBtn').addEventListener('click', () => { showHeat = !showHeat; if (plans) render(false); });
  $('prevIssue').addEventListener('click', () => step(-1));
  $('nextIssue').addEventListener('click', () => step(1));
  stage.addEventListener('wheel', (e) => {
    if (!vb) return;
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    zoomAt(Math.exp(e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });

  // keyboard: Enter/Space on a focused issue tag selects it; arrow keys pan; +/- zoom
  svg.addEventListener('keydown', (e) => {
    const m = e.target.closest && e.target.closest('.marker');
    if (m && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); select(m.dataset.keys.split(' '), 'element'); }
  });
  stage.addEventListener('keydown', (e) => {
    if (!vb) return;
    const r = stage.getBoundingClientRect();
    const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (k && !e.target.closest('.marker')) { e.preventDefault(); vb[0] += k[0] * vb[2] * 0.1; vb[1] += k[1] * vb[3] * 0.1; applyVb(); }
    if (e.key === '+' || e.key === '=') zoomAt(0.75, r.width / 2, r.height / 2);
    if (e.key === '-') zoomAt(1 / 0.75, r.width / 2, r.height / 2);
  });

  // hover card
  stage.addEventListener('pointermove', (e) => {
    if (pointers.size) { hover.hidden = true; return; }
    const t = document.elementFromPoint(e.clientX, e.clientY);
    const g = t && t.closest && t.closest('[data-guid]');
    if (!g || !svg.contains(g)) { hover.hidden = true; return; }
    const keys = (g.dataset.keys || g.dataset.guid).split(' ');
    const rows = rowsOf(keys);
    const st = statusOf(keys), no = numberOf(keys), acc = accOf(keys);
    const name = rows[0] ? rows[0].name : (g.classList.contains('room') ? 'Room' : 'Element');
    hover.innerHTML = `<b>${no ? `${no}. ` : ''}${esc(name)}</b><span>${rows[0] && rows[0].tag ? `${esc(rows[0].tag)}, ` : ''}${st ? (acc ? 'Accepted' : LABEL[st]) : 'Not checked'}</span>`;
    const r = stage.getBoundingClientRect();
    hover.hidden = false;
    const x = Math.min(e.clientX - r.left + 14, r.width - hover.offsetWidth - 8);
    const y = Math.max(8, e.clientY - r.top - hover.offsetHeight - 10);
    hover.style.transform = `translate(${x}px, ${y}px)`;
  });
  stage.addEventListener('pointerleave', () => { hover.hidden = true; });

  const pointers = new Map();
  let moved = false, pinch = 0;
  stage.addEventListener('pointerdown', (e) => {
    if (e.button && e.button !== 0) return;
    stage.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    moved = false;
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); }
  });
  stage.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId) || !vb) return;
    const prev = pointers.get(e.pointerId);
    const r = stage.getBoundingClientRect();
    if (pointers.size === 1) {
      const dx = e.clientX - prev[0], dy = e.clientY - prev[1];
      if (Math.abs(dx) + Math.abs(dy) > 2) { moved = true; stage.classList.add('drag'); }
      vb[0] -= dx * (vb[2] / r.width); vb[1] -= dy * (vb[3] / r.height);
      applyVb();
    }
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch) zoomAt(pinch / d, (a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top);
      pinch = d; moved = true;
    }
  });
  stage.addEventListener('pointerup', (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = 0;
    stage.classList.remove('drag');
    if (moved || pointers.size) return;
    const t = document.elementFromPoint(e.clientX, e.clientY);
    const g = t && t.closest && t.closest('[data-guid]');
    if (g && svg.contains(g)) select((g.dataset.keys || g.dataset.guid).split(' '), g.classList.contains('room') ? 'room' : 'element');
    else if (t && svg.contains(t)) clearSelection();
  });
  stage.addEventListener('pointercancel', (e) => { pointers.delete(e.pointerId); stage.classList.remove('drag'); });
  const resizer = new ResizeObserver(() => { if (!vb || !lastBox) return; vb = fitTo(vb.slice()); fitVb = fitTo(lastBox); applyVb(); });
  resizer.observe(stage);

  return { reset, setPlans, update, focus, hasPlan, locate, markSelected, showMessage, heatImage, pointsFor, get plans() { return plans; } };
}
