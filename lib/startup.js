// Generatore di startup (tabella dei vettori + Reset_Handler) per i Cortex-M, e template "blink". Logica pura.
// La tabella dei vettori per MCU viene da lib/data/stm32-vectors.json (file startup ufficiali ST, vedi scripts/gen-stm32-vectors.js).
"use strict";

let VEC = null;
function vectors() {
  if (!VEC) { try { VEC = require("./data/stm32-vectors.json"); } catch (e) { VEC = { devices: {}, tables: {} }; } }
  return VEC;
}

const IRQ_RE = /^[A-Za-z][A-Za-z0-9_]*$/;
/** Tabella IRQ (array di nomi o null per slot vuoto) per un MCU del catalogo, oppure null se non nota. */
function irqTable(mcu) {
  const v = vectors();
  const d = v.devices[String(mcu || "").toUpperCase()];
  const t = d && v.tables[d.table];
  if (!t) return null;
  for (const n of t) if (n !== null && !IRQ_RE.test(n)) throw new Error("nome IRQ non valido nei dati: " + n);
  return t;
}

const SYS = [
  ["NMI_Handler", 2], ["HardFault_Handler", 3], ["MemManage_Handler", 4], ["BusFault_Handler", 5], ["UsageFault_Handler", 6],
  ["SVC_Handler", 11], ["DebugMon_Handler", 12], ["PendSV_Handler", 14], ["SysTick_Handler", 15],
];

/** core: chiave di CORES (cortex-m0, m0plus, m3, m4, m7, m7-sp, m33); irq: array da irqTable() o null. */
function startupC({ core = "cortex-m4", irq = null, mcu = "" } = {}) {
  const m0 = core === "cortex-m0" || core === "cortex-m0plus";
  const hasVtor = !m0 || core === "cortex-m0plus";
  const isM3 = core === "cortex-m3";
  const names = [...new Set((irq || []).filter(Boolean))];
  const slots = ["(isr_t)&_estack", "Reset_Handler"];
  for (let i = 2; i < 16; i++) { const s = SYS.find((x) => x[1] === i); slots.push(s ? s[0] : "0"); }
  (irq || []).forEach((n) => slots.push(n ? n + "_IRQHandler" : "0"));
  const rows = [];
  for (let i = 0; i < slots.length; i += 4) rows.push("    " + slots.slice(i, i + 4).join(", ") + ",");
  const weak = [...SYS.map((s) => s[0]), ...names.map((n) => n + "_IRQHandler")]
    .map((n) => `void ${n}(void)`.padEnd(40) + ' __attribute__((weak, alias("Default_Handler")));').join("\n");
  // I Cortex-M0 (non M0+) non hanno VTOR/FPU; l'FPU si abilita solo se il compilatore la usa (__ARM_FP).
  return `/* Generato da CannIDE${mcu ? " per " + mcu : ""}: tabella dei vettori, Reset_Handler e costruttori C++.
 * I gestori IRQ sono simboli deboli: definisci una funzione con lo stesso nome (es. USART2_IRQHandler) per sostituirli.
 * SystemInit() e' debole: definiscila per configurare clock/PLL prima di main(). */
#include <stdint.h>

extern uint32_t _sidata, _sdata, _edata, _sbss, _ebss, _estack;
extern void (*__preinit_array_start[])(void), (*__preinit_array_end[])(void);
extern void (*__init_array_start[])(void), (*__init_array_end[])(void);
int main(void);

typedef void (*isr_t)(void);

void Default_Handler(void) { for (;;) { } }
void Reset_Handler(void);
${weak}

__attribute__((weak)) void SystemInit(void) { }
__attribute__((weak)) void *__dso_handle = 0;

__attribute__((section(".isr_vector"), used))
const isr_t vectors[${slots.length}] = {
${rows.join("\n")}
};

void Reset_Handler(void)
{
#if defined(__ARM_FP)
    /* Abilita CP10/CP11 (FPU): senza questo la prima istruzione in virgola mobile genera UsageFault (NOCP). */
    *(volatile uint32_t *)0xE000ED88UL |= (0xFUL << 20);
    __asm volatile ("dsb\\n\\tisb" ::: "memory");
#endif
${hasVtor ? "    *(volatile uint32_t *)0xE000ED08UL = (uint32_t)vectors; /* VTOR: la tabella e' quella di questo firmware */\n" : ""}${isM3 ? "    *(volatile uint32_t *)0xE000ED14UL |= (1UL << 9);       /* STKALIGN: stack a 8 byte, richiesto dall'AAPCS */\n" : ""}    uint32_t *src = &_sidata;
    uint32_t *dst = &_sdata;
    while (dst < &_edata) { *dst++ = *src++; }
    for (dst = &_sbss; dst < &_ebss; ) { *dst++ = 0; }
    SystemInit();
    for (void (**f)(void) = __preinit_array_start; f < __preinit_array_end; f++) (*f)();
    for (void (**f)(void) = __init_array_start; f < __init_array_end; f++) (*f)();
    main();
    for (;;) { }
}
`;
}

// ---- template blink (senza HAL: solo registri) ----
// Per ogni famiglia: base GPIOA, passo tra le porte, registro RCC di abilitazione del clock GPIO e bit della porta A.
// Indirizzi controllati sulle SVD ufficiali ST (vedi test/startup.test.js).
const GPIO = {
  F2: { base: 0x40020000, rcc: 0x40023830, bit0: 0 }, F4: { base: 0x40020000, rcc: 0x40023830, bit0: 0 }, F7: { base: 0x40020000, rcc: 0x40023830, bit0: 0 },
  F0: { base: 0x48000000, rcc: 0x40021014, bit0: 17 }, F3: { base: 0x48000000, rcc: 0x40021014, bit0: 17 },
  G0: { base: 0x50000000, rcc: 0x40021034, bit0: 0 }, C0: { base: 0x50000000, rcc: 0x40021034, bit0: 0 }, L0: { base: 0x50000000, rcc: 0x4002102C, bit0: 0 },
  G4: { base: 0x48000000, rcc: 0x4002104C, bit0: 0 }, L4: { base: 0x48000000, rcc: 0x4002104C, bit0: 0 },
  H7: { base: 0x58020000, rcc: 0x580244E0, bit0: 0 },
  L1: { base: 0x40020000, rcc: 0x4002381C, bit0: 0 },
  // TrustZone (L5, U5, H5): indirizzi non sicuri, validi dopo il reset con TZEN = 0
  L5: { base: 0x42020000, rcc: 0x4002104C, bit0: 0 }, U5: { base: 0x42020000, rcc: 0x46020C8C, bit0: 0 }, H5: { base: 0x42020000, rcc: 0x44020C8C, bit0: 0 },
  WB: { base: 0x48000000, rcc: 0x5800004C, bit0: 0 }, WL: { base: 0x48000000, rcc: 0x5800004C, bit0: 0 },
  // F1: GPIO "vecchio stile" (CRL/CRH al posto di MODER, ODR a 0x0C), clock su APB2ENR bit 2
  F1: { base: 0x40010800, rcc: 0x40021018, bit0: 2, legacy: true },
};
const LED_DEFAULT = { STM32H743ZI: ["B", 0], STM32F407VG: ["D", 12], STM32L432KC: ["B", 3], STM32F103C8: ["C", 13], STM32F103RB: ["A", 5], STM32H563ZI: ["B", 0], STM32U575ZI: ["C", 7], STM32L552ZE: ["C", 7] };

/** Ritorna il sorgente di main.c con blink, oppure null se la famiglia non e' supportata dal template. */
function blinkMain(mcu, family) {
  const g = GPIO[family] || GPIO[String(family).replace(/\d$/, "")];
  if (!g) return null;
  const [port, pin] = LED_DEFAULT[String(mcu).toUpperCase()] || ["A", 5];
  return `/* Blink senza HAL: configura direttamente RCC e GPIO.
 * Cambia LED_PORT/LED_PIN con il pin del tuo LED (default: LED utente della scheda Nucleo/Discovery piu' comune).
 * Il ritardo e' un ciclo a conteggio: la frequenza reale dipende dal clock di reset di ${mcu || family}. */
#include <stdint.h>

#define LED_PORT '${port}' /* lettera della porta */
#define LED_PIN  ${pin}

#define GPIOA_BASE 0x${g.base.toString(16).toUpperCase()}UL
#define GPIO_STRIDE 0x400UL
#define RCC_GPIO_EN (*(volatile uint32_t *)0x${g.rcc.toString(16).toUpperCase()}UL)
#define RCC_GPIO_EN_BIT0 ${g.bit0}

${g.legacy ? `#define GPIO_CR(p)  (*(volatile uint32_t *)(GPIOA_BASE + (p) * GPIO_STRIDE + ((LED_PIN) < 8 ? 0x00UL : 0x04UL))) /* CRL / CRH */
#define GPIO_ODR(p) (*(volatile uint32_t *)(GPIOA_BASE + (p) * GPIO_STRIDE + 0x0CUL))` : `#define GPIO_MODER(p) (*(volatile uint32_t *)(GPIOA_BASE + (p) * GPIO_STRIDE + 0x00UL))
#define GPIO_ODR(p)   (*(volatile uint32_t *)(GPIOA_BASE + (p) * GPIO_STRIDE + 0x14UL))`}

int main(void)
{
    const uint32_t p = (uint32_t)(LED_PORT - 'A');
    RCC_GPIO_EN |= 1UL << (RCC_GPIO_EN_BIT0 + p);
    (void)RCC_GPIO_EN; /* lettura di conferma: il clock deve essere attivo prima di toccare il GPIO */
${g.legacy ? `    { /* uscita push-pull 2 MHz: MODE = 10, CNF = 00 (4 bit per pin) */
        const uint32_t sh = ((LED_PIN) % 8) * 4;
        GPIO_CR(p) = (GPIO_CR(p) & ~(0xFUL << sh)) | (0x2UL << sh);
    }` : `    GPIO_MODER(p) = (GPIO_MODER(p) & ~(3UL << (LED_PIN * 2))) | (1UL << (LED_PIN * 2)); /* uscita */`}
    for (;;) {
        GPIO_ODR(p) ^= 1UL << LED_PIN;
        for (volatile uint32_t i = 0; i < 200000UL; i++) { }
    }
}
`;
}

module.exports = { irqTable, startupC, blinkMain, GPIO, LED_DEFAULT };
