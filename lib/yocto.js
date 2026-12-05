// Utilita Yocto: bblayers/local.conf, scansione layer e blocco gestito da CannIDE in local.conf.
"use strict";
const fs = require("fs");
const path = require("path");

const OLD_SERIES = new Set(["rocko", "sumo", "thud", "warrior", "zeus", "dunfell", "gatesgarth", "hardknott"]);
const BEGIN = "# >>> cannide managed (non modificare a mano) >>>";
const END = "# <<< cannide managed <<<";

function logicalLines(text) {
  return text.replace(/\\\r?\n/g, " ").split(/\r?\n/);
}

function parseAssignments(text) {
  const out = [];
  const re = /^\s*(?:export\s+)?([A-Za-z0-9_${}.+:\-\/]+?)\s*(\?\?=|\?=|:=|\+=|=\+|\.=|=\.|=)\s*(["'])([\s\S]*?)\3\s*$/;
  for (const l of logicalLines(text)) {
    if (/^\s*#/.test(l)) continue;
    const m = re.exec(l);
    if (m) out.push({ name: m[1], op: m[2], value: m[4] });
  }
  return out;
}

function getBblayers(text, topdir) {
  const val = parseAssignments(text).filter((a) => a.name === "BBLAYERS").map((a) => a.value).join(" ");
  return val.split(/\s+/).filter(Boolean).map((p) => p.replace(/\$\{TOPDIR\}/g, topdir));
}

function recipeInfo(file) {
  const m = /^(.+?)\.(bb|bbappend)$/.exec(file);
  if (!m) return null;
  const [name, ...ver] = m[1].split("_");
  return { name, version: ver.join("_") || "", append: m[2] === "bbappend" };
}

const nodefs = {
  readdir: (d) => fs.readdirSync(d, { withFileTypes: true }).map((e) => ({ name: e.name, isDir: e.isDirectory() })),
  readFile: (p) => fs.readFileSync(p, "utf8"),
};

function scanLayer(dir, api = nodefs) {
  const L = { path: dir, collection: path.basename(dir), series: [], depends: [], recipes: [], machines: [], distros: [], images: [] };
  try {
    for (const a of parseAssignments(api.readFile(path.join(dir, "conf", "layer.conf")))) {
      if (a.name === "BBFILE_COLLECTIONS") L.collection = a.value.trim().split(/\s+/)[0] || L.collection;
      if (a.name.startsWith("LAYERSERIES_COMPAT")) L.series.push(...a.value.trim().split(/\s+/).filter(Boolean));
      if (a.name.startsWith("LAYERDEPENDS_")) L.depends.push(...a.value.trim().split(/\s+/).filter(Boolean).map((x) => x.split(":")[0]));
    }
  } catch (e) { /* layer senza layer.conf leggibile */ }
  const list = (d) => { try { return api.readdir(d); } catch (e) { return []; } };
  for (const e of list(path.join(dir, "conf", "machine"))) if (!e.isDir && e.name.endsWith(".conf")) L.machines.push(e.name.slice(0, -5));
  for (const e of list(path.join(dir, "conf", "distro"))) if (!e.isDir && e.name.endsWith(".conf")) L.distros.push(e.name.slice(0, -5));
  const walk = (d, depth) => {
    for (const e of list(d)) {
      const p = path.join(d, e.name);
      if (e.isDir) { if (depth < 3) walk(p, depth + 1); continue; }
      const info = recipeInfo(e.name);
      if (!info) continue;
      L.recipes.push({ ...info, file: p });
      if (!info.append && (/(^|\/)images?$/.test(d.split(path.sep).join("/")) || /-image(-.+)?$/.test(info.name) || info.name.startsWith("core-image"))) L.images.push(info.name);
    }
  };
  for (const e of list(dir)) if (e.isDir && e.name.startsWith("recipes-")) walk(path.join(dir, e.name), 1);
  return L;
}

function usesColonOverrides(layers) {
  const s = layers.flatMap((l) => l.series);
  if (s.some((x) => OLD_SERIES.has(x))) return false;
  return true;
}

const q = (v) => `"${v}"`;
const words = (v) => (v || "").split(/\s+/).filter(Boolean);

function renderBlock(s, colon = true) {
  const sep = colon ? ":" : "_";
  const lines = [BEGIN];
  if (s.image) lines.push(`# cannide-image: ${s.image}`);
  if (s.machine) lines.push(`MACHINE = ${q(s.machine)}`);
  if (s.distro) lines.push(`DISTRO = ${q(s.distro)}`);
  if (s.install && s.install.length) lines.push(`IMAGE_INSTALL${sep}append = ${q(" " + s.install.join(" "))}`);
  if (s.features && s.features.length) lines.push(`EXTRA_IMAGE_FEATURES += ${q(s.features.join(" "))}`);
  if (s.fstypes && s.fstypes.length) lines.push(`IMAGE_FSTYPES = ${q(s.fstypes.join(" "))}`);
  lines.push(END);
  return lines.join("\n");
}

function parseBlock(text) {
  const b = text.indexOf(BEGIN), e = text.indexOf(END);
  const s = { image: "", machine: "", distro: "", install: [], features: [], fstypes: [] };
  if (b < 0 || e < b) return s;
  const body = text.slice(b + BEGIN.length, e);
  const im = /^# cannide-image:\s*(\S+)/m.exec(body);
  if (im) s.image = im[1];
  for (const a of parseAssignments(body)) {
    if (a.name === "MACHINE") s.machine = a.value;
    else if (a.name === "DISTRO") s.distro = a.value;
    else if (/^IMAGE_INSTALL[:_]append$/.test(a.name)) s.install = words(a.value);
    else if (a.name === "EXTRA_IMAGE_FEATURES") s.features = words(a.value);
    else if (a.name === "IMAGE_FSTYPES") s.fstypes = words(a.value);
  }
  return s;
}

function applyBlock(text, settings, colon = true) {
  const block = renderBlock(settings, colon);
  const b = text.indexOf(BEGIN), e = text.indexOf(END);
  if (b >= 0 && e > b) return text.slice(0, b) + block + text.slice(e + END.length);
  return text.replace(/\s*$/, "\n\n") + block + "\n";
}

/** Cerca oe-init-build-env risalendo dalla cartella di build. */
function findInitScript(buildDir, configured, exists = fs.existsSync) {
  const cands = [];
  if (configured) cands.push(configured);
  let d = path.dirname(buildDir);
  for (let i = 0; i < 4; i++) {
    cands.push(d, path.join(d, "poky"), path.join(d, "sources", "poky"), path.join(d, "layers", "poky"));
    d = path.dirname(d);
  }
  return cands.find((c) => exists(path.join(c, "oe-init-build-env")));
}

const shq = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
function buildCommand(initDir, buildDir, args) {
  return `cd ${shq(initDir)} && source oe-init-build-env ${shq(buildDir)} && bitbake ${args}`;
}

/** Converte un percorso Windows in percorso WSL (/mnt/c/...). Percorsi gia' POSIX restano invariati. */
function toWslPath(p) {
  const s = String(p || "");
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(s);
  if (!m) return s.replace(/\\/g, "/");
  return "/mnt/" + m[1].toLowerCase() + "/" + m[2].replace(/\\/g, "/");
}

/** Comando bitbake da eseguire dentro WSL (wsl.exe -d <distro> -- bash -lc "..."). */
function wslCommand(initDir, buildDir, args, { distro = "", wslExe = "wsl.exe" } = {}) {
  const inner = buildCommand(toWslPath(initDir), toWslPath(buildDir), args);
  const d = distro ? ` -d ${distro}` : "";
  return `${wslExe}${d} -- bash -lc ${shq(inner)}`;
}

/** Argomenti per spawn di wsl.exe (senza passare da una stringa di shell). */
function wslArgv(initDir, buildDir, args, { distro = "" } = {}) {
  const inner = buildCommand(toWslPath(initDir), toWslPath(buildDir), args);
  const argv = [];
  if (distro) argv.push("-d", distro);
  argv.push("--", "bash", "-lc", inner);
  return { exe: "wsl.exe", args: argv };
}

/** Dove puo' girare bitbake: linux nativo, oppure Windows con WSL disponibile. */
function bitbakeCapability({ platform = process.platform, wsl = null } = {}) {
  if (platform === "linux") return { canRun: true, mode: "native", reason: "" };
  if (platform === "win32") {
    if (wsl && wsl.available) return { canRun: true, mode: "wsl", distro: wsl.defaultDistro || "", reason: "" };
    return { canRun: false, mode: "none", reason: "bitbake richiede Linux: installa WSL (wsl --install) oppure usa una macchina Linux. Su Windows restano disponibili struttura, ricette e dipendenze in sola lettura." };
  }
  return { canRun: false, mode: "none", reason: "bitbake richiede Linux (questo sistema e' " + platform + "). Restano disponibili struttura, ricette e dipendenze in sola lettura." };
}

module.exports = { parseAssignments, getBblayers, recipeInfo, scanLayer, usesColonOverrides, renderBlock, parseBlock, applyBlock, findInitScript, buildCommand, toWslPath, wslCommand, wslArgv, bitbakeCapability, BEGIN, END };
