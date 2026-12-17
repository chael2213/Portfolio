// U-values worked out from a construction's material layers (ISO 6946 simple method),
// and a fabric schedule of the external envelope for DEAP or NEAP input.

// Typical design thermal conductivities (W/mK), matched on material names. These are
// generic values in the range given by ISO 10456 and CIBSE Guide A; use the manufacturer's
// declared value for the real product.
export const CONDUCTIVITY = [
  [/phenolic/i, 0.020, 'Phenolic insulation'],
  [/\bpir\b|\bpur\b|polyiso|polyurethane|kingspan|xtratherm|celotex|recticel/i, 0.022, 'PIR or PUR insulation'],
  [/\bxps\b|extruded polystyrene|styrofoam/i, 0.034, 'Extruded polystyrene'],
  [/\beps\b|expanded polystyrene|polystyrene|aeroboard/i, 0.037, 'Expanded polystyrene'],
  [/mineral wool|rock ?wool|glass ?wool|stone ?wool|knauf|isover|rockwool|fibreglass|fiberglass/i, 0.035, 'Mineral wool'],
  [/insulation|insul\b|thermal/i, 0.035, 'Insulation (type not named)'],
  [/aerated|aircrete|thermalite|celcon|lightweight (concrete )?block|ytong/i, 0.15, 'Aerated concrete block'],
  [/hollow block|hollow concrete/i, 1.0, 'Hollow concrete block'],
  [/block/i, 1.33, 'Dense concrete block'],
  [/brick/i, 0.77, 'Brick'],
  [/screed/i, 1.15, 'Sand and cement screed'],
  [/concrete|in.?situ|precast|rc\b|reinforced/i, 2.3, 'Concrete'],
  [/plasterboard|gypsum|drywall|gyproc|sheetrock/i, 0.21, 'Plasterboard'],
  [/plaster/i, 0.57, 'Plaster'],
  [/render|stucco|cement|mortar/i, 1.0, 'Render'],
  [/osb|plywood|chipboard|mdf|particle ?board|sheathing|timber|wood|softwood|hardwood|stud|joist|lumber|glulam|clt/i, 0.13, 'Timber or board'],
  [/slate/i, 2.2, 'Slate'],
  [/granite|basalt/i, 2.8, 'Granite'],
  [/limestone|sandstone|stone/i, 2.3, 'Stone'],
  [/ceramic|tile|porcelain/i, 1.3, 'Ceramic tile'],
  [/glass/i, 1.0, 'Glass'],
  [/gravel|hardcore|aggregate/i, 2.0, 'Gravel or hardcore'],
  [/soil|earth|clay/i, 2.0, 'Ground'],
  [/carpet/i, 0.06, 'Carpet'],
  [/vinyl|linoleum|lino/i, 0.17, 'Vinyl'],
  [/bitumen|asphalt|felt|membrane|dpm|dpc|vapou?r|breather|epdm|pvc|polythene|polyethylene|waterproof/i, 0.23, 'Membrane'],
  [/steel/i, 50, 'Steel'],
  [/alumin/i, 160, 'Aluminium'],
  [/zinc/i, 110, 'Zinc'],
  [/copper/i, 380, 'Copper'],
];
const AIR = /\bair\b|cavity|air ?gap|air ?space/i;

// Surface resistances, ISO 6946 Table 7 (m²K/W)
const RS = { wall: [0.13, 0.04], roof: [0.10, 0.04], floor: [0.17, 0.04] };

function relIndex(model) {
  if (model._matIndex) return model._matIndex;
  const m = new Map();
  for (const rel of model.ofType('IFCRELASSOCIATESMATERIAL')) {
    const mat = rel.args[5];
    for (const o of rel.args[4] || []) if (o && o.id != null && mat) m.set(o.id, mat.id);
  }
  // material properties (IFC2x3 IfcThermalMaterialProperties, IFC4 IfcMaterialProperties)
  const lambda = new Map();
  for (const p of model.ofType('IFCTHERMALMATERIALPROPERTIES')) {
    if (p.args[0] && typeof p.args[4] === 'number') lambda.set(p.args[0].id, p.args[4]);
  }
  for (const p of model.ofType('IFCMATERIALPROPERTIES')) {
    const mat = p.args[3];
    if (!mat) continue;
    for (const r of p.args[2] || []) {
      const pe = r && model.get(r.id);
      if (!pe || !/thermalconductivity/i.test(String(pe.args[0]).replace(/\s/g, ''))) continue;
      const v = pe.args[2];
      const n = v && typeof v === 'object' && 'value' in v ? Number(v.value) : Number(v);
      if (n > 0) lambda.set(mat.id, n);
    }
  }
  model._matIndex = { m, lambda };
  return model._matIndex;
}

const unwrap = (v) => (v && typeof v === 'object' && 'value' in v ? v.value : v);

// Material layers of an element (its own association first, then its type's)
export function materialLayers(model, e) {
  const { m, lambda } = relIndex(model);
  let mid = m.get(e.id);
  if (mid == null) { const t = model.typeOf.get(e.id); if (t != null) mid = m.get(t); }
  if (mid == null) return null;
  let me = model.get(mid);
  if (!me) return null;
  if (me.type === 'IFCMATERIALLAYERSETUSAGE') me = model.get(me.args[0]?.id);
  if (!me || me.type !== 'IFCMATERIALLAYERSET') return null;
  const layers = [];
  for (const lr of me.args[0] || []) {
    const L = model.get(lr.id);
    if (!L) continue;
    const mat = L.args[0] ? model.get(L.args[0].id) : null;
    const name = mat ? String(mat.args[0] || '') : '';
    const t = typeof L.args[1] === 'number' ? model.lengthMm(L.args[1]) : 0;
    const vent = unwrap(L.args[2]);
    const ventilated = vent === 'T' || vent === true || vent === 'TRUE';
    let lam = mat ? lambda.get(mat.id) : null, src = lam ? 'model' : null, label = name;
    if (!lam && !AIR.test(name)) {
      const hit = CONDUCTIVITY.find(([re]) => re.test(name));
      if (hit) { lam = hit[1]; src = 'typical'; label = `${name} (${hit[2].toLowerCase()})`; }
    }
    layers.push({ name: name || '(unnamed material)', label, thickness: t, ventilated, air: AIR.test(name) && !lam, lambda: lam || null, source: src });
  }
  return layers.length ? layers : null;
}

// U-value (W/m²K) from layers. kind: 'wall' | 'roof' | 'floor'
export function uFromLayers(layers, kind) {
  const [rsi, rse] = RS[kind] || RS.wall;
  let R = rsi + rse;
  const used = [], unknown = [];
  let typical = false;
  for (const L of layers) {
    if (L.thickness <= 0) continue;
    if (L.ventilated) { used.push(`${L.name}: ventilated, ignored`); continue; }
    if (L.air) { const r = L.thickness >= 25 ? 0.18 : 0.11; R += r; used.push(`${L.name} ${Math.round(L.thickness)} mm, R ${r}`); continue; }
    if (!L.lambda) { unknown.push(L.name); continue; }
    R += L.thickness / 1000 / L.lambda;
    if (L.source === 'typical') typical = true;
    used.push(`${L.label} ${Math.round(L.thickness)} mm, λ ${L.lambda}`);
  }
  if (unknown.length) return { u: null, unknown, used };
  return { u: 1 / R, used, typical, R };
}

export function surfaceOf(kind) {
  if (/roof/i.test(kind)) return 'roof';
  if (/floor/i.test(kind)) return 'floor';
  return 'wall';
}

// ---------------- fabric schedule ----------------

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export function compass(deg) { return COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8]; }

export function areaOf(model, e) {
  const names = ['NetSideArea', 'NetArea', 'GrossSideArea', 'GrossArea', 'Area'];
  for (const n of names) {
    const p = model.findProp(e.id, [n]);
    if (p && typeof p.value === 'number' && p.value > 0) return { value: p.value * model.areaToM2, source: `${p.pset}.${p.name}` };
  }
  if (/WINDOW|DOOR/.test(e.type) && typeof e.args[8] === 'number' && typeof e.args[9] === 'number') {
    const a = model.lengthMm(e.args[8]) * model.lengthMm(e.args[9]) / 1e6;
    if (a > 0) return { value: a, source: 'OverallHeight × OverallWidth' };
  }
  return null;
}

// Direction an element faces, in degrees clockwise from true north, or null
function facing(model, geometry, e, centre, northDeg) {
  if (!geometry || !e.args[5]) return null;
  let m;
  try { m = geometry.placement(e.args[5]); } catch { return null; }
  const ox = m[9], oy = m[10];
  // a wall runs along its local X axis; its faces point along local ±Y. Windows and doors face local ±Y too.
  let nx = m[3], ny = m[4];
  const l = Math.hypot(nx, ny);
  if (l < 1e-6) return null;
  nx /= l; ny /= l;
  if (centre && (ox - centre[0]) * nx + (oy - centre[1]) * ny < 0) { nx = -nx; ny = -ny; }
  // project north is +Y; true north is rotated by northDeg (anticlockwise from +Y)
  const projDeg = Math.atan2(nx, ny) * 180 / Math.PI; // clockwise from +Y
  return (((projDeg + (northDeg || 0)) % 360) + 360) % 360;
}

export function fabricSchedule(model, { geometry = null, energyRows = [], north = 0 } = {}) {
  // centre of the external walls, to tell outside from inside
  let cx = 0, cy = 0, n = 0;
  const rows = [];
  const byGuid = new Map();
  for (const r of energyRows) for (const g of r.instances || [r.guid]) byGuid.set(g, r);
  const all = new Map(model.ofType('IFCWALL', 'IFCWALLSTANDARDCASE', 'IFCWALLELEMENTEDCASE', 'IFCWINDOW', 'IFCWINDOWSTANDARDCASE', 'IFCDOOR', 'IFCDOORSTANDARDCASE', 'IFCCURTAINWALL', 'IFCROOF', 'IFCSLAB').map((e) => [e.args[0], e]));
  const elems = [];
  for (const [g, r] of byGuid) { const e = all.get(g); if (e) elems.push([e, r]); }
  if (geometry) for (const [e] of elems) {
    if (!/WALL/.test(e.type) || !e.args[5]) continue;
    try { const m = geometry.placement(e.args[5]); cx += m[9]; cy += m[10]; n++; } catch { /* skip */ }
  }
  const centre = n ? [cx / n, cy / n] : null;
  for (const [e, r] of elems) {
    const a = areaOf(model, e);
    const deg = /WALL|WINDOW|DOOR|CURTAIN/.test(e.type) ? facing(model, geometry, e, centre, north) : null;
    rows.push({
      element: r.tag.split(',')[0], type: r.name, name: e.args[2] || '', guid: e.args[0], storey: model.storeyOf(e.id),
      u: r.uValue ?? null, uSource: r.uSource || '', area: a ? a.value : null, areaSource: a ? a.source : '',
      orientation: deg == null ? '' : compass(deg), bearing: deg == null ? null : Math.round(deg),
    });
  }
  return rows;
}
