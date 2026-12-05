// Estensioni dell'editor: segnalibri, selezione a blocco, spazi visibili, minimappa, valori in linea del debug.
import { StateField, StateEffect, RangeSet, Compartment, EditorSelection } from "@codemirror/state";
import { gutter, GutterMarker, Decoration, WidgetType, EditorView, highlightWhitespace } from "@codemirror/view";
import { showMinimap } from "@replit/codemirror-minimap";
import { h } from "./ui.js";
import { colOf, offsetOf, boxRanges, moveHead } from "./boxsel.mjs";

// ---------- segnalibri ----------
export const setBookmarks = StateEffect.define(); // [numeri di riga]
class BmMarker extends GutterMarker { toDOM() { return h("div", { class: "bm-flag", title: "Segnalibro" }); } }
const bm = new BmMarker();
export const bookmarkField = StateField.define({
  create: () => RangeSet.empty,
  update(set, tr) {
    for (const e of tr.effects) if (e.is(setBookmarks)) return RangeSet.of(e.value.filter((l) => l >= 1 && l <= tr.state.doc.lines).map((l) => bm.range(tr.state.doc.line(l).from)), true);
    return set.map(tr.changes);
  },
});
export const bookmarkLines = (state) => { const o = []; const it = state.field(bookmarkField).iter(); while (it.value) { const n = state.doc.lineAt(it.from).number; if (!o.length || o[o.length - 1] !== n) o.push(n); it.next(); } return o; };
export function toggleBookmark(view, line) {
  const cur = bookmarkLines(view.state);
  const ln = line || view.state.doc.lineAt(view.state.selection.main.head).number;
  view.dispatch({ effects: setBookmarks.of(cur.includes(ln) ? cur.filter((x) => x !== ln) : [...cur, ln]) });
}
/** Prossimo/precedente segnalibro nel file; ritorna la riga o 0. Con wrap riparte dall'altro capo. */
export function nextBookmarkLine(state, dir) {
  const ls = bookmarkLines(state); if (!ls.length) return 0;
  const cur = state.doc.lineAt(state.selection.main.head).number;
  if (dir > 0) return ls.find((l) => l > cur) || ls[0];
  return [...ls].reverse().find((l) => l < cur) || ls[ls.length - 1];
}
export const gotoLineNumber = (view, ln) => { const l = view.state.doc.line(Math.min(Math.max(1, ln), view.state.doc.lines)); view.dispatch({ selection: EditorSelection.cursor(l.from), effects: EditorView.scrollIntoView(l.from, { y: "center" }) }); view.focus(); };

// ---------- selezione a blocco da tastiera ----------
const setBox = StateEffect.define();
const boxField = StateField.define({
  create: () => null,
  update(v, tr) { for (const e of tr.effects) if (e.is(setBox)) return e.value; return tr.selection ? null : v; },
});
export function boxMove(view, dir) {
  const st = view.state, tab = st.tabSize;
  const lines = st.doc.toString().split("\n");
  let box = st.field(boxField);
  if (!box) {
    const m = st.selection.main, la = st.doc.lineAt(m.anchor), lh = st.doc.lineAt(m.head);
    box = { anchor: { line: la.number - 1, col: colOf(la.text, m.anchor - la.from, tab) }, head: { line: lh.number - 1, col: colOf(lh.text, m.head - lh.from, tab) } };
  }
  const head = moveHead(lines, box.head, dir, tab);
  const rs = boxRanges(lines, box.anchor, head, tab);
  const starts = []; let off = 0; for (const l of lines) { starts.push(off); off += l.length + 1; }
  const ranges = rs.map((r) => EditorSelection.range(starts[r.line] + (box.anchor.col <= head.col ? r.from : r.to), starts[r.line] + (box.anchor.col <= head.col ? r.to : r.from)));
  if (!ranges.length) return false;
  const mainIdx = Math.max(0, rs.findIndex((r) => r.line === head.line));
  view.dispatch({ selection: EditorSelection.create(ranges, mainIdx), effects: setBox.of({ anchor: box.anchor, head }), scrollIntoView: true });
  return true;
}
export const boxKeymap = ["left", "right", "up", "down", "home", "end"].map((d) => ({ key: "Alt-Shift-" + { left: "ArrowLeft", right: "ArrowRight", up: "ArrowUp", down: "ArrowDown", home: "Home", end: "End" }[d], run: (v) => boxMove(v, d), preventDefault: true }));

// ---------- spazi visibili, minimappa ----------
export const wsComp = new Compartment();
export const minimapComp = new Compartment();
export const wsExt = (on) => (on ? highlightWhitespace() : []);
export const minimapExt = (on) => (on ? showMinimap.compute(["doc"], () => ({ create: () => ({ dom: h("div", { class: "cm-minimap-host" }) }), displayText: "blocks", showOverlay: "mouse-over" })) : []);
export const wsEffect = (on) => wsComp.reconfigure(wsExt(on));
export const minimapEffect = (on) => minimapComp.reconfigure(minimapExt(on));

// ---------- valori in linea (debug) ----------
export const setInline = StateEffect.define(); // [{line, text}]
class InlineW extends WidgetType {
  constructor(t) { super(); this.t = t; }
  eq(o) { return o.t === this.t; }
  toDOM() { return h("span", { class: "cm-inline-val", text: "  " + this.t }); }
}
export const inlineField = StateField.define({
  create: () => Decoration.none,
  update(d, tr) {
    d = d.map(tr.changes);
    for (const e of tr.effects) if (e.is(setInline)) d = Decoration.set(e.value.filter((x) => x.line >= 1 && x.line <= tr.state.doc.lines).map((x) => Decoration.widget({ widget: new InlineW(x.text), side: 1 }).range(tr.state.doc.line(x.line).to)), true);
    return d;
  },
  provide: (f) => EditorView.decorations.from(f),
});
/** Associa i valori delle variabili alla prima riga (entro `window` righe sopra la corrente) in cui compaiono. */
export function inlineFor(text, execLine, vars, window = 40, max = 60) {
  const lines = text.split("\n"); const out = new Map();
  const from = Math.max(1, execLine - window);
  for (const v of vars) {
    if (!v.exp || !/^[A-Za-z_]\w*$/.test(v.exp) || v.value === undefined || v.value === "") continue;
    const re = new RegExp("\\b" + v.exp + "\\b");
    for (let l = execLine; l >= from; l--) {
      if (re.test(lines[l - 1] || "")) { const a = out.get(l) || []; a.push(`${v.exp} = ${String(v.value).length > max ? String(v.value).slice(0, max) + "…" : v.value}`); out.set(l, a); break; }
    }
  }
  return [...out].map(([line, a]) => ({ line, text: a.join(", ") }));
}

// ---------- margine Git: righe aggiunte/modificate/eliminate rispetto a HEAD ----------
export const setGitLines = StateEffect.define(); // [{from,to,kind}]
class GitMark extends GutterMarker {
  constructor(kind) { super(); this.kind = kind; }
  eq(o) { return o.kind === this.kind; }
  toDOM() { return h("div", { class: "git-mark " + this.kind, title: this.kind === "add" ? "Riga aggiunta" : this.kind === "mod" ? "Riga modificata" : "Righe eliminate qui sotto" }); }
}
const gitField = StateField.define({
  create: () => RangeSet.empty,
  update(set, tr) {
    for (const e of tr.effects) if (e.is(setGitLines)) {
      const r = [];
      for (const c of e.value) for (let l = c.from; l <= c.to && l <= tr.state.doc.lines; l++) if (l >= 1) r.push(new GitMark(c.kind).range(tr.state.doc.line(l).from));
      return RangeSet.of(r, true);
    }
    return set.map(tr.changes);
  },
});
export const gitGutterExt = [gitField, gutter({ class: "cm-git-gutter", markers: (v) => v.state.field(gitField), initialSpacer: () => new GitMark("add") })];


// ---------- margine copertura: righe eseguite / mai eseguite (gcov) ----------
export const setCovLines = StateEffect.define(); // {riga: conteggio} oppure null
class CovMark extends GutterMarker {
  constructor(n) { super(); this.n = n; }
  eq(o) { return o.n === this.n; }
  toDOM() { return h("div", { class: "cov-mark " + (this.n > 0 ? "hit" : "miss"), title: this.n > 0 ? `Eseguita ${this.n} volte` : "Mai eseguita" }); }
}
const covField = StateField.define({
  create: () => RangeSet.empty,
  update(set, tr) {
    for (const e of tr.effects) if (e.is(setCovLines)) {
      if (!e.value) return RangeSet.empty;
      const r = [];
      for (const [ln, n] of Object.entries(e.value)) { const l = Number(ln); if (l >= 1 && l <= tr.state.doc.lines) r.push(new CovMark(n).range(tr.state.doc.line(l).from)); }
      return RangeSet.of(r, true);
    }
    return set.map(tr.changes);
  },
});
export const covGutterExt = [covField, gutter({ class: "cm-cov-gutter", markers: (v) => v.state.field(covField), initialSpacer: () => new CovMark(1) })];

// ---------- gutter segnalibri ----------
export const bookmarkGutter = gutter({ class: "cm-bm-gutter", markers: (v) => v.state.field(bookmarkField), initialSpacer: () => bm });

export const extraExtensions = ({ whitespace, minimap }) => [gitGutterExt, covGutterExt, bookmarkField, bookmarkGutter, boxField, inlineField, wsComp.of(wsExt(whitespace)), minimapComp.of(minimapExt(minimap))];
