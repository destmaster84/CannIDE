// CannIDE: processo principale. Servizi esposti alla UI tramite IPC (vedi preload.js).
const { app, BrowserWindow, ipcMain, dialog, Menu, shell, clipboard, nativeTheme, safeStorage, utilityProcess } = require("electron");
const path = require("path");
const fs = require("fs");
const { spawn, execFile } = require("./lib/spawnx"); // gestisce i .bat/.cmd su Windows (xsdb.bat, ...)

const tcLib = require("./lib/toolchain");
const analysis = require("./lib/analysis");
const dtsLib = require("./lib/dts");
const kcLib = require("./lib/kconfig");
const fwLib = require("./lib/firmware");
const xsaLib = require("./lib/xsa");
const { LspClient, pathToUri, uriToPath } = require("./lib/lsp");
const { DebugController } = require("./lib/debugsession");
const yoctoLib = require("./lib/yocto");
const bbLayers = require("./lib/yoctoLayers");
const recipeLib = require("./lib/yoctoRecipe");
const graphLib = require("./lib/graph");
const { TaskTracker } = require("./lib/bitbakeLog");
const encLib = require("./lib/encoding");
const { readFileInfo, searchFiles, runJob: runSearchJob, IGNORE_DIRS } = require("./lib/search");
const { writeFileAtomic } = require("./lib/fsutil");
const toolsLib = require("./lib/tools");
const vitisLib = require("./lib/vitis");
const zynqLib = require("./lib/zynq");
const cubeLib = require("./lib/cubeide");
const progLib = require("./lib/programmers");
const buildOptsLib = require("./lib/buildopts");
const keymapLib = require("./lib/keymap");
const i18n = require("./lib/i18n");
const extLib = require("./lib/extensions");
const mcuLib = require("./lib/mcu");
const svdLib = require("./lib/svd");
const mapLib = require("./lib/mapparse");
const picCfg = require("./lib/picconfig");
const ctestLib = require("./lib/ctest");
const bundled = require("./lib/bundled");
const rtosLib = require("./lib/freertos");
const covLib = require("./lib/coverage");
const microLib = require("./lib/microchip");
const projLib = require("./lib/project");
const mplabxLib = require("./lib/mplabx");
const exthostLib = require("./lib/exthost/manager");
const gitLib = require("./lib/git");
const aiLib = require("./lib/ai");
if (process.argv.some((a) => a.startsWith("--self-test")) && !process.env.CANNIDE_LANG) process.env.CANNIDE_LANG = "it"; // gli scenari dell'auto-test cercano i testi italiani
const tr = i18n.tr;
const sec = require("./lib/security");
const RENDERER_DIR = path.join(__dirname, "src", "renderer");
const SELF_TEST = process.argv.some((a) => a.startsWith("--self-test"));

// Modalità portabile: impostazioni e sessione vivono in una cartella "data" accanto al programma (copiabile su una chiavetta).
//  - Windows, versione "portable" di electron-builder: l'exe si estrae in una cartella temporanea, ma PORTABLE_EXECUTABLE_DIR indica dove si trova il file originale;
//  - cartella decompressa con un file "portable.txt" accanto all'eseguibile;
//  - Linux AppImage: se accanto all'AppImage esiste "portable.txt" (o una cartella "CannIDE-data") si usa quella.
try {
  const exeDir = process.env.PORTABLE_EXECUTABLE_DIR || (process.env.APPIMAGE ? path.dirname(process.env.APPIMAGE) : path.dirname(process.execPath));
  if (process.env.PORTABLE_EXECUTABLE_DIR || fs.existsSync(path.join(exeDir, "portable.txt"))) app.setPath("userData", path.join(exeDir, "CannIDE-data"));
  else if (fs.existsSync(path.join(exeDir, "CannIDE-data"))) app.setPath("userData", path.join(exeDir, "CannIDE-data"));
} catch (e) { /* si usa il profilo utente */ }

let win = null;
let forceClose = false;

// Commenti dei file generati: tradotti riga per riga (solo righe di commento), cosi' il codice non viene mai toccato.
const trGen = (text) => (typeof text === "string" && i18n.getLang() !== "it" ? text.split("\n").map((l) => (/^\s*(#|\/\/|\/\*|\*)/.test(l) ? tr(l) : l)).join("\n") : text);
const trFilters = (f) => (Array.isArray(f) ? f.map((x) => ({ ...x, name: tr(x.name) })) : f);

// ---------- impostazioni ----------
const settingsFile = () => path.join(app.getPath("userData"), "settings.json");
const DEFAULTS = { language: "en", theme: "dark", fontSize: 14, wordWrap: false, tabSize: 4, recent: [], toolchains: [], activeToolchain: "", clangdPath: "", session: null };
let settings = null;
function migrateOldSettings() {
  // al primo avvio dopo il cambio di nome (Ferrite -> CannIDE) recupera le impostazioni della vecchia cartella dati
  try {
    if (fs.existsSync(settingsFile())) return;
    const base = path.dirname(app.getPath("userData"));
    for (const old of ["Ferrite", "ferrite", "Ferrite Studio", "ferrite-studio"]) {
      const f = path.join(base, old, "settings.json");
      if (fs.existsSync(f)) { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.copyFileSync(f, settingsFile()); return; }
    }
  } catch (e) { /* ignorato */ }
}
function loadSettings() {
  migrateOldSettings();
  try { settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile(), "utf8")) }; } catch (e) { settings = { ...DEFAULTS }; }
  i18n.setLang(process.env.CANNIDE_LANG || settings.language || "en");
  return settings;
}
function saveSettings() { try { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); writeFileAtomic(settingsFile(), JSON.stringify(settings, null, 2)); } catch (e) { /* ignorato */ } }

// ---------- toolchain attiva ----------
let tcState = { name: "", root: "", diff: { set: {}, prepend: {} }, resolved: null };
const envCheck = require("./lib/envcheck");
/** Installazioni AMD: radice indicata dall'utente (se c'è) più quelle standard. */
function amdDetect() {
  const user = settings && settings.amdRoot ? toolsLib.normalizeAmdRoot(settings.amdRoot) : "";
  const found = toolsLib.detectVitis(user ? { roots: [user, ...toolsLib.vitisRoots()] } : {});
  const ver = settings && settings.amdVersion;
  return ver ? found.filter((v) => v.version === ver || !found.some((x) => x.version === ver)) : found;
}
const amdPrefer = () => !!(settings && settings.amdRoot) && settings.amdPrefer !== false;
const toolRoots = () => ({ microchip: (settings && settings.microchipRoot) || "", stm32: (settings && settings.stm32Root) || "" });

// WSL: serve a bitbake su Windows. Il risultato e' memorizzato per la sessione.
let wslCache = null;
function wslInfo({ refresh = false } = {}) {
  if (process.platform !== "win32") return { available: false, distros: [], defaultDistro: "" };
  if (wslCache && !refresh) return wslCache;
  let distros = [];
  try {
    const r = require("child_process").spawnSync("wsl.exe", ["-l", "-q"], { encoding: "utf8", timeout: 8000, windowsHide: true });
    if (r.status === 0 && r.stdout) distros = r.stdout.split(/\r?\n/).map((s) => s.replace(/\0/g, "").trim()).filter(Boolean);
  } catch (e) { distros = []; }
  wslCache = { available: distros.length > 0, distros, defaultDistro: (settings && settings.wslDistro) || distros[0] || "" };
  return wslCache;
}
function childEnv() {
  let env = tcLib.applyDiff(process.env, tcState.diff);
  const extra = inToolDirs ? [] : toolBinDirs();
  if (extra.length) { const k = process.platform === "win32" ? Object.keys(env).find((x) => x.toUpperCase() === "PATH") || "Path" : "PATH"; env = { ...env, [k]: extra.join(path.delimiter) + path.delimiter + (env[k] || "") }; }
  if (amdPrefer()) { const dirs = amdDetect().slice(0, 1).flatMap((v) => toolsLib.amdToolDirs(v)).map((o) => o.dir); if (dirs.length) { const k = process.platform === "win32" ? Object.keys(env).find((x) => x.toUpperCase() === "PATH") || "Path" : "PATH"; env = { ...env, [k]: dirs.join(path.delimiter) + path.delimiter + (env[k] || "") }; } }
  const bb = bundled.binDir({ resourcesPath: process.resourcesPath, appDir: __dirname });
  if (bb) { const k = process.platform === "win32" ? Object.keys(env).find((x) => x.toUpperCase() === "PATH") || "Path" : "PATH"; const cur = env[k] || ""; if (!cur.split(path.delimiter).includes(bb)) env = { ...env, [k]: cur + (cur ? path.delimiter : "") + bb }; } // LLVM incluso: in coda, i compilatori di sistema hanno la precedenza
  const chosen = settings && settings.cmakeGenerator;
  if (chosen && chosen !== "auto") env.CMAKE_GENERATOR = chosen;
  else if (!env.CMAKE_GENERATOR) { const g = envCheck.detectGenerator({ pathVar: envCheck.pathOf(env) }); if (g) env.CMAKE_GENERATOR = g; }
  return env;
}

async function activateProfile(profile, root = "") {
  if (!profile) { tcState = { name: "", root: "", diff: { set: {}, prepend: {} }, resolved: null }; return { ok: true, resolved: null }; }
  let diff = { set: {}, prepend: {} };
  try {
    if (profile.envScript) diff = tcLib.diffEnv(new Map(Object.entries(process.env)), await tcLib.captureEnv(profile.envScript));
    for (const [k, v] of Object.entries(profile.extraEnv || {})) if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && typeof v === "string") diff.set[k] = v;
  } catch (e) { return { ok: false, error: e.message }; }
  const resolved = tcLib.resolveToolchain(profile, tcLib.applyDiff(process.env, diff));
  tcState = { name: profile.name, root: root || "", diff, resolved };
  return { ok: true, resolved: serializeResolved(resolved), name: profile.name };
}
const serializeResolved = (r) => (r ? { ...r } : null);

// ---------- processi ----------
const procs = new Map();
function killTree(p) {
  if (process.platform === "win32") execFile("taskkill", ["/pid", String(p.pid), "/T", "/F"], () => {});
  else { try { process.kill(-p.pid, "SIGINT"); } catch (e) { try { p.kill("SIGINT"); } catch (e2) { /* già terminato */ } } }
}

/**
 * Rimuove le cartelle temporanee lasciate dalle sessioni precedenti (script xsdb, script di programmazione,
 * fixture dell'extension host). Restano solo quelle create da questa sessione, che sono ancora in uso.
 */
const tmpDirs = new Set();
function cleanTempDirs() {
  const tmp = require("os").tmpdir();
  let removed = 0;
  try {
    for (const e of fs.readdirSync(tmp, { withFileTypes: true })) {
      if (!e.isDirectory() || !/^cannide-(zynq|vitis|prog|exthost)-/.test(e.name)) continue;
      const d = path.join(tmp, e.name);
      if (tmpDirs.has(d)) continue;
      try { fs.rmSync(d, { recursive: true, force: true }); removed++; } catch (err) { /* in uso o non accessibile */ }
    }
  } catch (err) { /* tmp non leggibile */ }
  return removed;
}
/** Crea una cartella temporanea della sessione e la registra, così cleanTempDirs non la tocca. */
function mkTmpDir(prefix) {
  const d = fs.mkdtempSync(path.join(require("os").tmpdir(), prefix));
  tmpDirs.add(d);
  return d;
}
function runProc({ id, cmd, args = [], cwd, shell: useShell = false, stream = true }) {
  return new Promise((resolve) => {
    let so = "", se = "";
    let p;
    try { p = spawn(cmd, args, { cwd, env: childEnv(), shell: useShell, detached: process.platform !== "win32", windowsHide: true }); }
    catch (e) { return resolve({ code: -1, stdout: "", stderr: String(e.message) }); }
    procs.set(id, p);
    const send = (stream_, d) => { if (stream && win && !win.isDestroyed()) win.webContents.send("proc:data", { id, stream: stream_, data: d }); };
    p.stdout.on("data", (d) => { const t = d.toString(); so += t; send("out", t); });
    p.stderr.on("data", (d) => { const t = d.toString(); se += t; send("err", t); });
    p.on("error", (e) => { const t = e.code === "ENOENT" ? `${cmd}: comando non trovato` : String(e.message); se += t; send("err", t + "\n"); });
    p.on("close", (code) => { procs.delete(id); if (stream && win && !win.isDestroyed()) win.webContents.send("proc:exit", { id, code }); resolve({ code, stdout: so, stderr: se }); });
  });
}

// ---------- file system ----------
// ---------- LSP ----------
let lsp = null;
const sendWin = (ch, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch, data); };

function findCompileDb(root) {
  const cands = ["build/debug", "build", "build/release", "out", "."].map((d) => path.join(root, d));
  const found = cands.filter((d) => fs.existsSync(path.join(d, "compile_commands.json")));
  if (!found.length) return null;
  return found.map((d) => ({ d, t: fs.statSync(path.join(d, "compile_commands.json")).mtimeMs })).sort((a, b) => b.t - a.t)[0].d;
}

async function startLsp(root) {
  if (lsp && lsp.root === root && lsp.client.alive) return { state: "ready" };
  if (lsp) { lsp.client.kill(); lsp = null; }
  const cmd = settings.clangdPath || bundled.tool("clangd", { resourcesPath: process.resourcesPath, appDir: __dirname }) || "clangd";
  const args = ["--background-index", "--clang-tidy", "--header-insertion=iwyu", "--completion-style=detailed", "--function-arg-placeholders", "--log=error"];
  const db = findCompileDb(root);
  if (db) args.push(`--compile-commands-dir=${db}`);
  if (tcState.resolved && tcState.resolved.cc) args.push(`--query-driver=${tcLib.queryDriver(tcState.resolved)}`);
  sendWin("lsp:status", { state: "starting", message: db ? `compile_commands: ${path.relative(root, db) || "."}` : "compile_commands.json non trovato: completamento limitato" });
  let died = false;
  const client = new LspClient({
    command: cmd, args, cwd: root, env: childEnv(),
    onNotify: (method, params) => sendWin("lsp:notify", { method, params }),
    onExit: (code, err) => { died = true; const current = !lsp || lsp.client === client; if (lsp && lsp.client === client) lsp = null; if (!current) return; /* un nuovo clangd e' gia' subentrato: nessuno stato da segnalare */ sendWin("lsp:status", { state: err && err.code === "ENOENT" ? "missing" : "stopped", message: err && err.code === "ENOENT" ? `clangd non trovato (${cmd}). Impostalo in Impostazioni o installa LLVM.` : `clangd terminato (${code})` }); },
  });
  lsp = { client, root };
  try { await client.initialize(pathToUri(root), root); } catch (e) { if (!died) sendWin("lsp:status", { state: "error", message: e.message }); return { state: "error" }; }
  sendWin("lsp:status", { state: "ready", message: "clangd attivo" });
  return { state: "ready" };
}


// ---------- Yocto (solo Linux) ----------
const yo = { buildDir: null, init: null, layers: [], scans: new Map(), bb: null };
let toolBinCache = null; // {at, dirs}: cartelle degli strumenti rilevati, messe in PATH per build e debug
// Rilevamento degli strumenti installati. Vive a livello di modulo perché serve anche a childEnv(), che a sua volta
// è usato da detectAll(): il flag evita la ricorsione childEnv -> toolBinDirs -> detectAll -> childEnv.
let inToolDirs = false;
const detectAll = () => { const overrides = (settings && settings.toolPaths) || {}; return toolsLib.detectTools({ env: childEnv(), overrides, vitis: amdDetect(), preferAmd: amdPrefer(), roots: toolRoots() }); };
// Cartelle degli strumenti rilevati: vanno messe in PATH, altrimenti i comandi per nome (arm-none-eabi-gcc,
// openocd, mdb, ipecmd...) non si risolvono e CMake fallisce con "is not a full path and was not found in the PATH".
const toolBinDirs = () => {
  const now = Date.now();
  if (toolBinCache && now - toolBinCache.at < 30000) return toolBinCache.dirs;
  const dirs = [];
  inToolDirs = true;
  try {
    for (const t of detectAll()) {
      if (!t.found || !path.isAbsolute(t.found)) continue;
      const d = path.dirname(t.found);
      if (dirs.includes(d)) continue;
      try { if (fs.statSync(d).isDirectory()) dirs.push(d); } catch (e) { /* cartella sparita */ }
    }
  } catch (e) { /* rilevamento non disponibile */ } finally { inToolDirs = false; }
  toolBinCache = { at: now, dirs };
  return dirs;
};
const BB_ARGS = /^[A-Za-z0-9_.+\-:@%=\/ ]+$/;
const TOKEN = /^[A-Za-z0-9_.+\-:@\/%]+$/;
const cleanTokens = (a) => (Array.isArray(a) ? a.map(String).filter((x) => TOKEN.test(x)) : []);

function findBuildDir(root) {
  const has = (d) => fs.existsSync(path.join(d, "conf", "local.conf"));
  const cands = [root, path.join(root, "build")];
  try { for (const e of fs.readdirSync(root, { withFileTypes: true })) if (e.isDirectory() && !IGNORE_DIRS.has(e.name)) { cands.push(path.join(root, e.name, "build")); cands.push(path.join(root, e.name)); } } catch (e) { /* ignorato */ }
  return cands.find(has) || null;
}
function yoctoInfo(root, refresh) {
  const buildDir = yo.buildDir && !refresh && root === yo.root ? yo.buildDir : findBuildDir(root);
  yo.root = root; yo.buildDir = buildDir;
  if (!buildDir) { yo.layers = []; return { buildDir: null, layers: [], warnings: ["Nessuna cartella di build Yocto trovata (cerco conf/local.conf)"] }; }
  yo.init = yoctoLib.findInitScript(buildDir, settings.yoctoRoot || "");
  const warnings = [];
  let entries = [];
  try { entries = bbLayers.currentEntries(fs.readFileSync(path.join(buildDir, "conf", "bblayers.conf"), "utf8")); } catch (e) { warnings.push("bblayers.conf non leggibile: " + e.message); }
  const layers = [];
  for (const raw of entries) {
    const p = path.resolve(buildDir, raw.replace(/\$\{TOPDIR\}/g, buildDir));
    if (!fs.existsSync(p)) { warnings.push("layer non trovato: " + raw); layers.push({ raw, path: p, missing: true, collection: "", series: [], recipes: 0 }); continue; }
    let sc = yo.scans.get(p);
    if (!sc || refresh) { sc = yoctoLib.scanLayer(p); yo.scans.set(p, sc); }
    layers.push({ raw, path: p, missing: false, collection: sc.collection, series: sc.series, depends: sc.depends, recipes: sc.recipes.length });
  }
  warnings.push(...bbLayers.compatReport(layers.filter((l) => !l.missing)));
  yo.layers = layers;
  return { buildDir, init: yo.init || null, layers, warnings, colon: yoctoLib.usesColonOverrides(layers.filter((l) => !l.missing)) };
}
const yoScans = () => yo.layers.filter((l) => !l.missing).map((l) => yo.scans.get(l.path)).filter(Boolean);

function bbSnapshot(extra = {}) {
  const t = yo.bb.tracker;
  return { label: yo.bb.label, running: !!yo.bb.proc, n: t.n, total: t.total, errors: t.errors, warnings: t.warnings, summary: t.summary, code: t.finished, tasks: t.snapshot(250), ...extra };
}
function bbPush() { if (yo.bb && !yo.bb.timer) yo.bb.timer = setTimeout(() => { if (yo.bb) { yo.bb.timer = null; sendWin("yo:update", bbSnapshot()); } }, 200); }
function bbStart(args) {
  if (process.platform === "win32") throw new Error("Yocto richiede Linux (usa WSL)");
  if (yo.bb && yo.bb.proc) throw new Error("una build bitbake è già in corso");
  if (!BB_ARGS.test(args || "")) throw new Error("argomenti bitbake non validi");
  if (!yo.buildDir) throw new Error("cartella di build Yocto non trovata");
  if (!yo.init) throw new Error("oe-init-build-env non trovato (imposta yoctoRoot nelle impostazioni)");
  const cap = yoctoLib.bitbakeCapability({ platform: process.platform, wsl: wslInfo() });
  if (!cap.canRun) throw new Error(cap.reason);
  const tracker = new TaskTracker();
  const wsl = cap.mode === "wsl" ? yoctoLib.wslArgv(yo.init, yo.buildDir, args, { distro: cap.distro }) : null;
  const proc = wsl
    ? spawn(wsl.exe, wsl.args, { cwd: yo.buildDir, env: process.env, detached: true, windowsHide: true })
    : spawn("bash", ["-c", yoctoLib.buildCommand(yo.init, yo.buildDir, args)], { cwd: yo.buildDir, env: process.env, detached: true });
  yo.bb = { proc, tracker, label: args, timer: null };
  let buf = "";
  const feed = (d) => {
    const s = d.toString();
    sendWin("proc:data", { id: "bitbake", stream: "out", data: s });
    buf += s;
    const parts = buf.split(/\r\n|\n|\r/);
    buf = parts.pop();
    for (const l of parts) tracker.feed(l);
    bbPush();
  };
  proc.stdout.on("data", feed); proc.stderr.on("data", feed);
  proc.on("error", (e) => { sendWin("proc:data", { id: "bitbake", stream: "err", data: "errore: " + e.message + "\n" }); });
  proc.on("close", (code) => { if (buf) tracker.feed(buf); tracker.finish(code == null ? 1 : code); const p = yo.bb; p.proc = null; sendWin("proc:exit", { id: "bitbake", code }); sendWin("yo:update", bbSnapshot({ running: false })); });
  sendWin("yo:update", bbSnapshot());
  return true;
}

const dbg = new DebugController();
dbg.on("event", (e) => sendWin("dbg:event", e));

// ---------- Kconfig ----------
let kc = null; // {key, model}

// ---------- IPC ----------
function registerIpc() {
  // Solo le pagine dell'app (file: nella cartella del renderer) possono usare i canali IPC: un frame o una finestra estranei sono ignorati.
  const senderOk = (e) => { try { return sec.isTrustedSenderUrl((e.senderFrame && e.senderFrame.url) || (e.sender && e.sender.getURL()), RENDERER_DIR); } catch (x) { return false; } };
  const H = (ch, fn) => ipcMain.handle(ch, async (e, ...a) => { if (!senderOk(e)) return { error: "mittente IPC non autorizzato" }; try { return await fn(...a); } catch (err) { return { error: err.message || String(err) }; } });

  ipcMain.on("clipboard:write", (e, text) => { if (!senderOk(e)) { e.returnValue = false; return; } clipboard.writeText(String(text)); e.returnValue = true; });
  ipcMain.on("clipboard:read", (e) => { e.returnValue = senderOk(e) ? clipboard.readText() : ""; });
  ipcMain.on("i18n:boot", (e) => { e.returnValue = senderOk(e) ? { lang: i18n.getLang(), langs: i18n.LANGUAGES } : { lang: "en", langs: [] }; });
  H("i18n:set", (code) => { const l = i18n.setLang(code); settings.language = l; saveSettings(); buildMenu(); return l; });
  // ---- estensioni (stile VS Code): temi colore e snippet da Open VSX o da un file .vsix ----
  let extM = null;
  const ext = () => extM || (extM = extLib.createManager({ dir: path.join(app.getPath("userData"), "extensions"), registry: () => settings.extRegistry || extLib.DEFAULT_REGISTRY, getDisabled: () => settings.extDisabled || [] }));
  // ---- chat AI ----
  // Chiavi API: cifrate con il portachiavi del sistema (API asincrone di Electron, con ripiego su quelle sincrone) o, se manca, in chiaro con avviso.
  const secureStore = {
    async available() { try { return await safeStorage.isAsyncEncryptionAvailable(); } catch (e) { try { return safeStorage.isEncryptionAvailable(); } catch (x) { return false; } } },
    async enc(str) {
      try { if (await safeStorage.isAsyncEncryptionAvailable()) return "enc:" + (await safeStorage.encryptStringAsync(str)).toString("base64"); } catch (e) { /* ripiego */ }
      try { if (safeStorage.isEncryptionAvailable()) return "enc:" + safeStorage.encryptString(str).toString("base64"); } catch (e) { /* ripiego */ }
      return "";
    },
    async dec(b64) { const b = Buffer.from(b64, "base64"); try { return (await safeStorage.decryptStringAsync(b)).result; } catch (e) { return safeStorage.decryptString(b); } },
  };
  const keyOf = async (prov) => { const v = (settings.aiKeys || {})[prov]; if (!v) return ""; try { if (v.startsWith("enc:")) return await secureStore.dec(v.slice(4)); if (v.startsWith("plain:")) return v.slice(6); } catch (e) { /* chiave non decifrabile */ } return ""; };
  const aiCfg = async (prov) => ({ provider: prov, apiKey: await keyOf(prov), baseUrl: ((settings.ai || {}).baseUrls || {})[prov] || undefined });
  H("ai:config", async () => {
    const encrypted = await secureStore.available();
    // se il portachiavi ora e' disponibile, le chiavi salvate in chiaro in passato vengono cifrate
    if (encrypted) { let moved = false; for (const [k, v] of Object.entries(settings.aiKeys || {})) if (typeof v === "string" && v.startsWith("plain:")) { const e = await secureStore.enc(v.slice(6)); if (e) { settings.aiKeys[k] = e; moved = true; } } if (moved) saveSettings(); }
    const keys = settings.aiKeys || {};
    return { providers: Object.fromEntries(Object.entries(aiLib.PROVIDERS).map(([k, v]) => [k, { label: v.label, baseUrl: v.baseUrl, keyRequired: v.keyRequired, models: v.models, note: v.note || "", keyUrl: v.keyUrl || "" }])), cfg: settings.ai || {},
      hasKey: Object.fromEntries(Object.keys(aiLib.PROVIDERS).map((k) => [k, !!keys[k]])), plainKeys: Object.keys(keys).filter((k) => String(keys[k]).startsWith("plain:")), encrypted, system: aiLib.SYSTEM };
  });
  H("ai:setConfig", (c) => { const cur = settings.ai || {}; settings.ai = { ...cur, ...(c.provider ? { provider: String(c.provider) } : {}), models: { ...(cur.models || {}), ...(c.models || {}) }, baseUrls: { ...(cur.baseUrls || {}), ...(c.baseUrls || {}) }, ...(c.system !== undefined ? { system: String(c.system) } : {}) }; for (const [k, v] of Object.entries(settings.ai.baseUrls)) if (!v) delete settings.ai.baseUrls[k]; saveSettings(); return true; });
  H("ai:setKey", async ({ provider, key }) => { if (!aiLib.PROVIDERS[provider]) throw new Error("provider sconosciuto"); settings.aiKeys = { ...(settings.aiKeys || {}) }; if (!key) delete settings.aiKeys[provider]; else settings.aiKeys[provider] = (await secureStore.enc(String(key))) || "plain:" + String(key); saveSettings(); return true; });
  H("ai:models", async ({ provider }) => aiLib.listModels(await aiCfg(provider)));
  H("ai:detect", async () => { const out = {}; for (const k of ["ollama", "lmstudio"]) out[k] = await aiLib.probe(await aiCfg(k)); return out; });
  const aiRuns = new Map();
  H("ai:chat", async ({ id, provider, model, messages, system }) => {
    const cfg = await aiCfg(provider);
    const ctl = new AbortController(); aiRuns.set(id, ctl);
    const sys = system !== undefined ? system : (settings.ai || {}).system || undefined;
    aiLib.chat({ ...cfg, model, messages, system: sys || undefined, signal: ctl.signal }, (text) => sendWin("ai:event", { id, t: "delta", text }))
      .then((r) => sendWin("ai:event", { id, t: "done", usage: r.usage })).catch((e) => sendWin("ai:event", { id, t: ctl.signal.aborted ? "done" : "error", error: String(e && e.message || e), aborted: ctl.signal.aborted })).finally(() => aiRuns.delete(id));
    return true;
  });
  H("ai:abort", ({ id }) => { const c = aiRuns.get(id); if (c) c.abort(); return true; });
  // ---- git ----
  const GIT_OPS = { clone: (a) => gitLib.clone(a.url, a.parent, a.name), version: () => gitLib.version(), root: (a) => gitLib.repoRoot(a.dir), init: (a) => gitLib.init(a.dir), status: (a) => gitLib.status(a.root), diff: (a) => gitLib.diff(a.root, a), stage: (a) => gitLib.stage(a.root, a.paths), unstage: (a) => gitLib.unstage(a.root, a.paths), discard: (a) => gitLib.discard(a.root, a.paths), commit: (a) => gitLib.commit(a.root, a.message, { amend: !!a.amend, all: !!a.all }), log: (a) => gitLib.log(a.root, { limit: a.limit, file: a.file, skip: a.skip }), branches: (a) => gitLib.branches(a.root), checkout: (a) => gitLib.checkout(a.root, a.name, { create: !!a.create }), fetch: (a) => gitLib.fetch(a.root), pull: (a) => gitLib.pull(a.root), push: (a) => gitLib.push(a.root), stash: (a) => gitLib.stash(a.root, { pop: !!a.pop }), showFile: (a) => gitLib.showFile(a.root, a.file, a.rev), lineChanges: (a) => gitLib.lineChanges(a.root, a.file), blame: (a) => gitLib.blame(a.root, a.file, a.line) };
  H("git:call", async (a) => { const f = GIT_OPS[a && a.op]; if (!f) throw new Error("operazione git sconosciuta"); return f(a); });
  // ---- extension host: esegue il codice delle estensioni (processo Node separato) ----
  let extHost = null, extRoot = "";
  const rReq = new Map(); let rReqId = 0;
  const askRenderer = (kind, payload) => new Promise((resolve, reject) => { if (!win || win.isDestroyed()) return resolve(null); const id = ++rReqId; const to = setTimeout(() => { rReq.delete(id); resolve(null); }, 10 * 60 * 1000); rReq.set(id, { resolve: (v) => { clearTimeout(to); resolve(v); }, reject: (e) => { clearTimeout(to); reject(e); } }); sendWin("exthost:req", { rid: id, kind, payload }); });
  // Fiducia delle estensioni: legata a id + versione + hash del contenuto. Un aggiornamento (o un file modificato) va riapprovato.
  const extFingerprint = (e) => { try { return sec.hashDir(e.folder); } catch (x) { return null; } };
  const ensureExtTrustMigrated = () => {
    // le versioni precedenti salvavano solo gli id fidati: si registra una volta versione e hash attuali di quelle estensioni
    const legacy = settings.extTrusted || [];
    if (!legacy.length) return;
    const map = { ...(settings.extTrust || {}) };
    for (const id of legacy) { if (map[id]) continue; const e = ext().list().find((x) => x.id === id); const hash = e && extFingerprint(e); if (e && hash) map[id] = { version: e.version, hash, at: Date.now() }; }
    settings.extTrust = map; settings.extTrusted = []; saveSettings();
  };
  const trustedExts = () => { ensureExtTrustMigrated(); return ext().list().filter((e) => e.hasCode && !e.disabled && sec.isExtTrusted(settings.extTrust, { id: e.id, version: e.version, hash: extFingerprint(e) })); };
  const hostExts = () => trustedExts().map((e) => { let pkg = {}; try { pkg = JSON.parse(fs.readFileSync(path.join(e.folder, "package.json"), "utf8")); } catch (x) { /* illeggibile */ } return { id: e.id, folder: e.folder, pkg, enabled: true }; });
  const builtinCfg = () => ({ "editor.tabSize": Number(settings.tabSize) || 4, "editor.insertSpaces": settings.insertSpaces !== false, "editor.fontSize": Number(settings.fontSize) || 14, "editor.wordWrap": settings.wordWrap ? "on" : "off", "files.eol": "\n" });
  const getExtHost = () => extHost || (extHost = exthostLib.createHost({
    utilityProcess,
    onEvent: (name, payload) => {
      if (name === "cfgUpdate") { settings.extConfig = { ...(settings.extConfig || {}) }; if (payload.value === null) delete settings.extConfig[payload.key]; else settings.extConfig[payload.key] = payload.value; saveSettings(); return; }
      sendWin("exthost:event", { name, payload });
    },
    onRequest: async (kind, p) => {
      if (kind === "dialog") { const o = p.options || {}; if (p.kind === "save") { const r = await dialog.showSaveDialog(win, { title: o.title, defaultPath: o.defaultPath }); return r.canceled ? null : r.filePath; } const props = [o.canSelectFiles !== false ? "openFile" : null, o.canSelectFolders ? "openDirectory" : null, o.canSelectMany ? "multiSelections" : null].filter(Boolean); const r = await dialog.showOpenDialog(win, { title: o.title, defaultPath: o.defaultPath, properties: props.length ? props : ["openFile"] }); return r.canceled ? null : r.filePaths; }
      if (kind === "clipboard") { if (p.op === "write") { clipboard.writeText(String(p.text)); return true; } return clipboard.readText(); }
      if (kind === "openExternal") { if (!/^https?:\/\//i.test(String(p.url))) return false; await shell.openExternal(String(p.url)); return true; }
      return askRenderer(kind, p);
    },
    getInit: () => ({ exts: hostExts(), folders: extRoot ? [extRoot] : [], config: settings.extConfig || {}, builtin: builtinCfg(), stateDir: path.join(app.getPath("userData"), "exthost"), app: { language: i18n.getLang(), appRoot: __dirname, machineId: String(settings.machineId || (settings.machineId = require("crypto").randomUUID())), sessionId: require("crypto").randomUUID(), themeKind: settings.theme === "light" ? 1 : 2 } }),
  }));
  H("exthost:start", async ({ root }) => { extRoot = root || ""; if (!settings.extHostEnabled && settings.extHostEnabled !== undefined) return { running: false }; if (!hostExts().length) { if (extHost) await extHost.stop(); return { running: false, none: true }; } await getExtHost().start(); return { running: true }; });
  H("exthost:stop", async () => { if (extHost) await extHost.stop(); return true; });
  H("exthost:restart", async ({ root }) => { if (root !== undefined) extRoot = root || ""; if (extHost) await extHost.stop(); if (!hostExts().length) return { running: false, none: true }; await getExtHost().start(); return { running: true }; });
  H("exthost:state", () => ({ running: !!extHost && extHost.isRunning(), ...(extHost ? { activated: extHost.state.activated, errors: extHost.state.errors, providers: extHost.state.providers, commands: extHost.state.commands, logs: extHost.state.logs.slice(-200) } : {}), trusted: trustedExts().map((e) => e.id), denied: settings.extDenied || [] }));
  H("exthost:exec", ({ cmd, args }) => { if (!extHost || !extHost.isRunning()) throw new Error("extension host non attivo"); return extHost.exec(String(cmd), Array.isArray(args) ? args : []); });
  H("exthost:provide", ({ kind, params }) => (extHost && extHost.isRunning() ? extHost.provide(String(kind), params || {}) : []));
  H("exthost:send", (m) => { if (extHost && extHost.isRunning() && m && ["doc", "editor", "config", "folders"].includes(m.t)) extHost.send(m); return true; });
  H("exthost:reply", ({ rid, value, error }) => { const p = rReq.get(rid); if (p) { rReq.delete(rid); error ? p.reject(new Error(error)) : p.resolve(value); } return true; });
  // La fiducia si concede solo da qui, con un dialogo nativo del processo principale (la pagina non puo' autorizzare da sola).
  H("exthost:askTrust", async ({ id }) => {
    const e = ext().list().find((x) => x.id === id);
    if (!e || !e.hasCode) return "none";
    const hash = extFingerprint(e);
    if (!hash) throw new Error(tr("Estensione non leggibile"));
    const r = await dialog.showMessageBox(win, { type: "warning", title: tr("Estensione con codice"), message: tr("Eseguire il codice dell'estensione «{}»?", e.displayName),
      detail: tr("Le estensioni VS Code sono programmi: possono leggere e modificare i tuoi file e usare la rete, come in VS Code. Autorizza solo estensioni di cui ti fidi.") + `\n\n${e.id} ${e.version}\nsha256 ${hash.slice(0, 16)}…`,
      buttons: [tr("Autorizza"), tr("Non ora"), tr("Non autorizzare mai")], defaultId: 1, cancelId: 1, noLink: true });
    if (r.response === 0) { settings.extTrust = { ...(settings.extTrust || {}), [id]: { version: e.version, hash, at: Date.now() } }; settings.extDenied = (settings.extDenied || []).filter((x) => x !== id); saveSettings(); return "allow"; }
    if (r.response === 2) { const t = { ...(settings.extTrust || {}) }; delete t[id]; settings.extTrust = t; settings.extDenied = [...new Set([...(settings.extDenied || []), id])]; saveSettings(); return "never"; }
    return "later";
  });
  // Revocare e' sempre permesso dalla pagina; concedere no (vedi exthost:askTrust).
  H("exthost:trust", ({ id, trust }) => { if (trust) return false; const t = { ...(settings.extTrust || {}) }; delete t[id]; settings.extTrust = t; settings.extDenied = [...new Set([...(settings.extDenied || []), id])]; saveSettings(); return true; });
  app.on("before-quit", () => { try { extHost && extHost.stop(); } catch (e) { /* in chiusura */ } });
  H("ext:search", ({ q, offset }) => ext().search(q, { offset }));
  H("ext:list", () => ext().list());
  H("ext:install", (id) => ext().install(String(id)));
  H("ext:installFile", ({ file }) => ext().installFile(file));
  H("ext:uninstall", (id) => ext().uninstall(id));
  H("ext:updates", () => ext().updates());
  H("ext:theme", (id) => ext().themeVars(id));
  H("ext:snippets", () => ext().allSnippets());
  H("ext:setDisabled", ({ id, disabled }) => { const set = new Set(settings.extDisabled || []); if (disabled) set.add(id); else set.delete(id); settings.extDisabled = [...set]; saveSettings(); return true; });
  H("app:ready", () => { if (!splash) return true; const wait = Math.max(0, 1100 - (Date.now() - splashAt)); setTimeout(showMain, wait); return true; });

  // ---- Workspace Trust: una cartella di progetto non fidata non puo' far eseguire script/comandi dei suoi file (debug, programmazione, Zynq) ----
  let projectRoot = "";
  const trustedList = () => [...(settings.trustedWorkspaces || [])];
  const isWsTrusted = (root) => SELF_TEST || sec.isTrustedPath(root, trustedList());
  const addTrusted = (root) => { settings.trustedWorkspaces = [...trustedList(), path.resolve(root)]; saveSettings(); };
  const autoTrust = (root) => { try { if (root && path.isAbsolute(root) && !sec.isTooBroadToTrust(root) && !isWsTrusted(root)) addTrusted(root); } catch (e) { /* non bloccante */ } };
  const requireTrust = (root) => { if (root && !isWsTrusted(root)) throw new Error("WORKSPACE_UNTRUSTED:" + root); };
  H("trust:state", ({ root }) => ({ trusted: isWsTrusted(root) }));
  H("trust:list", () => trustedList());
  H("trust:revoke", ({ root }) => { const n = sec.normRoot(root); settings.trustedWorkspaces = trustedList().filter((t) => sec.normRoot(t) !== n); saveSettings(); return true; });
  H("trust:request", async ({ root }) => {
    root = String(root || "");
    if (!root || !path.isAbsolute(root)) return false;
    if (isWsTrusted(root)) return true;
    if (sec.isTooBroadToTrust(root)) return false;
    const r = await dialog.showMessageBox(win, { type: "warning", title: tr("Cartella non attendibile"), message: tr("Vuoi considerare attendibile questa cartella?"),
      detail: tr("Eseguire, compilare o fare il debug di un progetto lancia programmi e script definiti dai suoi file (.cannide, CMake, launch). Autorizza solo progetti di cui ti fidi.") + "\n\n" + root,
      buttons: [tr("Autorizza"), tr("Annulla")], defaultId: 1, cancelId: 1, noLink: true });
    if (r.response !== 0) return false;
    addTrusted(root); return true;
  });
  H("settings:get", () => { const { aiKeys, machineId, ...pub } = settings; return pub; }); // le chiavi API non arrivano mai alla pagina
  H("settings:set", (patch) => { Object.assign(settings, sec.sanitizeSettingsPatch(patch)); saveSettings(); return true; }); // le chiavi di fiducia e i segreti non si scrivono dalla pagina
  H("app:info", () => ({ platform: process.platform, version: app.getVersion(), userData: app.getPath("userData"), home: app.getPath("home"), tc: { name: tcState.name, resolved: serializeResolved(tcState.resolved) } }));
  H("app:quit", () => { forceClose = true; if (win) win.close(); app.quit(); return true; });

  H("dlg:openFolder", async () => { const r = await dialog.showOpenDialog(win, { properties: ["openDirectory"] }); return r.canceled ? null : r.filePaths[0]; });
  H("dlg:openFile", async (opts = {}) => { const r = await dialog.showOpenDialog(win, { properties: ["openFile", "multiSelections"], filters: trFilters(opts.filters) }); return r.canceled ? [] : r.filePaths; });
  H("dlg:pickFile", async (opts = {}) => { const r = await dialog.showOpenDialog(win, { properties: ["openFile"], filters: trFilters(opts.filters), title: opts.title ? tr(opts.title) : undefined }); return r.canceled ? null : r.filePaths[0]; });
  H("file:saveBase64", ({ file, b64 }) => { if (!file || typeof b64 !== "string") throw new Error("parametri non validi"); writeFileAtomic(file, Buffer.from(b64, "base64")); return { ok: true }; });
  H("dlg:saveAs", async (def) => { const r = await dialog.showSaveDialog(win, { defaultPath: def }); return r.canceled ? null : r.filePath; });

  H("fs:readdir", (dir) => fs.readdirSync(dir, { withFileTypes: true }).map((e) => {
    let isDir = e.isDirectory();
    if (e.isSymbolicLink()) { try { isDir = fs.statSync(path.join(dir, e.name)).isDirectory(); } catch (x) { /* link rotto */ } }
    return { name: e.name, isDir };
  }).sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }) : a.isDir ? -1 : 1)));
  H("fs:read", (arg) => (typeof arg === "string" ? readFileInfo(arg) : readFileInfo(arg.file, arg.encoding)));
  H("fs:write", ({ file, text, eol, bom, enc }) => {
    const out = eol === "crlf" ? text.replace(/\r?\n/g, "\r\n") : text.replace(/\r\n/g, "\n");
    const id = enc || (bom ? "utf8bom" : "utf8");
    if (!encLib.canRepresent(out, id)) throw new Error(`il testo contiene caratteri non rappresentabili in ${encLib.label(id)}: salva come UTF-8`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeFileAtomic(file, encLib.encode(out, id));
    return { mtime: fs.statSync(file).mtimeMs };
  });
  H("enc:list", () => encLib.ENCODINGS);
  H("fs:stat", (file) => { try { const s = fs.statSync(file); return { mtime: s.mtimeMs, size: s.size, isDir: s.isDirectory() }; } catch (e) { return null; } });
  H("fs:create", ({ file, isDir }) => { if (fs.existsSync(file)) throw new Error("esiste gia'"); if (isDir) fs.mkdirSync(file, { recursive: true }); else { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, ""); } return true; });
  H("fs:rename", ({ from, to }) => { if (fs.existsSync(to)) throw new Error("destinazione esistente"); fs.renameSync(from, to); return true; });
  H("fs:delete", async (p) => { await shell.trashItem(p); return true; });
  H("fs:list", (root) => [...walk(root, { maxFiles: 30000 })]);

  H("search:files", (opts) => runSearchJob("search", opts));
  H("search:replace", (arg) => runSearchJob("replace", arg));

  ipcMain.handle("proc:run", (_e, o) => { if (!senderOk(_e)) throw new Error("mittente IPC non autorizzato"); runProc(o); return true; });
  H("proc:exec", (o) => runProc(o));
  H("proc:kill", (id) => { const p = procs.get(id); if (p) killTree(p); return !!p; });
  H("proc:write", ({ id, data }) => { const p = procs.get(id); if (p && p.stdin.writable) p.stdin.write(data); return !!p; });

  H("lsp:start", ({ root }) => startLsp(root));
  H("lsp:stop", () => { if (lsp) { lsp.client.shutdown(); lsp = null; } return true; });
  ipcMain.handle("lsp:request", async (_e, { method, params }) => {
    if (!senderOk(_e)) throw new Error("mittente IPC non autorizzato");
    if (!lsp) return { error: "clangd non attivo" };
    try { return { result: await lsp.client.request(method, params) }; } catch (e) { return { error: e.message }; }
  });
  H("lsp:notify", ({ method, params }) => { if (lsp) lsp.client.notify(method, params); return true; });

  H("xsa:load", ({ file }) => {
    const model = xsaLib.parseXsa(fs.readFileSync(file));
    const dts = xsaLib.generateDts(model, path.basename(file));
    const ser = { ...model, pl: model.pl.map((b) => ({ ...b, base: "0x" + b.base.toString(16), size: "0x" + b.size.toString(16) })), modules: model.modules.map(({ params, ...m }) => m) };
    return { model: ser, dts: Object.fromEntries(Object.entries(dts).map(([k, v]) => [k, trGen(v)])) };
  });

  H("dts:parse", (text) => dtsLib.toPlain(dtsLib.parse(text)));
  H("dts:graph", ({ path: p, text }) => {
    const inc = p ? dtsLib.includeGraph(p) : { nodes: [], edges: [] };
    const ph = dtsLib.phandleGraph(dtsLib.parse(text || (p ? fs.readFileSync(p, "utf8") : "")));
    return { include: inc, phandle: ph };
  });
  H("kc:graph", ({ configPath, root, kconfigRoot, vars }) => {
    const model = kcLib.parseKconfig(path.join(kconfigRoot || root || ".", "Kconfig"), { root: kconfigRoot || root || "." });
    const user = configPath && fs.existsSync(configPath) ? kcLib.parseConfig(fs.readFileSync(configPath, "utf8")) : new Map(Object.entries(vars || {}));
    const res = kcLib.resolve(model, user);
    const g = kcLib.dependencyGraph(model);
    return { ...g, values: Object.fromEntries([...res.vals].filter(([k]) => g.nodes.some((n) => n.id === k))) };
  });
  H("graph:layout", ({ nodes, edges, opts }) => graphLib.layout(nodes, edges, opts || {}));
  H("yocto:recipeGraph", ({ path: p }) => recipeLib.dependencyGraph(recipeLib.parseRecipe(fs.readFileSync(p, "utf8"))));
  H("dts:op", ({ text, op, path: p, idx, name, value }) => {
    const root = dtsLib.parse(text);
    const node = dtsLib.nodeAtPath(root, p || []);
    if (!node) throw new Error("nodo non trovato");
    let e = null;
    if (op === "setProp" && node.props[idx]) e = dtsLib.setProp(text, node.props[idx], value);
    else if (op === "delProp" && node.props[idx]) e = dtsLib.deleteProp(text, node.props[idx]);
    else if (op === "addProp") e = dtsLib.addProp(text, node, name, value);
    else if (op === "addNode") e = dtsLib.addNode(text, node, name);
    else if (op === "delNode" && (p || []).length) e = dtsLib.deleteNode(text, node);
    if (!e) throw new Error("operazione non valida");
    return { text: dtsLib.apply(text, e) };
  });

  H("kc:open", ({ configPath, root, kconfigRoot, vars }) => {
    const cands = [kconfigRoot, path.join(path.dirname(configPath), "Kconfig"), root && path.join(root, "Kconfig")].filter(Boolean);
    const rootFile = cands.find((p) => fs.existsSync(p));
    if (!rootFile) throw new Error("Kconfig non trovato: imposta il file radice");
    const model = kcLib.parseKconfig(rootFile, { readFile: (p) => fs.readFileSync(p, "utf8"), vars: vars || {} });
    kc = { key: rootFile, model };
    const sym = {};
    for (const [n, s] of model.symbols) sym[n] = { t: s.type, p: s.prompt };
    return { tree: model.root, sym, warnings: model.warnings, rootFile };
  });
  H("kc:state", ({ text }) => {
    if (!kc) throw new Error("modello Kconfig non caricato");
    const r = kcLib.resolve(kc.model, kcLib.parseConfig(text));
    return { vals: Object.fromEntries(r.vals), editable: Object.fromEntries(r.editable), forced: Object.fromEntries(r.forced) };
  });
  H("kc:set", ({ text, name, value }) => {
    if (!kc) throw new Error("modello Kconfig non caricato");
    const user = kcLib.parseConfig(text);
    kcLib.applySet(kc.model, user, name, value);
    return { text: kcLib.serialize(kc.model, kcLib.resolve(kc.model, user), text) };
  });
  H("kc:help", ({ name }) => { const s = kc && kc.model.symbols.get(name); return s ? { help: s.help, deps: s.deps.join(" && "), selectedBy: s.selectedBy.map((x) => x.by) } : null; });

  H("tc:detect", async ({ script }) => {
    const bad = tcLib.validateScriptPath(script);
    if (bad) throw new Error(bad);
    const diff = tcLib.diffEnv(new Map(Object.entries(process.env)), await tcLib.captureEnv(script));
    const resolved = tcLib.resolveToolchain({}, tcLib.applyDiff(process.env, diff));
    return { kind: tcLib.classifyScript(script), resolved, set: Object.keys(diff.set), prepend: diff.prepend };
  });
  H("tc:activate", async ({ name, root }) => {
    const profile = name ? (settings.toolchains || []).find((p) => p.name === name) : null;
    const r = await activateProfile(profile, root);
    if (r.ok) { settings.activeToolchain = name || ""; saveSettings(); }
    return r;
  });

  H("fw:generate", ({ dir, opts }) => {
    const fam = opts.target === "cortex-m" ? "arm-none-eabi" : opts.target === "zynqmp-a53" ? "aarch64-none-elf" : opts.target === "zynqmp-r5" ? "armr5-none-eabi" : opts.target === "microblaze" ? "microblaze" : "host";
    const proj = fwLib.generateProject({ ...opts, toolchainDir: toolchainBinFor(fam) });
    const root = path.join(dir, opts.name);
    if (fs.existsSync(root)) throw new Error("la cartella esiste gia'");
    autoTrust(root); // progetto creato dall'utente con la procedura guidata
    for (const [rel, c] of Object.entries(proj.files)) { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, trGen(c)); }
    projWrite(root, { kind: "cmake", family: fam, device: opts.mcu || "", toolchain: projLib.pickToolchain({ family: fam }, settings.toolchains || []) });
    return { root, files: Object.keys(proj.files), prefix: proj.prefix, gdb: proj.gdb };
  });

  H("cmake:presets", (root) => {
    const out = { configure: [], build: [], test: [] };
    for (const f of ["CMakePresets.json", "CMakeUserPresets.json"]) {
      try {
        const j = JSON.parse(fs.readFileSync(path.join(root, f), "utf8"));
        for (const [k, key] of [["configure", "configurePresets"], ["build", "buildPresets"], ["test", "testPresets"]]) for (const p of j[key] || []) if (!p.hidden && !out[k].includes(p.name)) out[k].push(p.name);
      } catch (e) { /* assente o non valido */ }
    }
    return out;
  });

  H("analysis:parse", ({ tool, text, root, bases = [] }) => {
    const resolve = (f) => { for (const b of [...bases, root].filter(Boolean)) { const p = path.resolve(b, f); if (fs.existsSync(p)) return p; } return path.isAbsolute(f) ? f : null; };
    const sev = { error: "error", warning: "warning" };
    const out = [];
    if (tool === "cppcheck") for (const m of analysis.parseCppcheck(text)) { const f = resolve(m.file); if (f) out.push({ file: f, line: m.line, col: m.col, severity: sev[m.severity] || "info", message: `${m.message} [${m.id}]`, source: "cppcheck" }); }
    else if (tool === "valgrind") for (const e of analysis.parseValgrindXml(text)) { const fr = analysis.firstUserFrame(e.frames, root); if (fr) out.push({ file: path.resolve(fr.file), line: fr.line, col: 1, severity: "error", message: `${e.kind}: ${e.what}`, source: "valgrind" }); }
    else if (tool === "sanitizer") for (const r of analysis.parseSanitizer(text)) { const fr = analysis.firstUserFrame(r.frames.map((f) => ({ ...f, file: resolve(f.file) || f.file })), root); if (fr) out.push({ file: path.resolve(fr.file), line: fr.line, col: fr.col || 1, severity: "error", message: `${r.tool}: ${r.message}`, source: "sanitizer" }); }
    else if (tool === "compiler") for (const m of analysis.parseCompilerOutput(text)) { const f = resolve(m.file); if (f) out.push({ file: f, line: m.line, col: m.col, severity: m.severity, message: m.message, source: "compilatore" }); }
    return out;
  });


  // ----- debugger -----
  /** gdb del progetto: configurazione, toolchain della stessa cartella, poi il gdb nativo della famiglia. */
  const resolveGdb = (root, config) => {
    let kind = "";
    try { kind = projLib.detectKind(root); } catch (e) { kind = ""; }
    const family = (projLib.FAMILIES && projLib.familyForKind(kind)) || "";
    let amdGdb = "";
    if (["aarch64-none-elf", "armr5-none-eabi", "microblaze", "vitis", "zynq"].includes(family)) {
      // solo il gdb dell'installazione AMD: detectTools può restituire quello di ST, che su un progetto Vitis è sbagliato
      const exts = process.platform === "win32" ? [".exe", ""] : [""];
      const dirs = [];
      for (const v of amdDetect()) for (const o of toolsLib.amdToolDirs(v)) dirs.push(o.dir);
      for (const d of dirs) for (const e of exts) { const c = path.join(d, "arm-none-eabi-gdb" + e); if (fs.existsSync(c)) { amdGdb = c; break; } if (amdGdb) break; }
      if (!amdGdb) { const ex = { ...zExe(), ...((settings && settings.toolPaths) || {}) }; amdGdb = ex["arm-none-eabi-gdb"] || ex["gdb-multiarch"] || ex.gdb || ""; }
    }
    let stGdb = "";
    if (family === "arm-none-eabi") {
      const ide = cubeLib.detectCubeIde()[0];
      const g = ide && ide.gccBin ? path.join(ide.gccBin, process.platform === "win32" ? "arm-none-eabi-gdb.exe" : "arm-none-eabi-gdb") : "";
      if (g && fs.existsSync(g)) stGdb = g;
    }
    return projLib.pickGdb({ config, root, tcRoot: tcState.root, tcGdb: tcState.resolved && tcState.resolved.gdb, family, amdGdb, stGdb });
  };
  H("dbg:start", ({ config, breakpoints, cwd, root }) => { requireTrust(root || cwd); return dbg.start({ ...config, gdbPath: resolveGdb(root, config) }, breakpoints || [], { env: childEnv(), cwd }); });
  H("dbg:ctl", ({ action }) => (action === "stop" ? dbg.stop().then(() => ({ ok: true })) : dbg.ctl(action)));
  H("dbg:bp", ({ file, line, on, cond, log }) => dbg.setBreakpoint(file, line, on, cond, log));
  H("dbg:watch", ({ expr, mode }) => dbg.setWatch(expr, mode));
  H("dbg:unwatch", ({ number }) => dbg.clearWatch(number));
  H("dbg:frames", () => dbg.frames());
  H("dbg:selectFrame", ({ n }) => dbg.selectFrame(n));
  H("dbg:locals", (a) => dbg.locals(a && a.fmt, a && a.fmts));
  H("dbg:watches", ({ exprs }) => dbg.watches(exprs || []));
  H("dbg:children", ({ name, fmt, fmts }) => dbg.children(name, fmt, fmts));
  H("dbg:bpUpdate", ({ file, line, enabled, cond, ignore }) => dbg.updateBreakpoint(file, line, { enabled, cond, ignore }));
  H("dbg:runTo", ({ file, line }) => dbg.runTo(file, line));
  H("dbg:disasm", () => dbg.disassembly());
  H("dbg:fault", () => dbg.faultAnalysis());
  H("dbg:stepi", ({ over }) => dbg.stepInstruction(!!over));
  H("dbg:writeMem", ({ addr, hex }) => dbg.writeMemory(addr, hex));
  H("dbg:live", (o) => dbg.liveOp(o || {}));
  // ---- strumenti, Vitis, programmazione ----
  H("tools:detect", () => {
    const overrides = (settings && settings.toolPaths) || {};
    const vitis = amdDetect();
    return { tools: toolsLib.detectTools({ env: childEnv(), overrides, vitis, preferAmd: amdPrefer(), roots: toolRoots() }), vitis: vitis.map((v) => ({ ...v, dirs: toolsLib.amdToolDirs(v) })), categories: toolsLib.CATEGORIES, amd: { root: (settings && settings.amdRoot) || "", prefer: amdPrefer(), version: (settings && settings.amdVersion) || "" }, roots: { microchip: (settings && settings.microchipRoot) || "", stm32: (settings && settings.stm32Root) || "" } };
  });
  // ---- descrittore di progetto (.cannide/project.json) ----
  const projWrite = (root, data) => { try { return projLib.writeProject(root, data); } catch (e) { return null; } };
  H("proj:load", async ({ root }) => {
    projectRoot = root || "";
    // ricaricamento pulito: se cambia la cartella, la toolchain attiva del progetto precedente non vale più
    if (tcState.root && tcState.root !== root) await resetProjectState();
    const desc = projLib.readProject(root);
    const kind = desc && desc.kind !== "unknown" ? desc.kind : projLib.detectKind(root);
    const family = (desc && desc.family) || projLib.familyForKind(kind, desc || {});
    const toolchain = projLib.pickToolchain({ ...(desc || {}), family }, settings.toolchains || []);
    return { root, descriptor: desc, kind, kindLabel: projLib.KINDS[kind] || kind, family, familyLabel: (projLib.FAMILIES[family] || {}).label || "", toolchain, device: (desc && desc.device) || "", programmer: (desc && desc.programmer) || "", compiler: (desc && desc.compiler) || "", exists: !!desc, settings: projLib.readSettings(root) };
  });
  /** Impostazioni del progetto: fusione superficiale del patch e scrittura in .cannide/settings.json. */
  H("proj:settings", ({ root, patch }) => {
    if (!root || !path.isAbsolute(root)) throw new Error("cartella progetto non valida");
    const cur = projLib.readSettings(root);
    const next = { ...cur, ...(patch && typeof patch === "object" ? patch : {}) };
    const file = projLib.writeSettings(root, next);
    return { file, settings: next };
  });
  H("proj:save", ({ root, data }) => {
    const merged = projLib.normalizeProject({ ...(projLib.readProject(root) || {}), ...(data || {}) });
    const f = projLib.writeProject(root, merged);
    return { file: f, descriptor: merged };
  });
  H("proj:detect", ({ root }) => {
    const kind = projLib.detectKind(root);
    const family = projLib.familyForKind(kind);
    return { kind, kindLabel: projLib.KINDS[kind] || kind, family, familyLabel: (projLib.FAMILIES[family] || {}).label || "" };
  });
  H("proj:schema", ({ family }) => projLib.optionSchema(family));
  H("proj:flags", ({ family, opts }) => projLib.flagsFor(family, opts || {}));
  /** Azzera lo stato legato al progetto aperto: toolchain attiva, sessione di debug, cache degli strumenti. */
  const resetProjectState = async () => {
    try { await dbg.stop(); } catch (e) { /* nessuna sessione */ }
    tcState = { name: "", root: "", diff: { set: {}, prepend: {} }, resolved: null };
    inToolDirs = null;
    return true;
  };
  H("proj:close", async () => { await resetProjectState(); cleanTempDirs(); return { ok: true }; });
  // ---- STM32 e Microchip PIC: catalogo, rilevamento, creazione e importazione ----
  // detectAll() e toolBinDirs() sono definite a livello di modulo (servono anche a childEnv()).
  // Cartella bin della toolchain per una famiglia (arm-none-eabi, aarch64-none-elf, ...): usata nei preset CMake.
  const toolchainBinFor = (family) => {
    const prefix = (projLib.FAMILIES && projLib.FAMILIES[family] && projLib.FAMILIES[family].prefix) || "";
    if (!prefix) return "";
    // Per Cortex-M il compilatore giusto è quello di STM32CubeIDE: quello di Vitis (arm-none-eabi più recente) va
    // usato solo se non c'è alternativa, altrimenti un progetto STM32 finisce compilato con la toolchain AMD.
    // detectTools() si ferma al primo esito (il PATH, dove childEnv() mette AMD), quindi qui si cerca nelle
    // cartelle di installazione note.
    if (family === "arm-none-eabi") {
      const st = toolsLib.findInInstallDirs([prefix + "gcc"], { platform: process.platform, env: childEnv(), roots: toolRoots() });
      if (st) return path.dirname(st);
    }
    const cands = detectAll().filter((t) => t.id === prefix + "gcc" && t.found && path.isAbsolute(t.found)).map((t) => t.found);
    const hit = cands.find((f) => !/AMDDesignTools|[\\/]Xilinx[\\/]|Vitis/i.test(f)) || cands[0];
    return hit ? path.dirname(hit) : "";
  };
  H("mcu:catalog", () => ({ stm32: mcuLib.STM32, pic: { devices: mcuLib.PIC_DEVICES, compilers: Object.fromEntries(Object.entries(mcuLib.PIC_COMPILERS).map(([k, v]) => [k, v.label])), tools: mcuLib.PIC_TOOLS } }));
  H("mcu:stm32", (name) => mcuLib.stm32Info(name));
  H("mcu:detect", () => mcuLib.summarize(detectAll()));
  H("mcu:sniff", ({ dir }) => mcuLib.sniff(dir));
  H("pic:generate", ({ dir, opts }) => {
    const found = ((detectAll().find((t) => t.id === (mcuLib.PIC_COMPILERS[opts.compiler] || { exes: [] }).exes[0]) || {}).found) || "";
    const dfp = microLib.dfpFor(opts.device, microLib.findDfps());
    const proj = mcuLib.generatePicProject({ ...opts, compilerPath: found && opts.useDetected !== false ? found : "", compilerVersion: microLib.compilerVersion(found), dfp });
    const root = path.join(dir, opts.name);
    if (fs.existsSync(root)) throw new Error("la cartella esiste gia'");
    autoTrust(root); // progetto creato dall'utente con la procedura guidata
    for (const [rel, c] of Object.entries(proj.files)) { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, trGen(c)); }
    projWrite(root, { kind: "cmake", family: opts.compiler || "xc8", device: opts.device || "", compiler: opts.compiler || "", programmer: opts.tool || "", toolchain: projLib.pickToolchain({ family: opts.compiler || "xc8" }, settings.toolchains || []) });
    return { root, files: Object.keys(proj.files), compilerFound: found, compilerVersion: microLib.compilerVersion(found), dfp: dfp ? `${dfp.pack} ${dfp.version}` : "" };
  });
  H("mplabx:generate", ({ dir, opts }) => {
    const proj = mplabxLib.generateMplabProject({ ...opts, uuid: require("crypto").randomUUID() });
    const root = path.join(dir, proj.dirName);
    if (fs.existsSync(root)) throw new Error("la cartella esiste gia'");
    autoTrust(root); // progetto creato dall'utente con la procedura guidata
    for (const [rel, c] of Object.entries(proj.files)) { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, trGen(c)); }
    projWrite(root, { kind: "mplabx", family: proj.compiler, device: proj.device, compiler: proj.compiler, programmer: proj.tool, toolchain: projLib.pickToolchain({ family: proj.compiler }, settings.toolchains || []) });
    return { root, files: Object.keys(proj.files), compiler: proj.compiler, device: proj.device };
  });
  H("pic:scan", ({ root }) => mcuLib.scanMplab(root));
  H("pic:import", ({ dir, conf, overwrite, compiler, device }) => {
    const p = mcuLib.parseMplabProject(dir);
    if (!p) throw new Error("non e' un progetto MPLAB X (manca nbproject/configurations.xml)");
    const cc = (mcuLib.PIC_COMPILERS[compiler || (p.confs.find((c) => c.name === conf) || p.confs[0] || {}).compiler] || { exes: [] }).exes[0];
    const found = ((detectAll().find((t) => t.id === cc) || {}).found) || "";
    const g = mcuLib.generateFromMplab(p, { conf, compiler, device, compilerPath: found, compilerVersion: microLib.compilerVersion(found), dfps: microLib.findDfps() });
    const existing = Object.keys(g.files).filter((r) => fs.existsSync(path.join(dir, r)));
    if (existing.length && !overwrite) return { exists: existing };
    for (const [rel, c] of Object.entries(g.files)) { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, trGen(c)); }
    projWrite(dir, { kind: "mplabx", family: g.compiler || "xc8", device: g.device || "", compiler: g.compiler || "", toolchain: projLib.pickToolchain({ family: g.compiler || "xc8" }, settings.toolchains || []) });
    return { root: dir, written: Object.keys(g.files), warnings: g.warnings, device: g.device, compiler: g.compiler, compilerFound: found };
  });
  H("cube:scan", ({ root }) => {
    const r = cubeLib.scan(root);
    const ide = cubeLib.detectCubeIde();
    return { ...r, cubeIde: ide };
  });
  H("cube:import", ({ dir, configs, server, overwrite }) => {
    const r = cubeLib.scan(dir);
    const p = r.projects.find((x) => path.resolve(x.dir) === path.resolve(dir)) || r.projects[0];
    if (!p) throw new Error(r.error || "progetto non trovato");
    const ide = cubeLib.detectCubeIde()[0] || null;
    const g = cubeLib.generate(p, { onlyConfigs: configs, cubeBin: ide && ide.gccBin });
    const written = [], skipped = [];
    // toolchain.cmake e CMakePresets.json sono generati da CannIDE: vanno sempre aggiornati, altrimenti un progetto
    // importato con una versione precedente resta con flag CPU e percorso del compilatore sbagliati.
    // La versione precedente, se diversa, resta in <file>.bak. CMakeLists.txt invece si tocca solo con overwrite.
    const GENERATED = new Set(["cmake/toolchain.cmake", "CMakePresets.json"]);
    // CMakeLists.txt si riscrive solo se l'ha generato CannIDE (prima riga con l'intestazione): un file
    // dell'utente resta intatto, ma un progetto importato con una versione precedente riceve i flag corretti (-g3).
    const isOurs = (f) => { try { return /^#\s*(Generato da CannIDE|Generated by CannIDE)/.test(fs.readFileSync(f, "utf8").slice(0, 120)); } catch (e) { return false; } };
    let toolchainChanged = false;
    for (const [rel, c] of Object.entries(g.files)) {
      const f = path.join(p.dir, rel);
      const text = trGen(c);
      const ours = rel === "CMakeLists.txt" && fs.existsSync(f) && isOurs(f);
      if (fs.existsSync(f) && !overwrite && !GENERATED.has(rel) && !ours) { skipped.push(rel); continue; }
      let old = null; try { old = fs.readFileSync(f, "utf8"); } catch (e) { /* nuovo file */ }
      if (old === text) continue;
      if (old !== null) fs.writeFileSync(f + ".bak", old);
      fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); written.push(rel);
      if (rel === "cmake/toolchain.cmake") toolchainChanged = true;
    }
    // Il compilatore resta nella cache di CMake: con un toolchain nuovo la configurazione precedente va scartata.
    if (toolchainChanged) for (const n of g.presets || []) {
      const bd = path.join(p.dir, "build", n);
      for (const x of ["CMakeCache.txt", "CMakeFiles"]) try { fs.rmSync(path.join(bd, x), { recursive: true, force: true }); } catch (e) { /* ignorato */ }
    }
    const debug = cubeLib.debugConfigFor(p, g, { server, platform: process.platform, cube: ide && ide.programmerBin, serverPath: ide && ide.gdbServer });
    return { dir: p.dir, name: p.name, written, skipped, notes: g.notes, presets: g.presets, debug, mcu: g.mcu, ide };
  });
  // ---- banco di lavoro Zynq-7000 ----
  const zRoot = (root) => { if (!root || !path.isAbsolute(root)) throw new Error("cartella progetto non valida"); return root; };
  const zTmp = (name, text) => { const dir = mkTmpDir("cannide-zynq-"); const f = path.join(dir, name); fs.writeFileSync(f, text); return { dir, file: f.replace(/\\/g, "/") }; };
  const zExe = () => { const t = {}; for (const x of detectAll()) if (x.found) t[x.id] = x.found; return t; };
  H("zynq:call", (o) => {
    const z = zynqLib;
    if (["prepare", "bsp", "newapp", "bif"].includes(o.op)) requireTrust(o.root || projectRoot);
    switch (o.op) {
      case "discover": return z.discover(zRoot(o.root));
      case "exes": return zExe();
      case "loadLaunch": { const f = path.join(zRoot(o.root), ".cannide", "zynq-launch.json"); try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return null; } }
      case "saveLaunch": { const d = path.join(zRoot(o.root), ".cannide"); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, "zynq-launch.json"), JSON.stringify(z.normalizeLaunch(o.config), null, 2)); return true; }
      case "validate": return z.validateLaunch(o.config, o.mode);
      case "script": { const exe = { ...zExe(), ...((settings && settings.toolPaths) || {}) }; return { text: z.launchScript(o.config, { mode: o.mode, hwServer: exe.hw_server || "" }) }; }
      case "prepare": { const ex = zExe(); const exe = { ...ex, ...((settings && settings.toolPaths) || {}) }; const text = z.launchScript(o.config, { mode: o.mode, hwServer: exe.hw_server || "" }); const t = zTmp(o.mode === "debug" || o.mode === "attach" ? "debug.tcl" : "run.tcl", text); const x = exe.xsdb; return { cmd: x || "xsdb", args: [t.file], dir: t.dir, text, found: !!x, hwServer: exe.hw_server || "", gdb: exe["arm-none-eabi-gdb"] || exe["gdb-multiarch"] || exe.gdb || "", plan: o.mode === "debug" ? z.debugPlan(o.config, { xsdb: x || "xsdb", gdb: exe["arm-none-eabi-gdb"] || exe["gdb-multiarch"] || "", scriptFile: t.file, hwServer: exe.hw_server || "" }).config : null }; }
      case "linkerRead": { const f = o.file; if (!f || !path.isAbsolute(f)) throw new Error("file non valido"); const text = fs.readFileSync(f, "utf8"); return { text, info: z.parseLinkerScript(text) }; }
      case "linkerDefault": return { text: z.linkerScriptFor(o.platform || "zynq7000", o.opts || {}) };
      case "platforms": return Object.fromEntries(z.PLATFORM_IDS.map((id) => [id, { label: z.PLATFORMS[id].label, arch: z.PLATFORMS[id].arch, initFile: z.PLATFORMS[id].initFile, cores: z.PLATFORMS[id].cores.map(([cid, , clabel], i) => ({ id: cid, label: clabel, cpu: z.PLATFORMS[id].cpus[i] })) }]));
      case "linkerApply": { const text = z.applyLinkerScript(fs.readFileSync(o.file, "utf8"), o.changes || {}); if (o.write) { fs.copyFileSync(o.file, o.file + ".bak"); fs.writeFileSync(o.file, text); } return { text, info: z.parseLinkerScript(text) }; }
      case "linkerWrite": { if (!o.file || !path.isAbsolute(o.file)) throw new Error("file non valido"); fs.mkdirSync(path.dirname(o.file), { recursive: true }); if (fs.existsSync(o.file)) fs.copyFileSync(o.file, o.file + ".bak"); fs.writeFileSync(o.file, z.linkerScriptFor(o.platform || "zynq7000", o.opts || {})); return true; }
      case "ucRead": { const text = fs.readFileSync(o.file, "utf8"); return { text, entries: z.parseUserConfig(text).map((e) => ({ name: e.name, values: e.values })) }; }
      case "ucWrite": { let text = fs.readFileSync(o.file, "utf8"); for (const [k, v] of Object.entries(o.values || {})) text = z.setUserConfig(text, k, v); fs.copyFileSync(o.file, o.file + ".bak"); fs.writeFileSync(o.file, text); return { text }; }
      case "bsp": { const r = z.bspScript(o.opts); const t = zTmp(r.kind === "python" ? "bsp.py" : "bsp.tcl", r.text); const ex = zExe(); return { ...r, ...t, ...z.scriptCommand(r.kind, t.file, { vitis: ex.vitis, xsct: ex.xsct }) }; }
      case "newapp": { const r = z.newAppScript(o.opts); const t = zTmp(r.kind === "python" ? "newapp.py" : "newapp.tcl", r.text); const ex = zExe(); return { ...r, ...t, ...z.scriptCommand(r.kind, t.file, { vitis: ex.vitis, xsct: ex.xsct }) }; }
      case "bif": { const bif = z.zynqBif(o.partitions); const t = zTmp("boot.bif", bif); const ex = zExe(); return { bif, file: t.file, cmd: ex.bootgen || "bootgen", args: z.bootgenArgs({ bif: t.file, output: o.output, split: o.split, arch: o.platform === "zynqmp" ? "zynqmp" : "zynq" }) }; }
      default: throw new Error("operazione sconosciuta: " + o.op);
    }
  });
  H("vitis:scan", ({ root }) => vitisLib.scanWorkspace(root));
  H("vitis:plan", ({ component, workspace }) => vitisLib.planForComponent(component, { workspace }));
  H("vitis:script", ({ script }) => {
    const dir = mkTmpDir("cannide-vitis-");
    const f = path.join(dir, "build.py");
    fs.writeFileSync(f, String(script));
    return { file: f };
  });
  H("program:prepare", (o) => {
    requireTrust(o.root || o.cwd || o.dir || projectRoot);
    const exe = { ...((settings && settings.toolPaths) || {}), ...(o.exe || {}) };
    const r = progLib.buildProgram({ ...o, exe });
    const dir = mkTmpDir("cannide-prog-");
    for (const [name, content] of Object.entries(r.files || {})) fs.writeFileSync(path.join(dir, path.basename(name)), content);
    const fix = (a) => String(a).replace(/\$DIR/g, dir.replace(/\\/g, "/"));
    return { cmd: r.cmd, args: (r.args || []).map(fix), note: r.note, dir, files: r.files || {} };
  });
  H("buildopts:args", (o) => ({ args: buildOptsLib.cmakeArgs(o), errors: buildOptsLib.validate(o), text: buildOptsLib.describe(o) }));
  H("dbg:assign", ({ name, value }) => dbg.assign(name, value));
  H("dbg:eval", ({ expr }) => dbg.evaluate(expr));
  H("dbg:regs", () => dbg.registers());
  // ---- periferiche (SVD) ----
  const svdCache = new Map();
  const svdFor = (file) => { const st = fs.statSync(file); const c = svdCache.get(file); if (c && c.mtime === st.mtimeMs) return c.doc; const doc = svdLib.parse(fs.readFileSync(file, "utf8")); svdCache.set(file, { mtime: st.mtimeMs, doc }); return doc; };
  H("mem:analyze", ({ buildDir, name, baseline }) => {
    let mapFile = path.join(buildDir, name + ".map");
    if (!fs.existsSync(mapFile)) {
      const alt = fs.existsSync(buildDir) ? fs.readdirSync(buildDir).filter((f) => /\.map$/i.test(f)) : [];
      if (!alt.length) return { error: "Nessun file .map: compila prima il progetto (il linker deve produrre -Wl,-Map)", dir: buildDir };
      mapFile = path.join(buildDir, alt[0]);
    }
    const res = mapLib.parse(fs.readFileSync(mapFile, "utf8"));
    if (!res.regions.length) return { error: "Il file .map non contiene la Memory Configuration (script del linker senza MEMORY)" };
    const base = mapFile.replace(/\.map$/i, "");
    const elf = [base + ".elf", base].find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
    let symbols = [];
    if (elf) { const nm = ["arm-none-eabi-nm", "nm"].find((n) => require("child_process").spawnSync(n, ["--version"]).status === 0); if (nm) symbols = mapLib.symbols(elf, nm); }
    return { ...res, symbols, mapFile, cmp: baseline ? mapLib.compare(baseline, res) : null };
  });
  H("pic:config", ({ device, root }) => {
    const dfp = microLib.dfpFor(device, microLib.findDfps());
    if (!dfp) return { error: "DFP Microchip non trovato: installalo da MPLAB X (Pack Manager) o imposta MCHP_PACKS", detail: device, typical: microLib.configPragmas(device) };
    const edcFile = picCfg.findEdc(dfp.dir, device);
    if (!edcFile) return { error: "File EDC non trovato nel DFP", detail: dfp.pack, typical: microLib.configPragmas(device) };
    const edc = picCfg.parseEdc(fs.readFileSync(edcFile, "utf8"));
    if (!edc.words.length) return { error: "Il file EDC non descrive bit di configurazione" };
    let source = "";
    for (const f of walk(root, { maxFiles: 5000 })) { const rel = String(f); if (/\.c$/i.test(rel)) { try { if (/^\s*#\s*pragma\s+config\b/m.test(fs.readFileSync(rel, "utf8"))) { source = rel; break; } } catch (e) { /* illeggibile */ } } }
    return { edc: edcFile, pack: dfp.pack + " " + dfp.version, words: edc.words, defaults: picCfg.defaults(edc), source };
  });
  H("pic:configApply", ({ file, selection }) => {
    const t = fs.readFileSync(file, "utf8");
    const eol = /\r\n/.test(t) ? "\r\n" : "\n";
    writeFileAtomic(file, Buffer.from(picCfg.applyPragmas(t, selection, eol), "utf8"));
    return { ok: true };
  });
  H("ctest:run", async ({ dir, names, list }) => {
    const base = ["--test-dir", dir];
    if (list) {
      const r = await runProc({ id: "ctest-list", cmd: "ctest", args: [...base, "--show-only=json-v1"], cwd: dir, stream: false });
      if (r.code === -1) return { error: "ctest non trovato: installa CMake" };
      const tests = ctestLib.parseList(r.stdout);
      if (!tests.length && r.code !== 0) return { error: (r.stderr || r.stdout || "ctest ha fallito").trim().split("\n").slice(-3).join(" ") };
      return { tests };
    }
    const junit = path.join(require("os").tmpdir(), "cannide-ctest-" + process.pid + ".xml");
    try { fs.unlinkSync(junit); } catch (e) { /* assente */ }
    const args = [...base, "--output-junit", junit, "--output-on-failure"];
    if (names && names.length) args.push("-R", ctestLib.selector(names));
    const r = await runProc({ id: "ctest-run", cmd: "ctest", args, cwd: dir, stream: false });
    let results = [];
    try { results = ctestLib.parseJunit(fs.readFileSync(junit, "utf8")); fs.unlinkSync(junit); } catch (e) { /* nessun risultato */ }
    if (!results.length) return { error: (r.stderr || r.stdout || "nessun risultato").trim().split("\n").slice(-3).join(" ") };
    return { results, code: r.code };
  });
  H("cov:run", async ({ root }) => {
    const bd = path.join(root, "build", "coverage");
    const tail = (r) => (r.stderr || r.stdout || "").trim().split("\n").slice(-4).join(" ");
    covLib.clean(bd);
    const fl = "--coverage";
    let r = await runProc({ id: "cov-cfg", cmd: "cmake", args: ["-S", root, "-B", bd, "-DCMAKE_BUILD_TYPE=Debug", `-DCMAKE_C_FLAGS=${fl}`, `-DCMAKE_CXX_FLAGS=${fl}`, `-DCMAKE_EXE_LINKER_FLAGS=${fl}`, `-DCMAKE_SHARED_LINKER_FLAGS=${fl}`], cwd: root, stream: false });
    if (r.code !== 0) return { error: r.code === -1 ? "cmake non trovato" : "Configurazione fallita: " + tail(r) };
    r = await runProc({ id: "cov-build", cmd: "cmake", args: ["--build", bd], cwd: root, stream: false });
    if (r.code !== 0) return { error: "Compilazione fallita: " + tail(r) };
    const t = await runProc({ id: "cov-test", cmd: "ctest", args: ["--test-dir", bd, "--output-on-failure"], cwd: root, stream: false });
    try { return { summary: covLib.collect({ buildDir: bd, root }), testsCode: t.code, testsTail: t.code ? tail(t) : "" }; }
    catch (e) { return { error: e.message }; }
  });
  H("svd:load", ({ mcu, root, file }) => {
    try {
      let f = file && fs.existsSync(file) ? file : "";
      const dirs = svdLib.searchDirs({ root, settingDir: (settings.svdDir || "") });
      if (!f && mcu) f = svdLib.findSvd(mcu, dirs) || "";
      if (!f) return { error: mcu ? `Non trovo il file SVD di ${mcu}. Cercato in: ${dirs.join(", ") || "(nessuna cartella nota)"}. Scegline uno a mano (in STM32CubeCLT è nella cartella STMicroelectronics_CMSIS_SVD).` : "Dispositivo non indicato: scegli il file SVD a mano." };
      const d = svdFor(f);
      return { file: f, name: d.name, peripherals: d.peripherals.map((p) => ({ name: p.name, base: p.base, desc: p.desc, n: p.registers.length })) };
    } catch (e) { return { error: "File SVD non valido: " + e.message }; }
  });
  H("svd:periph", ({ file, name }) => {
    try { const p = svdFor(file).peripherals.find((x) => x.name === name); return p ? { base: p.base, registers: p.registers } : { error: "periferica non trovata" }; } catch (e) { return { error: e.message }; }
  });
  H("rtos:snapshot", async () => {
    try {
      return await rtosLib.snapshot(async (e) => (await dbg.evaluate(e)).value,
        async (a, n) => { const r = await dbg.memory("0x" + Number(a).toString(16), n); return (r.contents.match(/../g) || []).map((x) => parseInt(x, 16)); });
    } catch (e) { return { error: /No symbol/i.test(String(e.message)) ? "FreeRTOS non trovato nel programma (servono i simboli di debug del kernel)" : String(e.message) }; }
  });
  H("dbg:mem", ({ addr, count }) => dbg.memory(addr, Math.min(Math.max(Number(count) || 64, 1), 4096)));
  H("dbg:exec", ({ text }) => dbg.exec(text));

  // ----- Yocto -----
  H("yo:info", ({ root, refresh }) => yoctoInfo(root, refresh));
  H("yo:recipes", () => { const out = []; for (const l of yo.layers.filter((x) => !x.missing)) { const sc = yo.scans.get(l.path); if (sc) for (const r of sc.recipes) out.push({ name: r.name, version: r.version, append: r.append, file: r.file, layer: sc.collection }); } return out.slice(0, 40000); });
  H("yo:catalog", () => { const s = yoScans(); const u = (a) => [...new Set(a)].sort(); return { machines: u(s.flatMap((x) => x.machines)), distros: u(s.flatMap((x) => x.distros)), images: u(s.flatMap((x) => x.images)), recipes: u(s.flatMap((x) => x.recipes.filter((r) => !r.append).map((r) => r.name))) }; });
  H("yo:bbl:parse", ({ text }) => {
    const entries = bbLayers.currentEntries(text);
    const list = entries.map((raw) => { const p = path.resolve(yo.buildDir || ".", raw.replace(/\$\{TOPDIR\}/g, yo.buildDir || ".")); const sc = fs.existsSync(p) ? (yo.scans.get(p) || yoctoLib.scanLayer(p)) : null; if (sc) yo.scans.set(p, sc); return { raw, path: p, missing: !sc, collection: sc ? sc.collection : "", series: sc ? sc.series : [], recipes: sc ? sc.recipes.length : 0 }; });
    const warnings = bbLayers.compatReport(list.filter((l) => !l.missing).map((l) => yo.scans.get(l.path)));
    for (const l of list) if (l.missing) warnings.push("layer non trovato: " + l.raw);
    return { layers: list, warnings };
  });
  H("yo:bbl:op", ({ text, op, path: p, dir }) => ({ text: op === "add" ? bbLayers.addLayer(text, p) : op === "remove" ? bbLayers.removeLayer(text, p) : op === "move" ? bbLayers.moveLayer(text, p, dir === 1 ? 1 : -1) : text }));
  H("yo:recipe:parse", ({ text }) => { const r = recipeLib.parseRecipe(text); return { vars: r.vars.map((v) => ({ name: v.name, op: v.op, words: v.words })), inherits: r.inherits.flatMap((i) => i.names), includes: r.includes.map((i) => `${i.kind} ${i.file}`), functions: r.functions.map((f) => ({ name: f.name, python: f.python })) }; });
  H("yo:recipe:op", ({ text, op, idx, words, name, opr, names }) => {
    const r = recipeLib.parseRecipe(text);
    const w = cleanTokens(words);
    let e = null;
    if (op === "setVar" && r.vars[idx]) e = recipeLib.setVar(r.vars[idx], w);
    else if (op === "delVar" && r.vars[idx]) e = recipeLib.deleteVar(text, r.vars[idx]);
    else if (op === "addVar" && /^[A-Za-z0-9_${}.+:\-]+$/.test(name || "") && ["=", "+=", ":append", "?=", ":="].includes(opr)) e = recipeLib.addVar(text, r, opr === ":append" ? name + ":append" : name, opr === ":append" ? "=" : opr, w);
    else if (op === "setInherit") e = recipeLib.setInherits(text, r, cleanTokens(names));
    if (!e) throw new Error("operazione non valida");
    return { text: recipeLib.apply(text, e) };
  });
  H("yo:image:parse", ({ text }) => yoctoLib.parseBlock(text));
  H("yo:image:apply", ({ text, settings: s }) => {
    const t = (v) => (TOKEN.test(v || "") ? v : "");
    const safe = { image: t(s.image), machine: t(s.machine), distro: t(s.distro), install: cleanTokens(s.install), features: cleanTokens(s.features), fstypes: cleanTokens(s.fstypes) };
    return { text: yoctoLib.applyBlock(text, safe, yo.layers.length ? yoctoLib.usesColonOverrides(yo.layers.filter((l) => !l.missing)) : true) };
  });
  H("yo:newrecipe", ({ layer, name, version, category, license, srcUri }) => {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.+\-]*$/.test(name || "") || !/^[A-Za-z0-9][A-Za-z0-9_.+\-]*$/.test(category || "apps") || !/^[A-Za-z0-9.+\-]*$/.test(version || "")) throw new Error("nome, categoria o versione non validi");
    if (srcUri && !/^[A-Za-z0-9_.+\-:@%\/;=?&]+$/.test(srcUri)) throw new Error("SRC_URI non valido");
    if (!yo.layers.some((l) => l.path === layer)) throw new Error("layer sconosciuto");
    const dir = path.join(layer, `recipes-${category || "apps"}`, name);
    const file = path.join(dir, `${name}${version ? "_" + version : ""}.bb`);
    if (fs.existsSync(file)) throw new Error("la ricetta esiste già");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, recipeLib.newRecipeText({ name, summary: name, license, srcUri }));
    yo.scans.delete(layer);
    return { file };
  });
  H("yo:newbbappend", ({ layer, name }) => {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.+\-]*$/.test(name || "") || !yo.layers.some((l) => l.path === layer)) throw new Error("dati non validi");
    const dir = path.join(layer, "recipes-appends", name);
    const file = path.join(dir, `${name}_%.bbappend`);
    if (!fs.existsSync(file)) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, recipeLib.newBbappendText(name, yoctoLib.usesColonOverrides(yo.layers.filter((l) => !l.missing)))); }
    yo.scans.delete(layer);
    return { file };
  });
  H("yo:run", ({ args }) => bbStart(args));
  H("yo:capabilities", ({ refresh } = {}) => {
    const wsl = wslInfo({ refresh: !!refresh });
    return { platform: process.platform, wsl, ...yoctoLib.bitbakeCapability({ platform: process.platform, wsl }) };
  });
  H("yo:stop", () => { if (yo.bb && yo.bb.proc) killTree(yo.bb.proc); return true; });

  H("env:doctor", async () => {
    const env = childEnv();
    const tools = envCheck.checkTools({ env, resolved: tcState.resolved });
    for (const t of tools) {
      t.version = "";
      if (t.found && ["cmake", "ninja", "gdb", "clangd", "cppcheck", "valgrind"].includes(t.id)) {
        t.version = await new Promise((res) => execFile(t.found, ["--version"], { env, timeout: 5000, windowsHide: true }, (e, so) => res(e ? "" : String(so).split(/\r?\n/)[0].slice(0, 80))));
      }
    }
    return { platform: process.platform, generator: env.CMAKE_GENERATOR || null, tools };
  });
  H("env:analyze", ({ text, code }) => envCheck.analyzeCMakeFailure(text, code));
  const cleanPresetCaches = (root) => {
    for (const f of ["CMakePresets.json", "CMakeUserPresets.json"]) {
      const p = path.join(root, f);
      if (!fs.existsSync(p)) continue;
      let j; try { j = JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { continue; }
      for (const cp of j.configurePresets || []) {
        const dir = typeof cp.binaryDir === "string" ? cp.binaryDir.replace("${sourceDir}", root).replace("${presetName}", cp.name) : null;
        if (dir && path.resolve(dir).startsWith(path.resolve(root) + path.sep)) { fs.rmSync(path.join(dir, "CMakeCache.txt"), { force: true }); fs.rmSync(path.join(dir, "CMakeFiles"), { recursive: true, force: true }); }
      }
    }
  };
  H("cmake:setGenerator", ({ root, generator }) => {
    const allowed = ["auto", "Ninja", "MinGW Makefiles", "Unix Makefiles", "NMake Makefiles", "Visual Studio 17 2022", "Visual Studio 16 2019"];
    if (!allowed.includes(generator)) throw new Error("generatore non supportato");
    settings.cmakeGenerator = generator; saveSettings();
    if (root) cleanPresetCaches(root); // la cache di un generatore diverso va eliminata, altrimenti CMake rifiuta di proseguire
    return { generator: childEnv().CMAKE_GENERATOR || null };
  });
  H("cmake:fixGenerator", ({ root }) => {
    // toglie "generator" dai preset e svuota la cache dei build gia' configurati con un generatore diverso
    const fixed = [];
    for (const f of ["CMakePresets.json", "CMakeUserPresets.json"]) {
      const p = path.join(root, f);
      if (!fs.existsSync(p)) continue;
      let txt = fs.readFileSync(p, "utf8");
      const j = JSON.parse(txt);
      let changed = false;
      for (const cp of j.configurePresets || []) if (cp.generator) { delete cp.generator; changed = true; }
      if (!changed) continue;
      fs.writeFileSync(p, JSON.stringify(j, null, 2) + "\n");
      fixed.push(f);
      for (const cp of j.configurePresets || []) {
        const dir = typeof cp.binaryDir === "string" ? cp.binaryDir.replace("${sourceDir}", root).replace("${presetName}", cp.name) : null;
        if (dir && path.resolve(dir).startsWith(path.resolve(root) + path.sep)) { fs.rmSync(path.join(dir, "CMakeCache.txt"), { force: true }); fs.rmSync(path.join(dir, "CMakeFiles"), { recursive: true, force: true }); }
      }
    }
    return { fixed, generator: envCheck.detectGenerator({ pathVar: envCheck.pathOf(childEnv()) }) };
  });

  H("keys:set", (map) => { if (map && typeof map === "object") { currentKeys = map; buildMenu(); } return true; });
  H("win:theme", (t) => { nativeTheme.themeSource = t === "light" ? "light" : "dark"; return true; });
  H("win:fullscreen", () => { if (win) win.setFullScreen(!win.isFullScreen()); return true; });
  H("win:devtools", () => { if (win) win.webContents.toggleDevTools(); return true; });
  H("shell:open", (p) => shell.openPath(p));
  H("shell:reveal", (p) => { shell.showItemInFolder(p); return true; });
}

// ---------- menu e finestra ----------
let currentKeys = keymapLib.effective({});
function buildMenu() {
  const send = (id) => () => sendWin("menu:cmd", id);
  const item = (label, id) => {
    label = tr(label);
    const k = (currentKeys[id] || [])[0];
    const acc = k ? keymapLib.toAccelerator(k) : null;
    if (acc) return { label, click: send(id), accelerator: acc, registerAccelerator: false };
    return { label: k ? `${label}  (${k.replace(/ /g, ", ")})` : label, click: send(id) };
  };
  const sep = { type: "separator" };
  const t = [
    { label: "&File", submenu: [item("Nuovo file", "file.new"), item("Apri file...", "file.open"), item("Apri cartella...", "folder.open"), sep, item("Salva", "file.save"), item("Salva con nome...", "file.saveAs"), item("Salva tutto", "file.saveAll"), sep, item("Codifica del file…", "enc.menu"), sep, item("Chiudi scheda", "tab.close"), sep, item("Preferenze…", "prefs.open"), sep, item("Esci", "app.quit")] },
    { label: "&Modifica", submenu: [{ role: "undo", label: "Annulla" }, { role: "redo", label: "Ripeti" }, sep, { role: "cut", label: "Taglia" }, { role: "copy", label: "Copia" }, { role: "paste", label: "Incolla" }, sep,
      item("Trova nel file", "edit.find"), item("Sostituisci nel file", "edit.replace"), item("Trova nei file", "search.inFiles"), item("Vai alla riga…", "edit.gotoLine"), item("Vai alla parentesi corrispondente", "edit.gotoBracket"), sep,
      item("Duplica riga", "edit.duplicate"), item("Elimina riga", "edit.deleteLine"), item("Taglia riga", "edit.cutLine"), item("Sposta riga su", "edit.moveUp"), item("Sposta riga giù", "edit.moveDown"), item("Inserisci riga sopra", "edit.lineAbove"), item("Inserisci riga sotto", "edit.lineBelow"), item("Unisci righe", "edit.joinLines"), item("Ordina righe", "edit.sortLines"), sep,
      item("Commenta selezione", "edit.comment"), item("Decommenta selezione", "edit.uncomment"), item("Commenta/decommenta", "edit.toggleComment"), item("MAIUSCOLO", "edit.upper"), item("minuscolo", "edit.lower"), item("Formatta documento", "edit.format"), sep,
      item("Aggiungi occorrenza successiva", "edit.selectNext"), item("Seleziona tutte le occorrenze", "edit.selectAll"), item("Selezione a blocco: giù", "edit.boxDown"), sep,
      item("Comprimi tutto", "edit.foldAll"), item("Espandi tutto", "edit.unfoldAll"), item("Comprimi/espandi blocco", "edit.toggleFold")] },
    { label: "&Vai", submenu: [item("Apri rapido (file)", "quickopen"), item("Palette comandi", "palette"), sep, item("Vai alla definizione", "edit.definition"), item("Trova riferimenti", "edit.references"), item("Rinomina simbolo", "edit.rename"), sep, item("Segnalibro: aggiungi/rimuovi", "bm.toggle"), item("Segnalibro successivo", "bm.next"), item("Segnalibro precedente", "bm.prev"), item("Rimuovi tutti i segnalibri", "bm.clear"), item("Elenco segnalibri…", "bm.list")] },
    { label: "&Visualizza", submenu: [item("Barra laterale", "sidebar.toggle"), item("Pannello inferiore", "panel.toggle"), item("Problemi", "panel.problems"), item("Output", "panel.output"), item("Estensioni", "ext.open"), sep, item("Tema chiaro/scuro", "theme.toggle"), item("A capo automatico", "wrap.toggle"), item("Mostra spazi e tabulazioni", "view.whitespace"), item("Minimappa", "view.minimap"), item("Ingrandisci testo", "zoom.in"), item("Riduci testo", "zoom.out"), item("Dimensione predefinita", "zoom.reset"), sep, item("Schermo intero", "view.fullscreen"), item("Strumenti sviluppatore", "view.devtools")] },
    { label: "&Progetto", submenu: [
      { label: "Nuovo progetto", submenu: [item("Firmware / host (x86, x64)…", "fw.new"), item("STM32…", "mcu.newStm32"), item("PIC Microchip (CMake)…", "mcu.newPic"), item("PIC Microchip (MPLAB X nativo)…", "mcu.newMplabX")] },
      { label: "Importa", submenu: [item("Workspace Vitis…", "hw.import"), item("Progetto STM32CubeIDE…", "cube.import"), item("Progetto MPLAB X (PIC)…", "mcu.importPic"), item("File XSA…", "xsa.open")] },
      item("Banco di lavoro AMD (Zynq-7000, ZynqMP, MicroBlaze)…", "zynq.open"), sep,
      item("Tipo di progetto e toolchain…", "proj.info"),
      item("Chiudi progetto", "proj.close"),
      { label: "Toolchain", submenu: [item("Seleziona toolchain…", "tc.select"), item("Aggiungi da file di script…", "tc.add"), item("Informazioni", "tc.info"), item("Rimuovi profilo…", "tc.remove")] },
      { label: "Analisi", submenu: [item("cppcheck (statica)", "analysis.cppcheck"), item("Valgrind (dinamica)", "analysis.valgrind"), item("Sanitizer ASan/UBSan/TSan", "analysis.sanitizer"), item("Copertura del codice", "analysis.coverage")] },
      sep, item("Editor grafico Device Tree / Kconfig", "view.toggleForm"), item("Imposta Kconfig radice…", "settings.kconfig")] },
    { label: "&Compila", submenu: [item("Opzioni di compilazione…", "build.options"), item("Configura (CMake)", "cmake.configure"), item("Compila", "cmake.build"), item("Esegui test", "cmake.test"), item("Pannello test (CTest)", "tests.show"), item("Esegui i test con copertura", "cov.run"), item("Analizza uso memoria (FLASH/RAM)", "mem.analyze"), item("Interrompi compilazione/attività", "cmake.stop"), sep, item("Compila componente Vitis…", "vitis.build"), sep, item("Compila e programma il dispositivo", "hw.flash"), item("Programma dispositivo…", "hw.program"), item("Bit di configurazione PIC…", "pic.config"), item("Configuratore pin GPIO (STM32)…", "pins.config"), item("Configuratore clock (STM32 F1/F4)…", "clock.config")] },
    { label: "&Debug", submenu: [item("Avvia / continua", "debug.start"), item("Configurazioni di debug…", "debug.configure"), item("Collega a processo…", "debug.attach"), item("Ferma", "debug.stop"), item("Riavvia", "debug.restart"), item("Pausa", "debug.pause"), sep, item("Passo successivo", "debug.over"), item("Entra nella funzione", "debug.into"), item("Esci dalla funzione", "debug.out"), item("Esegui fino al cursore", "debug.runToCursor"), item("Istruzione macchina successiva", "debug.nexti"), sep, item("Imposta/rimuovi breakpoint", "debug.toggleBp"), item("Condizione del breakpoint…", "debug.bpCondition"), item("Rimuovi tutti i breakpoint", "debug.clearBps"), sep, item("Aggiungi espressione da osservare…", "debug.watch"), item("Osservazione in tempo reale…", "debug.live"), item("Disassemblato", "debug.disasm"), item("Impostazioni di debug…", "debug.settings")] },
    { label: "&Strumenti", submenu: [item("Verifica ambiente di sviluppo…", "env.doctor"), item("Percorsi degli strumenti (AMD, Microchip, STM32)…", "tools.detect"), sep, item("Rilancia clangd", "lsp.restart"), item("Percorso di clangd…", "settings.clangd"), sep, item("Scorciatoie da tastiera…", "keys.show")] },
    { label: "&Git", submenu: [item("Controllo sorgenti", "git.open"), item("Clona repository…", "git.clone"), item("Inizializza repository", "git.init"), sep, item("Aggiorna stato", "git.refresh"), item("Crea commit…", "git.commit"), item("Scarica (fetch)", "git.fetch"), item("Scarica e unisci (pull)", "git.pull"), item("Invia (push)", "git.push"), sep, item("Cambia branch…", "git.branch"), item("Nuovo branch…", "git.newBranch"), sep, item("Accantona (stash)", "git.stash"), item("Ripristina stash", "git.stashPop")] },
    { label: "&AI", submenu: [item("Assistente AI", "ai.open"), item("Spiega la selezione", "ai.explain"), item("Correggi la selezione", "ai.fix"), item("Nuova chat", "ai.new")] },
    { label: "&Aiuto", submenu: [item("Riavvia extension host", "exthost.restart"), item("Registro extension host", "exthost.log"), sep, item("Informazioni", "about")] },
  ];
  const yoCap = yoctoLib.bitbakeCapability({ platform: process.platform, wsl: wslInfo() });
  t.splice(t.length - 1, 0, { label: "&Yocto", submenu: [
    item("Build dell'immagine", "yocto.buildImage"), item("Bitbake personalizzato…", "yocto.build"), item("Interrompi bitbake", "yocto.stop"), sep,
    item("Editor immagine (local.conf)", "yocto.openLocalConf"), item("Editor layer (bblayers.conf)", "yocto.openBblayers"), sep,
    item("Nuova ricetta…", "yocto.newRecipe"), item("Nuovo bbappend…", "yocto.newBbappend"), item("Aggiorna layer e ricette", "yocto.refresh"), sep,
    { label: yoCap.canRun ? (yoCap.mode === "wsl" ? `bitbake via WSL${yoCap.distro ? " (" + yoCap.distro + ")" : ""}` : "bitbake nativo") : "bitbake non disponibile (serve Linux o WSL)", enabled: false },
  ] });
  if (process.platform === "darwin") t.unshift({ role: "appMenu" });
  const T = (l) => { const r = tr(l); if (r !== l) return r; const a = l.startsWith("&") ? "&" : ""; return a + tr(l.replace(/^&/, "")); };
  const trMenu = (arr) => arr.forEach((m) => { if (m.label && !m.click) m.label = T(m.label); if (m.submenu) trMenu(m.submenu); });
  trMenu(t);
  Menu.setApplicationMenu(Menu.buildFromTemplate(t));
}

let splash = null, splashAt = 0, mainShown = false;
function showMain() { if (mainShown) return; mainShown = true; if (win && !win.isDestroyed()) win.show(); if (splash && !splash.isDestroyed()) splash.close(); splash = null; }
function createWindow() {
  const wantSplash = settings.showSplash !== false && !process.argv.some((a) => a.startsWith("--self-test")) && !process.env.CANNIDE_NOSPLASH;
  if (wantSplash) {
    splash = new BrowserWindow({ width: 460, height: 280, frame: false, resizable: false, movable: true, alwaysOnTop: true, skipTaskbar: true, center: true, show: false, backgroundColor: "#1e1e1e", icon: path.join(__dirname, "build", process.platform === "win32" ? "icon.ico" : "icon.png"), webPreferences: { sandbox: true, contextIsolation: true } });
    splash.once("ready-to-show", () => { if (splash && !splash.isDestroyed()) { splash.show(); splashAt = Date.now(); } });
    splash.loadFile(path.join(__dirname, "src", "renderer", "splash.html"), { query: { v: app.getVersion(), lang: i18n.getLang() } }).catch(() => { splash = null; });
    setTimeout(showMain, 20000); // rete di sicurezza: la finestra principale compare comunque
  }
  win = new BrowserWindow({ icon: path.join(__dirname, "build", process.platform === "win32" ? "icon.ico" : "icon.png"), width: 1440, height: 900, minWidth: 800, minHeight: 500, title: "CannIDE", backgroundColor: "#1e2227", show: false, webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false } });
  if (!splash) win.once("ready-to-show", () => win.show());
  win.on("close", (e) => { if (!forceClose) { e.preventDefault(); sendWin("app:before-close", true); } });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, "src", "renderer", "index.html"));
}

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) app.quit();
else {
  app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(async () => {
    cleanTempDirs();
    loadSettings();
    registerIpc();
    buildMenu();
    const active = (settings.toolchains || []).find((p) => p.name === settings.activeToolchain);
    if (active) activateProfile(active).catch(() => {});
    createWindow();
    if (!app.isPackaged && process.argv.some((a) => a.startsWith("--self-test"))) require(process.env.CANNIDE_SELFTEST || "./dev/selftest/selftest")(win, { app, settings });
  });
  app.on("window-all-closed", () => { if (lsp) lsp.client.kill(); dbg.stop(); if (yo.bb && yo.bb.proc) killTree(yo.bb.proc); app.quit(); });
}

module.exports = { readFileInfo, searchFiles, findCompileDb };
