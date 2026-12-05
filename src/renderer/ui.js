// Utility DOM: elementi, finestre di dialogo, menu contestuali, notifiche.
export const $ = (sel, root = document) => root.querySelector(sel);

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "on") for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k === "text") el.textContent = v;
    else if (k in el && k !== "list") el[k] = v;
    else el.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}

export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

let toastBox;
export function toast(msg, kind = "info", ms = 4000) {
  if (!toastBox) { toastBox = h("div", { id: "toasts" }); document.body.append(toastBox); }
  const t = h("div", { class: "toast " + kind, text: msg });
  toastBox.append(t);
  setTimeout(() => t.remove(), ms);
}

const overlay = () => document.getElementById("overlay");

export function modal({ title, body, buttons = [], width = 520, onClose }) {
  const ov = overlay();
  const back = h("div", { class: "modal-back" });
  const box = h("div", { class: "modal", style: { width: width + "px" } }, h("div", { class: "modal-title", text: title }), h("div", { class: "modal-body" }, body), h("div", { class: "modal-buttons" }));
  const close = (r) => { back.remove(); document.removeEventListener("keydown", onKey, true); if (onClose) onClose(r); };
  const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(null); } };
  for (const b of buttons) box.querySelector(".modal-buttons").append(h("button", { class: b.primary ? "primary" : "", text: b.label, on: { click: () => b.onClick(close) } }));
  back.append(box);
  back.addEventListener("mousedown", (e) => { if (e.target === back) close(null); });
  ov.append(back);
  document.addEventListener("keydown", onKey, true);
  setTimeout(() => { const f = box.querySelector("input,select,textarea"); if (f) f.focus(); }, 0);
  return { close, el: box };
}

/** fields: [{key,label,type:'text'|'number'|'select'|'info',value,options,hint,validate}] -> valori o null */
export function formDialog({ title, fields, okLabel = "OK", width = 520 }) {
  return new Promise((resolve) => {
    const inputs = {};
    const body = h("div", { class: "form" });
    const err = h("div", { class: "form-err" });
    for (const f of fields) {
      if (f.type === "info") { body.append(h("div", { class: "form-info", text: f.label })); continue; }
      let inp;
      if (f.type === "select") inp = h("select", {}, ...f.options.map((o) => h("option", { value: o.value ?? o, text: o.label ?? o, selected: (o.value ?? o) === f.value })));
      else if (f.type === "check") { inp = h("input", { type: "checkbox", checked: !!f.value }); inputs[f.key] = inp; body.append(h("label", { class: "chk" }, inp, h("span", { text: f.label }))); continue; }
      else if (f.type === "textarea") inp = h("textarea", { rows: f.rows || 4, spellcheck: false, placeholder: f.hint || "", class: "mono" }, f.value ?? "");
      else inp = h("input", { type: f.type || "text", value: f.value ?? "", placeholder: f.hint || "" });
      inputs[f.key] = inp;
      body.append(h("label", {}, h("span", { text: f.label }), inp));
    }
    body.append(err);
    const submit = (close) => {
      const out = {};
      for (const f of fields) {
        if (f.type === "info") continue;
        out[f.key] = f.type === "check" ? inputs[f.key].checked : inputs[f.key].value;
        const msg = f.validate ? f.validate(out[f.key]) : null;
        if (msg) { err.textContent = f.label + ": " + msg; inputs[f.key].focus(); return; }
      }
      close(out);
    };
    const m = modal({ title, body, width, buttons: [{ label: "Annulla", onClick: (c) => c(null) }, { label: okLabel, primary: true, onClick: submit }], onClose: resolve });
    body.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.tagName !== "SELECT" && e.target.tagName !== "TEXTAREA") { e.preventDefault(); submit(m.close); } });
  });
}

export const promptDialog = async (title, label, value = "", validate) => { const r = await formDialog({ title, fields: [{ key: "v", label, value, validate }] }); return r ? r.v : null; };

/** Ritorna l'indice del pulsante scelto o -1 */
export function choiceDialog(title, message, labels) {
  return new Promise((resolve) => {
    modal({ title, body: h("div", { class: "form-info", text: message }), buttons: labels.map((l, i) => ({ label: l, primary: i === 0, onClick: (c) => c(i) })), onClose: (r) => resolve(r === null || r === undefined ? -1 : r) });
  });
}

export function infoDialog(title, text) {
  return new Promise((resolve) => modal({ title, width: 640, body: h("pre", { class: "info-pre", text }), buttons: [{ label: "Chiudi", primary: true, onClick: (c) => c(true) }], onClose: resolve }));
}

let menuEl;
export function contextMenu(x, y, items) {
  closeMenu();
  menuEl = h("div", { class: "ctx", style: { left: x + "px", top: y + "px" } }, ...items.filter(Boolean).map((it) => (it === "-" ? h("div", { class: "ctx-sep" }) : h("div", { class: "ctx-item" + (it.disabled ? " disabled" : ""), title: it.hint || "", on: { click: () => { if (it.disabled) return; closeMenu(); it.run(); } } }, h("span", { text: it.label }), it.keys ? h("span", { class: "ctx-keys", text: it.keys }) : null))));
  document.body.append(menuEl);
  const r = menuEl.getBoundingClientRect();
  if (r.right > innerWidth) menuEl.style.left = Math.max(0, innerWidth - r.width - 4) + "px";
  if (r.bottom > innerHeight) menuEl.style.top = Math.max(0, innerHeight - r.height - 4) + "px";
  // chiude al clic FUORI dal menu (non sul mousedown di una voce: altrimenti il clic non arriva mai), con Esc o cambiando finestra
  const outside = (e) => { if (menuEl && menuEl.contains(e.target)) return; closeMenu(); };
  const esc = (e) => { if (e.key === "Escape") closeMenu(); };
  menuHandlers = { outside, esc };
  setTimeout(() => { if (!menuEl) return; document.addEventListener("mousedown", outside, true); document.addEventListener("keydown", esc, true); window.addEventListener("blur", closeMenu); window.addEventListener("resize", closeMenu); }, 0);
}
let menuHandlers = null;
export function closeMenu() {
  if (menuHandlers) { document.removeEventListener("mousedown", menuHandlers.outside, true); document.removeEventListener("keydown", menuHandlers.esc, true); window.removeEventListener("blur", closeMenu); window.removeEventListener("resize", closeMenu); menuHandlers = null; }
  if (menuEl) { menuEl.remove(); menuEl = null; }
}

export const stripAnsi = (s) => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\x1b\][^\x07]*\x07/g, "");
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

export function copyText(text, msg) { window.cannide.copy(text); toast(msg || "Copiato negli appunti", "info", 1800); }
