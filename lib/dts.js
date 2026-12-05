// Parser DTS tollerante + operazioni di modifica basate su offset (preserva commenti e formattazione).
"use strict";

function parse(text) {
  const n = text.length;
  let i = 0;
  const file = { label: null, name: "(file)", props: [], children: [], start: 0, bodyEnd: n, end: n };

  const PP = /^#[ \t]*(include|define|undef|if|ifdef|ifndef|elif|else|endif|pragma|error|warning)\b/;
  function skipWs() {
    for (;;) {
      while (i < n && /\s/.test(text[i])) i++;
      // direttive del preprocessore (#include, #define...) a inizio riga: ignorate dal parser, restano nel testo
      if (text[i] === "#" && /^[ \t]*$/.test(text.slice(text.lastIndexOf("\n", i - 1) + 1, i)) && PP.test(text.slice(i, i + 24))) {
        while (i < n && text[i] !== "\n") { if (text[i] === "\\" && text[i + 1] === "\n") i++; i++; }
        continue;
      }
      if (text[i] === "/" && text[i + 1] === "*") {
        const e = text.indexOf("*/", i + 2);
        i = e < 0 ? n : e + 2;
      } else if (text[i] === "/" && text[i + 1] === "/") {
        const e = text.indexOf("\n", i);
        i = e < 0 ? n : e;
      } else return;
    }
  }

  function readHead() {
    const start = i;
    let angle = 0, paren = 0, br = 0;
    while (i < n) {
      const c = text[i];
      if (c === '"') {
        i++;
        while (i < n && text[i] !== '"') { if (text[i] === "\\") i++; i++; }
        i++;
        continue;
      }
      if (c === "/" && text[i + 1] === "*") { const e = text.indexOf("*/", i + 2); i = e < 0 ? n : e + 2; continue; }
      if (c === "/" && text[i + 1] === "/") { const e = text.indexOf("\n", i); i = e < 0 ? n : e; continue; }
      if (c === "(") paren++;
      else if (c === ")") paren--;
      else if (paren <= 0) {
        if (c === "<") angle++;
        else if (c === ">") angle = Math.max(0, angle - 1);
        else if (c === "[") br++;
        else if (c === "]") br = Math.max(0, br - 1);
        else if (angle === 0 && br === 0 && (c === ";" || c === "{" || c === "}")) break;
      }
      i++;
    }
    return { start, text: text.slice(start, i), endChar: i < n ? text[i] : null };
  }

  function makeProp(st) {
    const s = st.text;
    const eq = s.indexOf("=");
    const p = { start: st.start, end: i };
    if (eq >= 0) {
      const rest = s.slice(eq + 1);
      const lead = rest.length - rest.trimStart().length;
      const value = rest.trim();
      Object.assign(p, { name: s.slice(0, eq).trim(), value, hasValue: true, valStart: st.start + eq + 1 + lead });
      p.valEnd = p.valStart + value.length;
    } else {
      Object.assign(p, { name: s.trim(), value: "", hasValue: false });
    }
    return p;
  }

  function parseBody(node, isFile) {
    for (;;) {
      skipWs();
      if (i >= n) return;
      if (text[i] === "}") { if (isFile) { i++; continue; } return; }
      const st = readHead();
      if (st.endChar === "{") {
        const h = st.text.trim();
        const m = /^(?:([A-Za-z_][\w,.+\-]*)\s*:\s*)?([\s\S]*)$/.exec(h);
        const child = { label: m[1] || null, name: m[2].trim(), props: [], children: [], start: st.start };
        i++;
        parseBody(child, false);
        if (text[i] === "}") { child.bodyEnd = i; i++; } else child.bodyEnd = n;
        let j = i;
        while (j < n && /\s/.test(text[j])) j++;
        if (text[j] === ";") i = j + 1;
        child.end = i;
        node.children.push(child);
      } else {
        if (st.endChar === ";") i++;
        if (st.text.trim()) node.props.push(makeProp(st));
      }
    }
  }

  parseBody(file, true);
  return file;
}

function nodeAtPath(root, path) {
  let nd = root;
  for (const idx of path) {
    nd = nd && nd.children[idx];
  }
  return nd || null;
}

const isBlank = (s) => /^[ \t]*$/.test(s);

function removeRange(text, start, end) {
  const ls = text.lastIndexOf("\n", start - 1) + 1;
  if (isBlank(text.slice(ls, start))) start = ls;
  while (end < text.length && (text[end] === " " || text[end] === "\t")) end++;
  if (text[end] === "\n") end++;
  return { start, end, text: "" };
}

function setProp(text, prop, value) {
  if (prop.hasValue) return { start: prop.valStart, end: prop.valEnd, text: value };
  return { start: prop.start, end: prop.end, text: `${prop.name} = ${value};` };
}

function deleteProp(text, prop) {
  return removeRange(text, prop.start, prop.end);
}

function deleteNode(text, node) {
  return removeRange(text, node.start, node.end);
}

function insertInside(text, node, body) {
  const ls = text.lastIndexOf("\n", node.bodyEnd - 1) + 1;
  const before = text.slice(ls, node.bodyEnd);
  if (isBlank(before)) return { start: ls, end: ls, text: `${before}\t${body}\n` };
  return { start: node.bodyEnd, end: node.bodyEnd, text: `\n\t${body}\n` };
}

function addProp(text, node, name, value) {
  return insertInside(text, node, value ? `${name} = ${value};` : `${name};`);
}

function addNode(text, node, name) {
  const e = insertInside(text, node, `${name} {\n\t};`);
  return e;
}

function apply(text, e) {
  return text.slice(0, e.start) + e.text + text.slice(e.end);
}

// Versione serializzabile (senza offset) per la webview.
function toPlain(node) {
  return {
    label: node.label,
    name: node.name,
    props: node.props.map((p) => ({ name: p.name, value: p.value, hasValue: p.hasValue })),
    children: node.children.map(toPlain),
  };
}

/** Grafo degli include (#include e /include/) a partire da un file .dts/.dtsi. */
function includeGraph(rootFile, { read = (p) => { try { return require("fs").readFileSync(p, "utf8"); } catch (e) { return null; } }, dirname = (p) => require("path").dirname(p), join = (a, b) => require("path").join(a, b), maxDepth = 8 } = {}) {
  const nodes = [], edges = [], seen = new Set();
  const walk = (file, depth) => {
    if (seen.has(file) || depth > maxDepth) return;
    seen.add(file);
    nodes.push({ id: file, label: String(file).split(/[\\/]/).pop(), kind: "file" });
    const t = read(file);
    if (!t) return;
    const re = /^[ \t]*(?:#include|\/include\/)[ \t]+"([^"]+)"/gm;
    let m;
    while ((m = re.exec(t))) {
      const target = join(dirname(file), m[1]);
      edges.push({ from: file, to: target, kind: "include" });
      walk(target, depth + 1);
    }
  };
  walk(rootFile, 0);
  return { nodes, edges };
}

/** Grafo dei riferimenti phandle (<&etichetta>) fra i nodi dell'albero. */
function phandleGraph(model) {
  const nodes = [], edges = [], labels = new Map();
  const walk = (n, p) => {
    const id = p || n.name || "(file)";
    nodes.push({ id, label: n.label ? `${n.label}: ${n.name}` : n.name, kind: "node" });
    if (n.label) labels.set(n.label, id);
    for (const c of n.children || []) walk(c, id + "/" + c.name);
  };
  walk(model, "");
  const walk2 = (n, p) => {
    const id = p || n.name || "(file)";
    for (const pr of n.props || []) {
      const v = String(pr.value || "");
      for (const m of v.matchAll(/<&([A-Za-z_][\w-]*)>/g)) if (labels.has(m[1])) edges.push({ from: id, to: labels.get(m[1]), kind: "phandle" });
    }
    for (const c of n.children || []) walk2(c, id + "/" + c.name);
  };
  walk2(model, "");
  return { nodes, edges };
}

module.exports = { parse, nodeAtPath, setProp, deleteProp, deleteNode, addProp, addNode, apply, toPlain, includeGraph, phandleGraph };
