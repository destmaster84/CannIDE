// STM32 e Microchip PIC: rilevamento di compilatori/debugger/programmatori, nuovi progetti e importazione di progetti MPLAB X.
import { extend } from "../../lib/i18n.js";
import { h, clear, modal, toast, formDialog, choiceDialog, infoDialog } from "./ui.js";
import boards from "../../lib/boards.js";
import { S, apiT as api, registerCommand, runCommand, saveSettings } from "./state.js";
import { tr } from "./i18n.js";
import { presetDebug } from "./tasks.js";

const EX = {};
const T = (it, en) => { EX[it] = en; return it; };
const L = {
  found: T("trovato", "found"), missing: T("non trovato", "not found"), compiler: T("Compilatori", "Compilers"), debugger: T("Debugger e server di debug", "Debuggers and debug servers"),
  programmer: T("Programmatori / flash", "Programmers / flash"), other: T("Altri strumenti", "Other tools"), name: T("Nome", "Name"), nameErr: T("lettere, numeri, _ e -", "letters, numbers, _ and -"),
};
T("Rilevamento automatico degli strumenti", "Automatic tool detection"); T("Nessuno strumento STM32 rilevato.", "No STM32 tools detected.");
T("Nuovo progetto STM32", "New STM32 project"); T("Nuovo progetto PIC (Microchip)", "New PIC (Microchip) project"); T("Importa progetto MPLAB X", "Import MPLAB X project");
T("Crea…", "Create…"); T("Microcontrollore", "Microcontroller"); T("Altro MCU (se non è nell'elenco, es. STM32G491RE)", "Other MCU (if not in the list, e.g. STM32G491RE)");
T("Debug: probe preimpostato", "Debug: preset probe"); T("Compilatore", "Compiler"); T("Dispositivo (es. PIC16F877A, dsPIC33FJ128MC802, PIC32MX250F128B)", "Device (e.g. PIC16F877A, dsPIC33FJ128MC802, PIC32MX250F128B)");
T("Frequenza di clock in Hz (solo XC8, per __delay_ms)", "Clock frequency in Hz (XC8 only, for __delay_ms)"); T("Programmatore / debugger", "Programmer / debugger");
T("Valori di memoria dal catalogo interno: verificali sul datasheet del tuo MCU (il linker script generato li riporta).", "Memory values come from the built-in catalog: check them against your MCU datasheet (the generated linker script uses them).");
T("MCU non riconosciuto: usa un nome tipo STM32F407VG.", "MCU not recognized: use a name like STM32F407VG."); T("Progetto creato in {}", "Project created in {}");
T("Il progetto PIC viene creato con CMake. La compilazione richiede il compilatore Microchip (XC8/XC16/XC32); il debug a livello di sorgente si fa con MPLAB X, qui si programma con ipecmd (Hardware → Programma dispositivo).", "The PIC project is created with CMake. Building needs the Microchip compiler (XC8/XC16/XC32); source-level debugging is done with MPLAB X, here you program with ipecmd (Hardware → Program device).");
T("Compilatore {} non trovato: il progetto viene creato lo stesso (imposta XC_COMPILER o aggiungilo al PATH).", "Compiler {} not found: the project is still created (set XC_COMPILER or add it to PATH).");
T("Nessun progetto MPLAB X trovato (cartella .X con nbproject/configurations.xml).", "No MPLAB X project found (a .X folder with nbproject/configurations.xml)."); T("Nella cartella ci sono più progetti. Quale importo?", "The folder contains several projects. Which one should I import?");
T("Annulla", "Cancel"); T("Quale configurazione importo?", "Which configuration should I import?");
T("Genero CMake (non tocco nbproject né il Makefile di MPLAB X).", "I will generate CMake (nbproject and the MPLAB X Makefile are left untouched).");
T("Esistono già: {}. Sovrascrivo?", "These already exist: {}. Overwrite?"); T("Sovrascrivi", "Overwrite"); T("«{}» importato: creati {}", "“{}” imported: created {}");
T("Rilevato un progetto STM32CubeIDE in questa cartella. Lo importo (genera CMake e debug, senza toccare i file di CubeIDE)?", "An STM32CubeIDE project was detected in this folder. Import it (generates CMake and debug, without touching the CubeIDE files)?");
T("Rilevato un progetto MPLAB X (PIC) in questa cartella. Lo importo (genera CMake, senza toccare nbproject)?", "An MPLAB X (PIC) project was detected in this folder. Import it (generates CMake, without touching nbproject)?");
T("Importa", "Import"); T("Non ora", "Not now"); T("Non chiedermelo più per questa cartella", "Don't ask again for this folder");
T("Rileva strumenti STM32 e PIC…", "Detect STM32 and PIC tools…"); T("Nuovo progetto STM32…", "New STM32 project…"); T("Nuovo progetto PIC (Microchip)…", "New PIC (Microchip) project…"); T("Importa progetto MPLAB X (PIC)…", "Import MPLAB X project (PIC)…");
T("STM32: nuovo progetto…", "STM32: new project…"); T("PIC: nuovo progetto…", "PIC: new project…"); T("PIC: importa progetto MPLAB X…", "PIC: import MPLAB X project…"); T("Strumenti: rileva STM32 e PIC…", "Tools: detect STM32 and PIC…");
T("(scelgo dopo)", "(choose later)"); T("Core: {}", "Core: {}"); T("Dispositivo: {}", "Device: {}"); T("Compilatore: {}", "Compiler: {}"); T("Programmatore: {}", "Programmer: {}"); T("File sorgente: {}", "Source files: {}");
extend(EX);

const err = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, "");
const mark = (t) => `${t.found ? "✔" : "✘"} ${tr(t.name)}${t.version ? " " + t.version : ""} — ${t.found ? t.found : tr(L.missing)}`;
const section = (title, arr) => (arr.length ? `${tr(title)}\n` + arr.map((t) => "  " + mark(t)).join("\n") : "");
const summaryText = (fam) => [section(L.compiler, fam.compiler), section(L.debugger, fam.debugger), section(L.programmer, fam.programmer), section(L.other, fam.other), fam.hints.length ? "\n" + fam.hints.map((h) => "• " + tr(h)).join("\n") : ""].filter(Boolean).join("\n\n");

async function detectDialog() {
  const d = await api.invoke("mcu:detect");
  await infoDialog(tr("Rilevamento automatico degli strumenti"), "STM32\n=====\n" + summaryText(d.stm32) + "\n\nMicrochip PIC\n=============\n" + summaryText(d.pic));
}
const oneLine = (fam, ids) => ids.map((id) => { const t = [...fam.compiler, ...fam.debugger, ...fam.programmer, ...fam.other].find((x) => x.id === id); return t ? `${t.found ? "✔" : "✘"} ${t.id}` : ""; }).filter(Boolean).join("   ");

const PROBES = [{ value: "stlink", label: "ST-Link – OpenOCD" }, { value: "stlink-gdbserver", label: "ST-LINK GDB server (CubeIDE/CubeCLT)" }, { value: "jlink-ocd", label: "SEGGER J-Link – OpenOCD" }, { value: "cmsis-dap", label: "CMSIS-DAP – OpenOCD" }, { value: "", label: "(scelgo dopo)" }];

// Dialogo unico: ricerca tra schede e microcontrollori, nome e cartella nello stesso posto.
function stm32Wizard(cat, det) {
  return new Promise((resolve) => {
    const entries = boards.entries(cat.stm32);
    const byMcu = Object.fromEntries(cat.stm32.map((d) => [d.mcu, d]));
    let sel = entries.find((e) => e.mcu === "STM32F407VG" && e.kind === "mcu") || entries[0];
    let shown = entries;
    const q = h("input", { type: "search", placeholder: tr("Cerca una scheda o un MCU (es. nucleo f446, G474, discovery)"), spellcheck: false });
    const list = h("div", { class: "pick-list", role: "listbox", tabindex: "0" });
    const sum = h("div", { class: "form-info" });
    const name = h("input", { type: "text", value: "app" });
    const folder = h("input", { type: "text", value: S.settings.lastProjectDir || "", placeholder: tr("Cartella che conterrà il progetto") });
    const probe = h("select", {}, ...PROBES.map((o) => h("option", { value: o.value, text: tr(o.label) })));
    const target = h("div", { class: "form-info" });
    const err = h("div", { class: "form-err" });
    const describe = (e) => { const d = byMcu[e.mcu]; return d ? `${e.mcu} — ${d.core.replace(/^cortex-m/, "Cortex-M").replace("plus", "+").replace("-sp", "")}, ${d.flashKB} KB flash, ${d.ramKB} KB RAM` : `${e.mcu} — ${tr("non è nel catalogo: i valori di memoria vanno verificati sul datasheet")}`; };
    const upd = () => { sum.textContent = sel ? (sel.kind === "board" ? `${sel.label}: ` : "") + describe(sel) : tr("Nessuna selezione"); target.textContent = folder.value && name.value ? tr("Verrà creato in") + " " + folder.value.replace(/[\\/]+$/, "") + "/" + name.value : ""; };
    const draw = () => {
      clear(list);
      const free = q.value.trim();
      const custom = /^stm32[a-z0-9]{5,}$/i.test(free) && !shown.some((e) => e.mcu.toLowerCase() === free.toLowerCase()) ? [{ kind: "custom", label: tr("Usa «{}» (non in catalogo)").replace("{}", free.toUpperCase()), mcu: free.toUpperCase(), text: "" }] : [];
      const items = [...custom, ...shown].slice(0, 80);
      if (!items.length) list.append(h("div", { class: "pick-empty", text: tr("Nessun risultato") }));
      for (const e of items) {
        const row = h("div", { class: "pick-item" + (sel && sel.mcu === e.mcu && sel.label === e.label ? " sel" : ""), role: "option", on: { click: () => { sel = e; draw(); upd(); }, dblclick: () => { sel = e; submit(); } } },
          h("span", { class: "pick-kind", text: e.kind === "board" ? tr("Scheda") : e.kind === "custom" ? "+" : "MCU" }), h("span", { class: "pick-label", text: e.label }), e.kind === "board" ? h("span", { class: "pick-sub", text: e.mcu }) : null);
        list.append(row);
      }
    };
    q.addEventListener("input", () => { shown = boards.search(entries, q.value); const f = shown[0]; if (f) sel = f; draw(); upd(); });
    q.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const i = Math.max(0, shown.findIndex((x) => sel && x.mcu === sel.mcu && x.label === sel.label)) + (e.key === "ArrowDown" ? 1 : -1);
      if (shown[i]) { sel = shown[i]; draw(); upd(); const s = list.querySelector(".sel"); if (s && s.scrollIntoView) s.scrollIntoView({ block: "nearest" }); }
    });
    name.addEventListener("input", upd); folder.addEventListener("input", upd);
    const browse = h("button", { text: tr("Sfoglia…"), on: { click: async () => { const d = await api.invoke("dlg:openFolder"); if (d) { folder.value = d; upd(); } } } });
    const submit = () => {
      if (!sel) { err.textContent = tr("Scegli una scheda o un microcontrollore."); return; }
      if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(name.value)) { err.textContent = tr(L.name) + ": " + tr(L.nameErr); name.focus(); return; }
      if (!folder.value.trim()) { err.textContent = tr("Scegli la cartella del progetto."); browse.focus(); return; }
      m.close({ mcu: sel.mcu, board: sel.kind === "board" ? sel.label : "", name: name.value, dir: folder.value.trim(), probe: probe.value });
    };
    const body = h("div", { class: "form wizard" }, q, list, sum,
      h("label", {}, h("span", { text: tr("Nome del progetto") }), name),
      h("label", {}, h("span", { text: tr("Cartella") }), h("div", { class: "row" }, folder, browse)), target,
      h("label", {}, h("span", { text: tr("Debug: probe preimpostato") }), probe),
      h("div", { class: "form-info", text: oneLine(det.stm32, ["arm-none-eabi-gcc", "openocd", "ST-LINK_gdbserver", "STM32_Programmer_CLI", "cmake", "ninja"]) }),
      h("div", { class: "form-info", text: tr("Valori di memoria dal catalogo interno: verificali sul datasheet del tuo MCU (il linker script generato li riporta).") }), err);
    body.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.tagName !== "SELECT" && e.target !== browse) { e.preventDefault(); submit(); } });
    const m = modal({ title: tr("Nuovo progetto STM32"), body, width: 640, buttons: [{ label: tr("Annulla"), onClick: (c) => c(null) }, { label: tr("Crea"), primary: true, onClick: () => submit() }], onClose: resolve });
    draw(); upd(); setTimeout(() => q.focus(), 30);
  });
}

async function newStm32() {
  const [cat, det] = await Promise.all([api.invoke("mcu:catalog"), api.invoke("mcu:detect")]);
  const r = await stm32Wizard(cat, det);
  if (!r) return;
  const info = await api.invoke("mcu:stm32", r.mcu);
  if (!info) return toast("MCU non riconosciuto: usa un nome tipo STM32F407VG.", "error");
  try {
    const res = await api.invoke("fw:generate", { dir: r.dir, opts: { name: r.name, target: "cortex-m", mcu: info.mcu, core: info.core, flashOrigin: "0x08000000", ramOrigin: info.ramOrigin, flashKB: info.flashKB || 256, ramKB: info.ramKB || 64 } });
    saveSettings({ lastProjectDir: r.dir });
    toast(`Progetto creato in ${res.root}`, "info");
    await presetDebug(res, { name: r.name, target: "cortex-m", probe: r.probe, otarget: info.openocd });
    S.fn.openFolder(res.root);
  } catch (e) { toast(err(e), "error"); }
}

async function newPic() {
  const [cat, det] = await Promise.all([api.invoke("mcu:catalog"), api.invoke("mcu:detect")]);
  const detected = Object.fromEntries(det.pic.compiler.map((c) => [c.id, c]));
  const exeOf = { xc8: "xc8-cc", xc16: "xc16-gcc", xc32: "xc32-gcc", "xc-dsc": "xc-dsc-gcc" };
  const r = await formDialog({ title: "Nuovo progetto PIC (Microchip)", width: 620, okLabel: "Crea…", fields: [
    { key: "name", label: L.name, value: "app", validate: (v) => (/^[A-Za-z][A-Za-z0-9_-]*$/.test(v) ? null : L.nameErr) },
    { key: "compiler", label: "Compilatore", type: "select", value: (Object.keys(exeOf).find((k) => detected[exeOf[k]] && detected[exeOf[k]].found) || "xc8"), options: Object.entries(cat.pic.compilers).map(([k, label]) => ({ value: k, label: `${detected[exeOf[k]] && detected[exeOf[k]].found ? "✔" : "✘"} ${label}` })) },
    { key: "device", label: "Dispositivo (es. PIC16F877A, dsPIC33FJ128MC802, PIC32MX250F128B)", value: "PIC16F877A", validate: (v) => (/^[A-Za-z0-9]{4,24}$/.test(v) ? null : "es. PIC16F877A"), hint: cat.pic.devices.map((d) => d.device).join(", ").slice(0, 90) },
    { key: "clock", label: "Frequenza di clock in Hz (solo XC8, per __delay_ms)", value: "4000000", validate: (v) => (/^\d{0,9}$/.test(v) ? null : "numero") },
    { key: "tool", label: "Programmatore / debugger", type: "select", value: "PPK4", options: cat.pic.tools.map(([v, l]) => ({ value: v, label: l })) },
    { key: "i1", type: "info", label: oneLine(det.pic, ["xc8-cc", "xc16-gcc", "xc32-gcc", "ipecmd", "mdb", "cmake", "ninja"]) },
    { key: "i2", type: "info", label: "Il progetto PIC viene creato con CMake. La compilazione richiede il compilatore Microchip (XC8/XC16/XC32); il debug a livello di sorgente si fa con MPLAB X, qui si programma con ipecmd (Hardware → Programma dispositivo)." }] });
  if (!r) return;
  const dir = await api.invoke("dlg:openFolder");
  if (!dir) return;
  try {
    const res = await api.invoke("pic:generate", { dir, opts: { name: r.name, compiler: r.compiler, device: r.device.trim(), clock: Number(r.clock) || 0, tool: r.tool } });
    toast(`Progetto creato in ${res.root}`, "info");
    if (!res.compilerFound) toast(`Compilatore ${r.compiler.toUpperCase()} non trovato: il progetto viene creato lo stesso (imposta XC_COMPILER o aggiungilo al PATH).`, "warn", 8000);
    S.fn.openFolder(res.root);
  } catch (e) { toast(err(e), "error"); }
}

async function importMplab(dirArg) {
  const dir = dirArg || (await api.invoke("dlg:openFolder"));
  if (!dir) return;
  const scan = await api.invoke("pic:scan", { root: dir });
  const list = (scan.projects || []).filter((p) => !p.error);
  if (!list.length) return toast("Nessun progetto MPLAB X trovato (cartella .X con nbproject/configurations.xml).", "warn", 8000);
  let p = list[0];
  if (list.length > 1) {
    const labels = list.slice(0, 6).map((x) => x.name);
    const i = await choiceDialog("Importa progetto MPLAB X", "Nella cartella ci sono più progetti. Quale importo?", [...labels, "Annulla"]);
    if (i < 0 || i >= labels.length) return;
    p = list[i];
  }
  let conf = p.confs[0] ? p.confs[0].name : undefined;
  if (p.confs.length > 1) {
    const labels = p.confs.slice(0, 5).map((c) => c.name);
    const i = await choiceDialog("Importa progetto MPLAB X", "Quale configurazione importo?", [...labels, "Annulla"]);
    if (i < 0 || i >= labels.length) return;
    conf = labels[i];
  }
  const c = p.confs.find((x) => x.name === conf) || {};
  const info = [`Progetto: ${p.name}`, `Dispositivo: ${c.device || "?"}`, `Compilatore: ${c.compiler || "?"} ${c.compilerVersion || ""}`.trim(), `Programmatore: ${c.toolLabel || "?"}`, `File sorgente: ${p.sources.length}`, ...p.warnings.map((w) => "• " + w), "", "Genero CMake (non tocco nbproject né il Makefile di MPLAB X)."].join("\n");
  const go = await choiceDialog("Importa progetto MPLAB X", info, ["Importa", "Annulla"]);
  if (go !== 0) return;
  try {
    let res = await api.invoke("pic:import", { dir: p.dir, conf });
    if (res.exists) {
      const o = await choiceDialog("Importa progetto MPLAB X", `Esistono già: ${res.exists.join(", ")}. Sovrascrivo?`, ["Sovrascrivi", "Annulla"]);
      if (o !== 0) return;
      res = await api.invoke("pic:import", { dir: p.dir, conf, overwrite: true });
    }
    toast(`«${p.name}» importato: creati ${res.written.join(", ")}${res.warnings[0] ? " — " + res.warnings[0] : ""}`, "info", 9000);
    if (!res.compilerFound) toast(`Compilatore ${(res.compiler || "").toUpperCase()} non trovato: imposta XC_COMPILER o aggiungilo al PATH.`, "warn", 8000);
    S.fn.openFolder(p.dir);
  } catch (e) { toast(err(e), "error"); }
}

/** All'apertura di una cartella: se contiene un progetto CubeIDE o MPLAB X senza CMakeLists.txt, propone l'importazione (una volta). */
export async function sniffFolder(dir) {
  try {
    const asked = S.settings.mcuAsked || [];
    if (asked.includes(dir)) return;
    const r = await api.invoke("mcu:sniff", { dir });
    if (!r.kinds.length || r.hasCMake) return;
    const stm = r.kinds[0] === "stm32cube";
    const c = await choiceDialog(stm ? "Importa progetto STM32CubeIDE" : "Importa progetto MPLAB X", stm ? "Rilevato un progetto STM32CubeIDE in questa cartella. Lo importo (genera CMake e debug, senza toccare i file di CubeIDE)?" : "Rilevato un progetto MPLAB X (PIC) in questa cartella. Lo importo (genera CMake, senza toccare nbproject)?", ["Importa", "Non ora", "Non chiedermelo più per questa cartella"]);
    if (c === 2) await saveSettings({ mcuAsked: [...asked, dir].slice(-100) });
    if (c !== 0) return;
    if (stm) runCommand("cube.import"); else importMplab(dir);
  } catch (e) { /* il rilevamento e' solo un suggerimento */ }
}

async function newMplabX() {
  const [cat, det] = await Promise.all([api.invoke("mcu:catalog"), api.invoke("mcu:detect")]);
  const detected = Object.fromEntries(det.pic.compiler.map((c) => [c.id, c]));
  const exeOf = { xc8: "xc8-cc", xc16: "xc16-gcc", xc32: "xc32-gcc", "xc-dsc": "xc-dsc-gcc" };
  const r = await formDialog({ title: "Nuovo progetto MPLAB X (nativo)", width: 620, okLabel: "Crea...", fields: [
    { key: "name", label: L.name, value: "app", validate: (v) => (/^[A-Za-z][A-Za-z0-9_-]*$/.test(v) ? null : L.nameErr) },
    { key: "compiler", label: "Compilatore", type: "select", value: (Object.keys(exeOf).find((k) => detected[exeOf[k]] && detected[exeOf[k]].found) || "xc8"), options: Object.entries(cat.pic.compilers).map(([k, label]) => ({ value: k, label: `${detected[exeOf[k]] && detected[exeOf[k]].found ? "✔" : "✘"} ${label}` })) },
    { key: "device", label: "Dispositivo (es. PIC16F877A, dsPIC33FJ128MC802, PIC32MX250F128B)", value: "PIC16F877A", validate: (v) => (/^[A-Za-z0-9]{4,24}$/.test(v) ? null : "es. PIC16F877A"), hint: cat.pic.devices.map((d) => d.device).join(", ").slice(0, 90) },
    { key: "clock", label: "Frequenza di clock in Hz (solo XC8, per __delay_ms)", value: "4000000", validate: (v) => (/^\d{0,9}$/.test(v) ? null : "numero") },
    { key: "opt", label: "Ottimizzazione", type: "select", value: "-O0", options: ["-O0", "-O1", "-O2", "-O3", "-Os"].map((v) => ({ value: v, label: v })) },
    { key: "tool", label: "Programmatore / debugger", type: "select", value: "PPK4", options: cat.pic.tools.map(([v, l]) => ({ value: v, label: l })) },
    { key: "i1", type: "info", label: oneLine(det.pic, ["xc8-cc", "xc16-gcc", "xc32-gcc", "ipecmd", "mdb"]) },
    { key: "i2", type: "info", label: "Crea una cartella <nome>.X con nbproject/project.xml e configurations.xml: MPLAB X la apre e la compila direttamente. Il Makefile funziona anche da riga di comando." }] });
  if (!r) return;
  const dir = await api.invoke("dlg:openFolder");
  if (!dir) return;
  try {
    const res = await api.invoke("mplabx:generate", { dir, opts: { name: r.name, compiler: r.compiler, device: r.device.trim(), clock: Number(r.clock) || 0, optimize: r.opt, tool: r.tool } });
    toast(`Progetto MPLAB X creato in ${res.root}`, "info");
    S.fn.openFolder(res.root);
  } catch (e) { toast(err(e), "error"); }
}

export function initMcu() {
  registerCommand("mcu.detect", "Strumenti: rileva STM32 e PIC...", detectDialog);
  registerCommand("mcu.newStm32", "STM32: nuovo progetto...", newStm32);
  registerCommand("mcu.newPic", "PIC: nuovo progetto...", newPic);
  registerCommand("mcu.newMplabX", "PIC: nuovo progetto MPLAB X nativo...", newMplabX);
  registerCommand("mcu.importPic", "PIC: importa progetto MPLAB X...", () => importMplab());
}
