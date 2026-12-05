// Auto-test dell'interfaccia in inglese, delle Preferenze e dell'aggancio per trascinamento.
// Uso: CANNIDE_LANG=en CANNIDE_SELFTEST=./selftest-i18n xvfb-run -a npx electron . --no-sandbox --self-test=/tmp/out   (report in <out>/i18n-report.json)
const fs = require("fs"), path = require("path");
const fw = require("../../lib/firmware");
module.exports = (win) => {
  const out = (process.argv.find((a) => a.startsWith("--self-test=")) || "").slice(12) || "/tmp/cannide-i18n-test"; fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
  const proj = path.join(out, "proj");
  for (const [rel, c] of Object.entries(fw.generateProject({ name: "demo", target: "host" }).files)) { const p = path.join(proj, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c); }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ev = (c) => win.webContents.executeJavaScript(c, true);
  const until = async (c, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await ev(c)) return true; } catch (e) {} await sleep(250); } return false; };
  const shot = async (n) => { await sleep(700); fs.writeFileSync(path.join(out, n + ".png"), (await win.webContents.capturePage()).toPNG()); };
  const res = {}; const mouse = (t, x, y) => win.webContents.sendInputEvent({ type: t, x, y, button: "left", clickCount: 1 });
  win.webContents.once("did-finish-load", async () => {
    try {
      await sleep(1500); await until("!!window.__cannide");
      await ev(`__cannide.setWorkspace(${JSON.stringify(proj)})`); await sleep(800);
      await ev(`__cannide.openFile(${JSON.stringify(path.join(proj, "src/main.c"))})`); await sleep(800);
      await shot("e1-main");
      res.title = await ev("document.querySelector('.tab, #tabs')?.textContent.slice(0,80)");
      const en = require("../../lib/lang/en.json");
      const words = (t) => (String(t).toLowerCase().match(/[a-zà-ÿ]{3,}/g) || []);
      const enWords = new Set(Object.values(en).flatMap(words));
      const itWords = [...new Set(Object.keys(en).flatMap(words))].filter((w) => !enWords.has(w));
      const SCAN = `(()=>{const IT=new Set(${JSON.stringify(itWords)});const out=new Set();const chk=(t,pre)=>{for(const w of (String(t).toLowerCase().match(/[a-zà-ÿ]{3,}/g)||[]))if(IT.has(w)){out.add(pre+String(t).trim().slice(0,70));return;}};const tw=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);for(let n=tw.nextNode();n;n=tw.nextNode()){if(n.parentElement.closest('.cm-content,.cm-gutters,.out,#explorer,.tree,.tabs'))continue;chk(n.nodeValue,'');}for(const e of document.querySelectorAll('[title],[placeholder]'))chk((e.title||'')+' '+(e.placeholder||''),'@');return [...out];})()`;
      res.italianLeft = await ev(SCAN);
      res.screens = {};
      for (const c of ["palette", "keys.show", "env.doctor", "debug.configure", "fw.new", "git.open", "ai.open", "mcu.detect", "mcu.newStm32", "mcu.newPic", "cube.import", "hw.import", "search.inFiles", "debug.settings", "tc.add", "enc.menu", "xsa.open", "settings.kconfig", "view.toggleForm", "yocto.build", "debug.live", "debug.disasm", "debug.watch", "edit.gotoLine"]) {
        try { await ev(`setTimeout(()=>__cannide.runCommand(${JSON.stringify(c)}),0);0`); await sleep(900); const left = await ev(SCAN); if (left.length) res.screens[c] = left; await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); document.querySelectorAll('.modal-back').forEach(m=>m.remove()); 0"); await sleep(200); } catch (e) { res.screens[c] = ["ERR " + e.message]; }
      }
      // preferenze
      await ev("__cannide.runCommand('prefs.open')"); await sleep(600); await shot("e2-prefs");
      res.prefsTitle = await ev("document.querySelector('.modal-title').textContent");
      await ev("[...document.querySelectorAll('.pref-cat')].find(b=>/Text editor/.test(b.textContent)).click()"); await sleep(300);
      await ev("document.querySelector('.pref-row[data-key=tabSize] input').value='2'; document.querySelector('.pref-row[data-key=tabSize] input').dispatchEvent(new Event('change'))");
      await sleep(300);
      res.tabSize = await ev("__cannide.view().state.tabSize");
      await ev("{const s=document.querySelector('.pref-row[data-key=insertSpaces] select'); s.value='false'; s.dispatchEvent(new Event('change'))}"); await sleep(300);
      
      await ev("[...document.querySelectorAll('.pref-cat')].find(b=>/Colors|Colori/.test(b.textContent)).click()"); await sleep(300);
      await ev("{const i=document.querySelector('.pref-color input'); i.value='#ff0000'; i.dispatchEvent(new Event('input'))}"); await sleep(400);
      res.bg = await ev("getComputedStyle(document.body).getPropertyValue('--bg-editor').trim()");
      await shot("e3-colors");
      await ev("[...document.querySelectorAll('.pref-cat')].find(b=>/Text editor|Editor di testo/.test(b.textContent)).click()"); await sleep(300);
      await ev("{const s=document.querySelector('.pref-row[data-key=lineNumbers] input'); s.click()}"); await sleep(300);
      res.lineNumbersGutter = await ev("!!document.querySelector('.cm-lineNumbers')");
      await ev("document.querySelector('.pref-row[data-key=lineNumbers] input').click()"); await sleep(200);
      // cambio lingua
      await ev("document.querySelector('.pref-cat').click()"); await sleep(200);
      await ev("{const s=document.querySelector('.pref-row[data-key=language] select'); s.value='it'; s.dispatchEvent(new Event('change'))}"); await sleep(800);
      res.itTitle = await ev("document.querySelector('.modal-title').textContent");
      res.itLang = await ev("window.cannide.invoke('settings:get').then(s=>s.language)");
      await shot("e4-prefs-it");
      await ev("{const s=document.querySelector('.pref-row[data-key=language] select'); s.value='en'; s.dispatchEvent(new Event('change'))}"); await sleep(800);
      res.enTitle = await ev("document.querySelector('.modal-title').textContent");
      await ev("document.querySelector('.modal-buttons button').click()"); await sleep(300);
      // docking: finestra mobile trascinata sul pannello destro
      await ev("__cannide.dock.dockTo('plot','float',{rect:{x:420,y:150,w:600,h:340}}); 0"); await sleep(800);
      const r = await ev("(()=>{const t=document.querySelector('.float-win .fw-title').getBoundingClientRect(); const m=document.querySelector('#main').getBoundingClientRect(); return {x:t.left+40,y:t.top+8,tx:m.right-30,ty:m.top+200}})()");
      mouse("mouseMove", r.x, r.y); mouse("mouseDown", r.x, r.y);
      for (let i = 1; i <= 10; i++) { mouse("mouseMove", Math.round(r.x + (r.tx - r.x) * i / 10), Math.round(r.y + (r.ty - r.y) * i / 10)); await sleep(30); }
      await sleep(200); res.overlay = await ev("document.querySelector('.dock-drop')?.dataset.zone || null"); await shot("e5-dragging");
      mouse("mouseUp", r.tx, r.ty); await sleep(600);
      res.zoneAfter = await ev("__cannide.dock.zoneOfPanel('plot')");
      // drop in zona libera: resta mobile
      await ev("__cannide.dock.dockTo('plot','float',{rect:{x:420,y:150,w:600,h:340}}); 0"); await sleep(600);
      const r2 = await ev("(()=>{const t=document.querySelector('.float-win .fw-title').getBoundingClientRect(); return {x:t.left+40,y:t.top+8}})()");
      mouse("mouseMove", r2.x, r2.y); mouse("mouseDown", r2.x, r2.y); for (let i = 1; i <= 5; i++) { mouse("mouseMove", r2.x + 20 * i, r2.y + 10 * i); await sleep(30); } mouse("mouseUp", r2.x + 100, r2.y + 50); await sleep(400);
      res.zoneFree = await ev("__cannide.dock.zoneOfPanel('plot')");
      // menu nativo
      res.menu = await win.webContents.executeJavaScript("1").then(() => require("electron").Menu.getApplicationMenu().items.map((i) => i.label + ":" + i.submenu.items.length));
      res.fileMenu = require("electron").Menu.getApplicationMenu().items[0].submenu.items.map((i) => i.label).join("|");
      res.itCommands = await ev(`(()=>{const IT=/\\b(il|lo|la|gli|di|del|della|per|con|non|nel|sul|che|apri|salva|chiudi|cerca|imposta\\w*|avvia|ferma|esegui|compila|aggiungi|rimuovi|nome|valore|seleziona|riga|modifica|mostra|nascondi|annulla|scheda|pannello)\\b/i;return [...__cannide.commands.values()].map(c=>__cannide.tr(c.title)).filter(t=>IT.test(t));})()`);
    } catch (e) { res.error = String(e && e.stack || e); }
    const checks = [
      ["nessun errore", !res.error], ["titolo Preferences", res.prefsTitle === "Preferences"], ["tab size applicato all'editor", res.tabSize === 2], ["colore applicato", res.bg === "#ff0000"],
      ["numeri di riga disattivabili", res.lineNumbersGutter === false], ["cambio lingua a caldo", res.itTitle === "Preferenze" && res.enTitle === "Preferences" && res.itLang === "it"],
      ["trascinamento su zona: si aggancia", res.overlay === "right" && res.zoneAfter === "right"], ["trascinamento libero: resta mobile", res.zoneFree === "float"],
      ["nessun testo italiano nell'interfaccia", (res.italianLeft || []).length === 0 && Object.keys(res.screens || {}).length === 0], ["comandi tutti in inglese", (res.itCommands || []).length === 0],
      ["menu nativo in inglese", /^New File\|Open File/.test(res.fileMenu || "") && /Preferences/.test(res.fileMenu || "")],
    ].map(([name, ok]) => ({ name, ok }));
    res.checks = checks; res.failed = checks.filter((c) => !c.ok).map((c) => c.name);
    fs.writeFileSync(path.join(out, "i18n-report.json"), JSON.stringify(res, null, 1));
    require("electron").app.quit();
  });
};
