// Shared by the background worker and the in-page fallback: open a file, check it, draw plans.
import { IfcModel } from './ifc-parser.js';
import { suggestBuildingType } from './rules.js';
import { isZip, listZip, extractZip } from './zip.js';

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function openModel(buffer, report) {
  report('Reading the file', 0.02);
  let hash = null;
  try { if (globalThis.crypto && crypto.subtle) hash = hex(await crypto.subtle.digest('SHA-256', buffer)); } catch { hash = null; }
  let bytes = new Uint8Array(buffer), inner = null;
  if (isZip(buffer)) {
    report('Unzipping', 0.05);
    const entry = listZip(buffer).find((e) => /\.ifc$/i.test(e.name));
    if (!entry) throw new Error('There is no .ifc file inside this ZIP.');
    bytes = await extractZip(buffer, entry);
    inner = entry.name;
  }
  report('Reading the model', 0.1);
  const text = new TextDecoder('utf-8').decode(bytes);
  const model = new IfcModel(text, { onProgress: (f) => report('Reading the model', 0.1 + f * 0.7) });
  return { model, hash, inner };
}

export function summarise(model) {
  return {
    schema: model.schema,
    units: model.lengthUnitLabel,
    storeys: model.ofType('IFCBUILDINGSTOREY').length,
    doors: model.count('IFCDOOR') + model.count('IFCDOORSTANDARDCASE'),
    stairs: model.count('IFCSTAIR'),
    rooms: model.count('IFCSPACE'),
    ...model.info(),
    suggestion: suggestBuildingType(model),
  };
}

// One check run: property checks always; plan-based checks once the plans are built;
// fire stopping once a services model is linked; practice rules when the practice has any.
import { runAll } from './rules.js';
import { buildPlans } from './plan.js';
import { runSpatial, LOAD_FACTORS } from './spatial.js';
import { checkServices, linkedSummary } from './federated.js';
import { runPractice } from './practice.js';
import { fabricSchedule } from './layers.js';

export function createSession() {
  const st = { model: null, plans: null, keep: null, linked: [], spatialKey: null, spatial: null, servicesKey: null, services: null };
  return {
    get model() { return st.model; },
    setModel(m) { Object.assign(st, { model: m, plans: null, keep: null, linked: [], spatialKey: null, spatial: null, servicesKey: null, services: null }); },
    plans(onProgress) {
      if (!st.plans) { st.keep = {}; st.plans = buildPlans(st.model, { keep: st.keep, onProgress }); }
      return st.plans;
    },
    addLinked(m, name) { st.linked.push({ model: m, name }); st.servicesKey = null; return linkedSummary(m, name); },
    removeLinked(name) { st.linked = st.linked.filter((l) => l.name !== name); st.servicesKey = null; },
    run(settings, ctx, practiceRules) {
      const m = st.model;
      let spatial = null;
      if (st.plans) {
        const key = JSON.stringify([settings, ctx && ctx.exclusions, ctx && ctx.external, ctx && ctx.stairCategory]);
        if (key !== st.spatialKey) { st.spatial = runSpatial(m, st.plans, st.keep, settings, ctx); st.spatialKey = key; }
        spatial = st.spatial;
      }
      let services = [];
      if (st.linked.length) {
        const key = JSON.stringify([settings.checkServices, ctx && ctx.exclusions, st.linked.map((l) => l.name)]);
        if (key !== st.servicesKey) { st.services = checkServices(m, st.keep, st.linked, settings, ctx); st.servicesKey = key; }
        services = st.services;
      }
      const practice = runPractice(m, practiceRules || [], ctx);
      return runAll(m, settings, ctx, { spatial, services, practice, planned: !!st.plans, loadFactors: LOAD_FACTORS });
    },
    fabric(energyRows, north) {
      return fabricSchedule(st.model, { geometry: st.keep && st.keep.geometry, energyRows, north });
    },
  };
}
