// Editor dei bit di configurazione dei PIC: legge i campi dal DFP e riscrive i «#pragma config» del sorgente.
import { h, toast, modal, choiceDialog } from "./ui.js";
import { S, api, registerCommand } from "./state.js";
import { tr } from "./i18n.js";
import { joinPath } from "./util.mjs";
import pc from "../../lib/picconfigcore.js";

const hex = (n, w) => "0x" + n.toString(16).toUpperCase().padStart(w, "0");

async function configDialog() {
  if (!S.root) return toast(tr("Apri prima un progetto"), "warn");
  const device = (S.project && S.project.device) || "";
  if (!device) return toast(tr("Dispositivo non impostato nel progetto"), "warn");
  const r = await api.invoke("pic:config", { device, root: S.root });
  if (r && r.error && r.typical) {
    // senza DFP: propone i bit tipici (oscillatore interno, watchdog spento, ...) del dispositivo
    const go = await choiceDialog(tr("Bit di configurazione"), `${tr(r.error)}${r.detail ? " (" + r.detail + ")" : ""}\n\n${tr("Inserisco nel sorgente i bit tipici per questo dispositivo?")}\n${r.typical.join("\n")}`, [tr("Inserisci"), tr("Annulla")]);
    if (go !== 0) return;
    const f = joinPath(S.root, "src", "main.c");
    let t = ""; try { const x = await api.invoke("fs:read", f); t = x && x.text ? x.text : ""; } catch (e) { /* nuovo */ }
    await api.invoke("fs:write", { file: f, text: pc.applyPragmas(t || "#include <xc.h>\n\nint main(void) {\n    for (;;) {}\n}\n", pc.parsePragmas(r.typical.join("\n"))) });
    if (S.fn.reloadFile) S.fn.reloadFile(f);
    return toast(tr("Bit di configurazione scritti in") + " " + f, "info");
  }
  if (!r || r.error) return toast(tr((r && r.error) || "Bit di configurazione non disponibili") + (r && r.detail ? " (" + r.detail + ")" : ""), "warn", 9000);
  const file = r.source || joinPath(S.root, "main.c");
  let text = "";
  try { const f = await api.invoke("fs:read", file); text = f && f.text ? f.text : ""; } catch (e) { /* file nuovo */ }
  const sel = { ...r.defaults, ...pc.parsePragmas(text) };
  const selects = new Map(), vals = new Map();
  const update = () => { for (const w of r.words) { const v = vals.get(w.name); if (v) v.textContent = hex(pc.wordValue(w, sel), Math.ceil((w.nzwidth || 16) / 4)); } };
  const body = h("div", { class: "pic-cfg" }, h("div", { class: "form-info", text: `${r.pack} · ${file}` }));
  for (const w of r.words) {
    const val = h("code", { class: "pic-val" }); vals.set(w.name, val);
    body.append(h("div", { class: "pic-word" }, h("b", { text: w.name }), h("span", { text: w.desc || "" }), val));
    for (const f of w.fields) {
      const s = h("select", { title: f.desc, "aria-label": f.name, on: { change: () => { sel[f.name] = s.value; update(); } } },
        ...f.options.map((o) => h("option", { value: o.name, text: `${o.name} — ${o.desc || ""}`, selected: o.name === sel[f.name] })));
      selects.set(f.name, s);
      body.append(h("label", { class: "pic-row" }, h("span", { text: f.name + (f.desc ? " · " + f.desc : "") }), s));
    }
  }
  update();
  modal({ title: tr("Bit di configurazione"), width: 760, body, buttons: [
    { label: tr("Annulla"), onClick: (c) => c(null) },
    { label: tr("Scrivi nel sorgente"), primary: true, onClick: async (c) => {
      const only = {}; for (const w of r.words) for (const f of w.fields) only[f.name] = sel[f.name];
      if (!r.source) { const base = text || "#include <xc.h>\n\nint main(void) {\n    for (;;) {}\n}\n"; await api.invoke("fs:write", { file, text: pc.applyPragmas(base, only) }); }
      else await api.invoke("pic:configApply", { file, selection: only });
      if (S.fn.reloadFile) S.fn.reloadFile(file);
      toast(tr("Bit di configurazione scritti in") + " " + file, "info"); c(true);
    } }] });
}
export function initPicConfig() { registerCommand("pic.config", "Bit di configurazione PIC…", configDialog); }
