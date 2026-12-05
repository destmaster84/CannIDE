// Calcolatore del clock per STM32F4 (PLL principale): trova M/N/P/Q e genera src/board_clock.h (solo registri).
"use strict";

// SYSCLK massimo, intervallo VCO e overdrive per sottofamiglia (VDD 2,7-3,6 V). Fonte: reference manual RM0368/RM0383/RM0090/RM0390.
const F4 = [
  [/^STM32F401/, { max: 84, vcoMin: 192, od: false, apb1: 42, apb2: 84 }],
  [/^STM32F41[01]|^STM32F412|^STM32F413|^STM32F423/, { max: 100, vcoMin: 100, od: false, apb1: 50, apb2: 100 }],
  [/^STM32F40[57]|^STM32F41[57]/, { max: 168, vcoMin: 100, od: false, apb1: 42, apb2: 84 }],
  [/^STM32F42[79]|^STM32F43[79]|^STM32F446|^STM32F469|^STM32F479/, { max: 180, vcoMin: 100, od: true, apb1: 45, apb2: 90 }],
];
// STM32F1 (non connectivity line): PLL = ingresso x moltiplicatore 2..16. SYSCLK massimo per sottofamiglia.
const F1 = [[/^STM32F100/, { max: 24 }], [/^STM32F101/, { max: 36 }], [/^STM32F102/, { max: 48 }], [/^STM32F103/, { max: 72 }]];
const limitsFor = (mcu) => {
  const m = String(mcu || "").toUpperCase();
  const e = F4.find(([re]) => re.test(m)); if (e) return { ...e[1], family: "F4" };
  const f = F1.find(([re]) => re.test(m)); return f ? { ...f[1], family: "F1" } : null;
};
const APB = { 1: 0, 2: 4, 4: 5, 8: 6, 16: 7 };

/** {mcu, source:"hse"|"hsi", hseHz, targetHz, usb:true} -> parametri PLL e prescaler, oppure {error}. */
function solveF1({ mcu, lim, source, hseHz, targetHz }) {
  const inHz = source === "hse" ? hseHz : 8e6;
  if (source === "hse" && !(inHz >= 4e6 && inHz <= 16e6)) return { error: "Frequenza dell'ingresso fuori intervallo" };
  const target = Number(targetHz);
  if (target > lim.max * 1e6) return { error: `Massimo per ${mcu}: ${lim.max} MHz` };
  let best = null;
  // HSI/2 = 4 MHz; HSE puo' essere diviso per 2 (PLLXTPRE)
  for (const pre of source === "hse" ? [1, 2] : [1]) {
    const base = source === "hse" ? inHz / pre : 4e6;
    for (let mul = 2; mul <= 16; mul++) {
      const sys = base * mul; if (sys > lim.max * 1e6) continue;
      const err = Math.abs(sys - target);
      if (!best || err < best.err - 1e-6 || (Math.abs(err - best.err) < 1e-6 && pre < best.pre)) best = { pre, mul, sys, err };
    }
  }
  if (!best) return { error: "Nessuna combinazione PLL valida" };
  const hclk = best.sys;
  let a1 = 1; while (hclk / a1 > 36e6 && a1 < 16) a1 *= 2;
  const usbDiv = Math.abs(best.sys / 1.5 - 48e6) < 1 ? 1.5 : Math.abs(best.sys - 48e6) < 1 ? 1 : 0;
  return { family: "F1", source, hseHz: source === "hse" ? hseHz : 0, pre: best.pre, mul: best.mul, sysclk: best.sys, hclk, vco: best.sys, apb1Div: a1, apb2Div: 1, apb1: hclk / a1, apb2: hclk, usbDiv, usbHz: usbDiv ? best.sys / usbDiv : 0, usbOk: !!usbDiv, ws: best.sys > 48e6 ? 2 : best.sys > 24e6 ? 1 : 0, od: false };
}

function solve({ mcu, source = "hsi", hseHz = 8e6, targetHz, usb = true }) {
  const lim = limitsFor(mcu);
  if (!lim) return { error: "Famiglia non supportata: il calcolatore copre STM32F1 (F100/F101/F102/F103) e STM32F401/F41x/F405/F407/F42x/F43x/F446/F469" };
  if (lim.family === "F1") return solveF1({ mcu, lim, source, hseHz, targetHz });
  const inHz = source === "hse" ? hseHz : 16e6;
  if (!(inHz >= 1e6 && inHz <= 50e6)) return { error: "Frequenza dell'ingresso fuori intervallo" };
  const target = Number(targetHz);
  if (!(target >= 12.5e6)) return { error: "Frequenza richiesta troppo bassa per il PLL (minimo 12,5 MHz)" };
  if (target > lim.max * 1e6) return { error: `Massimo per ${mcu}: ${lim.max} MHz` };
  let best = null;
  for (let M = 2; M <= 63; M++) {
    const vin = inHz / M; if (vin < 1e6 || vin > 2e6) continue;
    for (const P of [2, 4, 6, 8]) for (let N = 50; N <= 432; N++) {
      const vco = vin * N; if (vco < lim.vcoMin * 1e6 || vco > 432e6) continue;
      const sys = vco / P; if (sys > lim.max * 1e6) continue;
      let Q = 0, qerr = 1e9;
      for (let q = 2; q <= 15; q++) { const f = vco / q; if (f <= 48e6 && 48e6 - f < qerr) { qerr = 48e6 - f; Q = q; } }
      const err = Math.abs(sys - target);
      const cand = { M, N, P, Q, vco, sys, err, qerr, vin };
      const better = !best || err < best.err - 1e-6 || (Math.abs(err - best.err) < 1e-6 && ((usb && qerr < best.qerr - 1e-6) || ((!usb || qerr === best.qerr) && vin > best.vin + 1e-6)));
      if (better) best = cand;
    }
  }
  if (!best) return { error: "Nessuna combinazione PLL valida" };
  const hclk = best.sys;
  let a1 = 1; while (hclk / a1 > lim.apb1 * 1e6 && a1 < 16) a1 *= 2;
  let a2 = 1; while (hclk / a2 > lim.apb2 * 1e6 && a2 < 16) a2 *= 2;
  const ws = Math.max(0, Math.ceil(hclk / 30e6) - 1);
  return { family: "F4", source, hseHz: source === "hse" ? hseHz : 0, M: best.M, N: best.N, P: best.P, Q: best.Q, sysclk: best.sys, hclk, vco: best.vco, apb1Div: a1, apb2Div: a2, apb1: hclk / a1, apb2: hclk / a2, usbHz: best.vco / best.Q, usbOk: Math.abs(best.vco / best.Q - 48e6) < 1, ws, od: lim.od && best.sys > 168e6 };
}

const hexs = (n) => "0x" + (n >>> 0).toString(16).toUpperCase() + "UL";
/** Genera l'header. bypass: HSE da ST-LINK (Nucleo, onda quadra) invece del cristallo. */
function generateF1(p, { mcu = "" } = {}) {
  const hse = p.source === "hse";
  const cfgr = (hse ? (1 << 16) | (p.pre === 2 ? 1 << 17 : 0) : 0) | ((p.mul - 2) << 18) | (p.apb1Div === 1 ? 0 : APB[p.apb1Div] << 8) | (p.usbDiv === 1 ? 1 << 22 : 0);
  const L = [];
  L.push(`/* Generato da CannIDE${mcu ? " per " + mcu : ""}: clock di sistema a ${p.sysclk / 1e6} MHz (${hse ? "HSE " + p.hseHz / 1e6 + " MHz" + (p.pre === 2 ? " /2" : "") : "HSI/2 = 4 MHz"} x ${p.mul} con PLL).`);
  L.push(` * HCLK ${p.hclk / 1e6} MHz, APB1 ${p.apb1 / 1e6} MHz, APB2 ${p.apb2 / 1e6} MHz, ${p.ws} wait state flash${p.usbOk ? ", USB 48 MHz (prescaler " + (p.usbDiv === 1.5 ? "/1,5" : "/1") + ")" : ", USB non a 48 MHz"}.`);
  L.push(` * Chiama board_clock_init() come prima cosa in main(); ritorna 1 se il PLL e' agganciato, 0 se e' scaduto un timeout. */`);
  L.push("#ifndef BOARD_CLOCK_H", "#define BOARD_CLOCK_H", "#include <stdint.h>", "", "#ifndef BOARD_REG", "#define BOARD_REG(a) (*(volatile uint32_t *)(a))", "#endif", "",
    `#define BOARD_SYSCLK_HZ ${Math.round(p.sysclk)}UL`, `#define BOARD_HCLK_HZ   ${Math.round(p.hclk)}UL`, `#define BOARD_APB1_HZ   ${Math.round(p.apb1)}UL`, `#define BOARD_APB2_HZ   ${Math.round(p.apb2)}UL`, "",
    "#define BOARD_RCC_CR    0x40021000UL", "#define BOARD_RCC_CFGR  0x40021004UL", "#define BOARD_FLASH_ACR 0x40022000UL", "",
    "static inline int board_clock_init(void)", "{", "    uint32_t t;");
  if (hse) L.push("    BOARD_REG(BOARD_RCC_CR) |= (1UL << 16);          /* HSEON */", "    for (t = 0; !(BOARD_REG(BOARD_RCC_CR) & (1UL << 17)); ) { if (++t > 100000UL) return 0; } /* HSERDY */");
  L.push(`    BOARD_REG(BOARD_FLASH_ACR) = ${p.ws}UL | (1UL << 4);                 /* wait state + prefetch */`,
    `    BOARD_REG(BOARD_RCC_CFGR) = (BOARD_REG(BOARD_RCC_CFGR) & ~0x7F0700UL) | ${hexs(cfgr)}; /* sorgente PLL, moltiplicatore x${p.mul}, APB1 /${p.apb1Div}, APB2 /1 */`,
    "    BOARD_REG(BOARD_RCC_CR) |= (1UL << 24);          /* PLLON */", "    for (t = 0; !(BOARD_REG(BOARD_RCC_CR) & (1UL << 25)); ) { if (++t > 100000UL) return 0; } /* PLLRDY */",
    "    BOARD_REG(BOARD_RCC_CFGR) = (BOARD_REG(BOARD_RCC_CFGR) & ~3UL) | 2UL;      /* SW = PLL */",
    "    for (t = 0; (BOARD_REG(BOARD_RCC_CFGR) & 0xCUL) != 0x8UL; ) { if (++t > 100000UL) return 0; } /* SWS = PLL */",
    "    return 1;", "}", "", "#endif /* BOARD_CLOCK_H */", "");
  return { header: L.join("\n") };
}

function generate(p, { bypass = false, mcu = "" } = {}) {
  if (!p || p.error) throw new Error((p && p.error) || "parametri mancanti");
  if (p.family === "F1") return generateF1(p, { mcu });
  const hse = p.source === "hse";
  const pllcfgr = (p.M | (p.N << 6) | (((p.P / 2) - 1) << 16) | (hse ? 1 << 22 : 0) | (p.Q << 24)) >>> 0;
  const cfgr = (APB[p.apb1Div] << 10) | (APB[p.apb2Div] << 13);
  const L = [];
  L.push(`/* Generato da CannIDE${mcu ? " per " + mcu : ""}: clock di sistema a ${(p.sysclk / 1e6).toString()} MHz (${hse ? "HSE " + p.hseHz / 1e6 + " MHz" + (bypass ? " in bypass" : "") : "HSI 16 MHz"} -> PLL M=${p.M} N=${p.N} P=${p.P} Q=${p.Q}).`);
  L.push(` * VCO ${(p.vco / 1e6).toString()} MHz, HCLK ${p.hclk / 1e6} MHz, APB1 ${p.apb1 / 1e6} MHz, APB2 ${p.apb2 / 1e6} MHz, ${p.ws} wait state flash, USB ${(p.usbHz / 1e6).toFixed(3)} MHz${p.usbOk ? "" : " (NON 48 MHz)"}.`);
  L.push(` * Chiama board_clock_init() come prima cosa in main(); ritorna 1 se il PLL e' agganciato, 0 se e' scaduto un timeout (si resta sul clock di reset). */`);
  L.push("#ifndef BOARD_CLOCK_H", "#define BOARD_CLOCK_H", "#include <stdint.h>", "", "#ifndef BOARD_REG", "#define BOARD_REG(a) (*(volatile uint32_t *)(a))", "#endif", "",
    `#define BOARD_SYSCLK_HZ ${Math.round(p.sysclk)}UL`, `#define BOARD_HCLK_HZ   ${Math.round(p.hclk)}UL`, `#define BOARD_APB1_HZ   ${Math.round(p.apb1)}UL`, `#define BOARD_APB2_HZ   ${Math.round(p.apb2)}UL`, "",
    "#define BOARD_RCC_CR      0x40023800UL", "#define BOARD_RCC_PLLCFGR 0x40023804UL", "#define BOARD_RCC_CFGR    0x40023808UL", "#define BOARD_FLASH_ACR   0x40023C00UL", "",
    "static inline int board_clock_init(void)", "{", "    uint32_t t;");
  if (hse) L.push(`    BOARD_REG(BOARD_RCC_CR) |= (1UL << 16)${bypass ? " | (1UL << 18)" : ""};  /* HSEON${bypass ? " + HSEBYP" : ""} */`, "    for (t = 0; !(BOARD_REG(BOARD_RCC_CR) & (1UL << 17)); ) { if (++t > 100000UL) return 0; } /* HSERDY */");
  L.push(`    BOARD_REG(BOARD_RCC_PLLCFGR) = ${hexs(pllcfgr)}; /* M=${p.M} N=${p.N} P=${p.P} Q=${p.Q}${hse ? " sorgente HSE" : " sorgente HSI"} */`);
  if (p.od) L.push("    BOARD_REG(0x40023840UL) |= (1UL << 28);          /* PWREN */", "    BOARD_REG(0x40007000UL) |= (3UL << 14);          /* VOS scala 1 */");
  L.push("    BOARD_REG(BOARD_RCC_CR) |= (1UL << 24);          /* PLLON */", "    for (t = 0; !(BOARD_REG(BOARD_RCC_CR) & (1UL << 25)); ) { if (++t > 100000UL) return 0; } /* PLLRDY */");
  if (p.od) L.push("    BOARD_REG(0x40007000UL) |= (1UL << 16);          /* ODEN */", "    for (t = 0; !(BOARD_REG(0x40007004UL) & (1UL << 16)); ) { if (++t > 100000UL) return 0; } /* ODRDY */", "    BOARD_REG(0x40007000UL) |= (1UL << 17);          /* ODSWEN */", "    for (t = 0; !(BOARD_REG(0x40007004UL) & (1UL << 17)); ) { if (++t > 100000UL) return 0; } /* ODSWRDY */");
  L.push(`    BOARD_REG(BOARD_FLASH_ACR) = ${p.ws}UL | (1UL << 8) | (1UL << 9) | (1UL << 10); /* wait state + prefetch + cache */`,
    `    BOARD_REG(BOARD_RCC_CFGR) = (BOARD_REG(BOARD_RCC_CFGR) & ~0xFFF0UL) | ${hexs(cfgr)}; /* HPRE /1, APB1 /${p.apb1Div}, APB2 /${p.apb2Div} */`,
    "    BOARD_REG(BOARD_RCC_CFGR) = (BOARD_REG(BOARD_RCC_CFGR) & ~3UL) | 2UL;      /* SW = PLL */",
    "    for (t = 0; (BOARD_REG(BOARD_RCC_CFGR) & 0xCUL) != 0x8UL; ) { if (++t > 100000UL) return 0; } /* SWS = PLL */",
    "    return 1;", "}", "", "#endif /* BOARD_CLOCK_H */", "");
  return { header: L.join("\n") };
}
const embed = (h, cfg) => h.replace("#endif /* BOARD_CLOCK_H */", `/* cannide-clock: ${JSON.stringify(cfg)} */\n#endif /* BOARD_CLOCK_H */`);
const extract = (t) => { const m = /\/\* cannide-clock: (\{.*\}) \*\//.exec(String(t)); try { return m ? JSON.parse(m[1]) : null; } catch (e) { return null; } };

module.exports = { solve, generate, embed, extract, limitsFor };
