// Compliance rules based on the Irish Technical Guidance Documents (TGDs).
// Every threshold lives in defaultSettings() so the UI can show and change it.
// Results are indicative only: they check what the model data says, not what is built.
//
// A run takes the model, the settings and a per-project context:
//   ctx.exclusions      { guid: reason }            elements left out of every check
//   ctx.external        { guid: true|false }        door internal/external overrides
//   ctx.stairCategory   { stairGuid: 'private'|… }  per-stair category overrides

import { materialLayers, uFromLayers, surfaceOf, areaOf } from './layers.js';

export const TOOL_VERSION = '3.1.0';

export const BUILDING_TYPES = {
  nondwelling: 'Building other than a dwelling',
  dwelling: 'Dwelling',
};

// TGD K 2014, Table 1 (rise, going and pitch)
export const STAIR_CATEGORIES = {
  private:    { label: 'Private (within a dwelling)', maxRise: 220, minGoing: 220, maxPitch: 42 },
  semipublic: { label: 'Semi-public',                 maxRise: 190, minGoing: 250, maxPitch: 38 },
  public:     { label: 'Public',                      maxRise: 180, minGoing: 280, maxPitch: 33 },
};

export const SOURCES = {
  M: { title: 'TGD M Access and Use, 2022', url: 'https://www.gov.ie/en/department-of-housing-local-government-and-heritage/publications/technical-guidance-document-m-access-and-use/' },
  K: { title: 'TGD K Stairways, Ladders, Ramps and Guards, 2014', url: 'https://www.gov.ie/en/publication/6b632-technical-guidance-document-k-stairways-ladders-ramps-and-guards' },
  L: { title: 'TGD L Conservation of Fuel and Energy, 2022', url: 'https://www.gov.ie/en/publication/d82ea-technical-guidance-document-l-conservation-of-fuel-and-energy-dwellings' },
  L2: { title: 'TGD L Conservation of Fuel and Energy, Buildings other than Dwellings', url: 'https://www.gov.ie/en/department-of-housing-local-government-and-heritage/publications/technical-guidance-document-l-conservation-of-fuel-and-energy-buildings-other-than-dwellings/' },
  B: { title: 'TGD B Fire Safety, Volume 1 (2024) and Volume 2', url: 'https://www.gov.ie/en/publication/263ee-technical-guidance-document-b-fire-safety' },
  F: { title: 'TGD F Ventilation, 2019', url: 'https://www.gov.ie/en/publication/62f06-technical-guidance-document-f-ventilation' },
  G: { title: 'TGD G Hygiene, 2008', url: 'https://www.gov.ie/en/publication/d1ec3-technical-guidance-document-g-hygiene' },
};

// What TGD Check can and cannot check from an IFC model, part by part
export const COVERAGE = [
  { part: 'A', title: 'Structure', level: 'none', why: 'Needs structural design and calculations, which an architectural model does not hold.' },
  { part: 'B', title: 'Fire safety', level: 'partial', why: 'Checks fire door ratings against their walls, travel distances measured over the plans, occupancy, room and storey exit widths, compartment floor areas, and, with a linked services model, fire stopping where ducts and pipes cross fire-resisting walls. Linings, external fire spread and fire service access are not checked.' },
  { part: 'C', title: 'Site preparation and moisture', level: 'none', why: 'Depends on ground conditions, radon and construction details not held in the model.' },
  { part: 'D', title: 'Materials and workmanship', level: 'none', why: 'About products and how work is carried out on site.' },
  { part: 'E', title: 'Sound', level: 'readiness', why: 'Sound performance is proven by site tests. TGD Check only reports whether walls carry an acoustic rating.' },
  { part: 'F', title: 'Ventilation', level: 'partial', why: 'Checks purge ventilation: each room people use needs opening windows of at least 1/20 of its floor area, measured from the windows on the plan with an assumed openable share. Background ventilators, extract rates and mechanical systems are not checked.' },
  { part: 'G', title: 'Hygiene', level: 'partial', why: 'Counts WCs, wash basins, baths, showers and sinks in the model. Dwellings need at least one of each kind; other buildings are compared with the occupancy worked out from room areas. Separate provision for men and women, urinals, hot water and drainage connections are not checked.' },
  { part: 'H', title: 'Drainage and wastewater', level: 'none', why: 'Needs drainage design, usually in separate models or drawings.' },
  { part: 'J', title: 'Heat producing appliances', level: 'none', why: 'About appliance installation, flues and air supply, not held in an architectural model.' },
  { part: 'K', title: 'Stairways, ladders, ramps and guards', level: 'partial', why: 'Checks stair rise, going, pitch, 2R + G, widths and headroom, ramp gradients, and guarding and handrail heights. Landings and handrail continuity are not checked.' },
  { part: 'L', title: 'Conservation of fuel and energy', level: 'partial', why: 'Checks recorded U-values, or works them out from material layers, and the area-weighted average per element. Exports a fabric schedule for DEAP or NEAP. The energy assessment itself, airtightness and thermal bridging are not checked.' },
  { part: 'M', title: 'Access and use', level: 'partial', why: 'Checks door clear widths, the space beside door leading edges, corridor widths, WC areas and turning spaces, ambulant stairs and ramps. Approach routes, lifts and fittings heights are not checked.' },
];

// TGD B Vol 1 Table 3 (travel distance, m: one direction only, more than one direction) and
// Table 15 (largest floor area of a compartment, m²: single storey, more than one storey; null = no limit)
export const PURPOSE_GROUPS = {
  office:     { label: '3 Office', travel: [18, 45], area: [null, 4600] },
  shop:       { label: '4(a) Shop', travel: [18, 45], area: [2000, 2000], areaSprinklered: [8000, 5600], noDouble: true },
  assembly:   { label: '5(a) Assembly and recreation, other areas', travel: [18, 45], area: [null, 1900] },
  seating:    { label: '5(a) Assembly, areas with seating in rows', travel: [15, 32], area: [null, 1900] },
  dayCentre:  { label: '5(b) Day centre', travel: [18, 45], area: [null, 1900] },
  creche:     { label: '5(b) Crèche, preschool or day nursery', travel: [10, 20], area: [null, 1900] },
  industrial: { label: '6(a) Industrial, normal hazard', travel: [25, 45], area: [93000, 7500] },
  storage:    { label: '7(a) Storage, normal hazard', travel: [18, 45], area: [14000, 2800] },
  other:      { label: '8 Other non-residential', travel: [18, 45], area: [null, 1900] },
};

// TGD L Table 1: maximum area-weighted average U-values, and the most any single element may reach
export const U_LIMITS = {
  dwelling: { wall: [0.18, 0.6], pitchedRoof: [0.16, 0.3], flatRoof: [0.20, 0.3], groundFloor: [0.18, 0.6], exposedFloor: [0.18, 0.6], window: [1.4, 3.0], door: [1.4, 3.0], curtainWall: [1.4, 3.0] },
  nondwelling: { wall: [0.21, 0.6], pitchedRoof: [0.16, 0.3], flatRoof: [0.20, 0.3], groundFloor: [0.21, 0.6], exposedFloor: [0.21, 0.6], window: [1.6, 3.0], door: [1.6, 3.0], curtainWall: [1.8, 3.0] },
};

export function defaultSettings(buildingType = 'nondwelling') {
  const dwelling = buildingType === 'dwelling';
  return {
    buildingType,
    externalDoorMin: dwelling ? 800 : 1000,   // TGD M 3.2.2 / Table 3
    internalDoorMin: dwelling ? 775 : 800,    // TGD M Table 5 / Table 3
    clearWidthDeduction: 50,                  // assumption: overall width -> effective clear width
    doorExcludePattern: 'riser|duct|shaft|cupboard|hot press|store|plant|access panel|hatch',
    stairCategory: dwelling ? 'private' : 'semipublic',
    gaitMin: 550, gaitMax: 700,               // TGD K Table 1, 2R+G
    checkAmbulant: !dwelling,                 // TGD M 1.3.4.3
    ambulantRiseMin: 150, ambulantRiseMax: 180, ambulantGoingMin: 300, ambulantFlightRiseMax: 1800,
    wcMinArea: 4.5,                           // 1800 x 2500 (TGD M 1.4.5, Diagram 15a)
    wcPattern: '(accessible|wheelchair|disabled|unisex|a\\.?wc|dwc).*(wc|toilet|w\\.c)|^(a|d)wc\\b|accessible wc',
    checkFire: true,                          // TGD B
    checkGuarding: true,                      // TGD K Diagram 6, 1.1.17
    guardStairMin: 900, guardOtherMin: dwelling ? 900 : 1100, guardExternalMin: 1100,
    handrailMin: 900, handrailMax: 1000,
    checkEnergy: true,                        // TGD L Table 1
    uFromLayers: true,                        // ISO 6946 from material layers when no U-value is recorded
    checkGeometry: true,                      // spatial checks from the plans
    corridorPattern: 'corridor|circulation|passage|hallway',
    corridorMin: dwelling ? 900 : 1200,       // TGD M 3.3.2.1 / 1.3.3.3
    turningSize: 'auto',                      // TGD M 1.4.3 (1800) or 1.4.3.1 (1500, buildings of 200 m² or less)
    nibMin: 300,                              // TGD M 1.2.4.2, Diagram 10
    headroomMin: 2000,                        // TGD K 1.1.9
    stairWidthMin: 1200,                      // TGD M 1.3.4.3 (ambulant); private stairs 800 (TGD K 1.1.10)
    checkEscape: !dwelling,                   // TGD B Vol 1
    purposeGroup: 'office',
    travelOneWay: 18, travelTwoWay: 45,       // TGD B Vol 1 Table 3
    defaultLoadFactor: 7,                     // TGD B Vol 1 Table 2, other office
    stairSpacePattern: 'stair',
    sprinklered: false,
    checkCompartments: true,                  // TGD B Vol 1 Table 15
    compartmentMinRating: 60,
    checkVent: true,                          // TGD F purge ventilation
    purgeDivisor: 20,                         // openable area at least 1/20 of the room floor area
    openablePct: 50,                          // assumption: share of each window that opens
    ventExcludePattern: 'corridor|circulation|passage|hallway|lobby|landing|stair|lift|wc\\b|w\\.c|toilet|shower|bath|en.?suite|utility|store|storage|cupboard|hot press|riser|shaft|duct|plant|comms|server',
    checkHygiene: true,                       // TGD G sanitary provision
  };
}

export const SETTING_LABELS = {
  externalDoorMin: 'External door minimum', internalDoorMin: 'Internal door minimum', clearWidthDeduction: 'Clear width deduction',
  doorExcludePattern: 'Excluded door names', stairCategory: 'Stair category', gaitMin: '2R + G minimum', gaitMax: '2R + G maximum',
  checkAmbulant: 'Ambulant stair checks', ambulantRiseMin: 'Ambulant rise minimum', ambulantRiseMax: 'Ambulant rise maximum',
  ambulantGoingMin: 'Ambulant going minimum', ambulantFlightRiseMax: 'Ambulant flight rise maximum', wcMinArea: 'Accessible WC area', wcPattern: 'Accessible WC names',
  checkFire: 'Fire door checks (TGD B)', checkGuarding: 'Guarding checks (TGD K)', guardStairMin: 'Guarding on flights', guardOtherMin: 'Guarding elsewhere',
  guardExternalMin: 'Guarding on external balconies', handrailMin: 'Handrail minimum', handrailMax: 'Handrail maximum', checkEnergy: 'U-value checks (TGD L)',
  uFromLayers: 'U-values from material layers', checkGeometry: 'Checks from the plans', corridorPattern: 'Corridor names', corridorMin: 'Corridor minimum',
  turningSize: 'WC turning space', nibMin: 'Space beside leading edge', headroomMin: 'Stair headroom', stairWidthMin: 'Ambulant stair width',
  checkEscape: 'Escape checks (TGD B)', purposeGroup: 'Purpose group', travelOneWay: 'Travel, one direction', travelTwoWay: 'Travel, more than one direction',
  defaultLoadFactor: 'Default floor space per person', stairSpacePattern: 'Stair room names', sprinklered: 'Sprinklered', checkCompartments: 'Compartment checks', compartmentMinRating: 'Compartment wall rating',
  checkVent: 'Purge ventilation checks (TGD F)', purgeDivisor: 'Purge opening, fraction of floor area', openablePct: 'Openable share of each window', ventExcludePattern: 'Rooms without purge ventilation', checkHygiene: 'Sanitary provision checks (TGD G)',
};

// Settings that differ from the TGD defaults for the chosen building type
export function customSettings(s) {
  const d = defaultSettings(s.buildingType);
  return Object.keys(d).filter((k) => k !== 'buildingType' && String(d[k]) !== String(s[k])).map((k) => ({ key: k, label: SETTING_LABELS[k] || k, value: s[k], default: d[k] }));
}

const PASS = 'pass', FAIL = 'fail', WARN = 'warn', SKIP = 'skip';
const num = (v, d = 0) => (v == null ? '—' : Number(v).toFixed(d));
const ctxOf = (ctx) => ({ exclusions: {}, external: {}, stairCategory: {}, ...(ctx || {}) });

// Guess whether a model is a dwelling from its room names
export function suggestBuildingType(model) {
  const names = model.ofType('IFCSPACE').map((s) => `${s.args[7] || ''} ${s.args[2] || ''}`.toLowerCase());
  const homey = names.filter((n) => /bed(room)?|living|lounge|kitchen|utility|en.?suite|hot press|landing/.test(n)).length;
  const work = names.filter((n) => /office|meeting|reception|lobby|plant|staff|classroom|retail|store room|accessible wc/.test(n)).length;
  if (!names.length) return { type: 'nondwelling', reason: 'The model has no rooms to go on.' };
  if (homey > work) return { type: 'dwelling', reason: `Room names such as bedrooms and living rooms suggest a dwelling (${homey} of ${names.length} rooms).` };
  return { type: 'nondwelling', reason: work ? `Room names such as offices and meeting rooms suggest a building other than a dwelling (${work} of ${names.length} rooms).` : 'Room names do not suggest a dwelling.' };
}

// ---------------- doors ----------------

export function doorWidth(model, door, s) {
  const clear = model.findProp(door.id, ['EffectiveClearWidth', 'ClearWidth', 'Clear Opening Width', 'ClearOpeningWidth', 'Clear Width']);
  if (clear && typeof clear.value === 'number') {
    return { value: model.lengthMm(clear.value), estimated: false, source: `${clear.pset}.${clear.name}` };
  }
  let overall = null, source = null;
  if (typeof door.args[9] === 'number') { overall = model.lengthMm(door.args[9]); source = 'IfcDoor.OverallWidth'; }
  if (overall == null) {
    const q = model.findProp(door.id, ['Width'], { pset: 'Qto_DoorBaseQuantities' })
      || model.findProp(door.id, ['Width', 'Rough Width', 'Leaf Width']);
    if (q && typeof q.value === 'number') { overall = model.lengthMm(q.value); source = `${q.pset}.${q.name}`; }
  }
  if (overall == null) return null;
  return { value: overall - s.clearWidthDeduction, overall, estimated: true, source };
}

export function isExternal(model, door) {
  const p = model.findProp(door.id, ['IsExternal']);
  if (!p) return null;
  const v = p.value;
  if (v && typeof v === 'object' && 'value' in v) return v.value === 'T' || v.value === 'TRUE';
  return v === true;
}

export function checkDoors(model, s, ctx) {
  const c = ctxOf(ctx);
  let exclude = null;
  try { exclude = s.doorExcludePattern ? new RegExp(s.doorExcludePattern, 'i') : null; } catch { exclude = null; }
  const rows = [];
  for (const door of model.ofType('IFCDOOR', 'IFCDOORSTANDARDCASE')) {
    const name = door.args[2] || '(unnamed door)';
    const tag = door.args[7] || '';
    const guid = door.args[0];
    const base = { guid, name, tag, storey: model.storeyOf(door.id), kind: 'door', check: 'Effective clear width', doc: 'M' };
    if (c.exclusions[guid] != null) {
      rows.push({ ...base, status: SKIP, value: '—', required: '—', note: `Excluded: ${c.exclusions[guid] || 'no reason given'}`, excludedBy: 'user' });
      continue;
    }
    if (exclude && exclude.test(`${name} ${tag}`)) {
      rows.push({ ...base, status: SKIP, value: '—', required: '—', note: 'Excluded because its name suggests it is not on an accessible route', excludedBy: 'name' });
      continue;
    }
    const modelExt = isExternal(model, door);
    const overridden = c.external[guid] != null;
    const ext = overridden ? c.external[guid] : modelExt;
    const required = ext ? s.externalDoorMin : s.internalDoorMin;
    const clause = s.buildingType === 'dwelling' ? (ext ? 'TGD M 3.2.2' : 'TGD M Table 5') : 'TGD M Table 3';
    const role = overridden ? (ext ? 'External door (set by you)' : 'Internal door (set by you)')
      : (ext === null ? 'Internal or external is not set in the model, so it is treated as internal' : (ext ? 'External door' : 'Internal door'));
    const w = doorWidth(model, door, s);
    const extra = { external: !!ext, externalFromModel: modelExt, externalOverridden: overridden };
    if (!w) {
      rows.push({ ...base, ...extra, status: WARN, value: 'missing', required: `≥ ${required} mm`, clause, note: `No width found in the model. ${role}.` });
      continue;
    }
    let status = w.value >= required ? PASS : FAIL;
    const notes = [role];
    if (w.estimated) {
      notes.push(`Estimated from ${num(w.overall)} mm overall width minus ${s.clearWidthDeduction} mm`);
      if (Math.abs(w.value - required) <= s.clearWidthDeduction) {
        status = WARN;
        notes.push(`Within the ${s.clearWidthDeduction} mm estimate margin, so measure the effective clear width`);
      }
    }
    rows.push({ ...base, ...extra, status, value: `${num(w.value)} mm`, required: `≥ ${required} mm`, clause, source: w.source,
      estimated: w.estimated, note: notes.join('. ') });
  }
  return rows;
}

// ---------------- stairs ----------------

function stairGeometry(model, el) {
  const out = { source: [] };
  if (el.type === 'IFCSTAIRFLIGHT') {
    if (typeof el.args[8] === 'number') { out.risers = el.args[8]; out.source.push('IfcStairFlight.NumberOfRisers'); }
    if (typeof el.args[10] === 'number') { out.rise = model.lengthMm(el.args[10]); out.source.push('IfcStairFlight.RiserHeight'); }
    if (typeof el.args[11] === 'number') { out.going = model.lengthMm(el.args[11]); out.source.push('IfcStairFlight.TreadLength'); }
  }
  const pick = (key, names, isLength = true) => {
    if (out[key] != null) return;
    const p = model.findProp(el.id, names);
    if (p && typeof p.value === 'number') { out[key] = isLength ? model.lengthMm(p.value) : p.value; out.source.push(`${p.pset}.${p.name}`); }
  };
  pick('rise', ['RiserHeight', 'Actual Riser Height', 'ActualRiserHeight', 'Riser Height']);
  pick('going', ['TreadLength', 'Actual Tread Depth', 'ActualTreadDepth', 'Tread Depth', 'Going']);
  pick('risers', ['NumberOfRiser', 'NumberOfRisers', 'Actual Number of Risers', 'ActualNumberOfRisers'], false);
  return out;
}

const STAIR_PARTIAL = 'Checks the rise, going and pitch the model reports. Width, handrails, landings and nosings are not checked.';

export function checkStairs(model, s, ctx) {
  const c = ctxOf(ctx);
  const rows = [];
  const items = model.ofType('IFCSTAIRFLIGHT');
  const withFlights = new Set(items.map((f) => model.parent.get(f.id)).filter((x) => x != null));
  for (const st of model.ofType('IFCSTAIR')) if (!withFlights.has(st.id)) items.push(st);

  const flightNo = new Map();
  for (const el of items) {
    const p = model.parent.get(el.id);
    if (el.type === 'IFCSTAIRFLIGHT' && p != null) { flightNo.set(p, (flightNo.get(p) || 0) + 1); el._n = flightNo.get(p); }
  }

  for (const el of items) {
    const parentId = model.parent.get(el.id);
    const parent = parentId != null ? model.get(parentId) : null;
    const stairGuid = parent && parent.type === 'IFCSTAIR' ? parent.args[0] : el.args[0];
    const name = (parent && parent.args[2]) || el.args[2] || '(unnamed stair)';
    const tag = el.type === 'IFCSTAIRFLIGHT' ? `Flight ${el._n || 1}` : 'Whole stair';
    const guid = el.args[0];
    const catKey = c.stairCategory[stairGuid] || s.stairCategory;
    const cat = STAIR_CATEGORIES[catKey];
    const base = { guid, stairGuid, name, tag, storey: model.storeyOf(el.id), kind: 'stair', category: catKey,
      categoryOverridden: c.stairCategory[stairGuid] != null, partial: STAIR_PARTIAL };
    if (c.exclusions[guid] != null || c.exclusions[stairGuid] != null) {
      rows.push({ ...base, check: 'All checks', status: SKIP, value: '—', required: '—', doc: 'K', note: `Excluded: ${c.exclusions[guid] || c.exclusions[stairGuid] || 'no reason given'}`, excludedBy: 'user' });
      continue;
    }
    const g = stairGeometry(model, el);
    const source = g.source.join(', ');
    if (g.rise == null || g.going == null) {
      rows.push({ ...base, check: 'Rise and going', status: WARN, value: 'missing', required: `R ≤ ${cat.maxRise}, G ≥ ${cat.minGoing}`,
        clause: 'TGD K Table 1', doc: 'K', source, note: 'Riser height or going is not in the model' });
      continue;
    }
    const R = g.rise, G = g.going;
    if (R < 50 || R > 400 || G < 100 || G > 800) {
      const ftR = (R / model.lengthToMm) * 304.8, ftG = (G / model.lengthToMm) * 304.8;
      const feet = ftR >= 100 && ftR <= 250 && ftG >= 150 && ftG <= 500;
      rows.push({ ...base, check: 'Rise and going', status: WARN, value: `${num(R, 1)} / ${num(G, 1)} mm`,
        required: `R ≤ ${cat.maxRise}, G ≥ ${cat.minGoing}`, clause: 'TGD K Table 1', doc: 'K', source,
        note: feet
          ? `These values are not plausible for a stair. Read as feet they would be ${num(ftR)} mm rise and ${num(ftG)} mm going, so the exporter probably wrote them in the wrong units. Check the stair in the original model.`
          : 'These values are not plausible for a stair. Check the stair in the model.' });
      continue;
    }
    const pitch = Math.atan(R / G) * 180 / Math.PI;
    const gait = 2 * R + G;
    const add = (check, ok, value, required, clause, doc, note = '') => rows.push({ ...base, check, status: ok ? PASS : FAIL, value, required, clause, doc, source, note });
    const catNote = `${cat.label} stair${base.categoryOverridden ? ' (set by you)' : ''}`;
    add('Rise', R <= cat.maxRise, `${num(R, 1)} mm`, `≤ ${cat.maxRise} mm`, 'TGD K Table 1', 'K', catNote);
    add('Going', G >= cat.minGoing, `${num(G, 1)} mm`, `≥ ${cat.minGoing} mm`, 'TGD K Table 1', 'K', catNote);
    add('Pitch', pitch <= cat.maxPitch + 1e-9, `${num(pitch, 1)}°`, `≤ ${cat.maxPitch}°`, 'TGD K Table 1', 'K', catNote);
    add('2R + G', gait >= s.gaitMin && gait <= s.gaitMax, `${num(gait)} mm`, `${s.gaitMin}–${s.gaitMax} mm`, 'TGD K Table 1, note', 'K');
    if (s.checkAmbulant && catKey !== 'private') {
      add('Ambulant rise', R >= s.ambulantRiseMin && R <= s.ambulantRiseMax, `${num(R, 1)} mm`, `${s.ambulantRiseMin}–${s.ambulantRiseMax} mm`, 'TGD M 1.3.4.3', 'M');
      add('Ambulant going', G >= s.ambulantGoingMin, `${num(G, 1)} mm`, `≥ ${s.ambulantGoingMin} mm`, 'TGD M 1.3.4.3', 'M');
      if (g.risers != null) {
        const flightRise = g.risers * R;
        add('Flight rise', flightRise <= s.ambulantFlightRiseMax, `${num(flightRise)} mm (${g.risers} risers)`, `≤ ${s.ambulantFlightRiseMax} mm`, 'TGD M 1.3.4.3', 'M');
      }
    }
  }
  return rows;
}

// ---------------- accessible WCs ----------------

export function spaceArea(model, sp) {
  const p = model.findProp(sp.id, ['NetFloorArea']) || model.findProp(sp.id, ['GrossFloorArea']) || model.findProp(sp.id, ['Area']);
  if (!p || typeof p.value !== 'number') return null;
  return { value: p.value * model.areaToM2, source: `${p.pset}.${p.name}` };
}

const WC_PARTIAL = 'Area only. The room width, length, turning space and fittings are not checked.';

export function checkAccessibleWCs(model, s, ctx) {
  const c = ctxOf(ctx);
  let re;
  try { re = new RegExp(s.wcPattern, 'i'); } catch { re = /accessible wc/i; }
  const rows = [];
  for (const sp of model.ofType('IFCSPACE')) {
    const number = sp.args[2] || '';
    const longName = sp.args[7] || '';
    if (!re.test(longName) && !re.test(number)) continue;
    const guid = sp.args[0];
    const base = { guid, name: longName || number, tag: number, storey: model.storeyOf(sp.id), kind: 'room', check: 'Floor area', clause: 'TGD M 1.4.5', doc: 'M', partial: WC_PARTIAL };
    if (c.exclusions[guid] != null) {
      rows.push({ ...base, status: SKIP, value: '—', required: '—', clause: '', note: `Excluded: ${c.exclusions[guid] || 'no reason given'}`, excludedBy: 'user' });
      continue;
    }
    const a = spaceArea(model, sp);
    if (!a) { rows.push({ ...base, status: WARN, value: 'missing', required: `≥ ${s.wcMinArea} m²`, note: 'The room area is not in the model' }); continue; }
    rows.push({ ...base, status: a.value >= s.wcMinArea - 1e-6 ? PASS : FAIL, value: `${num(a.value, 2)} m²`, required: `≥ ${s.wcMinArea} m²`, source: a.source,
      note: s.wcMinArea >= 4.5 ? 'Room of 1800 × 2500 mm or larger' : 'Room of 1500 × 2200 mm or larger' });
  }
  return rows;
}

// ---------------- helpers for the new checks ----------------

export const yes = (p) => !!p && p.value && typeof p.value === 'object' && 'value' in p.value && (p.value.value === 'T' || p.value.value === 'TRUE');
const no = (p) => !!p && p.value && typeof p.value === 'object' && 'value' in p.value && (p.value.value === 'F' || p.value.value === 'FALSE');

// Fire resistance in minutes from labels such as "60", "REI 60", "FD30S", "E30 Sa", "1 hr", "90 min"
export function fireMinutes(v) {
  if (v == null) return null;
  if (typeof v === 'number') return v > 0 && v <= 240 ? v : null;
  const s = String(v).toLowerCase();
  const h = s.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour)/);
  if (h) return Math.round(parseFloat(h[1]) * 60);
  const m = s.match(/(\d{2,3})/);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  return n >= 15 && n <= 240 ? n : null;
}

// Revit names elements "Family:Type:ElementId"; drop the id to get the type name
export const typeName = (model, e) => {
  const t = model.typeOf.get(e.id);
  if (t != null) { const te = model.get(t); if (te && te.args[2]) return te.args[2]; }
  return String(e.args[2] || '(unnamed)').replace(/:\d+$/, '');
};

// ---------------- TGD B: fire doors ----------------

const FIRE_PARTIAL = 'Checks the rating recorded in the model against the wall the door sits in. The door’s position (stairway, corridor or compartment), smoke seals and self-closers are not checked.';

export function checkFireDoors(model, s, ctx) {
  if (s.checkFire === false) return [];
  const c = ctxOf(ctx);
  const openingOfDoor = new Map(), wallOfOpening = new Map();
  for (const r of model.ofType('IFCRELFILLSELEMENT')) if (r.args[4] && r.args[5]) openingOfDoor.set(r.args[5].id, r.args[4].id);
  for (const r of model.ofType('IFCRELVOIDSELEMENT')) if (r.args[4] && r.args[5]) wallOfOpening.set(r.args[5].id, r.args[4].id);
  const rows = [];
  const dwelling = s.buildingType === 'dwelling';
  for (const door of model.ofType('IFCDOOR', 'IFCDOORSTANDARDCASE')) {
    const op = openingOfDoor.get(door.id);
    const wallId = op != null ? wallOfOpening.get(op) : null;
    if (wallId == null) continue;
    const wall = model.get(wallId);
    const wr = model.findProp(wallId, ['FireRating', 'Fire Rating']);
    const wallMin = wr ? fireMinutes(wr.value) : null;
    if (!wallMin) continue;                                   // not a fire-resisting wall
    const guid = door.args[0];
    const name = door.args[2] || '(unnamed door)';
    const base = { guid, name, tag: door.args[7] || '', storey: model.storeyOf(door.id), kind: 'door', check: 'Fire resistance', doc: 'B',
      clause: dwelling ? 'TGD B Vol 2' : 'TGD B Vol 1, Table 36', partial: FIRE_PARTIAL, wallName: typeName(model, wall) };
    if (c.exclusions[guid] != null) { rows.push({ ...base, status: SKIP, value: '—', required: '—', note: `Excluded: ${c.exclusions[guid] || 'no reason given'}`, excludedBy: 'user' }); continue; }
    const dr = model.findProp(door.id, ['FireRating', 'Fire Rating']);
    const doorMin = dr ? fireMinutes(dr.value) : null;
    const required = `${wallMin} min (wall)`;
    const wallNote = `In ${base.wallName}, rated ${wr.value}`;
    if (doorMin == null) {
      const placeholder = dr && String(dr.value).trim() !== '';
      rows.push({ ...base, status: FAIL, value: placeholder ? `“${dr.value}”` : 'none', required, source: dr ? `${dr.pset}.${dr.name}` : '',
        note: `${wallNote}. ${placeholder ? 'The door’s fire rating is not a rating (it has no minutes in it)' : 'The door has no fire rating'}. A door in a fire-resisting wall needs fire resistance.` });
    } else if (doorMin >= wallMin) {
      rows.push({ ...base, status: PASS, value: `${doorMin} min`, required, source: `${dr.pset}.${dr.name}`, note: `${wallNote}. Door rated ${dr.value}.` });
    } else {
      rows.push({ ...base, status: WARN, value: `${doorMin} min`, required, source: `${dr.pset}.${dr.name}`,
        note: `${wallNote}. The door is rated less than the wall. That is acceptable in some positions (for example E30 Sa to a protected stairway or corridor), so check where the door is.` });
    }
  }
  return rows;
}

// ---------------- TGD K: guarding and handrails ----------------

const GUARD_PARTIAL = 'Checks the height recorded in the model. Gaps (100 mm sphere), climbability and strength are not checked.';

export function checkGuarding(model, s, ctx) {
  if (s.checkGuarding === false) return [];
  const c = ctxOf(ctx);
  const rows = [];
  const missingByType = new Map();
  const dwelling = s.buildingType === 'dwelling';
  for (const r of model.ofType('IFCRAILING')) {
    const guid = r.args[0];
    const name = r.args[2] || '(unnamed railing)';
    const parentId = model.parent.get(r.id);
    const parent = parentId != null ? model.get(parentId) : null;
    const onStair = (parent && /IFCSTAIR|IFCRAMP/.test(parent.type)) || /stair|ramp/i.test(name);
    const pre = r.args[8] && r.args[8].value;
    const handrail = pre === 'HANDRAIL' || (/handrail/i.test(name) && !/guard|balust/i.test(name));
    const external = yes(model.findProp(r.id, ['IsExternal']));
    const base = { guid, name: String(name).replace(/:\d+$/, ''), tag: r.args[7] || '', storey: model.storeyOf(r.id), kind: 'rail', doc: 'K', partial: GUARD_PARTIAL };
    if (c.exclusions[guid] != null) { rows.push({ ...base, check: handrail ? 'Handrail height' : 'Guarding height', status: SKIP, value: '—', required: '—', note: `Excluded: ${c.exclusions[guid] || 'no reason given'}`, excludedBy: 'user' }); continue; }
    const hp = model.findProp(r.id, ['Height'], { pset: 'Pset_RailingCommon' }) || model.findProp(r.id, ['Railing Height', 'Height', 'Top Rail Height']);
    const h = hp && typeof hp.value === 'number' ? model.lengthMm(hp.value) : null;
    let required, ok, clause, where;
    if (handrail) {
      where = onStair ? 'Handrail on a stair' : 'Handrail';
      required = `${s.handrailMin}–${s.handrailMax} mm`; clause = 'TGD K 1.1.17';
      ok = (v) => v >= s.handrailMin - 1 && v <= s.handrailMax + 1;
    } else {
      const min = onStair ? s.guardStairMin : (external ? s.guardExternalMin : s.guardOtherMin);
      where = onStair ? 'Guarding to a stair or ramp' : (external ? 'External guarding (balcony or roof edge)' : (dwelling ? 'Internal guarding (landing or floor edge)' : 'Guarding to a landing, floor edge or balcony'));
      required = `≥ ${min} mm`; clause = 'TGD K Diagram 6';
      ok = (v) => v >= min - 1;
    }
    const check = handrail ? 'Handrail height' : 'Guarding height';
    if (h == null) {
      // many railings without a height are usually one railing type modelled in pieces: report the type once
      const key = `${base.storey}|${check}|${required}`;
      const g = missingByType.get(key);
      if (g) { g.instances.push(guid); g.tag = `${g.instances.length} railings`; g.name = `Railings without a height`; continue; }
      const row = { ...base, tag: '1 railing', check, status: WARN, value: 'missing', required, clause, note: `${where}. The height is not in the model.`, instances: [guid] };
      missingByType.set(key, row); rows.push(row);
      continue;
    }
    rows.push({ ...base, check, status: ok(h) ? PASS : FAIL, value: `${num(h)} mm`, required, clause, source: `${hp.pset}.${hp.name}`, note: `${where}.` });
  }
  for (const row of missingByType.values()) {
    if (row.instances.length === 1) { delete row.instances; row.tag = ''; }
    else { row.kind = 'type'; row.guid = `${row.instances[0]}-group`; row.note = `${row.note.replace('The height is not in the model.', '')}None of these ${row.instances.length} railings has a height in the model.`; }
  }
  return rows;
}

// ---------------- TGD L: U-values ----------------

const ENERGY_PARTIAL = 'Checks each construction type against the TGD L Table 1 average. Compliance is judged on the area-weighted average and on the whole-building energy assessment (DEAP or NEAP), so a type marked Review can still comply.';

function energyKind(model, e) {
  const name = `${e.args[2] || ''} ${typeName(model, e)}`.toLowerCase();
  const pre = (e.args[8] && e.args[8].value) || (e.type === 'IFCROOF' ? (e.args[8] && e.args[8].value) : '');
  switch (e.type) {
    case 'IFCWALL': case 'IFCWALLSTANDARDCASE': case 'IFCWALLELEMENTEDCASE':
      // below-ground and party walls are not part of the external envelope in Table 1
      return /foundation|footing|retaining|party|separating|basement/.test(name) ? null : 'wall';
    case 'IFCWINDOW': case 'IFCWINDOWSTANDARDCASE': return 'window';
    case 'IFCDOOR': case 'IFCDOORSTANDARDCASE': return 'door';
    case 'IFCCURTAINWALL': return 'curtainWall';
    case 'IFCROOF': return /flat/.test(name) || pre === 'FLAT_ROOF' ? 'flatRoof' : (/pitch|slope|tile|slate|gable|hip/.test(name) || /GABLE|HIP|SHED|MANSARD|GAMBREL|BARREL|BUTTERFLY|PAVILION|DOME|RAINBOW/.test(pre || '') ? 'pitchedRoof' : 'roof');
    case 'IFCSLAB':
      if (pre === 'ROOF') return /pitch|slope|tile|slate/.test(name) ? 'pitchedRoof' : (/flat/.test(name) ? 'flatRoof' : 'roof');
      if (pre === 'BASESLAB' || /ground|grnd|on grade|ground.?bearing|bearing slab/.test(name)) return 'groundFloor';
      return 'exposedFloor';
    default: return null;
  }
}
const KIND_LABEL = { wall: 'External wall', window: 'Window', door: 'External door', curtainWall: 'Curtain wall', pitchedRoof: 'Pitched roof', flatRoof: 'Flat roof', roof: 'Roof', groundFloor: 'Ground floor', exposedFloor: 'Exposed floor' };

export function checkEnergy(model, s, ctx) {
  if (s.checkEnergy === false) return [];
  const c = ctxOf(ctx);
  const L = U_LIMITS[s.buildingType] || U_LIMITS.nondwelling;
  const groups = new Map();
  const types = ['IFCWALL', 'IFCWALLSTANDARDCASE', 'IFCWALLELEMENTEDCASE', 'IFCWINDOW', 'IFCWINDOWSTANDARDCASE', 'IFCDOOR', 'IFCDOORSTANDARDCASE', 'IFCCURTAINWALL', 'IFCROOF', 'IFCSLAB'];
  for (const e of model.ofType(...types)) {
    const kind = energyKind(model, e);
    if (!kind) continue;
    // Roofs count whatever IsExternal says; floors only when external or on the ground; others only when external
    const ext = model.findProp(e.id, ['IsExternal']);
    if (kind === 'groundFloor') { /* ground floors lose heat to the ground */ }
    else if (kind === 'exposedFloor') { if (!yes(ext)) continue; }
    else if (!/roof/i.test(kind)) { if (!yes(ext)) continue; }
    // a roof slab that is part of an IfcRoof is checked through the roof
    const p = model.parent.get(e.id);
    if (p != null && model.get(p)?.type === 'IFCROOF') continue;
    const up = model.findProp(e.id, ['ThermalTransmittance', 'Thermal Transmittance', 'U-Value', 'UValue', 'Heat Transfer Coefficient (U)']);
    let u = up && typeof up.value === 'number' ? up.value : null;
    let calc = null;
    if (u == null && s.uFromLayers !== false && !/window|door|curtain/i.test(kind)) {
      const layers = materialLayers(model, e);
      if (layers) { calc = uFromLayers(layers, surfaceOf(kind)); if (calc.u != null) u = calc.u; }
    }
    const tName = typeName(model, e);
    const key = `${kind}|${tName}|${u == null ? 'none' : u.toFixed(3)}|${calc && calc.u != null ? 'calc' : ''}`;
    if (!groups.has(key)) groups.set(key, { kind, tName, u, calc, source: calc && calc.u != null ? 'Calculated from material layers' : (up ? `${up.pset}.${up.name}` : ''), guids: [], areas: [], storeys: new Set(), typeGuid: (() => { const t = model.typeOf.get(e.id); return t != null ? model.get(t)?.args[0] : null; })() });
    const g = groups.get(key);
    g.guids.push(e.args[0]);
    const ar = areaOf(model, e);
    g.areas.push(ar ? ar.value : null);
    g.storeys.add(model.storeyOf(e.id));
  }
  const rows = [];
  for (const g of groups.values()) {
    const guid = g.typeGuid ? `${g.typeGuid}${g.u == null ? '' : `-${g.u.toFixed(3)}`}` : g.guids[0];
    const lim = g.kind === 'roof' ? L.pitchedRoof : L[g.kind];
    const label = KIND_LABEL[g.kind];
    const base = { guid, name: g.tName, tag: `${label}, ${g.guids.length} ${g.guids.length === 1 ? 'instance' : 'instances'}`, storey: [...g.storeys].join(', '),
      kind: 'type', check: 'U-value', doc: s.buildingType === 'dwelling' ? 'L' : 'L2', clause: 'TGD L Table 1', partial: ENERGY_PARTIAL, instances: g.guids,
      uValue: g.u, uSource: g.source, energyKind: g.kind, areas: g.areas };
    if (c.exclusions[guid] != null) { rows.push({ ...base, status: SKIP, value: '—', required: '—', note: `Excluded: ${c.exclusions[guid] || 'no reason given'}`, excludedBy: 'user' }); continue; }
    const req = `≤ ${lim[0]} W/m²K`;
    if (g.u == null) {
      const why = g.calc && g.calc.unknown ? ` It could not be worked out from the material layers because these materials are not recognised: ${g.calc.unknown.slice(0, 4).join(', ')}.` : '';
      rows.push({ ...base, status: WARN, value: 'missing', required: req, note: `${label}. The U-value is not in the model.${why}` }); continue;
    }
    const v = `${g.u < 1 ? g.u.toFixed(2) : g.u.toFixed(1)} W/m²K`;
    if (g.calc && g.calc.u != null) {
      const ground = g.kind === 'groundFloor';
      const layersTxt = `Calculated from the layers (ISO 6946): ${g.calc.used.join('; ')}.`;
      const typical = g.calc.typical ? ' Some conductivities are typical values for the material, not the product’s declared value.' : '';
      const groundTxt = ground ? ' The ground’s own resistance (ISO 13370) is not included, so the real U-value will be lower.' : '';
      if (g.u <= lim[0] + 1e-9) rows.push({ ...base, status: PASS, value: v, required: req, source: g.source, estimated: true, note: `${label}. ${layersTxt}${typical}${groundTxt}` });
      else rows.push({ ...base, status: WARN, value: v, required: req, source: g.source, estimated: true, note: `${label}. Above the limit on this calculation. ${layersTxt}${typical}${groundTxt} Confirm with a full U-value calculation.` });
      continue;
    }
    const opaque = !/window|door|curtain/i.test(g.kind);
    if ((opaque && g.u > 6) || g.u > 7) {
      rows.push({ ...base, status: WARN, value: v, required: req, source: g.source, note: `${label}. This U-value is not plausible, which usually means the materials have no thermal properties in Revit. Check the type’s thermal properties.` });
      continue;
    }
    const roofNote = g.kind === 'roof' ? ' Roof type not recorded, so the stricter pitched roof value is used.' : '';
    if (g.u <= lim[0] + 1e-9) rows.push({ ...base, status: PASS, value: v, required: req, source: g.source, note: `${label}.${roofNote}` });
    else if (g.u <= lim[1] + 1e-9) rows.push({ ...base, status: WARN, value: v, required: req, source: g.source, note: `${label}. Above the area-weighted average. Parts of an element may reach ${lim[1]} W/m²K if the average is still met.${roofNote}` });
    else rows.push({ ...base, status: FAIL, value: v, required: req, source: g.source, note: `${label}. Above ${lim[1]} W/m²K, the most any part of an element may reach.${roofNote}` });
  }
  // area-weighted average per element kind, which is what Table 1 limits
  const byKind = new Map();
  for (const g of groups.values()) {
    const k = g.kind === 'roof' ? 'pitchedRoof' : g.kind;
    let o = byKind.get(k); if (!o) byKind.set(k, (o = { au: 0, a: 0, n: 0, known: 0, guids: [], calc: false, bad: false }));
    const opaque = !/window|door|curtain/i.test(g.kind);
    const implausible = g.u != null && ((opaque && g.u > 6) || g.u > 7);
    if (implausible) o.bad = true;
    if (g.calc && g.calc.u != null) o.calc = true;
    g.guids.forEach((gid, i) => { o.n++; o.guids.push(gid); const A = g.areas[i]; if (A != null && g.u != null && !implausible && !c.exclusions[gid]) { o.au += A * g.u; o.a += A; o.known++; } });
  }
  for (const [k, o] of byKind) {
    if (o.n < 2 || o.known < o.n * 0.8 || o.a <= 0) continue;
    const avg = o.au / o.a, lim = L[k];
    if (!lim) continue;
    const label = KIND_LABEL[k];
    rows.push({ guid: `avg:${k}`, name: `${label}s, area-weighted average`, tag: `${o.known} of ${o.n} elements, ${Math.round(o.a)} m²`, storey: 'All', kind: 'type', check: 'Average U-value',
      doc: s.buildingType === 'dwelling' ? 'L' : 'L2', clause: 'TGD L Table 1', instances: o.guids, status: avg <= lim[0] + 1e-9 ? PASS : (o.calc || o.bad ? WARN : FAIL),
      value: `${avg.toFixed(2)} W/m²K`, required: `≤ ${lim[0]} W/m²K`, estimated: o.known < o.n || o.calc,
      note: `Average weighted by area over ${o.known} elements with both a U-value and an area.${o.known < o.n ? ' Elements without an area, or with an implausible U-value, are left out.' : ''}${o.calc ? ' Includes U-values worked out from material layers.' : ''}` });
  }
  return rows.sort((a, b) => ({ fail: 0, warn: 1, pass: 2, skip: 3 }[a.status] - { fail: 0, warn: 1, pass: 2, skip: 3 }[b.status]));
}

// ---------------- model readiness ----------------

export function checkData(model) {
  const rows = [];
  const doors = model.ofType('IFCDOOR', 'IFCDOORSTANDARDCASE');
  const missing = (list, pred) => list.filter(pred).length;
  const of = (k, total) => (total ? `${k} of ${total}` : '—');
  const noWidth = missing(doors, (d) => typeof d.args[9] !== 'number' && !model.findProp(d.id, ['Width', 'ClearWidth']));
  const noExt = missing(doors, (d) => !model.findProp(d.id, ['IsExternal']));
  const noFire = missing(doors, (d) => { const p = model.findProp(d.id, ['FireRating']); return !p || fireMinutes(p.value) == null; });
  const noStorey = missing(doors, (d) => model.storeyOf(d.id) === '(no storey)');
  rows.push({ name: 'Doors without a width', status: noWidth ? WARN : PASS, value: of(noWidth, doors.length), affects: 'Door width checks',
    fix: 'Make sure door families have a Width parameter and are exported as IfcDoor.' });
  rows.push({ name: 'Doors without internal or external set', status: noExt ? WARN : PASS, value: of(noExt, doors.length), affects: 'Which door width applies',
    fix: 'Set the door Function parameter to Interior or Exterior in Revit, or mark doors in TGD Check.' });
  const extDoors = doors.filter((d) => yes(model.findProp(d.id, ['IsExternal']))).length;
  if (doors.length >= 8 && extDoors / doors.length > 0.5) rows.push({ name: 'Doors marked external', status: WARN, value: of(extDoors, doors.length),
    affects: 'Door widths: external doors need 1000 mm in buildings other than dwellings',
    fix: 'More than half the doors say they are external, which is unusual. Check the door Function parameter in Revit, or mark internal doors in TGD Check.' });
  rows.push({ name: 'Doors without a fire rating', status: noFire ? WARN : PASS, value: of(noFire, doors.length), affects: 'Fire door checks (TGD B)',
    fix: 'Fill in the Fire Rating parameter on door types with a rating such as FD30 or E30 Sa. Placeholder text does not count.' });
  const walls = model.ofType('IFCWALL', 'IFCWALLSTANDARDCASE', 'IFCWALLELEMENTEDCASE');
  const firewalls = walls.filter((w) => { const p = model.findProp(w.id, ['FireRating']); return p && fireMinutes(p.value) != null; }).length;
  rows.push({ name: 'Walls with a fire rating', status: firewalls ? PASS : WARN, value: of(firewalls, walls.length), affects: 'Fire door checks (TGD B)',
    fix: 'Fill in the Fire Rating parameter on fire-resisting wall types, for example 60.' });
  const ext = walls.filter((w) => yes(model.findProp(w.id, ['IsExternal'])));
  const extNoU = missing(ext, (w) => { const p = model.findProp(w.id, ['ThermalTransmittance']); return !p || typeof p.value !== 'number'; });
  rows.push({ name: 'External walls without a U-value', status: extNoU ? WARN : PASS, value: of(extNoU, ext.length), affects: 'U-value checks (TGD L)',
    fix: 'Give wall types thermal properties in Revit (Edit Type › Thermal Properties) and tick “Export IFC common property sets”.' });
  const wins = model.ofType('IFCWINDOW', 'IFCWINDOWSTANDARDCASE');
  const winNoU = missing(wins, (w) => { const p = model.findProp(w.id, ['ThermalTransmittance']); return !p || typeof p.value !== 'number'; });
  if (wins.length) rows.push({ name: 'Windows without a U-value', status: winNoU ? WARN : PASS, value: of(winNoU, wins.length), affects: 'U-value checks (TGD L)',
    fix: 'Fill in the Heat Transfer Coefficient (U) on window types in Revit.' });
  const rails = model.ofType('IFCRAILING');
  const railNoH = missing(rails, (r) => { const p = model.findProp(r.id, ['Height', 'Railing Height']); return !p || typeof p.value !== 'number'; });
  if (rails.length) rows.push({ name: 'Railings without a height', status: railNoH ? WARN : PASS, value: of(railNoH, rails.length), affects: 'Guarding checks (TGD K)',
    fix: 'Model railings with Revit’s railing tool so the railing height is exported.' });
  const acoustic = walls.filter((w) => model.findProp(w.id, ['AcousticRating'])).length;
  rows.push({ name: 'Walls with an acoustic rating', status: PASS, value: of(acoustic, walls.length), affects: 'Information only (TGD E is shown by site testing)',
    fix: '' });
  rows.push({ name: 'Doors not on a storey', status: noStorey ? WARN : PASS, value: of(noStorey, doors.length), affects: 'Storey filters and plans',
    fix: 'Host doors on levels in Revit.' });
  const spaces = model.ofType('IFCSPACE');
  const noArea = missing(spaces, (sp) => !spaceArea(model, sp));
  rows.push({ name: 'Rooms in the model', status: spaces.length ? PASS : WARN, value: String(spaces.length), affects: 'Accessible WC checks and room names on plans',
    fix: 'In the IFC export setup, tick “Export rooms in 3D views” and place rooms in Revit.' });
  if (spaces.length) rows.push({ name: 'Rooms without an area', status: noArea ? WARN : PASS, value: of(noArea, spaces.length), affects: 'Accessible WC checks',
    fix: 'In the IFC export setup, tick “Export base quantities”.' });
  const stairs = model.count('IFCSTAIR') + model.count('IFCSTAIRFLIGHT');
  rows.push({ name: 'Stairs and flights', status: PASS, value: String(stairs), affects: 'Stair checks', fix: '' });
  return rows.map((r) => ({ ...r, note: r.status === PASS ? '' : r.fix }));
}


// ---------------- TGD G: sanitary provision ----------------

const FIXTURE_KINDS = [
  ['wc', /TOILETPAN|WCSEAT/, /\bwc\b|w\.c|toilet|\bpan\b|water ?closet/i],
  ['urinal', /URINAL/, /urinal/i],
  ['basin', /WASHHANDBASIN/, /basin|lavatory|wash ?hand|vanity/i],
  ['sink', /SINK/, /sink/i],
  ['bath', /BATH/, /\bbath\b|bathtub/i],
  ['shower', /SHOWER/, /shower/i],
];
export function fixtureKind(e) {
  const pre = typeof e.args[8] === 'string' ? e.args[8] : (e.args[8] && e.args[8].value) || '';
  const name = `${e.args[2] || ''} ${e.args[4] || ''}`;
  for (const [k, re] of FIXTURE_KINDS) if (re.test(String(pre).toUpperCase())) return k;
  for (const [k, , re] of FIXTURE_KINDS) if (re.test(name)) return k;
  return null;
}
// WCs and wash basins for a workplace of n people (BS 6465-1, as referenced by TGD G)
export function sanitaryNeed(n) {
  if (n <= 0) return 0;
  if (n <= 5) return 1; if (n <= 25) return 2; if (n <= 50) return 3; if (n <= 75) return 4; if (n <= 100) return 5;
  return 5 + Math.ceil((n - 100) / 25);
}

export function checkHygiene(model, s, ctx, extra = {}) {
  if (s.checkHygiene === false) return [];
  const rows = [];
  const count = { wc: 0, urinal: 0, basin: 0, sink: 0, bath: 0, shower: 0 };
  const items = model.ofType('IFCSANITARYTERMINAL', 'IFCFLOWTERMINAL', 'IFCFURNISHINGELEMENT', 'IFCBUILDINGELEMENTPROXY');
  for (const e of items) {
    if (e.type !== 'IFCSANITARYTERMINAL' && !/\bwc\b|toilet|basin|sink|bath|shower|urinal|lavatory|wash ?hand/i.test(`${e.args[2] || ''} ${e.args[4] || ''}`)) continue;
    const k = fixtureKind(e); if (k) count[k]++;
  }
  const PARTIAL = 'Fittings are counted from the whole model. Separate provision for men and women, accessible fittings, hot and cold water and drainage are not checked.';
  const base = { kind: 'building', storey: '', doc: 'G', partial: PARTIAL };
  if (s.buildingType === 'dwelling') {
    const need = [['wc', 'WCs', 'at least 1', count.wc, 'TGD G 1.1'], ['basin', 'Wash basins', 'at least 1', count.basin, 'TGD G 1.1'],
      ['bathshower', 'Baths or showers', 'at least 1', count.bath + count.shower, 'TGD G 1.2'], ['sink', 'Kitchen sinks', 'at least 1', count.sink, 'TGD G 1.3']];
    for (const [k, label, req, n, clause] of need)
      rows.push({ ...base, guid: `hygiene:${k}`, name: label, tag: 'Whole dwelling', check: 'Sanitary provision', clause, status: n >= 1 ? PASS : FAIL, value: String(n), required: req,
        note: n >= 1 ? '' : `No ${label.toLowerCase()} were found in the model. If they are drawn, export them as IfcSanitaryTerminal or name them clearly.` });
    return rows;
  }
  // occupancy from room areas (TGD B Table 2 load factors)
  let people = 0, rooms = 0;
  const lf = extra.loadFactors || [];
  for (const sp of model.ofType('IFCSPACE')) {
    const a = spaceArea(model, sp); if (!a) continue;
    const nm = `${sp.args[7] || ''} ${sp.args[2] || ''}`;
    let f = s.defaultLoadFactor;
    for (const [re, ff] of lf) if (re.test(nm)) { f = ff; break; }
    if (f == null || f === 0) continue;
    people += Math.ceil(a.value / f); rooms++;
  }
  if (!rooms) {
    rows.push({ ...base, guid: 'hygiene:people', name: 'Occupancy', tag: 'Whole building', check: 'Sanitary provision', clause: 'TGD G 1.4', status: WARN, value: 'unknown', required: 'Room areas',
      note: 'No room areas were found, so the number of people, and the WCs they need, cannot be worked out. Export rooms with base quantities.' });
    return rows;
  }
  const need = sanitaryNeed(people);
  const wcs = count.wc + Math.floor(count.urinal / 2);
  const tag = `${people} people`;
  rows.push({ ...base, guid: 'hygiene:wc', name: 'WCs', tag, check: 'Sanitary provision', clause: 'TGD G 1.4, BS 6465-1', estimated: true, status: wcs >= need ? PASS : FAIL,
    value: `${count.wc}${count.urinal ? ` + ${count.urinal} urinals` : ''}`, required: `≥ ${need} for ${people} people`,
    note: `Occupancy worked out from ${rooms} rooms at TGD B load factors.${count.urinal ? ' Two urinals are counted as one WC.' : ''}${wcs >= need ? '' : ` ${need - wcs} more needed.`}` });
  rows.push({ ...base, guid: 'hygiene:basin', name: 'Wash basins', tag, check: 'Sanitary provision', clause: 'TGD G 1.4, BS 6465-1', estimated: true, status: count.basin >= need ? PASS : FAIL,
    value: String(count.basin), required: `≥ ${need} for ${people} people`, note: count.basin >= need ? 'At least one basin for each WC.' : `${need - count.basin} more needed.` });
  return rows;
}

// extra: { plans, keep, linked, practiceRules, spatial } — the checks that need plans, linked models or practice rules
export function runAll(model, settings, ctx, extra = {}) {
  const sp = extra.spatial || { space: [], stairs: [], escape: [], vent: [], overlays: {} };
  return {
    doors: checkDoors(model, settings, ctx),
    stairs: [...checkStairs(model, settings, ctx), ...sp.stairs],
    guarding: checkGuarding(model, settings, ctx),
    wcs: checkAccessibleWCs(model, settings, ctx),
    space: sp.space,
    fire: checkFireDoors(model, settings, ctx),
    escape: sp.escape,
    services: extra.services || [],
    energy: checkEnergy(model, settings, ctx),
    vent: sp.vent || [],
    hygiene: checkHygiene(model, settings, ctx, extra),
    practice: extra.practice || [],
    data: checkData(model),
    overlays: sp.overlays,
    planned: !!extra.planned,
  };
}

// Result categories in display order (data/readiness last)
export const CATEGORIES = [
  { key: 'doors', title: 'Door widths', part: 'M', noun: ['door', 'doors'] },
  { key: 'space', title: 'Circulation', part: 'M', noun: ['item', 'items'], plans: true },
  { key: 'stairs', title: 'Stairs and ramps', part: 'K', noun: ['stair flight', 'stair flights'] },
  { key: 'guarding', title: 'Guarding', part: 'K', noun: ['railing', 'railings'] },
  { key: 'wcs', title: 'Accessible WCs', part: 'M', noun: ['accessible WC', 'accessible WCs'] },
  { key: 'fire', title: 'Fire doors', part: 'B', noun: ['door', 'doors'] },
  { key: 'escape', title: 'Escape routes', part: 'B', noun: ['item', 'items'], plans: true },
  { key: 'services', title: 'Fire stopping', part: 'B', noun: ['crossing', 'crossings'], linked: true },
  { key: 'energy', title: 'U-values', part: 'L', noun: ['construction type', 'construction types'] },
  { key: 'vent', title: 'Purge ventilation', part: 'F', noun: ['room', 'rooms'], plans: true },
  { key: 'hygiene', title: 'Sanitary provision', part: 'G', noun: ['item', 'items'] },
  { key: 'practice', title: 'Practice rules', part: 'P', noun: ['item', 'items'] },
];
