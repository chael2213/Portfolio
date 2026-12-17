// Background worker: keeps the model off the page's main thread so large files don't freeze it.
import { openModel, summarise, createSession } from './engine-core.js';

const session = createSession();
const progress = (stage, pct) => self.postMessage({ type: 'progress', stage, pct });

self.onmessage = async ({ data: m }) => {
  try {
    if (m.type === 'open') {
      session.setModel(null);
      const buffer = m.buffer || await m.file.arrayBuffer();
      const r = await openModel(buffer, progress);
      session.setModel(r.model);
      self.postMessage({ type: 'opened', summary: summarise(r.model), hash: r.hash, inner: r.inner });
    } else if (m.type === 'run' && session.model) {
      self.postMessage({ type: 'results', id: m.id, results: session.run(m.settings, m.ctx, m.rules) });
    } else if (m.type === 'plans' && session.model) {
      self.postMessage({ type: 'plans', plans: session.plans() });
    } else if (m.type === 'link' && session.model) {
      const buffer = m.buffer || await m.file.arrayBuffer();
      const r = await openModel(buffer, () => {}); // the drawing's progress bar belongs to the main model
      self.postMessage({ type: 'linked', id: m.id, summary: session.addLinked(r.model, m.name) });
    } else if (m.type === 'unlink') {
      session.removeLinked(m.name);
    } else if (m.type === 'fabric' && session.model) {
      self.postMessage({ type: 'fabric', id: m.id, rows: session.fabric(m.energy, m.north) });
    }
  } catch (e) {
    self.postMessage({ type: 'error', id: m.id, message: e && e.message ? e.message : String(e) });
  }
};
self.postMessage({ type: 'ready' });
