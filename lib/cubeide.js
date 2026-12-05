// Import di progetti STM32CubeIDE (Eclipse CDT): .project, .cproject, .ioc, *.launch -> progetto CMake + configurazione di debug.
// Il parser e' tollerante: le opzioni di CubeIDE si riconoscono dal "superClass"/id (ultimo segmento), non da posizioni fisse,
// perche' i nomi esatti cambiano tra versioni. Funzioni pure salvo scan() e detectCubeIde() che leggono il disco.
"use strict";

const fs = require("fs");
const path = require("path");
const firmware = require("./firmware");
const { pjoin } = require("./toolchain");

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } };
const read = (p) => { try { return fs.readFileSync(p, "utf8"); } catch (e) { return null; } };
const posix = (p) => p.split(path.sep).join("/");

// ---------- XML minimale ----------
const ENT = { "&lt;": "<", "&gt;": ">", "&amp;": "&", "&quot;": "\"", "&apos;": "'" };
const unent = (s) => s.replace(/&(lt|gt|amp|quot|apos);|&#(\d+);|&#x([0-9a-fA-F]+);/g, (m, n, d, x) => (n ? ENT[m] : String.fromCharCode(d ? Number(d) : parseInt(x, 16))));

/** Parser XML sufficiente per i file Eclipse: elementi, attributi, testo; ignora commenti, CDATA ridotto a testo, dichiarazioni. */
function parseXml(src) {
  const root = { tag: "#root", attrs: {}, children: [], text: "" };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<\/\s*([\w:.\-]+)\s*>|<([\w:.\-]+)((?:\s+[\w:.\-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(src))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) { if (stack.length > 1) stack.pop(); }
    else if (m[3]) {
      const attrs = {};
      String(m[4] || "").replace(/([\w:.\-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g, (_, k, a, b) => { attrs[k] = unent(a !== undefined ? a : b); return ""; });
      const el = { tag: m[3], attrs, children: [], text: "" };
      top.children.push(el);
      if (!m[5]) stack.push(el);
    } else if (m[6] !== undefined && !/^<!--|^<\?/.test(m[0])) top.text += unent(m[6]);
  }
  return root.children[0] || root;
}
const all = (el, tag, out = []) => { for (const c of el.children) { if (!tag || c.tag === tag) out.push(c); all(c, tag, out); } return out; };
const kids = (el, tag) => el.children.filter((c) => c.tag === tag);

// ---------- .project ----------
function parseProject(dir) {
  const src = read(path.join(dir, ".project"));
  const res = { name: path.basename(dir), natures: [], links: [], ok: !!src };
  if (!src) return res;
  const x = parseXml(src);
  const nm = kids(x, "name")[0]; if (nm && nm.text.trim()) res.name = nm.text.trim();
  res.natures = all(x, "nature").map((n) => n.text.trim());
  for (const l of all(x, "link")) {
    const name = (kids(l, "name")[0] || {}).text, uri = (kids(l, "locationURI")[0] || {}).text, loc = (kids(l, "location")[0] || {}).text, type = (kids(l, "type")[0] || {}).text;
    if (name) res.links.push({ name: name.trim(), target: (uri || loc || "").trim(), type: Number((type || "").trim()) || 0 });
  }
  return res;
}

/** Risolve il target di una risorsa collegata: PARENT-n-PROJECT_LOC/x, PROJECT_LOC/x, file:/ assoluto. Ritorna percorso assoluto o null. */
function resolveLink(target, projectDir) {
  let t = decodeURIComponent(String(target || "").trim()).replace(/\\/g, "/");
  if (!t) return null;
  const pm = /^(?:\$\{)?PARENT-(\d+)-PROJECT_LOC\}?\/?(.*)$/.exec(t);
  if (pm) { let d = projectDir; for (let i = 0; i < Number(pm[1]); i++) d = path.dirname(d); return path.join(d, pm[2]); }
  const lm = /^(?:\$\{)?PROJECT_LOC\}?\/?(.*)$/.exec(t);
  if (lm) return path.join(projectDir, lm[1]);
  t = t.replace(/^file:\/+/i, (m) => (/^file:\/\/\/[A-Za-z]:/i.test(m + "x") ? "" : "/"));
  if (/^\/?[A-Za-z]:\//.test(t)) return t.replace(/^\//, "");
  if (t.startsWith("/")) return t;
  return null;
}

// ---------- .cproject ----------
const optKey = (o) => String(o.attrs.superClass || o.attrs.id || "").replace(/\.\d+$/, "");
const optVals = (o) => kids(o, "listOptionValue").map((v) => v.attrs.value).filter((v) => v !== undefined && v !== "");
const lastSeg = (v) => String(v || "").split(".").pop();

/** Spezza una riga di opzioni "-a -b \"c d\"" rispettando le virgolette. */
function splitArgs(s) {
  const out = []; const re = /"([^"]*)"|'([^']*)'|(\S+)/g; let m;
  while ((m = re.exec(String(s || "")))) out.push(m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]);
  return out;
}

/**
 * Converte un percorso Eclipse in un percorso relativo alla radice del progetto.
 * ../Core/Inc (relativo alla cartella di build Debug/) -> Core/Inc; ${workspace_loc:/${ProjName}/X} -> X; ${ProjDirPath}/X -> X.
 * Ritorna {rel} oppure {unresolved}.
 */
function toProjectRel(v, projName) {
  let s = String(v || "").trim().replace(/\\/g, "/").replace(/^"(.*)"$/, "$1");
  if (!s) return { unresolved: s };
  const ws = /^\$\{workspace_loc:\/([^}\/]*(?:\$\{[^}]*\})?[^}\/]*)\/?([^}]*)\}$/.exec(s);
  if (ws) {
    const proj = ws[1].replace(/\$\{ProjName\}/g, projName);
    return proj === projName ? { rel: ws[2] || "." } : { unresolved: s };
  }
  s = s.replace(/^\$\{ProjDirPath\}\/?/, "").replace(/^\$\{(?:workspace_loc|project_loc):?\}\/?/, "");
  if (/\$\{/.test(s)) return { unresolved: s };
  if (/^([A-Za-z]:)?\//.test(s)) return { abs: s };
  const norm = path.posix.normalize(s.startsWith("../") ? s.slice(3) : s);
  return { rel: norm || "." };
}

const OPT_LEVEL = { none: "-O0", optimize: "-O1", more: "-O2", most: "-O3", size: "-Os", debug: "-Og", fast: "-Ofast" };
const DBG_LEVEL = { none: "", minimal: "-g1", default: "-g", max: "-g3" };

// CubeIDE non scrive -mcpu nel .cproject: mette solo target_mcu (es. STM32F767ZITx) e ricava il core dal codice.
// Senza -mcpu gcc resta su Thumb-1 e con -mfloat-abi=hard si ferma su «Thumb-1 'hard-float' VFP ABI».
const CORE_BY_MCU = [
  [/^STM32F0/, "cortex-m0"],
  [/^STM32(L0|G0|C0|U0)/, "cortex-m0plus"],
  [/^STM32(F1|F2|L1)/, "cortex-m3"],
  [/^STM32(F3|F4|L4|G4|WB|WL)/, "cortex-m4"],
  [/^STM32(F7|H7)/, "cortex-m7"],
  [/^STM32(L5|U5|H5|WBA|U3)/, "cortex-m33"],
  [/^STM32MP1/, "cortex-a7"],
  [/^STM32N6/, "cortex-m55"],
];

/** Core Cortex dedotto dal codice del micro (STM32F767ZITx -> cortex-m7), oppure null. */
function coreFromMcu(mcu) {
  const s = String(mcu || "").trim().toUpperCase();
  if (!s) return null;
  for (const [re, core] of CORE_BY_MCU) if (re.test(s)) return core;
  return null;
}

function readConfig(cfg, projName, warnings) {
  const c = {
    name: cfg.attrs.name || cfg.attrs.id || "Config", artifact: cfg.attrs.artifactName || "${ProjName}",
    cpu: null, fpu: null, floatAbi: null, instr: "thumb", mcu: null, board: null,
    defines: [], includes: [], asmIncludes: [], asmDefines: [], cFlags: [], cxxFlags: [], asmFlags: [], ldFlags: [],
    cOpt: null, cDbg: null, cxxOpt: null, cxxDbg: null, cStd: null, cxxStd: null,
    script: null, libs: [], libPaths: [], gcSections: true, nano: true, nosys: true, nostart: false, nostdlibs: false, printfFloat: false,
    sourceEntries: [], unresolved: [],
  };
  const addPath = (list, v) => { const r = toProjectRel(v, projName); if (r.rel !== undefined) list.push(r.rel); else if (r.abs) list.push(r.abs); else c.unresolved.push(String(v)); };
  const tc = all(cfg, "toolChain")[0];
  for (const o of all(tc || cfg, "option")) {
    const k = optKey(o), v = o.attrs.value, last = lastSeg(k);
    const val = lastSeg(v);
    if (/option\.(cpu|mcpu)$|\.(cpu|mcpu)$/.test(k)) c.cpu = val;
    else if (/option\.fpu$|\.fpu\.unit$/.test(k)) c.fpu = String(v || "").replace(/^.*value\./, "");
    else if (/option\.floatabi$|\.fpu\.abi$/.test(k)) c.floatAbi = val;
    else if (/option\.instructionset$/.test(k)) c.instr = val;
    else if (/option\.target_mcu$|option\.mcu$/.test(k) && v) c.mcu = c.mcu || v;
    else if (/option\.board$|option\.target_board$/.test(k)) c.board = v;
    else if (/preprocessor\.def\.symbols$|\.compiler\.defs$|option\.defs$/.test(k) && /\.c(pp)?\./.test(k + ".")) { /* gestito sotto per linguaggio */ }
    void last;
  }
  // CubeIDE 2.x non scrive -mcpu: il core si deduce dal codice del micro.
  if (!c.cpu && c.mcu) c.cpu = coreFromMcu(c.mcu);
  for (const tool of all(cfg, "tool")) {
    const sc = String(tool.attrs.superClass || tool.attrs.id || "");
    const lang = /\.cpp\.compiler|cpp\.compiler/.test(sc) ? "cxx" : /\.c\.compiler|gnu\.c\.compiler/.test(sc) ? "c" : /assembler/.test(sc) ? "asm" : /cpp\.linker|\.c\.linker|linker/.test(sc) ? "ld" : null;
    if (!lang) continue;
    for (const o of kids(tool, "option")) {
      const k = optKey(o), v = o.attrs.value;
      if (lang === "ld") {
        if (/option\.script$|linker\.script|\.script$/.test(k)) { const r = toProjectRel(v, projName); if (r.rel !== undefined) c.script = r.rel; else if (r.abs) c.script = r.abs; else c.unresolved.push(String(v)); }
        else if (/option\.libs$|link\.option\.libs/.test(k)) c.libs.push(...optVals(o));
        else if (/option\.paths$|link\.option\.paths/.test(k)) for (const p of optVals(o)) addPath(c.libPaths, p);
        else if (/option\.ldflags$|option\.otherflags$|option\.other$/.test(k)) c.ldFlags.push(...splitArgs(v));
        else if (/gcsections/.test(k)) c.gcSections = String(v) !== "false";
        else if (/nostart/.test(k)) c.nostart = String(v) === "true";
        else if (/nostdlibs/.test(k)) c.nostdlibs = String(v) === "true";
        else if (/useNano|nano|newlib.?nano/i.test(k)) c.nano = String(v) !== "false";
        else if (/printf.?float|u_printf_float/i.test(k)) c.printfFloat = String(v) === "true";
        else if (/nosys|specs/.test(k) && /nosys/.test(k)) c.nosys = String(v) !== "false";
        continue;
      }
      if (/preprocessor\.def\.symbols$|option\.defs$|\.defs$/.test(k) || o.attrs.valueType === "definedSymbols") (lang === "asm" ? c.asmDefines : c.defines).push(...optVals(o));
      else if (/include\.paths$|includepath$/.test(k) || o.attrs.valueType === "includePath") for (const p of optVals(o)) addPath(lang === "asm" ? c.asmIncludes : c.includes, p);
      else if (/optimization\.level$/.test(k)) { const lv = lastSeg(v); if (lang === "cxx") c.cxxOpt = OPT_LEVEL[lv] ?? null; else c.cOpt = OPT_LEVEL[lv] ?? null; }
      else if (/debugging\.level$/.test(k)) { const lv = lastSeg(v); if (lang === "cxx") c.cxxDbg = DBG_LEVEL[lv] ?? null; else if (lang === "c") c.cDbg = DBG_LEVEL[lv] ?? null; }
      else if (/dialect\.std$/.test(k)) {
        const lv = lastSeg(v);
        if (lang === "c" && lv && lv !== "default") c.cStd = "-std=" + lv.replace(/^(gnu|c)(\d+)$/, "$1$2");
        if (lang === "cxx" && lv && lv !== "default") c.cxxStd = "-std=" + lv.replace(/^gnupp/, "gnu++").replace(/^cpp/, "c++");
      }
      else if (/option\.(misc\.)?other$|misc\.other$|compiler\.option\.other|assembler\.option\.flags$/.test(k)) (lang === "cxx" ? c.cxxFlags : lang === "asm" ? c.asmFlags : c.cFlags).push(...splitArgs(v));
      else if (lang === "cxx" && /noexceptions|fno-exceptions/.test(k) && String(v) === "true") c.cxxFlags.push("-fno-exceptions");
      else if (lang === "cxx" && /nortti|fno-rtti/.test(k) && String(v) === "true") c.cxxFlags.push("-fno-rtti");
      else if (lang === "cxx" && /threadsafestatics/.test(k) && String(v) === "true") c.cxxFlags.push("-fno-threadsafe-statics");
      else if (lang === "cxx" && /usecxaatexit/.test(k) && String(v) === "true") c.cxxFlags.push("-fno-use-cxa-atexit");
    }
  }
  for (const e of all(cfg, "entry")) if ((e.attrs.kind || "") === "sourcePath") c.sourceEntries.push({ name: String(e.attrs.name || "").replace(/\\/g, "/"), excluding: String(e.attrs.excluding || "").split("|").map((x) => x.trim().replace(/\\/g, "/")).filter(Boolean) });
  const folderOverrides = all(cfg, "folderInfo").filter((f) => f.attrs.resourcePath && all(f, "option").length);
  if (folderOverrides.length) warnings.push(`${c.name}: ${folderOverrides.length} cartella/e con opzioni proprie (${folderOverrides.slice(0, 3).map((f) => f.attrs.resourcePath).join(", ")}…): le opzioni per-cartella non sono importate`);
  const fileOverrides = all(cfg, "fileInfo").filter((f) => all(f, "option").length);
  if (fileOverrides.length) warnings.push(`${c.name}: ${fileOverrides.length} file con opzioni proprie non importate`);
  // opzioni che CubeIDE aggiunge sempre e che non compaiono nel file
  c.defines = [...new Set(c.defines)]; c.includes = [...new Set(c.includes)];
  return c;
}

function parseCproject(dir, projName) {
  const src = read(path.join(dir, ".cproject"));
  const res = { configs: [], warnings: [], ok: !!src };
  if (!src) return res;
  const x = parseXml(src);
  for (const cc of all(x, "cconfiguration")) {
    const sm = all(cc, "storageModule").find((m) => m.attrs.moduleId === "org.eclipse.cdt.core.settings" && all(m, "configuration").length) || cc;
    const cfg = all(sm, "configuration")[0];
    if (!cfg) continue;
    if (!cfg.attrs.name && sm.attrs.name) cfg.attrs.name = sm.attrs.name;
    res.configs.push(readConfig(cfg, projName, res.warnings));
  }
  return res;
}

// ---------- .ioc (STM32CubeMX) ----------
function parseIoc(file) {
  const src = read(file);
  if (!src) return null;
  const kv = {};
  for (const l of src.split(/\r?\n/)) { const m = /^([^#=\s][^=]*)=(.*)$/.exec(l); if (m) kv[m[1].trim()] = m[2].trim(); }
  const ips = []; for (const [k, v] of Object.entries(kv)) if (/^Mcu\.IP\d+$/.test(k)) ips.push(v);
  const pins = []; for (const [k, v] of Object.entries(kv)) if (/^Mcu\.Pin\d+$/.test(k)) pins.push(v);
  return {
    file, mcu: kv["Mcu.Name"] || null, userName: kv["Mcu.UserName"] || null, family: kv["Mcu.Family"] || null, package: kv["Mcu.Package"] || null,
    board: kv["board"] && kv["board"] !== "custom" ? kv["board"] : null, name: kv["ProjectManager.ProjectName"] || null,
    toolchain: kv["ProjectManager.TargetToolchain"] || null, heap: kv["ProjectManager.HeapSize"] || null, stack: kv["ProjectManager.StackSize"] || null,
    firmware: kv["ProjectManager.FirmwarePackage"] || null, peripherals: ips.filter((p) => !/^NVIC|^CORTEX|^SYS$|^RCC$/.test(p)), pinCount: pins.length, hseValue: kv["RCC.HSE_VALUE"] || null, sysclk: kv["RCC.SYSCLKFreq_VALUE"] || null,
  };
}

// ---------- .launch ----------
function parseLaunch(dir) {
  const files = [];
  try { for (const n of fs.readdirSync(dir)) if (/\.launch$/i.test(n)) files.push(n); } catch (e) { /* niente */ }
  const out = [];
  for (const n of files) {
    const src = read(path.join(dir, n)); if (!src) continue;
    const x = parseXml(src);
    if (x.tag !== "launchConfiguration") continue;
    const type = x.attrs.type || "";
    const a = {};
    for (const e of x.children) if (/Attribute$/.test(e.tag) && e.attrs.key) a[e.attrs.key] = e.attrs.value;
    if (!/debug|gdb|launch/i.test(type) && !/stm32|st\./i.test(type)) continue;
    const find = (re) => Object.entries(a).find(([k]) => re.test(k));
    const iface = (find(/interface|protocol|debugger.?mode|swd/i) || [])[1];
    const port = (find(/gdb.?port|\.port$|server.*port/i) || [])[1];
    const freq = (find(/freq|speed|clock/i) || [])[1];
    const serial = (find(/serial|stlink.?id|probe.?id/i) || [])[1];
    const svd = (find(/svd/i) || [])[1];
    const elf = (find(/PROGRAM_NAME/) || [])[1];
    const reset = (find(/(do)?reset|resetMode/i) || [])[1];
    out.push({ file: n, type, name: n.replace(/\.launch$/i, ""), elf: elf || null, iface: /jtag/i.test(iface || "") ? "JTAG" : /swd/i.test(iface || "") ? "SWD" : null, port: /^\d{2,5}$/.test(port || "") ? port : null, freq: /^\d+$/.test(freq || "") ? freq : null, serial: serial || null, svd: svd || null, reset: reset || null, isStlink: /st\.?-?link|stm32cube.*debug/i.test(type + " " + Object.keys(a).join(" ")), attrs: Object.keys(a).length });
  }
  return out;
}

// ---------- OpenOCD target per famiglia ----------
function openocdTarget(mcu) {
  const m = /^STM32([A-Z]+)(\d)/i.exec(String(mcu || ""));
  if (!m) return null;
  const fam = (m[1] + m[2]).toLowerCase();
  if (/^(l0|l1)$/.test(fam)) return `target/stm32${fam}.cfg`;
  if (/^(c0|f0|f1|f2|f3|f4|f7|g0|g4|h5|h7|l4|l5|u5|wb|wl)$/.test(fam)) return `target/stm32${fam}x.cfg`;
  if (/^wb\d?$/.test(fam)) return "target/stm32wbx.cfg";
  return null;
}
const FPU_FLAG = { "fpv4-sp-d16": "fpv4-sp-d16", "fpv5-d16": "fpv5-d16", "fpv5-sp-d16": "fpv5-sp-d16", "vfpv3": "vfpv3", "vfpv4": "vfpv4" };

function cpuFlags(c, ioc) {
  const cpu = c.cpu && /cortex/.test(c.cpu) ? c.cpu : (c.cpu ? c.cpu.replace(/^(cortex)-?(m\d+\w*)$/, "$1-$2") : null);
  const flags = [];
  const mcpu = cpu || (ioc && /cortex-m\d+\w*/i.exec(ioc.family || "") ? null : null);
  if (mcpu) flags.push("-mcpu=" + mcpu.replace(/plus$/, "plus"));
  flags.push(c.instr === "arm" ? "-marm" : "-mthumb");
  const fpuName = c.fpu ? FPU_FLAG[c.fpu] || c.fpu : null;
  if (c.floatAbi && c.floatAbi !== "default") flags.push("-mfloat-abi=" + c.floatAbi);
  if (fpuName && fpuName !== "default" && fpuName !== "none" && c.floatAbi !== "soft") flags.push("-mfpu=" + fpuName);
  return flags;
}

// ---------- scansione sorgenti ----------
const SRC_RE = /\.(c|cc|cpp|cxx|s|S)$/;
function walk(dir, rel, out, skip, depth = 0) {
  if (depth > 12) return;
  let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const e of ents.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (e.name.startsWith(".") || skip.has(e.name)) continue;
    const r = rel ? rel + "/" + e.name : e.name;
    if (e.isDirectory()) walk(path.join(dir, e.name), r, out, skip, depth + 1);
    else if (SRC_RE.test(e.name)) out.push(r);
  }
}
const isExcluded = (rel, base, excluding) => excluding.some((x) => { const full = base ? base + "/" + x : x; return rel === full || rel.startsWith(full + "/"); });

/** File sorgente di una configurazione (percorsi relativi alla radice), rispettando sourceEntries e "excluding"; segue le risorse collegate. */
function sourcesFor(dir, proj, cfg, buildDirs) {
  const skip = new Set(["node_modules", "build", "CMakeFiles", ...buildDirs]);
  const found = [];
  walk(dir, "", found, skip);
  for (const l of proj.links) {
    const t = resolveLink(l.target, dir);
    if (!t) continue;
    if (l.type === 2 && isDir(t)) { const sub = []; walk(t, "", sub, skip); const rel = posix(path.relative(dir, t)); for (const s of sub) found.push({ link: true, rel: l.name + "/" + s, real: rel + "/" + s }); }
    else if (l.type === 1 && isFile(t) && SRC_RE.test(t)) found.push({ link: true, rel: l.name, real: posix(path.relative(dir, t)) });
  }
  const entries = cfg.sourceEntries.length ? cfg.sourceEntries : [{ name: "", excluding: [] }];
  const out = [];
  for (const f of found) {
    const rel = typeof f === "string" ? f : f.rel;
    let ok = false;
    for (const e of entries) {
      const base = e.name === "." ? "" : e.name;
      if ((base === "" || rel === base || rel.startsWith(base + "/")) && !isExcluded(rel, base, e.excluding)) ok = true;
    }
    if (ok) out.push({ rel, real: typeof f === "string" ? f : f.real });
  }
  return out;
}

// ---------- scan ----------
/**
 * Esamina una cartella: ritorna {ok, root, name, ioc, configs, launch, warnings, ...} oppure {ok:false, error}.
 * Accetta la cartella del progetto o un workspace (cerca un solo livello sotto).
 */
function scan(root) {
  const res = { ok: false, root, projects: [], warnings: [] };
  if (!isDir(root)) return { ...res, error: "cartella non trovata" };
  const cand = [];
  if (isFile(path.join(root, ".cproject"))) cand.push(root);
  else { try { for (const e of fs.readdirSync(root, { withFileTypes: true })) if (e.isDirectory() && !e.name.startsWith(".") && isFile(path.join(root, e.name, ".cproject"))) cand.push(path.join(root, e.name)); } catch (e) { /* niente */ } }
  for (const d of cand) {
    const p = scanProject(d);
    if (p.isStm32) res.projects.push(p);
  }
  if (!res.projects.length) return { ...res, error: cand.length ? "i progetti trovati non sono progetti STM32CubeIDE (manca la toolchain «MCU ARM GCC»)" : "nessun progetto Eclipse/CubeIDE trovato (cerco .project + .cproject)" };
  res.ok = true; res.warnings = res.projects.flatMap((p) => p.warnings);
  return res;
}

function scanProject(dir) {
  const proj = parseProject(dir);
  const cp = parseCproject(dir, proj.name);
  const iocFile = (() => { try { return fs.readdirSync(dir).find((n) => /\.ioc$/i.test(n)); } catch (e) { return null; } })();
  const ioc = iocFile ? parseIoc(path.join(dir, iocFile)) : null;
  const raw = read(path.join(dir, ".cproject")) || "";
  const isStm32 = /com\.st\.stm32cube|stm32cube\.ide|STM32/i.test(raw) || !!ioc;
  const warnings = [...cp.warnings];
  const configs = cp.configs;
  const hasStartup = (() => { const f = []; walk(dir, "", f, new Set(["build", ...configs.map((c) => c.name)])); return f.some((x) => /(^|\/)startup_.*\.s$/i.test(x)); })();
  const launches = parseLaunch(dir);
  for (const c of configs) {
    if (!c.mcu && ioc) c.mcu = ioc.mcu;
    if (!c.cpu) warnings.push(`${c.name}: CPU non riconosciuta nel .cproject (controlla -mcpu in cmake/toolchain.cmake)`);
    if (!c.script) warnings.push(`${c.name}: nessun linker script indicato (cerco *_FLASH.ld)`);
    if (c.unresolved.length) warnings.push(`${c.name}: ${c.unresolved.length} percorsi con variabili non risolvibili ignorati (${c.unresolved.slice(0, 2).join(", ")})`);
  }
  const buildDirs = configs.map((c) => c.name);
  const ldFiles = []; walk(dir, "", ldFiles, new Set(["build", ...buildDirs]));
  const scripts = ldFiles.filter((f) => false); void scripts;
  const lds = []; try { for (const e of fs.readdirSync(dir)) if (/\.ld$/i.test(e)) lds.push(e); } catch (e) { /* niente */ }
  return {
    dir, name: proj.name, isStm32, links: proj.links, configs, ioc, launches, hasStartup, linkerScripts: lds,
    cmakeLists: isFile(path.join(dir, "CMakeLists.txt")), cmakePresets: isFile(path.join(dir, "CMakePresets.json")),
    elfs: configs.map((c) => path.join(dir, c.name, proj.name + ".elf")).filter(isFile),
    warnings,
  };
}

// ---------- generazione CMake ----------
const q = (s) => `"${String(s).replace(/\\/g, "/").replace(/"/g, "\\\"")}"`;
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9_\-]+/g, "-").replace(/^-+|-+$/g, "") || "config";
const NOISE_FLAGS = new Set(["-fcyclomatic-complexity"]);   // solo diagnostica della toolchain ST: GCC standard non la conosce

function unique(a) { return [...new Set(a)]; }
const gen = (expr, items) => (items.length ? `$<$<CONFIG:${expr}>:${items.join("\\;")}>` : "");

/**
 * Genera i file CMake per un progetto gia' esaminato (risultato di scanProject).
 * opts: {onlyConfigs?: [nomi], cubeBin?: cartella bin della toolchain di CubeIDE}
 * Ritorna {files: {rel: contenuto}, presets: [nomi], notes: [], elf: nome, gdb, prefix, openocdTarget}
 */
function generate(p, opts = {}) {
  const cfgs = (opts.onlyConfigs && opts.onlyConfigs.length ? p.configs.filter((c) => opts.onlyConfigs.includes(c.name)) : p.configs);
  if (!cfgs.length) throw new Error("nessuna configurazione di build da importare");
  const notes = [];
  const base = cfgs[0];
  const cpu = cpuFlags(base, p.ioc);
  if (!cpu.some((f) => f.startsWith("-mcpu="))) notes.push("CPU non riconosciuta: completa -mcpu in cmake/toolchain.cmake");
  const buildDirs = p.configs.map((c) => c.name);
  const perCfg = cfgs.map((c) => ({ c, src: sourcesFor(p.dir, { links: p.links }, c, buildDirs) }));
  const keyOf = (s) => s.rel;
  const allKeys = unique(perCfg.flatMap((x) => x.src.map(keyOf))).sort();
  const real = new Map(); for (const x of perCfg) for (const s of x.src) real.set(s.rel, s.real);
  const common = allKeys.filter((k) => perCfg.every((x) => x.src.some((s) => s.rel === k)));
  const extra = (cn) => allKeys.filter((k) => !common.includes(k) && perCfg.find((x) => x.c.name === cn).src.some((s) => s.rel === k));
  if (!common.length) notes.push("Nessun sorgente trovato: controlla le cartelle di sorgenti in CubeIDE (Properties → C/C++ General → Paths and Symbols → Source Location).");
  const startup = common.find((k) => /(^|\/)startup_.*\.s$/i.test(k));
  if (!startup && !p.hasStartup) notes.push("Nessun file startup_*.s trovato: il progetto potrebbe non avere il vettore di reset.");
  // linker script: quello indicato per la prima configurazione, altrimenti il primo *.ld
  const ldFor = (c) => c.script || (p.linkerScripts.find((n) => /flash/i.test(n)) || p.linkerScripts[0] || null);
  const name = p.name;
  const flagsFor = (sel) => (c) => sel(c);
  void flagsFor;

  const defsExpr = (list) => {
    const ls = cfgs.map((c) => unique(list(c)));
    if (ls.every((l) => l.join("\0") === ls[0].join("\0"))) return ls[0].join("\n    ");   // uguale in tutte le configurazioni
    return cfgs.map((c, i) => gen(c.name, ls[i])).filter(Boolean).join("\n    ");
  };
  const optFor = (c, lang) => { const o = lang === "cxx" ? (c.cxxOpt ?? c.cOpt) : c.cOpt; const g = lang === "cxx" ? (c.cxxDbg ?? c.cDbg) : c.cDbg; return [o, g].filter((x) => x); };
  // CubeIDE aggiunge -g da sé nella configurazione Debug e non lo scrive nel .cproject: senza questo flag
  // l'ELF non contiene DWARF, gdb non vede alcun sorgente e i breakpoint non si possono mettere.
  const withDebug = (c, arr) => (/debug/i.test(c.name) && !arr.some((f) => /^-g/.test(f)) ? ["-g3", ...arr] : arr);
  const clean = (arr) => arr.filter((f) => !NOISE_FLAGS.has(f));
  const dropped = unique(cfgs.flatMap((c) => [...c.cFlags, ...c.cxxFlags]).filter((f) => NOISE_FLAGS.has(f)));
  if (dropped.length) notes.push(`Ignorate opzioni di sola diagnostica della toolchain ST: ${dropped.join(", ")}.`);
  const cxxUsed = common.concat(...cfgs.map((c) => extra(c.name))).some((k) => /\.(cpp|cc|cxx)$/i.test(k));

  const lines = [];
  lines.push("# Generato da CannIDE: importazione di un progetto STM32CubeIDE (non modifica i file originali di CubeIDE).");
  lines.push("# Opzioni lette da .cproject; per cambiarle modifica qui sotto oppure rigenera dall'importazione.");
  lines.push("cmake_minimum_required(VERSION 3.21)");
  lines.push(`project(${name.replace(/[^A-Za-z0-9_.\-]/g, "_")} C CXX ASM)`);
  lines.push("set(CMAKE_EXPORT_COMPILE_COMMANDS ON)");
  lines.push("# CubeIDE non aggiunge -O3/-DNDEBUG/-g impliciti di CMake: le opzioni arrivano solo dal .cproject");
  for (const c of cfgs) for (const L of ["C", "CXX", "ASM"]) lines.push(`set(CMAKE_${L}_FLAGS_${c.name.toUpperCase()} "")`);
  if (base.cStd) lines.push(`set(CMAKE_C_FLAGS "\${CMAKE_C_FLAGS} ${base.cStd}")`);
  if (base.cxxStd) lines.push(`set(CMAKE_CXX_FLAGS "\${CMAKE_CXX_FLAGS} ${base.cxxStd}")`);
  lines.push("");
  lines.push("set(SOURCES_COMMON");
  for (const k of common) lines.push("  " + q(real.get(k) || k));
  lines.push(")");
  lines.push("add_executable(${PROJECT_NAME}.elf ${SOURCES_COMMON})");
  for (const c of cfgs) {
    const ex = extra(c.name);
    if (ex.length) lines.push(`if(CMAKE_BUILD_TYPE STREQUAL "${c.name}")`, `  target_sources(\${PROJECT_NAME}.elf PRIVATE ${ex.map((k) => q(real.get(k) || k)).join(" ")})`, "endif()");
  }
  lines.push("");
  const inc = defsExpr((c) => c.includes.map((x) => (/^([A-Za-z]:)?\//.test(x) ? x : "${CMAKE_SOURCE_DIR}/" + x)));
  lines.push("target_include_directories(${PROJECT_NAME}.elf PRIVATE");
  lines.push("    " + (inc || "${CMAKE_SOURCE_DIR}"));
  lines.push(")");
  const defs = defsExpr((c) => c.defines);
  if (defs) lines.push("target_compile_definitions(${PROJECT_NAME}.elf PRIVATE", "    " + defs, ")");
  const cflags = (lang) => cfgs.map((c) => gen(c.name, unique(withDebug(c, [...optFor(c, lang), ...clean(lang === "cxx" ? c.cxxFlags : c.cFlags)])))).filter(Boolean).join("\n    ");
  lines.push("target_compile_options(${PROJECT_NAME}.elf PRIVATE");
  lines.push("    -Wall -ffunction-sections -fdata-sections");
  const lc = cflags("c"), lx = cflags("cxx");
  if (cxxUsed && lx === lc) { if (lc) lines.push("    " + lc); }
  else {
    if (lc) lines.push("    " + lc.split("\n    ").map((e) => e.replace(/^\$<(\$<CONFIG:[^>]+>):(.*)>$/, (m, cfg, items) => `$<$<AND:${cfg},$<COMPILE_LANGUAGE:C>>:${items}>`)).join("\n    "));
    if (lx) lines.push("    " + lx.split("\n    ").map((e) => e.replace(/^\$<(\$<CONFIG:[^>]+>):(.*)>$/, (m, cfg, items) => `$<$<AND:${cfg},$<COMPILE_LANGUAGE:CXX>>:${items}>`)).join("\n    "));
  }
  lines.push(")");
  const asmFlags = cfgs.some((c) => c.asmFlags.length);
  const asmDefs = defsExpr((c) => c.asmDefines);
  const asmInc = defsExpr((c) => c.asmIncludes);
  if (asmDefs || asmInc || asmFlags) {
    lines.push("# Assemblatore (startup_*.s)");
    if (asmInc) lines.push("target_include_directories(${PROJECT_NAME}.elf PRIVATE", "    " + asmInc, ")");
    if (asmDefs) lines.push("target_compile_definitions(${PROJECT_NAME}.elf PRIVATE", "    " + asmDefs, ")");
    if (asmFlags) lines.push("target_compile_options(${PROJECT_NAME}.elf PRIVATE", ...cfgs.filter((c) => c.asmFlags.length).map((c) => `    $<$<AND:$<CONFIG:${c.name}>,$<COMPILE_LANGUAGE:ASM>>:${unique(withDebug(c, c.asmFlags)).join("\\;")}>`), ")");
  }
  // collegamento
  lines.push("");
  const ld = ldFor(base);
  if (!ld) notes.push("Nessun linker script: aggiungi -T<file>.ld a target_link_options.");
  const link = ["-T${CMAKE_SOURCE_DIR}/" + (ld || "LINKER.ld"), ...cpu];
  if (base.nano !== false) link.push("--specs=nano.specs");
  if (base.nosys !== false) link.push("--specs=nosys.specs");
  if (base.printfFloat) link.push("-Wl,-u,_printf_float");
  if (base.nostart) link.push("-nostartfiles");
  if (base.nostdlibs) link.push("-nostdlib");
  if (base.gcSections !== false) link.push("-Wl,--gc-sections");
  link.push("-static", "-Wl,-Map=${PROJECT_NAME}.map", "-Wl,--start-group", "-lc", "-lm", ...(cxxUsed ? ["-lstdc++", "-lsupc++"] : []), "-Wl,--end-group");
  for (const f of unique(cfgs.flatMap((c) => c.ldFlags))) if (!link.includes(f)) link.push(f);
  for (const l of unique(cfgs.flatMap((c) => c.libPaths))) link.push("-L${CMAKE_SOURCE_DIR}/" + l);
  const libs = unique(cfgs.flatMap((c) => c.libs));
  lines.push("target_link_options(${PROJECT_NAME}.elf PRIVATE", ...link.map((l) => "    " + (/[\s;]/.test(l) ? q(l) : l)), ")");
  if (libs.length) lines.push(`target_link_libraries(\${PROJECT_NAME}.elf PRIVATE ${libs.join(" ")})`);
  lines.push("");
  lines.push("add_custom_command(TARGET ${PROJECT_NAME}.elf POST_BUILD",
    "  COMMAND ${CMAKE_SIZE} $<TARGET_FILE:${PROJECT_NAME}.elf>",
    "  COMMAND ${CMAKE_OBJCOPY} -O ihex   $<TARGET_FILE:${PROJECT_NAME}.elf> ${PROJECT_NAME}.hex",
    "  COMMAND ${CMAKE_OBJCOPY} -O binary $<TARGET_FILE:${PROJECT_NAME}.elf> ${PROJECT_NAME}.bin)");

  const tcT = { system: "Generic", processor: "arm", prefix: "arm-none-eabi-" };
  let tc = firmware.toolchainFile(tcT, cpu.join(" "));
  tc = tc.replace('set(CMAKE_ASM_FLAGS_INIT "${CANNIDE_CPU_FLAGS}")', 'set(CMAKE_ASM_FLAGS_INIT "${CANNIDE_CPU_FLAGS} -x assembler-with-cpp")');
  if (opts.cubeBin) {
    const bin = String(opts.cubeBin).replace(/\\/g, "/").replace(/\/+$/, "");
    // La toolchain di CubeIDE ha la precedenza sul PATH: lì può esserci un arm-none-eabi di un'altra installazione
    // (es. Vitis), che compila ma non è quella con cui il progetto è stato creato. TOOLCHAIN_DIR la sostituisce.
    // elseif esplicito: un set() prima dell'if verrebbe sovrascritto da find_program, che cerca nel PATH.
    tc = tc.replace("else()\n  find_program(CANNIDE_TC_GCC", `elseif(EXISTS "${bin}")\n  # Toolchain di STM32CubeIDE rilevata su questo computer: ha la precedenza sul PATH.\n  set(_tc "${bin}/")\nelse()\n  find_program(CANNIDE_TC_GCC`);
  }

  const names = cfgs.map((c) => slug(c.name));
  const presets = {
    version: 3,
    configurePresets: cfgs.map((c, i) => ({ name: names[i], displayName: c.name, binaryDir: "${sourceDir}/build/" + names[i], toolchainFile: "${sourceDir}/cmake/toolchain.cmake", cacheVariables: { CMAKE_BUILD_TYPE: c.name, CMAKE_EXPORT_COMPILE_COMMANDS: "ON" } })),
    buildPresets: names.map((n) => ({ name: n, configurePreset: n })),
  };
  const mcu = base.mcu || (p.ioc && (p.ioc.mcu || p.ioc.userName)) || null;
  const target = openocdTarget(mcu);
  if (!target) notes.push("Famiglia STM32 non riconosciuta per OpenOCD: imposta il file target a mano nel dialogo Debug.");
  return {
    files: { "CMakeLists.txt": lines.join("\n") + "\n", "cmake/toolchain.cmake": tc, "CMakePresets.json": JSON.stringify(presets, null, 2) + "\n" },
    presets: names, notes, elf: name + ".elf", gdb: "arm-none-eabi-gdb", prefix: "arm-none-eabi-", mcu, openocdTarget: target, cpu,
    sourceCount: allKeys.length,
  };
}

/** Configurazione di debug consigliata (compatibile con getDebugConfig/setDebugConfig). */
function debugConfigFor(p, gen_, opts = {}) {
  const L = (p.launches || []).find((l) => l.isStlink) || (p.launches || [])[0] || null;
  const probesLib = require("./probes");
  const useOcd = opts.server === "openocd";
  const params = useOcd
    ? { target: (gen_ && gen_.openocdTarget) || "target/stm32f4x.cfg", ...(L && L.freq ? { speed: L.freq } : {}), ...(L && L.serial ? { serial: L.serial } : {}) }
    : { iface: L && L.iface === "JTAG" ? "JTAG" : "SWD", ...(L && L.port ? { port: L.port } : {}), ...(L && L.serial ? { serial: L.serial } : {}), ...(opts.cube ? { cube: opts.cube } : {}), ...(opts.serverPath ? { path: opts.serverPath } : {}) };
  const cfg = probesLib.buildConfig(useOcd ? "stlink" : "stlink-gdbserver", params, { platform: opts.platform });
  return { ...cfg, program: path.join(p.dir, "build", (gen_ && gen_.presets[0]) || "debug", gen_ ? gen_.elf : p.name + ".elf"), gdb: opts.gdb || (gen_ && gen_.gdb) || "arm-none-eabi-gdb", cwd: p.dir, stopAtMain: true, svd: L && L.svd ? L.svd : undefined };
}

/** Installazione di STM32CubeIDE: toolchain, ST-LINK_gdbserver, CubeProgrammer, OpenOCD (se presenti). */
function detectCubeIde({ platform = process.platform, env = process.env, exists = fs.existsSync, readdir = (d) => fs.readdirSync(d) } = {}) {
  const home = env.HOME || env.USERPROFILE || "";
  const roots = [];
  const bases = platform === "win32" ? ["C:\\ST", env.ProgramFiles && pjoin(platform, env.ProgramFiles, "STMicroelectronics"), "C:\\Program Files\\STMicroelectronics"] : ["/opt/st", home && pjoin(platform, home, "st"), "/usr/local/st", "/Applications/STM32CubeIDE.app/Contents/Eclipse"];
  for (const b of bases.filter(Boolean)) {
    let names = []; try { names = readdir(b); } catch (e) { continue; }
    for (const n of names.filter((x) => /stm32cubeide/i.test(x)).sort().reverse()) roots.push(pjoin(platform, b, n));
  }
  const out = [];
  for (const r of roots) {
    const plug = [pjoin(platform, r, "plugins"), pjoin(platform, r, "STM32CubeIDE", "plugins")].find((d) => { try { return exists(d); } catch (e) { return false; } });
    if (!plug) continue;
    let ps = []; try { ps = readdir(plug); } catch (e) { continue; }
    // CubeIDE 2.x installa per ogni plugin sia la cartella sia un .jar con lo stesso prefisso: si considerano solo
    // le voci che hanno davvero tools/bin, altrimenti l'ordinamento sceglie il .jar e la toolchain risulta assente.
    const bin = (re) => {
      for (const d of ps.filter((x) => re.test(x) && !/\.jar$/i.test(x)).sort().reverse()) {
        const b = pjoin(platform, plug, d, "tools", "bin");
        if (exists(b)) return b;
      }
      return null;
    };
    const ext = platform === "win32" ? ".exe" : "";
    const gccBin = bin(/externaltools\.gnu-tools-for-stm32/);
    const stlinkBin = bin(/externaltools\.stlink-gdb-server/);
    const cubeProg = bin(/externaltools\.cubeprogrammer/);
    const openocdBin = bin(/externaltools\.openocd/);
    out.push({
      root: r, plugins: plug, gccBin: gccBin && exists(pjoin(platform, gccBin, "arm-none-eabi-gcc" + ext)) ? gccBin : null,
      gdbServer: stlinkBin && exists(pjoin(platform, stlinkBin, "ST-LINK_gdbserver" + ext)) ? pjoin(platform, stlinkBin, "ST-LINK_gdbserver" + ext) : null,
      programmerBin: cubeProg, openocdBin,
    });
  }
  return out;
}

module.exports = { parseXml, parseProject, parseCproject, parseIoc, parseLaunch, resolveLink, toProjectRel, splitArgs, openocdTarget, coreFromMcu, scan, scanProject, generate, debugConfigFor, detectCubeIde };
