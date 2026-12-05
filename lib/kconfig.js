// Parser Kconfig (sottoinsieme ampio), valutazione di dipendenze/select/default e lettura/scrittura di .config.
"use strict";
const path = require("path");

const ORDER = { n: 0, m: 1, y: 2 };
const TRI = ["n", "m", "y"];
const tri = (v) => (v === "y" || v === "m" ? v : "n");
const unq = (s) => (s[0] === '"' ? s.slice(1, -1).replace(/\\(.)/g, "$1") : s[0] === "'" ? s.slice(1, -1) : s);
const isNum = (s) => /^(0x[0-9a-f]+|-?\d+)$/i.test(s);

function tokenize(s) {
  const re = /\s*(&&|\|\||!=|<=|>=|=|<|>|!|\(|\)|"(?:[^"\\]|\\.)*"|'[^']*'|[^\s&|!=<>()"']+)/y;
  const out = [];
  let m;
  while ((m = re.exec(s))) out.push(m[1]);
  return out;
}

function compare(a, b, op) {
  let x = a, y = b;
  if (isNum(a) && isNum(b)) { x = Number(a); y = Number(b); }
  switch (op) {
    case "=": return x === y;
    case "!=": return x !== y;
    case "<": return x < y;
    case ">": return x > y;
    case "<=": return x <= y;
    default: return x >= y;
  }
}

/** Valuta un'espressione Kconfig; get(nome) restituisce il valore di un simbolo o undefined. Risultato: 'n'|'m'|'y'. */
function evalExpr(src, get) {
  const t = tokenize(src || "y");
  let p = 0;
  const val = (tok) => {
    if (tok[0] === '"' || tok[0] === "'") return unq(tok);
    if (tok === "y" || tok === "m" || tok === "n") return tok;
    const v = get(tok);
    if (v !== undefined) return v;
    return /^[A-Z_][A-Z0-9_]*$/.test(tok) ? "n" : tok;
  };
  function or() {
    let a = and();
    while (t[p] === "||") { p++; const b = and(); a = TRI[Math.max(ORDER[tri(a)], ORDER[tri(b)])]; }
    return a;
  }
  function and() {
    let a = cmp();
    while (t[p] === "&&") { p++; const b = cmp(); a = TRI[Math.min(ORDER[tri(a)], ORDER[tri(b)])]; }
    return a;
  }
  function cmp() {
    const a = un();
    const op = t[p];
    if (["=", "!=", "<", ">", "<=", ">="].includes(op)) { p++; return compare(a, un(), op) ? "y" : "n"; }
    return a;
  }
  function un() {
    if (t[p] === "!") { p++; const x = tri(un()); return x === "y" ? "n" : x === "n" ? "y" : "m"; }
    if (t[p] === "(") { p++; const a = or(); if (t[p] === ")") p++; return a; }
    const tok = t[p++];
    return tok === undefined ? "n" : val(tok);
  }
  return tri(or());
}

function stripComment(line) {
  let q = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === "\\") i++; else if (c === q) q = null; }
    else if (c === '"' || c === "'") q = c;
    else if (c === "#" && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

const PROMPT_RE = /^("(?:[^"\\]|\\.)*"|'[^']*')\s*(?:if\s+(.+))?$/;
const splitIf = (s) => { const m = /^(.*?)\s+if\s+(.+)$/.exec(s); return m ? [m[1].trim(), m[2].trim()] : [s.trim(), null]; };

function parseKconfig(rootFile, opts) {
  const readFile = opts.readFile;
  const vars = opts.vars || {};
  const symbols = new Map();
  const order = [];
  const warnings = [];
  const root = { k: "menu", t: "Configurazione", c: [] };
  const stack = [{ node: root, deps: [], transparent: false }];
  const srcRoot = path.dirname(rootFile);
  let choiceSeq = 0;

  const container = () => { for (let i = stack.length - 1; i >= 0; i--) if (!stack[i].transparent) return stack[i].node; };
  const stackDeps = () => stack.flatMap((s) => s.deps);
  const sym = (name) => {
    let s = symbols.get(name);
    if (!s) {
      s = { name, type: null, prompt: null, promptCond: null, deps: [], defaults: [], selects: [], implies: [], ranges: [], help: "", selectedBy: [], choice: null, file: null };
      symbols.set(name, s); order.push(name);
    }
    return s;
  };
  const subst = (s) => s.replace(/\$\(([A-Za-z0-9_]+)\)/g, (_, v) => (v in vars ? vars[v] : `\0${v}`));

  function parseFile(file, depth) {
    let text;
    try { text = readFile(file); } catch (e) { warnings.push(`impossibile leggere ${file}`); return; }
    if (depth > 40) { warnings.push(`source troppo annidati: ${file}`); return; }
    const lines = text.replace(/\\\r?\n/g, " ").split(/\r?\n/);
    let cur = null; // { deps: array, sym?: s, node?: container }
    for (let li = 0; li < lines.length; li++) {
      const raw = stripComment(lines[li]);
      const line = raw.trim();
      if (!line) continue;
      const sp = line.search(/\s/);
      const kw = sp < 0 ? line : line.slice(0, sp);
      const rest = sp < 0 ? "" : line.slice(sp).trim();
      switch (kw) {
        case "mainmenu": root.t = unq(rest); break;
        case "config": case "menuconfig": {
          const s = sym(rest); s.file = file;
          const defDeps = stackDeps().slice();
          const node = { k: "config", n: rest };
          container().c.push(node);
          const ch = stack.slice().reverse().find((e) => e.choice);
          if (ch) { s.choice = ch.choice.id; ch.choice.members.push(rest); }
          cur = { sym: s, deps: defDeps, firstDef: !s.defined };
          s.defined = true;
          break;
        }
        case "menu": {
          const node = { k: "menu", t: unq(rest), c: [] };
          container().c.push(node);
          const e = { node, deps: [], transparent: false };
          stack.push(e); cur = { deps: e.deps };
          break;
        }
        case "endmenu": case "endchoice": if (stack.length > 1) stack.pop(); cur = null; break;
        case "choice": {
          const node = { k: "choice", t: rest || "Scelta", c: [] };
          container().c.push(node);
          const e = { node, deps: [], transparent: false, choice: { id: ++choiceSeq, members: [] } };
          e.node.choice = e.choice.id;
          stack.push(e); cur = { deps: e.deps, choiceEntry: e };
          break;
        }
        case "if": { const e = { node: null, deps: [rest], transparent: true }; stack.push(e); cur = null; break; }
        case "endif": if (stack.length > 1) stack.pop(); cur = null; break;
        case "comment": container().c.push({ k: "comment", t: unq(rest) }); cur = null; break;
        case "source": case "rsource": case "osource": case "orsource": {
          const p = subst(unq(rest));
          if (p.includes("\0")) { warnings.push(`variabile non definita in: ${rest}`); break; }
          const base = kw[0] === "r" || kw.startsWith("or") ? path.dirname(file) : srcRoot;
          parseFile(path.resolve(base, p), depth + 1);
          cur = null;
          break;
        }
        case "bool": case "tristate": case "string": case "int": case "hex":
          if (cur && cur.sym) {
            cur.sym.type = kw;
            if (rest) { const m = PROMPT_RE.exec(rest); if (m && cur.firstDef !== false) { cur.sym.prompt = unq(m[1]); cur.sym.promptCond = m[2] || null; cur.sym.deps = cur.deps; } }
          } else if (cur && cur.choiceEntry && rest) { const m = PROMPT_RE.exec(rest); if (m) cur.choiceEntry.node.t = unq(m[1]); }
          break;
        case "def_bool": case "def_tristate": {
          if (!cur || !cur.sym) break;
          cur.sym.type = kw.slice(4);
          const [v, c] = splitIf(rest);
          cur.sym.defaults.push({ value: v, cond: c, deps: cur.deps });
          break;
        }
        case "prompt": {
          const m = PROMPT_RE.exec(rest);
          if (!m) break;
          if (cur && cur.sym) { cur.sym.prompt = unq(m[1]); cur.sym.promptCond = m[2] || null; cur.sym.deps = cur.deps; }
          else if (cur && cur.choiceEntry) cur.choiceEntry.node.t = unq(m[1]);
          break;
        }
        case "default": if (cur && cur.sym) { const [v, c] = splitIf(rest); cur.sym.defaults.push({ value: v, cond: c, deps: cur.deps }); } break;
        case "depends": { const m = /^on\s+(.+)$/.exec(rest); if (m && cur) cur.deps.push(m[1]); break; }
        case "select": case "imply": if (cur && cur.sym) { const [v, c] = splitIf(rest); (kw === "select" ? cur.sym.selects : cur.sym.implies).push({ target: v, cond: c, deps: cur.deps }); } break;
        case "range": if (cur && cur.sym) { const [v, c] = splitIf(rest); const [lo, hi] = v.split(/\s+/); cur.sym.ranges.push({ lo, hi, cond: c, deps: cur.deps }); } break;
        case "help": case "---help---": {
          let j = li + 1;
          while (j < lines.length && !lines[j].trim()) j++;
          const indent = j < lines.length ? lines[j].match(/^\s*/)[0].replace(/\t/g, "        ").length : 0;
          const body = [];
          for (; j < lines.length; j++) {
            if (!lines[j].trim()) { body.push(""); continue; }
            if (lines[j].match(/^\s*/)[0].replace(/\t/g, "        ").length < indent || indent === 0) break;
            body.push(lines[j].trim());
          }
          if (cur && cur.sym) cur.sym.help = body.join("\n").trim();
          li = j - 1;
          break;
        }
        default: break; // visible, option, modules, optional, set...
      }
    }
  }

  parseFile(rootFile, 0);
  for (const s of symbols.values()) for (const sel of s.selects) { const t = symbols.get(sel.target); if (t) t.selectedBy.push({ by: s.name, cond: sel.cond, deps: sel.deps }); }
  const choices = new Map();
  for (const s of symbols.values()) if (s.choice) { if (!choices.has(s.choice)) choices.set(s.choice, []); choices.get(s.choice).push(s.name); }
  return { root, symbols, order, warnings, choices };
}

const condTrue = (c, get) => c == null || evalExpr(c, get) !== "n";
const depsVal = (deps, get) => { let v = "y"; for (const d of deps) { const x = evalExpr(d, get); if (ORDER[x] < ORDER[v]) v = x; } return v; };

/** Calcola i valori effettivi. user: Map nome->valore. Ritorna {vals, editable, forced}. */
function resolve(model, user) {
  const vals = new Map();
  const get = (n) => (model.symbols.has(n) ? vals.get(n) ?? (model.symbols.get(n).type === "bool" || model.symbols.get(n).type === "tristate" ? "n" : "") : undefined);
  const editable = new Map();
  const forced = new Map();
  for (let pass = 0; pass < 4; pass++) {
    for (const name of model.order) {
      const s = model.symbols.get(name);
      if (!s.type) continue;
      let vis = depsVal(s.deps, get);
      if (s.prompt && s.promptCond && !condTrue(s.promptCond, get)) vis = "n";
      const canEdit = !!s.prompt && vis !== "n";
      let v;
      if (vis === "n") v = s.type === "bool" || s.type === "tristate" ? "n" : "";
      else if (canEdit && user.has(name)) v = user.get(name);
      else {
        v = s.type === "bool" || s.type === "tristate" ? "n" : s.type === "int" || s.type === "hex" ? "" : "";
        for (const d of s.defaults) {
          if (depsVal(d.deps, get) === "n" || !condTrue(d.cond, get)) continue;
          const raw = d.value;
          v = s.type === "bool" || s.type === "tristate" ? evalExpr(raw, get) : raw[0] === '"' ? unq(raw) : model.symbols.has(raw) ? get(raw) : raw;
          break;
        }
      }
      let f = null;
      if (s.type === "bool" || s.type === "tristate") {
        let sel = "n";
        for (const sb of s.selectedBy) {
          const byv = get(sb.by);
          if (byv && byv !== "n" && depsVal(sb.deps, get) !== "n" && condTrue(sb.cond, get)) { const c = TRI[Math.min(ORDER[byv], ORDER[sb.cond ? evalExpr(sb.cond, get) : "y"])]; if (ORDER[c] > ORDER[sel]) { sel = c; f = sb.by; } }
        }
        if (ORDER[sel] > ORDER[v]) v = s.type === "bool" && sel === "m" ? "y" : sel; else f = null;
      }
      vals.set(name, v);
      editable.set(name, canEdit && !f);
      forced.set(name, f);
    }
  }
  return { vals, editable, forced };
}

function parseConfig(text, prefix = "CONFIG_") {
  const user = new Map();
  for (const line of text.split(/\r?\n/)) {
    let m = new RegExp(`^# ${prefix}([A-Za-z0-9_]+) is not set`).exec(line);
    if (m) { user.set(m[1], "n"); continue; }
    m = new RegExp(`^${prefix}([A-Za-z0-9_]+)=(.*)$`).exec(line);
    if (m) user.set(m[1], m[2][0] === '"' ? m[2].slice(1, -1).replace(/\\(.)/g, "$1") : m[2]);
  }
  return user;
}

/** Imposta un valore; per le choice azzera gli altri membri. */
function applySet(model, user, name, value) {
  const s = model.symbols.get(name);
  if (!s) return;
  user.set(name, value);
  if (s.choice && value !== "n") for (const o of model.choices.get(s.choice)) if (o !== name) user.set(o, "n");
}

function serialize(model, res, oldText, prefix = "CONFIG_") {
  const out = ["#", "# Generato da CannIDE (esegui `make olddefconfig` per la normalizzazione ufficiale)", "#"];
  for (const name of model.order) {
    const s = model.symbols.get(name);
    if (!s.type) continue;
    const v = res.vals.get(name);
    if (depsVal(s.deps, (n) => res.vals.get(n)) === "n") continue;
    if (s.type === "bool" || s.type === "tristate") out.push(v === "n" ? `# ${prefix}${name} is not set` : `${prefix}${name}=${v}`);
    else if (s.type === "string") out.push(`${prefix}${name}="${(v || "").replace(/(["\\])/g, "\\$1")}"`);
    else if (v !== "" && v !== undefined) out.push(`${prefix}${name}=${v}`);
  }
  // conserva le righe di simboli sconosciuti al modello
  const known = new Set(model.order);
  for (const line of oldText.split(/\r?\n/)) {
    const m = new RegExp(`^(?:# )?${prefix}([A-Za-z0-9_]+)[= ]`).exec(line);
    if (m && !known.has(m[1])) out.push(line);
  }
  return out.join("\n") + "\n";
}

/** Grafo delle dipendenze fra simboli: archi "depends" (dipendenza) e "select" (selezione). */
const SYM_RE = /[A-Za-z_][A-Za-z0-9_]*/g;
function symbolsIn(expr, known) {
  const out = [];
  for (const m of String(expr || "").matchAll(SYM_RE)) if (known.has(m[0])) out.push(m[0]);
  return out;
}

function dependencyGraph(model, { limit = 200 } = {}) {
  const known = model.symbols;
  const nodes = new Map();
  const edges = [];
  const seen = new Set();
  const addNode = (id) => { if (!nodes.has(id)) nodes.set(id, { id, label: id, kind: "symbol" }); };
  const addEdge = (from, to, kind) => { const k = from + ">" + to + ":" + kind; if (seen.has(k)) return; seen.add(k); edges.push({ from, to, kind }); };
  for (const name of model.order) {
    const s = known.get(name);
    if (!s || !s.type) continue;
    for (const d of s.deps || []) for (const dep of symbolsIn(d, known)) { addNode(dep); addNode(name); addEdge(dep, name, "depends"); }
    for (const sb of s.selectedBy || []) { addNode(sb.by); addNode(name); addEdge(sb.by, name, "select"); }
  }
  const list = [...nodes.values()].slice(0, limit);
  const ids = new Set(list.map((n) => n.id));
  return { nodes: list, edges: edges.filter((e) => ids.has(e.from) && ids.has(e.to)) };
}

module.exports = { parseKconfig, evalExpr, resolve, parseConfig, applySet, serialize, dependencyGraph, symbolsIn };
