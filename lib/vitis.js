// Importazione di workspace AMD Vitis: Vitis Unified IDE (2023.2 e successivi, in particolare 2026.1+) e Vitis classico (Eclipse).
// L'ambiente Vitis deve essere gia' installato: qui si leggono solo i file del workspace.
"use strict";
const fs = require("fs");
const path = require("path");

const IGNORE = new Set(["node_modules", ".git", ".svn", ".hg", "__pycache__"]);
const read = (p) => { try { return fs.readFileSync(p, "utf8"); } catch (e) { return null; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } };
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } };
const list = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return []; } };

/** JSON tollerante: commenti // e /* *\/ e virgole finali (i file di Vitis sono scritti da strumenti diversi). */
function parseJsonLoose(text) {
  if (text == null) return null;
  const clean = text.replace(/^\uFEFF/, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'\\])\/\/.*$/gm, "$1").replace(/,\s*([}\]])/g, "$1");
  try { return JSON.parse(clean); } catch (e) { return null; }
}

/** Cerca ricorsivamente (profondita' limitata) file con un certo nome o estensione. */
function findFiles(root, test, { maxDepth = 4, max = 200 } = {}) {
  const out = [];
  const walk = (d, depth) => {
    if (out.length >= max) return;
    for (const e of list(d)) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (depth < maxDepth && !IGNORE.has(e.name)) walk(p, depth + 1); }
      else if (test(e.name, p)) out.push(p);
    }
  };
  walk(root, 0);
  return out;
}

const newest = (files) => files.map((f) => ({ f, t: fs.statSync(f).mtimeMs })).sort((a, b) => b.t - a.t).map((x) => x.f);

/** Legge _ide/.theia/launch.json (o .vscode/launch.json) di un componente. */
function readLaunch(dir) {
  for (const rel of ["_ide/.theia/launch.json", "_ide/launch.json", ".theia/launch.json", ".vscode/launch.json"]) {
    const j = parseJsonLoose(read(path.join(dir, rel)));
    if (j) { const cfgs = Array.isArray(j.configurations) ? j.configurations : []; return { file: path.join(dir, rel), configurations: cfgs.map((c) => ({ name: c.name || "", type: c.type || "", request: c.request || "", program: c.program || c.elf || c.executable || "", target: c.target || c.hwServer || "", raw: c })) }; }
  }
  return null;
}

/** Processore dedotto dal testo: vince il piu' specifico (non il primo che compare). MicroBlaze solo se non c'è un processore ARM. */
const PROC_PRIORITY = ["ps7_cortexa9", "psu_cortexa53", "psu_cortexr5", "psv_cortexa72", "psv_cortexr5", "psx_cortexa78", "psx_cortexr52", "cortexa9", "cortexa53", "cortexa72", "cortexr5", "microblaze"];
function detectProcessor(text) {
  const t = String(text || "").toLowerCase();
  for (const p of PROC_PRIORITY) if (t.includes(p)) return p;
  const m = /\b(ps\d*_\w+|psx_\w+)/.exec(t); return m ? m[1] : null;
}
/** Famiglia per gli script di programmazione. */
function familyOf(proc) {
  const p = String(proc || "").toLowerCase();
  if (/^ps7_|cortexa9/.test(p)) return "zynq7000"; if (/^psu_|cortexa53|cortexr5/.test(p)) return "zynqmp"; if (/^psv_|^psx_|cortexa72|cortexa78|cortexr52/.test(p)) return "versal"; if (/microblaze/.test(p)) return "microblaze"; return "";
}

/** Analizza un componente Vitis Unified (cartella con vitis-comp.json). */
function parseUnifiedComponent(dir) {
  const j = parseJsonLoose(read(path.join(dir, "vitis-comp.json"))) || {};
  const name = j.name || j.componentName || path.basename(dir);
  const rawType = String(j.type || j.componentType || j.kind || "").toUpperCase();
  const hasXpfm = findFiles(dir, (n) => n.endsWith(".xpfm"), { maxDepth: 3, max: 3 });
  const hasCmake = isFile(path.join(dir, "CMakeLists.txt")) || isFile(path.join(dir, "src", "CMakeLists.txt"));
  const hasSrc = isDir(path.join(dir, "src"));
  let kind = "other";
  if (/PLATFORM/.test(rawType) || hasXpfm.length || isFile(path.join(dir, "platform.tcl")) || isFile(path.join(dir, "platform.json"))) kind = "platform";
  else if (/DOMAIN|BSP/.test(rawType)) kind = "domain";
  else if (/HLS|KERNEL|HOST|AIE|ACCEL/.test(rawType)) kind = "accelerated";
  else if (/APP|EMBED/.test(rawType) || hasCmake || isFile(path.join(dir, "src", "UserConfig.cmake")) || isFile(path.join(dir, "UserConfig.cmake"))) kind = "application";
  const comp = { name, dir, format: "unified", kind, rawType: rawType || null, json: j };
  const platformRef = j.platform || j.platformName || (j.configuration && j.configuration.platform) || null;
  comp.platformRef = typeof platformRef === "string" ? platformRef : platformRef && (platformRef.path || platformRef.name) || null;
  comp.domain = j.domain || (j.configuration && j.configuration.domain) || null;
  comp.template = j.template || null;
  const sampleText = [read(path.join(dir, "src", "UserConfig.cmake")), read(path.join(dir, "UserConfig.cmake")), read(path.join(dir, "CMakeLists.txt")), JSON.stringify(j)].filter(Boolean).join("\n");
  comp.processor = (j.processor || j.proc || detectProcessor(sampleText) || "").toString().toLowerCase() || null;
  comp.os = (j.os || (/\bfreertos\w*/i.exec(sampleText) || [])[0] || (/\bstandalone\b/i.exec(sampleText) || [])[0] || (/\blinux\b/i.exec(sampleText) || [])[0] || "").toString().toLowerCase() || null;
  comp.sources = findFiles(path.join(dir, "src"), (n) => /\.(c|cc|cpp|cxx|h|hpp|S|s|ld)$/.test(n), { maxDepth: 4, max: 400 });
  comp.linkerScripts = findFiles(dir, (n) => /\.ld$/i.test(n), { maxDepth: 3, max: 10 }).filter((p) => !/[\\/]build[\\/]/.test(p));
  comp.userConfig = [path.join(dir, "src", "UserConfig.cmake"), path.join(dir, "UserConfig.cmake")].find(isFile) || null;
  comp.cmakeLists = [path.join(dir, "CMakeLists.txt"), path.join(dir, "src", "CMakeLists.txt")].find(isFile) || null;
  comp.buildDirs = ["build", "Debug", "Release", "build/Debug", "build/Release", "_ide/build"].map((d) => path.join(dir, d)).filter(isDir);
  comp.elfs = newest(findFiles(dir, (n, p) => /\.elf$/i.test(n) && !/CMakeFiles/.test(p), { maxDepth: 4, max: 20 }));
  comp.compileDb = [...comp.buildDirs, dir].map((d) => path.join(d, "compile_commands.json")).find(isFile) || null;
  comp.launch = readLaunch(dir);
  if (kind === "platform") {
    comp.xpfm = hasXpfm[0] || null;
    comp.xsa = newest(findFiles(dir, (n) => /\.xsa$/i.test(n), { maxDepth: 4, max: 5 }))[0] || null;
    comp.bitstream = newest(findFiles(dir, (n) => /\.bit$/i.test(n), { maxDepth: 5, max: 5 }))[0] || null;
    comp.domains = findFiles(dir, (n) => n === "bsp.yaml" || n === "domain.json", { maxDepth: 5, max: 20 }).map((p) => path.relative(dir, path.dirname(p))).filter(Boolean);
    comp.fsbl = newest(findFiles(dir, (n) => /^fsbl.*\.elf$/i.test(n) || n === "zynq_fsbl.elf", { maxDepth: 5, max: 5 }))[0] || null;
    comp.ps7init = findFiles(dir, (n) => n === "ps7_init.tcl", { maxDepth: 5, max: 1 })[0] || null;
  }
  return comp;
}

/** Componente di Vitis classico (Eclipse): .project + .cproject (+ .sdkproject / system.hdf / .xsa). */
function parseClassicProject(dir) {
  const proj = read(path.join(dir, ".project"));
  const name = (proj && /<name>([^<]+)<\/name>/.exec(proj) || [])[1] || path.basename(dir);
  const sdk = read(path.join(dir, ".sdkproject")) || "";
  const hasCproject = isFile(path.join(dir, ".cproject"));
  const kind = /\.xpfm|platform\.spr/i.test(sdk) || isFile(path.join(dir, "platform.spr")) ? "platform" : hasCproject ? "application" : "other";
  const comp = { name, dir, format: "classic", kind, rawType: null, json: {}, platformRef: null, domain: null };
  comp.sources = findFiles(path.join(dir, "src"), (n) => /\.(c|cc|cpp|cxx|h|hpp|S|s|ld)$/.test(n), { maxDepth: 4, max: 400 });
  comp.linkerScripts = findFiles(dir, (n) => /\.ld$/i.test(n), { maxDepth: 3, max: 10 });
  comp.userConfig = null; comp.cmakeLists = isFile(path.join(dir, "CMakeLists.txt")) ? path.join(dir, "CMakeLists.txt") : null;
  comp.buildDirs = ["Debug", "Release"].map((d) => path.join(dir, d)).filter(isDir);
  comp.elfs = newest(findFiles(dir, (n) => /\.elf$/i.test(n), { maxDepth: 3, max: 20 }));
  comp.makefile = comp.buildDirs.map((d) => path.join(d, "makefile")).find(isFile) || null;
  comp.compileDb = null; comp.launch = null;
  const cproject = read(path.join(dir, ".cproject")) || "";
  comp.processor = detectProcessor(cproject + sdk);
  comp.os = (/\bfreertos\w*/i.exec(sdk + cproject) || /\bstandalone\b/i.exec(sdk + cproject) || [])[0] || null;
  if (kind === "platform") { comp.xsa = findFiles(dir, (n) => /\.(xsa|hdf)$/i.test(n), { maxDepth: 3, max: 1 })[0] || null; comp.xpfm = null; comp.bitstream = findFiles(dir, (n) => /\.bit$/i.test(n), { maxDepth: 4, max: 1 })[0] || null; }
  return comp;
}

/**
 * Esamina una cartella: puo' essere un workspace (contiene componenti), un singolo componente o una cartella qualsiasi.
 * Ritorna {root, isWorkspace, kind: "unified"|"classic"|"none", components: [...], warnings: []}
 */
function scanWorkspace(root) {
  const res = { root, isWorkspace: false, kind: "none", components: [], warnings: [] };
  if (!isDir(root)) { res.warnings.push("cartella non trovata"); return res; }
  const candidates = [];
  const selfUnified = isFile(path.join(root, "vitis-comp.json"));
  const selfClassic = isFile(path.join(root, ".project")) && isFile(path.join(root, ".cproject"));
  if (selfUnified) candidates.push({ dir: root, format: "unified" });
  else if (selfClassic) candidates.push({ dir: root, format: "classic" });
  else {
    for (const e of list(root)) {
      if (!e.isDirectory() || IGNORE.has(e.name) || e.name.startsWith(".") || e.name === "_ide" || e.name === "logs") continue;
      const d = path.join(root, e.name);
      if (isFile(path.join(d, "vitis-comp.json"))) candidates.push({ dir: d, format: "unified" });
      else if (isFile(path.join(d, ".project")) && isFile(path.join(d, ".cproject"))) candidates.push({ dir: d, format: "classic" });
      else {
        // un livello in piu': workspace con sottocartelle raggruppate
        for (const e2 of list(d)) if (e2.isDirectory() && !IGNORE.has(e2.name) && !e2.name.startsWith(".")) { const d2 = path.join(d, e2.name); if (isFile(path.join(d2, "vitis-comp.json"))) candidates.push({ dir: d2, format: "unified" }); }
      }
    }
  }
  for (const c of candidates) res.components.push(c.format === "unified" ? parseUnifiedComponent(c.dir) : parseClassicProject(c.dir));
  res.isWorkspace = !selfUnified && !selfClassic && res.components.length > 0;
  const formats = new Set(res.components.map((c) => c.format));
  res.kind = formats.size === 0 ? "none" : formats.size > 1 ? "mixed" : [...formats][0];
  res.hasIdeDir = isDir(path.join(root, "_ide"));
  if (!res.components.length) res.warnings.push("nessun componente Vitis trovato (cerco vitis-comp.json oppure .project/.cproject)");
  // collega le applicazioni alla loro piattaforma
  const platforms = res.components.filter((c) => c.kind === "platform");
  for (const c of res.components.filter((x) => x.kind === "application")) {
    if (c.platformRef) { const ref = path.basename(String(c.platformRef).replace(/\.xpfm$/i, "")); c.platform = platforms.find((p) => p.name === ref || p.name === c.platformRef || (p.xpfm && path.basename(p.xpfm, ".xpfm") === ref)) || null; }
    if (!c.platform && platforms.length === 1) c.platform = platforms[0];
  }
  return res;
}

/** Comandi consigliati per un componente applicativo: build e debug, a partire da quanto trovato su disco. */
function planForComponent(comp, { workspace, vitisBin } = {}) {
  const plan = { build: null, buildDir: null, elf: comp.elfs[0] || null, notes: [], family: familyOf(comp.processor) };
  if (comp.format === "unified") {
    const bd = comp.buildDirs.find((d) => isFile(path.join(d, "CMakeCache.txt")));
    if (bd) { plan.buildDir = bd; plan.build = { cmd: "cmake", args: ["--build", bd] }; plan.notes.push("Build già configurata da Vitis: uso la sua cartella e la sua toolchain."); }
    else if (comp.cmakeLists) plan.notes.push("Nessuna cartella di build trovata: compila una volta dall'IDE AMD (o con «Vitis: compila componente») per generarla.");
    plan.vitisScript = vitisBuildScript(workspace || path.dirname(comp.dir), comp.name);
  } else if (comp.makefile) { plan.buildDir = path.dirname(comp.makefile); plan.build = { cmd: "make", args: ["-C", plan.buildDir, "-j"] }; plan.notes.push("Progetto Vitis classico: uso il makefile generato in " + path.basename(plan.buildDir) + "."); }
  if (!plan.elf) plan.notes.push("Nessun file .elf trovato: compila il componente prima di avviare il debug.");
  return plan;
}

/** Script Python per `vitis -s` che compila un componente (API Python di Vitis Unified). */
function vitisBuildScript(workspace, comp) {
  const q = (s) => JSON.stringify(String(s));
  return [`import vitis`, `client = vitis.create_client()`, `client.set_workspace(path=${q(workspace)})`, `comp = client.get_component(name=${q(comp)})`, `comp.build()`, `vitis.dispose()`, ``].join("\n");
}

module.exports = { detectProcessor, familyOf, parseJsonLoose, findFiles, scanWorkspace, parseUnifiedComponent, parseClassicProject, planForComponent, vitisBuildScript, readLaunch };
