// Lettura file, ricerca e sostituzione nei file di progetto.
// Le espressioni regolari dell'utente girano in un worker con timeout: una regex patologica (ReDoS) non blocca l'interfaccia.
"use strict";
const fs = require("fs");
const path = require("path");
const { Worker } = require("worker_threads");
const encLib = require("./encoding");
const { writeFileAtomic } = require("./fsutil");

const IGNORE_DIRS = new Set([".git", "node_modules", ".hg", ".svn", "__pycache__", ".cache", ".idea"]);
const MAX_READ = 30 * 1024 * 1024;
const MAX_SEARCH_FILE = 2 * 1024 * 1024;

function readFileInfo(file, encOverride) {
  const st = fs.statSync(file);
  if (st.size > MAX_READ) return { tooLarge: true, size: st.size };
  const buf = fs.readFileSync(file);
  if (!encOverride && encLib.looksBinary(buf)) return { binary: true, size: st.size };
  const det = encOverride ? { id: encOverride } : encLib.detect(buf);
  let enc = det.id;
  let text;
  try { text = encLib.decode(buf, enc); } catch (e) { return { error: e.message }; }
  const crlf = (text.match(/\r\n/g) || []).length, lf = (text.match(/(?<!\r)\n/g) || []).length;
  const eol = crlf > lf ? "crlf" : "lf";
  if (crlf) text = text.replace(/\r\n/g, "\n");
  return { text, eol, enc, bom: enc === "utf8bom", mtime: st.mtimeMs, size: st.size };
}

function* walk(root, { maxFiles = 40000 } = {}) {
  let count = 0;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { continue; }
    for (const e of ents) {
      if (e.isDirectory()) { if (!IGNORE_DIRS.has(e.name)) stack.push(path.join(dir, e.name)); }
      else if (e.isFile()) { yield path.join(dir, e.name); if (++count >= maxFiles) return; }
    }
  }
}

function buildMatcher({ query, regex, caseSensitive, wholeWord }) {
  if (typeof query !== "string" || !query) throw new Error("testo da cercare mancante");
  let src = regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (wholeWord) src = `\\b(?:${src})\\b`;
  try { return new RegExp(src, caseSensitive ? "g" : "gi"); }
  catch (e) { throw new Error("espressione regolare non valida: " + e.message); }
}

function searchFiles(opts) {
  const re = buildMatcher(opts);
  const hits = [];
  for (const file of walk(opts.root)) {
    let st; try { st = fs.statSync(file); } catch (e) { continue; }
    if (st.size > MAX_SEARCH_FILE) continue;
    let buf; try { buf = fs.readFileSync(file); } catch (e) { continue; }
    if (buf.subarray(0, 4000).includes(0)) continue;
    const lines = buf.toString("utf8").split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(lines[i]))) {
        hits.push({ file, line: i + 1, col: m.index + 1, len: m[0].length, text: lines[i].trim().slice(0, 300) });
        if (m[0].length === 0) re.lastIndex++;
        if (hits.length >= 3000) return { hits, truncated: true };
      }
    }
  }
  return { hits, truncated: false };
}

function replaceInFiles({ files, replacement, ...opts }) {
  if (!Array.isArray(files)) throw new Error("elenco file non valido");
  if (typeof replacement !== "string") throw new Error("testo sostitutivo non valido");
  const re = buildMatcher(opts);
  let changed = 0, count = 0;
  for (const f of files) {
    const info = readFileInfo(f);
    if (!info.text) continue;
    let n = 0;
    const out = info.text.replace(re, () => { n++; return replacement; });
    if (n) { writeFileAtomic(f, encLib.encode(info.eol === "crlf" ? out.replace(/\n/g, "\r\n") : out, info.enc || "utf8")); changed++; count += n; }
  }
  return { changed, count };
}

const JOBS = { search: searchFiles, replace: replaceInFiles };

/** Esegue la ricerca/sostituzione in un worker e lo termina se supera `timeoutMs` (regex catastrofica). */
function runJob(job, opts, { timeoutMs = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!JOBS[job]) return reject(new Error("operazione non valida"));
    // la sintassi della regex si controlla subito (errore chiaro, senza avviare il worker)
    try { if (opts && opts.query !== undefined) buildMatcher(opts); } catch (e) { return reject(e); }
    const w = new Worker(path.join(__dirname, "searchworker.js"), { workerData: { job, opts } });
    let done = false;
    const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); w.terminate().catch(() => {}); fn(v); };
    const timer = setTimeout(() => finish(reject, new Error("Ricerca interrotta: l'espressione regolare e' troppo lenta (possibile backtracking catastrofico). Semplificala.")), timeoutMs);
    w.once("message", (m) => (m.error ? finish(reject, new Error(m.error)) : finish(resolve, m.result)));
    w.once("error", (e) => finish(reject, e));
    w.once("exit", (code) => { if (!done) finish(reject, new Error("ricerca terminata in modo imprevisto (" + code + ")")); });
  });
}

module.exports = { IGNORE_DIRS, MAX_READ, readFileInfo, walk, buildMatcher, searchFiles, replaceInFiles, runJob, JOBS };
