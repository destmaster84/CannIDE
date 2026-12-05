// Configurazione di debug predefinita ricavata dal progetto (F5 "senza domande"): ELF del target CMake attivo + probe adatto.
// Logica pura: l'elenco dei file di build e i percorsi degli strumenti arrivano dal chiamante.
"use strict";
const probes = require("./probes");

const MDB_TOOL = { PPK5: "PK5", PPK4: "PK4", PPK3: "PK3", PICD5: "ICD5", PICD4: "ICD4", PICD3: "ICD3", PSNAP: "SNAP", PICE4: "ICE4" };
const ARM = ["arm-none-eabi"], PIC = ["xc8", "xc16", "xc32", "xc-dsc"];
const dirOf = (p) => String(p || "").replace(/\\/g, "/").replace(/\/[^/]*$/, "");

/** Sceglie il file di output fra i nomi presenti nella cartella di build: prima <name><ext>, poi l'unico/primo con quell'estensione. */
function pickOutput(names, name, ext) {
  const list = (names || []).filter((n) => n.toLowerCase().endsWith(ext.toLowerCase()) && !/^CMake|\.map$/i.test(n));
  return list.find((n) => n === name + ext) || list.sort()[0] || "";
}

/**
 * in: {family, name, device?, programmer?, platform?, buildDir (percorso della cartella di build), buildFiles: [nomi], tools: {nomeStrumento: percorso}}
 * out: {config|null, missing: [{key, text}], program}
 *  - config completo e missing vuoto => si puo' avviare direttamente (F5);
 *  - altrimenti il dialogo si apre precompilato con `config` e mostra `missing`.
 */
function defaultConfig(o) {
  const tools = o.tools || {}, files = o.buildFiles || [], missing = [];
  const join = (f) => (o.buildDir ? `${String(o.buildDir).replace(/[\\/]+$/, "")}/${f}` : f);
  if (ARM.includes(o.family)) {
    const elf = pickOutput(files, o.name, ".elf");
    if (!elf) missing.push({ key: "program", text: "Nessun file .elf nella cartella di build: compila il progetto (Ctrl+Shift+B) e riprova." });
    const gdbsrv = tools["ST-LINK_gdbserver"], cli = tools["STM32_Programmer_CLI"];
    let built = null;
    if (gdbsrv) {
      const cube = cli ? dirOf(cli) : "";
      if (!cube) missing.push({ key: "cube", text: "Manca STM32CubeProgrammer (richiesto dal server ST-LINK): indicane la cartella bin nel dialogo." });
      try { built = probes.buildConfig("stlink-gdbserver", { path: gdbsrv, cube }, { platform: o.platform }); } catch (e) { missing.push({ key: "probe", text: e.message }); }
    } else if (tools["st-util"]) {
      try { built = probes.buildConfig("stutil", { path: tools["st-util"] }, { platform: o.platform }); } catch (e) { missing.push({ key: "probe", text: e.message }); }
    } else missing.push({ key: "probe", text: "Nessun server di debug ST trovato (ST-LINK_gdbserver o st-util): installa STM32CubeIDE/CubeCLT oppure scegli un altro probe nel dialogo." });
    return { config: { program: elf ? join(elf) : "", args: "", stopAtMain: true, ...(built || {}) }, missing, program: elf };
  }
  if (PIC.includes(o.family)) {
    const out = pickOutput(files, o.name, ".elf") || pickOutput(files, o.name, ".hex");
    if (!out) missing.push({ key: "program", text: "Nessun .elf/.hex nella cartella di build: compila il progetto e riprova." });
    if (!o.device) missing.push({ key: "device", text: "Dispositivo PIC non indicato nel progetto." });
    if (!tools.mdb) missing.push({ key: "mdb", text: "MDB (debugger di MPLAB X) non trovato: installa MPLAB X o indicane il percorso in Strumenti." });
    const tool = MDB_TOOL[o.programmer] || "sim";
    let built = null;
    if (o.device) { try { built = probes.buildConfig("mdb", { path: tools.mdb || "", device: o.device, tool, hex: out ? join(out) : "", stopAtMain: true }, { platform: o.platform }); } catch (e) { missing.push({ key: "probe", text: e.message }); } }
    return { config: { program: out ? join(out) : "", args: "", stopAtMain: true, ...(built || {}) }, missing, program: out, simulator: tool === "sim" };
  }
  if (!o.family || o.family === "host" || o.family === "native") {
    const exe = o.platform === "win32" ? ".exe" : "";
    const hit = files.find((n) => n === o.name + exe);
    if (!hit) missing.push({ key: "program", text: "Eseguibile non trovato nella cartella di build: compila il progetto (preset debug) e riprova." });
    return { config: { type: "native", program: hit ? join(hit) : "", args: "", stopAtMain: true }, missing, program: hit || "" };
  }
  return { config: null, missing: [], program: "" };
}

module.exports = { defaultConfig, pickOutput, MDB_TOOL };
