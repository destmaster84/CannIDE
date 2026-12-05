// Ricerca e sostituzione in tutti i file della cartella (stile Notepad++ "Trova nei file").
import { h, clear, toast, choiceDialog } from "./ui.js";
import { S, api, registerCommand } from "./state.js";
import { showResults } from "./panels.js";

let q, r, caseB, reB, wordB, info, lastHits = [];

const opts = () => ({ root: S.root, query: q.value, regex: reB.classList.contains("on"), caseSensitive: caseB.classList.contains("on"), wholeWord: wordB.classList.contains("on") });

async function run() {
  if (!S.root) return toast("Apri prima una cartella", "warn");
  if (!q.value) return;
  try { new RegExp(opts().regex ? q.value : "x"); } catch (e) { return toast("Espressione regolare non valida", "error"); }
  info.textContent = "Ricerca in corso…";
  const res = await api.invoke("search:files", opts());
  if (res.error) { info.textContent = ""; return toast(res.error, "error"); }
  lastHits = res.hits;
  const files = new Set(res.hits.map((x) => x.file)).size;
  info.textContent = `${res.hits.length}${res.truncated ? "+" : ""} risultati in ${files} file`;
  showResults(`Ricerca «${q.value}»: ${info.textContent}`, res.hits);
}

async function replaceAll() {
  if (!lastHits.length) await run();
  if (!lastHits.length) return;
  const files = [...new Set(lastHits.map((x) => x.file))];
  const dirty = files.filter((f) => S.tabs.some((t) => t.path === f && t.dirty));
  const c = await choiceDialog("Sostituisci in tutti i file", `Sostituire «${q.value}» con «${r.value}» in ${files.length} file${dirty.length ? ` (${dirty.length} hanno modifiche non salvate e verranno saltati)` : ""}?`, ["Sostituisci", "Annulla"]);
  if (c !== 0) return;
  const res = await api.invoke("search:replace", { ...opts(), files: files.filter((f) => !dirty.includes(f)), replacement: r.value });
  if (res.error) return toast(res.error, "error");
  toast(`${res.count} sostituzioni in ${res.changed} file`, "info");
  for (const f of files) if (S.fn.reloadFile) S.fn.reloadFile(f);
  lastHits = [];
  run();
}

export function focusSearch(prefill) { S.fn.showSide("search"); if (prefill) q.value = prefill; q.focus(); q.select(); }

export function initSearch(container) {
  const toggle = (label, title) => h("button", { class: "tog", text: label, title, on: { click: (e) => { e.currentTarget.classList.toggle("on"); lastHits = []; } } });
  caseB = toggle("Aa", "Maiuscole/minuscole"); wordB = toggle("ab", "Parola intera"); reB = toggle(".*", "Espressione regolare");
  q = h("input", { placeholder: "Cerca nei file…", spellcheck: false, on: { keydown: (e) => { if (e.key === "Enter") run(); } } });
  r = h("input", { placeholder: "Sostituisci con…", spellcheck: false });
  info = h("div", { class: "search-info" });
  clear(container);
  container.append(h("div", { class: "side-title", text: "RICERCA" }), h("div", { class: "search-box" }, h("div", { class: "row" }, q, caseB, wordB, reB), h("div", { class: "row" }, r), h("div", { class: "row" }, h("button", { class: "primary", text: "Cerca", on: { click: run } }), h("button", { text: "Sostituisci tutto", on: { click: replaceAll } })), info));
  registerCommand("search.inFiles", "Trova nei file", () => focusSearch(""), "Ctrl+Shift+F");
}
