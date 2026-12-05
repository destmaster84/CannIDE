"use strict";
// B8: nessuna stringa italiana visibile all'utente senza traduzione inglese (la baseline puo' solo restare vuota o ridursi).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { scan, literals } = require("../scripts/check-i18n");

test("l'estrattore riconosce toast/Error/proprieta' text e ignora codice e stringhe tecniche", () => {
  const src = 'toast("Il file non esiste", "error"); throw new Error("percorso non valido: " + p); h("div", { text: "Nessun risultato trovato" }); const x = { id: "foo-bar" }; log("Non tradurre questo"); h("b", {text: `Valore ${n} non valido`});';
  assert.deepEqual([...literals(src)].sort(), ["Il file non esiste", "Nessun risultato trovato", "percorso non valido: "]);
});

test("ogni stringa italiana per l'utente e' tradotta in lib/lang/en.json", () => {
  const base = JSON.parse(fs.readFileSync(path.join(__dirname, "i18n-baseline.json"), "utf8"));
  const fresh = scan().filter((s) => !base.includes(s));
  assert.deepEqual(fresh, [], "Aggiungi queste stringhe a lib/lang/en.json (italiano -> inglese):\n" + fresh.join("\n"));
});
