// Estensioni CodeMirror per il debug: breakpoint nel margine, riga di esecuzione e valutazione al passaggio del mouse.
import { StateField, StateEffect, RangeSet } from "@codemirror/state";
import { gutter, GutterMarker, Decoration, EditorView, hoverTooltip } from "@codemirror/view";
import { h } from "./ui.js";

export const setBps = StateEffect.define(); // [{line, verified}]
export const setExec = StateEffect.define(); // numero di riga o 0

class BpMarker extends GutterMarker {
  constructor(verified) { super(); this.verified = verified; }
  eq(o) { return o.verified === this.verified; }
  toDOM() { return h("div", { class: "bp-dot" + (this.verified ? "" : " unverified"), title: this.verified ? "Breakpoint" : "Breakpoint non risolto" }); }
}

export const bpField = StateField.define({
  create: () => RangeSet.empty,
  update(set, tr) {
    for (const e of tr.effects) if (e.is(setBps)) {
      const r = [];
      for (const { line, verified } of e.value) if (line >= 1 && line <= tr.state.doc.lines) r.push(new BpMarker(verified).range(tr.state.doc.line(line).from));
      return RangeSet.of(r, true);
    }
    return set.map(tr.changes);
  },
});

const execField = StateField.define({
  create: () => Decoration.none,
  update(d, tr) {
    d = d.map(tr.changes);
    for (const e of tr.effects) if (e.is(setExec)) d = e.value >= 1 && e.value <= tr.state.doc.lines ? Decoration.set([Decoration.line({ class: "cm-exec-line" }).range(tr.state.doc.line(e.value).from)]) : Decoration.none;
    return d;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** Righe con breakpoint dopo eventuali modifiche al testo. */
export function bpLines(state) { const out = []; const it = state.field(bpField).iter(); while (it.value) { out.push({ line: state.doc.lineAt(it.from).number, verified: it.value.verified }); it.next(); } return out; }

class EmptyMarker extends GutterMarker { toDOM() { return h("span", { class: "bp-empty" }); } }
const empty = new EmptyMarker();

export function debugExtensions({ onToggle, isStopped, evaluate }) {
  const bpGutter = gutter({
    class: "cm-bp-gutter",
    markers: (v) => v.state.field(bpField),
    // un elemento per ogni riga: senza questo le righe vuote vengono fuse e il clic verrebbe attribuito alla riga sbagliata
    lineMarker: (view, line, others) => (others.length ? null : empty),
    lineMarkerChange: () => false,
    initialSpacer: () => new BpMarker(true),
    domEventHandlers: { mousedown(view, block) { onToggle(view, view.state.doc.lineAt(block.from).number); return true; } },
  });
  const hover = hoverTooltip(async (view, pos) => {
    if (!isStopped()) return null;
    const r = view.state.wordAt(pos);
    if (!r) return null;
    const left = view.state.sliceDoc(Math.max(0, r.from - 60), r.to);
    const m = /([A-Za-z_]\w*(?:(?:\.|->)[A-Za-z_]\w*)*)$/.exec(left);
    const expr = m ? m[1] : view.state.sliceDoc(r.from, r.to);
    const v = await evaluate(expr);
    if (v === null || v === undefined) return null;
    return { pos: r.from, end: r.to, above: true, create: () => ({ dom: h("div", { class: "cm-hover mono", text: `${expr} = ${v}` }) }) };
  }, { hoverTime: 250 });
  return [bpField, execField, bpGutter, hover];
}
