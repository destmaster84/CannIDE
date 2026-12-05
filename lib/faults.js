// Analisi dei fault dei Cortex-M (ARMv7-M / ARMv8-M): decodifica di CFSR/HFSR/MMFAR/BFAR e del frame di eccezione.
// Logica pura: le letture dalla memoria del target le fa il chiamante (debugsession).
"use strict";

const REG = { CFSR: 0xE000ED28, HFSR: 0xE000ED2C, DFSR: 0xE000ED30, MMFAR: 0xE000ED34, BFAR: 0xE000ED38, AFSR: 0xE000ED3C };

// bit -> [sigla, spiegazione, cosa controllare]
const CFSR_BITS = [
  [0, "IACCVIOL", "Accesso a un'istruzione non permesso dalla MPU (o da zona non eseguibile)", "Salto a un indirizzo non valido o a RAM/XN: puntatore a funzione corrotto, stack danneggiato."],
  [1, "DACCVIOL", "Accesso a dati non permesso (MPU)", "Il registro MMFAR contiene l'indirizzo: puntatore errato o regione MPU mal configurata."],
  [3, "MUNSTKERR", "Errore MemManage durante il ripristino dello stack all'uscita da un'eccezione", "Stack pointer corrotto durante l'handler."],
  [4, "MSTKERR", "Errore MemManage durante il salvataggio dello stack all'ingresso nell'eccezione", "Stack overflow o SP non valido."],
  [5, "MLSPERR", "Errore MemManage nel salvataggio lazy dei registri FPU", "Stack overflow con la FPU attiva."],
  [7, "MMARVALID", "MMFAR contiene l'indirizzo che ha causato il fault", ""],
  [8, "IBUSERR", "Errore di bus nel prelievo di un'istruzione", "Salto a un indirizzo inesistente (fuori da flash/RAM): puntatore a funzione nullo/corrotto, ritorno da funzione con LR errato."],
  [9, "PRECISERR", "Errore di bus preciso su un accesso ai dati", "BFAR contiene l'indirizzo: periferica non abilitata (clock RCC spento), puntatore errato, accesso a memoria inesistente."],
  [10, "IMPRECISERR", "Errore di bus impreciso (scrittura bufferizzata)", "L'istruzione colpevole e' PRIMA di quella indicata dal PC: guarda le scritture precedenti su periferiche/indirizzi non validi. Disabilitare il write buffer (ACTLR.DISDEFWBUF) rende il fault preciso."],
  [11, "UNSTKERR", "Errore di bus nel ripristino dello stack all'uscita da un'eccezione", "Stack pointer corrotto."],
  [12, "STKERR", "Errore di bus nel salvataggio dello stack all'ingresso nell'eccezione", "Stack overflow: aumenta lo stack o riduci le variabili locali/ricorsione."],
  [13, "LSPERR", "Errore di bus nel salvataggio lazy dei registri FPU", "Stack overflow con la FPU attiva."],
  [15, "BFARVALID", "BFAR contiene l'indirizzo che ha causato il fault", ""],
  [16, "UNDEFINSTR", "Istruzione non definita", "Si sta eseguendo dati o codice corrotto; istruzione FPU/Thumb-2 non supportata dal core (-mcpu/-mfpu sbagliati)."],
  [17, "INVSTATE", "Stato non valido (EPSR.T = 0)", "Salto a un indirizzo con bit0 = 0 (puntatore a funzione senza il bit Thumb), ritorno con LR corrotto."],
  [18, "INVPC", "PC non valido al ritorno da un'eccezione", "Frame di eccezione/EXC_RETURN corrotti."],
  [19, "NOCP", "Coprocessore non disponibile", "FPU usata senza abilitare CP10/CP11 in CPACR (il startup generato da CannIDE lo fa), oppure core senza FPU."],
  [20, "STKOF", "Overflow dello stack (limit register, ARMv8-M)", "Stack troppo piccolo."],
  [24, "UNALIGNED", "Accesso non allineato con UNALIGN_TRP attivo", "Puntatore non allineato a parola/mezza parola (cast di struct impacchettate)."],
  [25, "DIVBYZERO", "Divisione per zero con DIV_0_TRP attivo", "Controlla il divisore."],
];
const HFSR_BITS = [
  [1, "VECTTBL", "Errore di bus nella lettura della tabella dei vettori", "VTOR errato o tabella dei vettori fuori da memoria valida."],
  [30, "FORCED", "Fault escalato a HardFault da un fault configurabile", "Guarda i bit di CFSR elencati qui sotto: sono la causa reale."],
  [31, "DEBUGEVT", "Evento di debug con debug disattivato", ""],
];

const hex = (n) => "0x" + (n >>> 0).toString(16).padStart(8, "0");
const u32 = (v) => (typeof v === "bigint" ? Number(v & 0xFFFFFFFFn) : Number(v) >>> 0);

/** Elenco dei bit attivi: [{bit, name, what, hint}]. */
function decodeCfsr(cfsr) {
  const v = u32(cfsr);
  return CFSR_BITS.filter(([b]) => (v >>> b) & 1).map(([bit, name, what, hint]) => ({ bit, name, what, hint }));
}
function decodeHfsr(hfsr) {
  const v = u32(hfsr);
  return HFSR_BITS.filter(([b]) => (v >>> b) & 1).map(([bit, name, what, hint]) => ({ bit, name, what, hint }));
}

const isExcReturn = (lr) => { const t = u32(lr) >>> 24; return t === 0xFF || t === 0xFE; };
/** Da LR (EXC_RETURN) a quale stack contiene il frame: true = PSP (bit 2 di EXC_RETURN), false = MSP, null se LR non e' un EXC_RETURN. */
const usesPsp = (lr) => (isExcReturn(lr) ? (u32(lr) & 4) !== 0 : null);

/** Frame di eccezione: 8 parole r0,r1,r2,r3,r12,lr,pc,xpsr (little endian) da una stringa esadecimale gdb o da un array di byte. */
function parseFrame(bytes) {
  let b = bytes;
  if (typeof b === "string") b = (b.match(/../g) || []).map((x) => parseInt(x, 16));
  if (!b || b.length < 32) return null;
  const w = (i) => ((b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0);
  const names = ["r0", "r1", "r2", "r3", "r12", "lr", "pc", "xpsr"];
  const f = {};
  names.forEach((n, i) => { f[n] = w(i * 4); });
  return f;
}

/** "Line 12 of \"src/main.c\" starts at ..." -> {file, line}; "No line number information..." -> null. */
function parseInfoLine(text) {
  const m = /Line (\d+) of "([^"]+)"/.exec(String(text || ""));
  return m ? { file: m[2], line: Number(m[1]) } : null;
}
/** "main + 4 in section .text" / "USART2_IRQHandler in section .text" -> nome funzione. */
function parseInfoSymbol(text) {
  const m = /^([A-Za-z_][\w.$]*)(?: \+ \d+)? in section/m.exec(String(text || "").trim());
  return m ? m[1] : "";
}

/**
 * in: {cfsr, hfsr, mmfar, bfar, lr (EXC_RETURN), frame (da parseFrame)}
 * out: {summary, items:[{reg, name, what, hint}], faultAddr:{kind,value}|null, stacked, preciseNote}
 */
function analyze(o) {
  const items = [
    ...decodeHfsr(o.hfsr).map((x) => ({ reg: "HFSR", ...x })),
    ...decodeCfsr(o.cfsr).map((x) => ({ reg: "CFSR", ...x })),
  ];
  const c = u32(o.cfsr);
  let faultAddr = null;
  if ((c >>> 7) & 1) faultAddr = { kind: "MMFAR", value: u32(o.mmfar) };
  else if ((c >>> 15) & 1) faultAddr = { kind: "BFAR", value: u32(o.bfar) };
  const causes = items.filter((x) => x.reg === "CFSR" && !/VALID$/.test(x.name));
  let summary;
  if (!items.length) summary = "Nessun bit di fault attivo: il programma e' finito in un gestore (Default_Handler/while(1)) per un'interruzione senza gestore, o i registri sono gia' stati azzerati.";
  else if (causes.length) summary = causes[0].what + (faultAddr ? ` (indirizzo ${hex(faultAddr.value)})` : "");
  else summary = items[0].what;
  const stacked = o.frame ? { pc: o.frame.pc, lr: o.frame.lr, xpsr: o.frame.xpsr, sp: o.sp } : null;
  const imprecise = causes.some((x) => x.name === "IMPRECISERR");
  return { summary, items, faultAddr, stacked, imprecise };
}

/** Testo leggibile del risultato (usato dalla console di debug). loc = {file,line,func} del PC salvato, se risolto. */
function format(a, loc) {
  const L = [`HardFault/fault analizzato: ${a.summary}`];
  for (const x of a.items) L.push(`  • ${x.reg}.${x.name}: ${x.what}${x.hint ? "\n      → " + x.hint : ""}`);
  if (a.faultAddr) L.push(`  Indirizzo che ha causato il fault (${a.faultAddr.kind}): ${hex(a.faultAddr.value)}`);
  if (a.stacked) {
    L.push(`  Istruzione che ha causato il fault (PC salvato): ${hex(a.stacked.pc)}${loc && loc.file ? `  →  ${loc.func ? loc.func + " " : ""}${loc.file}:${loc.line}` : ""}`);
    L.push(`  LR salvato: ${hex(a.stacked.lr)}   xPSR: ${hex(a.stacked.xpsr)}`);
    if (a.imprecise) L.push("  Nota: l'errore e' IMPRECISO, il PC salvato puo' essere alcune istruzioni dopo quella colpevole.");
  }
  return L.join("\n");
}

const FAULT_FUNC = /^(HardFault|MemManage|BusFault|UsageFault|SecureFault|NMI)(_Handler)?$|^Default_Handler$|^Infinite_Loop$/;
const isFaultFunction = (name) => FAULT_FUNC.test(String(name || ""));

module.exports = { REG, decodeCfsr, decodeHfsr, usesPsp, isExcReturn, parseFrame, parseInfoLine, parseInfoSymbol, analyze, format, isFaultFunction, hex };
