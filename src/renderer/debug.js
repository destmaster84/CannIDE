// Debugger: configurazione di avvio, breakpoint, controlli di esecuzione, pannelli stack/variabili/espressioni/registri/memoria.
import { registerPanel, applyDock, registerDockCommands, revealPanel } from "./dock.js";
import { initPlot, plotFeed, plotAdd, plotRemove, plotHas, numericLeaves, plotRedraw } from "./plot.js";
import { h, clear, toast, modal, promptDialog, choiceDialog, formDialog, contextMenu } from "./ui.js";
import { S, api, on, emit, registerCommand, runCommand, saveSettings, getDebugConfig, setDebugConfig } from "./state.js";
import probesLib from "../../lib/probes.js";
import faultsLib from "../../lib/faults.js";
import dbgDefaults from "../../lib/dbgdefaults.js";
import { buildContext } from "./buildctx.js";
import { initPeriph, refreshPeriph } from "./periph.js";
import { initRtos, refreshRtos } from "./rtos.js";
import { setBps, setExec, bpLines } from "./debugcm.js";
import { flags } from "./facets.js";
import { dbgConsole, showPanel, runTask } from "./panels.js";
import { setInline, inlineFor } from "./editorx.js";
import valfmt from "../../lib/valfmt.js";
import { basename, joinPath, relPath, samePath } from "./util.mjs";

export const D = { dataWatches: [], active: false, state: "idle", config: null, frames: [], sel: 0, watches: [], expanded: new Set(), exec: null, bps: new Map(), regsPrev: new Map(), rid: 0, fmt: { vars: "natural", watch: "natural" }, watchFmt: {}, pathFmt: {}, varFmt: {}, live: null, dis: null };
let side, bar, secs = {};

const FORMATS = valfmt.FORMATS;
const fmtSelect = (value, onChange, title = "Formato dei valori") => h("select", { class: "mini-sel", title, on: { change: (e) => onChange(e.target.value) } }, ...FORMATS.map(([v, l]) => h("option", { value: v, text: l, selected: v === value })));

// ============ breakpoint ============
const keyRoot = () => S.root || "";
export function loadBps() {
  D.bps.clear();
  const saved = (S.settings.breakpoints || {})[keyRoot()] || [];
  for (const b of saved) { if (!D.bps.has(b.file)) D.bps.set(b.file, new Map()); D.bps.get(b.file).set(b.line, { verified: true, cond: b.cond || "", ignore: b.ignore || 0, log: b.log || "" }); }
  for (const t of S.tabs) syncTab(t);
  renderBps();
}
const persistBps = () => {
  const all = {}; Object.assign(all, S.settings.breakpoints || {});
  all[keyRoot()] = [...D.bps].flatMap(([file, m]) => [...m].map(([line, v]) => ({ file, line, cond: v.cond, ignore: v.ignore || 0, log: v.log || "" })));
  saveSettings({ breakpoints: all });
};
const findBpFile = (file) => { for (const k of D.bps.keys()) if (samePath(k, file)) return k; return null; };

export function syncTab(tab) {
  if (!tab || tab.kind !== "file" || !tab.path) return;
  const k = findBpFile(tab.path);
  const lines = k ? [...D.bps.get(k)].map(([line, v]) => ({ line, verified: v.verified })) : [];
  const exec = D.exec && D.state === "stopped" && samePath(tab.path, D.exec.file) ? D.exec.line : 0;
  S.fn.dispatchToTab(tab, { effects: [setBps.of(lines), setExec.of(exec)] });
}
/** Dopo modifiche al testo i marcatori si spostano: riallinea la mappa dei breakpoint. */
export function adoptMarkerLines(tab, state) {
  const k = findBpFile(tab.path) || tab.path;
  const lines = bpLines(state);
  const cur = D.bps.get(k);
  if (!cur && !lines.length) return;
  const next = new Map(lines.map((l) => [l.line, { verified: l.verified, cond: "" }]));
  if (cur) for (const [line, v] of next) if (cur.has(line)) { v.cond = cur.get(line).cond; v.ignore = cur.get(line).ignore || 0; }
  const same = cur && cur.size === next.size && [...next.keys()].every((l) => cur.has(l));
  if (same) return;
  if (next.size) D.bps.set(k, next); else D.bps.delete(k);
  persistBps(); renderBps();
}

export async function toggleBp(file, line) {
  const k = findBpFile(file) || file;
  const m = D.bps.get(k) || new Map();
  const on_ = !m.has(line);
  if (on_) m.set(line, { verified: true, cond: "" }); else m.delete(line);
  if (m.size) D.bps.set(k, m); else D.bps.delete(k);
  for (const t of S.tabs) if (t.path && samePath(t.path, file)) syncTab(t);
  persistBps(); renderBps();
  if (D.active) {
    const r = await api.invoke("dbg:bp", { file: k, line, on: on_ });
    if (r && r.error) toast("Breakpoint: " + r.error, "error");
    else if (on_ && r && r.verified === false) { m.get(line).verified = false; for (const t of S.tabs) if (t.path && samePath(t.path, file)) syncTab(t); }
  }
}
function clearBps() { D.bps.clear(); for (const t of S.tabs) syncTab(t); persistBps(); renderBps(); if (D.active) toast("I breakpoint già inseriti nella sessione restano fino al riavvio", "info"); }

// ============ configurazione di avvio ============
async function guessProgram() {
  if (!S.root) return "";
  const exe = process_platform_exe();
  for (const d of [S.settings.preset, "debug"].filter(Boolean)) { const p = joinPath(S.root, "build", d, basename(S.root) + exe); const st = await api.invoke("fs:stat", p); if (st && !st.error) return p; }
  return "";
}
// F5 senza domande: ELF del target CMake attivo + probe adatto al tipo di progetto. Il dialogo si apre solo se manca qualcosa.
async function autoConfig() {
  if (!S.root || !S.project) return null;
  const { name, buildDir, names, tools } = await buildContext();
  const fam = S.project.family || "";
  const d = dbgDefaults.defaultConfig({ family: fam === "host" || fam === "native" ? "host" : fam, name, device: S.project.device || "", programmer: S.project.programmer || "", platform: S.info.platform, buildDir, buildFiles: names, tools });
  if (d && d.config && d.config.type === "native" && !d.config.program) { const g = await guessProgram(); if (g) { d.config.program = g; d.missing = d.missing.filter((m) => m.key !== "program"); } }
  return d;
}
const process_platform_exe = () => (S.info.platform === "win32" ? ".exe" : "");

async function launchDialog(seed = null) {
  const last = getDebugConfig() || (seed && seed.config) || { type: "native", args: "", stopAtMain: false, remoteKind: "remote", openocd: { configs: [], port: 3333, load: true, reset: true } };
  const guess = last.program || (await guessProgram());
  return new Promise((resolve) => {
    const F = {};
    const inp = (key, label, val, hint) => { F[key] = h("input", { value: val ?? "", placeholder: hint || "", spellcheck: false }); return h("label", {}, h("span", { text: label }), F[key]); };
    const chk = (key, label, val) => { F[key] = h("input", { type: "checkbox", checked: !!val }); return h("label", { class: "chk" }, F[key], h("span", { text: label })); };
    // Per i microcontrollori si usano solo i debugger nativi del produttore (ST-LINK per STM32, MDB per PIC):
    // OpenOCD non compare ne fra i probe ne come tipo di debug scritto a mano.
    const mcuFamily = ["arm-none-eabi", "xc8", "xc16", "xc32", "xc-dsc"].includes((S.project && S.project.family) || "");
    F.type = h("select", {}, ...[["native", "Programma locale (gdb)"], ["gdbserver", "Target remoto (gdbserver / QEMU / altro)"], ["probe", "Probe di debug / server gdb (ST-Link, J-Link, Digilent HS3, CMSIS-DAP, pyOCD, Black Magic, Ethernet…)"], ...(mcuFamily ? [] : [["openocd", "OpenOCD con file di configurazione scritti a mano"]])].map(([v, l]) => h("option", { value: v, text: l, selected: v === (last.probe ? "probe" : last.type) })));
    const pick = h("button", { text: "Sfoglia…", on: { click: async () => { const f = await api.invoke("dlg:pickFile", { title: "Eseguibile / ELF con simboli di debug" }); if (f) F.program.value = f; } } });
    const o = last.openocd || {};
    const groups = {
      native: h("div", {}, inp("args", "Argomenti del programma", last.args), chk("stopMain", "Fermati all'inizio di main", last.stopAtMain)),
      gdbserver: h("div", {}, inp("target", "Indirizzo del target (host:porta)", last.target, "es. 192.168.1.10:1234"), h("label", {}, h("span", { text: "Tipo di connessione" }), (F.rkind = h("select", {}, ...["remote", "extended-remote"].map((v) => h("option", { value: v, text: v, selected: v === (last.remoteKind || "remote") })))))),
      openocd: h("div", {}, inp("oocd", "Eseguibile OpenOCD (vuoto = nel PATH)", o.path), inp("ocfg", "File di configurazione (separati da spazio)", (o.configs || []).join(" "), "es. interface/stlink.cfg target/stm32f4x.cfg"), inp("oport", "Porta GDB", o.port || 3333), chk("oload", "Carica (flash) il programma sul target prima di avviare", o.load !== false), chk("oreset", "Esegui «reset halt» all'avvio", o.reset !== false), chk("ostop", "Fermati all'inizio di main", last.stopAtMain)),
    };
    // gruppo "probe": scelta del probe e dei suoi parametri.
    // Per i microcontrollori si usano solo i debugger nativi del produttore (ST-LINK per STM32, MDB per PIC):
    // OpenOCD non compare fra le scelte e nemmeno il tipo "openocd" scritto a mano.
    const pr0 = last.probe && probesLib.byId(last.probe.id) ? last.probe : { id: mcuFamily ? "stlink-gdbserver" : "stlink", params: {} };
    const probeGroups = ["OpenOCD", "Server del produttore", "Microchip MDB", "Remoto"].filter((g) => !(mcuFamily && g === "OpenOCD"));
    F.probe = h("select", {}, ...probeGroups.flatMap((g) => [h("optgroup", { label: g }, ...probesLib.PROBES.filter((x) => x.group === g).map((x) => h("option", { value: x.id, text: x.label, selected: x.id === pr0.id })))]));
    const pfields = h("div", {}); const PF = {};
    const drawProbe = () => {
      clear(pfields); for (const k of Object.keys(PF)) delete PF[k];
      const pr = probesLib.byId(F.probe.value); const vals = { ...probesLib.defaults(pr.id), ...(pr.id === pr0.id ? pr0.params : {}) };
      for (const f of pr.fields) {
        const v = vals[f.key];
        let el;
        if (f.check) { el = h("input", { type: "checkbox", checked: v === true || v === "true" }); PF[f.key] = el; pfields.append(h("label", { class: "chk" }, el, h("span", { text: f.label }))); continue; }
        if (f.select) el = h("select", {}, ...f.select.map((o) => h("option", { value: o, text: o, selected: o === v })));
        else if (f.area) el = h("textarea", { rows: 2, spellcheck: false, class: "mono" }, v ?? "");
        else el = h("input", { value: v ?? "", placeholder: f.hint || "", spellcheck: false });
        PF[f.key] = el; pfields.append(h("label", {}, h("span", { text: f.label }), el));
      }
    };
    F.probe.addEventListener("change", drawProbe); drawProbe();
    groups.probe = h("div", {}, h("label", {}, h("span", { text: "Probe / server" }), F.probe), pfields, chk("pstop", "Fermati all'inizio di main", last.stopAtMain), h("div", { class: "form-info small", text: "Il server (OpenOCD, JLinkGDBServer, st-util, pyOCD) viene avviato da CannIDE e chiuso con la sessione; per i target remoti serve solo l'indirizzo. Servono driver e strumento installati (vedi Strumenti → Rileva strumenti)." }));
    const probeParams = () => { const o = {}; for (const [k, el] of Object.entries(PF)) o[k] = el.type === "checkbox" ? el.checked : el.value; return o; };
    const sync = () => { for (const [k, g] of Object.entries(groups)) g.style.display = F.type.value === k ? "" : "none"; };
    F.type.addEventListener("change", sync);
    F.program = h("input", { value: guess, spellcheck: false, placeholder: "percorso dell'eseguibile (ELF)" });
    F.cwd = h("input", { value: last.cwd || "", spellcheck: false, placeholder: "(predefinita: cartella del progetto)" });
    F.gdb = h("input", { value: last.gdbPath || "", spellcheck: false, placeholder: "(predefinito: gdb della toolchain attiva o «gdb»)" });
    const body = h("div", { class: "form" }, ...(seed && seed.missing && seed.missing.length ? [h("div", { class: "form-info small warn-note", text: "Per avviare con un solo F5 mancano:\n" + seed.missing.map((m) => "• " + m.text).join("\n") })] : []), h("label", {}, h("span", { text: "Tipo di debug" }), F.type), h("label", {}, h("span", { text: "Programma (ELF)" }), h("div", { class: "row" }, F.program, pick)), groups.native, groups.gdbserver, groups.probe, groups.openocd, h("label", {}, h("span", { text: "Cartella di lavoro" }), F.cwd), h("label", {}, h("span", { text: "Eseguibile gdb" }), F.gdb), h("div", { class: "form-err", id: "dbg-err" }));
    sync();
    const m = modal({ title: "Avvia debug", body, width: 640, buttons: [{ label: "Annulla", onClick: (c) => c(null) }, { label: "Avvia", primary: true, onClick: (c) => {
      if (!F.program.value.trim() && F.type.value !== "gdbserver" && !(F.type.value === "probe" && F.probe.value === "mdb")) { body.querySelector("#dbg-err").textContent = "Indica il programma da eseguire."; return; }
      const type = F.type.value;
      const cfg = { printElements: last.printElements, env: last.env, substitutePaths: last.substitutePaths, initCommands: last.initCommands, type, program: F.program.value.trim(), args: F.args.value, cwd: F.cwd.value.trim() || undefined, gdbPath: F.gdb.value.trim() || undefined, stopAtMain: type === "native" ? F.stopMain.checked : type === "openocd" ? F.ostop.checked : false, target: F.target.value.trim(), remoteKind: F.rkind.value,
        openocd: { path: F.oocd.value.trim() || undefined, configs: F.ocfg.value.split(/\s+/).filter(Boolean), port: Number(F.oport.value) || 3333, load: F.oload.checked, reset: F.oreset.checked } };
      if (type === "gdbserver" && !/^[^\s:]*:\d+$/.test(cfg.target)) { body.querySelector("#dbg-err").textContent = "Indirizzo non valido (host:porta)."; return; }
      if (type === "openocd" && !cfg.openocd.configs.length) { body.querySelector("#dbg-err").textContent = "Indica almeno un file di configurazione OpenOCD."; return; }
      if (type === "probe") {
        try { Object.assign(cfg, probesLib.buildConfig(F.probe.value, probeParams(), { platform: S.info.platform })); } catch (e) { body.querySelector("#dbg-err").textContent = e.message; return; }
        cfg.stopAtMain = F.pstop.checked;
      }
      c(cfg);
    } }], onClose: resolve });
  });
}

// ============ avvio e controllo ============
function noSymbolsText(d) {
  const pr = S.settings.preset || "";
  if (d && d.pdb) return `Il programma è stato compilato con Visual Studio (MSVC): i suoi simboli sono nel file «${d.pdb}», che gdb non sa leggere (gdb vede ${d.sources} file di libreria e nessun tuo sorgente).\n\nPer usare questo debugger compila con GCC o Clang (MinGW):\n1) installa un compilatore MinGW, ad esempio: winget install BrechtSanders.WinLibs.POSIX.UCRT (poi riavvia l'IDE);\n2) comando «CMake: scegli il generatore» → Ninja o MinGW Makefiles;\n3) elimina la cartella build del progetto e riesegui «Configura» e «Compila» con il preset «debug»;\n4) riavvia il debug.\n\nIn alternativa, per i programmi MSVC usa il debugger di Visual Studio.`;
  return `Nel programma non ci sono simboli di debug dei tuoi sorgenti (gdb vede ${d ? d.sources : 0} file, nessuno del progetto): i breakpoint non possono funzionare.\n\nCause tipiche:\n• è stato compilato senza l'opzione -g: usa il preset «debug» (adesso è selezionato «${pr || "nessuno"}») e ricompila;\n• l'eseguibile non è quello appena compilato (controlla il percorso del programma nella configurazione di debug);\n• è stato compilato con un compilatore che non produce simboli DWARF per gdb.\n\nPuoi avviarlo comunque, ma si fermerà solo con segnali o crash.`;
}

// Famiglie AMD: il debug passa dal banco di lavoro (xsdb + hw_server), non dal dialogo generico.
const AMD_FAMILIES = ["vitis", "zynq", "aarch64-none-elf", "armr5-none-eabi", "microblaze"];
const isAmdProject = () => !!(S.project && AMD_FAMILIES.includes(S.project.family));

export async function startDebug({ reconfigure = false, fromWorkbench = false } = {}) {
  if (D.active) return;
  if (!S.root) return toast("Apri prima una cartella di progetto", "warn");
  // Progetto AMD: stesso percorso del pulsante Debug del banco di lavoro AMD.
  // fromWorkbench evita il rimbalzo banco → debug.start → banco (ciclo infinito di finestre).
  if (isAmdProject() && !reconfigure && !fromWorkbench) return runCommand("zynq.debug");
  let cfg = getDebugConfig(), seed = null;
  if (!cfg && !reconfigure) {
    seed = await autoConfig().catch(() => null);
    if (seed && seed.config && !seed.missing.length) { cfg = seed.config; await setDebugConfig(cfg); toast("Debug avviato con la configurazione del progetto (modificabile da «Debug: configurazioni di debug…»)", "info", 6000); }
  }
  if (!cfg || reconfigure) { cfg = await launchDialog(reconfigure ? null : seed); if (!cfg) return; await setDebugConfig(cfg); }
  await S.fn.saveAll();
  dbgConsole.clear(); showPanel("debug");
  D.config = cfg;
  const bps = [...D.bps].flatMap(([file, m]) => [...m].map(([line, v]) => ({ file, line, cond: v.cond, log: v.log })));
  D.active = true; D.state = "running"; updateBar();
  let r = await api.invoke("dbg:start", { config: cfg, breakpoints: bps, cwd: S.root, root: S.root });
  if (r && r.code === "NO_SYMBOLS") {
    D.active = false; D.state = "idle"; updateBar();
    const go = await choiceDialog("Debug: simboli di debug mancanti", noSymbolsText(r.detail), ["Avvia comunque", "Annulla"]);
    if (go !== 0) { dbgConsole.append("Avvio annullato: il programma non ha simboli di debug leggibili da gdb.\n", "err"); return; }
    D.active = true; D.state = "running"; updateBar();
    r = await api.invoke("dbg:start", { config: { ...cfg, ignoreNoSymbols: true }, breakpoints: bps, cwd: S.root, root: S.root });
  }
  if (r && r.error) { D.active = false; D.state = "idle"; updateBar(); dbgConsole.append("Errore: " + r.error + "\n", "err"); toast("Avvio del debug non riuscito: " + r.error.split("\n").join(" — ").slice(0, 300), "error", 12000); }
}
// ============ analisi dei fault (Cortex-M) ============
async function analyzeFault(auto) {
  if (!D.active || D.state !== "stopped") { if (!auto) toast("Il programma deve essere fermo (in pausa o su un breakpoint)", "warn"); return; }
  const r = await api.invoke("dbg:fault");
  if (!r || r.error) { if (!auto) toast("Analisi del fault non riuscita: " + ((r && r.error) || "nessuna risposta"), "error", 8000); return; }
  showPanel("debug");
  dbgConsole.append(r.text.replace(/^HardFault\/fault analizzato/, "Fault analizzato") + "\n", "err");
  if (!r.items.length) return;
  const loc = r.loc;
  if (loc && loc.file && loc.line) {
    const file = /^([A-Za-z]:)?[\\/]/.test(loc.file) ? loc.file : joinPath(S.root, loc.file);
    toast(`${r.summary} — ${basename(file)}:${loc.line}`, "error", 12000);
    await S.fn.openAt(file, loc.line, 1);
  } else toast(r.summary, "error", 12000);
}
const ctl = async (action) => { if (!D.active) return; if (action !== "pause" && D.state !== "stopped") return; const r = await api.invoke("dbg:ctl", { action }); if (r && r.error) toast(r.error, "error"); };
async function stopDebug() { if (D.active) await api.invoke("dbg:ctl", { action: "stop" }); }
async function restartDebug() { if (!D.active) return startDebug(); await stopDebug(); await new Promise((r) => setTimeout(r, 400)); await startDebug(); }
const continueOrStart = () => (D.active ? ctl("continue") : startDebug());

// ============ eventi ============
function setExecLine() { for (const t of S.tabs) syncTab(t); }
async function onEvent(e) {
  switch (e.type) {
    case "started": D.active = true; D.state = "running"; restoreLive(); dbgConsole.append(`— sessione avviata (${e.config}) —\n`, "sys"); updateBar(); S.fn.showSide("debug"); break;
    case "running": D.state = "running"; flags.debugStopped = false; D.exec = null; clearInline(); setExecLine(); updateBar(); renderAll(true); break;
    case "stopped": {
      D.state = "stopped"; flags.debugStopped = true; D.exec = e.frame && e.frame.file ? e.frame : null; D.sel = 0; updateBar();
      if (D.exec) { await S.fn.openAt(D.exec.file, D.exec.line, 1); }
      setExecLine();
      if (e.reason === "signal-received") toast(`Segnale ${e.signal || ""} ricevuto`, "error");
      dbgConsole.append(`— fermato: ${e.reason || "interrotto"}${e.frame && e.frame.func ? " in " + e.frame.func : ""}${e.frame && e.frame.line ? ":" + e.frame.line : ""} —\n`, "sys");
      refreshAll();
      if (e.frame && faultsLib.isFaultFunction(e.frame.func) && e.reason !== "end-stepping-range") analyzeFault(true);
      break;
    }
    case "exited": toast(`Programma terminato (codice ${e.code})`, e.code === 0 ? "info" : "warn"); dbgConsole.append(`— programma terminato, codice ${e.code} —\n`, "sys"); break;
    case "ended": D.dataWatches = []; D.active = false; D.state = "idle"; D.live = null; clearInline(); flags.debugStopped = false; D.exec = null; D.frames = []; setExecLine(); updateBar(); renderAll(true); dbgConsole.append("— sessione terminata —\n", "sys"); break;
    case "bpstate": {
      let bad = 0;
      for (const s of e.list) { const k = findBpFile(s.file); const m = k && D.bps.get(k); if (m && m.has(s.line)) { m.get(s.line).verified = s.verified; if (!s.verified) bad++; } }
      for (const t of S.tabs) syncTab(t); renderBps();
      if (bad) toast(`${bad} breakpoint non risolti: il programma è compilato con simboli di debug (-g, preset «debug»)? Se è stato compilato con Visual Studio (MSVC), gdb non può usarlo: serve GCC/Clang (MinGW).`, "warn", 12000);
      break;
    }
    case "live": D.live = e; plotFeed(e); renderLive(); break;
    case "live-tick": plotFeed(e); break; // solo grafico: nessuna variazione da ridisegnare nell'albero
    case "console": dbgConsole.append(e.text, e.stream); break;
    case "error": toast(e.message, "error"); dbgConsole.append(e.message + "\n", "err"); break;
    default: break;
  }
}

// ============ valori in linea nell'editor ============
function clearInline() { for (const t of S.tabs) if (t.kind === "file") S.fn.dispatchToTab(t, { effects: setInline.of([]) }); }
function showInline() {
  clearInline();
  if (S.settings.inlineValues === false || !isStopped() || !D.exec || !D.exec.file) return;
  const tab = S.tabs.find((t) => t.kind === "file" && t.path && samePath(t.path, D.exec.file)); if (!tab) return;
  const doc = tab.id === S.activeId ? S.fn.getView().state.doc : tab.state.doc;
  const vars = [...(D.locals || []), ...(D.watchNodes || [])];
  const list = inlineFor(doc.toString(), D.exec.line, vars);
  if (list.length) S.fn.dispatchToTab(tab, { effects: setInline.of(list) });
}

// ============ pannelli ============
const isStopped = () => D.active && D.state === "stopped";

async function refreshAll() {
  const id = ++D.rid;
  if (!isStopped()) return renderAll(true);
  const frames = await api.invoke("dbg:frames");
  if (id !== D.rid) return;
  D.frames = Array.isArray(frames) ? frames : [];
  renderStack();
  await refreshVars(id);
}
async function refreshVars(id) {
  const locals = await api.invoke("dbg:locals", { fmt: D.fmt.vars, fmts: D.varFmt });
  if (id !== D.rid) return;
  D.locals = Array.isArray(locals) ? locals : [];
  await restore(D.locals, "L", id);
  renderVars();
  if (D.watches.length) { const w = await api.invoke("dbg:watches", { exprs: D.watches.map((x) => ({ expr: x, fmt: D.watchFmt[x] || D.fmt.watch })) }); if (id !== D.rid) return; D.watchNodes = Array.isArray(w) ? w : []; await restore(D.watchNodes, "W", id); } else D.watchNodes = [];
  renderWatch();
  if (secs.regs && secs.regs.open) refreshRegs();
  if (secs.periph && secs.periph.open) refreshPeriph();
  if (secs.rtos && secs.rtos.open) refreshRtos();
  if (secs.dis && secs.dis.open) refreshDis();
  showInline();
}
async function restore(nodes, prefix, id) {
  for (const n of nodes) {
    n.path = prefix + "/" + n.exp;
    if (n.numchild > 0 && D.expanded.has(n.path) && n.name) { const kids = await fetchKids(n); if (id !== D.rid) return; n.children = Array.isArray(kids) ? kids.map((k) => ({ ...k, path: n.path + "/" + k.exp })) : []; await restoreKids(n.children, id); }
  }
}
async function restoreKids(nodes, id) {
  for (const n of nodes) if (n.numchild > 0 && D.expanded.has(n.path)) { const kids = await fetchKids(n); if (id !== D.rid) return; n.children = Array.isArray(kids) ? kids.map((k) => ({ ...k, path: n.path + "/" + k.exp })) : []; await restoreKids(n.children, id); }
}


// Formato per singola riga: ogni variabile locale, espressione osservata o campo annidato può avere il proprio formato (menu tasto destro).
const kidFmts = (parentPath, kids) => null; void kidFmts;
function fmtMapFor(path) { const m = {}, pre = path + "/"; for (const [k, v] of Object.entries(D.pathFmt)) if (k.startsWith(pre) && !k.slice(pre.length).includes("/")) m[k.slice(pre.length)] = v; return Object.keys(m).length ? m : undefined; }
const fetchKids = (n) => api.invoke("dbg:children", { name: n.name, fmt: n.fmt, fmts: fmtMapFor(n.path) });
function nodeFmt(n) { return n.fmt || "natural"; }
function setNodeFmt(n, f) {
  const top = /^[LW]\/[^/]*$/.test(n.path || "");
  if (top && n.path[0] === "W") D.watchFmt[n.exp] = f; else if (top) D.varFmt[n.exp] = f; else D.pathFmt[n.path] = f;
  saveSettings({ watchFmt: D.watchFmt, varFmt: D.varFmt, pathFmt: D.pathFmt }); refreshAll();
}
function resetNodeFmt(n) {
  const top = /^[LW]\/[^/]*$/.test(n.path || "");
  if (top && n.path[0] === "W") delete D.watchFmt[n.exp]; else if (top) delete D.varFmt[n.exp]; else delete D.pathFmt[n.path];
  saveSettings({ watchFmt: D.watchFmt, varFmt: D.varFmt, pathFmt: D.pathFmt }); refreshAll();
}
function hasOwnFmt(n) { const top = /^[LW]\/[^/]*$/.test(n.path || ""); return top ? !!(n.path[0] === "W" ? D.watchFmt[n.exp] : D.varFmt[n.exp]) : !!D.pathFmt[n.path]; }
function rowMenu(e, n, extra) {
  e.preventDefault(); e.stopPropagation();
  const cur = nodeFmt(n);
  const lv = /^LV(\d+)\/[^/]*$/.exec(n.path || ""), lvNested = !lv && /^LV/.test(n.path || "");
  const fmtItems = lvNested ? [] : lv
    ? FORMATS.map(([v, l]) => ({ label: (v === cur ? "● " : "    ") + l, run: async () => { await api.invoke("dbg:live", { op: "format", id: Number(lv[1]), fmt: v }); const it = (D.liveExprs || []).find((x) => x.expr === n.exp); if (it) { it.fmt = v; saveSettings({ liveWatches: D.liveExprs }); } } }))
    : [...FORMATS.map(([v, l]) => ({ label: (v === cur ? "● " : "    ") + l, run: () => setNodeFmt(n, v) })), hasOwnFmt(n) ? "-" : null, hasOwnFmt(n) ? { label: "Ripristina formato predefinito", run: () => resetNodeFmt(n) } : null];
  const leaves = /^LV/.test(n.path || "") ? numericLeaves({ exp: n.key, num: n.num, children: n.children }, n.key) : [];
  const plotItems = !leaves.length ? [] : leaves.length === 1 && leaves[0].key === n.key
    ? ["-", plotHas(n.key) ? { label: "Rimuovi dal grafico", run: () => plotRemove(n.key) } : { label: "Aggiungi al grafico", run: () => { plotAdd(n.key); revealPanel("plot"); } }]
    : ["-", { label: `Aggiungi al grafico i campi numerici (${Math.min(leaves.length, 12)})`, run: () => { for (const l of leaves.slice(0, 12)) plotAdd(l.key); revealPanel("plot"); } }];
  contextMenu(e.clientX, e.clientY, [
    { label: "Copia espressione", run: () => api.copy(String(n.exp)) },
    { label: "Copia valore", run: () => api.copy(String(n.value || "")) },
    { label: "Copia «espressione = valore»", run: () => api.copy(`${n.exp} = ${n.value || ""}`) },
    "-",
    ...fmtItems,
    ...plotItems,
    ...(extra || []),
  ]);
}
function varRows(nodes, depth, out, rerender) {
  for (const n of nodes) {
    const arrow = h("span", { class: "tw", text: n.numchild > 0 ? (D.expanded.has(n.path) ? "▾" : "▸") : "", on: { click: async () => {
      if (n.numchild <= 0) return;
      if (D.expanded.has(n.path)) D.expanded.delete(n.path);
      else { D.expanded.add(n.path); if (!n.children) { const kids = await fetchKids(n); n.children = Array.isArray(kids) ? kids.map((k) => ({ ...k, path: n.path + "/" + k.exp })) : []; } }
      rerender();
    } } });
    const val = h("span", { class: "vval mono" + (n.error ? " err" : ""), text: n.value || (n.numchild > 0 ? "{…}" : ""), title: (n.type || "") + " — doppio clic per modificare", on: { dblclick: async () => {
      if (!n.name || n.numchild > 0) return;
      const v = await promptDialog("Modifica valore", `${n.exp} (${n.type})`, n.value);
      if (v === null) return;
      const r = await api.invoke("dbg:assign", { name: n.name, value: v });
      if (r && r.error) toast(r.error, "error"); else refreshAll();
    } } });
    out.push(h("div", { class: "var-row", dataset: { exp: n.exp || "", value: n.value || "", copy: `${n.exp} = ${n.value || ""}` }, style: { paddingLeft: 6 + depth * 14 + "px" }, on: { contextmenu: (e) => rowMenu(e, n) } }, arrow, h("span", { class: "vexp", text: n.exp }), h("span", { class: "vtype", text: n.type && depth === 0 ? n.type : "" }), val));
    if (D.expanded.has(n.path) && n.children) varRows(n.children, depth + 1, out, rerender);
  }
}
function renderVars() { if (!secs.vars) return; clear(secs.vars.body); secs.vars.body.append(h("div", { class: "fmt-row" }, h("span", { text: "Formato" }), fmtSelect(D.fmt.vars, (v) => { D.fmt.vars = v; saveSettings({ debugFmt: D.fmt }); refreshAll(); }))); if (!isStopped()) return secs.vars.body.append(h("div", { class: "empty-panel", text: "Disponibile quando il programma è fermo" })); const rows = []; varRows(D.locals || [], 0, rows, renderVars); secs.vars.body.append(...(rows.length ? rows : [h("div", { class: "empty-panel", text: "Nessuna variabile locale" })])); }
function renderWatch() {
  if (!secs.watch) return;
  clear(secs.watch.body);
  const add = h("input", { class: "filter", placeholder: "Aggiungi espressione e premi Invio…", on: { keydown: (e) => { if (e.key === "Enter" && e.target.value.trim()) { D.watches.push(e.target.value.trim()); saveSettings({ watches: D.watches }); refreshAll(); renderWatch(); } } } });
  secs.watch.body.append(h("div", { class: "fmt-row" }, h("span", { text: "Formato" }), fmtSelect(D.fmt.watch, (v) => { D.fmt.watch = v; saveSettings({ debugFmt: D.fmt }); refreshAll(); })), add);
  const rows = [];
  (D.watchNodes && isStopped() ? D.watchNodes : D.watches.map((x) => ({ exp: x, value: "", numchild: 0, path: "W/" + x }))).forEach((n, i) => { const tmp = []; varRows([n], 0, tmp, renderWatch); const row = tmp[0]; row.append(h("span", { class: "wfmt", text: D.watchFmt[n.exp] ? (FORMATS.find((f) => f[0] === D.watchFmt[n.exp]) || [0, ""])[1] : "", title: "Clic: formato per questa espressione", on: { click: async (e) => { const r = await formDialog({ title: "Formato di " + n.exp, fields: [{ key: "f", label: "Formato", type: "select", options: FORMATS.map(([v, l]) => ({ value: v, label: l })), value: D.watchFmt[n.exp] || D.fmt.watch }] }); if (r) { D.watchFmt[n.exp] = r.f; saveSettings({ watchFmt: D.watchFmt }); refreshAll(); } } } }), h("span", { class: "x", text: "✕", title: "Rimuovi", on: { click: () => { D.watches.splice(i, 1); saveSettings({ watches: D.watches }); refreshAll(); renderWatch(); } } })); rows.push(row, ...tmp.slice(1)); });
  secs.watch.body.append(...rows);
}
function renderStack() {
  if (!secs.stack) return;
  clear(secs.stack.body);
  if (!isStopped() || !D.frames.length) return secs.stack.body.append(h("div", { class: "empty-panel", text: "Nessuno stack" }));
  D.frames.forEach((f, i) => secs.stack.body.append(h("div", { class: "frame-row" + (i === D.sel ? " sel" : ""), dataset: { copy: `${f.func || "??"} ${f.file ? f.file + ":" + f.line : f.addr}` }, on: { click: async () => { D.sel = i; const r = await api.invoke("dbg:selectFrame", { n: f.level }); if (r && r.error) return toast(r.error, "error"); renderStack(); if (f.file) { D.exec = f; await S.fn.openAt(f.file, f.line, 1); setExecLine(); } refreshVars(++D.rid); } } },
    h("span", { class: "fn", text: f.func || "??" }), h("span", { class: "fl", text: f.file ? `${basename(f.file)}:${f.line}` : f.addr }))));
}
function renderBps() {
  if (!secs.bps) return;
  clear(secs.bps.body);
  const rows = [];
  for (const [file, m] of D.bps) for (const [line, v] of [...m].sort((a, b) => a[0] - b[0])) rows.push(h("div", { class: "frame-row", on: { click: () => S.fn.openAt(file, line, 1) } }, h("span", { class: "bp-dot small" + (v.verified ? "" : " unverified") }), h("span", { class: "fn", text: `${basename(file)}:${line}` }), h("span", { class: "fl", text: (v.log ? "log: " + v.log + "  " : "") + (v.cond ? "se " + v.cond + "  " : "") + (v.ignore ? `salta ${v.ignore}  ` : "") + relPath(S.root, file) }), h("span", { class: "x", text: "✕", title: "Rimuovi", on: { click: (e) => { e.stopPropagation(); toggleBp(file, line); } } })));
  for (const w of D.dataWatches) rows.push(h("div", { class: "frame-row" }, h("span", { class: "bp-dot small", style: "border-radius:2px" }), h("span", { class: "fn", text: w.expr }), h("span", { class: "fl", text: { w: "scrittura", r: "lettura", a: "accesso" }[w.mode] }), h("span", { class: "x", text: "✕", title: "Rimuovi", on: { click: async () => { await api.invoke("dbg:unwatch", { number: w.number }); D.dataWatches = D.dataWatches.filter((x) => x !== w); renderBps(); } } })));
  secs.bps.body.append(...(rows.length ? rows : [h("div", { class: "empty-panel", text: "Clic nel margine sinistro dell'editor (o F9) per aggiungere un breakpoint" })]), h("div", { class: "btnrow" }, h("button", { class: "mini", text: "Aggiungi watchpoint…", on: { click: () => addWatch() } })));
}
async function addWatch() {
  if (!D.active) return toast("Avvia prima il debug: il watchpoint si inserisce sul programma in esecuzione", "info");
  const r = await formDialog({ title: "Watchpoint sui dati", fields: [
    { key: "i", type: "info", label: "Il programma si ferma quando la variabile (o l'indirizzo) viene scritta/letta. Su microcontrollore usa i comparatori hardware: ce ne sono pochi (di solito 2-4)." },
    { key: "expr", label: "Variabile o indirizzo", hint: "es. counter   oppure   *(uint32_t*)0x20000100", required: true },
    { key: "mode", label: "Quando", type: "select", value: "w", options: [{ value: "w", label: "Scrittura" }, { value: "r", label: "Lettura" }, { value: "a", label: "Lettura o scrittura" }] }] });
  if (!r || !r.expr.trim()) return;
  const x = await api.invoke("dbg:watch", { expr: r.expr.trim(), mode: r.mode });
  if (x && x.error) return toast(x.error, "error");
  D.dataWatches.push({ expr: r.expr.trim(), mode: r.mode, number: x.number });
  renderBps();
}
async function refreshRegs() {
  if (!secs.regs) return;
  clear(secs.regs.body);
  if (!isStopped()) return secs.regs.body.append(h("div", { class: "empty-panel", text: "Disponibile quando il programma è fermo" }));
  const regs = await api.invoke("dbg:regs");
  if (!Array.isArray(regs)) return secs.regs.body.append(h("div", { class: "empty-panel", text: (regs && regs.error) || "Registri non disponibili" }));
  const rows = regs.map((r) => { const changed = D.regsPrev.has(r.name) && D.regsPrev.get(r.name) !== r.value; return h("div", { class: "reg-row" + (changed ? " changed" : "") }, h("span", { class: "rn", text: r.name }), h("span", { class: "rv mono", text: r.value })); });
  D.regsPrev = new Map(regs.map((r) => [r.name, r.value]));
  secs.regs.body.append(...rows);
}
const MEM_VIEWS = [["bytes", "Byte (esadecimale + ASCII)"], ["u8", "uint8"], ["u16", "uint16"], ["u32", "uint32"], ["u64", "uint64"], ["i8", "int8"], ["i16", "int16"], ["i32", "int32"], ["i64", "int64"], ["f32", "float"], ["f64", "double"], ["ascii", "Stringa ASCII"]];
const MEM_SIZE = { u8: 1, u16: 2, u32: 4, u64: 8, i8: 1, i16: 2, i32: 4, i64: 8, f32: 4, f64: 8 };
function memText(bytes, base, view, fmt) {
  if (view === "bytes") return valfmt.hexDump(bytes, base);
  if (view === "ascii") { let t = ""; for (let i = 0; i < bytes.length; i += 64) t += "0x" + (base + BigInt(i)).toString(16).padStart(8, "0") + "  " + valfmt.formatArray(bytes.slice(i, i + 64), 1, "ascii", {}, 64) + "\n"; return t; }
  const sz = MEM_SIZE[view], per = Math.max(1, Math.floor(32 / sz) );
  const signed = view[0] === "i", isF = view[0] === "f";
  let t = "";
  for (let i = 0; i + sz <= bytes.length; i += per * sz) {
    const row = []; for (let j = 0; j < per && i + (j + 1) * sz <= bytes.length; j++) row.push(valfmt.formatScalar(bytes.slice(i + j * sz, i + (j + 1) * sz), isF ? "float" : fmt === "hex" ? "hex" : signed ? "dec" : "udec", { kind: isF ? "float" : signed ? "int" : "uint" }));
    t += "0x" + (base + BigInt(i)).toString(16).padStart(8, "0") + "  " + row.join("  ") + "\n";
  }
  return t;
}
async function showMem() {
  clear(secs.mem.body);
  const addr = h("input", { class: "filter", placeholder: "indirizzo o espressione (es. &buffer, $sp, 0x20000000)", value: D.memAddr || "" });
  const count = h("input", { class: "filter", style: { width: "70px" }, value: D.memCount || "256", title: "Byte da leggere" });
  const view_ = h("select", { class: "mini-sel" }, ...MEM_VIEWS.map(([v, l]) => h("option", { value: v, text: l, selected: v === (D.memView || "bytes") })));
  const hexv = h("label", { class: "chk" }, h("input", { type: "checkbox", checked: D.memHex !== false }), h("span", { text: "esadecimale" }));
  const out = h("pre", { class: "out mono mem" });
  let last = null;
  const draw = () => { if (last) out.textContent = memText(last.bytes, last.base, view_.value, hexv.querySelector("input").checked ? "hex" : "dec") || "(vuoto)"; };
  const go = async () => {
    if (!isStopped()) return (out.textContent = "Disponibile quando il programma è fermo");
    D.memAddr = addr.value; D.memCount = count.value; D.memView = view_.value; D.memHex = hexv.querySelector("input").checked;
    const r = await api.invoke("dbg:mem", { addr: addr.value.trim(), count: Math.min(4096, Math.max(1, Number(count.value) || 256)) });
    if (!r || r.error) return (out.textContent = (r && r.error) || "Errore");
    last = { bytes: (r.contents.match(/../g) || []).map((x) => parseInt(x, 16)), base: BigInt(r.begin) };
    draw();
  };
  addr.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  view_.addEventListener("change", () => { D.memView = view_.value; draw(); }); hexv.querySelector("input").addEventListener("change", draw);
  const waddr = h("input", { class: "filter", placeholder: "scrivi: indirizzo" });
  const wbytes = h("input", { class: "filter", placeholder: "byte esadecimali (es. DE AD BE EF)" });
  const write = async () => {
    const hex = wbytes.value.replace(/[\s,]|0x/gi, "");
    if (!isStopped()) return toast("Il programma deve essere fermo", "warn");
    if (!/^([0-9a-fA-F]{2})+$/.test(hex)) return toast("Byte non validi: usa coppie esadecimali", "warn");
    const a = waddr.value.trim() || addr.value.trim(); if (!a) return toast("Indica l'indirizzo", "warn");
    const r = await api.invoke("dbg:writeMem", { addr: a, hex });
    if (r && r.error) toast(r.error, "error"); else { toast("Scritti " + hex.length / 2 + " byte", "info"); go(); }
  };
  secs.mem.body.append(addr, h("div", { class: "row" }, count, view_, hexv, h("button", { class: "mini", text: "Leggi", on: { click: go } })), out, h("div", { class: "sub-title", text: "Scrittura" }), waddr, wbytes, h("button", { class: "mini", text: "Scrivi in memoria", on: { click: write } }));
}

// ============ osservazione in tempo reale ============
function liveNodes(nodes, prefix, keyp) { return (nodes || []).map((n) => { const p = prefix + "/" + n.exp; const key = keyp === undefined ? n.exp : keyp + (String(n.exp).startsWith("[") ? n.exp : "." + n.exp); const kids = n.children ? liveNodes(n.children, p, key) : undefined; return { exp: n.exp, value: n.text, type: n.type, numchild: kids ? kids.length : 0, children: kids, path: p, key, error: n.error, num: n.num, fmt: "natural" }; }); }
function renderLive() {
  if (!secs.live) return;
  clear(secs.live.body);
  const snap = D.live;
  const expr = h("input", { class: "filter", placeholder: "Variabile globale o espressione (es. counter, cfg, samples)…" });
  const fmt = fmtSelect(D.liveFmt || "natural", (v) => { D.liveFmt = v; }, "Formato per la nuova espressione");
  const add = async () => {
    const x = expr.value.trim(); if (!x) return;
    if (!D.active) return toast("Avvia prima il debug", "warn");
    const r = await api.invoke("dbg:live", { op: "add", expr: x, fmt: D.liveFmt || "natural" });
    if (r && r.error) return toast(r.error, "error");
    D.liveExprs.push({ expr: x, fmt: D.liveFmt || "natural" }); saveSettings({ liveWatches: D.liveExprs }); expr.value = "";
  };
  expr.addEventListener("keydown", (e) => { if (e.key === "Enter") add(); });
  const mode = snap ? ({ procmem: "lettura diretta della memoria", openocd: "lettura via OpenOCD (target in corsa)", halt: "campionamento con pausa breve", gdb: "lettura via gdb (programma fermo)", idle: "in attesa" }[snap.mode] || snap.mode) : "";
  const ival = h("select", { class: "mini-sel", title: "Intervallo di aggiornamento", on: { change: (e) => { D.liveMs = Number(e.target.value); saveSettings({ liveMs: D.liveMs }); if (D.active) api.invoke("dbg:live", { op: "interval", ms: D.liveMs }); } } }, ...[100, 250, 500, 1000, 2000].map((v) => h("option", { value: v, text: v + " ms", selected: v === (D.liveMs || 250) })));
  const halt = h("label", { class: "chk", title: "Se la lettura diretta non è possibile, ferma il programma per un istante a ogni campione (il target ne risente)" }, h("input", { type: "checkbox", checked: !!D.liveHalt, on: { change: (e) => { D.liveHalt = e.target.checked; saveSettings({ liveHalt: D.liveHalt }); if (D.active) api.invoke("dbg:live", { op: "halt", on: D.liveHalt }); } } }), h("span", { text: "campiona con pausa breve" }));
  secs.live.body.append(expr, h("div", { class: "fmt-row" }, fmt, h("button", { class: "mini", text: "Aggiungi", title: "Aggiungi", on: { click: add } })), h("div", { class: "fmt-row" }, ival, halt));
  if (snap && snap.mode) secs.live.body.append(h("div", { class: "form-info small", text: "Modalità: " + mode }));
  const rows = [];
  const items = snap ? snap.items : [];
  items.forEach((it) => {
    const nodes = liveNodes([{ ...it.node, exp: it.expr }], "LV" + it.id); if (nodes[0]) nodes[0].fmt = it.fmt || "natural";
    const tmp = []; varRows(nodes, 0, tmp, renderLive);
    const row = tmp[0];
    row.append(h("span", { class: "wfmt", text: (FORMATS.find((f) => f[0] === it.fmt) || [0, ""])[1], title: "Clic: cambia formato", on: { click: async () => { const r = await formDialog({ title: "Formato di " + it.expr, fields: [{ key: "f", label: "Formato", type: "select", options: FORMATS.map(([v, l]) => ({ value: v, label: l })), value: it.fmt }] }); if (r) api.invoke("dbg:live", { op: "format", id: it.id, fmt: r.f }); } } }), h("span", { class: "x", text: "✕", title: "Rimuovi", on: { click: async () => { await api.invoke("dbg:live", { op: "remove", id: it.id }); D.liveExprs = D.liveExprs.filter((x) => x.expr !== it.expr); saveSettings({ liveWatches: D.liveExprs }); } } }));
    rows.push(row, ...tmp.slice(1));
  });
  secs.live.body.append(...(rows.length ? rows : [h("div", { class: "empty-panel", text: D.active ? "Aggiungi una variabile: il valore si aggiorna da solo mentre il programma gira" : "Disponibile durante il debug" })]));
}
async function restoreLive() {
  if (!D.active) return;
  await api.invoke("dbg:live", { op: "interval", ms: D.liveMs || 250 }).catch(() => {});
  if (D.liveHalt) await api.invoke("dbg:live", { op: "halt", on: true }).catch(() => {});
  for (const w of D.liveExprs) await api.invoke("dbg:live", { op: "add", expr: w.expr, fmt: w.fmt }).catch(() => {});
}

// ============ disassemblato ============
async function refreshDis() {
  if (!secs.dis) return;
  clear(secs.dis.body);
  const tools = h("div", { class: "btnrow" }, h("button", { class: "mini", text: "Aggiorna", on: { click: refreshDis } }), h("button", { class: "mini", text: "Istruzione (stepi)", on: { click: () => stepInsn(false) } }), h("button", { class: "mini", text: "Istruzione, salta chiamate (nexti)", on: { click: () => stepInsn(true) } }));
  secs.dis.body.append(tools);
  if (!isStopped()) return secs.dis.body.append(h("div", { class: "empty-panel", text: "Disponibile quando il programma è fermo" }));
  const r = await api.invoke("dbg:disasm");
  if (!r || r.error) return secs.dis.body.append(h("div", { class: "empty-panel", text: (r && r.error) || "Disassemblato non disponibile" }));
  D.dis = r;
  const box = h("div", { class: "dis" });
  r.insns.forEach((x, i) => box.append(h("div", { class: "dis-row" + (i === r.current ? " cur" : ""), dataset: { copy: `${x.address}  ${x.inst}` } }, h("span", { class: "da", text: x.address }), h("span", { class: "dm", text: x.func ? `<${x.func}+${x.offset}>` : "" }), h("span", { class: "di", text: x.inst }))));
  secs.dis.body.append(box);
  const cur = box.querySelector(".cur"); if (cur) cur.scrollIntoView({ block: "center" });
}
async function stepInsn(over) { if (!isStopped()) return; const r = await api.invoke("dbg:stepi", { over }); if (r && r.error) toast(r.error, "error"); }

// ============ comandi aggiuntivi ============
async function bpCondition() {
  const t = S.fn.activeFileTab && S.fn.activeFileTab(); const v = S.fn.getView();
  if (!t || !t.path || !v) return toast("Apri un file e posiziona il cursore sulla riga", "info");
  const line = v.state.doc.lineAt(v.state.selection.main.head).number;
  const k = findBpFile(t.path) || t.path;
  const cur = (D.bps.get(k) || new Map()).get(line) || { cond: "", ignore: 0 };
  const r = await formDialog({ title: `Breakpoint alla riga ${line}`, fields: [
    { key: "i", type: "info", label: "Il breakpoint si ferma solo se la condizione (espressione C) è vera e dopo aver saltato le prime N occorrenze. Se non c'è ancora un breakpoint, viene creato." },
    { key: "cond", label: "Condizione (vuota = sempre)", value: cur.cond || "", hint: "es. i == 10 && flag" },
    { key: "ignore", label: "Salta le prime N volte", type: "number", value: cur.ignore || 0 },
    { key: "log", label: "Messaggio di log (vuoto = si ferma)", value: cur.log || "", hint: "es. i={i} stato={st:x}: stampa nella console e prosegue senza fermarsi (interi e puntatori)" }] });
  if (!r) return;
  const m = D.bps.get(k) || new Map();
  const had = m.has(line);
  m.set(line, { verified: had ? m.get(line).verified : true, cond: r.cond.trim(), ignore: Math.max(0, Number(r.ignore) || 0), log: (r.log || "").trim() });
  D.bps.set(k, m);
  for (const tb of S.tabs) if (tb.path && samePath(tb.path, t.path)) syncTab(tb);
  persistBps(); renderBps();
  if (D.active) {
    const lg = (r.log || "").trim(), oldLog = (cur.log || "").trim();
    if (had && lg !== oldLog) { await api.invoke("dbg:bp", { file: k, line, on: false }); }
    if (!had || lg !== oldLog) { const x = await api.invoke("dbg:bp", { file: k, line, on: true, cond: r.cond.trim(), log: lg }); if (x && x.error) toast(x.error, "error"); }
    const x = await api.invoke("dbg:bpUpdate", { file: k, line, cond: r.cond.trim(), ignore: Math.max(0, Number(r.ignore) || 0) });
    if (x && x.error) toast(x.error, "error");
  }
}
async function runToCursor() {
  if (!isStopped()) return toast("Il programma deve essere fermo", "info");
  const t = S.fn.activeFileTab && S.fn.activeFileTab(); const v = S.fn.getView();
  if (!t || !t.path || !v) return;
  const r = await api.invoke("dbg:runTo", { file: t.path, line: v.state.doc.lineAt(v.state.selection.main.head).number });
  if (r && r.error) toast(r.error, "error");
}
async function attachDialog() {
  if (D.active) return toast("C'è già una sessione di debug attiva", "warn");
  if (!S.root) return toast("Apri prima una cartella di progetto", "warn");
  const last = getDebugConfig() || {};
  const r = await formDialog({ title: "Collega il debugger a un processo", fields: [
    { key: "i", type: "info", label: "Collega gdb a un processo già in esecuzione sul tuo computer (serve il permesso ptrace: su Linux può richiedere sysctl kernel.yama.ptrace_scope=0 o privilegi)." },
    { key: "pid", label: "PID del processo", type: "number", value: "" },
    { key: "program", label: "Eseguibile con i simboli (ELF)", value: last.program || await guessProgram() }] });
  if (!r) return;
  const pid = Number(r.pid); if (!Number.isInteger(pid) || pid <= 0) return toast("PID non valido", "warn");
  const cfg = { ...(last.type === "native" ? last : {}), type: "native", program: r.program.trim(), attachPid: pid, stopAtMain: false };
  await S.fn.saveAll(); dbgConsole.clear(); showPanel("debug"); D.config = cfg;
  const bps = [...D.bps].flatMap(([file, m]) => [...m].map(([line, v]) => ({ file, line, cond: v.cond })));
  D.active = true; D.state = "running"; updateBar();
  const x = await api.invoke("dbg:start", { config: { ...cfg, ignoreNoSymbols: true }, breakpoints: bps, cwd: S.root, root: S.root });
  if (x && x.error) { D.active = false; D.state = "idle"; updateBar(); dbgConsole.append("Errore: " + x.error + "\n", "err"); toast("Collegamento non riuscito: " + x.error.split("\n")[0], "error", 10000); }
}
async function debugSettings() {
  const c = getDebugConfig() || {};
  const r = await formDialog({ title: "Impostazioni di debug", width: 640, fields: [
    { key: "pe", label: "Elementi massimi mostrati per array/stringhe (print elements)", type: "number", value: c.printElements || 200 },
    { key: "env", label: "Variabili d'ambiente del programma (una per riga: NOME=valore)", type: "textarea", rows: 3, value: Object.entries(c.env || {}).map(([k, v]) => `${k}=${v}`).join("\n") },
    { key: "sp", label: "Sostituzione percorsi sorgenti (una per riga: da=a)", type: "textarea", rows: 2, value: (c.substitutePaths || []).map((x) => `${x.from}=${x.to}`).join("\n"), hint: "/build/src=/home/me/progetto/src" },
    { key: "init", label: "Comandi gdb eseguiti all'avvio (uno per riga, # = commento)", type: "textarea", rows: 4, value: c.initCommands || "", hint: "monitor reset halt\nset var x = 1" },
    { key: "i", type: "info", label: "I comandi sono eseguiti da gdb così come scritti: usali solo se ti fidi del progetto." }] });
  if (!r) return;
  const env = {}; for (const l of r.env.split(/\r?\n/)) { const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(l); if (m) env[m[1]] = m[2]; }
  const substitutePaths = r.sp.split(/\r?\n/).map((l) => { const i = l.indexOf("="); return i > 0 ? { from: l.slice(0, i).trim(), to: l.slice(i + 1).trim() } : null; }).filter(Boolean);
  await setDebugConfig({ ...c, printElements: Number(r.pe) || 200, env, substitutePaths, initCommands: r.init });
  toast("Impostazioni di debug salvate (valgono dal prossimo avvio)", "info");
}
async function runNoDebug() {
  if (!S.root) return toast("Apri prima una cartella di progetto", "warn");
  const cfg = getDebugConfig() || {}; const prog = cfg.program || (await guessProgram());
  if (!prog) return toast("Compila il progetto o configura il programma da eseguire", "warn");
  const args = String(cfg.args || "").match(/"[^"]*"|\S+/g) || [];
  await S.fn.saveAll();
  runTask({ title: "Esecuzione", cmd: prog, args: args.map((a) => a.replace(/^"|"$/g, "")), cwd: cfg.cwd || S.root });
}

function renderAll(clearAll) { renderStack(); renderVars(); renderWatch(); renderBps(); renderLive(); if (clearAll) { if (secs.regs) refreshRegs(); } }

// ============ barra e pannello laterale ============
function updateBar() {
  if (!bar) return;
  const a = D.active, st = D.state === "stopped";
  for (const [k, b] of Object.entries(bar.btn)) b.style.display = k === "start" ? (a ? "none" : "") : a ? "" : "none";
  bar.btn.pause.style.display = a && D.state === "running" ? "" : "none";
  bar.btn.cont.style.display = a && st ? "" : "none";
  for (const k of ["over", "into", "out"]) bar.btn[k].disabled = !st;
  bar.info.textContent = a ? (st ? "⏸ fermo" : "⏵ in esecuzione") : "";
  const float = a && D.barDock === "float";
  bar.el.classList.toggle("floating", float);
  bar.btn.dock.textContent = float ? "⇲" : "⇱";
  document.body.classList.toggle("debugging", a);
  if (secs.state) secs.state.textContent = a ? (st ? "Programma fermo" : "Programma in esecuzione") : "Nessuna sessione di debug";
}

/** Barra dei comandi di debug: dockata in alto (predefinito) oppure flottante; la scelta resta salvata. */
function toggleBarDock() {
  D.barDock = D.barDock === "float" ? "top" : "float";
  saveSettings({ debugBarDock: D.barDock });
  updateBar();
}

export function initDebug({ sideEl, barEl }) {
  side = sideEl; bar = { el: barEl, btn: {}, info: h("span", { class: "task-info" }) };
  const b = (k, label, title, fn) => (bar.btn[k] = h("button", { class: "tb-btn dbg dbg-" + k + (k === "start" ? " primary" : ""), text: label, title, on: { click: fn } }));
  barEl.append(b("start", "🐞 Debug", "Avvia il debug (F5)", () => runCommand("debug.start")), b("cont", "▶", "Continua (F5)", () => ctl("continue")), b("pause", "⏸", "Interrompi l'esecuzione", () => ctl("pause")), b("over", "⤼", "Esegui riga (F10)", () => ctl("next")), b("into", "⤓", "Entra nella funzione (F11)", () => ctl("step")), b("out", "⤒", "Esci dalla funzione (Shift+F11)", () => ctl("finish")), b("restart", "↻", "Riavvia (Ctrl+Shift+F5)", restartDebug), b("stop", "■", "Termina il debug (Shift+F5)", stopDebug), b("dock", "⇱", "Barra dei comandi: dockata in alto / flottante", toggleBarDock), bar.info);
  const sec = (key, title, open = true) => { const body = h("div", { class: "sec-body" }); const d = h("details", { open }, h("summary", { text: title }), body); secs[key] = { body, open, el: d }; d.addEventListener("toggle", () => { secs[key].open = d.open; if (key === "regs" && d.open) refreshRegs(); if (key === "mem" && d.open && !body.childNodes.length) showMem(); if (key === "dis" && d.open) refreshDis(); if (key === "periph" && d.open) refreshPeriph(true); if (key === "rtos" && d.open) refreshRtos(true); }); return d; };
  secs.state = h("div", { class: "form-info", text: "Nessuna sessione di debug" });
  clear(side);
  side.append(h("div", { class: "side-title", text: "DEBUG" }), h("div", { class: "side-group" }, secs.state, h("div", { class: "btnrow" }, h("button", { class: "primary", text: "Avvia (F5)", title: "Avvia con la configurazione del progetto (la propone da solo, chiede solo se manca qualcosa)", on: { click: () => runCommand("debug.start") } }), h("button", { text: "Configura…", on: { click: () => runCommand("debug.configure") } }))), sec("stack", "STACK DELLE CHIAMATE"), sec("vars", "VARIABILI LOCALI"), sec("watch", "ESPRESSIONI"), sec("live", "OSSERVAZIONE LIVE"), sec("bps", "BREAKPOINT"), sec("regs", "REGISTRI", false), sec("periph", "PERIFERICHE", false), sec("rtos", "RTOS (FreeRTOS)", false), sec("dis", "DISASSEMBLATO", false), sec("mem", "MEMORIA", false));
  sec("plot", "GRAFICO LIVE");
  initPlot(secs.plot.body);
  initPeriph(secs.periph.body, { isStopped });
  initRtos(secs.rtos.body);
  for (const [id, title, home] of [["stack", "STACK DELLE CHIAMATE", "side"], ["vars", "VARIABILI LOCALI", "side"], ["watch", "ESPRESSIONI", "side"], ["live", "OSSERVAZIONE LIVE", "side"], ["bps", "BREAKPOINT", "side"], ["regs", "REGISTRI", "side"], ["periph", "PERIFERICHE", "side"], ["rtos", "RTOS (FreeRTOS)", "side"], ["dis", "DISASSEMBLATO", "side"], ["mem", "MEMORIA", "side"], ["plot", "GRAFICO LIVE", "bottom"]])
    registerPanel({ id, title, home, el: secs[id].el, body: secs[id].body, onShow: (z) => { secs[id].open = z === "bottom" || z === "float" ? true : secs[id].el.open; if (id === "plot") plotRedraw(); if (z === "bottom" || z === "float") { if (id === "regs") refreshRegs(); else if (id === "dis") refreshDis(); else if (id === "mem" && !secs.mem.body.childNodes.length) showMem(); } } });
  applyDock(); registerDockCommands();
  D.watches = S.settings.watches || []; D.watchFmt = S.settings.watchFmt || {}; D.varFmt = S.settings.varFmt || {}; D.pathFmt = S.settings.pathFmt || {}; D.fmt = { ...D.fmt, ...(S.settings.debugFmt || {}) };
  D.liveExprs = S.settings.liveWatches || []; D.liveMs = S.settings.liveMs || 250; D.liveHalt = !!S.settings.liveHalt;
  D.barDock = S.settings.debugBarDock === "float" ? "float" : "top";
  renderAll(false); updateBar();
  dbgConsole.onSubmit(async (text) => { if (!D.active) return dbgConsole.append("Nessuna sessione attiva.\n", "err"); const r = await api.invoke("dbg:exec", { text }); if (r && r.error) dbgConsole.append(r.error + "\n", "err"); else if (D.state === "stopped") refreshAll(); });
  api.on("dbg:event", onEvent);

  registerCommand("debug.start", "Debug: avvia / continua", continueOrStart, "F5");
  registerCommand("debug.configure", "Debug: configurazioni di debug…", () => (isAmdProject() ? runCommand("zynq.debug") : startDebug({ reconfigure: true })));
  registerCommand("debug.fault", "Debug: analizza HardFault / fault del processore", () => analyzeFault(false));
  registerCommand("debug.stop", "Debug: ferma", stopDebug, "Shift+F5");
  registerCommand("debug.restart", "Debug: riavvia", restartDebug, "Ctrl+Shift+F5");
  registerCommand("debug.pause", "Debug: pausa", () => ctl("pause"));
  registerCommand("debug.barDock", "Debug: barra comandi dockata / flottante", toggleBarDock);
  registerCommand("debug.over", "Debug: passo successivo", () => ctl("next"), "F10");
  registerCommand("debug.into", "Debug: entra nella funzione", () => ctl("step"), "F11");
  registerCommand("debug.out", "Debug: esci dalla funzione", () => ctl("finish"), "Shift+F11");
  registerCommand("debug.nexti", "Debug: istruzione macchina successiva", () => ctl("nexti"));
  registerCommand("debug.stepi", "Debug: istruzione macchina (entra nelle chiamate)", () => ctl("stepi"));
  registerCommand("debug.toggleBp", "Debug: imposta/rimuovi breakpoint nella riga corrente", () => { const t = S.fn.activeFileTab && S.fn.activeFileTab(); const v = S.fn.getView(); if (t && t.path) toggleBp(t.path, v.state.doc.lineAt(v.state.selection.main.head).number); }, "F9");
  registerCommand("debug.noDebug", "Debug: esegui senza debugger", runNoDebug);
  registerCommand("debug.bpCondition", "Debug: condizione del breakpoint…", bpCondition);
  registerCommand("debug.runToCursor", "Debug: esegui fino al cursore", runToCursor);
  registerCommand("debug.attach", "Debug: collega a un processo…", attachDialog);
  registerCommand("debug.settings", "Debug: impostazioni (gdb, ambiente, percorsi)…", debugSettings);
  registerCommand("debug.live", "Debug: osservazione in tempo reale", () => { revealPanel("live"); if (secs.live) secs.live.open = true; renderLive(); });
  registerCommand("debug.disasm", "Debug: mostra il disassemblato", () => { revealPanel("dis"); if (secs.dis) { secs.dis.open = true; refreshDis(); } });
  registerCommand("debug.inline", "Debug: valori delle variabili accanto al codice", () => { saveSettings({ inlineValues: S.settings.inlineValues === false }); showInline(); toast(S.settings.inlineValues === false ? "Valori in linea disattivati" : "Valori in linea attivi", "info"); });
  registerCommand("debug.dataWatch", "Debug: watchpoint sui dati (si ferma quando la variabile cambia)…", addWatch);
  registerCommand("debug.clearBps", "Debug: rimuovi tutti i breakpoint", clearBps);
  registerCommand("debug.watch", "Debug: aggiungi espressione da osservare…", async () => { const x = await promptDialog("Espressione", "Espressione da osservare"); if (x) { D.watches.push(x); saveSettings({ watches: D.watches }); refreshAll(); renderWatch(); } });
}

export const debugApi = { isStopped, evaluate: async (expr) => { if (!isStopped()) return null; const r = await api.invoke("dbg:eval", { expr }); return r && !r.error ? r.value : null; } };
