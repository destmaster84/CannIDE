// Programmazione del dispositivo: costruisce la riga di comando (e gli eventuali script) per ogni strumento supportato.
// Funzioni pure: l'interfaccia le esegue nel pannello Output. Nessuna riga passa da una shell (spawn con argomenti separati).
"use strict";
const path = require("path");

const FAMILIES = {
  zynq7000: { label: "Zynq-7000", arch: "zynq", cores: [["Cortex-A9 #0", "ARM*#0"], ["Cortex-A9 #1", "ARM*#1"]], fpga: 'xc7z*', initScript: true },
  zynqmp: { label: "Zynq UltraScale+ MPSoC", arch: "zynqmp", cores: [["Cortex-A53 #0", "*A53*#0"], ["Cortex-A53 #1", "*A53*#1"], ["Cortex-R5 #0", "*R5*#0"], ["Cortex-R5 #1", "*R5*#1"]], fpga: "PS8" },
  versal: { label: "Versal", arch: "versal", cores: [["Cortex-A72 #0", "*A72*#0"], ["Cortex-R5 #0", "*R5*#0"]], fpga: "Versal*" },
  microblaze: { label: "MicroBlaze", arch: "", cores: [["MicroBlaze #0", "*MicroBlaze*#0"]], fpga: "xc*" },
};
const FLASH_TYPES = ["qspi-x1-single", "qspi-x2-single", "qspi-x4-single", "qspi-x8-dual_parallel", "qspi-x8-dual_stacked", "nand-8", "nand-16", "emmc"];

const bad = (s) => /[\r\n\0]/.test(String(s));
/** Un percorso/valore inserito in uno script Tcl: niente caratteri che lo potrebbero interpretare. */
function tcl(s) {
  const v = String(s).replace(/\\/g, "/");
  if (!v || bad(v) || /["{}\[\]$`;]/.test(v)) throw new Error(`valore non valido per lo script: ${String(s).slice(0, 60)}`);
  return `"${v}"`;
}
const need = (o, ...keys) => { for (const k of keys) if (o[k] === undefined || o[k] === null || String(o[k]).trim() === "") throw new Error(`campo obbligatorio mancante: ${k}`); };
const safeArg = (v, what) => { if (bad(v)) throw new Error(`${what}: caratteri non validi`); return String(v); };
const hex = (v, what) => { if (!/^0x[0-9a-fA-F]+$/.test(String(v))) throw new Error(`${what}: indirizzo esadecimale non valido (0x…)`); return String(v); };

const urlArg = (o) => `tcp:${safeArg(o.host || "localhost", "host")}:${Number(o.port) || 3121}`;
const isLocalHost = (h) => /^(localhost|127\.0\.0\.1|::1|)$/i.test(String(h || "").trim());

/**
 * Righe Tcl per collegarsi a hw_server. Con un host remoto: solo «connect -url».
 * Con l'host locale fa come Vitis: se hw_server non è in esecuzione lo avvia (prima «connect» senza argomenti, che su
 * localhost:3121 lancia hw_server da solo; poi, se serve, l'eseguibile hw_server indicato) e riprova per ~15 s.
 */
function connectTcl(host, port, hwServer) {
  const p = Number(port) || 3121, url = `tcp:${safeArg(host || "localhost", "host")}:${p}`;
  if (!isLocalHost(host)) return [`connect -url ${url}`];
  const hw = hwServer ? tcl(hwServer) : "hw_server";
  return [
    `# hw_server locale: se non è in esecuzione viene avviato automaticamente (come fa Vitis)`,
    `if {[catch {connect -url ${url}} cannide_err]} {`,
    `  puts "hw_server non raggiungibile su ${url} ($cannide_err): lo avvio..."; flush stdout`,
    `  set cannide_ok 0`,
    ...(p === 3121 ? [`  if {![catch {connect} cannide_err]} { set cannide_ok 1 }`] : []),
    `  if {!$cannide_ok} {`,
    `    if {[catch {exec ${hw} -s tcp::${p} &} cannide_err]} { error "impossibile avviare hw_server (${hw.replace(/"/g, "")}): $cannide_err\\nAvvialo a mano (hw_server -s tcp::${p}) oppure indica il percorso in Strumenti > Ambiente e strumenti." }`,
    `    for {set cannide_i 0} {$cannide_i < 30 && !$cannide_ok} {incr cannide_i} { after 500; if {![catch {connect -url ${url}} cannide_err]} { set cannide_ok 1 } }`,
    `    if {!$cannide_ok} { error "hw_server avviato ma non risponde su ${url}: $cannide_err\\nControlla che la scheda sia collegata via JTAG e accesa." }`,
    `  }`,
    `  puts "connesso a hw_server locale"; flush stdout`,
    `}`,
  ];
}

/** Script XSDB: programma il bitstream (e per Zynq-7000 inizializza il PS). */
function xsdbFpgaScript(o) {
  need(o, "bitstream");
  const fam = FAMILIES[o.family || "zynqmp"] || FAMILIES.zynqmp;
  const lines = connectTcl(o.host, o.port, o.hwServer);
  if (o.family === "zynq7000" && o.ps7init) lines.push(`targets -set -nocase -filter {name =~ "ARM*#0"}`, `rst -processor`, `source ${tcl(o.ps7init)}`, `ps7_init`);
  lines.push(`targets -set -nocase -filter {name =~ "${fam.fpga}" || name =~ "xc*" || name =~ "*PL*"}`, `fpga -file ${tcl(o.bitstream)}`);
  if (o.family === "zynq7000" && o.ps7init) lines.push(`targets -set -nocase -filter {name =~ "ARM*#0"}`, `ps7_post_config`);
  lines.push("disconnect", "exit", "");
  return lines.join("\n");
}
/** Script XSDB: scarica un ELF su un core e lo avvia. */
function xsdbRunScript(o) {
  need(o, "elf");
  const fam = FAMILIES[o.family || "zynqmp"] || FAMILIES.zynqmp;
  const core = o.core || fam.cores[0][1];
  if (!/^[\w*#\- ]+$/.test(core)) throw new Error("filtro del core non valido");
  const lines = connectTcl(o.host, o.port, o.hwServer);
  if (o.family === "zynq7000" && o.ps7init) lines.push(`targets -set -nocase -filter {name =~ "ARM*#0"}`, `rst -processor`, `source ${tcl(o.ps7init)}`, `ps7_init`, `ps7_post_config`);
  if (o.family === "zynqmp" && o.resetSystem !== false) lines.push(`targets -set -nocase -filter {name =~ "PSU"}`, `mask_write 0xFFCA0038 0x1C0 0x1C0`);
  if (o.bitstream) lines.push(`targets -set -nocase -filter {name =~ "${fam.fpga}" || name =~ "xc*"}`, `fpga -file ${tcl(o.bitstream)}`);
  lines.push(`targets -set -nocase -filter {name =~ "${core}"}`, `rst -processor`, `dow ${tcl(o.elf)}`, o.run === false ? "" : "con", "disconnect", "exit", "");
  return lines.filter((l) => l !== "").join("\n") + "\n";
}

/** Contenuto del file BIF per bootgen. parts: {fsbl, pmufw, bitstream, app, atf, uboot, dtb, rootfs}. */
function makeBif({ arch = "zynqmp", fsbl, pmufw, bitstream, app, atf, uboot, extra = [] }) {
  const q = (p) => { const v = String(p).replace(/\\/g, "/"); if (bad(v) || /[{}\[\]=,;"]/.test(v) && !/^[\w./:@+ \-()]+$/.test(v)) throw new Error("percorso non valido per il BIF: " + v); return v; };
  if (!fsbl) throw new Error("serve almeno l'FSBL (bootloader)");
  const L = ["the_ROM_image:", "{"];
  if (arch === "zynq") {
    L.push(`  [bootloader] ${q(fsbl)}`);
    if (bitstream) L.push(`  ${q(bitstream)}`);
    if (app) L.push(`  ${q(app)}`);
    if (uboot) L.push(`  ${q(uboot)}`);
  } else if (arch === "zynqmp") {
    L.push(`  [bootloader, destination_cpu = a53-0] ${q(fsbl)}`);
    if (pmufw) L.push(`  [pmufw_image] ${q(pmufw)}`);
    if (bitstream) L.push(`  [destination_device = pl] ${q(bitstream)}`);
    if (atf) L.push(`  [destination_cpu = a53-0, exception_level = el-3, trustzone] ${q(atf)}`);
    if (uboot) L.push(`  [destination_cpu = a53-0, exception_level = el-2] ${q(uboot)}`);
    if (app) L.push(`  [destination_cpu = a53-0] ${q(app)}`);
  } else throw new Error("architettura non supportata dal generatore BIF (usa zynq o zynqmp; per Versal usa Vitis)");
  for (const e of extra) L.push(`  ${q(e)}`);
  L.push("}", "");
  return L.join("\n");
}

/**
 * Costruisce un comando di programmazione.
 * tool: xilinx-fpga | xilinx-run | xilinx-flash | xilinx-bootgen | openocd | stm32cubeprogrammer | st-flash | jlink | pyocd | nrfjprog | esptool | dfu-util | avrdude
 * Ritorna {cmd, args, files: {nomeFile: contenuto} (da scrivere in una cartella temporanea; "$DIR" nei args viene sostituito), note}
 */
function buildProgram(o) {
  const exe = (id, def) => (o.exe && o.exe[id]) || def;
  switch (o.tool) {
    case "xilinx-fpga": return { cmd: exe("xsdb", "xsdb"), args: ["$DIR/program.tcl"], files: { "program.tcl": xsdbFpgaScript({ ...o, hwServer: exe("hw_server", "") }) }, note: "Programma la parte programmabile (PL) via JTAG con XSDB." };
    case "xilinx-run": return { cmd: exe("xsdb", "xsdb"), args: ["$DIR/run.tcl"], files: { "run.tcl": xsdbRunScript({ ...o, hwServer: exe("hw_server", "") }) }, note: "Scarica l'ELF sul core scelto e lo avvia (XSDB)." };
    case "xilinx-flash": {
      need(o, "image", "flashType");
      if (!FLASH_TYPES.includes(o.flashType)) throw new Error("tipo di flash non valido");
      const args = ["-f", safeArg(o.image, "immagine"), "-offset", hex(o.offset || "0x0", "offset"), "-flash_type", o.flashType, "-url", urlArg(o)];
      if (o.fsbl) args.push("-fsbl", safeArg(o.fsbl, "FSBL"));
      if (o.eraseOnly) args.push("-erase_only"); else { if (o.verify !== false) args.push("-verify"); if (o.blankCheck) args.push("-blank_check"); }
      if (o.cable) args.push("-cable", safeArg(o.cable, "cavo"));
      return { cmd: exe("program_flash", "program_flash"), args, files: {}, note: "Scrive l'immagine nella flash esterna con program_flash (serve l'FSBL per la maggior parte delle schede)." };
    }
    case "xilinx-bootgen": {
      need(o, "arch", "output");
      const bif = makeBif({ arch: o.arch, fsbl: o.fsbl, pmufw: o.pmufw, bitstream: o.bitstream, app: o.app, atf: o.atf, uboot: o.uboot });
      return { cmd: exe("bootgen", "bootgen"), args: ["-image", "$DIR/boot.bif", "-arch", o.arch, "-o", safeArg(o.output, "output"), "-w", "on"], files: { "boot.bif": bif }, note: "Crea l'immagine di avvio BOOT.bin con bootgen." };
    }
    case "openocd": {
      need(o, "file");
      const cfgs = (o.configs || []).filter(Boolean);
      if (!cfgs.length) throw new Error("serve almeno un file di configurazione OpenOCD");
      const args = [];
      for (const c of cfgs) args.push("-f", safeArg(c, "configurazione"));
      const addr = o.address ? " " + hex(o.address, "indirizzo") : "";
      const f = String(o.file).replace(/\\/g, "/");
      if (/["{}\[\]$;]/.test(f) || bad(f)) throw new Error("percorso del file non valido");
      args.push("-c", `program {${f}}${addr} ${o.verify === false ? "" : "verify "}${o.reset === false ? "" : "reset "}exit`.replace(/\s+/g, " "));
      return { cmd: exe("openocd", "openocd"), args, files: {}, note: "Programma il target con il comando «program» di OpenOCD (ELF, HEX o BIN)." };
    }
    case "stm32cubeprogrammer": {
      need(o, "file");
      const args = ["-c", `port=${o.port || "SWD"}`, ...(o.mode ? [`mode=${safeArg(o.mode, "modo")}`] : []), "-w", safeArg(o.file, "file")];
      if (o.address) args.push(hex(o.address, "indirizzo"));
      if (o.verify !== false) args.push("-v");
      if (o.reset !== false) args.push("-rst");
      return { cmd: exe("STM32_Programmer_CLI", "STM32_Programmer_CLI"), args, files: {}, note: "Programma un microcontrollore STM32 con STM32CubeProgrammer." };
    }
    case "st-flash": {
      need(o, "file");
      return { cmd: exe("st-flash", "st-flash"), args: [...(o.reset === false ? [] : ["--reset"]), "write", safeArg(o.file, "file"), hex(o.address || "0x08000000", "indirizzo")], files: {}, note: "st-flash scrive file binari (.bin): per gli ELF converti prima con objcopy -O binary." };
    }
    case "jlink": {
      need(o, "file", "device");
      if (!/^[\w\-./]+$/.test(o.device)) throw new Error("nome del dispositivo J-Link non valido");
      const f = String(o.file).replace(/\\/g, "/");
      if (bad(f)) throw new Error("percorso non valido");
      const script = ["r", "h", `loadfile ${f}${o.address ? " " + hex(o.address, "indirizzo") : ""}`, "r", o.run === false ? "" : "g", "exit", ""].filter((x, i, a) => x !== "" || i === a.length - 1).join("\n");
      return { cmd: exe("JLinkExe", "JLinkExe"), args: ["-device", o.device, "-if", o.iface || "SWD", "-speed", String(Number(o.speed) || 4000), "-autoconnect", "1", "-NoGui", "1", "-CommanderScript", "$DIR/flash.jlink"], files: { "flash.jlink": script }, note: "Programma con SEGGER J-Link Commander." };
    }
    case "pyocd": { need(o, "file", "target"); if (!/^[\w\-.]+$/.test(o.target)) throw new Error("target pyOCD non valido"); return { cmd: exe("pyocd", "pyocd"), args: ["flash", "-t", o.target, safeArg(o.file, "file")], files: {}, note: "Programma con pyOCD." }; }
    case "nrfjprog": { need(o, "file"); const args = ["--program", safeArg(o.file, "file"), "--sectorerase"]; if (o.family) { if (!/^[A-Za-z0-9]+$/.test(o.family)) throw new Error("famiglia non valida"); args.unshift("--family", o.family); } if (o.verify !== false) args.push("--verify"); if (o.reset !== false) args.push("--reset"); return { cmd: exe("nrfjprog", "nrfjprog"), args, files: {}, note: "Programma un chip Nordic con nrfjprog." }; }
    case "esptool": {
      need(o, "file", "chip", "port");
      if (!/^[\w\-]+$/.test(o.chip)) throw new Error("chip non valido");
      return { cmd: exe("esptool", "esptool.py"), args: ["--chip", o.chip, "--port", safeArg(o.port, "porta"), "--baud", String(Number(o.baud) || 460800), "write_flash", hex(o.address || "0x10000", "indirizzo"), safeArg(o.file, "file")], files: {}, note: "Programma un ESP32/ESP8266 con esptool." };
    }
    case "dfu-util": { need(o, "file"); return { cmd: exe("dfu-util", "dfu-util"), args: ["-a", String(Number(o.alt) || 0), "-s", `${hex(o.address || "0x08000000", "indirizzo")}${o.leave === false ? "" : ":leave"}`, "-D", safeArg(o.file, "file")], files: {}, note: "Programma via USB DFU." }; }
    case "avrdude": { need(o, "file", "part", "programmer"); if (!/^[\w\-]+$/.test(o.part) || !/^[\w\-]+$/.test(o.programmer)) throw new Error("part/programmer non validi"); const args = ["-p", o.part, "-c", o.programmer]; if (o.port) args.push("-P", safeArg(o.port, "porta")); args.push("-U", `flash:w:${safeArg(o.file, "file").replace(/:/g, "\\:")}:${o.format || "i"}`); return { cmd: exe("avrdude", "avrdude"), args, files: {}, note: "Programma un AVR con avrdude." }; }
    case "mplab-ipe": {
      need(o, "file", "device", "ipeTool");
      const mcu = require("./mcu");
      return { cmd: exe("ipecmd", "ipecmd.sh"), args: mcu.ipecmdArgs({ device: o.device, tool: o.ipeTool, hex: String(o.file), erase: o.erase !== false, verify: o.verify !== false, release: o.release !== false }), files: {}, note: "Programma un PIC con MPLAB IPE a riga di comando (ipecmd). I codici dei programmatori vanno verificati con la propria versione di MPLAB X." };
    }
    case "pymcuprog": {
      need(o, "file", "device", "pyTool");
      if (!/^[A-Za-z0-9_]{3,24}$/.test(o.device)) throw new Error("dispositivo non valido");
      if (!/^[a-z0-9]{3,12}$/.test(o.pyTool)) throw new Error("programmatore non valido (pickit4, snap, ...)");
      return { cmd: exe("pymcuprog", "pymcuprog"), args: ["write", "-d", o.device, "-t", o.pyTool, "-f", safeArg(o.file, "file"), ...(o.erase === false ? [] : ["--erase"]), ...(o.verify === false ? [] : ["--verify"])], files: {}, note: "pymcuprog (Microchip): supporta solo alcuni PIC16/18 recenti, oltre agli AVR; controlla l'elenco dei dispositivi con «pymcuprog -h»." };
    }
    default: throw new Error("strumento di programmazione sconosciuto: " + o.tool);
  }
}

const TOOLS = [
  ["mplab-ipe", "Microchip PIC: MPLAB IPE (ipecmd)"], ["pymcuprog", "Microchip: pymcuprog (PIC16/18 recenti, AVR)"],
  ["xilinx-fpga", "AMD: programma FPGA (bitstream) – XSDB"], ["xilinx-run", "AMD: scarica ed esegui ELF su un core – XSDB"], ["xilinx-flash", "AMD: programma flash (QSPI/NAND/eMMC) – program_flash"], ["xilinx-bootgen", "AMD: crea immagine di avvio BOOT.bin – bootgen"],
  ["openocd", "OpenOCD (ELF/HEX/BIN)"], ["stm32cubeprogrammer", "STM32CubeProgrammer CLI"], ["st-flash", "st-flash (STM32)"], ["jlink", "SEGGER J-Link"], ["pyocd", "pyOCD"], ["nrfjprog", "Nordic nrfjprog"], ["esptool", "ESP32/ESP8266 esptool"], ["dfu-util", "DFU (USB)"], ["avrdude", "AVR avrdude"],
];

module.exports = { FAMILIES, FLASH_TYPES, TOOLS, buildProgram, makeBif, xsdbFpgaScript, xsdbRunScript, tcl, connectTcl, isLocalHost };
