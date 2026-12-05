// Schede ST piu' comuni (Nucleo, Discovery, Evaluation) -> microcontrollore del catalogo.
// Il test controlla che ogni scheda punti a un MCU presente in lib/mcu.js.
"use strict";
const BOARDS = [
  ["NUCLEO-C031C6", "STM32C031C6"], ["NUCLEO-F030R8", "STM32F030R8"], ["NUCLEO-F072RB", "STM32F072RB"], ["NUCLEO-F091RC", "STM32F091RC"],
  ["NUCLEO-F103RB", "STM32F103RB"], ["NUCLEO-F207ZG", "STM32F207ZG"], ["NUCLEO-F303RE", "STM32F303RE"], ["NUCLEO-F334R8", "STM32F334R8"],
  ["NUCLEO-F401RE", "STM32F401RE"], ["NUCLEO-F411RE", "STM32F411RE"], ["NUCLEO-F429ZI", "STM32F429ZI"], ["NUCLEO-F446RE", "STM32F446RE"],
  ["NUCLEO-F746ZG", "STM32F746ZG"], ["NUCLEO-F767ZI", "STM32F767ZI"], ["NUCLEO-G031K8", "STM32G031K8"], ["NUCLEO-G071RB", "STM32G071RB"],
  ["NUCLEO-G431RB", "STM32G431RB"], ["NUCLEO-G474RE", "STM32G474RE"], ["NUCLEO-H563ZI", "STM32H563ZI"], ["NUCLEO-H743ZI", "STM32H743ZI"],
  ["NUCLEO-L011K4", "STM32L011K4"], ["NUCLEO-L053R8", "STM32L053R8"], ["NUCLEO-L152RE", "STM32L152RE"], ["NUCLEO-L432KC", "STM32L432KC"],
  ["NUCLEO-L476RG", "STM32L476RG"], ["NUCLEO-L496ZG", "STM32L496ZG"], ["NUCLEO-L552ZE-Q", "STM32L552ZE"], ["NUCLEO-U575ZI-Q", "STM32U575ZI"],
  ["NUCLEO-WB55RG", "STM32WB55RG"], ["NUCLEO-WL55JC", "STM32WL55JC"],
  ["STM32F4DISCOVERY", "STM32F407VG"], ["32F429IDISCOVERY", "STM32F429ZI"], ["32F746GDISCOVERY", "STM32F746ZG"], ["STM32F0DISCOVERY", "STM32F030R8"],
  ["STM32VLDISCOVERY", "STM32F103RB"], ["B-L475E-IOT01A", "STM32L476RG"], ["STM32L476G-DISCO", "STM32L476RG"], ["B-U585I-IOT02A", "STM32U575ZI"],
].map(([board, mcu]) => ({ board, mcu }));

/** Elenco unico per la ricerca: schede e MCU. Ogni voce: {kind, label, mcu, text(minuscolo)}. */
function entries(mcus) {
  const out = BOARDS.map((b) => ({ kind: "board", label: b.board, mcu: b.mcu, text: `${b.board} ${b.mcu}`.toLowerCase() }));
  for (const m of mcus) out.push({ kind: "mcu", label: m.mcu, mcu: m.mcu, text: m.mcu.toLowerCase() });
  return out;
}
/** Filtra: tutte le parole devono comparire. Le schede vengono prima degli MCU. */
function search(list, q) {
  const w = String(q || "").toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((e) => w.every((x) => e.text.includes(x)));
}
module.exports = { BOARDS, entries, search };
