// Lettura di file XSA (Vivado) e generazione di bozze device tree. Nessuna dipendenza da Electron.
"use strict";
const { unzipSync, strFromU8 } = require("fflate");
const { XMLParser } = require("fast-xml-parser");

// Periferiche PS di Zynq UltraScale+ -> etichette in zynqmp.dtsi (Linux). Solo mappature di cui siamo sicuri.
const PS_MAP = {
  UART0: ["uart0"], UART1: ["uart1"], I2C0: ["i2c0"], I2C1: ["i2c1"], SPI0: ["spi0"], SPI1: ["spi1"],
  CAN0: ["can0"], CAN1: ["can1"], ENET0: ["gem0"], ENET1: ["gem1"], ENET2: ["gem2"], ENET3: ["gem3"],
  SD0: ["sdhci0"], SD1: ["sdhci1"], QSPI: ["qspi"], NAND: ["nand0"], GPIO0_MIO: ["gpio"], GPIO1_MIO: ["gpio"], GPIO2_MIO: ["gpio"],
  TTC0: ["ttc0"], TTC1: ["ttc1"], TTC2: ["ttc2"], TTC3: ["ttc3"], USB0: ["usb0", "dwc3_0"], USB1: ["usb1", "dwc3_1"],
  SATA: ["sata"], PCIE: ["pcie"], DISPLAYPORT: ["zynqmp_dpdma", "zynqmp_dpsub"],
};
const PS_NAMES = { SWDT0: "watchdog SWDT0", SWDT1: "watchdog SWDT1", PMU: "PMU", CSU: "CSU", DPAUX: "DisplayPort AUX", GPIO_EMIO: "GPIO EMIO", USB3_0: "USB 3.0 (0)", USB3_1: "USB 3.0 (1)" };

const GENERIC_COMPAT = { axi_gpio: "xlnx,xps-gpio-1.00.a", axi_uartlite: "xlnx,xps-uartlite-1.00.a", axi_iic: "xlnx,xps-iic-2.00.a", axi_timer: "xlnx,xps-timer-1.00.a", axi_dma: "xlnx,axi-dma-1.00.a" };

function compatibleFor(vlnv) {
  const p = (vlnv || "").split(":");
  const name = p[2] || "unknown", ver = p[3] || "";
  if (GENERIC_COMPAT[name]) return GENERIC_COMPAT[name];
  return `xlnx,${name.replace(/_/g, "-")}${ver ? "-" + ver : ""}`;
}

const arr = (v) => (v === undefined || v === null || v === "" ? [] : Array.isArray(v) ? v : [v]);
const hex = (s) => { try { return BigInt(String(s).trim()); } catch (e) { return null; } };

/** buffer: contenuto del file .xsa. Ritorna il modello. */
function parseXsa(buffer) {
  const files = unzipSync(new Uint8Array(buffer), { filter: (f) => /\.(hwh|xml|json)$/i.test(f.name) });
  const names = Object.keys(files);
  const hwhName = names.find((n) => /\.hwh$/i.test(n));
  if (!hwhName) throw new Error("nessun file .hwh nell'XSA");
  const text = (n) => strFromU8(files[n]).replace(/^\uFEFF/, "");
  const doc = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", allowBooleanAttributes: true, isArray: (n) => ["MODULE", "PARAMETER", "MEMRANGE"].includes(n) }).parse(text(hwhName));
  const root = doc.EDKSYSTEM || {};
  const si = root.SYSTEMINFO || {};
  const model = {
    system: { name: si["@_NAME"] || "", arch: si["@_ARCH"] || "", device: si["@_DEVICE"] || "", package: si["@_PACKAGE"] || "", speed: si["@_SPEEDGRADE"] || "", vivado: root["@_VIVADOVERSION"] || "", timestamp: root["@_TIMESTAMP"] || "", board: "" },
    modules: [], ps: null, pl: [], files: names, warnings: [],
  };
  const xsaXml = names.find((n) => /(^|\/)xsa\.xml$/i.test(n));
  if (xsaXml) { const m = /BoardId="([^"]*)"/.exec(text(xsaXml)); if (m) model.system.board = m[1]; }

  const mods = arr(root.MODULES && root.MODULES.MODULE);
  const ranges = [];
  for (const m of mods) {
    const params = {};
    for (const p of arr(m.PARAMETERS && m.PARAMETERS.PARAMETER)) params[p["@_NAME"]] = p["@_VALUE"];
    const info = { instance: m["@_INSTANCE"], vlnv: m["@_VLNV"] || "", type: m["@_MODTYPE"] || "", isPL: String(m["@_IS_PL"]).toUpperCase() === "TRUE", modClass: m["@_MODCLASS"] || "", params };
    model.modules.push(info);
    for (const r of arr(m.MEMORYMAP && m.MEMORYMAP.MEMRANGE)) {
      const base = hex(r["@_BASEVALUE"]), high = hex(r["@_HIGHVALUE"]);
      if (base !== null && high !== null) ranges.push({ instance: r["@_INSTANCE"], base, high });
    }
  }
  // Processing system
  const psMod = model.modules.find((m) => /^zynq_ultra_ps_e/.test(m.type)) || model.modules.find((m) => Object.keys(m.params).some((k) => /^PSU__/.test(k)));
  if (psMod) {
    const enabled = [];
    for (const [k, v] of Object.entries(psMod.params)) {
      const m = /^PSU__([A-Z0-9_]+?)__PERIPHERAL__ENABLE$/.exec(k);
      if (m && String(v) === "1") enabled.push({ id: m[1], labels: PS_MAP[m[1]] || [], name: PS_NAMES[m[1]] || m[1], io: /^<.*>$/.test(psMod.params[`PSU__${m[1]}__PERIPHERAL__IO`] || "") ? "" : psMod.params[`PSU__${m[1]}__PERIPHERAL__IO`] || "" });
    }
    model.ps = { instance: psMod.instance, vlnv: psMod.vlnv, enabled };
  } else model.warnings.push("Processing system non riconosciuto (supportato: Zynq UltraScale+)");
  // IP nella PL
  const seen = new Set();
  for (const r of ranges.sort((a, b) => (a.base < b.base ? -1 : a.base > b.base ? 1 : 0))) {
    const mod = model.modules.find((x) => x.instance === r.instance);
    if (!mod || (psMod && mod === psMod) || seen.has(r.instance + r.base)) continue;
    seen.add(r.instance + r.base);
    model.pl.push({ instance: r.instance, vlnv: mod.vlnv, base: r.base, size: r.high - r.base + 1n, compatible: compatibleFor(mod.vlnv) });
  }
  for (const m of model.modules) if (m.isPL && !model.pl.some((p) => p.instance === m.instance)) model.warnings.push(`IP ${m.instance} nella PL senza indirizzo (non mappato in memoria)`);
  return model;
}

const h = (n) => "0x" + n.toString(16);
const cells = (n) => `0x${(n >> 32n).toString(16)} 0x${(n & 0xffffffffn).toString(16)}`;

/** Ritorna {board, pl, combined}: bozza di DTS per Linux (da usare con zynqmp.dtsi) e dtsi della PL. */
function generateDts(model, sourceName = "design.xsa") {
  const s = model.system;
  const head = `/* Generato da CannIDE da ${sourceName}\n * Dispositivo: ${s.device || "?"} (${s.arch || "?"})${s.board ? ", board " + s.board : ""}, Vivado ${s.vivado || "?"}\n * BOZZA: abilita le periferiche PS presenti nell'XSA e descrive gli IP della PL.\n * Per il device tree di sistema completo usa SDTGen/Lopper di AMD. */\n`;
  let board = `/dts-v1/;\n${head}\n#include "zynqmp.dtsi"\n#include "zynqmp-clk-ccf.dtsi"\n\n`;
  const done = new Set();
  const notes = [];
  for (const p of model.ps ? model.ps.enabled : []) {
    if (!p.labels.length) { if (!/^(PMU|CSU|GPIO_EMIO|DPAUX|USB3_\d|SWDT\d)$/.test(p.id)) notes.push(p.name); continue; }
    for (const l of p.labels) {
      if (done.has(l)) continue;
      done.add(l);
      board += `&${l} {\n\tstatus = "okay";${p.io && p.labels[0] === l ? `\n\t/* XSA: ${p.io} */` : ""}\n};\n\n`;
    }
  }
  if (notes.length) board += `/* Periferiche abilitate nell'XSA senza mappatura automatica: ${notes.join(", ")} */\n`;
  let pl = `/dts-v1/;\n${head}\n/ {\n\tamba_pl: amba_pl {\n\t\t#address-cells = <2>;\n\t\t#size-cells = <2>;\n\t\tcompatible = "simple-bus";\n\t\tranges;\n`;
  if (!model.pl.length) pl += `\n\t\t/* nessun IP con indirizzo nella PL */\n`;
  for (const b of model.pl) pl += `\n\t\t${b.instance}: ${b.instance}@${b.base.toString(16)} {\n\t\t\tcompatible = "${b.compatible}";\n\t\t\treg = <${cells(b.base)} ${cells(b.size)}>;\n\t\t};\n`;
  pl += `\t};\n};\n`;
  return { board, pl, combined: board.trimEnd() + "\n\n/* ---- PL ---- */\n" + pl.replace(/\/dts-v1\/;\n/, "") };
}

module.exports = { parseXsa, generateDts, compatibleFor, PS_MAP, h };
