// Banco di lavoro AMD Zynq-7000: configurazioni Run/Debug (stile Vitis), linker script, opzioni di compilazione, BSP, nuova applicazione, immagine di boot.
import { extend } from "../../lib/i18n.js";
import { h, clear, toast, modal, infoDialog, choiceDialog } from "./ui.js";
import { S, apiT as api, registerCommand, runCommand, setDebugConfig } from "./state.js";
import { startDebug } from "./debug.js";
import { runTask } from "./panels.js";
import { tr } from "./i18n.js";

const EX = {};
const T = (it, en) => { EX[it] = en; return it; };
const X = {
  title: T("Zynq-7000: banco di lavoro AMD", "Zynq-7000: AMD workbench"), tabRun: T("Run / Debug", "Run / Debug"), tabLink: T("Linker script", "Linker script"), tabBuild: T("Compilazione", "Build settings"),
  tabBsp: T("BSP", "BSP"), tabNew: T("Nuova applicazione", "New application"), tabBoot: T("Immagine di boot", "Boot image"), tools: T("Strumenti AMD", "AMD tools"),
  noRoot: T("Apri prima la cartella del progetto", "Open the project folder first"), browse: T("Sfoglia…", "Browse…"), detect: T("Rileva", "Detect"),
  save: T("Salva configurazione", "Save configuration"), run: T("Esegui", "Run"), debug: T("Debug", "Debug"), fpga: T("Solo FPGA", "FPGA only"), show: T("Mostra script", "Show script"),
  saved: T("Configurazione salvata in .cannide/zynq-launch.json", "Configuration saved in .cannide/zynq-launch.json"), notFound: T("non trovato: indicane il percorso in Strumenti → Rileva strumenti", "not found: set its path in Tools → Detect tools"),
  done: T("Operazione riuscita", "Done"), failed: T("Operazione fallita (vedi Output)", "Failed (see Output)"),
};
T("Connessione hw_server (host:porta)", "hw_server connection (host:port)"); T("Cavo JTAG (filtro, opzionale)", "JTAG cable (filter, optional)"); T("Reset di sistema", "System reset");
T("Programma FPGA (bitstream)", "Program FPGA (bitstream)"); T("Bitstream (.bit)", "Bitstream (.bit)"); T("File hardware (.xsa, opzionale)", "Hardware file (.xsa, optional)"); T("Inizializzazione PS", "PS initialization");
T("ps7_init.tcl", "ps7_init.tcl"); T("Esegui ps7_init", "Run ps7_init"); T("Esegui ps7_post_config", "Run ps7_post_config"); T("ELF dell'FSBL", "FSBL ELF"); T("Attesa FSBL (ms)", "FSBL wait (ms)");
T("Accesso forzato alla memoria", "Force memory access"); T("Script Tcl prima", "Tcl script before"); T("Script Tcl dopo", "Tcl script after"); T("Porta server gdb", "gdb server port");
T("Applicazione core 0 (ELF)", "Application core 0 (ELF)"); T("Applicazione core 1 (ELF)", "Application core 1 (ELF)"); T("Ferma a", "Stop at"); T("Scarica", "Download");
T("Rilevati dal progetto", "Detected in project"); T("Leggi", "Load"); T("Applica", "Apply"); T("Genera standard Zynq-7000", "Generate standard Zynq-7000"); T("File lscript.ld", "lscript.ld file");
T("Dimensione stack", "Stack size"); T("Dimensione heap", "Heap size"); T("Piattaforma", "Platform"); T("Applicazione", "Application"); T("Modello", "Template"); T("Cartella workspace", "Workspace folder");
T("Formato", "Flavor"); T("File XSA", "XSA file"); T("Crea", "Create"); T("Librerie", "Libraries"); T("Opzioni del compilatore extra", "Extra compiler flags"); T("Genera BSP", "Regenerate BSP");
T("Partizioni (una per riga: file [;attributo=valore;…])", "Partitions (one per line: file [;attribute=value;…])"); T("File di uscita (BOOT.bin)", "Output file (BOOT.bin)"); T("Crea immagine", "Create image");
T("Il flusso FSBL esegue il bootloader sul core 0 al posto di ps7_init", "The FSBL flow runs the bootloader on core 0 instead of ps7_init");
T("Sovrascrivere? Verrà creata una copia .bak se esiste già.", "Overwrite? A .bak copy is made if it already exists.");
T("Genera", "Generate");
T("Annulla", "Cancel");
T("Impostazioni dell'applicazione (UserConfig.cmake, come «C/C++ Build Settings» di Vitis). Una voce per riga.", "Application settings (UserConfig.cmake, like Vitis «C/C++ Build Settings»). One entry per line.");
T("Stdin", "Stdin");
T("Stdout", "Stdout");
T("Librerie (separate da virgola)", "Libraries (comma separated)");
T("Chiudi", "Close");
T("Nessun UserConfig.cmake trovato: indicane il percorso.", "No UserConfig.cmake found: set its path.");
T("Applicazioni", "Applications"); T("Tutti gli avvisi (-Wall)", "All warnings (-Wall)"); T("Avvisi extra (-Wextra)", "Extra warnings (-Wextra)"); T("Avvisi come errori (-Werror)", "Warnings as errors (-Werror)");
T("Livello di ottimizzazione", "Optimization level"); T("Simboli del preprocessore (-D)", "Preprocessor symbols (-D)"); T("Cartelle include (-I)", "Include directories (-I)"); T("Altre opzioni del compilatore", "Other compiler flags");
T("Librerie (-l)", "Libraries (-l)"); T("Cartelle librerie (-L)", "Library directories (-L)"); T("Altre opzioni del linker", "Other linker flags"); T("Linker script", "Linker script");
extend(EX);
const t = (s) => tr(s);

const root = () => S.root || "";
const pick = (title) => api.invoke("dlg:pickFile", { title });
const rel = (p) => p;
const z = (op, o = {}) => api.invoke("zynq:call", { op, root: root(), ...o });
const row = (label, ...c) => h("label", { class: "zrow" }, h("span", { text: t(label) }), ...c);
const inp = (v = "", ph = "") => h("input", { value: v, placeholder: ph, spellcheck: false });
const chk = (label, v) => { const i = h("input", { type: "checkbox", checked: !!v }); return { el: h("label", { class: "chk" }, i, h("span", { text: t(label) })), i }; };
const fileRow = (label, input, title) => row(label, input, h("button", { class: "mini", text: t(X.browse), on: { click: async (e) => { e.preventDefault(); const f = await pick(title || t(label)); if (f) input.value = f; } } }));
const sel = (opts, v) => h("select", {}, ...opts.map((o) => h("option", { value: o[0] ?? o, text: o[1] ?? o, selected: (o[0] ?? o) === v })));
const area = (v = "", rows = 3) => h("textarea", { rows, spellcheck: false, class: "mono" }, v);

async function exes() { try { return await z("exes"); } catch (e) { return {}; } }
async function runScript(title, r) {
  if (r.cmd && !r.found && r.found !== undefined) return toast(`${r.cmd} ${t(X.notFound)}`, "warn", 8000);
  const res = await runTask({ title, cmd: r.cmd, args: r.args, cwd: root() });
  toast(res.code === 0 ? t(X.done) : res.code === -1 ? `${r.cmd} ${t(X.notFound)}` : t(X.failed), res.code === 0 ? "info" : "error");
  return res;
}

// ---- scheda Run/Debug
let pendingDebug = false;
let wbOpen = false; // banco già aperto: impedisce una seconda finestra (lampeggio)
function runTab(st) {
  const c = st.cfg; const f = {};
  const el = h("div", { class: "form zynq" });
  const [hh, pp] = [c.host, c.port];
  f.conn = inp(`${hh}:${pp}`); f.cable = inp(c.cable);
  f.reset = chk("Reset di sistema", c.resetSystem); f.prog = chk("Programma FPGA (bitstream)", c.programFpga);
  f.bit = inp(c.bitstream); f.xsa = inp(c.hwXsa);
  const initName = (st.platforms && st.platforms[c.platform] && st.platforms[c.platform].initFile) || "ps7_init.tcl";
  f.flow = sel([["ps7init", initName], ["fsbl", "FSBL"], ["none", "—"]], c.initFlow);
  f.init = inp(c.ps7init); f.r1 = chk("Esegui ps7_init", c.runPs7Init); f.r2 = chk("Esegui ps7_post_config", c.runPs7PostConfig); f.fsbl = inp(c.fsbl); f.wait = inp(String(c.fsblWaitMs)); f.fma = chk("Accesso forzato alla memoria", c.forceMemAccess);
  const cores = (st.platforms && st.platforms[c.platform] ? st.platforms[c.platform].cores : [{ id: "a9-0", label: "Cortex-A9 #0" }, { id: "a9-1", label: "Cortex-A9 #1" }]);
  const appRows = cores.map((core, i) => { const a = c.apps.find((x) => x.core === i) || { elf: "", download: false, stopAt: "main" }; return { core: i, label: core.label, elf: inp(a.elf), dl: chk("Scarica", a.download && (!!a.elf || i === 0)), stop: sel(["main", "entry", "none"], a.stopAt) }; });
  f.port = inp(String(c.serverPort)); f.pre = area(c.preScript); f.post = area(c.postScript);
  el.append(
    row("Connessione hw_server (host:porta)", f.conn), row("Cavo JTAG (filtro, opzionale)", f.cable), f.reset.el, f.prog.el, fileRow("Bitstream (.bit)", f.bit), fileRow("File hardware (.xsa, opzionale)", f.xsa),
    h("div", { class: "sub-title", text: t("Inizializzazione PS") }), h("div", { class: "form-info", text: t("Il flusso FSBL esegue il bootloader sul core 0 al posto di ") + initName }), row("Inizializzazione PS", f.flow),
    fileRow(initName, f.init), f.r1.el, f.r2.el, fileRow("ELF dell'FSBL", f.fsbl), row("Attesa FSBL (ms)", f.wait), f.fma.el,
    h("div", { class: "sub-title", text: t("Applicazioni") }), ...appRows.flatMap((r) => [fileRow(`Applicazione ${r.label} (ELF)`, r.elf), r.dl.el, row("Ferma a", r.stop)]),
    row("Porta server gdb", f.port), row("Script Tcl prima", f.pre), row("Script Tcl dopo", f.post));
  const read = () => {
    const m = /^(.*?)(?::(\d+))?$/.exec(f.conn.value.trim());
    const apps = appRows.filter((r) => r.elf.value || r.dl.i.checked).map((r) => ({ core: r.core, elf: r.elf.value, download: r.dl.i.checked, stopAt: r.stop.value }));
    return { ...st.cfg, host: m[1] || "localhost", port: Number(m[2]) || 3121, cable: f.cable.value.trim(), resetSystem: f.reset.i.checked, programFpga: f.prog.i.checked, bitstream: f.bit.value.trim(), hwXsa: f.xsa.value.trim(), initFlow: f.flow.value, ps7init: f.init.value.trim(), runPs7Init: f.r1.i.checked, runPs7PostConfig: f.r2.i.checked, fsbl: f.fsbl.value.trim(), fsblWaitMs: Number(f.wait.value) || 0, forceMemAccess: f.fma.i.checked, apps, serverPort: Number(f.port.value) || 3000, preScript: f.pre.value, postScript: f.post.value };
  };
  const act = async (mode) => {
    const cfg = read(); st.cfg = cfg;
    try {
      const errs = await z("validate", { config: cfg, mode }); if (errs.length) return toast(errs[0], "warn", 7000);
      await z("saveLaunch", { config: cfg });
      const r = await z("prepare", { config: cfg, mode });
      if (mode === "debug") {
        if (!r.found) return toast(`xsdb ${t(X.notFound)}`, "warn", 8000);
        await setDebugConfig(r.plan, root()); st.close(); await startDebug({ fromWorkbench: true }); return;
      }
      st.close(); await runScript(`Zynq-7000: ${mode === "fpga" ? t(X.fpga) : t(X.run)}`, r);
    } catch (e) { toast(e.message, "error", 8000); }
  };
  const buttons = [
    h("button", { text: t(X.save), on: { click: async () => { try { st.cfg = read(); await z("saveLaunch", { config: st.cfg }); toast(t(X.saved), "info"); } catch (e) { toast(e.message, "error"); } } } }),
    h("button", { text: t(X.show), on: { click: async () => { try { st.cfg = read(); const r = await z("script", { config: st.cfg, mode: "debug" }); infoDialog("xsdb", r.text); } catch (e) { toast(e.message, "error", 8000); } } } }),
    h("button", { text: t(X.fpga), on: { click: () => act("fpga") } }), h("button", { text: t(X.run), on: { click: () => act("run") } }), h("button", { class: "primary", text: t(X.debug), on: { click: () => act("debug") } })];
  el.append(h("div", { class: "btnrow" }, ...buttons));
  if (pendingDebug) { pendingDebug = false; setTimeout(() => act("debug"), 0); }
  return el;
}

// ---- scheda linker script
function linkTab(st) {
  const el = h("div", { class: "form zynq" }); const file = inp(st.found.lscript || ""); const stack = inp(""), heap = inp(""); const out = h("div", { class: "form-info" }); let info = null;
  const regions = h("div", { class: "zreg" }); const asg = {};
  const draw = () => {
    clear(regions); if (!info) return; stack.value = info.sizes._STACK_SIZE || ""; heap.value = info.sizes._HEAP_SIZE || "";
    regions.append(h("div", { class: "form-info", text: info.regions.map((r) => `${r.name}: ${r.origin} + ${r.length}`).join("\n") }));
    for (const s of info.sections.filter((x) => /^\.(text|rodata|data|bss|heap|stack)$/.test(x.name))) { const sl = sel(info.regions.map((r) => r.name), s.region); asg[s.name] = sl; regions.append(row(s.name, sl)); }
  };
  const load = async () => { try { const r = await z("linkerRead", { file: file.value.trim() }); info = r.info; draw(); out.textContent = ""; } catch (e) { toast(e.message, "error"); } };
  const apply = async () => {
    if (!info) return toast(t(X.noRoot), "info");
    const changes = { sizes: {}, assign: {} }; if (stack.value) changes.sizes._STACK_SIZE = stack.value.trim(); if (heap.value) changes.sizes._HEAP_SIZE = heap.value.trim();
    for (const [k, v] of Object.entries(asg)) if (info.sections.find((s) => s.name === k).region !== v.value) changes.assign[k] = v.value;
    try { const r = await z("linkerApply", { file: file.value.trim(), changes, write: true }); info = r.info; draw(); toast(`${file.value} (+ .bak)`, "info"); } catch (e) { toast(e.message, "error", 8000); }
  };
  const gen = async () => {
    const dst = file.value.trim() || (root() ? root() + "/src/lscript.ld" : ""); if (!dst) return toast(t(X.noRoot), "info");
    if ((await choiceDialog(t(X.tabLink), dst + "\n" + t("Sovrascrivere? Verrà creata una copia .bak se esiste già."), [t("Genera"), t("Annulla")])) !== 0) return;
    try { await z("linkerWrite", { file: dst, platform: st.cfg.platform, opts: {} }); file.value = dst; await load(); } catch (e) { toast(e.message, "error", 8000); }
  };
  
  el.append(fileRow("File lscript.ld", file), h("div", { class: "btnrow" }, h("button", { text: t("Leggi"), on: { click: load } }), h("button", { text: t("Genera standard") + " " + ((st.platforms && st.platforms[st.cfg.platform]) ? st.platforms[st.cfg.platform].label : "Zynq-7000"), on: { click: gen } })), regions, row("Dimensione stack", stack), row("Dimensione heap", heap), h("div", { class: "btnrow" }, h("button", { class: "primary", text: t("Applica"), on: { click: apply } })), out);
  if (file.value) load();
  return el;
}

// ---- scheda compilazione (UserConfig.cmake)
const UC = [["USER_COMPILE_OPTIMIZATION_LEVEL", "Livello di ottimizzazione", "enum", ["-O0", "-O1", "-O2", "-O3", "-Os", "-Og"]], ["USER_COMPILE_DEFINITIONS", "Simboli del preprocessore (-D)", "list"], ["USER_INCLUDE_DIRECTORIES", "Cartelle include (-I)", "list"], ["USER_COMPILE_OTHER_FLAGS", "Altre opzioni del compilatore", "list"], ["USER_LINK_LIBRARIES", "Librerie (-l)", "list"], ["USER_LINK_DIRECTORIES", "Cartelle librerie (-L)", "list"], ["USER_LINK_OTHER_FLAGS", "Altre opzioni del linker", "list"], ["USER_LINKER_SCRIPT", "Linker script", "string"]];
function buildTab(st) {
  const el = h("div", { class: "form zynq" }); const file = inp(st.found.userConfig || ""); const fields = {}; const box = h("div");
  el.append(h("div", { class: "form-info", text: t("Impostazioni dell'applicazione (UserConfig.cmake, come «C/C++ Build Settings» di Vitis). Una voce per riga.") }));
  
  const draw = (entries) => {
    clear(box); const m = Object.fromEntries(entries.map((e) => [e.name, e.values]));
    const warn = h("label", { class: "chk" }); void warn;
    for (const [k, label, type, opts] of UC) {
      const v = m[k] || []; let i;
      if (type === "enum") i = sel(opts, v[0] || "-O0"); else if (type === "string") i = inp(v[0] || ""); else i = area(v.join("\n"), 2);
      fields[k] = { i, type }; box.append(row(label, i));
    }
    for (const [k, label] of [["USER_COMPILE_WARNINGS_ALL", "Tutti gli avvisi (-Wall)"], ["USER_COMPILE_WARNINGS_EXTRA", "Avvisi extra (-Wextra)"], ["USER_COMPILE_WARNINGS_AS_ERRORS", "Avvisi come errori (-Werror)"]]) {
      const c = chk(label, (m[k] || [])[0] === "ON" || (m[k] || [])[0] === "TRUE" || (m[k] || [])[0] === "1"); fields[k] = { i: c.i, type: "bool" }; box.append(c.el);
    }
  };
  const load = async () => { try { const r = await z("ucRead", { file: file.value.trim() }); draw(r.entries); } catch (e) { toast(e.message, "error"); } };
  const save = async () => {
    const values = {};
    for (const [k, f] of Object.entries(fields)) values[k] = f.type === "bool" ? [f.i.checked ? "ON" : "OFF"] : f.type === "list" ? f.i.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [f.i.value.trim()].filter(Boolean);
    try { await z("ucWrite", { file: file.value.trim(), values }); toast(`${file.value} (+ .bak)`, "info"); } catch (e) { toast(e.message, "error", 8000); }
  };
  el.append(fileRow("UserConfig.cmake", file), h("div", { class: "btnrow" }, h("button", { text: t("Leggi"), on: { click: load } }), h("button", { class: "primary", text: t("Applica"), on: { click: save } })), box);
  if (file.value) load(); else box.append(h("div", { class: "form-info", text: t("Nessun UserConfig.cmake trovato: indicane il percorso.") })); 
  return el;
}

// ---- scheda BSP
function bspTab(st) {
  const el = h("div", { class: "form zynq" }); const ws = inp(root()), pl = inp(""), flavor = sel([["unified", "Vitis Unified IDE (python)"], ["classic", "Vitis classic (xsct)"]], "unified"), libs = inp("xilffs"), extra = inp("");
  const cores = (st.platforms && st.platforms[st.cfg.platform] ? st.platforms[st.cfg.platform].cores : [{ id: "a9-0", label: "Cortex-A9 #0", cpu: "ps7_cortexa9_0" }]);
  const cpu = sel(cores.map((c) => [c.cpu, c.label + " (" + c.cpu + ")"]), cores[0].cpu);
  const uart = st.cfg.platform === "zynqmp" ? "psu_uart_1" : st.cfg.platform === "microblaze" ? "axi_uartlite_0" : "ps7_uart_1";
  const si = inp(uart), so = inp(uart);
  el.append(row("Formato", flavor), row("Cartella workspace", ws), row("Piattaforma", pl), row("Processore", cpu), row("Stdin", si), row("Stdout", so), row("Librerie (separate da virgola)", libs), row("Opzioni del compilatore extra", extra),
    h("div", { class: "btnrow" }, h("button", { class: "primary", text: t("Genera BSP"), on: { click: async () => { try { const r = await z("bsp", { opts: { flavor: flavor.value, workspace: ws.value.trim(), platform: pl.value.trim(), target: st.cfg.platform, cpu: cpu.value, stdin: si.value.trim(), stdout: so.value.trim(), extraFlags: extra.value.trim(), libs: libs.value.split(",").map((s) => s.trim()).filter(Boolean) } }); st.close(); await runScript("AMD: BSP", r); } catch (e) { toast(e.message, "error", 8000); } } } })));
  return el;
}

// ---- scheda nuova applicazione
function newTab(st) {
  const el = h("div", { class: "form zynq" }); const ws = inp(root()), xsa = inp(st.found.xsa || ""), pl = inp(st.cfg.platform === "zynqmp" ? "zynqmp_platform" : st.cfg.platform === "microblaze" ? "microblaze_platform" : "zynq_platform"), app = inp("hello_world_app"), flavor = sel([["unified", "Vitis Unified IDE (python)"], ["classic", "Vitis classic (xsct)"]], "unified");
  const cores = (st.platforms && st.platforms[st.cfg.platform] ? st.platforms[st.cfg.platform].cores : [{ id: "a9-0", label: "Cortex-A9 #0", cpu: "ps7_cortexa9_0" }]);
  const cpu = sel(cores.map((c) => [c.cpu, c.label + " (" + c.cpu + ")"]), cores[0].cpu);
  const templates = [["hello_world", "Hello World"], ["empty_application", "Empty Application"], ...(st.cfg.platform === "zynq7000" ? [["zynq_fsbl", "Zynq FSBL"]] : st.cfg.platform === "zynqmp" ? [["zynqmp_fsbl", "ZynqMP FSBL"], ["zynqmp_pmufw", "ZynqMP PMU Firmware"]] : []), ["peripheral_tests", "Peripheral Tests"], ["memory_tests", "Memory Tests"], ["lwip_echo_server", "lwIP Echo Server"], ["dhrystone", "Dhrystone"], ["freertos_hello_world", "FreeRTOS Hello World"]];
  const tpl = sel(templates, "hello_world");
  el.append(row("Formato", flavor), row("Cartella workspace", ws), fileRow("File XSA", xsa), row("Piattaforma", pl), row("Processore", cpu), row("Applicazione", app), row("Modello", tpl),
    h("div", { class: "btnrow" }, h("button", { class: "primary", text: t("Crea"), on: { click: async () => { try { const r = await z("newapp", { opts: { flavor: flavor.value, workspace: ws.value.trim(), xsa: xsa.value.trim(), platform: pl.value.trim(), target: st.cfg.platform, cpu: cpu.value, app: app.value.trim(), template: tpl.value } }); st.close(); await runScript("AMD: " + app.value, r); } catch (e) { toast(e.message, "error", 8000); } } } })));
  return el;
}

// ---- scheda immagine di boot
function bootTab(st) {
  const el = h("div", { class: "form zynq" });
  const lines = [st.found.fsbl, st.found.bitstream, st.found.elfs[0]].filter(Boolean).join("\n");
  const parts = area(lines, 5), out = inp(root() ? root() + "/BOOT.bin" : "BOOT.bin");
  el.append(row("Partizioni (una per riga: file [;attributo=valore;…])", parts), fileRow("File di uscita (BOOT.bin)", out),
    h("div", { class: "btnrow" }, h("button", { class: "primary", text: t("Crea immagine"), on: { click: async () => {
      try {
        const partitions = parts.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => { const [file, ...a] = l.split(";"); const attrs = {}; for (const p of a) { const [k, v] = p.split("="); if (k && v !== undefined) attrs[k.trim()] = v.trim(); } return { file: file.trim(), attrs }; });
        const r = await z("bif", { partitions, output: out.value.trim(), platform: st.cfg.platform }); st.close(); await runScript("bootgen", r);
      } catch (e) { toast(e.message, "error", 8000); }
    } } })));
  return el;
}

async function workbench(start = 0) {
  if (!root()) return toast(t(X.noRoot), "info");
  const [found, saved, platforms] = await Promise.all([z("discover").catch(() => ({ elfs: [] })), z("loadLaunch").catch(() => null), z("platforms").catch(() => ({}))]);
  const base = saved || {};
  if (!saved) { base.platform = found.platform || "zynq7000"; base.bitstream = found.bitstream; base.hwXsa = found.xsa; base.ps7init = found.ps7init || found.psuinit || ""; base.fsbl = found.fsbl; base.apps = [{ core: 0, elf: found.elfs[0] || "", download: true, stopAt: "main" }]; }
  const st = { platforms, found: { ...found, elfs: found.elfs || [] }, cfg: { platform: "zynq7000", host: "localhost", port: 3121, cable: "", resetSystem: true, programFpga: true, bitstream: "", hwXsa: "", initFlow: "ps7init", ps7init: "", runPs7Init: true, runPs7PostConfig: true, fsbl: "", fsblWaitMs: 5000, forceMemAccess: true, apps: [], preScript: "", postScript: "", serverPort: 3000, ...base }, close: () => {} };
  st.cfg.apps = st.cfg.apps && st.cfg.apps.length ? st.cfg.apps : [{ core: 0, elf: "", download: true, stopAt: "main" }];
  const tabs = [[X.tabRun, runTab], [X.tabLink, linkTab], [X.tabBuild, buildTab], [X.tabBsp, bspTab], [X.tabNew, newTab], [X.tabBoot, bootTab]];
  const body = h("div", { class: "zynq-wb" }); const bar = h("div", { class: "zynq-tabs" }); const page = h("div", { class: "zynq-page" });
  let cur = start;
  const show = (i) => { cur = i; clear(page); [...bar.children].forEach((b, j) => b.classList.toggle("active", i === j)); page.append(tabs[i][1](st)); };
  tabs.forEach(([name], i) => bar.append(h("button", { class: "tab", text: t(name), on: { click: () => show(i) } })));
  const plSel = h("select", { class: "tb-sel", title: t("Piattaforma AMD: cambia i core disponibili e il linker script standard"), on: { change: async (e) => {
    st.cfg.platform = e.target.value;
    const n = (platforms[st.cfg.platform] || { cores: [{}] }).cores.length;
    st.cfg.apps = st.cfg.apps.filter((a) => a.core < n);
    if (!st.cfg.apps.length) st.cfg.apps = [{ core: 0, elf: "", download: true, stopAt: "main" }];
    try { await z("saveLaunch", { config: st.cfg }); } catch (err) { toast(err.message, "error"); }
    show(cur);
  } } }, ...Object.entries(platforms).map(([id, p]) => h("option", { value: id, text: p.label, selected: id === st.cfg.platform })));
  const head = h("div", { class: "zynq-head" }, h("span", { class: "form-info", text: t("Piattaforma") }), plSel);
  body.append(head, bar, page);
  const m = modal({ title: t(X.title), body, width: 820, onClose: () => { wbOpen = false; }, buttons: [{ label: t("Strumenti AMD"), onClick: () => runCommand("tools.detect") }, { label: t("Chiudi"), primary: true, onClick: (c) => c(true) }] });
  
  wbOpen = true;
  st.close = () => { wbOpen = false; m.close(); };
  show(start);
}

/** Avvia il debug AMD con le ultime impostazioni salvate dal banco di lavoro, senza aprire la finestra.
 *  Se non ci sono impostazioni salvate, o non sono valide (ELF mancante, ecc.), apre il banco alla scheda Run/Debug. */
export async function amdDebug() {
  if (wbOpen) return; // banco già aperto: niente seconda finestra (evita il lampeggio)
  if (!root()) return toast(t(X.noRoot), "info");
  let saved = null;
  try { saved = await z("loadLaunch"); } catch (e) { saved = null; }
  if (saved && saved.apps && saved.apps.length) {
    try {
      const errs = await z("validate", { config: saved, mode: "debug" });
      if (!errs.length) {
        const r = await z("prepare", { config: saved, mode: "debug" });
        if (!r.found) return toast(`xsdb ${t(X.notFound)}`, "warn", 8000);
        await setDebugConfig(r.plan, root());
        return startDebug({ fromWorkbench: true });
      }
      toast(errs[0], "warn", 7000); // impostazioni salvate non utilizzabili: le correggi nel banco
    } catch (e) { toast(e.message, "error", 8000); }
  }
  workbench(0);
}

export function initZynq() {
  registerCommand("zynq.open", "AMD: banco di lavoro (Zynq-7000, ZynqMP, MicroBlaze)…", () => workbench(0));
  registerCommand("zynq.debug", "AMD: avvia il debug (banco di lavoro)…", amdDebug);
  registerCommand("zynq.linker", "AMD: linker script…", () => workbench(1));
  registerCommand("zynq.build", "AMD: impostazioni di compilazione…", () => workbench(2));
  registerCommand("zynq.bsp", "AMD: impostazioni BSP…", () => workbench(3));
  registerCommand("zynq.newapp", "AMD: nuova applicazione da XSA…", () => workbench(4));
  registerCommand("zynq.boot", "AMD: crea immagine di boot…", () => workbench(5));
  void rel; void exes;
}
