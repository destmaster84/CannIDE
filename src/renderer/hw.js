// Strumenti rilevati, importazione di workspace Vitis (Unified/classico) e programmazione del dispositivo.
import { h, clear, toast, modal, formDialog, choiceDialog } from "./ui.js";
import { S, api, runCommand, registerCommand, saveSettings, getDebugConfig, setDebugConfig } from "./state.js";
import { runTask, showPanel } from "./panels.js";
import { basename, joinPath } from "./util.mjs";
import progDefaults from "../../lib/progdefaults.js";
import { buildContext } from "./buildctx.js";

const pick = async (title) => api.invoke("dlg:pickFile", { title });

// ---------- strumenti ----------
async function toolsDialog() {
  const d = await api.invoke("tools:detect");
  if (d && d.error) return toast(d.error, "error");
  const body = h("div", { class: "form tools" });
  const draw = (data) => {
    clear(body);
    const am = data.amd || {};
    const rootIn = h("input", { value: am.root || "", placeholder: "C:\\Xilinx  |  /tools/Xilinx", spellcheck: false });
    const refresh = async () => draw(await api.invoke("tools:detect"));
    const prefer = h("input", { type: "checkbox", checked: am.prefer !== false });
    const vers = (data.vitis || []).map((v) => v.version).filter((x, i, a) => a.indexOf(x) === i);
    const verSel = h("select", {}, h("option", { value: "", text: "(più recente)" }), ...vers.map((v) => h("option", { value: v, text: v, selected: v === am.version })));
    body.append(h("div", { class: "sub-title", text: "Installazione AMD / Xilinx" }),
      h("div", { class: "tool-row" }, rootIn, h("button", { class: "mini", text: "Sfoglia…", on: { click: async () => { const f = await api.invoke("dlg:openFolder"); if (f) { rootIn.value = f; await saveSettings({ amdRoot: f, amdVersion: "" }); await refresh(); } } } }), h("button", { class: "mini", text: "Applica", on: { click: async () => { await saveSettings({ amdRoot: rootIn.value.trim(), amdVersion: "" }); await refresh(); } } })),
      h("div", { class: "tool-row" }, h("span", { class: "tn", text: "Versione" }), verSel, h("label", { class: "chk" }, prefer, h("span", { text: "Usa compilatori, debugger e programmatori della cartella AMD (prima di quelli nel PATH)" }))));
    verSel.addEventListener("change", async () => { await saveSettings({ amdVersion: verSel.value }); await refresh(); });
    prefer.addEventListener("change", async () => { await saveSettings({ amdPrefer: prefer.checked }); await refresh(); });
    if (data.vitis && data.vitis.length) body.append(h("div", { class: "sub-title", text: "Cartelle strumenti trovate dentro l'installazione" }), h("div", { class: "form-info", text: data.vitis.slice(0, 1).flatMap((v) => (v.dirs || []).map((d) => `• ${d.dir}`)).join("\n") }));
    if (data.vitis && data.vitis.length) body.append(h("div", { class: "form-info", text: "Installazioni AMD (Vitis/Vivado) trovate: " + data.vitis.map((v) => `${v.name || "Vitis"} ${v.version || ""}${v.unified ? " (Unified IDE)" : ""} — ${v.root}`).join("; ") }));
    else body.append(h("div", { class: "form-info", text: "Nessuna installazione AMD Vitis/Vivado trovata nei percorsi standard. Se è altrove, imposta i singoli percorsi qui sotto." }));
    const rootSection = (title, placeholder, key, value) => {
      const inp = h("input", { value: value || "", placeholder, spellcheck: false });
      const apply = async () => { await saveSettings({ [key]: inp.value.trim() }); await refresh(); };
      return h("div", {}, h("div", { class: "sub-title", text: title }),
        h("div", { class: "tool-row" }, inp,
          h("button", { class: "mini", text: "Sfoglia...", on: { click: async () => { const f = await api.invoke("dlg:openFolder"); if (f) { inp.value = f; await apply(); } } } }),
          h("button", { class: "mini", text: "Applica", on: { click: apply } })));
    };
    body.append(rootSection("Installazione Microchip (XC8/XC16/XC32/XC-DSC, MPLAB X)", "C:\\Program Files\\Microchip  |  /opt/microchip", "microchipRoot", (data.roots || {}).microchip));
    body.append(rootSection("Installazione STM32 (STM32CubeIDE / CubeCLT / CubeProgrammer)", "C:\\ST\\STM32CubeIDE_1.16.0  |  /opt/st/stm32cubeide_1.16.0", "stm32Root", (data.roots || {}).stm32));
    for (const [cat, label] of Object.entries(data.categories || {})) {
      const rows = data.tools.filter((t) => t.cat === cat); if (!rows.length) continue;
      body.append(h("div", { class: "sub-title", text: label }));
      for (const t of rows) {
        body.append(h("div", { class: "tool-row" }, h("span", { class: "dot " + (t.found ? "ok" : "no"), text: t.found ? "●" : "○" }), h("span", { class: "tn", text: t.name }), h("span", { class: "tp", text: t.found ? `${t.found}  [${t.source}]` : "non trovato", title: t.found || "" }),
          h("button", { class: "mini", text: "Percorso…", title: "Indica a mano l'eseguibile", on: { click: async () => { const f = await pick("Eseguibile di " + t.name); if (!f) return; await saveSettings({ toolPaths: { ...(S.settings.toolPaths || {}), [t.id]: f } }); draw(await api.invoke("tools:detect")); } } }),
          (S.settings.toolPaths || {})[t.id] ? h("span", { class: "x", text: "✕", title: "Rimuovi il percorso manuale", on: { click: async () => { const tp = { ...(S.settings.toolPaths || {}) }; delete tp[t.id]; await saveSettings({ toolPaths: tp }); draw(await api.invoke("tools:detect")); } } }) : null));
      }
    }
  };
  draw(d);
  modal({ title: "Ambiente e strumenti", body, width: 760, buttons: [{ label: "Chiudi", primary: true, onClick: (c) => c(true) }] });
}

// ---------- Vitis ----------
let lastScan = null;
async function chooseComponent(scan, title) {
  const apps = scan.components.filter((c) => c.kind !== "platform");
  const list = apps.length ? apps : scan.components;
  if (!list.length) { toast("Nessun componente Vitis trovato in questa cartella", "warn"); return null; }
  if (list.length === 1) return list[0];
  const r = await formDialog({ title, fields: [{ key: "c", label: "Componente", type: "select", options: list.map((c, i) => ({ value: String(i), label: `${c.name} — ${c.kind}${c.processor ? ", " + c.processor : ""}` })), value: "0" }] });
  return r ? list[Number(r.c)] : null;
}
async function vitisImport() {
  const dir = await api.invoke("dlg:openFolder");
  if (!dir) return;
  const scan = await api.invoke("vitis:scan", { root: dir });
  if (!scan || scan.error) return toast((scan && scan.error) || "Scansione non riuscita", "error");
  if (!scan.components.length) return toast("Non ho riconosciuto un workspace Vitis (Unified: vitis-comp.json; classico: .project/.cproject)", "warn", 8000);
  lastScan = scan;
  const comp = await chooseComponent(scan, "Componente da importare");
  if (!comp) return;
  const plan = await api.invoke("vitis:plan", { component: comp, workspace: scan.root || dir });
  const info = [`Formato: ${scan.kind === "unified" ? "Vitis Unified IDE" : "Vitis classico (Eclipse)"}`, `Componente: ${comp.name} (${comp.kind})`, comp.processor ? `Processore: ${comp.processor}` : "", comp.os ? `Sistema operativo: ${comp.os}` : "", comp.platform ? `Piattaforma: ${comp.platform.name}${comp.platform.xsa ? " — XSA: " + comp.platform.xsa : ""}` : "", `Sorgenti: ${comp.sources ? comp.sources.length : 0}`, `ELF: ${plan.elf || "(non ancora compilato)"}`, ...(plan.notes || []).map((n) => "• " + n)].filter(Boolean).join("\n");
  const c = await choiceDialog("Importa componente Vitis", info + "\n\nApro la cartella del componente come progetto e imposto il debug sull'ELF trovato?", ["Importa", "Annulla"]);
  if (c !== 0) return;
  const cfg = { ...(getDebugConfig() || { type: "native", args: "" }), program: plan.elf || (getDebugConfig() || {}).program || "" };
  await saveSettings({ vitis: { workspace: scan.root || dir, component: comp.name, dir: comp.dir, processor: comp.processor || "", family: plan.family || "" } });
  const target = comp.sources && comp.sources.length || comp.dir ? comp.dir : dir;
  await setDebugConfig(cfg, target);
  if (S.fn.openFolder) await S.fn.openFolder(comp.sources && comp.sources.length || comp.dir ? comp.dir : dir);
  toast(`Componente «${comp.name}» importato`, "info");
}
async function vitisBuild() {
  const v = S.settings.vitis;
  if (!v) return toast("Importa prima un workspace Vitis (Strumenti → Importa workspace Vitis)", "info");
  const scan = await api.invoke("vitis:scan", { root: v.workspace });
  const comp = scan && scan.components ? scan.components.find((c) => c.name === v.component) : null;
  if (!comp) return toast("Componente non trovato nel workspace", "error");
  await S.fn.saveAll();
  const plan = await api.invoke("vitis:plan", { component: comp, workspace: v.workspace });
  if (plan.build) {
    const res = await runTask({ title: "Vitis: compila " + comp.name, cmd: plan.build.cmd, args: plan.build.args, cwd: plan.buildDir || v.workspace });
    if (res.code === 0) toast("Compilazione riuscita", "info"); else toast(res.code === -1 ? `«${plan.build.cmd}» non trovato` : "Compilazione fallita (vedi Output)", "error");
    return;
  }
  if (plan.vitisScript) {
    const t = await api.invoke("tools:detect"); const vt = t.tools.find((x) => x.id === "vitis");
    if (!vt || !vt.found) return toast("Vitis non trovato: indicane il percorso in Strumenti → Rileva strumenti", "warn");
    const f = await api.invoke("vitis:script", { script: plan.vitisScript });
    const res = await runTask({ title: "Vitis: compila " + comp.name, cmd: vt.found, args: ["-s", f.file], cwd: v.workspace });
    toast(res.code === 0 ? "Compilazione riuscita" : "Compilazione fallita (vedi Output)", res.code === 0 ? "info" : "error");
  }
}

// ---------- programmazione ----------
const FAM = ["zynqmp", "zynq7000", "versal", "microblaze"];
const F = (key, label, o = {}) => ({ key, label, ...o });
const FILE = { file: true }, OPT = { optional: true };
const SPEC = {
  "xilinx-fpga": [F("family", "Famiglia", { select: FAM, def: "zynqmp" }), F("bitstream", "Bitstream (.bit)", FILE), F("ps7init", "ps7_init.tcl (solo Zynq-7000)", { ...FILE, ...OPT }), F("host", "Host hw_server", { def: "localhost" }), F("port", "Porta hw_server", { def: "3121" })],
  "xilinx-run": [F("family", "Famiglia", { select: FAM, def: "zynqmp" }), F("elf", "ELF da scaricare", FILE), F("core", "Filtro del core (vuoto = primo)", { ...OPT, hint: "*A53*#0" }), F("bitstream", "Bitstream da caricare prima (opzionale)", { ...FILE, ...OPT }), F("ps7init", "ps7_init.tcl (solo Zynq-7000)", { ...FILE, ...OPT }), F("host", "Host hw_server", { def: "localhost" }), F("port", "Porta", { def: "3121" })],
  "xilinx-flash": [F("image", "Immagine (BOOT.bin)", FILE), F("flashType", "Tipo di flash", { select: ["qspi-x1-single", "qspi-x2-single", "qspi-x4-single", "qspi-x8-dual_parallel", "qspi-x8-dual_stacked", "nand-8", "nand-16", "emmc"], def: "qspi-x4-single" }), F("fsbl", "FSBL (.elf)", { ...FILE, ...OPT }), F("offset", "Offset", { def: "0x0" }), F("verify", "Verifica dopo la scrittura", { check: true, def: true }), F("eraseOnly", "Solo cancellazione", { check: true, def: false }), F("host", "Host hw_server", { def: "localhost" }), F("port", "Porta", { def: "3121" })],
  "xilinx-bootgen": [F("arch", "Architettura", { select: ["zynqmp", "zynq"], def: "zynqmp" }), F("fsbl", "FSBL (.elf)", FILE), F("pmufw", "PMU firmware (solo ZynqMP)", { ...FILE, ...OPT }), F("bitstream", "Bitstream", { ...FILE, ...OPT }), F("atf", "ATF (bl31.elf, solo ZynqMP)", { ...FILE, ...OPT }), F("uboot", "U-Boot", { ...FILE, ...OPT }), F("app", "Applicazione (.elf)", { ...FILE, ...OPT }), F("output", "File di uscita", { def: "BOOT.bin" })],
  openocd: [F("configs", "File di configurazione (separati da spazio)", { list: true, hint: "interface/stlink.cfg target/stm32f4x.cfg" }), F("file", "File (ELF/HEX/BIN)", FILE), F("address", "Indirizzo (solo BIN)", { ...OPT, hint: "0x08000000" }), F("verify", "Verifica", { check: true, def: true }), F("reset", "Reset dopo la scrittura", { check: true, def: true })],
  stm32cubeprogrammer: [F("file", "File", FILE), F("port", "Porta", { select: ["SWD", "JTAG", "USB", "UART"], def: "SWD" }), F("address", "Indirizzo (solo BIN)", { ...OPT, hint: "0x08000000" }), F("verify", "Verifica", { check: true, def: true }), F("reset", "Reset", { check: true, def: true })],
  "st-flash": [F("file", "File .bin", FILE), F("address", "Indirizzo", { def: "0x08000000" }), F("reset", "Reset", { check: true, def: true })],
  jlink: [F("device", "Dispositivo J-Link", { hint: "STM32F407VG" }), F("file", "File", FILE), F("iface", "Interfaccia", { select: ["SWD", "JTAG"], def: "SWD" }), F("speed", "Velocità (kHz)", { def: "4000" }), F("address", "Indirizzo (solo BIN)", { ...OPT })],
  pyocd: [F("target", "Target pyOCD", { hint: "stm32f407vg" }), F("file", "File", FILE)],
  nrfjprog: [F("file", "File .hex", FILE), F("family", "Famiglia", { ...OPT, hint: "NRF52" }), F("verify", "Verifica", { check: true, def: true }), F("reset", "Reset", { check: true, def: true })],
  esptool: [F("chip", "Chip", { select: ["esp32", "esp32s2", "esp32s3", "esp32c3", "esp8266"], def: "esp32" }), F("port", "Porta seriale", { hint: "/dev/ttyUSB0 o COM3" }), F("file", "File .bin", FILE), F("address", "Indirizzo", { def: "0x10000" }), F("baud", "Baud", { def: "460800" })],
  "dfu-util": [F("file", "File .bin", FILE), F("address", "Indirizzo", { def: "0x08000000" }), F("alt", "Alt setting", { def: "0" }), F("leave", "Esci dalla modalità DFU", { check: true, def: true })],
  "mplab-ipe": [F("device", "Dispositivo (es. PIC16F877A)", { hint: "PIC16F877A" }), F("ipeTool", "Programmatore (PPK5, PPK4, PPK3, PICD4, PICD3, PSNAP, PICE4)", { select: ["PPK5", "PPK4", "PPK3", "PICD5", "PICD4", "PICD3", "PSNAP", "PICE4"], def: "PPK4" }), F("file", "File .hex", FILE), F("erase", "Cancella prima", { check: true, def: true }), F("verify", "Verifica", { check: true, def: true }), F("release", "Rilascia il reset (avvia)", { check: true, def: true })],
  pymcuprog: [F("device", "Dispositivo (es. pic16f15244)", { hint: "pic16f15244" }), F("pyTool", "Programmatore", { select: ["pickit4", "pickit5", "snap", "pkob4", "ice"], def: "pickit4" }), F("file", "File .hex", FILE), F("erase", "Cancella prima", { check: true, def: true }), F("verify", "Verifica", { check: true, def: true })],
  avrdude: [F("part", "MCU (-p)", { hint: "m328p" }), F("programmer", "Programmatore (-c)", { hint: "arduino" }), F("port", "Porta (-P)", { ...OPT }), F("file", "File .hex", FILE), F("format", "Formato", { select: ["i", "e", "r", "a"], def: "i" })],
};
const TOOL_LABELS = [
  ["mplab-ipe", "Microchip PIC: MPLAB IPE (ipecmd)"], ["pymcuprog", "Microchip: pymcuprog (PIC16/18 recenti, AVR)"],
  ["xilinx-fpga", "AMD: programma FPGA (bitstream) – XSDB"], ["xilinx-run", "AMD: scarica ed esegui ELF su un core – XSDB"], ["xilinx-flash", "AMD: programma flash (QSPI/NAND/eMMC) – program_flash"], ["xilinx-bootgen", "AMD: crea immagine di avvio BOOT.bin – bootgen"],
  ["openocd", "OpenOCD (ELF/HEX/BIN)"], ["stm32cubeprogrammer", "STM32CubeProgrammer CLI"], ["st-flash", "st-flash (STM32)"], ["jlink", "SEGGER J-Link"], ["pyocd", "pyOCD"], ["nrfjprog", "Nordic nrfjprog"], ["esptool", "ESP32/ESP8266 esptool"], ["dfu-util", "dfu-util (USB DFU)"], ["avrdude", "avrdude (AVR)"],
];

async function programContext() {
  if (!S.root || !S.project) return null;
  const c = await buildContext();
  return progDefaults.defaultProgram({ kind: S.project.kind, family: S.project.family, name: c.name, device: S.project.device || "", programmer: S.project.programmer || "", buildDir: c.buildDir, buildFiles: c.names, tools: c.tools, elf: ["vitis", "zynq"].includes(S.project.kind) || ["aarch64-none-elf", "armr5-none-eabi", "microblaze"].includes(S.project.family) ? ((getDebugConfig() || {}).program || "") : "", vitisFamily: (S.settings.vitis || {}).family || "", processor: (S.settings.vitis || {}).processor || "" });
}
async function programDialog(opts = {}) {
  const saved = S.settings.program || {};
  const dflt = await programContext();
  if (dflt && !dflt.applicable && !opts.force) return toast(dflt.note, "info", 7000);
  const dv = dflt && dflt.applicable ? dflt.values : {};
  let tool = (dflt && dflt.applicable && dflt.tool) || saved.last || "xilinx-run";
  const toolSel = h("select", {}, ...TOOL_LABELS.map(([v, l]) => h("option", { value: v, text: l, selected: v === tool })));
  const form = h("div", { class: "form" });
  const err = h("div", { class: "form-err" });
  let inputs = {};
  const guessElf = (getDebugConfig() || {}).program || "";
  const draw = () => {
    clear(form); inputs = {};
    const prev = { ...((saved.tools || {})[tool] || {}), ...(dflt && dflt.tool === tool ? dv : {}) };
    for (const f of SPEC[tool]) {
      const guessFam = f.key === "family" && (S.settings.vitis || {}).family;
      const val = prev[f.key] !== undefined ? prev[f.key] : guessFam || (f.def !== undefined ? f.def : (["elf", "file", "app"].includes(f.key) && !f.optional ? guessElf : ""));
      let inp;
      if (f.check) { inp = h("input", { type: "checkbox", checked: !!val }); inputs[f.key] = inp; form.append(h("label", { class: "chk" }, inp, h("span", { text: f.label }))); continue; }
      if (f.select) inp = h("select", {}, ...f.select.map((o) => h("option", { value: o, text: o, selected: o === val })));
      else inp = h("input", { value: Array.isArray(val) ? val.join(" ") : val, placeholder: f.hint || (f.optional ? "(facoltativo)" : ""), spellcheck: false });
      inputs[f.key] = inp;
      const row = h("div", { class: "row" }, inp);
      if (f.file) row.append(h("button", { text: "…", title: "Sfoglia", on: { click: async (e) => { e.preventDefault(); const p = await pick(f.label); if (p) inp.value = p; } } }));
      form.append(h("label", {}, h("span", { text: f.label }), row));
    }
  };
  toolSel.addEventListener("change", () => { tool = toolSel.value; err.textContent = ""; draw(); });
  draw();
  const body = h("div", { class: "form" }, ...(dflt && dflt.applicable ? [h("div", { class: "form-info", text: dflt.note })] : []), ...((dflt && dflt.missing) || []).map((m) => h("div", { class: "warn-note", text: m })), h("label", {}, h("span", { text: "Operazione" }), toolSel), form, err, h("div", { class: "form-info small", text: "Il comando viene eseguito direttamente (senza shell) e l'esito appare nel pannello Output. Servono lo strumento installato e la scheda collegata: CannIDE non può verificarlo per te." }));
  const collect = () => { const o = { tool }; for (const f of SPEC[tool]) { const el = inputs[f.key]; let v = f.check ? el.checked : el.value.trim(); if (f.list) v = String(v).split(/\s+/).filter(Boolean); if (v === "" && f.optional) continue; if (v === "" && !f.check) continue; o[f.key] = v; } return o; };
  modal({ title: "Programma dispositivo", body, width: 720, buttons: [{ label: "Annulla", onClick: (c) => c(null) }, { label: "Esegui", primary: true, onClick: async (c) => {
    const o = collect();
    const prep = await api.invoke("program:prepare", o);
    if (prep && prep.error) { err.textContent = prep.error; return; }
    const tools = { ...(saved.tools || {}), [tool]: Object.fromEntries(Object.entries(o).filter(([k]) => k !== "tool")) };
    await saveSettings({ program: { last: tool, tools } });
    c(true);
    showPanel("output");
    const res = await runTask({ title: TOOL_LABELS.find((x) => x[0] === tool)[1], cmd: prep.cmd, args: prep.args, cwd: S.root || undefined });
    if (res.code === 0) toast("Operazione completata", "info");
    else if (res.code === -1) toast(`«${prep.cmd}» non trovato: controlla Strumenti → Rileva strumenti installati`, "error", 9000);
    else toast("Operazione non riuscita (vedi Output)", "error");
  } }] });
}

// ---------- STM32CubeIDE ----------
async function cubeImport() {
  const dir = await api.invoke("dlg:openFolder");
  if (!dir) return;
  const scan = await api.invoke("cube:scan", { root: dir });
  if (!scan || scan.error || !scan.ok) return toast((scan && scan.error) || "Scansione non riuscita", "warn", 8000);
  let p = scan.projects[0];
  if (scan.projects.length > 1) {
    const labels = scan.projects.slice(0, 6).map((x) => x.name);
    const i = await choiceDialog("Importa progetto STM32CubeIDE", "Nella cartella ci sono più progetti. Quale importo?", [...labels, "Annulla"]);
    if (i === null || i === undefined || i < 0 || i >= labels.length) return;
    p = scan.projects[i];
  }
  const ide = scan.cubeIde && scan.cubeIde[0];
  const info = [
    `Progetto: ${p.name}`, p.ioc ? `MCU (.ioc): ${p.ioc.userName || p.ioc.mcu}${p.ioc.package ? " — " + p.ioc.package : ""}${p.ioc.board ? " — scheda " + p.ioc.board : ""}` : "",
    p.ioc && p.ioc.firmware ? `Pacchetto firmware: ${p.ioc.firmware}` : "", p.ioc && p.ioc.peripherals.length ? `Periferiche: ${p.ioc.peripherals.join(", ")}` : "",
    `Configurazioni: ${p.configs.map((c) => `${c.name} (${[c.cOpt, c.cDbg].filter(Boolean).join(" ")})`).join(", ")}`,
    p.configs[0] ? `Core: ${[p.configs[0].cpu, p.configs[0].fpu, p.configs[0].floatAbi && "float-abi " + p.configs[0].floatAbi].filter(Boolean).join(", ")}` : "",
    p.configs[0] && p.configs[0].script ? `Linker script: ${p.configs[0].script}` : "",
    p.launches.length ? `Debug di CubeIDE: ${p.launches.map((l) => l.name + (l.iface ? " (" + l.iface + ")" : "")).join(", ")}` : "",
    p.cmakeLists ? "• CMakeLists.txt già presente: non lo sovrascrivo." : "",
    ide ? `Installazione CubeIDE trovata: ${ide.root}` : "STM32CubeIDE non trovato su questo computer (servono arm-none-eabi-gcc e un server di debug nel PATH).",
    ...p.warnings.map((w) => "• " + w),
  ].filter(Boolean).join("\n");
  const c = await choiceDialog("Importa progetto STM32CubeIDE", info + "\n\nGenero CMake (non tocco i file di CubeIDE) e imposto il debug con ST-Link. Il server di debug è quello nativo di ST (ST-LINK GDB server di CubeIDE).", ["Importa", "Annulla"]);
  if (c !== 0) return;
  const res = await api.invoke("cube:import", { dir: p.dir, server: "stlink-gdbserver" });
  if (!res || res.error) return toast((res && res.error) || "Importazione non riuscita", "error");
  await setDebugConfig(res.debug, res.dir);
  if (S.fn.openFolder) await S.fn.openFolder(res.dir);
  toast(`«${res.name}» importato${res.written.length ? ": creati " + res.written.join(", ") : ""}${res.skipped.length ? " (già presenti: " + res.skipped.join(", ") + ")" : ""}${res.notes.length ? " — " + res.notes[0] : ""}`, "info", 9000);
}

export function initHw() {
  registerCommand("tools.detect", "Strumenti: ambiente e strumenti (AMD, Microchip, STM32)…", toolsDialog);
  registerCommand("cube.import", "STM32CubeIDE: importa progetto…", cubeImport);
  registerCommand("hw.import", "Vitis: importa workspace o progetto…", vitisImport);
  registerCommand("vitis.build", "Vitis: compila componente", vitisBuild);
  registerCommand("hw.program", "Hardware: programma dispositivo…", () => programDialog());
  registerCommand("hw.flash", "Compila e programma il dispositivo", async () => {
    if (!S.root) return toast("Apri prima un progetto", "warn");
    const d = await programContext();
    if (d && !d.applicable) return toast(d.note, "info", 7000);
    const cm = await api.invoke("fs:stat", joinPath(S.root, "CMakeLists.txt"));
    if (cm && !cm.error) { if ((await runCommand("cmake.build")) === false) return; }
    else if (S.project && S.project.kind === "vitis") toast("Progetto Vitis: compila il componente (Compila → Compila componente Vitis) se l'ELF non è aggiornato", "info", 6000);
    await programDialog();
  });
}
void basename; void joinPath;
