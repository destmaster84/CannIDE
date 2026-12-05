"use strict";
// Banco di lavoro AMD Zynq-7000 (Cortex-A9): configurazioni Run/Debug come nella finestra «Debug Configurations» di Vitis,
// script per XSDB/XSCT/Vitis, generatore di linker script, impostazioni di compilazione (UserConfig.cmake), BSP, nuova applicazione
// e immagine di boot. Funzioni pure: non eseguono nulla (l'interfaccia lancia gli strumenti AMD installati).
// NOTA: gli strumenti AMD non erano disponibili durante lo sviluppo; le sequenze di comandi seguono la documentazione e gli script
// che Vitis genera, ma vanno verificate sulla tua installazione (gli script generati sono sempre visibili e modificabili).
const path = require("path");
const { tcl, connectTcl } = require("./programmers");

const bad = (s) => /[\r\n\0]/.test(String(s));
const HOST_RE = /^[A-Za-z0-9_.\-]{1,253}$/;
const CORES = [["a9-0", "ARM*#0", "Cortex-A9 #0"], ["a9-1", "ARM*#1", "Cortex-A9 #1"]];
const PLATFORM_IDS = ["zynq7000", "zynqmp", "microblaze"];
const STOP_AT = ["main", "entry", "none"];

// ---------------------------------------------------------------- Run / Debug
const DEFAULT_LAUNCH = {
  name: "Zynq-7000", host: "localhost", port: 3121, cable: "",
  resetSystem: true, programFpga: true, bitstream: "", hwXsa: "",
  initFlow: "ps7init", ps7init: "", runPs7Init: true, runPs7PostConfig: true, fsbl: "", fsblWaitMs: 5000, forceMemAccess: true,
  apps: [{ core: 0, elf: "", download: true, stopAt: "main" }],
  preScript: "", postScript: "", serverPort: 3000, serverCmd: "xsdbserver start -port {port}",
};
function normalizeLaunch(o = {}) {
  const c = { ...DEFAULT_LAUNCH, ...o };
  // Valori non validi NON vengono corretti in silenzio (prima un core fuori intervallo diventava il core 0 e l'ELF finiva
  // sul processore sbagliato): restano com'e' e li segnala validateLaunch. Solo un campo assente prende il default.
  if (c.platform === undefined || c.platform === null || c.platform === "") c.platform = "zynq7000";
  const n = coresOf(PLATFORM_IDS.includes(c.platform) ? c.platform : "zynq7000").length;
  c.apps = (Array.isArray(o.apps) ? o.apps : DEFAULT_LAUNCH.apps).map((a) => { const i = a.core === undefined || a.core === null || a.core === "" ? 0 : Number(a.core); return { core: Number.isInteger(i) ? i : -1, elf: String(a.elf || ""), download: a.download !== false, stopAt: STOP_AT.includes(a.stopAt) ? a.stopAt : "main" }; });
  c.port = Number(c.port) || 3121; c.serverPort = Number(c.serverPort) || 3000; c.fsblWaitMs = Math.max(0, Number(c.fsblWaitMs) || 0);
  for (const k of ["resetSystem", "programFpga", "runPs7Init", "runPs7PostConfig", "forceMemAccess"]) c[k] = c[k] !== false && c[k] !== "false";
  c.initFlow = c.initFlow === "fsbl" ? "fsbl" : c.initFlow === "none" ? "none" : "ps7init";
  return c;
}
function validateLaunch(c0, mode = "run") {
  const c = normalizeLaunch(c0); const errs = [];
  if (!PLATFORM_IDS.includes(c.platform)) errs.push(`piattaforma «${String(c.platform).slice(0, 40)}» sconosciuta (valide: ${PLATFORM_IDS.join(", ")})`);
  else {
    const cores = coresOf(c.platform);
    c.apps.forEach((a, k) => { if (!(a.core >= 0 && a.core < cores.length)) errs.push(`applicazione ${k + 1}: il core ${a.core < 0 ? "indicato" : a.core} non esiste su ${platformOf(c.platform).label} (core validi: 0-${cores.length - 1})`); });
  }
  if (!HOST_RE.test(c.host)) errs.push("host di hw_server non valido");
  if (c.port < 1 || c.port > 65535) errs.push("porta di hw_server non valida");
  if (c.cable && (bad(c.cable) || /["{}\[\]$\;]/.test(c.cable))) errs.push("nome del cavo JTAG non valido");
  if (c.programFpga && !c.bitstream && mode !== "attach") errs.push("manca il bitstream (.bit) oppure togli «Programma FPGA»");
  if (c.initFlow === "ps7init" && (c.runPs7Init || c.runPs7PostConfig) && !c.ps7init && mode !== "attach") errs.push("manca ps7_init.tcl (file di inizializzazione)");
  if (c.initFlow === "fsbl" && !c.fsbl && mode !== "attach") errs.push("manca l'ELF dell'FSBL");
  if (mode !== "fpga" && mode !== "attach" && !c.apps.some((a) => a.download && a.elf)) errs.push("indica almeno un'applicazione (ELF) da scaricare");
  if (mode === "debug" && !c.apps.some((a) => a.elf)) errs.push("il debug richiede un ELF");
  const cores = c.apps.filter((a) => a.download && a.elf).map((a) => a.core); if (new Set(cores).size !== cores.length) errs.push("due applicazioni sullo stesso core");
  for (const k of ["serverCmd"]) if (bad(c[k])) errs.push("comando del server non valido");
  for (const k of ["preScript", "postScript"]) if (/\0/.test(c[k])) errs.push("script non valido");
  return errs;
}
const filter = (c, name) => `targets -set -nocase -filter {name =~ "${name}"${c.cable ? ` && jtag_cable_name =~ "${c.cable}"` : ""}}`;
/** mode: run (scarica ed esegue) | debug (prepara il target e avvia il server gdb di XSDB) | fpga (solo PL) | attach (solo server gdb su target già in esecuzione) */
function launchScript(c0, { mode = "run", hwServer = "" } = {}) {
  const c = normalizeLaunch(c0); const errs = validateLaunch(c, mode); if (errs.length) throw new Error(errs[0]);
  const L = [`# Generato da CannIDE (stesse fasi di una «Debug Configuration» Vitis per Zynq-7000) — modalità: ${mode}`, ...connectTcl(c.host, c.port, hwServer)];
  if (c.preScript.trim()) L.push("# --- script utente (prima) ---", ...c.preScript.split(/\r?\n/));
  if (mode !== "attach") {
    if (c.resetSystem && mode !== "fpga") L.push(filter(c, "APU*"), "rst -system", "after 3000");
    if (c.programFpga && c.bitstream) L.push(filter(c, platformOf(c.platform).fpgaFilter), `fpga -file ${tcl(c.bitstream)}`);
    if (mode !== "fpga" || c.initFlow === "ps7init") {
      if (c.initFlow === "ps7init" && (c.runPs7Init || c.runPs7PostConfig)) {
        const P = platformOf(c.platform);
        L.push(filter(c, P.initCore));
        if (c.hwXsa) L.push(`loadhw -hw ${tcl(c.hwXsa)} -mem-ranges [list {0x40000000 0xbfffffff}]`);
        if (c.forceMemAccess) L.push("configparams force-mem-access 1");
        L.push(filter(c, P.initCore), `source ${tcl(c.ps7init)}`);
        if (c.runPs7Init && P.init) L.push(P.init);
        if (c.runPs7PostConfig && P.post) L.push(P.post);
      } else if (c.initFlow === "fsbl") {
        L.push(filter(c, coresOf(c.platform)[0][1]), "rst -processor", `dow ${tcl(c.fsbl)}`, "con", `after ${c.fsblWaitMs}`, "stop");
      }
    }
    if (mode !== "fpga") {
      for (const a of c.apps) {
        if (!a.download || !a.elf) continue;
        const core = coresOf(c.platform)[a.core];
        L.push(filter(c, core[1]));
        if (!c.resetSystem && c.initFlow !== "fsbl") L.push("rst -processor");
        L.push(`dow ${tcl(a.elf)}`);
        if (a.stopAt === "main") L.push("bpadd -addr &main");
      }
      if (c.forceMemAccess && c.initFlow === "ps7init") L.push("configparams force-mem-access 0");
    }
  }
  if (mode === "run") { for (const a of c.apps) if (a.download && a.elf) L.push(filter(c, coresOf(c.platform)[a.core][1]), "con"); }
  if (mode === "debug" || mode === "attach") {
    const first = c.apps.find((a) => a.elf) || c.apps[0]; L.push(filter(c, coresOf(c.platform)[first ? first.core : 0][1]));
    L.push(`puts "CANNIDE-READY: avvio del server sulla porta ${c.serverPort}"`, "flush stdout", c.serverCmd.replace(/\{port\}/g, String(c.serverPort)), "vwait forever");
  }
  if (c.postScript.trim()) L.push("# --- script utente (dopo) ---", ...c.postScript.split(/\r?\n/));
  if (mode === "run" || mode === "fpga") L.push("disconnect", "exit");
  return L.join("\n") + "\n";
}
/** Piano per il debugger di CannIDE: server XSDB + gdb (configurazione {type:"server"} come per gli altri probe). */
function debugPlan(c0, { xsdb = "xsdb", gdb = "", scriptFile, hwServer = "" } = {}) {
  const c = normalizeLaunch(c0); const script = launchScript(c, { mode: "debug", hwServer });
  const first = c.apps.find((a) => a.elf);
  return { script, config: { type: "server", server: { path: xsdb, args: [scriptFile || "$DIR/debug.tcl"], port: c.serverPort, remoteKind: "extended-remote", resetCmds: [], load: false, reset: false, ready: "Connect to this XSDB server|XSDB server|gdb server|listening on port", settleMs: 60000 }, program: first ? first.elf : "", gdbPath: gdb || undefined, stopAtMain: first ? first.stopAt === "main" : true, args: "" } };
}

// ---------------------------------------------------------------- linker script
const REGIONS_7Z = (ddrKB = 524288) => [["ps7_ddr_0", 0x100000, ddrKB * 1024 - 0x100000], ["ps7_ram_0", 0x0, 0x30000], ["ps7_ram_1", 0xFFFF0000, 0xFE00], ["ps7_qspi_linear_0", 0xFC000000, 0x1000000]];
const SIZE_SYMS = [["_STACK_SIZE", 0x2000], ["_HEAP_SIZE", 0x2000], ["_ABORT_STACK_SIZE", 1024], ["_SUPERVISOR_STACK_SIZE", 2048], ["_IRQ_STACK_SIZE", 1024], ["_FIQ_STACK_SIZE", 1024], ["_UNDEFINED_STACK_SIZE", 1024]];
const hx = (n) => "0x" + n.toString(16).toUpperCase();
/** Linker script standard per Zynq-7000 (stessa struttura di quello di Vitis). opts: {regions:[[nome,origine,lunghezza]], sizes:{_HEAP_SIZE:..}, assign:{text,rodata,data,bss,heap,stack,...}} */
function buildLinkerScript(opts = {}, spec = {}) {
  const regions = opts.regions || (spec.regions ? spec.regions(opts.ddrKB) : REGIONS_7Z(opts.ddrKB)); const code = opts.codeRegion || regions[0][0];
  const as = (s) => (opts.assign && opts.assign[s]) || code;
  for (const [n] of regions) if (!/^\w+$/.test(n)) throw new Error("nome di regione non valido: " + n);
  for (const s of Object.values(opts.assign || {})) if (!regions.some((r) => r[0] === s)) throw new Error("regione di memoria sconosciuta: " + s);
  const sizes = Object.fromEntries(SIZE_SYMS.map(([k, d]) => [k, (opts.sizes && opts.sizes[k]) ?? d]));
  const sec = (name, body, region, attrs = "") => `${name}${attrs} : {\n${body.split("\n").map((l) => "   " + l).join("\n")}\n} > ${region}\n`;
  const L = [`/* ${spec.title || "Linker script"} generato da CannIDE: stessa struttura di quello di Vitis. */`];
  for (const [k, v] of Object.entries(sizes)) L.push(`${k} = DEFINED(${k}) ? ${k} : ${typeof v === "number" ? hx(v) : v};`);
  L.push("", "MEMORY", "{", ...regions.map(([n, o, l]) => `   ${n} : ORIGIN = ${hx(o)}, LENGTH = ${hx(l)}`), "}", "", `ENTRY(${spec.entry || "_vector_table"})`, "", `_ENTRY_POINT = ${spec.entry || "_vector_table"};`, "", "SECTIONS", "{",
    sec(".text", "KEEP (*(.vectors))\n*(.boot)\n*(.text)\n*(.text.*)\n*(.gnu.linkonce.t.*)\n*(.plt)\n*(.gnu_warning)\n*(.gcc_execpt_table)\n*(.glue_7)\n*(.glue_7t)\n*(.vfp11_veneer)\n*(.ARM.extab)\n*(.gnu.linkonce.armextab.*)", as("text")),
    sec(".init", "KEEP (*(.init))", as("text")), sec(".fini", "KEEP (*(.fini))", as("text")),
    sec(".rodata", "__rodata_start = .;\n*(.rodata)\n*(.rodata.*)\n*(.gnu.linkonce.r.*)\n__rodata_end = .;", as("rodata")),
    sec(".data", "__data_start = .;\n*(.data)\n*(.data.*)\n*(.gnu.linkonce.d.*)\n*(.jcr)\n*(.got)\n*(.got.plt)\n__data_end = .;", as("data")),
    sec(".ctors", "__CTOR_LIST__ = .;\n___CTORS_LIST___ = .;\nKEEP (*crtbegin.o(.ctors))\nKEEP (*(EXCLUDE_FILE(*crtend.o) .ctors))\nKEEP (*(SORT(.ctors.*)))\nKEEP (*(.ctors))\n__CTOR_END__ = .;\n___CTORS_END___ = .;", as("data")),
    sec(".dtors", "__DTOR_LIST__ = .;\n___DTORS_LIST___ = .;\nKEEP (*(SORT(.dtors.*)))\nKEEP (*(.dtors))\n__DTOR_END__ = .;\n___DTORS_END___ = .;", as("data")),
    sec(".mmu_tbl", "__mmu_tbl_start = .;\n*(.mmu_tbl)\n__mmu_tbl_end = .;", as("data"), " (ALIGN(16384))"),
    sec(".ARM.exidx", "__exidx_start = .;\n*(.ARM.exidx*)\n*(.gnu.linkonce.armexidix.*.*)\n__exidx_end = .;", as("data")),
    sec(".init_array", "__init_array_start = .;\nKEEP (*(SORT(.init_array.*)))\nKEEP (*(.init_array))\n__init_array_end = .;", as("data")),
    sec(".fini_array", "__fini_array_start = .;\nKEEP (*(SORT(.fini_array.*)))\nKEEP (*(.fini_array))\n__fini_array_end = .;", as("data")),
    sec(".bss", "__bss_start__ = .;\n*(.bss)\n*(.bss.*)\n*(.gnu.linkonce.b.*)\n*(COMMON)\n. = ALIGN(4);\n__bss_end__ = .;", as("bss"), " (NOLOAD)"),
    sec(".heap", ". = ALIGN(16);\n_heap = .;\nHeapBase = .;\n_heap_start = .;\n. += _HEAP_SIZE;\n_heap_end = .;\nHeapLimit = .;", as("heap"), " (NOLOAD)"),
    sec(".stack", ". = ALIGN(16);\n_stack_end = .;\n. += _STACK_SIZE;\n. = ALIGN(16);\n_stack = .;\n__stack = _stack;\n. = ALIGN(16);\n_irq_stack_end = .;\n. += _IRQ_STACK_SIZE;\n. = ALIGN(16);\n__irq_stack = .;\n_supervisor_stack_end = .;\n. += _SUPERVISOR_STACK_SIZE;\n. = ALIGN(16);\n__supervisor_stack = .;\n_abort_stack_end = .;\n. += _ABORT_STACK_SIZE;\n. = ALIGN(16);\n__abort_stack = .;\n_fiq_stack_end = .;\n. += _FIQ_STACK_SIZE;\n. = ALIGN(16);\n__fiq_stack = .;\n_undef_stack_end = .;\n. += _UNDEFINED_STACK_SIZE;\n. = ALIGN(16);\n__undef_stack = .;", as("stack"), " (NOLOAD)"),
    "_end = .;", "}", "");
  return L.join("\n");
}

// ---------------------------------------------------------------- piattaforme AMD
const REGIONS_MP = (ddrKB = 2097152) => [["psu_ddr_0", 0x100000, ddrKB * 1024 - 0x100000], ["psu_ddr_1", 0x800000000, 0x80000000], ["psu_ocm_ram_0", 0xFFFC0000, 0x40000], ["psu_qspi_linear_0", 0xC0000000, 0x2000000]];
const REGIONS_MB = (ddrKB = 524288) => [["microblaze_ddr", 0x80000000, ddrKB * 1024], ["microblaze_bram", 0x0, 0x20000]];

const PLATFORMS = {
  zynq7000: { label: "Zynq-7000 (Cortex-A9)", cores: CORES, cpus: ["ps7_cortexa9_0", "ps7_cortexa9_1"], fpgaFilter: "xc7z*", initCore: "APU*", init: "ps7_init", post: "ps7_post_config", initFile: "ps7_init.tcl", arch: "zynq", regions: REGIONS_7Z, entry: "_vector_table", title: "Linker script per Zynq-7000 (Cortex-A9)" },
  zynqmp: { label: "Zynq UltraScale+ MPSoC (Cortex-A53 / R5)", cores: [["a53-0", "APU*#0", "Cortex-A53 #0"], ["a53-1", "APU*#1", "Cortex-A53 #1"], ["r5-0", "RPU*#0", "Cortex-R5 #0"], ["r5-1", "RPU*#1", "Cortex-R5 #1"]], cpus: ["psu_cortexa53_0", "psu_cortexa53_1", "psu_cortexr5_0", "psu_cortexr5_1"], fpgaFilter: "xczu*", initCore: "APU*", init: "psu_init", post: "psu_post_config", initFile: "psu_init.tcl", arch: "zynqmp", regions: REGIONS_MP, entry: "_vector_table", title: "Linker script per ZynqMP (Cortex-A53)" },
  microblaze: { label: "MicroBlaze", cores: [["mb-0", "MicroBlaze*#0", "MicroBlaze #0"]], cpus: ["microblaze_0"], fpgaFilter: "xc*", initCore: "MicroBlaze*#0", init: "", post: "", initFile: "", arch: "zynq", regions: REGIONS_MB, entry: "_start", title: "Linker script per MicroBlaze" },
};
const platformOf = (id) => PLATFORMS[PLATFORM_IDS.includes(id) ? id : "zynq7000"];
const coresOf = (id) => platformOf(id).cores;
/** Nome del processore usato da Vitis (xsct/vitis) per la piattaforma e l'indice di core. */
function cpuFor(platform, core = 0) {
  const P = platformOf(platform); const i = Number(core);
  return P.cpus[Number.isInteger(i) && i >= 0 && i < P.cpus.length ? i : 0];
}
/** Piattaforma dedotta dai file trovati nel progetto (psu_init -> ZynqMP, microblaze -> MicroBlaze). */
function platformFromFiles({ ps7init = "", psuinit = "", cpu = "" } = {}) {
  if (/psu_/.test(psuinit) || /^psu_/.test(cpu)) return "zynqmp";
  if (/microblaze/i.test(cpu)) return "microblaze";
  return ps7init ? "zynq7000" : "zynq7000";
}
/** Linker script standard per la piattaforma indicata (zynq7000, zynqmp, microblaze). */
function linkerScriptFor(platform, opts = {}) {
  const P = platformOf(platform);
  return buildLinkerScript(opts, { regions: P.regions, entry: P.entry, title: P.title });
}
const zynq7000LinkerScript = (opts = {}) => linkerScriptFor("zynq7000", opts);
const zynqmpLinkerScript = (opts = {}) => linkerScriptFor("zynqmp", opts);
const microblazeLinkerScript = (opts = {}) => linkerScriptFor("microblaze", opts);
const num = (s) => { const t = String(s).trim(); return /^0x[0-9a-f]+$/i.test(t) ? parseInt(t, 16) : /^\d+[KkMm]?$/.test(t) ? parseInt(t, 10) * ({ k: 1024, m: 1048576 }[t.slice(-1).toLowerCase()] || 1) : NaN; };
/** Legge un linker script: {regions:[{name,origin,length}], sizes:{_HEAP_SIZE:"0x2000"}, sections:[{name,region,line}]} */
function parseLinkerScript(text) {
  const lines = String(text).split(/\r?\n/); const out = { regions: [], sizes: {}, sections: [], entry: "" };
  let inMem = false, cur = null, depth = 0;
  lines.forEach((ln, i) => {
    if (/^\s*MEMORY\b/.test(ln)) { inMem = true; return; }
    if (inMem) { if (/^\s*\}/.test(ln)) { inMem = false; return; } const m = /^\s*(\w+)\s*(?:\([^)]*\))?\s*:\s*ORIGIN\s*=\s*([^,\s]+)\s*,\s*LENGTH\s*=\s*([^\s/]+)/i.exec(ln); if (m) out.regions.push({ name: m[1], origin: m[2], length: m[3], originN: num(m[2]), lengthN: num(m[3]) }); return; }
    const sz = /^\s*(_\w*SIZE)\s*=\s*DEFINED\(\s*\1\s*\)\s*\?\s*\1\s*:\s*([^;]+);/.exec(ln); if (sz) { out.sizes[sz[1]] = sz[2].trim(); return; }
    const en = /^\s*ENTRY\(\s*(\w+)\s*\)/.exec(ln); if (en) out.entry = en[1];
    if (/^SECTIONS\b/.test(ln)) { depth = 1; return; }
    const s = /^\s*(\.[\w.-]+)\s*(?:\([^)]*\)\s*)?:/.exec(ln); if (depth && s && !cur) cur = { name: s[1], line: -1 };
    const e = /\}\s*>\s*(\w+)/.exec(ln); if (e && cur) { cur.region = e[1]; cur.line = i; out.sections.push(cur); cur = null; }
  });
  return out;
}
/** Modifica un linker script esistente: sizes {nome: valore}, assign {".text": "regione"}. Il resto del file resta invariato. */
function applyLinkerScript(text, { sizes = {}, assign = {} } = {}) {
  const info = parseLinkerScript(text); const lines = String(text).split(/\r?\n/);
  for (const [k, v] of Object.entries(sizes)) {
    if (!/^_\w*SIZE$/.test(k)) throw new Error("simbolo non valido: " + k); if (!/^(0x[0-9a-f]+|\d+)$/i.test(String(v))) throw new Error(`valore non valido per ${k}: ${v}`);
    const i = lines.findIndex((l) => new RegExp(`^\\s*${k}\\s*=\\s*DEFINED\\(\\s*${k}\\s*\\)`).test(l));
    if (i < 0) throw new Error(`${k} non è definito in questo linker script`);
    lines[i] = lines[i].replace(/:\s*[^;]+;/, `: ${v};`);
  }
  for (const [name, region] of Object.entries(assign)) {
    if (!info.regions.some((r) => r.name === region)) throw new Error("regione di memoria sconosciuta: " + region);
    const s = info.sections.find((x) => x.name === name); if (!s) throw new Error("sezione non trovata: " + name);
    lines[s.line] = lines[s.line].replace(/(\}\s*>\s*)\w+/, `$1${region}`);
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------- UserConfig.cmake (applicazioni Vitis Unified)
const USERCONFIG_KEYS = [
  ["USER_INCLUDE_DIRECTORIES", "Cartelle include (-I)", "list"], ["USER_COMPILE_DEFINITIONS", "Simboli del preprocessore (-D)", "list"], ["USER_UNDEFINE_SYMBOLS", "Simboli da rimuovere (-U)", "list"],
  ["USER_COMPILE_OPTIMIZATION_LEVEL", "Livello di ottimizzazione", "enum:-O0,-O1,-O2,-O3,-Os,-Og,-Oz"], ["USER_COMPILE_OPTIMIZATION_OTHER_FLAGS", "Altre opzioni di ottimizzazione", "list"],
  ["USER_COMPILE_WARNINGS_ALL", "Tutti gli avvisi (-Wall)", "bool"], ["USER_COMPILE_WARNINGS_EXTRA", "Avvisi extra (-Wextra)", "bool"], ["USER_COMPILE_WARNINGS_AS_ERRORS", "Avvisi come errori (-Werror)", "bool"], ["USER_COMPILE_WARNINGS_PEDANTIC", "Pedante (-pedantic)", "bool"],
  ["USER_COMPILE_OTHER_FLAGS", "Altre opzioni del compilatore", "list"], ["USER_LINK_LIBRARIES", "Librerie (-l)", "list"], ["USER_LINK_DIRECTORIES", "Cartelle librerie (-L)", "list"], ["USER_LINK_OTHER_FLAGS", "Altre opzioni del linker", "list"], ["USER_LINKER_SCRIPT", "Linker script", "string"],
];
/** Legge i comandi set(NOME …) di un file CMake: [{name, values:[…], start, end}] (le righe di commento sono ignorate). */
function parseUserConfig(text) {
  const out = []; const re = /(^|\n)[ \t]*set\s*\(\s*([A-Za-z_][\w]*)((?:[^()"]|"(?:[^"\\]|\\.)*")*)\)/g; let m;
  while ((m = re.exec(text))) {
    const start = m.index + m[1].length; const body = m[3]; const values = [];
    const tok = /"((?:[^"\\]|\\.)*)"|([^\s"#]+)|#[^\n]*/g; let t;
    while ((t = tok.exec(body))) { if (t[0][0] === "#") continue; values.push(t[1] !== undefined ? t[1].replace(/\\(.)/g, "$1") : t[2]); }
    out.push({ name: m[2], values, start, end: m.index + m[0].length });
  }
  return out;
}
const cq = (v) => { if (bad(v) || /[\0]/.test(v)) throw new Error("valore non valido"); return '"' + String(v).replace(/\\/g, "/").replace(/"/g, '\\"') + '"'; };
/** Imposta (o aggiunge) set(NOME …). values vuoto = «NOME» senza valori. Gli altri comandi non cambiano. */
function setUserConfig(text, name, values) {
  if (!/^[A-Za-z_]\w*$/.test(name)) throw new Error("nome non valido: " + name);
  const vals = (Array.isArray(values) ? values : [values]).map((v) => String(v)).filter((v) => v !== "");
  const block = vals.length ? `set(${name}\n${vals.map((v) => "  " + cq(v)).join("\n")}\n)` : `set(${name})`;
  const hit = parseUserConfig(text).filter((e) => e.name === name).pop();
  if (hit) return text.slice(0, hit.start) + block + text.slice(hit.end);
  return text.replace(/\s*$/, "\n") + "\n" + block + "\n";
}

// ---------------------------------------------------------------- BSP, nuova applicazione (Vitis Unified: Python; classico: XSCT)
const ident = (s, what) => { if (!/^[A-Za-z_][\w.-]{0,63}$/.test(String(s))) throw new Error(`${what}: nome non valido`); return String(s); };
const py = (s) => { if (bad(s)) throw new Error("valore non valido"); return JSON.stringify(String(s).replace(/\\/g, "/")); };
const BSP_LIBS = ["xilffs", "xilrsa", "xilsecure", "xilskey", "xilflash", "xilisf", "xilmailbox", "xilpm", "lwip220", "libmetal", "openamp", "xilpdi"];
const TEMPLATES = [["hello_world", "Hello World", "Hello World"], ["empty_application", "Empty Application", "Empty Application"], ["zynq_fsbl", "Zynq FSBL", "Zynq FSBL"], ["zynqmp_fsbl", "ZynqMP FSBL", "Zynq MP FSBL"], ["zynqmp_pmufw", "ZynqMP PMU Firmware", "Zynq MP PMU Firmware"], ["peripheral_tests", "Peripheral Tests", "Peripheral Tests"], ["memory_tests", "Memory Tests", "Memory Tests"], ["lwip_echo_server", "lwIP Echo Server", "lwIP Echo Server"], ["dhrystone", "Dhrystone", "Dhrystone"], ["freertos_hello_world", "FreeRTOS Hello World", "FreeRTOS Hello World"], ["srec_bootloader", "SREC Bootloader", "SREC Bootloader"]];
const DOMAIN = (os, cpu) => `${os}_${cpu}`;
/** Impostazioni BSP/domain. o: {flavor:'unified'|'classic', workspace, platform, domain?, os?, cpu?, stdin, stdout, extraFlags, libs:[], build:true} */
function bspScript(o) {
  const ws = o.workspace, pl = ident(o.platform, "piattaforma"); const os = o.os || "standalone", cpu = o.cpu || cpuFor(o.target || "zynq7000", o.core || 0); const dom = o.domain || DOMAIN(os, cpu);
  const libs = (o.libs || []).map((l) => { if (!/^[a-z0-9_]{2,24}$/.test(l)) throw new Error("libreria non valida: " + l); return l; });
  for (const k of ["stdin", "stdout"]) if (o[k] && !/^[\w]+$/.test(o[k])) throw new Error(k + " non valido");
  if (o.extraFlags && bad(o.extraFlags)) throw new Error("opzioni non valide");
  if (o.flavor === "classic") {
    const t = [`setws ${tcl(ws)}`, `platform active ${pl}`];
    if (o.stdin) t.push(`bsp config stdin ${o.stdin}`); if (o.stdout) t.push(`bsp config stdout ${o.stdout}`);
    if (o.extraFlags) t.push(`bsp config extra_compiler_flags ${tcl(o.extraFlags)}`);
    for (const l of libs) t.push(`bsp setlib -name ${l}`);
    t.push("bsp regenerate"); if (o.build !== false) t.push("platform generate"); t.push("");
    return { kind: "tcl", text: t.join("\n") };
  }
  const p = ["import vitis", "client = vitis.create_client()", `client.set_workspace(path=${py(ws)})`, `platform = client.get_component(name=${py(pl)})`, `domain = platform.get_domain(name=${py(dom)})`];
  if (o.stdin) p.push(`domain.set_config(option="os", param="standalone_stdin", value=${py(o.stdin)})`); if (o.stdout) p.push(`domain.set_config(option="os", param="standalone_stdout", value=${py(o.stdout)})`);
  if (o.extraFlags) p.push(`domain.set_config(option="proc", param="proc_extra_compiler_flags", value=${py(o.extraFlags)})`);
  for (const l of libs) p.push(`domain.set_lib(lib_name=${py(l)})`);
  p.push("domain.regenerate()"); if (o.build !== false) p.push("platform.build()"); p.push("vitis.dispose()", "");
  return { kind: "python", text: p.join("\n") };
}
/** Crea piattaforma (dal file XSA) e applicazione. o: {flavor, workspace, xsa, platform, app, template, os, cpu, createPlatform} */
function newAppScript(o) {
  const pl = ident(o.platform, "piattaforma"), app = ident(o.app, "applicazione"); const os = o.os || "standalone", cpu = o.cpu || cpuFor(o.target || "zynq7000", o.core || 0); const dom = DOMAIN(os, cpu);
  const tpl = TEMPLATES.find((t) => t[0] === o.template || t[1] === o.template); if (!tpl && o.template) throw new Error("modello non valido: " + o.template);
  if (o.createPlatform !== false && !o.xsa) throw new Error("manca il file XSA");
  if (o.flavor === "classic") {
    const t = [`setws ${tcl(o.workspace)}`];
    if (o.createPlatform !== false) t.push(`platform create -name ${pl} -hw ${tcl(o.xsa)} -proc ${cpu} -os ${os}`, "platform generate"); else t.push(`platform active ${pl}`);
    t.push(`app create -name ${app} -platform ${pl} -domain ${os}_domain -template {${tpl ? tpl[2] : "Hello World"}}`, `app build -name ${app}`, "");
    return { kind: "tcl", text: t.join("\n") };
  }
  const ws = o.workspace.replace(/\\/g, "/").replace(/\/$/, ""); const p = ["import vitis", "client = vitis.create_client()", `client.set_workspace(path=${py(ws)})`];
  if (o.createPlatform !== false) p.push(`platform = client.create_platform_component(name=${py(pl)}, hw_design=${py(o.xsa)}, os=${py(os)}, cpu=${py(cpu)})`, "platform.build()");
  p.push(`app = client.create_app_component(name=${py(app)}, platform=${py(`${ws}/${pl}/export/${pl}/${pl}.xpfm`)}, domain=${py(dom)}, template=${py(tpl ? tpl[0] : "hello_world")})`, "app.build()", "vitis.dispose()", "");
  return { kind: "python", text: p.join("\n") };
}
/** Comando per eseguire lo script: Vitis Unified `vitis -s file.py`, classico `xsct file.tcl`. */
function scriptCommand(kind, file, exes = {}) { return kind === "python" ? { cmd: exes.vitis || "vitis", args: ["-s", file] } : { cmd: exes.xsct || "xsct", args: [file] }; }

// ---------------------------------------------------------------- immagine di boot (bootgen, arch zynq)
const BIF_ATTRS = ["bootloader", "load", "offset", "alignment", "partition_owner", "destination_device", "destination_cpu", "type", "size", "fsbl_config", "authentication", "encryption"];
/** partitions: [{file, bootloader?:true, attrs:{load:'0x100000', offset:'0x...', alignment:'64', partition_owner:'uboot'|'fsbl'|'non-bootloader', destination_device:'pl'}}] */
function zynqBif(partitions) {
  if (!Array.isArray(partitions) || !partitions.length) throw new Error("nessuna partizione");
  const q = (p) => { const v = String(p).replace(/\\/g, "/"); if (bad(v) || !/^[\w./:@+ \-()]+$/.test(v)) throw new Error("percorso non valido per il BIF: " + v); return v; };
  const L = ["the_ROM_image:", "{"];
  partitions.forEach((p, i) => {
    const attrs = []; if (p.bootloader || (i === 0 && p.bootloader !== false && /fsbl/i.test(p.file))) attrs.push("bootloader");
    for (const [k, v] of Object.entries(p.attrs || {})) { if (!BIF_ATTRS.includes(k)) throw new Error("attributo BIF non valido: " + k); if (v === "" || v === undefined || v === false) continue; if (!/^[\w-]+$/.test(String(v)) && !/^0x[0-9a-f]+$/i.test(String(v))) throw new Error(`valore non valido per ${k}`); attrs.push(v === true ? k : `${k} = ${v}`); }
    L.push(`  ${attrs.length ? "[" + attrs.join(", ") + "] " : ""}${q(p.file)}`);
  });
  if (!partitions.some((p, i) => p.bootloader || (i === 0 && /fsbl/i.test(p.file)))) throw new Error("serve la partizione bootloader (FSBL)");
  L.push("}", ""); return L.join("\n");
}
function bootgenArgs({ bif, output, split = false, overwrite = true, arch = "zynq" }) {
  if (!/^[\w./\\:@+ \-()$]+$/.test(String(output))) throw new Error("file di uscita non valido");
  const a = ["-image", bif, "-arch", arch === "zynqmp" ? "zynqmp" : "zynq", "-o", String(output)]; if (/\.mcs$/i.test(output)) a.push("-process_bitstream", "mcs"); if (split) a.push("-split", "bin"); if (overwrite) a.push("-w", "on"); return a;
}

// ---------------------------------------------------------------- rilevamento dei file di un progetto
const { findFiles } = require("./vitis");
const newest = (files) => files.map((f) => { let t = 0; try { t = require("fs").statSync(f).mtimeMs; } catch (e) { /* sparito */ } return { f, t }; }).sort((a, b) => b.t - a.t).map((x) => x.f);
/** Cerca in una cartella i file utili a una configurazione AMD (Zynq-7000, ZynqMP, MicroBlaze). */
function discover(dir) {
  const f = (test, depth = 6) => newest(findFiles(dir, test, { maxDepth: depth, max: 60 }));
  const ps7init = f((n) => n === "ps7_init.tcl")[0] || "", psuinit = f((n) => n === "psu_init.tcl")[0] || "";
  return {
    bitstream: f((n) => /\.bit$/i.test(n))[0] || "", xsa: f((n) => /\.xsa$/i.test(n))[0] || "", ps7init, psuinit,
    platform: platformFromFiles({ ps7init, psuinit }),
    fsbl: f((n) => /^(zynq_|zynqmp_|zsbl_)?(fsbl|zsbl).*\.elf$/i.test(n))[0] || "", lscript: f((n) => n === "lscript.ld")[0] || "", userConfig: f((n) => n === "UserConfig.cmake")[0] || "",
    elfs: f((n, p) => /\.elf$/i.test(n) && !/fsbl|zsbl/i.test(n) && !/CMakeFiles/.test(p)).slice(0, 10),
  };
}

module.exports = { CORES, PLATFORMS, PLATFORM_IDS, platformOf, coresOf, cpuFor, platformFromFiles, STOP_AT, DEFAULT_LAUNCH, normalizeLaunch, validateLaunch, launchScript, debugPlan, REGIONS_7Z, REGIONS_MP, REGIONS_MB, SIZE_SYMS, buildLinkerScript, linkerScriptFor, zynq7000LinkerScript, zynqmpLinkerScript, microblazeLinkerScript, parseLinkerScript, applyLinkerScript, USERCONFIG_KEYS, parseUserConfig, setUserConfig, BSP_LIBS, TEMPLATES, bspScript, newAppScript, scriptCommand, zynqBif, bootgenArgs, discover };
