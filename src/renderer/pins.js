// Configuratore dei pin GPIO STM32: tabella di pin -> src/board_pins.h (registri, senza HAL).
import { h, toast, modal } from "./ui.js";
import { S, api, registerCommand } from "./state.js";
import { tr } from "./i18n.js";
import { joinPath } from "./util.mjs";
import pc from "../../lib/pinconfig.js";

const PORTS = "ABCDEFGHIJK".split("");
const opt = (arr, v) => arr.map((x) => h("option", { value: x, text: String(x), selected: String(x) === String(v) }));

async function pinsDialog() {
  if (!S.root) return toast(tr("Apri prima un progetto"), "warn");
  const mcu = ((S.project && S.project.device) || "").toUpperCase();
  const fm = /^STM32([A-Z]+\d)/.exec(mcu);
  if (!fm || !pc.gpioOf(fm[1])) return toast(tr("Configuratore pin: serve un progetto STM32 con il dispositivo impostato"), "warn", 7000);
  const family = fm[1];
  const file = joinPath(S.root, "src", "board_pins.h");
  let pins = [];
  try { const f = await api.invoke("fs:read", file); if (f && f.text) pins = pc.extract(f.text) || []; } catch (e) { /* nuovo */ }
  if (!pins.length) pins = [{ port: "A", pin: 5, mode: "output", otype: "pp", pull: "none", speed: "low", initial: 0, label: "LED" }];
  const legacy = !!pc.gpioOf(family).legacy;
  const box = h("div", { class: "pins-cfg" });
  const err = h("div", { class: "form-err" });
  const draw = () => {
    box.replaceChildren();
    const head = ["Pin", "Modo", "AF", "Uscita", "Pull", "Velocità", "Livello iniziale", "Etichetta", ""].map((t) => h("div", { class: "pins-h", text: t ? tr(t) : "" }));
    box.append(...head);
    pins.forEach((p, i) => {
      const sel = (arr, key, labels) => h("select", { "aria-label": key, on: { change: (e) => { p[key] = e.target.value; draw(); } } }, ...arr.map((x) => h("option", { value: x, text: labels ? tr(labels[x]) : x, selected: x === p[key] })));
      const num = (key, max) => h("input", { type: "number", min: "0", max: String(max), value: p[key] ?? "", on: { input: (e) => { p[key] = e.target.value === "" ? undefined : Number(e.target.value); } } });
      const isOut = p.mode === "output", isAf = p.mode === "af";
      box.append(
        h("div", { class: "pins-pin" }, h("select", { "aria-label": tr("Porta"), on: { change: (e) => { p.port = e.target.value; } } }, ...opt(PORTS, p.port)), h("select", { "aria-label": tr("Pin"), on: { change: (e) => { p.pin = Number(e.target.value); } } }, ...opt([...Array(16).keys()], p.pin))),
        sel(pc.MODES, "mode", { input: "Ingresso", output: "Uscita", af: "Funzione alternativa", analog: "Analogico" }),
        isAf && !legacy ? num("af", 15) : h("span", { text: "–" }),
        isOut || isAf ? sel(["pp", "od"], "otype", { pp: "Push-pull", od: "Open-drain" }) : h("span", { text: "–" }),
        p.mode === "analog" ? h("span", { text: "–" }) : sel(pc.PULLS, "pull", { none: "Nessuno", up: "Pull-up", down: "Pull-down" }),
        isOut || isAf ? sel(pc.SPEEDS, "speed", { low: "Bassa", medium: "Media", high: "Alta", veryhigh: "Molto alta" }) : h("span", { text: "–" }),
        isOut ? h("select", { "aria-label": tr("Livello iniziale"), on: { change: (e) => { p.initial = Number(e.target.value); } } }, h("option", { value: "0", text: tr("Basso"), selected: !p.initial }), h("option", { value: "1", text: tr("Alto"), selected: !!p.initial })) : h("span", { text: "–" }),
        h("input", { value: p.label || "", placeholder: "LED", "aria-label": tr("Etichetta"), on: { input: (e) => { p.label = e.target.value.trim(); } } }),
        h("button", { class: "tb-btn", text: "✕", title: tr("Rimuovi"), "aria-label": tr("Rimuovi"), on: { click: () => { pins.splice(i, 1); draw(); } } }));
    });
  };
  draw();
  const body = h("div", {}, h("div", { class: "form-info", text: `${mcu} · ${file}` }), box, h("button", { class: "tb-btn", text: tr("Aggiungi pin"), on: { click: () => { pins.push({ port: "A", pin: 0, mode: "input", otype: "pp", pull: "none", speed: "low", initial: 0 }); draw(); } } }), err);
  modal({ title: tr("Configuratore pin"), width: 900, body, buttons: [
    { label: tr("Annulla"), onClick: (c) => c(null) },
    { label: tr("Genera board_pins.h"), primary: true, onClick: async (c) => {
      const clean = pins.map((p) => ({ ...p, label: p.label || undefined }));
      const errs = pc.validate(clean, family);
      if (errs.length) { err.textContent = errs.join(" · "); return; }
      const { header } = pc.generate({ family, mcu, pins: clean });
      await api.invoke("fs:write", { file, text: pc.embed(header, clean) });
      if (S.fn.reloadFile) S.fn.reloadFile(file);
      toast(tr("Generato src/board_pins.h: includilo in main.c e chiama board_pins_init()"), "info", 9000); c(true);
    } }] });
}
export function initPins() { registerCommand("pins.config", "Configuratore pin GPIO (STM32)…", pinsDialog); }
