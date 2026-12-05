// Probe di debug e server gdb: catalogo e costruzione della configurazione di debug (funzioni pure).
// Ogni probe produce una configurazione per DebugController: type "openocd" (OpenOCD avviato dall'IDE),
// "server" (altro server gdb avviato dall'IDE: J-Link, st-util, pyOCD) oppure "gdbserver" (server gia' in esecuzione, es. via Ethernet).
"use strict";

const SAFE = /^[\w.\-\/+: ]+$/;          // valori inseriti in comandi Tcl di OpenOCD: niente ; [ ] $ { } " \
const HOST = /^[A-Za-z0-9_.\-:\[\]\/]+$/;  // host:porta o dispositivo seriale
const bad = (s) => /[\r\n\0]/.test(String(s));
const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n) : d; };
// Un campo facoltativo può arrivare come booleano (false) da impostazioni salvate: va trattato come vuoto,
// altrimenti diventa la stringa "false" e finisce negli argomenti del server (es. -i false -> "ST-LINK: false not found").
const safe = (v, what) => { const s = typeof v === "boolean" || v == null ? "" : String(v).trim(); if (bad(s) || (s && !SAFE.test(s))) throw new Error(`${what}: caratteri non ammessi`); return s; };
// I percorsi su Windows arrivano con "\": si normalizzano prima di validarli, altrimenti SAFE li rifiuta.
const safePath = (v, what) => safe(String(v ?? "").trim().replace(/\\/g, "/"), what);
const need = (v, what) => { if (!String(v ?? "").trim()) throw new Error(`${what}: campo obbligatorio`); return String(v).trim(); };

const TRANSPORTS = ["swd", "jtag"];
// MDB (Microchip Debugger): i campi sono definiti qui e non importati da lib/mdb.js, che usa moduli di Node
// (child_process) e non può finire nel bundle del renderer.
const MDB_TOOLS = ["sim", "PK5", "PK4", "PK3", "ICD5", "ICD4", "ICD3", "SNAP", "ICE4"];
const MDB_FIELDS = [
  { key: "path", label: "Eseguibile MDB (vuoto = mdb nel PATH)", def: "" },
  { key: "device", label: "Dispositivo (es. PIC16F877A, PIC18F47Q10, dsPIC33FJ128MC802)", def: "PIC16F877A" },
  { key: "tool", label: "Strumento", select: MDB_TOOLS, def: "sim" },
  { key: "hex", label: "File .hex/.elf da programmare (vuoto = solo debug di ciò che è già sul dispositivo)", def: "" },
  { key: "stopAtMain", label: "Fermati all'inizio di main", check: true, def: true },
];
const F = {
  target: { key: "target", label: "File target OpenOCD", def: "target/stm32f4x.cfg", hint: "es. target/stm32f4x.cfg, target/zynq_7000.cfg" },
  transport: { key: "transport", label: "Trasporto", select: TRANSPORTS, def: "swd" },
  speed: { key: "speed", label: "Velocità (kHz, vuoto = predefinita)", def: "", hint: "4000" },
  serial: { key: "serial", label: "Numero di serie del probe (se ne hai più d'uno)", def: "" },
  port: { key: "port", label: "Porta GDB", def: "3333" },
  extra: { key: "extra", label: "Altri file/comandi OpenOCD (uno per riga: file .cfg oppure «cmd: comando»)", def: "", area: true },
  load: { key: "load", label: "Carica (flash) il programma prima di avviare", check: true, def: true },
  reset: { key: "reset", label: "Reset e halt all'avvio", check: true, def: true },
};
const openocdFields = (extra = []) => [F.target, ...extra, F.speed, F.serial, F.port, F.extra, F.load, F.reset];

/** items di OpenOCD: stringhe "file.cfg" -> -f, "cmd: ..." -> -c */
function ocd(iface, p, { transport = true, adapterCmds = [] } = {}) {
  const configs = [iface];
  if (transport && p.transport) { if (!TRANSPORTS.includes(p.transport)) throw new Error("trasporto non valido"); configs.push("cmd:transport select " + p.transport); }
  const sp = safe(p.speed, "velocità"); if (sp) { if (!/^\d+$/.test(sp)) throw new Error("velocità non valida"); configs.push("cmd:adapter speed " + sp); }
  const sn = safe(p.serial, "numero di serie"); if (sn) configs.push("cmd:adapter serial " + sn);
  for (const c of adapterCmds) configs.push(c);
  const tg = safe(p.target, "file target"); if (tg) configs.push(tg);
  for (const l of String(p.extra || "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean)) {
    if (/^cmd:/i.test(l)) { const c = l.replace(/^cmd:\s*/i, ""); if (bad(c) || /[;\[\]$]/.test(c)) throw new Error("comando OpenOCD non ammesso: " + c); configs.push("cmd:" + c); }
    else configs.push(safe(l, "file di configurazione"));
  }
  return {
    type: "openocd",
    openocd: { configs, port: num(p.port, 3333), load: p.load !== false, reset: p.reset !== false },
  };
}

const PROBES = [
  { id: "stlink", group: "OpenOCD", label: "ST-Link (V2/V3) – OpenOCD", fields: openocdFields(), build: (p) => ocd("interface/stlink.cfg", { ...p, transport: "" }, { transport: false, adapterCmds: [] }) },
  { id: "jlink-ocd", group: "OpenOCD", label: "SEGGER J-Link – OpenOCD", fields: openocdFields([F.transport]), build: (p) => ocd("interface/jlink.cfg", p) },
  { id: "cmsis-dap", group: "OpenOCD", label: "CMSIS-DAP (DAPLink, Raspberry Pi Debug Probe…) – OpenOCD", fields: openocdFields([F.transport]), build: (p) => ocd("interface/cmsis-dap.cfg", p) },
  { id: "digilent-hs3", group: "OpenOCD", label: "Digilent JTAG-HS3 (Zynq, FPGA, MCU) – OpenOCD", fields: openocdFields(), build: (p) => ocd("interface/ftdi/digilent_jtag_hs3.cfg", { ...p, transport: "jtag" }) },
  { id: "digilent-hs2", group: "OpenOCD", label: "Digilent JTAG-HS2 – OpenOCD", fields: openocdFields(), build: (p) => ocd("interface/ftdi/digilent-hs2.cfg", { ...p, transport: "jtag" }) },
  { id: "xds110", group: "OpenOCD", label: "TI XDS110 – OpenOCD", fields: openocdFields([F.transport]), build: (p) => ocd("interface/xds110.cfg", p) },
  { id: "ftdi-custom", group: "OpenOCD", label: "Altro adattatore FTDI / configurazione OpenOCD a mano", fields: [{ key: "iface", label: "File interfaccia OpenOCD", def: "interface/ftdi/olimex-arm-usb-ocd-h.cfg" }, F.transport, ...openocdFields().filter((f) => f.key !== "serial")], build: (p) => ocd(safe(need(p.iface, "interfaccia"), "interfaccia"), p) },
  { id: "jlink-gdbserver", group: "Server del produttore", label: "SEGGER J-Link GDB Server (JLinkGDBServer)", fields: [
    { key: "path", label: "Eseguibile (vuoto = JLinkGDBServerCL / JLinkGDBServer nel PATH)", def: "" },
    { key: "device", label: "Dispositivo J-Link", def: "STM32F407VG", hint: "nome come nell'elenco SEGGER" },
    { key: "iface", label: "Interfaccia", select: ["SWD", "JTAG"], def: "SWD" }, { key: "speed", label: "Velocità (kHz)", def: "4000" }, { key: "serial", label: "Numero di serie (facoltativo)", def: "" }, { key: "port", label: "Porta GDB", def: "2331" }, F.load, F.reset],
    build: (p, platform = process.platform) => {
      const dev = need(safe(p.device, "dispositivo"), "dispositivo");
      const args = ["-device", dev, "-if", p.iface === "JTAG" ? "JTAG" : "SWD", "-speed", String(num(p.speed, 4000)), "-port", String(num(p.port, 2331)), "-nogui", "-singlerun", "-noir"];
      const sn = safe(p.serial, "numero di serie"); if (sn) { if (!/^\d+$/.test(sn)) throw new Error("numero di serie non valido"); args.push("-select", "USB=" + sn); }
      return { type: "server", server: { path: safePath(p.path, "eseguibile") || (platform === "win32" ? "JLinkGDBServerCL.exe" : "JLinkGDBServer"), args, port: num(p.port, 2331), remoteKind: "remote", resetCmds: ["monitor reset", "monitor halt"], load: p.load !== false, reset: p.reset !== false } };
    } },
  { id: "stlink-gdbserver", group: "Server del produttore", label: "ST-LINK GDB server (quello di STM32CubeIDE)", fields: [
    { key: "path", label: "Eseguibile (vuoto = ST-LINK_gdbserver nel PATH)", def: "" },
    { key: "cube", label: "Cartella di STM32CubeProgrammer (bin) per -cp, richiesta dal server", def: "", hint: "…/STM32CubeProgrammer/bin" },
    { key: "iface", label: "Interfaccia", select: ["SWD", "JTAG"], def: "SWD" }, { key: "port", label: "Porta GDB", def: "61234" }, { key: "serial", label: "Numero di serie ST-Link (facoltativo)", def: "" }, F.load, F.reset],
    build: (p, platform = process.platform) => {
      const args = ["-p", String(num(p.port, 61234)), "-l", "1"];
      if (p.iface !== "JTAG") args.push("-d");
      const cp = safe(String(p.cube || "").replace(/\\/g, "/"), "cartella CubeProgrammer"); if (cp) args.push("-cp", cp);
      const sn = safe(p.serial, "numero di serie"); if (sn) { if (!/^[0-9A-Za-z]+$/.test(sn)) throw new Error("numero di serie non valido"); args.push("-i", sn); }
      return { type: "server", server: { path: safePath(p.path, "eseguibile") || (platform === "win32" ? "ST-LINK_gdbserver.exe" : "ST-LINK_gdbserver"), args, port: num(p.port, 61234), remoteKind: "remote", resetCmds: ["monitor reset"], load: p.load !== false, reset: p.reset !== false } };
    } },
  { id: "stutil", group: "Server del produttore", label: "st-util (server gdb open source per ST-Link)", fields: [{ key: "path", label: "Eseguibile (vuoto = st-util)", def: "" }, { key: "port", label: "Porta GDB", def: "4242" }, { key: "serial", label: "Numero di serie (facoltativo)", def: "" }, F.load, F.reset],
    build: (p) => { const args = ["-p", String(num(p.port, 4242))]; const sn = safe(p.serial, "numero di serie"); if (sn) { if (!/^[0-9A-Fa-f]+$/.test(sn)) throw new Error("numero di serie non valido"); args.push("--serial", sn); } return { type: "server", server: { path: safePath(p.path, "eseguibile") || "st-util", args, port: num(p.port, 4242), remoteKind: "extended-remote", resetCmds: ["monitor reset"], load: p.load !== false, reset: p.reset !== false } }; } },
  { id: "pyocd", group: "Server del produttore", label: "pyOCD gdbserver (CMSIS-DAP, ST-Link, J-Link…)", fields: [{ key: "path", label: "Eseguibile (vuoto = pyocd)", def: "" }, { key: "target", label: "Target pyOCD", def: "stm32f407vg", hint: "pyocd list --targets" }, { key: "port", label: "Porta GDB", def: "3333" }, F.speed, F.serial, F.load, F.reset],
    build: (p) => { const t = need(safe(p.target, "target"), "target"); if (!/^[\w\-.]+$/.test(t)) throw new Error("target pyOCD non valido"); const args = ["gdbserver", "-t", t, "-p", String(num(p.port, 3333))]; const sp = safe(p.speed, "velocità"); if (sp) { if (!/^\d+$/.test(sp)) throw new Error("velocità non valida"); args.push("-f", sp + "k"); } const sn = safe(p.serial, "numero di serie"); if (sn) args.push("-u", sn); return { type: "server", server: { path: safePath(p.path, "eseguibile") || "pyocd", args, port: num(p.port, 3333), remoteKind: "extended-remote", resetCmds: ["monitor reset halt"], load: p.load !== false, reset: p.reset !== false } }; } },
  { id: "bmp", group: "Remoto", label: "Black Magic Probe (porta seriale)", fields: [{ key: "device", label: "Porta seriale del GDB (es. /dev/ttyACM0 o COM5)", def: "/dev/ttyACM0" }, { key: "scan", label: "Scansione", select: ["swdp_scan", "jtag_scan"], def: "swdp_scan" }, F.load],
    build: (p) => { const d = need(p.device, "porta"); if (!HOST.test(d)) throw new Error("porta non valida"); return { type: "gdbserver", target: d, remoteKind: "extended-remote", load: p.load !== false, postConnect: `monitor ${p.scan === "jtag_scan" ? "jtag_scan" : "swdp_scan"}\nattach 1` }; } },
  { id: "mdb", group: "Microchip MDB", label: "Microchip MDB (debugger di MPLAB X: PICkit 3/4/5, ICD 3/4/5, Snap, ICE 4, simulatore)", fields: MDB_FIELDS,
    build: (p, platform = process.platform) => {
      const dev = need(safe(p.device, "dispositivo"), "dispositivo");
      if (!/^[A-Za-z0-9]{4,24}$/.test(dev)) throw new Error("dispositivo non valido (es. PIC16F877A)");
      const tool = safe(p.tool, "strumento") || "sim";
      if (!MDB_TOOLS.includes(tool)) throw new Error("strumento non valido");
      const hex = safe(p.hex, "file da programmare");
      if (hex && !/\.(hex|elf)$/i.test(hex)) throw new Error("il file da programmare deve essere .hex o .elf");
      return { type: "mdb", mdb: { path: safePath(p.path, "eseguibile") || (platform === "win32" ? "mdb.bat" : "mdb"), device: dev, tool, hex, stopAtMain: p.stopAtMain !== false } };
    } },
  { id: "eth-gdbserver", group: "Remoto", label: "gdbserver remoto via Ethernet/TCP (scheda Linux, QEMU, stub, OpenOCD altrove)", fields: [
    { key: "host", label: "Indirizzo e porta (host:porta)", def: "192.168.1.10:1234" }, { key: "kind", label: "Protocollo", select: ["remote", "extended-remote"], def: "remote" },
    { key: "load", label: "Carica (load) il programma sul target dopo la connessione (bare-metal)", check: true, def: false },
    { key: "post", label: "Comandi gdb dopo la connessione (uno per riga, es. monitor reset halt)", def: "", area: true }],
    build: (p) => { const h = need(p.host, "indirizzo"); if (!/^[A-Za-z0-9_.\-\[\]:]+:\d{1,5}$/.test(h)) throw new Error("indirizzo non valido (host:porta)"); const post = String(p.post || "").split(/\r?\n/).map((x) => x.trim()).filter((x) => x && !x.startsWith("#")).join("\n"); return { type: "gdbserver", target: h, remoteKind: p.kind === "extended-remote" ? "extended-remote" : "remote", load: !!p.load, postConnect: post }; } },
];

const byId = (id) => PROBES.find((p) => p.id === id);
const defaults = (id) => Object.fromEntries((byId(id).fields || []).map((f) => [f.key, f.def]));
/** Configurazione di debug (parziale) per il probe scelto; lancia Error se i valori non sono validi. */
function buildConfig(id, params = {}, opt = {}) {
  const pr = byId(id); if (!pr) throw new Error("probe sconosciuto");
  const p = { ...defaults(id), ...params };
  for (const f of pr.fields) if (f.check && typeof p[f.key] !== "boolean") p[f.key] = p[f.key] === "true" || p[f.key] === "on" || p[f.key] === true;
  return { ...pr.build(p, opt.platform), probe: { id, params: p } };
}
/** Probe predefinito consigliato per ciascun tipo di progetto. */
const DEFAULT_FOR_TARGET = { "cortex-m": "stlink-gdbserver", "zynqmp-a53": "digilent-hs3", "zynqmp-r5": "digilent-hs3", "zynq-a9": "digilent-hs3", "linux-aarch64": "eth-gdbserver" };
const DEFAULT_PARAMS = { "zynq-a9": { target: "target/zynq_7000.cfg" }, "zynqmp-a53": { target: "" }, "zynqmp-r5": { target: "" } };

module.exports = { PROBES, byId, defaults, buildConfig, DEFAULT_FOR_TARGET, DEFAULT_PARAMS };
