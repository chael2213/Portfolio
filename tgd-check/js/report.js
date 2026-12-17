// Printable compliance report: cover details and audit trail, rules used, model readiness,
// summary, marked-up plans and the full issue list. Printed with the browser's "Save as PDF".
import { planSvg } from './plan-svg.js';
import { worstOf, issueOf, acceptedOf, LABEL } from './issues.js';
import { BUILDING_TYPES, STAIR_CATEGORIES, SOURCES, TOOL_VERSION, customSettings, CATEGORIES, COVERAGE, PURPOSE_GROUPS } from './rules.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CATS = CATEGORIES.map((c) => [c.key, c.title]);

export function reportHtml(args) {
  if (args.mode === 'dac') return dacHtml(args);
  if (args.mode === 'fsc') return fscHtml(args);
  return checkHtml(args);
}

function checkHtml({ results, index, settings, summary, fileName, hash, plans, practice, comparison, project }) {
  const now = new Date();
  const date = now.toLocaleString('en-IE', { dateStyle: 'long', timeStyle: 'short' });
  const custom = customSettings(settings);
  const c = index.count;
  const statusOf = (keys) => worstOf(index, keys);
  const numberOf = (keys) => issueOf(index, keys);
  const acc = (keys) => acceptedOf(index, keys);

  const head = `
  <header class="r-head">
    <div class="r-brand">${practice.logo ? `<img src="${esc(practice.logo)}" alt="">` : ''}<div><b>${esc(practice.name || 'Compliance check')}</b><span>Building Regulations check, Parts B, F, G, K, L and M</span></div></div>
    <dl class="r-meta">
      <dt>Project</dt><dd>${esc(summary.displayName || fileName)}</dd>
      <dt>Model file</dt><dd>${esc(fileName)}</dd>
      <dt>Checked</dt><dd>${esc(date)}</dd>
      <dt>Checked by</dt><dd>${esc(practice.checker || 'Not recorded')}</dd>
    </dl>
  </header>`;

  const verdict = c.openFail
    ? `${c.openFail} ${c.openFail === 1 ? 'element fails' : 'elements fail'}${c.openWarn ? ` and ${c.openWarn} ${c.openWarn === 1 ? 'needs' : 'need'} review` : ''}`
    : (c.openWarn ? `Nothing fails. ${c.openWarn} ${c.openWarn === 1 ? 'element needs' : 'elements need'} review` : 'All checked elements pass');

  const summaryHtml = `
  <section class="r-sec">
    <h2>${esc(verdict)}</h2>
    <p class="r-disc"><b>Indicative only.</b> This report reads the data stored in the model. It cannot see what is built or how the model was drawn, and it is not a certificate of compliance. Check the full Technical Guidance Documents and have a competent person review the design.</p>
    <table class="r-tbl"><thead><tr><th>Element type</th><th>Fail</th><th>Review</th><th>Accepted</th><th>Pass</th><th>Excluded</th></tr></thead><tbody>
    ${CATS.filter(([k]) => (results[k] || []).length).map(([k, t]) => { const g = tallyElements(results[k], index.triage); return `<tr><td>${t}</td><td>${g.fail}</td><td>${g.warn}</td><td>${g.acc}</td><td>${g.pass}</td><td>${g.skip}</td></tr>`; }).join('')}
    </tbody></table>
    ${c.accepted ? `<p>${c.accepted} ${c.accepted === 1 ? 'issue has' : 'issues have'} been accepted with a reason and ${c.accepted === 1 ? 'is' : 'are'} listed below.</p>` : ''}
    ${comparison ? `<p>Since the check on ${esc(new Date(comparison.at).toLocaleDateString('en-IE', { dateStyle: 'long' }))}: ${comparison.fixed.length} resolved, ${comparison.added.length} new, ${comparison.still.length} still open.</p>` : ''}
  </section>`;

  const rules = `
  <section class="r-sec">
    <h2>Rules used</h2>
    <p>${esc(BUILDING_TYPES[settings.buildingType])}. ${esc(STAIR_CATEGORIES[settings.stairCategory].label)} stairs unless set per stair. Door clear width estimated as overall width minus ${settings.clearWidthDeduction} mm where the model has no clear-width value.</p>
    <p>${custom.length ? `<b class="r-warn">Custom rules.</b> These values differ from the TGD defaults:` : 'All thresholds are the TGD default values.'}</p>
    ${custom.length ? `<table class="r-tbl"><thead><tr><th>Setting</th><th>Used</th><th>TGD default</th></tr></thead><tbody>${custom.map((x) => `<tr><td>${esc(x.label)}</td><td>${esc(x.value)}</td><td>${esc(x.default)}</td></tr>`).join('')}</tbody></table>` : ''}
    <p class="r-src">Sources: ${Object.values(SOURCES).map((s) => esc(s.title)).join('; ')}.</p>
    <h3 style="font-size:15px;margin:14px 0 6px">What this report covers</h3>
    <table class="r-tbl"><thead><tr><th>Part</th><th>Coverage</th><th>Notes</th></tr></thead><tbody>${COVERAGE.map((c) => `<tr><td>${c.part} ${esc(c.title)}</td><td>${{ partial: 'Partly checked', readiness: 'Data only', none: 'Not checked' }[c.level]}${(c.part === 'B' && settings.checkFire === false) || (c.part === 'L' && settings.checkEnergy === false) ? ' (turned off)' : ''}</td><td>${esc(c.why)}</td></tr>`).join('')}</tbody></table>
  </section>`;

  const readinessRows = results.data.filter((r) => r.status === 'warn');
  const readiness = `
  <section class="r-sec">
    <h2>Model readiness</h2>
    ${readinessRows.length ? `<table class="r-tbl"><thead><tr><th>Item</th><th>Count</th><th>Affects</th><th>How to fix</th></tr></thead><tbody>${readinessRows.map((r) => `<tr><td>${esc(r.name)}</td><td>${esc(r.value)}</td><td>${esc(r.affects)}</td><td>${esc(r.fix)}</td></tr>`).join('')}</tbody></table>` : '<p>The model has the data these checks need.</p>'}
  </section>`;

  const planPages = (plans && plans.storeys.length ? plans.storeys : []).map((p) => {
    const out = planSvg(p, statusOf, { issueOf: numberOf, acceptedOf: acc, showLabels: true });
    return `<section class="r-sec r-plan"><h2>${esc(p.name)} plan</h2><p class="r-cap">Cut ${(p.cutHeight - p.elevation).toFixed(1)} m above floor level. Red clouds fail, dashed clouds need review, grey clouds have been accepted.</p>
      <svg class="planart" viewBox="${out.viewBox.join(' ')}" preserveAspectRatio="xMidYMid meet">${out.svg}</svg></section>`;
  }).join('');

  const issueRows = [];
  for (const [k, t] of CATS) {
    for (const r of results[k] || []) {
      if (r.status === 'pass') continue;
      const no = r.guid ? index.issueNo.get(r.guid) : '';
      const tri = r.guid && index.triage[r.guid];
      issueRows.push(`<tr><td>${no || ''}</td><td>${LABEL[r.status]}</td><td>${esc(t)}</td><td>${esc(r.name)}${r.tag ? `<br><small>${esc(r.tag)}</small>` : ''}</td><td>${esc(r.storey)}</td><td>${esc(r.check || '')}</td><td>${esc(r.value)}</td><td>${esc(r.required)}</td><td>${esc(r.clause || '')}</td><td>${esc(r.note || '')}${r.partial ? `<br><small>Partial check: ${esc(r.partial)}</small>` : ''}${tri ? `<br><b>Accepted:</b> ${esc(tri.reason)}` : ''}</td></tr>`);
    }
  }
  const issues = `
  <section class="r-sec">
    <h2>Issues</h2>
    ${issueRows.length ? `<table class="r-tbl r-issues"><thead><tr><th>No.</th><th>Result</th><th>Type</th><th>Element</th><th>Storey</th><th>Check</th><th>Value</th><th>Required</th><th>Clause</th><th>Notes</th></tr></thead><tbody>${issueRows.join('')}</tbody></table>` : '<p>No issues.</p>'}
  </section>`;

  const audit = `
  <section class="r-sec r-audit">
    <h2>Audit trail</h2>
    <dl class="r-meta">
      <dt>Model file</dt><dd>${esc(fileName)}</dd>
      <dt>File fingerprint (SHA-256)</dt><dd><code>${esc(hash || 'Not available in this browser')}</code></dd>
      <dt>IFC schema</dt><dd>${esc(summary.schema)}</dd>
      <dt>Exported by</dt><dd>${esc(summary.application || 'Not recorded')}</dd>
      <dt>Project ID</dt><dd><code>${esc(summary.projectGuid || '—')}</code></dd>
      <dt>Checked with</dt><dd>TGD Check ${TOOL_VERSION}</dd>
      <dt>Decisions recorded</dt><dd>${Object.keys(project.exclusions).length} excluded, ${Object.keys(project.external).length} doors marked internal or external, ${Object.keys(project.stairCategory).length} stair categories set, ${Object.keys(index.triage).length} issues accepted</dd>
    </dl>
  </section>`;

  return `${head}${summaryHtml}${rules}${readiness}${planPages}${issues}${audit}
  <footer class="r-foot">Indicative only, not a certificate of compliance. ${esc(practice.name || '')} ${esc(date)}. TGD Check ${TOOL_VERSION}.</footer>`;
}

function tallyElements(rows, triage = {}) {
  const worst = new Map();
  const rank = { fail: 3, warn: 2, pass: 1, skip: 0 };
  for (const r of rows) { if (!r.guid) continue; const o = worst.get(r.guid); if (!o || rank[r.status] > rank[o]) worst.set(r.guid, r.status); }
  const t = { fail: 0, warn: 0, pass: 0, skip: 0, acc: 0 };
  for (const [g, s] of worst) t[(s === 'fail' || s === 'warn') && triage[g] ? 'acc' : s]++;
  return t;
}

// ---------------- certificate application drafts ----------------

const TBC = '<span class="r-tbc">[To complete]</span>';
const cell = (v) => `<td>${v == null || v === '' ? '—' : esc(v)}</td>`;
const pill = (st, acc) => `<td>${acc ? 'Accepted' : LABEL[st] || ''}</td>`;
function table(head, rows) {
  if (!rows.length) return '<p>None found in the model.</p>';
  return `<table class="r-tbl"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
}
function draftHead(kind, { summary, fileName, practice }) {
  const date = new Date().toLocaleDateString('en-IE', { dateStyle: 'long' });
  return `
  <header class="r-head">
    <div class="r-brand">${practice.logo ? `<img src="${esc(practice.logo)}" alt="">` : ''}<div><b>${esc(practice.name || 'Draft for review')}</b><span>${esc(kind)}</span></div></div>
    <dl class="r-meta">
      <dt>Project</dt><dd>${esc(summary.displayName || fileName)}</dd>
      <dt>Applicant</dt><dd>${TBC}</dd>
      <dt>Prepared by</dt><dd>${esc(practice.checker || '')} ${practice.checker ? '' : TBC}</dd>
      <dt>Draft date</dt><dd>${esc(date)}</dd>
    </dl>
  </header>
  <p class="r-disc"><b>Draft generated from the model.</b> Schedules below are read from ${esc(fileName)} by TGD Check ${TOOL_VERSION}. Sections marked ${TBC} need information the model does not hold. A competent person must review, complete and sign the application.</p>`;
}
function areas(plans) {
  const out = [];
  for (const p of (plans && plans.storeys) || []) {
    let a = 0;
    for (const s of p.spaces) for (const l of s.loops) { let k = 0; for (let i = 0; i < l.length; i++) { const q = l[i], r = l[(i + 1) % l.length]; k += q[0] * r[1] - r[0] * q[1]; } a += Math.abs(k / 2); }
    out.push({ name: p.name, elevation: p.elevation, area: a });
  }
  return out;
}
function plansHtml(plans, index, { overlayOf } = {}) {
  const statusOf = (keys) => worstOf(index, keys), numberOf = (keys) => issueOf(index, keys), acc = (keys) => acceptedOf(index, keys);
  return ((plans && plans.storeys) || []).map((p) => {
    const ov = overlayOf ? overlayOf(p.name) : null;
    const out = planSvg(p, statusOf, { issueOf: numberOf, acceptedOf: acc, showLabels: true, overlay: ov });
    return `<section class="r-sec r-plan"><h2>${esc(p.name)} plan</h2><p class="r-cap">${ov ? `Shaded by walking distance to the nearest exit: up to ${ov.limits[0]} m, ${ov.limits[0]}–${ov.limits[1]} m, over ${ov.limits[1]} m.` : 'Red clouds fail, dashed clouds need review.'}</p>
      <svg class="planart" viewBox="${out.viewBox.join(' ')}" preserveAspectRatio="xMidYMid meet">${out.svg}</svg></section>`;
  }).join('');
}
function outstanding(results, index, keys) {
  const rows = [];
  for (const k of keys) for (const r of results[k] || []) {
    if (r.status !== 'fail' && r.status !== 'warn') continue;
    const tri = r.guid && index.triage[r.guid];
    rows.push(`<tr><td>${r.guid ? index.issueNo.get(r.guid) || '' : ''}</td>${pill(r.status, tri)}${cell(r.name)}${cell(r.storey)}${cell(r.check)}${cell(r.value)}${cell(r.required)}${cell(r.clause)}<td>${esc(r.note || '')}${tri ? `<br><b>Accepted:</b> ${esc(tri.reason)}` : ''}</td></tr>`);
  }
  return table(['No.', 'Result', 'Element', 'Storey', 'Check', 'Value', 'Required', 'Clause', 'Notes / proposed resolution'], rows);
}
const byGuid = (rows) => { const m = new Map(); for (const r of rows || []) { if (!m.has(r.guid)) m.set(r.guid, []); m.get(r.guid).push(r); } return m; };
const worst = (rows) => rows.reduce((a, r) => (({ fail: 3, warn: 2, pass: 1, skip: 0 })[r.status] > ({ fail: 3, warn: 2, pass: 1, skip: 0 })[a] ? r.status : a), 'skip');
const sign = `
  <section class="r-sec r-audit"><h2>Declaration</h2>
  <p>I confirm that the works described will comply with the requirements of the Building Regulations listed above.</p>
  <dl class="r-meta"><dt>Name</dt><dd>${TBC}</dd><dt>Qualification</dt><dd>${TBC}</dd><dt>Signature</dt><dd>${TBC}</dd><dt>Date</dt><dd>${TBC}</dd></dl></section>`;

function dacHtml(a) {
  const { results, index, settings, summary, plans } = a;
  const fl = areas(plans);
  const total = fl.reduce((x, f) => x + f.area, 0);
  const doors = byGuid(results.doors), space = byGuid(results.space);
  const ext = [], int = [];
  for (const [g, rows] of doors) {
    const r0 = rows[0];
    const le = (space.get(g) || []).find((r) => r.check === 'Leading-edge space');
    const line = `<tr>${cell(r0.tag)}${cell(r0.name)}${cell(r0.storey)}${cell(r0.value)}${cell(r0.required)}${cell(le ? le.value : 'Not measured')}${pill(worst([...rows, ...(le ? [le] : [])]), index.triage[g])}</tr>`;
    (r0.external ? ext : int).push(line);
  }
  const corr = (results.space || []).filter((r) => r.check === 'Corridor width' || r.check === 'Passing places')
    .map((r) => `<tr>${cell(r.name)}${cell(r.storey)}${cell(r.check)}${cell(r.value)}${cell(r.required)}${pill(r.status, index.triage[r.guid])}</tr>`);
  const stairs = [...byGuid((results.stairs || []).filter((r) => r.tag !== 'Ramp'))].map(([g, rows]) => {
    const pick = (c) => (rows.find((r) => r.check === c) || {}).value;
    return `<tr>${cell(rows[0].name)}${cell(rows[0].storey)}${cell(pick('Rise'))}${cell(pick('Going'))}${cell(pick('Width'))}${cell(pick('Headroom'))}${pill(worst(rows), index.triage[g])}</tr>`;
  });
  const ramps = (results.stairs || []).filter((r) => r.tag === 'Ramp').map((r) => `<tr>${cell(r.name)}${cell(r.storey)}${cell(r.value)}${cell(r.required)}${pill(r.status, index.triage[r.guid])}</tr>`);
  const wcs = [...byGuid([...(results.wcs || []), ...(results.space || []).filter((r) => r.check === 'Turning space')])].map(([g, rows]) => {
    const pick = (c) => (rows.find((r) => r.check === c) || {}).value;
    return `<tr>${cell(rows[0].name)}${cell(rows[0].storey)}${cell(pick('Floor area'))}${cell(pick('Turning space'))}${pill(worst(rows), index.triage[g])}</tr>`;
  });
  return `${draftHead('Disability Access Certificate application, compliance report (draft)', a)}
  <section class="r-sec"><h2>1 The building and the works</h2>
    <dl class="r-meta">
      <dt>Description of the works</dt><dd>${TBC}</dd>
      <dt>Building type</dt><dd>${esc(BUILDING_TYPES[settings.buildingType])}</dd>
      <dt>Storeys in the model</dt><dd>${fl.length}</dd>
      <dt>Room area in the model</dt><dd>${Math.round(total)} m² (${fl.map((f) => `${esc(f.name)} ${Math.round(f.area)} m²`).join(', ')})</dd>
      <dt>Guidance followed</dt><dd>${esc(SOURCES.M.title)}, Section 1 (buildings other than dwellings)</dd>
    </dl>
  </section>
  <section class="r-sec"><h2>2 Approach to the building (TGD M 1.1)</h2>
    <p>Site layout, parking, set-down, gradients of approach routes and external steps are not in the model. ${TBC}</p>
    <h3>Ramps in the model</h3>${table(['Ramp', 'Storey', 'Gradient', 'Required', 'Result'], ramps)}
  </section>
  <section class="r-sec"><h2>3 Access into the building (TGD M 1.2)</h2>
    <h3>Entrance and external doors</h3>${table(['ID', 'Door', 'Storey', 'Effective clear width', 'Required', 'Space beside leading edge', 'Result'], ext)}
    <p>Entrance lobbies, door opening forces, vision panels and thresholds: ${TBC}</p>
  </section>
  <section class="r-sec"><h2>4 Circulation within the building (TGD M 1.3)</h2>
    <h3>Internal doors</h3>${table(['ID', 'Door', 'Storey', 'Effective clear width', 'Required', 'Space beside leading edge', 'Result'], int)}
    <h3>Corridors</h3>${table(['Room', 'Storey', 'Check', 'Value', 'Required', 'Result'], corr)}
    <h3>Stairs</h3>${table(['Stair', 'Storey', 'Rise', 'Going', 'Width', 'Headroom', 'Result'], stairs)}
    <p>Lifts, handrails, nosings and visual contrast: ${TBC}</p>
  </section>
  <section class="r-sec"><h2>5 Sanitary facilities (TGD M 1.4)</h2>
    ${table(['Room', 'Storey', 'Floor area', 'Turning space', 'Result'], wcs)}
    <p>Fittings layout, heights, alarms and changing places provision: ${TBC}</p>
  </section>
  <section class="r-sec"><h2>6 Other facilities (TGD M 1.5 and 1.6)</h2><p>Audience and spectator seating, refreshment facilities, sleeping accommodation, switches and outlets, aids to communication: ${TBC}</p></section>
  ${plansHtml(plans, index)}
  <section class="r-sec"><h2>7 Items to resolve</h2>${outstanding(results, index, ['doors', 'space', 'wcs', 'stairs'])}</section>
  ${sign}
  <footer class="r-foot">Draft only. Generated by TGD Check ${TOOL_VERSION} from the model; not an application until reviewed, completed and signed.</footer>`;
}

function fscHtml(a) {
  const { results, index, settings, summary, plans, overlayOf } = a;
  const fl = areas(plans);
  const pg = PURPOSE_GROUPS[settings.purposeGroup] || PURPOSE_GROUPS.office;
  const esc_ = results.escape || [];
  const occ = esc_.filter((r) => r.check === 'Occupancy').map((r) => `<tr>${cell(r.storey)}${cell(r.name)}${cell(r.meta ? r.meta.area.toFixed(1) : '')}${cell(r.meta && r.meta.factor != null ? r.meta.factor : 'Seats')}${cell(r.meta && r.meta.people != null ? r.meta.people : r.value)}${cell(r.meta ? r.meta.factorLabel : '')}</tr>`);
  const travel = esc_.filter((r) => r.check === 'Travel distance').map((r) => `<tr>${cell(r.storey)}${cell(r.name)}${cell(r.value)}${cell(r.required)}${pill(r.status, index.triage[r.guid])}</tr>`);
  const roomExits = esc_.filter((r) => r.check === 'Room exits').map((r) => `<tr>${cell(r.storey)}${cell(r.name)}${cell(r.value)}${cell(r.required)}${pill(r.status, index.triage[r.guid])}</tr>`);
  const storeyExits = esc_.filter((r) => r.kind === 'storey').map((r) => `<tr>${cell(r.storey)}${cell(r.check)}${cell(r.value)}${cell(r.required)}${cell(r.note)}${pill(r.status, index.triage[r.guid])}</tr>`);
  const comps = esc_.filter((r) => r.check === 'Compartment area').map((r) => `<tr>${cell(r.name)}${cell(r.tag)}${cell(r.value)}${cell(r.required)}${pill(r.status, index.triage[r.guid])}</tr>`);
  const fire = (results.fire || []).map((r) => `<tr>${cell(r.tag)}${cell(r.name)}${cell(r.storey)}${cell(r.value)}${cell(r.required)}${pill(r.status, index.triage[r.guid])}</tr>`);
  const pens = (results.services || []).filter((r) => r.kind === 'penetration').map((r) => `<tr>${cell(r.name)}${cell(r.tag)}${cell(r.storey)}${cell(r.required)}${cell(r.value)}${pill(r.status, index.triage[r.guid])}</tr>`);
  const people = esc_.filter((r) => r.kind === 'storey' && r.meta).reduce((x, r) => x + (r.check === 'Number of exits' ? r.meta.people : 0), 0);
  const top = fl.length ? Math.max(...fl.map((f) => f.elevation)) - Math.min(...fl.map((f) => f.elevation)) : 0;
  return `${draftHead('Fire Safety Certificate application, compliance report (draft)', a)}
  <section class="r-sec"><h2>1 The building</h2>
    <dl class="r-meta">
      <dt>Description of the works</dt><dd>${TBC}</dd>
      <dt>Purpose group</dt><dd>${esc(pg.label)}</dd>
      <dt>Storeys</dt><dd>${fl.length} (${fl.map((f) => `${esc(f.name)} ${Math.round(f.area)} m²`).join(', ')})</dd>
      <dt>Height of top storey above the lowest</dt><dd>${top.toFixed(1)} m ${TBC}</dd>
      <dt>Sprinklers</dt><dd>${settings.sprinklered ? 'Yes' : 'No'}</dd>
      <dt>Occupancy from the model</dt><dd>${people} people (TGD B Table 2)</dd>
      <dt>Guidance followed</dt><dd>${esc(SOURCES.B.title)}</dd>
    </dl>
  </section>
  <section class="r-sec"><h2>2 B1 Means of escape</h2>
    <h3>Occupancy</h3>${table(['Storey', 'Room', 'Area m²', 'm² per person', 'People', 'Basis'], occ)}
    <h3>Travel distances</h3><p>Measured as walking distance over the floor plans, around walls and through doors, ignoring furniture. Limits for purpose group ${esc(pg.label)}: ${settings.travelOneWay} m in one direction, ${settings.travelTwoWay} m in more than one direction (Table 3).</p>
    ${table(['Storey', 'Room', 'Distance', 'Limit', 'Result'], travel)}
    <h3>Exits from rooms</h3>${table(['Storey', 'Room', 'Doors', 'Required', 'Result'], roomExits)}
    <h3>Storey exits</h3>${table(['Storey', 'Check', 'Value', 'Required', 'Exits', 'Result'], storeyExits)}
    <p>Protected stairways, lobbies, final exits, emergency lighting, signage and the fire alarm system: ${TBC}</p>
  </section>
  ${plansHtml(plans, index, { overlayOf })}
  <section class="r-sec"><h2>3 B2 Internal fire spread (linings)</h2><p>Classification of wall and ceiling linings: ${TBC}</p></section>
  <section class="r-sec"><h2>4 B3 Internal fire spread (structure)</h2>
    <p>Fire resistance of the structure: ${TBC}</p>
    <h3>Compartments</h3>${table(['Compartment', 'Rooms', 'Floor area', 'Limit (Table 15)', 'Result'], comps)}
    <h3>Fire doors</h3>${table(['ID', 'Door', 'Storey', 'Door rating', 'Required', 'Result'], fire)}
    <h3>Services through fire-resisting construction</h3>${results.services && results.services.length ? table(['Service', 'Crossing', 'Storey', 'Required', 'Fire stopping modelled', 'Result'], pens) : `<p>No services model was linked. ${TBC}</p>`}
    <p>Cavity barriers and concealed spaces: ${TBC}</p>
  </section>
  <section class="r-sec"><h2>5 B4 External fire spread</h2><p>Boundary distances, unprotected areas and external surfaces: ${TBC}</p></section>
  <section class="r-sec"><h2>6 B5 Access and facilities for the fire service</h2><p>Vehicle access, hydrants, firefighting shafts and dry risers: ${TBC}</p></section>
  <section class="r-sec"><h2>7 Items to resolve</h2>${outstanding(results, index, ['escape', 'fire', 'services'])}</section>
  ${sign}
  <footer class="r-foot">Draft only. Generated by TGD Check ${TOOL_VERSION} from the model; not an application until reviewed, completed and signed.</footer>`;
}
