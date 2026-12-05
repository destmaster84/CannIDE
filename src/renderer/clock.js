// Configuratore del clock STM32F4: sorgente, frequenza richiesta -> PLL (M/N/P/Q), prescaler, wait state -> src/board_clock.h.
import { h, toast, modal } from "./ui.js";
import { S, api, registerCommand } from "./state.js";
import { tr } from "./i18n.js";
import { joinPath } from "./util.mjs";
import cc from "../../lib/clockcalc.js";

const mhz = (n) => (n / 1e6).toString().replace(/(\.\d{3})\d+/, "$1") + " MHz";

async function clockDialog() {
  if (!S.root) return toast(tr("Apri prima un progetto"), "warn");
  const mcu = ((S.project && S.project.device) || "").toUpperCase();
  const lim = cc.limitsFor(mcu);
  if (!lim) return toast(tr("Configuratore clock: disponibile per STM32F1 (F100/F101/F102/F103) e STM32F4 (F401, F41x, F405/407, F42x/43x, F446, F469) con il dispositivo impostato"), "warn", 8000);
  const file = joinPath(S.root, "src", "board_clock.h");
  let cfg = { source: "hse", hse: 8, target: lim.max, bypass: false, usb: true };
  try { const f = await api.invoke("fs:read", file); const e = f && f.text ? cc.extract(f.text) : null; if (e) cfg = { ...cfg, ...e }; } catch (x) { /* nuovo */ }
  const out = h("div", { class: "clk-out" });
  const err = h("div", { class: "form-err" });
  let res = null;
  const calc = () => {
    res = cc.solve({ mcu, source: cfg.source, hseHz: cfg.hse * 1e6, targetHz: cfg.target * 1e6, usb: cfg.usb });
    out.replaceChildren();
    if (res.error) { out.append(h("div", { class: "form-err", text: tr(res.error) })); return; }
    const rows = [["SYSCLK / HCLK", mhz(res.sysclk)], res.family === "F1" ? null : ["VCO", mhz(res.vco)], res.family === "F1" ? ["PLL moltiplicatore", `×${res.mul}${res.pre === 2 ? " (HSE ÷2)" : ""}`] : ["PLL M / N / P / Q", `${res.M} / ${res.N} / ${res.P} / ${res.Q}`], ["APB1", `${mhz(res.apb1)} (÷${res.apb1Div})`], ["APB2", `${mhz(res.apb2)} (÷${res.apb2Div})`], ["Wait state flash", String(res.ws)], [res.family === "F1" ? "USB" : "USB (VCO/Q)", res.usbOk ? mhz(res.usbHz) : mhz(res.usbHz || 0) + " — " + tr(res.family === "F1" ? "non 48 MHz: l'USB non è utilizzabile" : "non 48 MHz: usa PLLSAI per l'USB")], ["Overdrive", res.od ? tr("Sì") : tr("No")]];
    for (const [k, v] of rows.filter(Boolean)) out.append(h("div", { class: "clk-k", text: tr(k) }), h("div", { text: v }));
    if (res.err !== undefined && Math.abs(res.sysclk - cfg.target * 1e6) > 1) out.append(h("div", { class: "form-info", text: tr("Frequenza richiesta non raggiungibile esattamente: usata la più vicina") }));
  };
  const src = h("select", { "aria-label": tr("Sorgente"), on: { change: (e) => { cfg.source = e.target.value; hseRow.style.display = cfg.source === "hse" ? "" : "none"; calc(); } } }, h("option", { value: "hse", text: "HSE", selected: cfg.source === "hse" }), h("option", { value: "hsi", text: lim.family === "F1" ? "HSI/2 (4 MHz)" : "HSI 16 MHz", selected: cfg.source === "hsi" }));
  const num = (key, step) => h("input", { type: "number", step, value: String(cfg[key]), on: { input: (e) => { cfg[key] = Number(e.target.value); calc(); } } });
  const hseRow = h("label", { class: "clk-row" }, h("span", { text: tr("Frequenza HSE (MHz)") }), num("hse", "0.001"));
  hseRow.style.display = cfg.source === "hse" ? "" : "none";
  const chk = (key, label) => h("label", { class: "chk" }, h("input", { type: "checkbox", checked: !!cfg[key], on: { change: (e) => { cfg[key] = e.target.checked; calc(); } } }), h("span", { text: tr(label) }));
  const body = h("div", { class: "clk" }, h("div", { class: "form-info", text: `${mcu} · ${file} · ${tr("massimo")} ${lim.max} MHz` }),
    h("label", { class: "clk-row" }, h("span", { text: tr("Sorgente") }), src), hseRow,
    ...(lim.family === "F1" ? [] : [chk("bypass", "HSE in bypass (Nucleo: clock dall'ST-LINK, onda quadra)")]),
    h("label", { class: "clk-row" }, h("span", { text: tr("SYSCLK richiesto (MHz)") }), num("target", "1")),
    ...(lim.family === "F1" ? [] : [chk("usb", "Privilegia 48 MHz per l'USB")]), out, err);
  calc();
  modal({ title: tr("Configuratore clock"), width: 560, body, buttons: [
    { label: tr("Annulla"), onClick: (c) => c(null) },
    { label: tr("Genera board_clock.h"), primary: true, onClick: async (c) => {
      if (!res || res.error) { err.textContent = tr((res && res.error) || "parametri mancanti"); return; }
      const { header } = cc.generate(res, { bypass: cfg.source === "hse" && cfg.bypass, mcu });
      await api.invoke("fs:write", { file, text: cc.embed(header, cfg) });
      if (S.fn.reloadFile) S.fn.reloadFile(file);
      toast(tr("Generato src/board_clock.h: includilo in main.c e chiama board_clock_init() per prima cosa"), "info", 9000); c(true);
    } }] });
}
export function initClock() { registerCommand("clock.config", "Configuratore clock (STM32 F1/F4)…", clockDialog); }
