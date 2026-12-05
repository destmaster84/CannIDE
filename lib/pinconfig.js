// Configuratore dei pin GPIO STM32: genera src/board_pins.h (solo registri, senza HAL) da una tabella di pin.
"use strict";
const startup = require("./startup");

const MODES = ["input", "output", "af", "analog"];
const PULLS = ["none", "up", "down"];
const SPEEDS = ["low", "medium", "high", "veryhigh"];
const ID_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const hex = (n) => "0x" + (n >>> 0).toString(16).toUpperCase() + "UL";

function gpioOf(family) { return startup.GPIO[family] || startup.GPIO[String(family).replace(/\d$/, "")] || null; }

/** Controlla la tabella; ritorna elenco di errori leggibili (vuoto = ok). */
function validate(pins, family) {
  const err = [], seen = new Set(), labels = new Set();
  const g = gpioOf(family);
  if (!g) err.push(`Famiglia ${family} non supportata dal configuratore`);
  pins.forEach((p, i) => {
    const id = `${p.port}${p.pin}`;
    if (!/^[A-K]$/.test(p.port || "") || !(p.pin >= 0 && p.pin <= 15)) err.push(`Riga ${i + 1}: pin non valido`);
    if (seen.has(id)) err.push(`Pin P${id} definito due volte`); seen.add(id);
    if (!MODES.includes(p.mode)) err.push(`P${id}: modo non valido`);
    if (p.mode === "af" && !(g && g.legacy) && !(p.af >= 0 && p.af <= 15)) err.push(`P${id}: funzione alternativa (AF) da 0 a 15`);
    if (p.label) { if (!ID_RE.test(p.label)) err.push(`P${id}: etichetta «${p.label}» non valida come nome C`); else if (labels.has(p.label.toUpperCase())) err.push(`Etichetta «${p.label}» duplicata`); labels.add((p.label || "").toUpperCase()); }
  });
  return err;
}

/** Ritorna {header} per la famiglia. pins: [{port,pin,mode,otype:"pp"|"od",pull,speed,af,initial:0|1,label}] */
function generate({ family, mcu = "", pins }) {
  const errs = validate(pins, family);
  if (errs.length) throw new Error(errs.join("; "));
  const g = gpioOf(family);
  const ports = [...new Set(pins.map((p) => p.port))].sort();
  const L = [];
  L.push(`/* Generato da CannIDE${mcu ? " per " + mcu : ""}: configurazione dei pin GPIO (registri, senza HAL).`);
  L.push(` * Includi questo file in main.c e chiama board_pins_init() prima di usare i pin. Non modificarlo a mano: riapri «Configuratore pin». */`);
  L.push("#ifndef BOARD_PINS_H", "#define BOARD_PINS_H", "#include <stdint.h>", "", "#ifndef BOARD_REG", "#define BOARD_REG(a) (*(volatile uint32_t *)(a))", "#endif", "");
  const base = (port) => g.base + (port.charCodeAt(0) - 65) * 0x400;
  const odr = g.legacy ? 0x0C : 0x14, bsrr = g.legacy ? 0x10 : 0x18;
  for (const p of pins) if (p.label) {
    const n = p.label.toUpperCase(), b = hex(base(p.port));
    L.push(`#define ${n}_SET()    (BOARD_REG(${b} + ${hex(bsrr)}) = 1UL << ${p.pin})`);
    L.push(`#define ${n}_CLR()    (BOARD_REG(${b} + ${hex(bsrr)}) = 1UL << (${p.pin} + 16))`);
    L.push(`#define ${n}_TOGGLE() (BOARD_REG(${b} + ${hex(odr)}) ^= 1UL << ${p.pin})`);
    L.push(`#define ${n}_READ()   ((BOARD_REG(${b} + ${hex(g.legacy ? 0x08 : 0x10)}) >> ${p.pin}) & 1UL)`);
  }
  L.push("", "static inline void board_pins_init(void)", "{");
  for (const port of ports) { const bit = g.bit0 + (port.charCodeAt(0) - 65); L.push(`    BOARD_REG(${hex(g.rcc)}) |= 1UL << ${bit};  /* clock GPIO${port} */`); }
  L.push(`    (void)BOARD_REG(${hex(g.rcc)}); /* lettura di conferma: il clock deve essere attivo prima di toccare i GPIO */`);
  for (const port of ports) {
    const ps = pins.filter((p) => p.port === port), B = base(port);
    L.push(`    { /* GPIO${port} */`);
    const outs = ps.filter((p) => p.mode === "output" && p.initial !== undefined);
    for (const p of outs) L.push(`        BOARD_REG(${hex(B + bsrr)}) = 1UL << ${p.initial ? p.pin : p.pin + 16};`);
    if (g.legacy) {
      for (const half of [0, 1]) {
        const hp = ps.filter((p) => (p.pin < 8 ? 0 : 1) === half); if (!hp.length) continue;
        let mask = 0, val = 0;
        for (const p of hp) {
          const sh = (p.pin % 8) * 4; mask |= 0xF << sh;
          const sp = { low: 2, medium: 1, high: 3, veryhigh: 3 }[p.speed || "low"];
          let nib;
          if (p.mode === "analog") nib = 0x0;
          else if (p.mode === "input") nib = p.pull && p.pull !== "none" ? 0x8 : 0x4;
          else if (p.mode === "output") nib = ((p.otype === "od" ? 1 : 0) << 2) | sp;
          else nib = (0x2 << 2) | sp | ((p.otype === "od" ? 1 : 0) << 2);
          val |= nib << sh;
        }
        const reg = hex(B + (half ? 4 : 0));
        L.push(`        BOARD_REG(${reg}) = (BOARD_REG(${reg}) & ~${hex(mask)}) | ${hex(val)};`);
        for (const p of hp.filter((q) => q.mode === "input" && q.pull && q.pull !== "none")) L.push(`        BOARD_REG(${hex(B + odr)}) ${p.pull === "up" ? "|=" : "&= ~"}(1UL << ${p.pin}); /* pull-${p.pull} P${port}${p.pin} */`);
      }
    } else {
      const m = { MODER: [0x00, 0, 0], OTYPER: [0x04, 0, 0], OSPEEDR: [0x08, 0, 0], PUPDR: [0x0C, 0, 0], AFRL: [0x20, 0, 0], AFRH: [0x24, 0, 0] };
      for (const p of ps) {
        const sh2 = p.pin * 2;
        m.MODER[1] |= 3 << sh2; m.MODER[2] |= ({ input: 0, output: 1, af: 2, analog: 3 }[p.mode] << sh2) >>> 0;
        if (p.mode === "output" || p.mode === "af") {
          m.OTYPER[1] |= 1 << p.pin; if (p.otype === "od") m.OTYPER[2] |= 1 << p.pin;
          m.OSPEEDR[1] |= 3 << sh2; m.OSPEEDR[2] |= SPEEDS.indexOf(p.speed || "low") << sh2;
        }
        if (p.mode !== "analog") { m.PUPDR[1] |= 3 << sh2; m.PUPDR[2] |= PULLS.indexOf(p.pull || "none") << sh2; }
        if (p.mode === "af") { const k = p.pin < 8 ? "AFRL" : "AFRH", sh = (p.pin % 8) * 4; m[k][1] |= 0xF << sh; m[k][2] |= p.af << sh; }
      }
      // AFR e livelli prima di MODER: il pin non produce impulsi spuri quando passa a uscita/AF
      for (const k of ["AFRL", "AFRH", "OTYPER", "OSPEEDR", "PUPDR", "MODER"]) {
        const [off, mask, val] = m[k]; if (!mask) continue;
        const reg = hex(B + off);
        L.push(`        BOARD_REG(${reg}) = (BOARD_REG(${reg}) & ~${hex(mask)}) | ${hex(val)}; /* ${k} */`);
      }
    }
    L.push("    }");
  }
  L.push("}", "", "#endif /* BOARD_PINS_H */", "");
  return { header: L.join("\n") };
}

/** Rilegge la tabella da un header generato (commento in coda: salviamo il JSON per riaprirlo nel dialogo). */
function embed(header, pins) { return header.replace("#endif /* BOARD_PINS_H */", `/* cannide-pins: ${JSON.stringify(pins)} */\n#endif /* BOARD_PINS_H */`); }
function extract(text) { const m = /\/\* cannide-pins: (\[.*\]) \*\//.exec(String(text)); try { return m ? JSON.parse(m[1]) : null; } catch (e) { return null; } }

module.exports = { generate, validate, embed, extract, gpioOf, MODES, PULLS, SPEEDS };
