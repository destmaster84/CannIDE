// Sezione «RTOS» del debugger: task FreeRTOS con stato, priorità e stack (letti dalla memoria del target).
import { h, clear } from "./ui.js";
import { api } from "./state.js";
import { tr } from "./i18n.js";

const R = { body: null, snap: null, err: "", busy: false };
const hex = (n) => "0x" + (n >>> 0).toString(16).toUpperCase().padStart(8, "0");
const STATE = { Running: "Esecuzione", Ready: "Pronto", Blocked: "Bloccato", Suspended: "Sospeso", Deleted: "Eliminato" };

function draw() {
  if (!R.body) return; clear(R.body);
  R.body.append(h("div", { class: "btnrow" }, h("button", { class: "mini", text: tr("Aggiorna"), on: { click: () => refreshRtos(true) } }), R.snap && R.snap.ticks !== null ? h("span", { class: "pf-file", text: `${tr("tick")}: ${R.snap.ticks}` }) : null));
  if (R.busy) return R.body.append(h("div", { class: "empty-panel", text: tr("Caricamento…") }));
  if (R.err) return R.body.append(h("div", { class: "warn-note", text: tr(R.err) }));
  if (!R.snap) return R.body.append(h("div", { class: "empty-panel", text: tr("Ferma il programma per leggere i task") }));
  const t = h("table", { class: "mem-tbl rt-tbl" }, h("thead", {}, h("tr", {}, ...["Task", "Stato", "Prio", "Stack libero min", "SP"].map((x) => h("th", { text: tr(x) })))));
  const tb = h("tbody", {});
  for (const k of R.snap.tasks) {
    const low = k.minFree < 64;
    tb.append(h("tr", { class: k.state === "Running" ? "rt-run" : "" },
      h("td", { text: k.name, title: hex(k.tcb) }), h("td", { text: tr(STATE[k.state] || k.state) }), h("td", { text: String(k.priority), class: "num" }),
      h("td", { text: `${k.minFree} B`, class: "num" + (low ? " rt-low" : ""), title: tr("Byte rimasti intatti (0xA5) in fondo allo stack: richiede INCLUDE_uxTaskGetStackHighWaterMark o il controllo di overflow") }),
      h("td", { text: hex(k.sp), class: "num" })));
  }
  t.append(tb); R.body.append(t);
}
export function initRtos(body) { R.body = body; draw(); }
export async function refreshRtos(force) {
  if (!R.body) return;
  R.busy = true; R.err = ""; draw();
  const r = await api.invoke("rtos:snapshot");
  R.busy = false;
  if (!r || r.error) { R.err = (r && r.error) || "Lettura dei task non riuscita"; R.snap = null; } else R.snap = r;
  void force; draw();
}
export function resetRtos() { R.snap = null; R.err = ""; draw(); }
