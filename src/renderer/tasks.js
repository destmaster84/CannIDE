// Compilazione (CMake), test, analisi, nuovo progetto firmware e gestione toolchain.
import { h, clear, toast, formDialog, promptDialog, infoDialog, choiceDialog, modal } from "./ui.js";
import probesLib from "../../lib/probes.js";
import { setDebugConfig } from "./state.js";
import { S, api, emit, on, registerCommand, saveSettings } from "./state.js";
import { runTask, killTask, setProblems, showPanel, output } from "./panels.js";
import { joinPath } from "./util.mjs";

let currentTask = null;
on("task", (t) => { currentTask = t.running ? t : null; });

export async function refreshPresets() {
  S.presets = S.root ? await api.invoke("cmake:presets", S.root) : { configure: [], build: [], test: [] };
  if (S.presets.error) S.presets = { configure: [], build: [], test: [] };
  if (!S.presets.configure.includes(S.settings.preset)) await saveSettings({ preset: S.presets.configure[0] || "" });
  emit("presets", null);
}
const preset = () => S.settings.preset || "";
const buildDir = () => (preset() ? joinPath(S.root, "build", preset()) : joinPath(S.root, "build"));
const needRoot = () => { if (!S.root) { toast("Apri prima una cartella di progetto", "warn"); return false; } return true; };

async function parseBuild(res, source = "compilatore") {
  const list = await api.invoke("analysis:parse", { tool: "compiler", text: res.all, root: S.root, bases: [buildDir(), S.root] });
  setProblems("build", Array.isArray(list) ? list : []);
  if (Array.isArray(list) && list.some((p) => p.severity === "error")) showPanel("problems");
}

// ---------- verifica dell'ambiente ----------
const cmdOnly = (hint) => hint.split(/\s{2,}|\s+[—(]/)[0].trim();
export async function showDoctor() {
  const d = await api.invoke("env:doctor");
  if (d.error) return toast(d.error, "error");
  const rows = d.tools.map((t) => h("tr", {}, h("td", { class: t.found ? "ok-c" : t.required ? "bad-c" : "warn-c", text: t.found ? "✔" : t.required ? "✖" : "○" }), h("td", { text: t.name }), h("td", { class: "mono", text: t.found ? `${t.version || ""}  ${t.found}` : "non trovato" }), h("td", { class: "form-info", text: t.found ? t.why : `${t.why}${t.hint ? "\n→ " + t.hint : ""}` })));
  const missing = d.tools.filter((t) => !t.found && t.hint && !/^(non |incluso)/.test(t.hint));
  const body = h("div", {}, h("div", { class: "form-info", text: `Sistema: ${d.platform}   ·   Generatore CMake in uso: ${d.generator || (d.platform === "win32" ? "scelto da CMake (Visual Studio, se installato)" : "nessuno disponibile")}\n✔ presente   ✖ obbligatorio e mancante   ○ facoltativo e mancante\nDopo l'installazione riavvia l'IDE, così rilegge il PATH.` }), h("table", { class: "tbl" }, h("tbody", {}, ...rows)));
  return new Promise((resolve) => modal({ title: "Ambiente di sviluppo", width: 860, body, onClose: resolve, buttons: [
    { label: "Copia comandi di installazione", onClick: () => { api.copy(missing.map((t) => cmdOnly(t.hint)).join("\n")); toast("Comandi copiati negli appunti", "info"); } },
    { label: "Ricontrolla", onClick: (c) => { c(null); setTimeout(showDoctor, 50); } }, { label: "Chiudi", primary: true, onClick: (c) => c(true) }] }));
}

export async function chooseGenerator() {
  const opts = [["auto", "Automatico (consigliato): Ninja se c'è, altrimenti make"], ["Ninja", "Ninja"], ["MinGW Makefiles", "MinGW Makefiles (mingw32-make)"], ["Unix Makefiles", "Unix Makefiles (make)"], ["NMake Makefiles", "NMake Makefiles (Visual Studio, riga di comando)"], ["Visual Studio 17 2022", "Visual Studio 17 2022 (MSBuild)"]];
  const r = await formDialog({ title: "Generatore CMake", okLabel: "Applica", fields: [{ type: "info", label: "Il generatore decide con quale strumento CMake compila. Cambiandolo, la cartella build del progetto viene riconfigurata da zero." }, { key: "g", label: "Generatore", type: "select", options: opts.map(([v, l]) => ({ value: v, label: l })), value: S.settings.cmakeGenerator || "auto" }] });
  if (!r) return;
  const res = await api.invoke("cmake:setGenerator", { root: S.root, generator: r.g });
  if (res.error) return toast(res.error, "error");
  S.settings.cmakeGenerator = r.g;
  toast(`Generatore: ${res.generator || "predefinito di CMake"}. Esegui di nuovo «Configura».`, "info", 6000);
}

/** Analizza un configure fallito e propone la correzione. Ritorna "retry" se conviene riprovare. */
async function diagnoseCMake(res) {
  const a = await api.invoke("env:analyze", { text: res.all, code: res.code });
  if (a.error) return null;
  if (a.noCMake) { toast("CMake non trovato", "error"); await showDoctor(); return "doctor"; }
  if (a.msbuild) {
    const c = await choiceDialog("Errore del generatore Visual Studio (MSBuild)", "CMake sta usando il generatore «Visual Studio» (MSBuild) e questo ha dato errore: di solito Visual Studio o i Build Tools sono incompleti oppure di versioni incoerenti.\n\nSoluzione più semplice: usa Ninja con un compilatore MinGW (winget install Ninja-build.Ninja e winget install BrechtSanders.WinLibs.POSIX.UCRT, poi riavvia l'IDE) e scegli il generatore «Ninja» o «MinGW Makefiles».", ["Scegli un altro generatore…", "Verifica ambiente", "Annulla"]);
    if (c === 0) await chooseGenerator(); else if (c === 1) await showDoctor();
    return "handled";
  }
  if (a.missingGenerator || a.generatorMismatch) {
    const d = await api.invoke("env:doctor");
    const name = a.missingGenerator || "il generatore dei preset";
    const alt = d.generator && d.generator !== a.missingGenerator ? d.generator : null;
    const msg = alt ? `CMake non trova «${name}», ma sul tuo sistema è disponibile «${alt}». Posso correggere i preset del progetto in modo che usino il generatore disponibile e riprovare subito.` : `CMake non trova «${name}» e non ho trovato alternative (make). Installa Ninja oppure un make: ti mostro come.`;
    const c = await choiceDialog("Generatore CMake non disponibile", msg, alt ? ["Correggi i preset e riprova", "Verifica ambiente", "Annulla"] : ["Verifica ambiente", "Annulla"]);
    if (alt && c === 0) { const r = await api.invoke("cmake:fixGenerator", { root: S.root }); if (r.error) { toast(r.error, "error"); return null; } toast(`Preset aggiornati (${r.fixed.join(", ") || "nessuna modifica"}): uso «${r.generator}»`, "info"); return "retry"; }
    if (c === (alt ? 1 : 0)) await showDoctor();
    return "handled";
  }
  if (a.noCompiler) { toast("Compilatore C/C++ non trovato", "error"); await showDoctor(); return "doctor"; }
  return null;
}

const optsKey = () => S.root || "";
const projectOpts = () => ((S.settings.buildOpts || {})[optsKey()]) || {};

const lines = (v) => String(v || "").split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
async function buildOptionsDialog() {
  if (!needRoot()) return;
  const o = projectOpts();
  const opt = (arr, labels = {}) => arr.map((v) => ({ value: v, label: v ? (labels[v] || v) : "(predefinito del progetto)" }));
  const w = (o.warnings || []);
  const WARN = ["-Wall", "-Wextra", "-Wpedantic", "-Wshadow", "-Wconversion", "-Wformat=2", "-Werror"];
  const SAN = ["address", "undefined", "thread", "leak"];
  const fam = (S.project && S.project.family) || "host";
  const schema = fam === "host" ? null : await api.invoke("proj:schema", { family: fam }).catch(() => null);
  const famOpts = ((S.project && S.project.descriptor && S.project.descriptor.build) || {});
  const famFields = schema ? schema.groups.flatMap((g) => [{ key: "h_" + g.title, type: "info", label: "— " + g.title + " —" }, ...g.fields.map((f) => ({
    key: "f_" + f.key, label: f.label,
    value: (() => { const v = famOpts[f.key] !== undefined ? famOpts[f.key] : f.value; return Array.isArray(v) ? v.join(" ") : v; })(),
    ...(f.type === "select" ? { type: "select", options: f.options } : f.type === "check" ? { type: "check" } : f.type === "multi" ? { type: "text", hint: "separati da spazio" } : { type: "text" }),
    ...(f.hint ? { hint: f.hint } : {}),
  }))]) : [];
  const fields = [
    { key: "i0", type: "info", label: schema ? `Opzioni della toolchain «${schema.label}» del progetto (salvate in .cannide/project.json). Le opzioni CMake qui sotto restano valide per la configurazione.` : "Le opzioni valgono per la configurazione CMake del progetto e vengono passate come -D... (sopra al preset). Dopo la modifica il progetto viene riconfigurato." },
    ...famFields,
    ...(schema ? [{ key: "h_cmake", type: "info", label: "— CMake —" }] : []),
    { key: "buildType", label: "Tipo di build", type: "select", options: opt(["", "Debug", "Release", "RelWithDebInfo", "MinSizeRel"]), value: o.buildType || "" },
    { key: "opt", label: "Ottimizzazione", type: "select", options: opt(["", "-O0", "-Og", "-O1", "-O2", "-O3", "-Os", "-Oz"]), value: o.opt || "" },
    { key: "debug", label: "Informazioni di debug", type: "select", options: opt(["", "-g0", "-g1", "-g", "-g3", "-ggdb"]), value: o.debug || "" },
    { key: "cStd", label: "Standard C", type: "select", options: opt(["", "99", "11", "17", "23"]), value: o.cStd || "" },
    { key: "cxxStd", label: "Standard C++", type: "select", options: opt(["", "11", "14", "17", "20", "23"]), value: o.cxxStd || "" },
    ...WARN.map((x) => ({ key: "w" + x, type: "check", label: "Avvisi: " + x, value: w.includes(x) })),
    ...SAN.map((x) => ({ key: "s" + x, type: "check", label: "Sanitizer: " + x, value: (o.sanitizers || []).includes(x) })),
    { key: "lto", type: "check", label: "Ottimizzazione al link (LTO)", value: !!o.lto },
    { key: "gcSections", type: "check", label: "Rimuovi sezioni inutilizzate (-ffunction-sections / --gc-sections)", value: !!o.gcSections },
    { key: "mapFile", type: "check", label: "Genera il file .map al link", value: !!o.mapFile },
    { key: "defines", label: "Definizioni (-D), separate da virgola o a capo", type: "textarea", rows: 2, value: (o.defines || []).join("\n"), hint: "DEBUG, F_CPU=16000000" },
    { key: "includes", label: "Cartelle include (-I)", type: "textarea", rows: 2, value: (o.includes || []).join("\n") },
    { key: "libs", label: "Librerie da collegare (-l o percorso)", type: "textarea", rows: 2, value: (o.libs || []).join("\n"), hint: "m, pthread" },
    { key: "linkerScript", label: "Linker script (-T)", value: o.linkerScript || "" },
    { key: "cflags", label: "Flag aggiuntivi C", value: o.cflags || "" },
    { key: "cxxflags", label: "Flag aggiuntivi C++", value: o.cxxflags || "" },
    { key: "ldflags", label: "Flag aggiuntivi del linker", value: o.ldflags || "" },
    { key: "extraCmake", label: "Argomenti CMake aggiuntivi (uno per riga, es. -DFOO=ON)", type: "textarea", rows: 2, value: (o.extraCmake || []).join("\n") },
  ];
  const r = await formDialog({ title: schema ? `Opzioni di compilazione e link — ${schema.label}` : "Opzioni di compilazione e link", fields, width: 640, okLabel: "Applica" });
  if (!r) return;
  if (schema) {
    const nextFam = {};
    for (const g of schema.groups) for (const f of g.fields) { const v = r["f_" + f.key]; nextFam[f.key] = f.type === "multi" ? String(v || "").split(/\s+/).filter(Boolean) : v === undefined ? f.value : v; }
    await api.invoke("proj:save", { root: S.root, data: { build: nextFam } });
    if (S.fn.loadProjectDescriptor) await S.fn.loadProjectDescriptor(S.root);
    const fl = await api.invoke("proj:flags", { family: fam, opts: nextFam });
    toast("Opzioni della toolchain salvate" + (fl && fl.cflags ? ": " + fl.cflags : ""), "info", 8000);
  }
  const next = { buildType: r.buildType, opt: r.opt, debug: r.debug, cStd: r.cStd, cxxStd: r.cxxStd, warnings: WARN.filter((x) => r["w" + x]), sanitizers: SAN.filter((x) => r["s" + x]), lto: r.lto, gcSections: r.gcSections, mapFile: r.mapFile, defines: lines(r.defines), includes: lines(r.includes), libs: lines(r.libs), linkerScript: r.linkerScript.trim(), cflags: r.cflags, cxxflags: r.cxxflags, ldflags: r.ldflags, extraCmake: lines(r.extraCmake) };
  const chk = await api.invoke("buildopts:args", next);
  if (chk && chk.error) return toast(chk.error, "error");
  if (chk.errors && chk.errors.length) return toast("Opzioni non valide: " + chk.errors[0], "error", 8000);
  await saveSettings({ buildOpts: { ...(S.settings.buildOpts || {}), [optsKey()]: next } });
  toast("Opzioni salvate: " + chk.text, "info");
  await cmakeConfigure();
}

async function optionArgs() {
  const o = projectOpts();
  if (!Object.keys(o).length) return [];
  const r = await api.invoke("buildopts:args", o);
  return r && Array.isArray(r.args) && !(r.errors && r.errors.length) ? r.args : [];
}

async function cmakeConfigure(retry = true) {
  if (!needRoot()) return false;
  const args = [...(preset() ? ["--preset", preset()] : ["-S", ".", "-B", "build"]), ...(await optionArgs())];
  const res = await runTask({ title: "CMake configure", cmd: "cmake", args, cwd: S.root });
  await parseBuild(res);
  if (res.code === 0) { toast("Configurazione completata", "info"); if (S.fn.restartLsp) S.fn.restartLsp(); return true; }
  toast("Configurazione fallita (vedi Output)", "error");
  const next = await diagnoseCMake(res);
  if (next === "retry" && retry) return cmakeConfigure(false);
  return false;
}
async function cmakeBuild() {
  if (!needRoot()) return false;
  await S.fn.saveAll();
  const st = await api.invoke("fs:stat", buildDir());
  if (!st || st.error || !st.isDir) { toast("Il progetto non è ancora configurato: eseguo prima la configurazione", "info"); if (!(await cmakeConfigure())) return false; }
  const args = preset() && S.presets.build.includes(preset()) ? ["--build", "--preset", preset()] : ["--build", buildDir()];
  const res = await runTask({ title: "CMake build", cmd: "cmake", args, cwd: S.root });
  await parseBuild(res);
  if (res.code === -1) { await showDoctor(); return false; }
  toast(res.code === 0 ? "Compilazione riuscita" : "Compilazione fallita (vedi Problemi)", res.code === 0 ? "info" : "error");
  if (S.fn.refreshExplorer) S.fn.refreshExplorer();
  return res.code === 0;
}
async function ctestRun() {
  if (!needRoot()) return false;
  const args = preset() && S.presets.test.includes(preset()) ? ["--preset", preset(), "--output-on-failure"] : ["--test-dir", buildDir(), "--output-on-failure"];
  const res = await runTask({ title: "CTest", cmd: "ctest", args, cwd: S.root });
  toast(res.code === 0 ? "Test superati" : "Test falliti (vedi Output)", res.code === 0 ? "info" : "error");
  return res;
}

// ---------- analisi ----------
async function findCompileDb() {
  for (const d of [buildDir(), joinPath(S.root, "build", "debug"), joinPath(S.root, "build"), S.root]) { const p = joinPath(d, "compile_commands.json"); const st = await api.invoke("fs:stat", p); if (st && !st.error) return p; }
  return null;
}
async function cppcheck() {
  if (!needRoot()) return;
  const db = await findCompileDb();
  if (!db) return toast("compile_commands.json non trovato: esegui prima 'Configura (CMake)'", "warn");
  const res = await runTask({ title: "cppcheck", cmd: "cppcheck", args: [`--project=${db}`, "--enable=warning,style,performance,portability", "--inline-suppr", "--suppress=missingIncludeSystem", "--template={file}|{line}|{column}|{severity}|{id}|{message}"], cwd: S.root });
  if (res.code === -1) return toast("cppcheck non trovato: installalo e riprova", "error");
  const list = await api.invoke("analysis:parse", { tool: "cppcheck", text: res.all, root: S.root });
  setProblems("cppcheck", Array.isArray(list) ? list : []);
  toast(`cppcheck: ${Array.isArray(list) ? list.length : 0} segnalazioni`, "info"); showPanel("problems");
}
async function valgrind() {
  if (!needRoot()) return;
  const exe = await api.invoke("dlg:pickFile", { title: "Eseguibile da analizzare con Valgrind" });
  if (!exe) return;
  const xml = joinPath(S.info.userData, "valgrind.xml");
  const res = await runTask({ title: "Valgrind", cmd: "valgrind", args: ["--xml=yes", `--xml-file=${xml}`, "--leak-check=full", "--track-origins=yes", "--error-exitcode=0", exe], cwd: S.root });
  if (res.code === -1) return toast("Valgrind non disponibile su questo sistema", "error");
  const f = await api.invoke("fs:read", xml);
  if (!f || f.error || !f.text) return toast("Valgrind non ha prodotto risultati", "error");
  const list = await api.invoke("analysis:parse", { tool: "valgrind", text: f.text, root: S.root });
  setProblems("valgrind", Array.isArray(list) ? list : []);
  toast(`Valgrind: ${Array.isArray(list) ? list.length : 0} problemi nel tuo codice`, "info"); showPanel("problems");
}
async function sanitizers() {
  if (!needRoot()) return;
  const names = S.presets.configure.filter((n) => ["asan", "ubsan", "tsan"].includes(n));
  if (!names.length) return toast("Nessun preset asan/ubsan/tsan: crea un progetto 'host' con Nuovo progetto firmware", "warn");
  const r = await formDialog({ title: "Esegui con sanitizer", fields: [{ key: "p", label: "Preset", type: "select", options: names, value: names[0] }], okLabel: "Esegui" });
  if (!r) return;
  await saveSettings({ preset: r.p });
  if (!(await cmakeConfigure()) || !(await cmakeBuild())) return;
  const res = await ctestRun();
  const list = await api.invoke("analysis:parse", { tool: "sanitizer", text: res.all, root: S.root, bases: [buildDir()] });
  setProblems("sanitizer", Array.isArray(list) ? list : []);
  toast(Array.isArray(list) && list.length ? `${list.length} problemi rilevati dal sanitizer` : "Nessun problema rilevato dal sanitizer", list && list.length ? "error" : "info");
}
async function coverage() {
  if (!needRoot()) return;
  if (!S.presets.configure.includes("coverage")) return toast("Preset 'coverage' mancante (progetto host CannIDE)", "warn");
  await saveSettings({ preset: "coverage" });
  if (!(await cmakeConfigure()) || !(await cmakeBuild())) return;
  await ctestRun();
  const res = await runTask({ title: "gcovr", cmd: "gcovr", args: ["--root", ".", "--object-directory", "build/coverage", "--exclude-directories", ".*CompilerId.*", "--filter", "src/", "--print-summary", "--html-details", "build/coverage/index.html"], cwd: S.root });
  if (res.code !== 0) return toast(res.code === -1 ? "gcovr non trovato: installalo (pip install gcovr)" : "Copertura non riuscita", "error");
  const m = /lines: ([\d.]+)%/.exec(res.all);
  const c = await choiceDialog("Copertura del codice", `Copertura righe: ${m ? m[1] + "%" : "calcolata"}`, ["Apri report", "Chiudi"]);
  if (c === 0) api.invoke("shell:open", joinPath(S.root, "build", "coverage", "index.html"));
}

// ---------- nuovo progetto firmware ----------
const TARGETS = [["host", "Applicazione nativa (architettura del computer) con test, sanitizer e copertura"], ["host-x64", "Applicazione nativa x86-64 (64 bit), debuggabile in locale"], ["host-x86", "Applicazione nativa x86 (32 bit), debuggabile in locale (serve gcc-multilib o toolchain i686)"], ["cortex-m", "Cortex-M bare-metal (startup e linker script generati)"], ["zynqmp-a53", "Zynq UltraScale+ Cortex-A53 bare-metal"], ["zynqmp-r5", "Zynq UltraScale+ Cortex-R5 bare-metal"], ["zynq-a9", "Zynq-7000 Cortex-A9 bare-metal"], ["linux-aarch64", "Applicazione Linux aarch64 (cross-compile)"]];
export async function presetDebug(res, r) {
  try {
    const exe = res.root.replace(/\\/g, "/") + "/build/debug/" + r.name;
    if (r.target.startsWith("host")) return setDebugConfig({ type: "native", program: exe + (S.info.platform === "win32" ? ".exe" : ""), args: "", stopAtMain: true }, res.root);
    if (!r.probe) return;
    const t = r.otarget.trim(); const params = {};
    if (t) { if (["jlink-gdbserver"].includes(r.probe)) params.device = t; else params.target = t; }
    const cfg = probesLib.buildConfig(r.probe, params, { platform: S.info.platform });
    await setDebugConfig({ ...cfg, program: exe + ".elf", gdbPath: res.gdb && res.gdb !== "gdb" ? res.gdb : undefined, stopAtMain: true, args: "" }, res.root);
  } catch (e) { toast("Probe non preimpostato: " + e.message, "warn", 7000); }
}
async function newFirmware() {
  const hex = (v) => (/^0x[0-9a-fA-F]+$/.test(v) ? null : "valore esadecimale 0x…");
  const num = (v) => (/^\d{1,5}$/.test(v) ? null : "numero");
  const r = await formDialog({ title: "Nuovo progetto", width: 560, okLabel: "Crea…", fields: [
    { key: "name", label: "Nome", value: "app", validate: (v) => (/^[A-Za-z][A-Za-z0-9_-]*$/.test(v) ? null : "lettere, numeri, _ e -") },
    { key: "target", label: "Tipo", type: "select", options: TARGETS.map(([v, l]) => ({ value: v, label: `${v} — ${l}` })), value: "host" },
    { key: "core", label: "Core (solo Cortex-M)", type: "select", options: ["cortex-m0", "cortex-m3", "cortex-m4", "cortex-m7"], value: "cortex-m4" },
    { key: "flashOrigin", label: "Origine FLASH (solo Cortex-M)", value: "0x08000000", validate: hex }, { key: "flashKB", label: "FLASH in KB", value: "256", validate: num },
    { key: "ramOrigin", label: "Origine RAM", value: "0x20000000", validate: hex }, { key: "ramKB", label: "RAM in KB", value: "64", validate: num },
    { key: "probe", label: "Debug (solo target non nativi): probe o server", type: "select", options: [{ value: "", label: "(scelgo dopo, da Debug → Configura)" }, ...probesLib.PROBES.map((p) => ({ value: p.id, label: p.label }))], value: "" },
    { key: "otarget", label: "File target OpenOCD / target pyOCD / dispositivo J-Link (secondo il probe)", value: "", hint: "es. target/stm32f4x.cfg · stm32f407vg · STM32F407VG" },
    { key: "pinfo", type: "info", label: "Il probe scelto viene preimpostato nella configurazione di debug del progetto; potrai cambiarlo in ogni momento da «Debug → Configura e avvia…»." }] });
  if (!r) return;
  const dir = await api.invoke("dlg:openFolder");
  if (!dir) return;
  const res = await api.invoke("fw:generate", { dir, opts: r });
  if (res.error) return toast(res.error, "error");
  toast("Progetto creato in " + res.root, "info");
  await presetDebug(res, r);
  S.fn.openFolder(res.root);
}

// ---------- toolchain ----------
const profiles = () => S.settings.toolchains || [];
export async function activateToolchain(name) {
  const r = await api.invoke("tc:activate", { name, root: S.root || "" });
  if (r.error || r.ok === false) { toast("Toolchain: " + (r.error || "errore"), "error"); return false; }
  S.settings.activeToolchain = name || "";
  emit("toolchain", r);
  if (name && r.resolved && !r.resolved.cc) toast("Nessun compilatore trovato nella toolchain (controlla lo script)", "warn");
  else if (name) toast(`Toolchain «${name}» attiva`, "info");
  if (S.fn.restartLsp) S.fn.restartLsp();
  return true;
}
async function addToolchain() {
  const script = await api.invoke("dlg:pickFile", { title: "Script di ambiente della toolchain (es. settings64.sh, environment-setup-*, .bat)" });
  if (!script) return;
  const det = await api.invoke("tc:detect", { script });
  if (det.error) return toast(det.error, "error");
  const r = det.resolved || {};
  const summary = [`Tipo: ${det.kind}`, `Compilatore C:   ${r.cc || "non trovato"}`, `Compilatore C++: ${r.cxx || "non trovato"}`, `Debugger:        ${r.gdb || "non trovato"}`, `Prefisso:        ${r.prefix || "(nessuno)"}`, r.sysroot ? `Sysroot:         ${r.sysroot}` : "", `Variabili impostate dallo script: ${det.set.join(", ") || "—"}`, ...Object.entries(det.prepend).map(([k, a]) => `${k} += ${a.join(" ; ")}`)].filter(Boolean).join("\n");
  const res = await formDialog({ title: "Nuova toolchain da script", width: 640, okLabel: "Salva e attiva", fields: [
    { type: "info", label: summary }, { key: "name", label: "Nome del profilo", value: det.kind === "Script personalizzato" ? "" : det.kind, validate: (v) => (!/^[A-Za-z0-9][A-Za-z0-9 _.+-]*$/.test(v) ? "nome non valido" : profiles().some((p) => p.name === v) ? "nome già usato" : null) }] });
  if (!res) return;
  const list = [...profiles(), { name: res.name, envScript: script }];
  await saveSettings({ toolchains: list });
  await activateToolchain(res.name);
}
async function removeToolchain() {
  if (!profiles().length) return toast("Nessun profilo da rimuovere", "info");
  const r = await formDialog({ title: "Rimuovi toolchain", fields: [{ key: "n", label: "Profilo", type: "select", options: profiles().map((p) => p.name) }], okLabel: "Rimuovi" });
  if (!r) return;
  await saveSettings({ toolchains: profiles().filter((p) => p.name !== r.n) });
  if (S.settings.activeToolchain === r.n) await activateToolchain("");
  emit("toolchain", null);
}
async function toolchainInfo() {
  const i = await api.invoke("app:info");
  const t = i.tc || {};
  const r = t.resolved || {};
  await infoDialog("Toolchain attiva", [`Profilo: ${t.name || "(ambiente di sistema)"}`, `Compilatore C:   ${r.cc || "—"}`, `Compilatore C++: ${r.cxx || "—"}`, `Debugger:        ${r.gdb || "—"}`, `size:            ${r.size || "—"}`, `Prefisso:        ${r.prefix || "—"}`, r.sysroot ? `Sysroot:         ${r.sysroot}` : "", r.error ? `Errore: ${r.error}` : ""].filter(Boolean).join("\n"));
}

export function initTasks() {
  registerCommand("build.options", "Compila: opzioni di compilazione e link…", buildOptionsDialog);
  registerCommand("cmake.configure", "CMake: configura", cmakeConfigure);
  registerCommand("cmake.build", "CMake: compila", cmakeBuild, "F7");
  registerCommand("cmake.test", "CMake: esegui test (CTest)", ctestRun);
  registerCommand("cmake.generator", "CMake: scegli il generatore (Ninja, MinGW, Visual Studio…)", chooseGenerator);
  registerCommand("env.doctor", "Ambiente: verifica gli strumenti di sviluppo (CMake, compilatore, gdb…)", showDoctor);
  registerCommand("cmake.stop", "Interrompi attività in corso", () => { if (currentTask) killTask(currentTask.id); });
  registerCommand("analysis.cppcheck", "Analisi statica: cppcheck", cppcheck);
  registerCommand("analysis.valgrind", "Analisi dinamica: Valgrind", valgrind);
  registerCommand("analysis.sanitizer", "Analisi dinamica: sanitizer (ASan/UBSan/TSan)", sanitizers);
  registerCommand("analysis.coverage", "Copertura del codice (gcovr)", coverage);
  registerCommand("fw.new", "Nuovo progetto (firmware, host, Zynq)…", newFirmware);
  registerCommand("tc.add", "Toolchain: aggiungi da file di script…", addToolchain);
  registerCommand("tc.remove", "Toolchain: rimuovi profilo…", removeToolchain);
  registerCommand("tc.info", "Toolchain: informazioni", toolchainInfo);
  registerCommand("tc.none", "Toolchain: usa ambiente di sistema", () => activateToolchain(""));
  registerCommand("settings.clangd", "Impostazioni: percorso di clangd…", async () => { const p = await api.invoke("dlg:pickFile", { title: "Eseguibile clangd" }); if (p) { await saveSettings({ clangdPath: p }); toast("clangd impostato; riavvio del servizio", "info"); S.fn.restartLsp(); } });
  registerCommand("settings.kconfig", "Impostazioni: file Kconfig radice…", async () => { const p = await api.invoke("dlg:pickFile", { title: "File Kconfig radice" }); if (p) { await saveSettings({ kconfigRoot: p }); toast("Kconfig radice impostato", "info"); } });
  registerCommand("settings.kconfigVars", "Impostazioni: variabili Kconfig (SRCARCH…)", async () => { const v = await promptDialog("Variabili Kconfig", "Formato NOME=valore, separate da virgola", Object.entries(S.settings.kconfigVars || { SRCARCH: "arm64" }).map(([k, x]) => `${k}=${x}`).join(", ")); if (v === null) return; const o = {}; for (const p of v.split(",")) { const [k, ...x] = p.split("="); if (k.trim()) o[k.trim()] = x.join("=").trim(); } await saveSettings({ kconfigVars: o }); });
}
export { cmakeConfigure, cmakeBuild, ctestRun, newFirmware, addToolchain };
