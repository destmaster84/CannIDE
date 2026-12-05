// Menu del tasto destro ovunque: editor (stile CLion), campi di testo, pannelli (Output, Problemi, Terminale, Debug...), righe e barra di stato.
import { selectAll, toggleComment } from "@codemirror/commands";
import { contextMenu, copyText, toast } from "./ui.js";
import { S, api, runCommand } from "./state.js";

const selText = () => (window.getSelection() ? window.getSelection().toString() : "");

function lineAtPoint(host, x, y) {
  const r = document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null;
  if (!r || !host.contains(r.startContainer)) return "";
  const pre = document.createRange();
  pre.selectNodeContents(host);
  pre.setEnd(r.startContainer, r.startOffset);
  const off = pre.toString().length;
  const text = host.textContent;
  const a = text.lastIndexOf("\n", off - 1) + 1;
  let b = text.indexOf("\n", off);
  if (b < 0) b = text.length;
  return text.slice(a, b);
}
function selectContents(el) { const r = document.createRange(); r.selectNodeContents(el); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); }

export function initContextMenus({ getView, activeTab, editor }) {
  // ---- campi di testo ----
  const inputMenu = (e, el) => {
    const hasSel = el.selectionStart !== el.selectionEnd;
    const ro = el.readOnly || el.disabled;
    contextMenu(e.clientX, e.clientY, [
      { label: "Taglia", keys: "Ctrl+X", disabled: !hasSel || ro, run: () => { el.focus(); document.execCommand("cut"); } },
      { label: "Copia", keys: "Ctrl+C", disabled: !hasSel, run: () => { el.focus(); document.execCommand("copy"); } },
      { label: "Incolla", keys: "Ctrl+V", disabled: ro, run: () => { el.focus(); document.execCommand("insertText", false, api.paste()); } },
      "-", { label: "Seleziona tutto", keys: "Ctrl+A", run: () => { el.focus(); el.select(); } },
    ]);
  };

  // ---- editor ----
  const editorMenu = (e) => {
    const view = getView();
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
    if (pos !== null && !view.state.selection.ranges.some((r) => pos >= r.from && pos <= r.to)) view.dispatch({ selection: { anchor: pos } });
    const st = view.state;
    const text = st.selection.ranges.filter((r) => !r.empty).map((r) => st.sliceDoc(r.from, r.to)).join("\n");
    const tab = activeTab();
    const line = st.doc.lineAt(st.selection.main.head).number;
    const hasPath = tab && tab.path;
    contextMenu(e.clientX, e.clientY, [
      { label: "Taglia", keys: "Ctrl+X", disabled: !text, run: () => { api.copy(text); view.dispatch(st.replaceSelection("")); view.focus(); } },
      { label: "Copia", keys: "Ctrl+C", disabled: !text, run: () => { api.copy(text); view.focus(); } },
      { label: "Incolla", keys: "Ctrl+V", run: () => { const t = api.paste(); if (t) view.dispatch({ ...view.state.replaceSelection(t), scrollIntoView: true, userEvent: "input.paste" }); view.focus(); } },
      { label: "Seleziona tutto", keys: "Ctrl+A", run: () => { selectAll(view); view.focus(); } },
      "-",
      { label: "Vai alla definizione", keys: "F12", run: () => editor.definition(view) },
      { label: "Trova riferimenti", keys: "Shift+F12", run: () => editor.references(view) },
      { label: "Chiamanti della funzione", run: () => S.fn.lspCallers && S.fn.lspCallers(view) },
      { label: "Funzioni chiamate", run: () => S.fn.lspCallees && S.fn.lspCallees(view) },
      { label: "Rinomina simbolo…", keys: "F2", run: () => editor.rename(view) },
      { label: "Azioni rapide…", keys: "Ctrl+.", run: () => window.__cannide && window.__cannide.runCommand("edit.quickfix") },
      { label: "Formatta documento", keys: "Shift+Alt+F", run: () => editor.format(view) },
      { label: "Commenta/decommenta", keys: "Ctrl+/", run: () => { toggleComment(view); view.focus(); } },
      "-",
      { label: "Imposta/rimuovi breakpoint", keys: "F9", disabled: !hasPath, run: () => editor.toggleBp(view, line) },
      "-",
      hasPath ? { label: "Copia percorso del file", run: () => copyText(tab.path) } : null,
      hasPath ? { label: "Mostra nella cartella", run: () => api.invoke("shell:reveal", tab.path) } : null,
    ]);
  };

  // ---- pannelli, righe, barra di stato ----
  const genericMenu = (e) => {
    const t = e.target;
    const sel = selText();
    const row = t.closest("[data-copy], .var-row, .frame-row, .prob-row, .bb-row, .reg-row, .kc-row, .seg-st, .toast, .tab");
    const panel = t.closest(".out, .plist, .bb-list, .info-pre, .tbl, .kc-help, .view-pad, .sec-body, .modal-body, #toasts, #statusbar");
    const inBottom = !!t.closest("#bottom");
    const items = [{ label: "Copia", keys: "Ctrl+C", disabled: !sel, run: () => copyText(sel) }];
    if (row) {
      const d = row.dataset || {};
      const txt = (d.copy || row.innerText || "").trim();
      if (txt) items.push({ label: d.exp !== undefined ? "Copia «espressione = valore»" : "Copia questa riga", run: () => copyText(txt) });
      if (d.loc) items.push({ label: "Copia percorso e riga", run: () => copyText(d.loc) });
      if (d.exp) items.push({ label: "Copia espressione", run: () => copyText(d.exp) });
      if (d.value !== undefined && d.exp !== undefined) items.push({ label: "Copia valore", run: () => copyText(d.value) });
    } else {
      const host = t.closest(".out");
      if (host) { const line = lineAtPoint(host, e.clientX, e.clientY); if (line.trim()) items.push({ label: "Copia riga", run: () => copyText(line) }); }
    }
    if (panel) {
      items.push({ label: "Seleziona tutto", keys: "Ctrl+A", run: () => selectContents(panel) });
      items.push({ label: "Copia tutto il contenuto", run: () => copyText(panel.innerText || panel.textContent || "") });
    }
    if (inBottom) { items.push("-"); items.push({ label: "Pulisci pannello", run: () => runCommand("panel.clear") }); items.push({ label: "Comprimi/espandi il pannello", run: () => runCommand("panel.toggle") }); }
    if (items.length === 1 && !sel) { const txt = (t.innerText || t.textContent || "").trim(); if (!txt) return false; items.push({ label: "Copia testo", run: () => copyText(txt) }); }
    contextMenu(e.clientX, e.clientY, items);
    return true;
  };

  document.addEventListener("contextmenu", (e) => {
    if (e.defaultPrevented) return; // gia' gestito (es. esplora risorse, schede)
    const t = e.target;
    if (t.closest && t.closest("input, textarea")) { e.preventDefault(); return inputMenu(e, t.closest("input, textarea")); }
    if (t.closest && t.closest(".cm-editor") && !t.closest(".cm-panels")) { e.preventDefault(); return editorMenu(e); }
    if (genericMenu(e)) e.preventDefault();
  });
}
