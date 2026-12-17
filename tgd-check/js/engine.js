// Runs the checker in a background worker, falling back to the page itself when workers are unavailable.
import { openModel, summarise, createSession } from './engine-core.js';

export function createEngine({ onProgress, onOpened, onError }) {
  let worker = null, ready = false, useInline = false;
  const inline = createSession();
  let reqId = 0;
  const waiting = new Map();
  let plansWait = [];
  let pendingOpen = null;

  function spawn() {
    ready = false;
    try {
      worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    } catch { worker = null; useInline = true; return; }
    worker.onmessage = ({ data: m }) => {
      if (m.type === 'ready') ready = true;
      else if (m.type === 'progress') onProgress(m.stage, m.pct);
      else if (m.type === 'opened') onOpened(m);
      else if (m.type === 'results' || m.type === 'linked' || m.type === 'fabric') {
        const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w.resolve(m.type === 'results' ? m.results : m.type === 'linked' ? m.summary : m.rows); }
      } else if (m.type === 'plans') { const w = plansWait; plansWait = []; for (const f of w) f(m.plans); }
      else if (m.type === 'error') {
        const w = m.id != null && waiting.get(m.id);
        if (w) { waiting.delete(m.id); w.reject(new Error(m.message)); } else onError(m.message);
      }
    };
    worker.onerror = (e) => {
      // A worker that cannot start (old browser, unusual hosting): switch to running in the page
      e.preventDefault();
      if (!ready) { useInline = true; worker = null; if (pendingOpen) { const p = pendingOpen; pendingOpen = null; open(p); } }
      else onError(e.message || 'The background checker stopped unexpectedly.');
    };
  }

  const ask = (msg) => new Promise((resolve, reject) => { const id = ++reqId; waiting.set(id, { resolve, reject }); worker.postMessage({ ...msg, id }); });
  const inlineMode = () => useInline || !worker;

  async function open(input) {
    inline.setModel(null);
    if (!useInline && !worker) spawn();
    if (!useInline && worker) {
      pendingOpen = input;
      worker.postMessage({ type: 'open', file: input.file, buffer: input.buffer, name: input.name });
      return;
    }
    try {
      const buffer = input.buffer || await input.file.arrayBuffer();
      const r = await openModel(buffer, async (stage, pct) => { onProgress(stage, pct); });
      inline.setModel(r.model);
      onOpened({ summary: summarise(r.model), hash: r.hash, inner: r.inner });
    } catch (e) { onError(e.message || String(e)); }
  }

  function run(settings, ctx, rules) {
    if (inlineMode()) return Promise.resolve(inline.model ? inline.run(settings, ctx, rules) : null);
    pendingOpen = null;
    return ask({ type: 'run', settings, ctx, rules });
  }

  function plans() {
    if (inlineMode()) return new Promise((resolve) => setTimeout(() => resolve(inline.model ? inline.plans() : { storeys: [] }), 20));
    return new Promise((resolve) => { plansWait.push(resolve); if (plansWait.length === 1) worker.postMessage({ type: 'plans' }); });
  }

  async function link(file) {
    if (inlineMode()) {
      const r = await openModel(await file.arrayBuffer(), () => {});
      return inline.addLinked(r.model, file.name);
    }
    return ask({ type: 'link', file, name: file.name });
  }
  function unlink(name) { if (inlineMode()) inline.removeLinked(name); else worker.postMessage({ type: 'unlink', name }); }

  function fabric(energy, north) {
    if (inlineMode()) return Promise.resolve(inline.fabric(energy, north));
    return ask({ type: 'fabric', energy, north });
  }

  function cancel() {
    if (worker) { worker.terminate(); worker = null; }
    waiting.clear(); plansWait = []; pendingOpen = null; inline.setModel(null);
  }

  return { open, run, plans, link, unlink, fabric, cancel, get inline() { return useInline; } };
}
