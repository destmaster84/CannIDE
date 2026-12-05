// Contesto di build del progetto aperto: nome, cartella di build attiva, file prodotti e strumenti rilevati.
// Condiviso da debug (F5 senza domande) e da «Programma dispositivo».
import { S, api } from "./state.js";
import { basename, joinPath } from "./util.mjs";

export async function buildContext() {
  const preset = S.settings.preset || "debug";
  const buildDir = joinPath(S.root, "build", preset);
  let names = [];
  try { const l = await api.invoke("fs:readdir", buildDir); if (Array.isArray(l)) names = l.filter((e) => !e.isDir).map((e) => e.name); } catch (e) { /* build assente */ }
  let name = basename(S.root);
  try { const cm = await api.invoke("fs:read", joinPath(S.root, "CMakeLists.txt")); const m = cm && cm.text ? /^\s*project\s*\(\s*([A-Za-z0-9_.\-]+)/im.exec(cm.text) : null; if (m) name = m[1]; } catch (e) { /* senza CMakeLists */ }
  const tools = {};
  try { const t = await api.invoke("tools:detect"); for (const x of (t && t.tools) || []) if (x.found) tools[x.id] = x.found; } catch (e) { /* rilevamento non disponibile */ }
  return { name, buildDir, names, tools };
}
