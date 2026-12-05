// Motore di editing: CodeMirror 6 con le funzioni da editor "da programmatore" (stile Notepad++ / CLion).
import { Prec } from "@codemirror/state";
import { EditorState, Compartment, Facet, EditorSelection } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLineGutter, highlightSpecialChars, drawSelection, dropCursor, rectangularSelection, crosshairCursor, highlightActiveLine } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab, deleteLine, copyLineDown } from "@codemirror/commands";
import { foldGutter, foldKeymap, bracketMatching, indentOnInput, syntaxHighlighting, HighlightStyle, indentUnit } from "@codemirror/language";
import { searchKeymap, highlightSelectionMatches, gotoLine } from "@codemirror/search";
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, startCompletion } from "@codemirror/autocomplete";
import { lintKeymap, lintGutter } from "@codemirror/lint";
import { tags as t } from "@lezer/highlight";
import { languageFor } from "./langs.js";
import { tabFacet } from "./facets.js";
import { debugExtensions } from "./debugcm.js";
import { extraExtensions, boxKeymap, wsEffect, minimapEffect } from "./editorx.js";
import { getLang } from "./i18n.js";

export { tabFacet };
export const wrapComp = new Compartment();
export const tabSizeComp = new Compartment();
export const prefsComp = new Compartment();

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.modifier, t.controlKeyword], color: "var(--tok-keyword)" },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: "var(--tok-comment)", fontStyle: "italic" },
  { tag: [t.string, t.special(t.string), t.regexp], color: "var(--tok-string)" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--tok-number)" },
  { tag: [t.typeName, t.className, t.namespace], color: "var(--tok-type)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName))], color: "var(--tok-func)" },
  { tag: [t.propertyName, t.attributeName], color: "var(--tok-prop)" },
  { tag: [t.variableName, t.labelName], color: "var(--tok-var)" },
  { tag: [t.meta, t.processingInstruction, t.macroName], color: "var(--tok-meta)" },
  { tag: [t.operator, t.punctuation, t.bracket], color: "var(--tok-punct)" },
  { tag: [t.heading], color: "var(--tok-keyword)", fontWeight: "bold" },
  { tag: [t.link, t.url], color: "var(--tok-func)", textDecoration: "underline" },
  { tag: t.invalid, color: "var(--tok-error)" },
]);

const theme = EditorView.theme({
  "&": { color: "var(--fg)", backgroundColor: "var(--bg-editor)", height: "100%" },
  ".cm-scroller": { fontFamily: "var(--mono)", fontSize: "var(--editor-size)", lineHeight: "var(--editor-lh, 1.5)" },
  ".cm-content": { caretColor: "var(--caret)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--caret)", borderLeftWidth: "2px" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: "var(--selection) !important" },
  ".cm-activeLine": { backgroundColor: "var(--active-line)" },
  ".cm-gutters": { backgroundColor: "var(--bg-gutter)", color: "var(--fg-dim)", border: "none" },
  ".cm-activeLineGutter": { backgroundColor: "var(--active-line)", color: "var(--fg)" },
  ".cm-selectionMatch": { backgroundColor: "var(--match)" },
  ".cm-searchMatch": { backgroundColor: "var(--match)", outline: "1px solid var(--accent)" },
  ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "var(--accent-soft)" },
  "&.cm-focused .cm-matchingBracket": { backgroundColor: "var(--match)", outline: "1px solid var(--accent)" },
  ".cm-panels": { backgroundColor: "var(--bg-side)", color: "var(--fg)", borderColor: "var(--border)" },
  ".cm-panels input, .cm-panels button": { fontFamily: "var(--ui)" },
  ".cm-tooltip": { backgroundColor: "var(--bg-side)", color: "var(--fg)", border: "1px solid var(--border)", borderRadius: "4px" },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "var(--accent-soft)", color: "var(--fg)" },
  ".cm-completionDetail": { opacity: "0.65", marginLeft: "0.8em" },
  ".cm-diagnostic": { fontFamily: "var(--ui)" },
});

const PHRASES = {
  Find: "Trova", Replace: "Sostituisci", next: "avanti", previous: "indietro", all: "tutti", "match case": "maiuscole", regexp: "regex", "by word": "parola intera",
  replace: "sostituisci", "replace all": "sostituisci tutti", close: "chiudi", "Go to line": "Vai alla riga", go: "vai", "current match": "occorrenza corrente",
  "on line": "alla riga", "Folded lines": "Righe ripiegate", "Unfolded lines": "Righe espanse", "Fold line": "Ripiega riga", "Unfold line": "Espandi riga", "Control character": "Carattere di controllo",
  "Selection deleted": "Selezione eliminata", "Replaced match on line $": "Sostituita occorrenza alla riga $", "Replaced $ matches": "Sostituite $ occorrenze", "replaced match on line $": "sostituita occorrenza alla riga $",
};

/** Estensioni che dipendono dalle preferenze (cambiano a caldo con prefsEffects). */
export const prefsExt = (s) => [
  ...(s.lineNumbers !== false ? [lineNumbers()] : []),
  ...(s.lineNumbers !== false && s.activeLine !== false ? [highlightActiveLineGutter()] : []),
  ...(s.foldGutter !== false ? [foldGutter()] : []),
  drawSelection({ cursorBlinkRate: s.cursorBlink === undefined ? 1200 : Number(s.cursorBlink) }),
  ...(s.activeLine !== false ? [highlightActiveLine()] : []),
  ...(s.bracketMatching !== false ? [bracketMatching()] : []),
  ...(s.closeBrackets !== false ? [closeBrackets()] : []),
  ...(s.selectionMatches !== false ? [highlightSelectionMatches()] : []),
  EditorState.phrases.of(getLang() === "it" ? PHRASES : {}),
];
const indentExt = (s) => { const n = Math.min(Math.max(Number(s.tabSize) || 4, 1), 16); return [EditorState.tabSize.of(n), indentUnit.of(s.insertSpaces === false ? "\t" : " ".repeat(n))]; };
/** Effetti da applicare a ogni stato dell'editor per allinearlo alle preferenze. */
export const prefsEffects = (s) => [wrapEffect(!!s.wordWrap), tabSizeComp.reconfigure(indentExt(s)), wsEffect(!!s.showWhitespace), minimapEffect(!!s.minimap), prefsComp.reconfigure(prefsExt(s))];

/** handlers: {save, onUpdate(update), definition(view), references(view), rename(view), format(view), zoom(delta), extra:[extensions]} */
export function createState({ tab, text, settings, handlers, extra = [] }) {
  const lang = languageFor(tab.path || tab.title || "");
  tab.langName = lang.name;
  const run = (fn) => (view) => { fn(view); return true; };
  return EditorState.create({
    doc: text,
    extensions: [
      tabFacet.of(tab),
      ...(handlers.debug ? debugExtensions(handlers.debug) : []),
      ...extraExtensions({ whitespace: !!settings.showWhitespace, minimap: !!settings.minimap }),
      Prec.high(keymap.of([{ key: "Tab", run: (v) => (handlers.expandSnippet ? handlers.expandSnippet(v, tab) : false) }])),
      prefsComp.of(prefsExt(settings)), highlightSpecialChars(), history(), dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(), rectangularSelection(), crosshairCursor(), lintGutter(),
      ...(handlers.lspEnabled && handlers.lspEnabled(tab) ? handlers.lspExt() : [autocompletion({ activateOnTyping: true, maxRenderedOptions: 60, icons: false })]),
      syntaxHighlighting(highlight), theme,
      lang.ext,
      wrapComp.of(settings.wordWrap ? EditorView.lineWrapping : []),
      tabSizeComp.of(indentExt(settings)),
      keymap.of([
        ...boxKeymap,
        { key: "Mod-s", run: run(() => handlers.save()), preventDefault: true },
        { key: "Mod-g", run: gotoLine, preventDefault: true },
        { key: "Mod-l", run: deleteLine },
        { key: "Mod-Shift-d", run: copyLineDown },
        { key: "Ctrl-Space", run: startCompletion },
        { key: "F9", run: run((v) => handlers.debug && handlers.debug.onToggle(v, v.state.doc.lineAt(v.state.selection.main.head).number)), preventDefault: true },
        { key: "F12", run: run((v) => handlers.definition(v)), preventDefault: true },
        { key: "Shift-F12", run: run((v) => handlers.references(v)), preventDefault: true },
        { key: "F2", run: run((v) => handlers.rename(v)), preventDefault: true },
        { key: "Shift-Alt-f", run: run((v) => handlers.format(v)), preventDefault: true },
        ...closeBracketsKeymap, ...completionKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...lintKeymap, indentWithTab, ...defaultKeymap,
      ]),
      EditorView.domEventHandlers({
        wheel(e) { if (e.ctrlKey) { e.preventDefault(); handlers.zoom(e.deltaY < 0 ? 1 : -1); return true; } return false; },
        mousedown(e, view) {
          if ((e.ctrlKey || e.metaKey) && e.button === 0 && !e.altKey) {
            const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
            if (pos !== null) { e.preventDefault(); view.dispatch({ selection: EditorSelection.cursor(pos) }); handlers.definition(view); return true; }
          }
          return false;
        },
      }),
      EditorView.updateListener.of((u) => { if (u.docChanged || u.selectionSet || u.focusChanged) handlers.onUpdate(u); }),
      ...extra,
    ],
  });
}

export function createView(parent) {
  return new EditorView({ parent, state: EditorState.create({ doc: "" }) });
}

/** Sostituisce il testo con una modifica minima (prefisso/suffisso comuni): mantiene cursore e undo sensati. */
export function diffChange(oldText, newText) {
  let s = 0;
  const max = Math.min(oldText.length, newText.length);
  while (s < max && oldText.charCodeAt(s) === newText.charCodeAt(s)) s++;
  let eo = oldText.length, en = newText.length;
  while (eo > s && en > s && oldText.charCodeAt(eo - 1) === newText.charCodeAt(en - 1)) { eo--; en--; }
  return { from: s, to: eo, insert: newText.slice(s, en) };
}

export const wrapEffect = (on) => wrapComp.reconfigure(on ? EditorView.lineWrapping : []);
export const tabSizeEffect = (n) => tabSizeComp.reconfigure(indentExt({ tabSize: n }));
