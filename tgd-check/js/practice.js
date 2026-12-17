// Practice rules: a practice's own checks, run next to the TGD checks.
// A rule picks elements by IFC class (and optionally by name), then tests a property or the name.
//
// { id, title, applies: 'IfcDoor, IfcWall', nameFilter: '', test: 'exists' | 'equals' | 'contains' |
//   'matches' | 'min' | 'max' | 'between' | 'nameMatches', property: 'FireRating' or 'Pset_DoorCommon.FireRating',
//   value, value2, unit: 'mm' | '', severity: 'fail' | 'warn', note }

export const TESTS = {
  exists: 'has a value',
  equals: 'equals',
  contains: 'contains',
  matches: 'matches the pattern',
  min: 'is at least',
  max: 'is at most',
  between: 'is between',
  nameMatches: 'name matches the pattern',
};

export const EXAMPLES = [
  { title: 'Doors have a fire rating', applies: 'IfcDoor', nameFilter: '', test: 'exists', property: 'FireRating', value: '', value2: '', unit: '', severity: 'warn', note: 'Every door type should state its fire rating, or “None”.' },
  { title: 'Rooms are numbered', applies: 'IfcSpace', nameFilter: '', test: 'nameMatches', property: '', value: '^[A-Z]?\\d{1,4}', value2: '', unit: '', severity: 'warn', note: 'Room numbers start with an optional letter and digits, such as G01.' },
  { title: 'Internal doors at least 838 mm', applies: 'IfcDoor', nameFilter: '', test: 'min', property: 'OverallWidth', value: '838', value2: '', unit: 'mm', severity: 'fail', note: 'Practice standard leaf size for new buildings.' },
  { title: 'Walls say whether they are external', applies: 'IfcWall', nameFilter: '', test: 'exists', property: 'IsExternal', value: '', value2: '', unit: '', severity: 'warn', note: 'Needed for the energy and door checks.' },
];

const ATTR = { OverallWidth: 9, OverallHeight: 8 }; // IfcDoor and IfcWindow attributes

function classes(applies) {
  const out = new Set();
  for (const raw of String(applies || '').split(/[,;\s]+/)) {
    const t = raw.trim().toUpperCase();
    if (!t) continue;
    if (t === '*' || t === 'ANY') { out.add('*'); continue; }
    const name = t.startsWith('IFC') ? t : `IFC${t}`;
    out.add(name);
    if (/^IFC(WALL|DOOR|WINDOW|SLAB|BEAM|COLUMN)$/.test(name)) out.add(`${name}STANDARDCASE`);
    if (name === 'IFCWALL') out.add('IFCWALLELEMENTEDCASE');
  }
  return [...out];
}

const unwrap = (v) => (v && typeof v === 'object' && 'value' in v ? v.value : v);
const show = (v) => {
  if (v == null) return 'missing';
  if (v === 'T' || v === true) return 'Yes';
  if (v === 'F' || v === false) return 'No';
  return typeof v === 'number' ? (Math.abs(v) >= 100 ? v.toFixed(0) : String(Math.round(v * 1000) / 1000)) : String(v);
};

export function validateRule(r) {
  const errs = [];
  if (!String(r.title || '').trim()) errs.push('Give the rule a title.');
  if (!classes(r.applies).length) errs.push('Say which elements it applies to, such as IfcDoor.');
  if (r.test !== 'nameMatches' && !String(r.property || '').trim()) errs.push('Name the property to test.');
  if (['matches', 'nameMatches'].includes(r.test)) { try { new RegExp(r.value); } catch { errs.push('The pattern is not valid.'); } }
  if (['min', 'max', 'between'].includes(r.test) && !isFinite(parseFloat(r.value))) errs.push('Enter a number to compare with.');
  if (r.test === 'between' && !isFinite(parseFloat(r.value2))) errs.push('Enter the upper number.');
  if (r.nameFilter) { try { new RegExp(r.nameFilter, 'i'); } catch { errs.push('The name filter is not a valid pattern.'); } }
  return errs;
}

export function runPractice(model, rules, ctx) {
  const rows = [];
  const exclusions = (ctx && ctx.exclusions) || {};
  for (const rule of rules || []) {
    if (rule.enabled === false || validateRule(rule).length) continue;
    const cls = classes(rule.applies);
    const types = cls.includes('*') ? ['IFCWALL', 'IFCWALLSTANDARDCASE', 'IFCDOOR', 'IFCWINDOW', 'IFCSLAB', 'IFCSPACE', 'IFCSTAIR', 'IFCRAILING', 'IFCCOLUMN', 'IFCBEAM', 'IFCROOF'] : cls;
    const nf = rule.nameFilter ? new RegExp(rule.nameFilter, 'i') : null;
    const [psetName, propName] = rule.property && rule.property.includes('.') ? rule.property.split(/\.(.+)/) : [null, rule.property];
    const sev = rule.severity === 'fail' ? 'fail' : 'warn';
    let passed = 0, total = 0;
    for (const e of model.ofType(...types)) {
      const name = String(e.args[2] || e.args[7] || '');
      if (nf && !nf.test(name)) continue;
      const guid = e.args[0];
      if (exclusions[guid] != null) continue;
      total++;
      let ok, value;
      if (rule.test === 'nameMatches') {
        const nm = e.type === 'IFCSPACE' ? `${e.args[2] || ''}` : name;
        ok = new RegExp(rule.value).test(nm); value = nm || '(no name)';
      } else {
        let v = null;
        if (ATTR[propName] != null && /DOOR|WINDOW/.test(e.type) && typeof e.args[ATTR[propName]] === 'number') v = e.args[ATTR[propName]];
        else {
          const p = model.findProp(e.id, [propName], psetName ? { pset: psetName } : undefined);
          v = p ? unwrap(p.value) : null;
        }
        if (rule.unit === 'mm' && typeof v === 'number') v = model.lengthMm(v);
        const num = typeof v === 'number' ? v : parseFloat(v);
        switch (rule.test) {
          case 'exists': ok = v != null && String(v).trim() !== ''; break;
          case 'equals': ok = v != null && String(show(v)).toLowerCase() === String(rule.value).toLowerCase(); break;
          case 'contains': ok = v != null && String(v).toLowerCase().includes(String(rule.value).toLowerCase()); break;
          case 'matches': ok = v != null && new RegExp(rule.value, 'i').test(String(v)); break;
          case 'min': ok = isFinite(num) && num >= parseFloat(rule.value) - 1e-9; break;
          case 'max': ok = isFinite(num) && num <= parseFloat(rule.value) + 1e-9; break;
          case 'between': ok = isFinite(num) && num >= parseFloat(rule.value) - 1e-9 && num <= parseFloat(rule.value2) + 1e-9; break;
          default: ok = true;
        }
        value = show(v) + (rule.unit === 'mm' && typeof v === 'number' ? ' mm' : '');
      }
      if (ok) { passed++; continue; }
      const required = rule.test === 'nameMatches' ? `name matches ${rule.value}` : `${rule.property} ${TESTS[rule.test]}${['exists'].includes(rule.test) ? '' : ` ${rule.value}${rule.test === 'between' ? ` and ${rule.value2}` : ''}${rule.unit === 'mm' ? ' mm' : ''}`}`;
      rows.push({ guid, name: name.replace(/:\d+$/, '') || '(unnamed)', tag: e.type === 'IFCDOOR' ? (e.args[7] || '') : '', storey: model.storeyOf(e.id),
        kind: /DOOR/.test(e.type) ? 'door' : e.type === 'IFCSPACE' ? 'room' : 'element', check: rule.title, status: sev, value, required,
        clause: 'Practice rule', doc: null, note: rule.note || '', rule: rule.id });
    }
    rows.push({ guid: `rule:${rule.id}`, name: rule.title, tag: `${passed} of ${total} elements pass`, storey: 'All', kind: 'rule', check: rule.title,
      status: total && passed === total ? 'pass' : (total ? 'pass' : 'skip'), value: total ? `${passed} of ${total}` : 'no elements', required: rule.applies, clause: 'Practice rule', doc: null,
      note: total ? (passed === total ? 'Every element passes.' : `${total - passed} listed separately.`) : 'No elements match this rule.', summary: true, rule: rule.id });
  }
  return rows;
}
