// Minimal, dependency-free reader for IFC files in STEP Physical File format (.ifc).
// It indexes every entity, then decodes only the ones the checks ask for.
// Works with IFC2X3 and IFC4 exports (Revit, ArchiCAD, etc.).

// ---------- low-level value parsing ----------

class Ref { constructor(id) { this.id = id; } }
class Enum { constructor(v) { this.value = v; } }
class Typed { constructor(type, value) { this.type = type; this.value = value; } }

function decodeStepString(s) {
  // \X2\hhhh..\X0\  (UTF-16 hex), \X\hh (ISO-8859-1), \S\c (high half), '' -> '
  s = s.replace(/\\X2\\([0-9A-Fa-f]+)\\X0\\/g, (_, hex) => {
    let out = '';
    for (let i = 0; i + 4 <= hex.length; i += 4) out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
    return out;
  });
  s = s.replace(/\\X\\([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  s = s.replace(/\\S\\(.)/g, (_, c) => String.fromCharCode(c.charCodeAt(0) + 128));
  return s.replace(/''/g, "'");
}

// Parse the argument list of one entity, e.g.  'abc',#12,$,(1.,2.),.T.,IFCLABEL('x')
export function parseArgs(raw) {
  let i = 0;
  const n = raw.length;

  function skipWs() { while (i < n && /\s/.test(raw[i])) i++; }

  function parseValue() {
    skipWs();
    const c = raw[i];
    if (c === "'") {
      let j = i + 1, out = '';
      while (j < n) {
        if (raw[j] === "'") {
          if (raw[j + 1] === "'") { out += "''"; j += 2; continue; }
          break;
        }
        out += raw[j++];
      }
      i = j + 1;
      return decodeStepString(out);
    }
    if (c === '#') {
      let j = i + 1;
      while (j < n && /[0-9]/.test(raw[j])) j++;
      const id = parseInt(raw.slice(i + 1, j), 10);
      i = j;
      return new Ref(id);
    }
    if (c === '$') { i++; return null; }
    if (c === '*') { i++; return undefined; }
    if (c === '.') {
      const j = raw.indexOf('.', i + 1);
      const v = raw.slice(i + 1, j);
      i = j + 1;
      return new Enum(v);
    }
    if (c === '(') {
      i++;
      const list = [];
      skipWs();
      if (raw[i] === ')') { i++; return list; }
      while (i < n) {
        list.push(parseValue());
        skipWs();
        if (raw[i] === ',') { i++; continue; }
        if (raw[i] === ')') { i++; break; }
        break;
      }
      return list;
    }
    if (/[A-Za-z]/.test(c)) {
      // typed value, e.g. IFCLENGTHMEASURE(900.)
      let j = i;
      while (j < n && /[A-Za-z0-9_]/.test(raw[j])) j++;
      const type = raw.slice(i, j).toUpperCase();
      i = j;
      skipWs();
      if (raw[i] === '(') {
        i++;
        const inner = parseValue();
        skipWs();
        if (raw[i] === ')') i++;
        return new Typed(type, inner);
      }
      return new Typed(type, null);
    }
    // number
    let j = i;
    while (j < n && /[0-9eE+\-.]/.test(raw[j])) j++;
    const num = parseFloat(raw.slice(i, j));
    i = j;
    return num;
  }

  const args = [];
  skipWs();
  if (i >= n) return args;
  while (i < n) {
    args.push(parseValue());
    skipWs();
    if (raw[i] === ',') { i++; continue; }
    break;
  }
  return args;
}

// ---------- file indexing ----------

export class IfcModel {
  constructor(text, { onProgress } = {}) {
    this.onProgress = onProgress;
    this.raw = new Map();       // id -> { type, args (string) }
    this.byType = new Map();    // TYPE -> [ids]
    this.cache = new Map();     // id -> parsed args
    this.schema = (text.match(/FILE_SCHEMA\s*\(\s*\(\s*'([^']+)'/i) || [])[1] || 'unknown';
    this.header = {
      application: (text.match(/FILE_NAME\s*\(([\s\S]*?)\);/i) || [])[1] || '',
    };
    this._index(text);
    this._buildRelations();
    this._units();
  }

  _index(text) {
    let pos = text.search(/\bDATA\s*;/i);
    if (pos < 0) throw new Error('This does not look like an IFC (STEP) file: no DATA section found.');
    pos = text.indexOf(';', pos) + 1;
    const n = text.length;
    let comment = text.indexOf('/*', pos);   // next comment start, kept up to date (avoids rescanning the file)
    let nextReport = pos + 4e6;
    while (pos < n) {
      const hash = text.indexOf('#', pos);
      if (hash < 0) break;
      // skip comments between statements
      if (comment >= 0 && comment < pos) comment = text.indexOf('/*', pos);
      if (comment >= 0 && comment < hash) {
        const end = text.indexOf('*/', comment + 2);
        pos = end < 0 ? n : end + 2;
        continue;
      }
      const eq = text.indexOf('=', hash);
      if (eq < 0) break;
      const id = parseInt(text.slice(hash + 1, eq), 10);
      const paren = text.indexOf('(', eq);
      const type = text.slice(eq + 1, paren).trim().toUpperCase();
      // find the ';' that ends the statement (not inside a string)
      let j = paren + 1, inStr = false;
      while (j < n) {
        const ch = text.charCodeAt(j);
        if (ch === 39) inStr = !inStr;               // '
        else if (ch === 59 && !inStr) break;          // ;
        j++;
      }
      const stmt = text.slice(paren + 1, j);
      const close = stmt.lastIndexOf(')');
      const argStr = close >= 0 ? stmt.slice(0, close) : stmt;
      if (!Number.isNaN(id) && type) {
        this.raw.set(id, { type, args: argStr });
        let list = this.byType.get(type);
        if (!list) this.byType.set(type, (list = []));
        list.push(id);
      }
      pos = j + 1;
      if (this.onProgress && pos > nextReport) { nextReport = pos + 4e6; this.onProgress(pos / n); }
      let k = pos;
      while (k < n && text.charCodeAt(k) <= 32) k++;
      if (text.startsWith('ENDSEC', k)) break;
    }
  }

  get(id) {
    if (id instanceof Ref) id = id.id;
    const r = this.raw.get(id);
    if (!r) return null;
    let args = this.cache.get(id);
    if (!args) { args = parseArgs(r.args); this.cache.set(id, args); }
    return { id, type: r.type, args };
  }

  ofType(...types) {
    const out = [];
    for (const t of types) for (const id of this.byType.get(t.toUpperCase()) || []) out.push(this.get(id));
    return out;
  }

  // Project identity and true north (degrees anticlockwise from +Y), when the model has them
  info() {
    const p = this.ofType('IFCPROJECT')[0];
    const b = this.ofType('IFCBUILDING')[0];
    let north = null;
    for (const c of this.ofType('IFCGEOMETRICREPRESENTATIONCONTEXT')) {
      const tn = c.args[5] ? this.get(c.args[5]) : null;
      if (tn && tn.args[0]) { const [x, y] = tn.args[0]; north = Math.atan2(-x, y) * 180 / Math.PI; break; }
    }
    const app = (this.header.application.match(/'([^']*)'/g) || []).map((x) => x.slice(1, -1)).filter(Boolean);
    return { projectGuid: p ? p.args[0] : null, projectName: (p && (p.args[2] || p.args[5])) || '', buildingName: (b && (b.args[2] || b.args[7])) || '',
      application: app.slice(-3).join(' ').trim(), north };
  }

  count(type) { return (this.byType.get(type.toUpperCase()) || []).length; }

  // ---------- relationships ----------

  _buildRelations() {
    this.container = new Map();   // element id -> spatial structure id
    this.parent = new Map();      // part id -> whole id (IfcRelAggregates / IfcRelNests)
    this.psets = new Map();       // object id -> [pset ids]
    this.typeOf = new Map();      // object id -> type object id

    for (const rel of this.ofType('IFCRELCONTAINEDINSPATIALSTRUCTURE')) {
      const structure = rel.args[5];
      for (const el of rel.args[4] || []) if (el instanceof Ref) this.container.set(el.id, structure.id);
    }
    for (const rel of this.ofType('IFCRELAGGREGATES', 'IFCRELNESTS')) {
      const whole = rel.args[4];
      for (const part of rel.args[5] || []) if (part instanceof Ref && whole instanceof Ref) this.parent.set(part.id, whole.id);
    }
    for (const rel of this.ofType('IFCRELDEFINESBYPROPERTIES')) {
      const def = rel.args[5];
      const defs = Array.isArray(def) ? def : [def];
      for (const obj of rel.args[4] || []) {
        if (!(obj instanceof Ref)) continue;
        let list = this.psets.get(obj.id);
        if (!list) this.psets.set(obj.id, (list = []));
        for (const d of defs) if (d instanceof Ref) list.push(d.id);
      }
    }
    for (const rel of this.ofType('IFCRELDEFINESBYTYPE')) {
      const t = rel.args[5];
      for (const obj of rel.args[4] || []) if (obj instanceof Ref && t instanceof Ref) this.typeOf.set(obj.id, t.id);
    }
  }

  // Name of the storey (or other spatial container) an element sits in.
  storeyOf(id) {
    let cur = id;
    for (let depth = 0; depth < 10 && cur != null; depth++) {
      const containerId = this.container.get(cur);
      if (containerId != null) return this._spatialName(containerId);
      const p = this.parent.get(cur);
      if (p == null) break;
      const pe = this.get(p);
      if (pe && pe.type === 'IFCBUILDINGSTOREY') return this._spatialName(p);
      cur = p;
    }
    return '(no storey)';
  }

  _spatialName(id) {
    const e = this.get(id);
    if (!e) return '(no storey)';
    return e.args[2] || e.args[7] || e.type;
  }

  // ---------- units ----------

  _units() {
    this.lengthToMm = 1;     // project length unit -> mm
    this.areaToM2 = 1;       // project area unit -> m²
    this.angleToRad = 1;     // project plane angle unit -> radians
    this.lengthUnitLabel = 'unknown';
    const project = this.ofType('IFCPROJECT')[0];
    if (!project) return;
    const ua = this.get(project.args[8]);
    if (!ua) return;
    const prefixes = { EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3, HECTO: 1e2, DECA: 1e1,
      DECI: 1e-1, CENTI: 1e-2, MILLI: 1e-3, MICRO: 1e-6, NANO: 1e-9 };
    const scaleOf = (unitRef) => {
      const u = this.get(unitRef);
      if (!u) return null;
      if (u.type === 'IFCSIUNIT') {
        const p = u.args[2] instanceof Enum ? prefixes[u.args[2].value] || 1 : 1;
        return { scale: p, name: (u.args[2] instanceof Enum ? u.args[2].value : '') + (u.args[3]?.value || '') };
      }
      if (u.type === 'IFCCONVERSIONBASEDUNIT' || u.type === 'IFCCONVERSIONBASEDUNITWITHOFFSET') {
        const m = this.get(u.args[3]);
        if (!m) return null;
        const v = m.args[0] instanceof Typed ? m.args[0].value : m.args[0];
        const base = scaleOf(m.args[1]);
        return { scale: v * (base ? base.scale : 1), name: u.args[2] };
      }
      return null;
    };
    for (const ref of ua.args[0] || []) {
      const u = this.get(ref);
      if (!u) continue;
      const unitType = u.args[1] instanceof Enum ? u.args[1].value : null;
      if (unitType === 'LENGTHUNIT') {
        const s = scaleOf(ref);
        if (s) { this.lengthToMm = s.scale * 1000; this.lengthUnitLabel = s.name; }
      } else if (unitType === 'PLANEANGLEUNIT') {
        const s = scaleOf(ref);
        if (s) this.angleToRad = s.scale;
      } else if (unitType === 'AREAUNIT') {
        const s = scaleOf(ref);
        if (s) {
          // SI prefixes on area units apply to the base length (e.g. MILLI SQUARE_METRE = 1e-6 m²)
          this.areaToM2 = u.type === 'IFCSIUNIT' ? s.scale * s.scale : s.scale;
        }
      }
    }
  }

  // ---------- properties ----------

  // Returns every property and quantity attached to an object, occurrence first then type.
  // Each: { pset, name, value, valueType, kind: 'property'|'quantity', fromType }
  properties(id) {
    if (!this._propCache) this._propCache = new Map();
    if (this._propCache.has(id)) return this._propCache.get(id);
    const out = [];
    const addSet = (setId, fromType) => {
      const set = this.get(setId);
      if (!set) return;
      const setName = set.args[2] || '';
      if (set.type === 'IFCPROPERTYSET') {
        for (const pRef of set.args[4] || []) {
          const p = this.get(pRef);
          if (!p || p.type !== 'IFCPROPERTYSINGLEVALUE') continue;
          const nv = p.args[2];
          out.push({ pset: setName, name: p.args[0], value: nv instanceof Typed ? nv.value : nv,
            valueType: nv instanceof Typed ? nv.type : null, kind: 'property', fromType });
        }
      } else if (set.type === 'IFCELEMENTQUANTITY') {
        for (const qRef of set.args[5] || []) {
          const q = this.get(qRef);
          if (!q) continue;
          out.push({ pset: setName, name: q.args[0], value: q.args[3], valueType: q.type, kind: 'quantity', fromType });
        }
      }
    };
    for (const s of this.psets.get(id) || []) addSet(s, false);
    const t = this.typeOf.get(id);
    if (t != null) {
      const typeObj = this.get(t);
      for (const s of (typeObj && typeObj.args[5]) || []) if (s instanceof Ref) addSet(s.id, true);
    }
    this._propCache.set(id, out);
    return out;
  }

  // Find the first property whose name matches one of `names` (case/space/underscore-insensitive).
  findProp(id, names, { pset } = {}) {
    const norm = (s) => String(s || '').toLowerCase().replace(/[\s_\-]/g, '');
    const wanted = names.map(norm);
    const props = this.properties(id);
    for (const w of wanted) {
      for (const p of props) {
        if (pset && norm(p.pset) !== norm(pset)) continue;
        if (norm(p.name) === w && p.value !== null && p.value !== undefined) return p;
      }
    }
    return null;
  }

  // Convert a length-like property value to mm (project units, typed measures).
  lengthMm(v) {
    if (v == null || typeof v !== 'number') return null;
    return v * this.lengthToMm;
  }
}

export { Ref, Enum, Typed };
