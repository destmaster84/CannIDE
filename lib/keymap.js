// Scorciatoie da tastiera: schema predefinito come Microsoft Visual Studio, accordi a due passi (Ctrl+K Ctrl+C), personalizzazione.
"use strict";

/** comando -> lista di accordi. Un accordo e' "Ctrl+Alt+Shift+Tasto"; due accordi separati da spazio formano una sequenza. */
const DEFAULTS = {
  // File
  "file.new": ["Ctrl+N"], "file.open": ["Ctrl+O"], "folder.open": ["Ctrl+Shift+O"], "file.save": ["Ctrl+S"], "file.saveAll": ["Ctrl+Shift+S"], "file.saveAs": ["Ctrl+Alt+S"],
  "tab.close": ["Ctrl+F4", "Ctrl+W"], "tab.next": ["Ctrl+Tab"], "tab.prev": ["Ctrl+Shift+Tab"], "app.quit": ["Alt+F4"],
  // Modifica
  "edit.duplicate": ["Ctrl+D"], "edit.deleteLine": ["Ctrl+Shift+L"], "edit.cutLine": ["Ctrl+L"], "edit.moveUp": ["Alt+ArrowUp"], "edit.moveDown": ["Alt+ArrowDown"],
  "edit.comment": ["Ctrl+K Ctrl+C"], "edit.uncomment": ["Ctrl+K Ctrl+U"], "edit.toggleComment": ["Ctrl+/"], "edit.format": ["Ctrl+K Ctrl+D", "Ctrl+K Ctrl+F"],
  "edit.upper": ["Ctrl+Shift+U"], "edit.lower": ["Ctrl+U"], "edit.selectNext": ["Alt+Shift+."], "edit.selectAll": ["Alt+Shift+;"],
  "edit.lineAbove": ["Ctrl+Enter"], "edit.lineBelow": ["Ctrl+Shift+Enter"], "edit.gotoLine": ["Ctrl+G"], "edit.gotoBracket": ["Ctrl+]"],
  "edit.find": ["Ctrl+F"], "edit.replace": ["Ctrl+H"], "edit.findNext": ["F3"], "edit.findPrev": ["Shift+F3"], "search.inFiles": ["Ctrl+Shift+F"],
  "edit.foldAll": ["Ctrl+M Ctrl+O"], "edit.unfoldAll": ["Ctrl+M Ctrl+L"], "edit.toggleFold": ["Ctrl+M Ctrl+M"], "edit.joinLines": [], "edit.sortLines": [],
  "edit.boxUp": ["Shift+Alt+ArrowUp"], "edit.boxDown": ["Shift+Alt+ArrowDown"], "edit.boxLeft": ["Shift+Alt+ArrowLeft"], "edit.boxRight": ["Shift+Alt+ArrowRight"],
  "edit.boxWordLeft": ["Ctrl+Shift+Alt+ArrowLeft"], "edit.boxWordRight": ["Ctrl+Shift+Alt+ArrowRight"],
  "edit.definition": ["F12"], "edit.references": ["Shift+F12"], "edit.rename": ["F2", "Ctrl+R Ctrl+R"], "edit.quickfix": ["Ctrl+."],
  // Segnalibri
  "bm.toggle": ["Ctrl+K Ctrl+K"], "bm.next": ["Ctrl+K Ctrl+N"], "bm.prev": ["Ctrl+K Ctrl+P"], "bm.clear": ["Ctrl+K Ctrl+L"], "bm.list": ["Ctrl+K Ctrl+W"],
  // Visualizza
  "palette": ["Ctrl+Shift+P", "Ctrl+Q"], "quickopen": ["Ctrl+P"], "prefs.open": ["Ctrl+,"], "ext.open": ["Ctrl+Shift+X"], "sidebar.toggle": ["Ctrl+B", "Ctrl+Alt+L"], "panel.toggle": ["Ctrl+`"],
  "view.whitespace": ["Ctrl+R Ctrl+W"], "wrap.toggle": ["Ctrl+E Ctrl+W"], "view.minimap": [], "zoom.in": ["Ctrl+="], "zoom.out": ["Ctrl+-"], "zoom.reset": ["Ctrl+0"],
  "panel.problems": ["Ctrl+\\ Ctrl+E"], "panel.output": ["Ctrl+Alt+O"], "view.fullscreen": ["Shift+Alt+Enter", "F11 "].filter((k) => !k.endsWith(" ")),
  // Compila
  "cmake.build": ["Ctrl+Shift+B", "F7"], "cmake.configure": ["Ctrl+Alt+F7"], "cmake.rebuild": ["Ctrl+Alt+F7 Ctrl+Alt+F7"].slice(0, 0), "cmake.stop": ["Ctrl+Pause"], "cmake.test": [], "build.options": ["Alt+F7"],
  // Debug
  "debug.start": ["F5"], "debug.noDebug": ["Ctrl+F5"], "debug.stop": ["Shift+F5"], "debug.restart": ["Ctrl+Shift+F5"], "debug.pause": ["Ctrl+Alt+Pause"],
  "debug.over": ["F10"], "debug.into": ["F11"], "debug.out": ["Shift+F11"], "debug.runToCursor": ["Ctrl+F10"], "debug.nexti": ["Ctrl+Shift+F10"],
  "debug.toggleBp": ["F9"], "debug.bpCondition": ["Alt+F9"], "debug.clearBps": ["Ctrl+Shift+F9"], "debug.watch": ["Shift+F9"], "debug.live": ["Ctrl+Alt+W"], "debug.disasm": ["Alt+8"], "debug.attach": ["Ctrl+Alt+P"], "debug.settings": [],
  // Dispositivo
  "hw.program": ["Ctrl+Alt+D"], "hw.import": [], "tools.detect": [],
};
// "F11" a schermo intero confligge con "Entra nella funzione": VS usa Shift+Alt+Enter, quindi niente F11.
DEFAULTS["view.fullscreen"] = ["Shift+Alt+Enter"];
delete DEFAULTS["cmake.rebuild"];

const MODS = ["Ctrl", "Alt", "Shift"];
const CODE_KEYS = { Period: ".", Comma: ",", Semicolon: ";", Slash: "/", Minus: "-", Equal: "=", Backquote: "`", BracketRight: "]", BracketLeft: "[", Backslash: "\\", Quote: "'" };

/** Nome canonico del tasto a partire da un evento (o da un oggetto {key, code}). */
function keyName(e) {
  const code = e.code || "";
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (CODE_KEYS[code]) return CODE_KEYS[code];
  const k = e.key;
  if (k === " ") return "Space";
  if (k && k.length === 1) return k.toUpperCase();
  return k;
}
/** Accordo ("Ctrl+Shift+F5") dall'evento; null se e' solo un modificatore. */
function chordFromEvent(e) {
  const key = keyName(e);
  if (!key || ["Control", "Shift", "Alt", "Meta", "AltGraph", "Dead"].includes(key)) return null;
  const mods = [];
  if (e.ctrlKey || e.metaKey) mods.push("Ctrl");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  return [...mods, key].join("+");
}
/** Normalizza un accordo scritto a mano ("shift+ctrl+f5" -> "Ctrl+Shift+F5"). */
function normalizeChord(s) {
  const parts = String(s).trim().split(/\s*\+\s*(?=.)/).filter(Boolean);
  if (!parts.length) return "";
  const key = parts.pop();
  const have = new Set(parts.map((p) => (/^(cmd|command|meta|mod|control|ctrl)$/i.test(p) ? "Ctrl" : p[0].toUpperCase() + p.slice(1).toLowerCase())));
  const k = key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1);
  return [...MODS.filter((m) => have.has(m)), k].join("+");
}
const normalizeSeq = (s) => String(s).trim().split(/\s+/).map(normalizeChord).join(" ");

/** Mappa effettiva: gli override dell'utente sostituiscono i predefiniti, per comando. */
function effective(overrides = {}) {
  const m = {};
  for (const [c, keys] of Object.entries(DEFAULTS)) m[c] = keys.slice();
  for (const [c, keys] of Object.entries(overrides || {})) m[c] = (Array.isArray(keys) ? keys : keys ? [keys] : []).map(normalizeSeq).filter(Boolean);
  return m;
}

/** Indice per la ricerca: sequenze complete e prefissi. */
function buildIndex(map) {
  const seq = new Map(), prefix = new Set();
  for (const [cmd, keys] of Object.entries(map)) for (const k of keys) {
    const parts = k.split(" ");
    if (parts.length === 2) { prefix.add(parts[0]); seq.set(k, cmd); } else if (parts.length === 1) seq.set(k, cmd);
  }
  return { seq, prefix };
}

/** Comandi con lo stesso accordo: [{keys, cmds}] */
function conflicts(map) {
  const by = new Map();
  for (const [cmd, keys] of Object.entries(map)) for (const k of keys) { if (!by.has(k)) by.set(k, []); by.get(k).push(cmd); }
  const out = [];
  for (const [k, cmds] of by) if (cmds.length > 1) out.push({ keys: k, cmds });
  // un accordo singolo che e' anche prefisso di una sequenza rende irraggiungibile la sequenza
  const { prefix } = buildIndex(map);
  for (const p of prefix) if (by.has(p)) out.push({ keys: p, cmds: [...by.get(p), "(prefisso di una sequenza)"] });
  return out;
}

/** Macchina a stati per le sequenze a due accordi. */
class Dispatcher {
  constructor(map, timeoutMs = 2500, now = () => Date.now()) { this.setMap(map); this.pending = null; this.timeoutMs = timeoutMs; this.now = now; }
  setMap(map) { this.idx = buildIndex(map); this.pending = null; }
  /** -> {cmd} | {pending: "Ctrl+K"} | null (non gestito) */
  feed(chord) {
    if (!chord) return null;
    if (this.pending && this.now() - this.pending.t > this.timeoutMs) this.pending = null;
    if (this.pending) {
      const full = this.pending.chord + " " + chord;
      this.pending = null;
      const cmd = this.idx.seq.get(full);
      return cmd ? { cmd } : { cancelled: true };
    }
    if (this.idx.prefix.has(chord)) { this.pending = { chord, t: this.now() }; return { pending: chord }; }
    const cmd = this.idx.seq.get(chord);
    return cmd ? { cmd } : null;
  }
  cancel() { this.pending = null; }
}

const ACCEL_KEYS = { ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right", Pause: "Pause", Enter: "Return", " ": "Space", Escape: "Esc" };
/** Accordo -> acceleratore Electron (solo accordi singoli; per le sequenze null). */
function toAccelerator(seq) {
  if (!seq || seq.includes(" ")) return null;
  const parts = seq.split("+");
  const key = seq.endsWith("++") ? "+" : parts.pop();
  const k = ACCEL_KEYS[key] || (key === "+" ? "Plus" : key);
  return [...parts.filter(Boolean).map((m) => (m === "Ctrl" ? "CommandOrControl" : m)), k].join("+");
}
/** Testo da mostrare accanto a una voce di menu. */
const labelFor = (map, cmd) => (map[cmd] && map[cmd][0]) || "";

module.exports = { DEFAULTS, chordFromEvent, keyName, normalizeChord, normalizeSeq, effective, buildIndex, conflicts, Dispatcher, toAccelerator, labelFor };
