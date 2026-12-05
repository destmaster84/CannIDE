// Dati e calcoli puri del grafico live (senza DOM): serie temporali, scala automatica, tacche, decimazione, CSV.

/** Serie temporale con tempi crescenti (ms). Mantiene al massimo `max` punti e scarta quelli oltre `keepMs`. */
export class Series {
  constructor(max = 40000, keepMs = 15 * 60 * 1000) { this.t = []; this.v = []; this.max = max; this.keepMs = keepMs; }
  get length() { return this.t.length; }
  /** Aggiunge un campione; un valore uguale al precedente a distanza di tempo viene comunque registrato solo se cambia (sample-and-hold). */
  push(t, v) {
    if (!Number.isFinite(v)) return false;
    const n = this.t.length;
    if (n && t < this.t[n - 1]) t = this.t[n - 1];
    if (n >= 2 && v === this.v[n - 1] && v === this.v[n - 2]) { this.t[n - 1] = t; return true; }   // altopiano: sposta solo l'ultimo punto
    this.t.push(t); this.v.push(v);
    if (this.t.length > this.max) { const cut = this.t.length - this.max; this.t.splice(0, cut); this.v.splice(0, cut); }
    const lim = t - this.keepMs;
    let k = 0; while (k < this.t.length - 2 && this.t[k + 1] < lim) k++;
    if (k > 0) { this.t.splice(0, k); this.v.splice(0, k); }
    return true;
  }
  clear() { this.t.length = 0; this.v.length = 0; }
  last() { const n = this.t.length; return n ? { t: this.t[n - 1], v: this.v[n - 1] } : null; }
  /** Indice del primo punto con tempo >= t (ricerca binaria). */
  lowerBound(t) { let lo = 0, hi = this.t.length; while (lo < hi) { const m = (lo + hi) >> 1; if (this.t[m] < t) lo = m + 1; else hi = m; } return lo; }
  /** Valore alla data t con mantenimento dell'ultimo valore (sample-and-hold); null prima del primo campione. */
  valueAt(t) { const i = this.lowerBound(t + 1e-9) - 1; return i < 0 ? null : this.v[i]; }
  /** Punti nell'intervallo [t0,t1], piu' il punto precedente a t0 (per far partire la linea dal bordo). */
  window(t0, t1) {
    const a = Math.max(0, this.lowerBound(t0) - 1);
    let b = this.lowerBound(t1 + 1e-9);
    const out = [];
    for (let i = a; i < Math.min(b + 1, this.t.length); i++) out.push([this.t[i], this.v[i]]);
    return out;
  }
}

/** Min e max dei valori visibili nell'intervallo; con margine percentuale. Ritorna {min,max} (mai min==max). */
export function computeRange(seriesList, t0, t1, pad = 0.08) {
  let min = Infinity, max = -Infinity;
  for (const s of seriesList) for (const [t, v] of s.window(t0, t1)) { if (v < min) min = v; if (v > max) max = v; }
  if (min === Infinity) return { min: 0, max: 1 };
  if (min === max) { const d = Math.abs(min) * 0.1 || 1; return { min: min - d, max: max + d }; }
  const p = (max - min) * pad;
  return { min: min - p, max: max + p };
}

/** Tacche "gradevoli" (1, 2, 5 × 10^n) fra min e max. */
export function niceTicks(min, max, target = 6) {
  const span = max - min;
  if (!(span > 0) || !Number.isFinite(span)) return { ticks: [min], step: 1 };
  const raw = span / Math.max(1, target);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  const step = (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
  const first = Math.ceil(min / step) * step;
  const ticks = [];
  for (let v = first; v <= max + step * 1e-9; v += step) ticks.push(Math.abs(v) < step * 1e-9 ? 0 : Number(v.toPrecision(12)));
  return { ticks, step };
}

export function fmtTick(v, step) {
  const dec = Math.max(0, Math.min(8, -Math.floor(Math.log10(step || 1)) ));
  if (Math.abs(v) >= 1e6 || (v !== 0 && Math.abs(v) < 1e-4)) return v.toExponential(2);
  return v.toFixed(dec);
}

/** Etichetta di tempo relativa (secondi dall'ultimo istante): "-10 s". */
export const fmtAgo = (sec) => (sec === 0 ? "0" : `-${Number(sec.toFixed(2))} s`);

/**
 * Riduce a ~2 punti per colonna di pixel (min e max): linee fedeli anche con decine di migliaia di campioni.
 * points: [[t,v],...]; ritorna lo stesso formato, ordinato per tempo.
 */
export function decimate(points, t0, t1, width) {
  if (points.length <= width * 2 || width < 2) return points;
  const cols = new Array(width);
  const k = width / (t1 - t0);
  const out = [];
  for (const p of points) {
    const c = Math.min(width - 1, Math.max(0, Math.floor((p[0] - t0) * k)));
    const b = cols[c];
    if (!b) cols[c] = { first: p, last: p, lo: p, hi: p };
    else { b.last = p; if (p[1] < b.lo[1]) b.lo = p; if (p[1] > b.hi[1]) b.hi = p; }
  }
  for (const b of cols) {
    if (!b) continue;
    const set = [b.first, b.lo, b.hi, b.last].sort((x, y) => x[0] - y[0]);
    let prev = null;
    for (const p of set) if (p !== prev) out.push(p), prev = p;
  }
  return out;
}

/** CSV: una riga per ogni istante in cui cambia almeno una serie; valori mantenuti (hold). Separatore ';' con virgola decimale opzionale. */
export function toCsv(named, { t0 = 0, sep = ";", decimal = "." } = {}) {
  const names = Object.keys(named);
  const times = [...new Set(names.flatMap((n) => named[n].t))].sort((a, b) => a - b);
  const num = (v) => (v === null || v === undefined ? "" : String(v).replace(".", decimal));
  const rows = [["t_s", ...names].join(sep)];
  for (const t of times) rows.push([((t - t0) / 1000).toFixed(3).replace(".", decimal), ...names.map((n) => num(named[n].valueAt(t)))].join(sep));
  return rows.join("\n") + "\n";
}

/** Tavolozza distinguibile su fondo scuro e chiaro. */
export const PALETTE = ["#4fc1ff", "#f2994a", "#6fcf97", "#eb5757", "#bb86fc", "#f2c94c", "#56ccf2", "#ff7ab6", "#9bdc5e", "#b0bec5"];
