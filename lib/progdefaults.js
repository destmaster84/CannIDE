// Valori predefiniti del dialogo «Programma dispositivo», ricavati dal tipo di progetto: l'utente non deve riscegliere
// strumento, file e dispositivo che il progetto gia' conosce. Logica pura (nessun accesso al disco).
"use strict";
const { pickOutput, MDB_TOOL } = require("./dbgdefaults");

const ARM = ["arm-none-eabi"], PIC = ["xc8", "xc16", "xc32", "xc-dsc"], AMD = ["aarch64-none-elf", "armr5-none-eabi", "microblaze"];
const join = (dir, f) => (dir ? `${String(dir).replace(/[\\/]+$/, "")}/${f}` : f);

/**
 * in: {kind, family, name, device, programmer, buildDir, buildFiles:[nomi], tools:{id: percorso}, elf?: percorso gia' noto}
 * out: {applicable, tool, values, missing:[testo], note}
 *  - applicable=false: il progetto non ha un dispositivo da programmare (host, Yocto);
 *  - tool/values: precompilazione per il dialogo; missing: cio' che l'utente deve ancora fornire.
 */
function defaultProgram(o) {
  const tools = o.tools || {}, files = o.buildFiles || [], missing = [];
  const fam = o.family || "";
  if (!fam || fam === "host" || fam === "native") return { applicable: false, tool: "", values: {}, missing, note: "Progetto host: non c'è un dispositivo da programmare (usa Compila ed esegui, oppure il debug locale)." };
  if (fam === "yocto" || o.kind === "yocto") return { applicable: false, tool: "", values: {}, missing, note: "Progetto Yocto: l'immagine si scrive su SD/eMMC con gli strumenti della scheda (bmaptool, dd) fuori dall'IDE." };
  if (ARM.includes(fam) && o.kind !== "vitis") {
    const elf = o.elf || pickOutput(files, o.name, ".elf"), hex = pickOutput(files, o.name, ".hex");
    const file = elf ? (String(elf).includes("/") || String(elf).includes("\\") ? elf : join(o.buildDir, elf)) : hex ? join(o.buildDir, hex) : "";
    if (!file) missing.push("Nessun .elf/.hex nella cartella di build: compila il progetto.");
    let tool = "stm32cubeprogrammer";
    if (!tools.STM32_Programmer_CLI) {
      if (tools["st-flash"]) { const bin = pickOutput(files, o.name, ".bin"); if (bin) return { applicable: true, tool: "st-flash", values: { file: join(o.buildDir, bin), address: "0x08000000", reset: true }, missing, note: "STM32CubeProgrammer non trovato: uso st-flash con il .bin." }; }
      missing.push("STM32CubeProgrammer (STM32_Programmer_CLI) non trovato: installa STM32CubeIDE/CubeCLT o indica il percorso in Strumenti → Ambiente e strumenti.");
    }
    return { applicable: true, tool, values: { file, port: "SWD", verify: true, reset: true }, missing, note: "STM32: scrittura con STM32CubeProgrammer via ST-LINK (SWD)." };
  }
  if (PIC.includes(fam)) {
    const hex = pickOutput(files, o.name, ".hex");
    const file = hex ? join(o.buildDir, hex) : "";
    if (!file) missing.push("Nessun .hex nella cartella di build: compila il progetto (la programmazione richiede l'HEX).");
    if (!o.device) missing.push("Dispositivo PIC non indicato nel progetto.");
    const ipeTool = MDB_TOOL[o.programmer] ? o.programmer : "PPK4";
    if (!tools.ipecmd && tools.pymcuprog) return { applicable: true, tool: "pymcuprog", values: { device: String(o.device || "").toLowerCase(), file, erase: true, verify: true }, missing, note: "MPLAB IPE non trovato: uso pymcuprog." };
    if (!tools.ipecmd) missing.push("MPLAB IPE (ipecmd) non trovato: installa MPLAB X o indica il percorso in Strumenti.");
    return { applicable: true, tool: "mplab-ipe", values: { device: o.device || "", ipeTool, file, erase: true, verify: true, release: true }, missing, note: "PIC: scrittura con MPLAB IPE." };
  }
  if (o.kind === "vitis" || AMD.includes(fam) || fam === "zynq") {
    const elf = o.elf || pickOutput(files, o.name, ".elf");
    const file = elf ? (String(elf).includes("/") || String(elf).includes("\\") ? elf : join(o.buildDir, elf)) : "";
    if (!file) missing.push("Nessun .elf trovato: compila il componente (Compila → Compila componente Vitis).");
    if (!tools.xsdb) missing.push("XSDB non trovato: imposta l'installazione AMD in Strumenti → Ambiente e strumenti.");
    const vf = ["zynq7000", "zynqmp", "versal", "microblaze"].includes(o.vitisFamily) ? o.vitisFamily : "";
    const family = vf || (fam === "microblaze" ? "microblaze" : fam === "arm-none-eabi" ? "zynq7000" : "zynqmp");
    const proc = String(o.processor || "").toLowerCase();
    const core = family === "microblaze" || family === "zynq7000" ? "" : /r5/.test(proc) || fam === "armr5-none-eabi" ? "*R5*#0" : family === "versal" ? "*A72*#0" : "*A53*#0";
    return { applicable: true, tool: "xilinx-run", values: { family, elf: file, ...(core ? { core } : {}) }, missing, note: "AMD: scarica l'ELF sul core e lo avvia con XSDB (per il bitstream usa «AMD: programma FPGA»)." };
  }
  return { applicable: false, tool: "", values: {}, missing, note: "Tipo di progetto senza programmazione automatica: scegli lo strumento a mano." };
}

module.exports = { defaultProgram };
