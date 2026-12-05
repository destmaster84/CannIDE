const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), path = require("path");
const i18n = require("../lib/i18n");
const en = require("../lib/lang/en.json");

test.beforeEach(() => i18n.setLang("en"));

test("traduzione esatta, con spazi e ritorni a capo conservati", () => {
  assert.equal(i18n.tr("Salva"), "Save");
  assert.equal(i18n.tr("  Salva\n"), "  Save\n");
});
test("segnaposto {} e valori interpolati", () => {
  assert.equal(i18n.tr("[uscito con codice 3]\n"), "[exited with code 3]\n");
  assert.equal(i18n.tr("Breakpoint a.c:3 non inserito: boh"), "Breakpoint a.c:3 not inserted: boh");
});
test("testo sconosciuto o non italiano resta invariato", () => {
  assert.equal(i18n.tr("zxcv qwerty"), "zxcv qwerty");
  assert.equal(i18n.tr("main.c"), "main.c");
  assert.equal(i18n.tr(""), "");
  assert.equal(i18n.tr(undefined), undefined);
});
test("in italiano il testo sorgente non cambia", () => {
  i18n.setLang("it");
  assert.equal(i18n.getLang(), "it");
  assert.equal(i18n.tr("Salva"), "Salva");
});
test("lingua non supportata: ripiega sull'inglese", () => { assert.equal(i18n.setLang("xx"), "en"); });
test("extend() aggiunge traduzioni", () => {
  i18n.extend({ "Parola di prova unica": "Unique test word" });
  assert.equal(i18n.tr("Parola di prova unica"), "Unique test word");
});
test("pacchetti aggiuntivi: inglese -> lingua", () => {
  i18n.registerPack("de", { Save: "Speichern" });
  assert.equal(i18n.tr("Salva"), "Save"); // 'de' non e' registrata in LANGUAGES: resta inglese
});
test("dizionario: ogni traduzione ha gli stessi segnaposto della chiave", () => {
  const bad = [];
  for (const [k, v] of Object.entries(en)) { const a = (k.match(/\{\}/g) || []).length, b = (String(v).match(/\{\}/g) || []).length; if (a !== b) bad.push(k); }
  assert.deepEqual(bad, []);
});
test("dizionario: nessun valore vuoto", () => { assert.deepEqual(Object.entries(en).filter(([, v]) => !String(v).trim()).map(([k]) => k), []); });
test("le voci del menu in main.js sono tutte tradotte", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8");
  const labels = [...new Set([...src.matchAll(/item\("([^"]+)"/g)].map((m) => m[1]))];
  const miss = labels.filter((l) => i18n.tr(l) === l && l !== "Output");
  assert.deepEqual(miss, []);
});
