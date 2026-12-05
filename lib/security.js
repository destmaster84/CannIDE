// Funzioni di sicurezza pure (testabili senza Electron): controllo del mittente IPC, filtro delle impostazioni,
// Workspace Trust e fiducia delle estensioni legata a versione e hash del contenuto.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

// ---------- mittente IPC ----------
/** Vero se l'URL del frame mittente e' una pagina dell'app (file: dentro la cartella del renderer). */
function isTrustedSenderUrl(url, rendererDir) {
  if (typeof url !== "string" || !url.startsWith("file:")) return false;
  let p;
  try { p = decodeURIComponent(new URL(url).pathname); } catch (e) { return false; }
  if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1); // file:///C:/...
  const norm = (x) => path.resolve(x).replace(/\\/g, "/").toLowerCase();
  const base = norm(rendererDir) + "/";
  return (norm(p) + "/").startsWith(base) || norm(p).startsWith(base);
}

// ---------- impostazioni ----------
// Chiavi che la pagina NON puo' scrivere con settings:set: decidono fiducia e segreti e si cambiano solo da dialoghi nativi del processo principale.
const PROTECTED_SETTINGS = new Set(["aiKeys", "machineId", "extTrusted", "extDenied", "extTrust", "trustedWorkspaces", "untrustedWorkspaces"]);
const BAD_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_PATCH_BYTES = 2 * 1024 * 1024;

/** Ritorna una copia del patch senza chiavi protette; lancia se il patch non e' un oggetto semplice o e' enorme. */
function sanitizeSettingsPatch(patch) {
  if (patch === null || patch === undefined) return {};
  if (typeof patch !== "object" || Array.isArray(patch)) throw new Error("impostazioni non valide");
  let size = 0;
  try { size = JSON.stringify(patch).length; } catch (e) { throw new Error("impostazioni non valide"); }
  if (size > MAX_PATCH_BYTES) throw new Error("impostazioni troppo grandi");
  const out = {};
  for (const k of Object.keys(patch)) {
    if (BAD_KEYS.has(k) || PROTECTED_SETTINGS.has(k)) continue;
    out[k] = patch[k];
  }
  return out;
}

// ---------- Workspace Trust ----------
const isWinPath = (p) => /^[A-Za-z]:[\\/]/.test(p) || p.startsWith("\\\\");
function normRoot(p, win = process.platform === "win32") {
  let s = String(p || "");
  if (!s) return "";
  s = win ? path.win32.resolve(s) : path.resolve(s);
  s = s.replace(/[\\/]+$/, "") || s;
  return win ? s.toLowerCase().replace(/\//g, "\\") : s;
}
/** Vero se `dir` coincide con una cartella fidata o ne e' dentro (cartella genitore fidata = sottocartelle fidate, come in VS Code). */
function isTrustedPath(dir, trusted, win = process.platform === "win32") {
  const d = normRoot(dir, win);
  if (!d) return false;
  const sep = win ? "\\" : "/";
  for (const t of trusted || []) {
    const r = normRoot(t, win);
    if (!r) continue;
    if (d === r || d.startsWith(r.endsWith(sep) ? r : r + sep)) return true;
  }
  return false;
}
const FS_ROOTS = (win) => (win ? [/^[A-Za-z]:\\?$/] : [/^\/$/]);
/** Una cartella troppo ampia (radice del disco) non puo' essere dichiarata fidata in blocco. */
const isTooBroadToTrust = (dir, win = process.platform === "win32") => FS_ROOTS(win).some((re) => re.test(normRoot(dir, win))) || normRoot(dir, win) === "";

// ---------- estensioni: hash del contenuto ----------
/** sha256 di tutti i file della cartella (percorso relativo + contenuto, in ordine). Lancia se supera `maxBytes`. */
function hashDir(dir, { maxBytes = 200 * 1024 * 1024, maxFiles = 50000 } = {}) {
  const h = crypto.createHash("sha256");
  let bytes = 0, files = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const p = path.join(d, e.name);
      const rel = path.relative(dir, p).split(path.sep).join("/");
      if (e.isSymbolicLink()) { h.update("L:" + rel + "->" + fs.readlinkSync(p) + "\0"); continue; }
      if (e.isDirectory()) { walk(p); continue; }
      if (!e.isFile()) continue;
      if (++files > maxFiles) throw new Error("estensione con troppi file");
      const buf = fs.readFileSync(p);
      bytes += buf.length;
      if (bytes > maxBytes) throw new Error("estensione troppo grande");
      h.update("F:" + rel + ":" + buf.length + "\0"); h.update(buf);
    }
  };
  walk(dir);
  return h.digest("hex");
}
/** L'estensione e' fidata solo se id, versione e hash coincidono con quelli approvati. */
function isExtTrusted(trustMap, ext) {
  const r = trustMap && trustMap[ext.id];
  return !!(r && r.version === ext.version && r.hash && r.hash === ext.hash);
}

// ---------- rete estensioni ----------
const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
/** https sempre; http solo verso loopback (registro locale di prova). */
function isAllowedExtUrl(url) {
  let u; try { u = new URL(url); } catch (e) { return false; }
  return u.protocol === "https:" || (u.protocol === "http:" && LOOPBACK.has(u.hostname));
}

module.exports = { isTrustedSenderUrl, PROTECTED_SETTINGS, sanitizeSettingsPatch, normRoot, isTrustedPath, isTooBroadToTrust, isWinPath, hashDir, isExtTrusted, isAllowedExtUrl };
