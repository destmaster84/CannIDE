// Localizzazione dell'interfaccia: il testo sorgente e' italiano, la lingua predefinita e' l'inglese.
// Le stringhe vengono tradotte al momento di entrare nel DOM (testi, title, placeholder...) da un osservatore;
// cosi' ogni finestra, menu e messaggio (anche quelli che arrivano dal processo principale) e' coperto,
// e il cambio lingua e' immediato, senza ricaricare l'applicazione.
import { tr, setLang, getLang, LANGUAGES } from "../../lib/i18n.js";

export { tr, getLang };
export const languages = () => ((window.cannide.i18n && window.cannide.i18n.langs) || []).length ? window.cannide.i18n.langs : LANGUAGES;

const ATTRS = ["title", "placeholder", "aria-label", "label", "alt"];
const SELECTOR = ATTRS.map((a) => `[${a}]`).join(",");
const SKIP = ".cm-content,.cm-lineNumbers,[data-notr],script,style,textarea";
const ATTR_SKIP = ".cm-content,[data-notr]";
const MAX = 4000;
const listeners = new Set();
let obs = null;

const skipped = (el) => !el || (el.closest && el.closest(SKIP));

function doText(node, force) {
  const st = node.__t, cur = node.nodeValue;
  if (!force && st && cur === st.out) return;
  const src = force && st ? st.src : cur;
  if (!src || src.length > MAX || !/\S/.test(src)) return;
  if (skipped(node.parentElement)) return;
  const out = tr(src);
  if (out !== cur) node.nodeValue = out;
  if (out !== src) node.__t = { src, out }; else delete node.__t;
}
function doAttrs(el, force) {
  for (const a of ATTRS) {
    if (!el.hasAttribute(a)) continue;
    const cur = el.getAttribute(a), map = el.__ta || (el.__ta = {}), st = map[a];
    if (!force && st && cur === st.out) continue;
    const src = force && st ? st.src : cur;
    if (!src || src.length > MAX || el.closest(ATTR_SKIP)) continue;
    const out = tr(src);
    if (out !== cur) el.setAttribute(a, out);
    if (out !== src) map[a] = { src, out }; else delete map[a];
  }
}
function walk(root, force) {
  if (root.nodeType === 3) return doText(root, force);
  if (root.nodeType !== 1) return;
  if (root.matches && root.matches(SELECTOR)) doAttrs(root, force); // gli attributi (placeholder...) si traducono anche nei campi di testo
  if (!skipped(root)) { // il contenuto dell'utente (editor, textarea...) non si traduce
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) doText(n, force);
  }
  for (const e of root.querySelectorAll(SELECTOR)) doAttrs(e, force);
}

export function startDomTranslation() {
  if (obs) return;
  document.documentElement.lang = getLang();
  walk(document.body, false);
  obs = new MutationObserver((muts) => {
    if (getLang() === "it") return;
    for (const m of muts) {
      if (m.type === "characterData") doText(m.target, false);
      else if (m.type === "attributes") doAttrs(m.target, false);
      else for (const n of m.addedNodes) walk(n, false);
    }
  });
  obs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}

/** Cambia lingua: ritraduce tutto il DOM a partire dai testi sorgente e avvisa chi disegna fuori dal DOM (canvas, menu...). */
export async function changeLanguage(code) {
  const l = await window.cannide.invoke("i18n:set", code);
  setLang(l);
  document.documentElement.lang = l;
  walk(document.body, true);
  document.title = tr("CannIDE");
  for (const fn of listeners) { try { fn(l); } catch (e) { /* un ascoltatore non blocca gli altri */ } }
  return l;
}
export const onLanguage = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

export function initI18n() {
  setLang((window.cannide.i18n && window.cannide.i18n.lang) || "en");
  startDomTranslation();
}
