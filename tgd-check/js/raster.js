// Small raster toolkit for the spatial checks: draw plan polygons onto a grid of cells,
// then measure clear widths, turning spaces and walking distances on it.

export class Grid {
  // x0, y0: plan coordinates (m) of the grid's lower-left corner; res: cell size (m)
  constructor(x0, y0, x1, y1, res, maxCells = 6e6) {
    let r = res;
    const area = Math.max(1e-6, (x1 - x0) * (y1 - y0));
    if (area / (r * r) > maxCells) r = Math.sqrt(area / maxCells);
    this.res = r;
    this.x0 = x0; this.y0 = y0;
    this.w = Math.max(1, Math.ceil((x1 - x0) / r) + 1);
    this.h = Math.max(1, Math.ceil((y1 - y0) / r) + 1);
    this.n = this.w * this.h;
  }
  cx(i) { return this.x0 + ((i % this.w) + 0.5) * this.res; }
  cy(i) { return this.y0 + (Math.floor(i / this.w) + 0.5) * this.res; }
  at(x, y) {
    const c = Math.floor((x - this.x0) / this.res), r = Math.floor((y - this.y0) / this.res);
    return c < 0 || r < 0 || c >= this.w || r >= this.h ? -1 : r * this.w + c;
  }
  // fill the inside of a set of loops (even-odd, so inner loops are holes) with value v
  fill(arr, loops, v, tf) {
    const { w, h, res, x0, y0 } = this;
    const pts = loops.map((l) => (tf ? l.map(tf) : l));
    let ylo = Infinity, yhi = -Infinity;
    for (const l of pts) for (const p of l) { if (p[1] < ylo) ylo = p[1]; if (p[1] > yhi) yhi = p[1]; }
    const r0 = Math.max(0, Math.floor((ylo - y0) / res)), r1 = Math.min(h - 1, Math.ceil((yhi - y0) / res));
    const xs = [];
    for (let r = r0; r <= r1; r++) {
      const y = y0 + (r + 0.5) * res;
      xs.length = 0;
      for (const l of pts) {
        for (let k = 0, n = l.length; k < n; k++) {
          const a = l[k], b = l[(k + 1) % n];
          if ((a[1] <= y) !== (b[1] <= y)) xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
        }
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil((xs[k] - x0) / res - 0.5)), c1 = Math.min(w - 1, Math.floor((xs[k + 1] - x0) / res - 0.5));
        for (let c = c0; c <= c1; c++) arr[r * w + c] = v;
      }
    }
  }
  // draw a thick segment (for line work such as fixtures drawn as outlines)
  line(arr, ax, ay, bx, by, v) {
    const len = Math.hypot(bx - ax, by - ay);
    const steps = Math.max(1, Math.ceil(len / (this.res * 0.5)));
    for (let k = 0; k <= steps; k++) {
      const i = this.at(ax + ((bx - ax) * k) / steps, ay + ((by - ay) * k) / steps);
      if (i >= 0) arr[i] = v;
    }
  }
}

// Exact Euclidean distance (in cells) from every cell to the nearest blocked cell.
// blocked: typed array where non-zero means obstacle.
export function edt(blocked, w, h) {
  const INF = 1e12;
  const f = new Float64Array(Math.max(w, h)), d = new Float64Array(Math.max(w, h));
  const v = new Int32Array(Math.max(w, h)), z = new Float64Array(Math.max(w, h) + 1);
  const g = new Float64Array(w * h);
  const pass = (n) => {
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s;
      for (;;) {
        s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
        if (s <= z[k]) { k--; if (k < 0) { k = 0; break; } } else break;
      }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; const dq = q - v[k]; d[q] = dq * dq + f[v[k]]; }
  };
  for (let c = 0; c < w; c++) {
    for (let r = 0; r < h; r++) f[r] = blocked[r * w + c] ? 0 : INF;
    pass(h);
    for (let r = 0; r < h; r++) g[r * w + c] = d[r];
  }
  const out = new Float32Array(w * h);
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) f[c] = g[r * w + c];
    pass(w);
    for (let c = 0; c < w; c++) out[r * w + c] = Math.sqrt(d[c]);
  }
  return out;
}

// Chessboard distance (in cells) to the nearest blocked cell: the largest axis-aligned square
// centred on a cell has half-side equal to this value.
export function chebyshev(blocked, w, h) {
  const BIG = 1e9;
  const d = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = blocked[i] ? 0 : BIG;
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const i = r * w + c;
    if (!d[i]) continue;
    let m = d[i];
    if (c === 0 || r === 0) m = Math.min(m, 1); // the grid edge counts as an obstacle
    else m = Math.min(m, d[i - 1] + 1, d[i - w] + 1, d[i - w - 1] + 1, c + 1 < w ? d[i - w + 1] + 1 : 1);
    d[i] = m;
  }
  for (let r = h - 1; r >= 0; r--) for (let c = w - 1; c >= 0; c--) {
    const i = r * w + c;
    if (!d[i]) continue;
    let m = d[i];
    if (c === w - 1 || r === h - 1) m = Math.min(m, 1);
    else m = Math.min(m, d[i + 1] + 1, d[i + w] + 1, d[i + w + 1] + 1, c > 0 ? d[i + w - 1] + 1 : 1);
    d[i] = m;
  }
  return d;
}

// Walking distance (m) from source cells over free cells, moving in 8 directions.
// Uses a bucket queue with chamfer weights 5 (straight) and 7 (diagonal).
export function geodesic(free, w, h, sources, res, srcLabels = null, labelOut = null) {
  const INF = 0x3fffffff;
  const dist = new Int32Array(w * h).fill(INF);
  const C = 8;
  const buckets = Array.from({ length: C }, () => []);
  let pending = 0;
  sources.forEach((s, k) => { if (s >= 0 && dist[s] !== 0) { dist[s] = 0; buckets[0].push(s); pending++; if (labelOut) labelOut[s] = srcLabels[k]; } });
  const nb = [[1, 0, 5], [-1, 0, 5], [0, 1, 5], [0, -1, 5], [1, 1, 7], [-1, 1, 7], [1, -1, 7], [-1, -1, 7]];
  let cur = 0;
  while (pending > 0) {
    const b = buckets[cur % C];
    while (b.length) {
      const i = b.pop(); pending--;
      const di = dist[i];
      if (di !== cur) continue;
      const c = i % w, r = (i - c) / w;
      for (const [dc, dr, wgt] of nb) {
        const cc = c + dc, rr = r + dr;
        if (cc < 0 || rr < 0 || cc >= w || rr >= h) continue;
        const j = rr * w + cc;
        if (!free[j]) continue;
        // no corner cutting between two blocked cells
        if (dc && dr && (!free[r * w + cc] || !free[rr * w + c])) continue;
        const nd = di + wgt;
        if (nd < dist[j]) { dist[j] = nd; buckets[nd % C].push(j); pending++; if (labelOut) labelOut[j] = labelOut[i]; }
      }
    }
    cur++;
  }
  const out = new Float32Array(w * h);
  const k = res / 5;
  for (let i = 0; i < w * h; i++) out[i] = dist[i] === INF ? Infinity : dist[i] * k;
  return out;
}

// Label connected components of free cells (4-connected). Returns Int32Array of labels (-1 for blocked).
export function components(free, w, h) {
  const lab = new Int32Array(w * h).fill(-1);
  let n = 0;
  const stack = [];
  for (let i = 0; i < w * h; i++) {
    if (!free[i] || lab[i] >= 0) continue;
    lab[i] = n; stack.push(i);
    while (stack.length) {
      const j = stack.pop(); const c = j % w;
      if (c > 0 && free[j - 1] && lab[j - 1] < 0) { lab[j - 1] = n; stack.push(j - 1); }
      if (c < w - 1 && free[j + 1] && lab[j + 1] < 0) { lab[j + 1] = n; stack.push(j + 1); }
      if (j >= w && free[j - w] && lab[j - w] < 0) { lab[j - w] = n; stack.push(j - w); }
      if (j + w < w * h && free[j + w] && lab[j + w] < 0) { lab[j + w] = n; stack.push(j + w); }
    }
    n++;
  }
  return { lab, count: n };
}

// Convex hull of 2D points (monotone chain)
export function hull(points) {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

export function polyArea(loop) {
  let a = 0;
  for (let k = 0; k < loop.length; k++) { const p = loop[k], q = loop[(k + 1) % loop.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}

export function bboxOf(loops) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const l of loops) for (const p of l) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
  return [x0, y0, x1, y1];
}
