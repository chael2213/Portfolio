import { defaultSettings, customSettings, STAIR_CATEGORIES, BUILDING_TYPES, SOURCES, TOOL_VERSION, CATEGORIES, COVERAGE, U_LIMITS, PURPOSE_GROUPS } from './rules.js';
import { TESTS, EXAMPLES, validateRule } from './practice.js';
import { createEngine } from './engine.js';
import { createPlanView } from './plan-view.js';
import { indexResults, LABEL, RANK } from './issues.js';
import { store, compareRuns } from './store.js';
import { reportHtml } from './report.js';
import { buildBcf, readBcf, topicGuid, CLOSED } from './bcf.js';

{
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const LAST_SETTINGS = 'tgd-check-settings-v1';

  // tabs: every result category, then model readiness
  const COLS = {
    doors: ['Door', 'Effective clear width'], guarding: ['Railing', 'Height'], wcs: ['Room', 'Floor area'],
    fire: ['Door', 'Door rating'], energy: ['Construction type', 'U-value'],
  };
  const DATA_TAB = { key: 'data', title: 'Model readiness', noun: ['item', 'items'] };
  const CHECK_TABS = CATEGORIES;
  let TABS = [...CATEGORIES, DATA_TAB];
  // fire stopping appears once a services model is linked; practice rules once the practice has some
  function visibleTabs() {
    return [...CATEGORIES.filter((t) => (t.key !== 'services' || linked.length || (results && results.services.length)) && (t.key !== 'practice' || store.rules.length)), DATA_TAB];
  }
  const MULTI_HEAD = { stairs: 'Stair or ramp', space: 'Element', escape: 'Room or storey', services: 'Crossing', practice: 'Element' };
  const partName = (doc) => ({ M: 'TGD M', K: 'TGD K', B: 'TGD B', F: 'TGD F', G: 'TGD G', L: 'TGD L', L2: 'TGD L' }[doc] || 'Practice rule');

  // ---------- state ----------
  let settings = loadLastSettings();
  let summary = null, fileName = '', hash = null, isSample = false;
  let project = null, projectId = null;
  let results = null, index = null, plans = null, comparison = null;
  let view = { tab: 'doors', status: 'all', storey: 'all', q: '' };
  let highlightGuid = null;
  let linked = [];
  let plansReady = null;
  const expanded = new Set();
  let selectedKeys = null;

  function loadLastSettings() {
    try { const s = JSON.parse(localStorage.getItem(LAST_SETTINGS) || 'null'); if (s && s.buildingType) return { ...defaultSettings(s.buildingType), ...s }; } catch { /* ignore */ }
    return defaultSettings('nondwelling');
  }
  function persist() {
    try { localStorage.setItem(LAST_SETTINGS, JSON.stringify(settings)); } catch { /* ignore */ }
    if (project && !isSample) { project.settings = settings; store.saveProject(); }
  }
  const ctx = () => (project ? { exclusions: project.exclusions, external: project.external, stairCategory: project.stairCategory } : {});
  const activeRules = () => store.rules.filter((r) => r.enabled !== false);

  // ---------- dialogs ----------
  function openDialog(d) { try { d.showModal(); } catch { d.setAttribute('open', ''); } }
  function closeDialog(d) { try { d.close(); } catch { d.removeAttribute('open'); } }
  for (const d of document.querySelectorAll('dialog')) {
    d.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => closeDialog(d)));
    if (d.id !== 'ack' && d.id !== 'setup') d.addEventListener('click', (e) => { if (e.target === d) closeDialog(d); });
  }

  // ---------- rules dialog ----------
  const catOptions = (sel) => Object.entries(STAIR_CATEGORIES).map(([k, c]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${esc(c.label)}</option>`).join('');
  $('stairCategory').innerHTML = catOptions(settings.stairCategory);
  $('setupStairs').innerHTML = catOptions('semipublic');
  const numFields = ['externalDoorMin', 'internalDoorMin', 'clearWidthDeduction'];
  const NEW_NUM = ['corridorMin', 'headroomMin', 'stairWidthMin', 'travelOneWay', 'travelTwoWay', 'compartmentMinRating', 'defaultLoadFactor', 'purgeDivisor', 'openablePct'];
  const NEW_BOOL = ['checkGeometry', 'checkEscape', 'sprinklered', 'uFromLayers', 'checkVent', 'checkHygiene'];
  const NEW_TEXT = ['corridorPattern', 'stairSpacePattern', 'ventExcludePattern'];
  $('purposeGroup').innerHTML = Object.entries(PURPOSE_GROUPS).map(([k, g]) => `<option value="${k}">${esc(g.label)}</option>`).join('');
  const stairHint = () => {
    const c = STAIR_CATEGORIES[settings.stairCategory];
    $('stairHint').textContent = `Rise up to ${c.maxRise} mm, going at least ${c.minGoing} mm, pitch up to ${c.maxPitch}°, 2R + G ${settings.gaitMin}–${settings.gaitMax} mm.`;
  };
  function fillSettings() {
    for (const r of document.querySelectorAll('input[name=buildingType]')) r.checked = r.value === settings.buildingType;
    for (const f of numFields) $(f).value = settings[f];
    $('doorExcludePattern').value = settings.doorExcludePattern;
    $('stairCategory').value = settings.stairCategory;
    $('checkAmbulant').checked = settings.checkAmbulant;
    $('wcMinArea').value = String(settings.wcMinArea);
    for (const k of ['checkFire', 'checkGuarding', 'checkEnergy']) $(k).checked = settings[k] !== false;
    for (const k of ['guardStairMin', 'guardOtherMin', 'guardExternalMin']) $(k).value = settings[k];
    for (const k of NEW_NUM) $(k).value = settings[k];
    for (const k of NEW_BOOL) $(k).checked = k === 'sprinklered' ? !!settings[k] : settings[k] !== false;
    for (const k of NEW_TEXT) $(k).value = settings[k];
    $('turningSize').value = String(settings.turningSize);
    $('purposeGroup').value = settings.purposeGroup;
    $('checkEscape').disabled = settings.buildingType === 'dwelling';
    const U = U_LIMITS[settings.buildingType];
    $('uHint').textContent = `Walls ${U.wall[0]}, pitched roofs ${U.pitchedRoof[0]}, flat roofs ${U.flatRoof[0]}, floors ${U.groundFloor[0]}, windows and doors ${U.window[0]}${settings.buildingType === 'dwelling' ? '' : `, curtain walling ${U.curtainWall[0]}`} W/m²K (TGD L Table 1, area-weighted averages).`;
    stairHint();
    renderRulesSummary();
  }
  function renderRulesSummary() {
    const cat = STAIR_CATEGORIES[settings.stairCategory].label.replace(/ \(.*\)/, '').toLowerCase();
    const custom = customSettings(settings);
    const per = project ? Object.keys(project.external).length + Object.keys(project.stairCategory).length : 0;
    const parts = ['M', 'K', (settings.checkFire !== false || (settings.checkEscape !== false && settings.buildingType !== 'dwelling')) && 'B', settings.checkEnergy !== false && 'L', settings.checkVent !== false && 'F', settings.checkHygiene !== false && 'G'].filter(Boolean).sort().map((p) => `TGD ${p}`).join(', ')
      + (activeRules().length ? ` and ${plural(activeRules().length, 'practice rule', 'practice rules')}` : '');
    $('rulesSummary').innerHTML = `${esc(BUILDING_TYPES[settings.buildingType])}, ${esc(cat)} stairs by default. Checking ${esc(parts)}.`
      + (custom.length ? `<br><span class="changed">Custom rules: ${esc(custom.map((c) => c.label.toLowerCase()).join(', '))}</span>` : '')
      + (per ? `<br><span class="changed">${plural(per, 'element has', 'elements have')} its own setting</span>` : '');
  }
  function changed() { persist(); renderRulesSummary(); runCheck(); }
  for (const r of document.querySelectorAll('input[name=buildingType]')) {
    r.addEventListener('change', () => {
      const keep = { clearWidthDeduction: settings.clearWidthDeduction, doorExcludePattern: settings.doorExcludePattern, wcMinArea: settings.wcMinArea };
      settings = { ...defaultSettings(r.value), ...keep };
      fillSettings(); changed();
    });
  }
  for (const f of numFields) $(f).addEventListener('input', () => { const v = parseFloat($(f).value); if (Number.isFinite(v)) { settings[f] = v; changed(); } });
  $('doorExcludePattern').addEventListener('input', () => { try { new RegExp($('doorExcludePattern').value, 'i'); } catch { return; } settings.doorExcludePattern = $('doorExcludePattern').value; changed(); });
  $('stairCategory').addEventListener('change', () => { settings.stairCategory = $('stairCategory').value; stairHint(); changed(); });
  $('checkAmbulant').addEventListener('change', () => { settings.checkAmbulant = $('checkAmbulant').checked; changed(); });
  $('wcMinArea').addEventListener('change', () => { settings.wcMinArea = parseFloat($('wcMinArea').value); changed(); });
  for (const k of ['checkFire', 'checkGuarding', 'checkEnergy']) $(k).addEventListener('change', () => { settings[k] = $(k).checked; changed(); });
  for (const k of ['guardStairMin', 'guardOtherMin', 'guardExternalMin']) $(k).addEventListener('input', () => { const v = parseFloat($(k).value); if (Number.isFinite(v)) { settings[k] = v; changed(); } });
  for (const k of NEW_NUM) $(k).addEventListener('input', () => { const v = parseFloat($(k).value); if (Number.isFinite(v)) { settings[k] = v; changed(); } });
  for (const k of NEW_BOOL) $(k).addEventListener('change', () => { settings[k] = $(k).checked; changed(); });
  for (const k of NEW_TEXT) $(k).addEventListener('input', () => { try { new RegExp($(k).value, 'i'); } catch { return; } settings[k] = $(k).value; changed(); });
  $('turningSize').addEventListener('change', () => { const v = $('turningSize').value; settings.turningSize = v === 'auto' ? 'auto' : Number(v); changed(); });
  $('purposeGroup').addEventListener('change', () => {
    const g = PURPOSE_GROUPS[$('purposeGroup').value];
    settings.purposeGroup = $('purposeGroup').value;
    [settings.travelOneWay, settings.travelTwoWay] = g.travel;
    $('travelOneWay').value = g.travel[0]; $('travelTwoWay').value = g.travel[1];
    changed();
  });
  $('reset').addEventListener('click', () => { settings = defaultSettings(settings.buildingType); fillSettings(); changed(); });
  $('editRules').addEventListener('click', () => openDialog($('rules')));

  // ---------- first-use acknowledgement ----------
  $('ack').addEventListener('cancel', (e) => e.preventDefault());
  $('ackBox').addEventListener('change', () => { $('ackGo').disabled = !$('ackBox').checked; });
  $('ackGo').addEventListener('click', () => { store.setAck(); closeDialog($('ack')); $('file').focus(); });

  // ---------- practice details ----------
  function fillPractice() {
    const p = store.practice;
    $('pName').value = p.name; $('pChecker').value = p.checker;
    $('pLogoPrev').hidden = !p.logo; $('pLogoClear').hidden = !p.logo;
    if (p.logo) $('pLogoPrev').src = p.logo;
  }
  $('openPractice').addEventListener('click', () => { fillPractice(); $('pMsg').textContent = ''; openDialog($('practice')); });
  $('pName').addEventListener('input', () => store.setPractice({ name: $('pName').value }));
  $('pChecker').addEventListener('input', () => store.setPractice({ checker: $('pChecker').value }));
  $('pLogo').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (f.size > 200 * 1024) { $('pMsg').textContent = 'That logo is larger than 200 KB. Save a smaller version and try again.'; return; }
    const rd = new FileReader();
    rd.onload = () => { if (!store.setPractice({ logo: rd.result })) $('pMsg').textContent = 'The logo could not be saved in this browser.'; fillPractice(); };
    rd.readAsDataURL(f);
  });
  $('pLogoClear').addEventListener('click', () => { store.setPractice({ logo: '' }); fillPractice(); });

  // ---------- help ----------
  function showHelp(tab) {
    for (const b of $('helpTabs').querySelectorAll('[role=tab]')) {
      const on = b.id === `ht-${tab}`;
      b.setAttribute('aria-selected', on);
      $(b.getAttribute('aria-controls')).hidden = !on;
    }
    if (!$('help').open) openDialog($('help'));
  }
  const LEVEL = { partial: 'Partly checked', readiness: 'Data only', none: 'Not checkable from a model' };
  $('coverage').innerHTML = `<table class="cov"><thead><tr><th>Part</th><th>Coverage</th><th>What TGD Check does</th></tr></thead><tbody>${COVERAGE.map((c) => `<tr><td><b>${c.part}</b> ${esc(c.title)}</td><td><span class="lvl ${c.level}">${LEVEL[c.level]}</span></td><td>${esc(c.why)}</td></tr>`).join('')}</tbody></table>`;
  $('openHelp').addEventListener('click', () => showHelp('export'));
  $('readyHelp').addEventListener('click', () => showHelp('export'));
  $('helpTabs').addEventListener('click', (e) => { const b = e.target.closest('[role=tab]'); if (b) showHelp(b.id.slice(3)); });
  $('forgetAll').addEventListener('click', () => {
    try { localStorage.removeItem('tgd-check-v2'); localStorage.removeItem(LAST_SETTINGS); } catch { /* ignore */ }
    $('forgetMsg').textContent = 'Everything saved by TGD Check in this browser has been deleted. Reload the page to start fresh.';
  });

  // ---------- opening models ----------
  function setStatus(msg, err = false) { $('status').textContent = msg; $('status').classList.toggle('err', err); }

  const engine = createEngine({
    onProgress(stage, pct) {
      planView.showMessage(`<strong>${esc(stage)}…</strong><div class="prog" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct * 100)}" aria-label="${esc(stage)}"><i style="width:${Math.round(pct * 100)}%"></i></div><button class="ghost" type="button" data-cancel>Cancel</button>`);
    },
    onOpened(m) { opened(m); },
    onError(message) {
      setStatus(`${fileName} could not be read: ${message}`, true);
      planView.showMessage(`<strong>This file could not be read</strong><span>${esc(message)}</span><span>Export the model from Revit again (File › Export › IFC) and open the new file.</span>`);
    },
  });
  $('planMsg').addEventListener('click', (e) => {
    if (!e.target.closest('[data-cancel]')) return;
    engine.cancel();
    setStatus('Opening was cancelled.');
    planView.showMessage('<strong>Opening was cancelled</strong><span>Open another IFC file, or drop one anywhere on this page.</span>');
  });

  let openStarted = 0;
  function openInput(input) {
    isSample = !!input.sample;
    fileName = input.name;
    openStarted = performance.now();
    $('fileName').textContent = input.name;
    $('modelFacts').textContent = input.file ? `${(input.file.size / 1048576).toFixed(1)} MB` : '';
    setStatus(isSample ? 'Reading the sample model…' : `Reading ${input.name}…`);
    $('resultCell').hidden = true; $('readyCell').hidden = true;
    results = null; index = null; plans = null; comparison = null; selectedKeys = null;
    linked = []; plansReady = null; renderLinked();
    planView.reset(null);
    renderInfo(null);
    engine.open(input);
  }

  async function loadFile(file) {
    if (!file) return;
    if (!/\.(ifc|ifczip)$/i.test(file.name)) { setStatus(`${file.name} is not an IFC file. Export the model from Revit as IFC (File › Export › IFC) and open the .ifc or .ifczip.`, true); return; }
    openInput({ file, name: file.name });
  }
  $('file').addEventListener('change', (e) => { loadFile(e.target.files[0]); e.target.value = ''; });
  let dragDepth = 0;
  document.addEventListener('dragenter', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { dragDepth++; document.body.classList.add('dropping'); } });
  document.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) document.body.classList.remove('dropping'); });
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', (e) => { e.preventDefault(); dragDepth = 0; document.body.classList.remove('dropping'); if (e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]); });

  function opened(m) {
    summary = m.summary; hash = m.hash;
    const ms = performance.now() - openStarted;
    const facts = [summary.schema, summary.units.replace('MILLIMETRE', 'mm').replace('METRE', 'metres').toLowerCase(), plural(summary.storeys, 'storey', 'storeys'), plural(summary.doors, 'door', 'doors'), plural(summary.rooms, 'room', 'rooms')];
    const pn = [summary.projectName, summary.buildingName].find((n) => n && n.length > 4 && !/^[\d\s.-]+$/.test(n) && !/default|unnamed|^project (number|name)$|^building name$/i.test(n.trim()));
    summary.displayName = pn || fileName.replace(/\.(ifc|ifczip)$/i, '');
    $('modelFacts').textContent = (pn ? `${pn}. ` : '') + facts.join(', ') + (m.inner ? `. Unzipped ${m.inner}.` : '');
    setStatus(isSample ? 'This is a sample model. Open your own IFC file to check it.' : `${fileName}, read in ${ms < 1000 ? `${Math.max(1, Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)} s`}.`);

    if (isSample) {
      project = { exclusions: {}, external: {}, stairCategory: {}, triage: {}, comments: {} };
      renderLinked();
      projectId = null;
      settings = defaultSettings('nondwelling');
      fillSettings();
      runCheck(true);
      return;
    }
    projectId = summary.projectGuid || hash || fileName;
    project = store.project(projectId);
    if (project.settings && project.setupDone) {
      settings = { ...defaultSettings(project.settings.buildingType), ...project.settings };
      fillSettings();
      setStatus(`${$('status').textContent} Using this project's saved rules and decisions.`);
      runCheck(true);
    } else {
      // ask the setup questions before showing any results
      const sug = summary.suggestion;
      $('setupFile').textContent = `${fileName}: ${facts.join(', ')}.`;
      for (const r of document.querySelectorAll('input[name=setupType]')) r.checked = r.value === sug.type;
      $('setupHint').textContent = `Suggested from the model: ${sug.reason}`;
      $('setupStairs').value = sug.type === 'dwelling' ? 'private' : 'semipublic';
      planView.showMessage('<strong>Waiting for setup</strong><span>Answer the setup questions to check the model.</span>');
      openDialog($('setup'));
    }
  }
  for (const r of document.querySelectorAll('input[name=setupType]')) r.addEventListener('change', () => { $('setupStairs').value = r.value === 'dwelling' ? 'private' : 'semipublic'; });
  $('setup').addEventListener('cancel', (e) => e.preventDefault());
  $('setupGo').addEventListener('click', () => {
    const type = document.querySelector('input[name=setupType]:checked')?.value || 'nondwelling';
    const keep = { clearWidthDeduction: settings.clearWidthDeduction, wcMinArea: settings.wcMinArea };
    settings = { ...defaultSettings(type), ...keep, stairCategory: $('setupStairs').value };
    project.setupDone = true;
    persist();
    fillSettings();
    closeDialog($('setup'));
    runCheck(true);
  });

  let runSeq = 0;
  async function runCheck(first = false) {
    if (!summary) return;
    const seq = ++runSeq;
    const r = await engine.run(settings, ctx(), activeRules()).catch((e) => { setStatus(e.message, true); return null; });
    if (!r || seq !== runSeq) return;
    results = r;
    index = indexResults(results, project.triage);
    renderAll();
    planView.update(index, results.overlays);
    if (selectedKeys) renderInfo(selectedKeys);
    if (first) {
      planView.showMessage('<strong>Drawing floor plans…</strong><div class="prog"><i style="width:90%"></i></div>');
      plansReady = engine.plans();
      plans = await plansReady;
      if (seq !== runSeq && !plans) return;
      planView.setPlans(plans, index, summary.north);
      // the checks that measure the plans run once the plans exist
      const before = $('status').textContent;
      setStatus(`${before} Measuring the plans…`);
      const full = await engine.run(settings, ctx(), activeRules()).catch((e) => { setStatus(e.message, true); return null; });
      if ($('status').textContent.endsWith('Measuring the plans…')) setStatus(before);
      if (full && seq === runSeq) {
        results = full;
        index = indexResults(results, project.triage);
        if (!isSample) {
          const current = {};
          for (const g of index.order) { const st = index.worst.get(g); if ((st === 'fail' || st === 'warn') && !project.triage[g]) current[g] = { name: (index.rows.get(g)[0] || {}).name, status: st }; }
          comparison = compareRuns(project.last, current);
          project.last = { at: new Date().toISOString(), file: fileName, issues: current };
          store.saveProject();
        }
        renderAll();
        planView.update(index, results.overlays);
        if (selectedKeys) renderInfo(selectedKeys);
      }
      renderTable();
    }
  }

  // ---------- title block ----------
  function renderAll() {
    renderRulesSummary();
    const warnData = results.data.filter((r) => r.status === 'warn');
    $('readyCell').hidden = !warnData.length;
    $('readiness').innerHTML = warnData.length
      ? `<p style="margin:0 0 8px">Some checks need data this model does not have:</p><ul>${warnData.map((r) => `<li><b>${esc(r.name)}:</b> ${esc(r.value)}. ${esc(r.fix)}</li>`).join('')}</ul>`
      : '';

    $('resultCell').hidden = false;
    const c = index.count;
    $('verdict').textContent = c.openFail
      ? `${plural(c.openFail, 'element fails', 'elements fail')}${c.openWarn ? `, ${c.openWarn} to review` : ''}`
      : (c.openWarn ? `Nothing fails. ${plural(c.openWarn, 'element needs', 'elements need')} review` : `No open issues`);
    $('verdictSub').textContent = [c.accepted && `${c.accepted} accepted`, `${c.pass} pass`, c.skip && `${c.skip} excluded`].filter(Boolean).join(', ') + '.';
    if (comparison) {
      const d = new Date(comparison.at).toLocaleString('en-IE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
      const names = (list) => list.map((g) => comparison.names[g]?.name).filter(Boolean).slice(0, 6).join(', ');
      $('compare').hidden = false;
      $('compare').innerHTML = `Since the last check (${esc(d)}): <b>${comparison.fixed.length} resolved</b>, ${comparison.added.length} new, ${comparison.still.length} still open.`
        + (comparison.fixed.length ? `<br><small>Resolved: ${esc(names(comparison.fixed))}</small>` : '') + (comparison.added.length ? `<br><small>New: ${esc(names(comparison.added))}</small>` : '');
    } else $('compare').hidden = true;

    TABS = visibleTabs();
    if (!TABS.some((t) => t.key === view.tab)) view.tab = 'doors';
    $('cats').innerHTML = CHECK_TABS.filter((tab) => results[tab.key].length || ['doors', 'stairs', 'wcs'].includes(tab.key)).map((tab) => {
      const g = elementTally(results[tab.key]);
      const n = g.total || 1;
      const seg = ['fail', 'warn', 'pass', 'skip'].map((s) => g[s] ? `<i style="width:${(g[s] / n) * 100}%;background:var(--${s})"></i>` : '').join('');
      const txt = g.total ? [g.fail && `<span class="f">${g.fail} fail</span>`, g.warn && `<span class="w">${g.warn} review</span>`, g.pass && `${g.pass} pass`, g.skip && `${g.skip} excluded`].filter(Boolean).join(', ') : 'none found';
      return `<button class="cat" type="button" data-tab="${tab.key}"><b>${esc(tab.title)}</b><span class="counts">${txt}</span><span class="bar">${seg}</span></button>`;
    }).join('');
    renderTabs();
    renderTable();
  }

  function elementTally(rows) {
    const worst = new Map();
    for (const r of rows) { if (!r.guid) continue; const o = worst.get(r.guid); if (!o || RANK[r.status] > RANK[o]) worst.set(r.guid, r.status); }
    const t = { fail: 0, warn: 0, pass: 0, skip: 0, total: worst.size };
    for (const [g, s] of worst) { if ((s === 'fail' || s === 'warn') && index.triage[g]) continue; t[s]++; }
    return t;
  }

  // ---------- selected element ----------
  function clauseLink(r) {
    if (!r.clause) return '';
    const src = SOURCES[r.doc];
    return src ? `<a class="clause" href="${esc(src.url)}" target="_blank" rel="noopener" title="${esc(src.title)}">${esc(r.clause)}</a>` : esc(r.clause);
  }

  function renderInfo(keys) {
    selectedKeys = keys;
    const info = $('planInfo');
    if (!keys || !index) { info.innerHTML = '<p class="empty-info">Select an issue tag, door, stair or room on the plan to see its checks.</p>'; return; }
    const rows = keys.flatMap((k) => index.rows.get(k) || []);
    if (!rows.length) { info.innerHTML = '<h3>Not checked</h3><p class="sub">No rule checks this element.</p>'; return; }
    const r0 = rows[0];
    const guid = r0.guid;
    const st = index.worst.get(guid), no = index.issueNo.get(guid), tri = index.triage[guid];
    const list = rows.map((r) => `<li><span class="pill ${r.status}">${LABEL[r.status]}</span><span>${esc(r.check)}: ${esc(r.value)}${r.required && r.required !== '—' ? `, needs ${esc(r.required)}` : ''}${r.estimated ? ' <span class="badge">Estimated</span>' : ''}</span><small>${clauseLink(r)}${r.note ? `${r.clause ? '. ' : ''}${esc(r.note)}` : ''}</small></li>`).join('');
    const sources = [...new Set(rows.map((r) => r.source).filter(Boolean))];
    const excluded = r0.excludedBy === 'user';
    const resolution = excluded ? 'na' : (tri ? 'accepted' : 'open');
    const reason = excluded ? (project.exclusions[guid] || '') : (tri ? tri.reason : '');
    let extra = '';
    if (r0.kind === 'door') {
      const fromModel = r0.externalFromModel == null ? 'not set, treated as internal' : (r0.externalFromModel ? 'external' : 'internal');
      const cur = project.external[guid];
      extra = `<label>Door type<select data-act="external"><option value=""${cur == null ? ' selected' : ''}>As in the model (${fromModel})</option><option value="int"${cur === false ? ' selected' : ''}>Internal</option><option value="ext"${cur === true ? ' selected' : ''}>External or entrance</option></select></label>`;
    } else if (r0.kind === 'stair') {
      const cur = project.stairCategory[r0.stairGuid] || '';
      extra = `<label>Stair category<select data-act="category"><option value=""${!cur ? ' selected' : ''}>Default (${esc(STAIR_CATEGORIES[settings.stairCategory].label)})</option>${Object.entries(STAIR_CATEGORIES).map(([k, c]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}</select></label>`;
    }
    info.innerHTML = `
      <h3 tabindex="-1" id="infoTitle">${no ? `<span class="issue-no ${tri ? 'acc' : st}">${no}</span>` : ''}${esc(r0.name)}</h3>
      <p class="sub">${esc([r0.tag && (hasId(r0) ? `ID ${r0.tag}` : r0.tag), r0.storey].filter(Boolean).join(', '))}${r0.tag && hasId(r0) ? ` <button class="copyid" type="button" data-copy="${esc(r0.tag)}">Copy ID</button>` : ''}</p>
      ${r0.instances ? `<p class="src">${r0.instances.length} ${r0.instances.length === 1 ? 'element uses' : 'elements use'} this type. A decision here applies to the type.</p>` : ''}
      <ul>${list}</ul>
      ${r0.partial ? `<p class="partial"><b>Partial check.</b> ${esc(r0.partial)}</p>` : ''}
      ${(project.comments[guid] || []).length ? `<ul class="comments" aria-label="Comments from BCF">${project.comments[guid].map((c) => `<li><b>${esc(c.author || 'Unknown')}</b>, ${esc((c.date || '').slice(0, 10))}: ${esc(c.text)}</li>`).join('')}</ul>` : ''}
      ${sources.length ? `<p class="src">Values from ${esc(sources.join(', '))}</p>` : ''}
      ${isSample ? '<p class="src">Decisions are not saved for the sample model.</p>' : ''}
      <div class="decide">
        ${extra}
        <label>Decision<select data-act="resolution">
          <option value="open"${resolution === 'open' ? ' selected' : ''}>Open</option>
          <option value="accepted"${resolution === 'accepted' ? ' selected' : ''}${st === 'fail' || st === 'warn' ? '' : ' disabled'}>Accepted, with a reason</option>
          <option value="na"${resolution === 'na' ? ' selected' : ''}>Not applicable, exclude from checks</option>
        </select></label>
        <label data-reason ${resolution === 'open' ? 'hidden' : ''}>Reason<textarea data-act="reason" placeholder="For example: existing building, dispensation granted">${esc(reason)}</textarea></label>
        <div class="row"><button class="primary" type="button" data-act="save">Save decision</button><button class="ghost" type="button" data-act="toTable">Show in issue register</button></div>
        <span class="saved" data-saved role="status"></span>
      </div>`;
  }

  $('planInfo').addEventListener('change', (e) => {
    const act = e.target.dataset.act;
    const r0 = selectedKeys && selectedKeys.flatMap((k) => index.rows.get(k) || [])[0];
    if (!r0) return;
    if (act === 'resolution') $('planInfo').querySelector('[data-reason]').hidden = e.target.value === 'open';
    if (act === 'external') {
      if (e.target.value === '') delete project.external[r0.guid]; else project.external[r0.guid] = e.target.value === 'ext';
      afterDecision('Door type saved');
    }
    if (act === 'category') {
      if (e.target.value === '') delete project.stairCategory[r0.stairGuid]; else project.stairCategory[r0.stairGuid] = e.target.value;
      afterDecision('Stair category saved');
    }
  });
  $('planInfo').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act],[data-copy]');
    if (!b) return;
    if (b.dataset.copy) { copyText(b.dataset.copy, `Copied ID ${b.dataset.copy}. In Revit use Manage › Select by ID.`); return; }
    const r0 = selectedKeys && selectedKeys.flatMap((k) => index.rows.get(k) || [])[0];
    if (!r0) return;
    if (b.dataset.act === 'toTable') { showInRegister(r0.guid); return; }
    if (b.dataset.act === 'save') {
      const res = $('planInfo').querySelector('[data-act=resolution]').value;
      const reason = $('planInfo').querySelector('[data-act=reason]').value.trim();
      if (res !== 'open' && !reason) { $('planInfo').querySelector('[data-saved]').textContent = 'Add a reason so others know why.'; $('planInfo').querySelector('[data-act=reason]').focus(); return; }
      const g = r0.guid;
      delete project.triage[g]; delete project.exclusions[g];
      if (res === 'accepted') project.triage[g] = { reason, by: store.practice.checker || '', at: new Date().toISOString() };
      if (res === 'na') project.exclusions[g] = reason;
      afterDecision('Decision saved');
    }
  });
  function afterDecision(msg) {
    if (!isSample) store.saveProject();
    runCheck().then(() => {
      const s = $('planInfo').querySelector('[data-saved]');
      if (s) s.textContent = isSample ? `${msg} for this session.` : `${msg}.`;
    });
  }

  // ---------- issue register ----------
  function renderTabs() {
    $('tabs').innerHTML = TABS.map((tab) => {
      const g = tab.key === 'data' ? { fail: 0, warn: results.data.filter((r) => r.status === 'warn').length } : elementTally(results[tab.key]);
      const sel = tab.key === view.tab;
      return `<button role="tab" type="button" id="tab-${tab.key}" aria-controls="panel" data-tab="${tab.key}" aria-selected="${sel}" tabindex="${sel ? 0 : -1}">${esc(tab.title)}${g.fail ? `<em>${g.fail}</em>` : (tab.key === 'data' && g.warn ? `<em style="color:var(--warn)">${g.warn}</em>` : '')}</button>`;
    }).join('');
    $('panel').setAttribute('aria-labelledby', `tab-${view.tab}`);
    const rows = registerRows();
    const t = { fail: 0, warn: 0, pass: 0, skip: 0, acc: 0 };
    for (const r of rows) t[r.acc ? 'acc' : r.status]++;
    const opts = [['all', `All ${rows.length}`], ['fail', `Fail ${t.fail}`], ['warn', `Review ${t.warn}`], ['pass', `Pass ${t.pass}`]];
    if (t.acc) opts.push(['acc', `Accepted ${t.acc}`]);
    if (t.skip) opts.push(['skip', `Excluded ${t.skip}`]);
    $('chips').innerHTML = opts.map(([k, l]) => `<button class="chip" type="button" data-status="${k}" aria-pressed="${view.status === k}">${esc(l)}</button>`).join('');
    const storeys = [...new Set(rows.map((r) => r.storey).filter(Boolean))];
    $('storey').hidden = storeys.length === 0;
    $('storey').innerHTML = `<option value="all">All storeys</option>` + storeys.map((s) => `<option${s === view.storey ? ' selected' : ''}>${esc(s)}</option>`).join('');
  }

  // one entry per element (stairs grouped per flight), with its check rows
  function registerRows() {
    if (view.tab === 'data') return results.data.map((r) => ({ ...r, checks: [r] }));
    const by = new Map();
    for (const r of results[view.tab]) {
      const g = r.guid || r.name;
      if (!by.has(g)) by.set(g, { ...r, checks: [] });
      const e = by.get(g);
      e.checks.push(r);
      if (RANK[r.status] > RANK[e.status]) e.status = r.status;
    }
    return [...by.values()].map((e) => ({ ...e, acc: !!index.triage[e.guid] && (e.status === 'fail' || e.status === 'warn'), no: index.issueNo.get(e.guid) }));
  }

  function filtered() {
    const q = view.q.trim().toLowerCase();
    return registerRows().filter((e) =>
      (view.status === 'all' || (view.status === 'acc' ? e.acc : (!e.acc && e.status === view.status))) &&
      (view.storey === 'all' || e.storey === view.storey) &&
      (!q || [e.name, e.tag, e.storey, e.no, ...e.checks.map((c) => `${c.note} ${c.check}`)].join(' ').toLowerCase().includes(q)));
  }

  function badges(e) {
    const b = [];
    if (e.checks.some((c) => c.estimated)) b.push('<span class="badge">Estimated</span>');
    if (e.partial) b.push('<span class="badge">Partial check</span>');
    if (e.externalOverridden || e.categoryOverridden) b.push('<span class="badge">Set by you</span>');
    return b.join(' ');
  }
  function nameCell(e) {
    const nm = e.guid && planView.hasPlan(e.guid)
      ? `<button class="linkish" type="button" data-plan="${esc(e.guid)}" data-storey="${esc(e.storey)}" title="Show on the plan">${esc(e.name)}</button>`
      : esc(e.name);
    const id = e.tag && hasId(e) ? ` <span class="src">ID ${esc(e.tag)} <button class="copyid" type="button" data-copy="${esc(e.tag)}" aria-label="Copy ID ${esc(e.tag)}">Copy</button></span>` : (e.tag ? ` <span class="src">${esc(e.tag)}</span>` : '');
    return nm + id;
  }
  const hasId = (e) => e.kind === 'door' || e.kind === 'rail' || e.kind === 'room';
  const statusCell = (e) => `<span class="pill ${e.acc ? 'acc' : e.status}">${e.acc ? 'Accepted' : LABEL[e.status]}</span>`;
  const noCell = (e) => `<td class="no">${e.no ? `<span class="issue-no ${e.acc ? 'acc' : e.status}">${e.no}</span>` : ''}</td>`;
  const notesFor = (e, c) => {
    const parts = [esc(c.note || '')];
    const b = badges(e);
    if (b) parts.push(b);
    if (e.acc) parts.push(`<span class="src"><b>Accepted:</b> ${esc(index.triage[e.guid].reason)}</span>`);
    const cm = project && project.comments[e.guid];
    if (cm && cm.length) parts.push(`<span class="src">${plural(cm.length, 'comment', 'comments')} from BCF. Latest: ${esc(cm[cm.length - 1].text.slice(0, 120))}</span>`);
    return parts.filter(Boolean).join(' ');
  };

  function renderTable() {
    if (!results) return;
    const tab = TABS.find((x) => x.key === view.tab);
    const all = registerRows();
    const rows = filtered();
    const filtering = view.status !== 'all' || view.storey !== 'all' || view.q.trim() !== '';
    $('clearFilters').hidden = !filtering;
    $('regCount').textContent = all.length ? `Showing ${rows.length} of ${plural(all.length, tab.noun[0], tab.noun[1])}.` : '';
    if (!all.length) {
      const why = { doors: 'No doors were found in this model.', stairs: 'No stairs were found. Check that stairs are exported as IfcStair or IfcStairFlight.',
        wcs: 'No rooms are named as accessible WCs. Name the rooms “Accessible WC” in Revit and export rooms with the IFC.', data: '',
        guarding: settings.checkGuarding === false ? 'Guarding checks are turned off in Rules.' : 'No railings were found in this model.',
        fire: settings.checkFire === false ? 'Fire door checks are turned off in Rules.' : 'No doors sit in a wall with a fire rating, so there is nothing to check. Give fire-resisting wall types a Fire Rating in Revit (for example 60) to check the doors in them.',
        energy: settings.checkEnergy === false ? 'U-value checks are turned off in Rules.' : 'No external walls, roofs, floors, windows or doors were found.',
        space: settings.checkGeometry === false ? 'Checks from the plans are turned off in Rules.' : (!results.planned ? 'Measuring the plans…' : 'Nothing to measure: no rooms named as corridors or accessible WCs, and no door swings on the plans. Corridors are found by name (Rules › Advanced).'),
        escape: settings.buildingType === 'dwelling' ? 'Escape routes in dwellings follow TGD B Volume 2 and are not checked.' : (settings.checkEscape === false ? 'Escape checks are turned off in Rules.' : (!results.planned ? 'Measuring the plans…' : 'No rooms were found on the plans. Export rooms with the IFC to check escape routes.')),
        services: 'No ducts, pipes or cable trays in the linked model cross a wall or floor with a fire rating.',
        vent: settings.checkVent === false ? 'Purge ventilation checks are turned off in Rules.' : (!results.planned ? 'Measuring the plans…' : 'No rooms on the plans need purge ventilation. Rooms named as corridors, stairs, WCs, stores and plant are left out; see Rules.'),
        hygiene: settings.checkHygiene === false ? 'Sanitary provision checks are turned off in Rules.' : 'Nothing to check.',
        practice: 'No practice rules apply to this model.' };
      $('table').innerHTML = `<p class="empty">${esc(why[view.tab])}</p>`;
      return;
    }
    if (!rows.length) { $('table').innerHTML = `<p class="empty">Nothing matches these filters. <button class="linkish" type="button" data-clear>Show all</button></p>`; return; }
    const cap = `<caption class="sr">${esc(tab.title)}: ${rows.length} shown</caption>`;
    let html = '';
    if (COLS[view.tab] && view.tab !== 'stairs') {
      const [elHead, valueHead] = COLS[view.tab];
      html = `<table class="stack">${cap}<thead><tr><th>Issue</th><th>Result</th><th>Storey</th><th>${elHead}</th><th>${valueHead}</th><th>Required</th><th>Clause</th><th>Notes</th></tr></thead><tbody>${
        rows.map((e) => { const c = e.checks[0]; return `<tr class="${e.status}${e.guid === highlightGuid ? ' flash' : ''}" data-guid="${esc(e.guid)}">${noCell(e)}<td>${statusCell(e)}</td><td>${esc(e.storey)}</td><td>${nameCell(e)}</td><td class="num">${esc(c.value)}</td><td class="num">${esc(c.required)}</td><td class="num">${clauseLink(c)}</td><td>${notesFor(e, c)}</td></tr>`; }).join('')}</tbody></table>`;
    } else if (view.tab !== 'data') {
      html = `<table class="stack">${cap}<thead><tr><th>Issue</th><th>Result</th><th>Storey</th><th>${esc(MULTI_HEAD[view.tab] || 'Element')}</th><th>Checks</th><th>Notes</th></tr></thead><tbody>${
        rows.map((e) => {
          const bad = e.checks.filter((c) => c.status === 'fail' || c.status === 'warn');
          const sum = bad.length ? bad.map((c) => `${c.check} ${c.value} (needs ${c.required})`).join('; ') : (e.checks.length === 1 ? `${e.checks[0].check} ${e.checks[0].value} passes` : `All ${e.checks.length} checks pass`);
          const open = expanded.has(e.guid);
          const head = `<tr class="${e.status}${e.guid === highlightGuid ? ' flash' : ''}" data-guid="${esc(e.guid)}">${noCell(e)}<td>${statusCell(e)}</td><td>${esc(e.storey)}</td><td>${nameCell(e)}</td><td>${esc(sum)}${e.checks.length > 1 ? `<br><button class="expand" type="button" data-expand="${esc(e.guid)}" aria-expanded="${open}">${open ? 'Hide' : 'Show'} ${plural(e.checks.length, 'check', 'checks')}</button>` : ''}</td><td>${notesFor(e, bad[0] || e.checks[0])}</td></tr>`;
          const subs = open ? e.checks.map((c) => `<tr class="sub"><td></td><td><span class="pill ${c.status}">${LABEL[c.status]}</span></td><td></td><td>${esc(c.check)}</td><td>${esc(c.value)}, needs ${esc(c.required)}</td><td>${clauseLink(c)}</td></tr>`).join('') : '';
          return head + subs;
        }).join('')}</tbody></table>`;
    } else {
      html = `<table class="stack">${cap}<thead><tr><th>Result</th><th>Item</th><th>Count</th><th>Affects</th><th>How to fix</th></tr></thead><tbody>${
        rows.map((e) => `<tr class="${e.status}"><td><span class="pill ${e.status}">${e.status === 'pass' ? 'Ready' : 'Missing data'}</span></td><td>${esc(e.name)}</td><td class="num">${esc(e.value)}</td><td>${esc(e.affects || '')}</td><td>${esc(e.status === 'pass' ? '' : e.fix)}</td></tr>`).join('')}</tbody></table>`;
    }
    $('table').innerHTML = html;
  }

  function showTab(key, scroll) {
    view = { ...view, tab: key, status: 'all', storey: 'all' };
    highlightGuid = null;
    renderTabs(); renderTable();
    if (scroll) $('detail').scrollIntoView({ behavior: reduce() ? 'auto' : 'smooth' });
  }
  function showInRegister(guid) {
    const tab = TABS.find((t) => t.key !== 'data' && results[t.key].some((r) => r.guid === guid));
    if (!tab) return;
    view = { ...view, tab: tab.key, status: 'all', storey: 'all', q: '' };
    $('search').value = '';
    highlightGuid = guid;
    renderTabs(); renderTable();
    const tr = $('table').querySelector(`tr[data-guid="${CSS.escape(guid)}"]`);
    if (tr) { tr.scrollIntoView({ behavior: reduce() ? 'auto' : 'smooth', block: 'center' }); const b = tr.querySelector('[data-plan]'); if (b) b.focus({ preventScroll: true }); }
  }
  $('cats').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) showTab(b.dataset.tab, true); });
  $('tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) showTab(b.dataset.tab, false); });
  $('tabs').addEventListener('keydown', (e) => {
    const k = { ArrowRight: 1, ArrowLeft: -1, Home: 'first', End: 'last' }[e.key];
    if (k == null) return;
    e.preventDefault();
    const i = TABS.findIndex((t) => t.key === view.tab);
    const n = k === 'first' ? 0 : k === 'last' ? TABS.length - 1 : (i + k + TABS.length) % TABS.length;
    showTab(TABS[n].key, false);
    $(`tab-${TABS[n].key}`).focus();
  });
  $('chips').addEventListener('click', (e) => { const b = e.target.closest('[data-status]'); if (!b) return; view.status = b.dataset.status; renderTabs(); renderTable(); });
  $('storey').addEventListener('change', () => { view.storey = $('storey').value; renderTable(); });
  $('search').addEventListener('input', () => { view.q = $('search').value; renderTable(); });
  function clearFilters() { view = { ...view, status: 'all', storey: 'all', q: '' }; $('search').value = ''; highlightGuid = null; renderTabs(); renderTable(); }
  $('clearFilters').addEventListener('click', clearFilters);
  $('table').addEventListener('click', (e) => {
    if (e.target.closest('[data-clear]')) { clearFilters(); return; }
    const c = e.target.closest('[data-copy]');
    if (c) { copyText(c.dataset.copy, `Copied ID ${c.dataset.copy}. In Revit use Manage › Select by ID.`); return; }
    const x = e.target.closest('[data-expand]');
    if (x) { const g = x.dataset.expand; if (expanded.has(g)) expanded.delete(g); else expanded.add(g); renderTable(); $('table').querySelector(`[data-expand="${CSS.escape(g)}"]`)?.focus(); return; }
    const b = e.target.closest('[data-plan]');
    if (b && planView.focus(b.dataset.plan, b.dataset.storey)) setTimeout(() => $('infoTitle')?.focus({ preventScroll: true }), 50);
  });

  // ---------- copy, CSV, BCF ----------
  function flash(msg) { $('copied').textContent = msg; setTimeout(() => { if ($('copied').textContent === msg) $('copied').textContent = ''; }, 4000); }
  async function copyText(text, msg) {
    try { await navigator.clipboard.writeText(text); flash(msg); } catch { flash('Copying is blocked here. Select the text and copy it instead.'); }
  }
  function download(name, blob) {
    try {
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement('a'), { href: url, download: name });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 3000);
      flash(`Downloaded ${name}`);
    } catch { flash('Downloads are blocked here. Open TGD Check from its own web address to download.'); }
  }
  const base = () => fileName.replace(/\.(ifc|ifczip)$/i, '');

  function csv() {
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['Issue', 'Type', 'Result', 'Decision', 'Reason', 'Storey', 'Element', 'ID', 'Check', 'Value', 'Required', 'Clause', 'Estimated', 'Partial check', 'Notes', 'GlobalId'];
    const lines = [head.map(q).join(',')];
    for (const tab of CHECK_TABS) for (const r of results[tab.key]) {
      const tri = r.guid && index.triage[r.guid];
      lines.push([r.guid ? index.issueNo.get(r.guid) : '', tab.title, LABEL[r.status], tri ? 'Accepted' : (r.excludedBy === 'user' ? 'Not applicable' : ''), tri ? tri.reason : (r.excludedBy === 'user' ? project.exclusions[r.guid] : ''),
        r.storey, r.name, r.tag, r.check, r.value, r.required, r.clause, r.estimated ? 'Yes' : '', r.partial || '', r.note, r.guid].map(q).join(','));
    }
    const custom = customSettings(settings);
    lines.push('', q(`Rules: ${BUILDING_TYPES[settings.buildingType]}, ${STAIR_CATEGORIES[settings.stairCategory].label} stairs by default.${custom.length ? ` Custom rules: ${custom.map((c) => `${c.label} ${c.value} (default ${c.default})`).join('; ')}.` : ''}`));
    lines.push(q(`Model ${fileName}, SHA-256 ${hash || 'not available'}. TGD Check ${TOOL_VERSION}, ${new Date().toISOString()}. Indicative only, not a certificate of compliance.`));
    return lines.join('\r\n');
  }
  $('copyCsv').addEventListener('click', () => { if (results) copyText(csv(), 'Copied the issue register as CSV'); });
  $('dlCsv').addEventListener('click', () => { if (results) download(`${base()}-tgd-check.csv`, new Blob(['﻿' + csv()], { type: 'text/csv' })); });
  $('dlBcf').addEventListener('click', () => {
    if (!results) return;
    const issues = [];
    for (const g of index.order) {
      const s = index.worst.get(g);
      if (s !== 'fail' && s !== 'warn') continue;
      const rows = index.rows.get(g);
      const bad = rows.filter((r) => r.status === 'fail' || r.status === 'warn');
      const r0 = rows[0];
      issues.push({
        topic: topicGuid(projectId || fileName, g), comments: (project.comments[g] || []).map((c) => ({ guid: c.guid, author: c.author, date: c.date, text: c.text })),
        no: index.issueNo.get(g), guid: g, status: s, name: r0.name, accepted: !!index.triage[g],
        summary: bad.map((r) => `${r.check} ${r.value}, needs ${r.required}`).join('; '),
        description: [...bad.map((r) => `${LABEL[r.status]}: ${r.check} ${r.value}, needs ${r.required} (${r.clause}). ${r.note || ''}`), r0.partial ? `Partial check: ${r0.partial}` : '', index.triage[g] ? `Accepted: ${index.triage[g].reason}` : '', `Storey: ${r0.storey}. Checked with TGD Check ${TOOL_VERSION}; indicative only.`].filter(Boolean).join('\n'),
        labels: [...new Set(bad.map((r) => partName(r.doc)))],
        guids: r0.instances || null,
        location: r0.instances ? null : planView.locate(g),
      });
    }
    if (!issues.length) { flash('There are no issues to export.'); return; }
    const bytes = buildBcf({ issues, projectName: summary.displayName || base(), projectGuid: summary.projectGuid, fileName, author: store.practice.checker || store.practice.name || 'TGD Check' });
    download(`${base()}-issues.bcf`, new Blob([bytes], { type: 'application/zip' }));
  });

  // ---------- report ----------
  $('openReport').addEventListener('click', () => {
    if (!results) return;
    renderReport();
    // keep issue tags readable at print size
    $('report').hidden = false;
    document.body.style.overflow = 'hidden';
    $('repMsg').textContent = '';
    $('printReport').focus();
  });
  function renderReport() {
    $('repPage').innerHTML = reportHtml({ mode: $('repMode').value, results, index, settings, summary, fileName, hash, plans, practice: store.practice, comparison, project, overlayOf: (name) => planView.heatImage(name) });
  }
  $('repMode').addEventListener('change', () => { if (results) renderReport(); });
  function closeReport() { $('report').hidden = true; document.body.style.overflow = ''; $('openReport').focus(); }
  $('closeReport').addEventListener('click', closeReport);
  $('report').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeReport(); });
  $('printReport').addEventListener('click', () => {
    let printed = false;
    const t0 = Date.now();
    try { window.print(); printed = Date.now() - t0 > 300; } catch { printed = false; }
    if (!printed) $('repMsg').textContent = 'If no print window opened, printing is blocked in this preview. Open TGD Check from its own web address, or use your browser’s Print command.';
  });


  // ---------- linked services models ----------
  function renderLinked() {
    const offer = isSample && !linked.length && summary;
    $('linked').hidden = !linked.length && !offer;
    $('linked').innerHTML = offer ? '<button class="ghost" type="button" data-linksample>Link the sample services model</button>' : linked.map((l, i) => `<div><span>Linked services model<br><b>${esc(l.name)}</b><br>${plural(l.services, 'duct, pipe or tray', 'ducts, pipes and trays')}</span><button type="button" data-unlink="${i}" aria-label="Remove ${esc(l.name)}">Remove</button></div>`).join('');
  }
  $('linkFile').addEventListener('change', (e) => { const file = e.target.files[0]; e.target.value = ''; if (file) linkModel(file); });
  async function linkModel(file) {
    if (!summary) { setStatus('Open the architectural model first, then link the services model.', true); return; }
    if (!/\.(ifc|ifczip)$/i.test(file.name)) { setStatus(`${file.name} is not an IFC file.`, true); return; }
    setStatus(`Linking ${file.name}…`);
    try {
      const sm = await engine.link(file);
      linked.push(sm);
      renderLinked();
      setStatus(`Linked ${file.name}. Checking where its services cross fire-resisting walls and floors…`);
      if (!plans) await (plansReady || engine.plans());
      await runCheck();
      const n = results.services.filter((r) => r.kind === 'penetration').length;
      setStatus(`Linked ${file.name}: ${plural(sm.services, 'service run', 'service runs')}, ${plural(n, 'crossing', 'crossings')} through fire-resisting construction.`);
      if (n) showTab('services', false);
    } catch (err) { setStatus(`Could not link ${file.name}: ${err.message}`, true); }
  }
  $('linked').addEventListener('click', async (e) => {
    if (e.target.closest('[data-linksample]')) {
      try {
        const res = await fetch('samples/sample-office-services.ifc');
        if (!res.ok) throw new Error(res.status);
        linkModel(new File([await res.arrayBuffer()], 'sample-office-services.ifc'));
      } catch { setStatus('The sample services model could not be loaded here.', true); }
      return;
    }
    const b = e.target.closest('[data-unlink]');
    if (!b) return;
    const l = linked.splice(+b.dataset.unlink, 1)[0];
    engine.unlink(l.name); renderLinked(); runCheck();
  });

  // ---------- practice rules ----------
  $('prForm').test.innerHTML = Object.entries(TESTS).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('');
  let editingRule = null;
  const ruleText = (r) => `${r.applies}${r.nameFilter ? ` named “${r.nameFilter}”` : ''}: ${r.test === 'nameMatches' ? `name matches ${r.value}` : `${r.property} ${TESTS[r.test]}${r.test === 'exists' ? '' : ` ${r.value}${r.test === 'between' ? `–${r.value2}` : ''}${r.unit === 'mm' ? ' mm' : ''}`}`}. ${r.severity === 'fail' ? 'Fails' : 'Review'} when not met.`;
  function renderPRules() {
    const rules = store.rules;
    $('prList').innerHTML = rules.length ? `<ul class="prlist">${rules.map((r, i) => `<li><input type="checkbox" data-toggle="${i}" ${r.enabled !== false ? 'checked' : ''} aria-label="Use ${esc(r.title)}"><b>${esc(r.title)}</b><span class="acts"><button type="button" data-edit="${i}">Edit</button><button type="button" data-del="${i}">Delete</button></span><small>${esc(ruleText(r))}</small></li>`).join('')}</ul>` : '<p class="empty">No practice rules yet. Add one below or start from an example.</p>';
    $('prExamples').innerHTML = EXAMPLES.map((x, i) => `<button type="button" data-ex="${i}">${esc(x.title)}</button>`).join('');
  }
  function fillRuleForm(r) {
    const f = $('prForm');
    for (const k of ['title', 'applies', 'nameFilter', 'test', 'property', 'value', 'value2', 'unit', 'severity', 'note']) f[k].value = r[k] ?? '';
  }
  function saveRules(rules, msg) {
    store.setRules(rules);
    renderPRules();
    if (msg) $('prErr').textContent = '';
    if (summary) { renderRulesSummary(); runCheck(); }
  }
  $('openPRules').addEventListener('click', () => { renderPRules(); openDialog($('prules')); });
  $('prForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = $('prForm');
    const r = {};
    for (const k of ['title', 'applies', 'nameFilter', 'test', 'property', 'value', 'value2', 'unit', 'severity', 'note']) r[k] = f[k].value.trim();
    const errs = validateRule(r);
    if (errs.length) { $('prErr').textContent = errs.join(' '); return; }
    const rules = store.rules.slice();
    if (editingRule != null) { rules[editingRule] = { ...rules[editingRule], ...r }; }
    else rules.push({ ...r, id: `r${Date.now().toString(36)}`, enabled: true });
    editingRule = null; f.reset(); $('prSave').textContent = 'Add rule'; $('prCancel').hidden = true; $('prFormTitle').textContent = 'Add a rule';
    saveRules(rules, true);
    flash('Practice rule saved');
  });
  $('prCancel').addEventListener('click', () => { editingRule = null; $('prForm').reset(); $('prSave').textContent = 'Add rule'; $('prCancel').hidden = true; $('prFormTitle').textContent = 'Add a rule'; });
  $('prList').addEventListener('click', (e) => {
    const ed = e.target.closest('[data-edit]'), del = e.target.closest('[data-del]');
    if (ed) { editingRule = +ed.dataset.edit; fillRuleForm(store.rules[editingRule]); $('prSave').textContent = 'Save rule'; $('prCancel').hidden = false; $('prFormTitle').textContent = 'Edit rule'; $('prForm').title.focus(); }
    if (del) { const rules = store.rules.slice(); rules.splice(+del.dataset.del, 1); saveRules(rules); }
  });
  $('prList').addEventListener('change', (e) => {
    const t = e.target.closest('[data-toggle]');
    if (!t) return;
    const rules = store.rules.slice(); rules[+t.dataset.toggle] = { ...rules[+t.dataset.toggle], enabled: t.checked }; saveRules(rules);
  });
  $('prExamples').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ex]');
    if (!b) return;
    editingRule = null; fillRuleForm(EXAMPLES[+b.dataset.ex]); $('prSave').textContent = 'Add rule'; $('prFormTitle').textContent = 'Add a rule'; $('prForm').title.focus();
  });
  $('prExport').addEventListener('click', () => download('practice-rules.json', new Blob([JSON.stringify({ tool: 'TGD Check', version: TOOL_VERSION, rules: store.rules }, null, 2)], { type: 'application/json' })));
  $('prImport').addEventListener('change', async (e) => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    try {
      const j = JSON.parse(await file.text());
      const incoming = (Array.isArray(j) ? j : j.rules || []).filter((r) => !validateRule(r).length).map((r) => ({ ...r, id: r.id || `r${Math.random().toString(36).slice(2, 8)}`, enabled: r.enabled !== false }));
      if (!incoming.length) { $('prErr').textContent = 'No valid rules were found in that file.'; return; }
      const ids = new Set(store.rules.map((r) => r.id));
      saveRules([...store.rules, ...incoming.filter((r) => !ids.has(r.id))]);
      $('prErr').textContent = '';
      flash(`Imported ${plural(incoming.length, 'rule', 'rules')}`);
    } catch { $('prErr').textContent = 'That file is not a practice rules file.'; }
  });

  // ---------- BCF import: statuses and comments back from Revit, BIMcollab, Solibri ----------
  $('bcfFile').addEventListener('change', async (e) => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file || !results) return;
    try {
      const topics = await readBcf(await file.arrayBuffer());
      const byTopic = new Map(index.order.map((g) => [topicGuid(projectId || fileName, g), g]));
      let matched = 0, closed = 0, reopened = 0, comments = 0;
      for (const t of topics) {
        let g = byTopic.get(t.guid);
        if (!g) g = t.guids.find((x) => index.rows.has(x));
        if (!g) continue;
        matched++;
        const have = project.comments[g] || (project.comments[g] = []);
        for (const c of t.comments) {
          if (have.some((h) => (c.guid && h.guid === c.guid) || (h.text === c.text && h.date === c.date))) continue;
          have.push({ ...c, source: file.name }); comments++;
        }
        if (!have.length) delete project.comments[g];
        const st = index.worst.get(g);
        if (CLOSED.test(t.status) && (st === 'fail' || st === 'warn') && !project.triage[g]) {
          const last = t.comments[t.comments.length - 1];
          project.triage[g] = { reason: `${t.status} in BCF${last ? ` by ${last.author}: ${last.text}` : ''}`.slice(0, 500), by: last ? last.author : '', at: new Date().toISOString(), source: 'bcf' };
          closed++;
        } else if (!CLOSED.test(t.status) && project.triage[g] && project.triage[g].source === 'bcf') {
          delete project.triage[g]; reopened++;
        }
      }
      if (!isSample) store.saveProject();
      await runCheck();
      flash(topics.length ? `Read ${plural(topics.length, 'topic', 'topics')}: ${matched} matched, ${closed} closed, ${reopened} reopened, ${plural(comments, 'new comment', 'new comments')}.` : 'That BCF file has no topics.');
    } catch (err) { flash(`Could not read ${file.name}: ${err.message}`); }
  });

  // ---------- fabric schedule for DEAP or NEAP ----------
  $('dlFabric').addEventListener('click', async () => {
    if (!results) return;
    if (!results.energy.length) { flash('There are no external elements to schedule.'); return; }
    const rows = await engine.fabric(results.energy.filter((r) => !String(r.guid).startsWith('avg:')), summary.north);
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [['Element', 'Type', 'Name', 'Storey', 'Orientation', 'Bearing (degrees from north)', 'Area (m²)', 'Area source', 'U-value (W/m²K)', 'U-value source', 'GlobalId'].map(q).join(',')];
    for (const r of rows) lines.push([r.element, r.type, r.name, r.storey, r.orientation, r.bearing ?? '', r.area != null ? r.area.toFixed(2) : '', r.areaSource, r.u != null ? r.u.toFixed(3) : '', r.uSource, r.guid].map(q).join(','));
    // totals per element: area and area-weighted U
    const tot = new Map();
    for (const r of rows) { const t = tot.get(r.element) || { a: 0, au: 0, n: 0, known: 0 }; t.n++; if (r.area != null) { t.a += r.area; if (r.u != null) { t.au += r.area * r.u; t.known += r.area; } } tot.set(r.element, t); }
    lines.push('', ['Totals', 'Elements', 'Area (m²)', 'Area-weighted U (W/m²K)'].map(q).join(','));
    for (const [k, t] of tot) lines.push([k, t.n, t.a.toFixed(2), t.known ? (t.au / t.known).toFixed(3) : ''].map(q).join(','));
    lines.push('', q(`Orientation from element placement and the model's true north${summary.north == null ? ' (not recorded, so project north is used)' : ''}. Check against the drawings before entering in ${settings.buildingType === 'dwelling' ? 'DEAP' : 'NEAP'}.`));
    download(`${base()}-fabric-schedule.csv`, new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv' }));
  });

  // ---------- plan view ----------
  const planView = createPlanView({
    onSelect(keys) { renderInfo(keys); },
    onReady() { if (results) renderTable(); },
  });

  // ---------- start ----------
  fillSettings();
  if (!store.ack) openDialog($('ack'));
  fetch('samples/sample-office.ifc')
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
    .then((buffer) => openInput({ buffer, name: 'sample-office.ifc', sample: true }))
    .catch(() => { setStatus('Open an IFC file to start.'); $('fileName').textContent = 'No model open'; planView.showMessage('<strong>Open an IFC file to start</strong><span>Or drop one anywhere on this page.</span>'); });
}
