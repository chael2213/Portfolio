// Saves projects (settings, decisions, last run), practice details and first-use acknowledgement
// in this browser's local storage. Nothing is sent anywhere.

const KEY = 'tgd-check-v2';

function read() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null') || {}; } catch { return {}; }
}
let data = { projects: {}, practice: {}, ack: false, ...read() };
data.projects = data.projects || {};
data.practice = data.practice || {};

function write() {
  try { localStorage.setItem(KEY, JSON.stringify(data)); return true; } catch { return false; }
}

export const store = {
  get ack() { return !!data.ack; },
  setAck() { data.ack = new Date().toISOString(); write(); },
  get practice() { return { name: '', checker: '', logo: '', ...data.practice }; },
  setPractice(p) { data.practice = { ...data.practice, ...p }; return write(); },
  get rules() { return Array.isArray(data.rules) ? data.rules : []; },
  setRules(r) { data.rules = r; return write(); },
  project(id) {
    if (!id) id = 'unsaved';
    const p = data.projects[id] || (data.projects[id] = {});
    p.exclusions = p.exclusions || {};
    p.external = p.external || {};
    p.stairCategory = p.stairCategory || {};
    p.triage = p.triage || {};
    p.comments = p.comments || {};   // guid -> [{ guid, author, date, text, source }]
    return p;
  },
  saveProject() { return write(); },
  projectCount() { return Object.keys(data.projects).filter((k) => k !== 'unsaved').length; },
  forgetProject(id) { delete data.projects[id]; write(); },
};

// Compare this run's open issues with the last saved run of the same project
export function compareRuns(last, current) {
  if (!last || !last.issues) return null;
  const before = new Set(Object.keys(last.issues));
  const now = new Set(Object.keys(current));
  const fixed = [...before].filter((g) => !now.has(g));
  const added = [...now].filter((g) => !before.has(g));
  const still = [...now].filter((g) => before.has(g));
  return { at: last.at, file: last.file, fixed, added, still, names: { ...last.issues, ...current } };
}
