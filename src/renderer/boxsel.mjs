// Selezione a blocco (rettangolare) da tastiera: calcolo puro su colonne visive.
/** Colonna visiva di un offset in una riga (le tabulazioni arrivano al multiplo successivo di tabSize). */
export function colOf(line, offset, tabSize = 4) {
  let c = 0;
  for (let i = 0; i < Math.min(offset, line.length); i++) c += line[i] === "\t" ? tabSize - (c % tabSize) : 1;
  return c + Math.max(0, offset - line.length); // spazio virtuale oltre la fine riga
}
/** Offset in riga per una colonna visiva (se cade a metà tab si ferma prima; oltre la fine = line.length). */
export function offsetOf(line, col, tabSize = 4) {
  let c = 0;
  for (let i = 0; i < line.length; i++) {
    const w = line[i] === "\t" ? tabSize - (c % tabSize) : 1;
    if (c + w > col) return c >= col ? i : (col - c < w / 2 ? i : i + 1);
    c += w;
  }
  return line.length;
}
/**
 * lines: array di stringhe (0-based). anchor/head: {line, col} (colonna visiva, anche oltre la fine riga).
 * Ritorna un intervallo per riga: {line, from, to} in offset di riga (anchor-head orientati come l'originale).
 */
export function boxRanges(lines, anchor, head, tabSize = 4) {
  const l1 = Math.min(anchor.line, head.line), l2 = Math.max(anchor.line, head.line);
  const c1 = Math.min(anchor.col, head.col), c2 = Math.max(anchor.col, head.col);
  const out = [];
  for (let l = Math.max(0, l1); l <= Math.min(lines.length - 1, l2); l++) {
    const t = lines[l];
    const a = offsetOf(t, c1, tabSize), b = offsetOf(t, c2, tabSize);
    out.push({ line: l, from: a, to: b });
  }
  return out;
}
/** Sposta la testa del blocco: dir = left|right|up|down|home|end|wordLeft|wordRight; l'ancora resta fissa. */
export function moveHead(lines, head, dir, tabSize = 4) {
  const h = { ...head };
  if (dir === "left") h.col = Math.max(0, h.col - 1);
  else if (dir === "right") h.col += 1;
  else if (dir === "up") h.line = Math.max(0, h.line - 1);
  else if (dir === "down") h.line = Math.min(lines.length - 1, h.line + 1);
  else if (dir === "home") h.col = 0;
  else if (dir === "end") h.col = colOf(lines[h.line] || "", (lines[h.line] || "").length, tabSize);
  else if (dir === "wordLeft" || dir === "wordRight") {
    const t = lines[h.line] || ""; let o = offsetOf(t, h.col, tabSize);
    const w = (ch) => /\w/.test(ch);
    if (dir === "wordLeft") { while (o > 0 && !w(t[o - 1])) o--; while (o > 0 && w(t[o - 1])) o--; }
    else { while (o < t.length && !w(t[o])) o++; while (o < t.length && w(t[o])) o++; }
    h.col = colOf(t, o, tabSize);
  }
  return h;
}
