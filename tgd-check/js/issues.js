// Groups result rows by element and numbers the elements that fail or need review,
// so the plan, the title block and the issue register all use the same issue numbers.

export const RANK = { fail: 3, warn: 2, pass: 1, skip: 0 };
export const LABEL = { fail: 'Fail', warn: 'Review', pass: 'Pass', skip: 'Excluded' };
const CATS = ['doors', 'space', 'stairs', 'guarding', 'wcs', 'fire', 'escape', 'services', 'energy', 'vent', 'hygiene', 'practice'];

export function indexResults(results, triage = {}) {
  const worst = new Map();   // guid -> worst status
  const rows = new Map();    // guid -> rows
  const order = [];          // guids in first-seen order
  for (const cat of CATS) {
    for (const r of results[cat] || []) {
      if (!r.guid) continue;
      if (!rows.has(r.guid)) { rows.set(r.guid, []); order.push(r.guid); }
      rows.get(r.guid).push(r);
      const o = worst.get(r.guid);
      if (!o || RANK[r.status] > RANK[o]) worst.set(r.guid, r.status);
    }
  }
  const issueNo = new Map();
  let n = 0;
  for (const s of ['fail', 'warn']) for (const g of order) if (worst.get(g) === s) issueNo.set(g, ++n);
  const count = { fail: 0, warn: 0, pass: 0, skip: 0, accepted: 0, openFail: 0, openWarn: 0 };
  for (const g of order) {
    const s = worst.get(g);
    count[s]++;
    if (s === 'fail' || s === 'warn') {
      if (triage[g]) count.accepted++;
      else if (s === 'fail') count.openFail++;
      else count.openWarn++;
    }
  }
  return { worst, rows, issueNo, count, total: order.length, triage, order };
}

// worst status / first issue number among several keys (a stair and its flights)
export function worstOf(index, keys) {
  let best = null;
  for (const k of keys) { const s = index.worst.get(k); if (s && (!best || RANK[s] > RANK[best])) best = s; }
  return best;
}
export function issueOf(index, keys) {
  let n = null;
  for (const k of keys) { const v = index.issueNo.get(k); if (v != null && (n == null || v < n)) n = v; }
  return n;
}

export function acceptedOf(index, keys) { return keys.some((k) => index.triage && index.triage[k]); }
