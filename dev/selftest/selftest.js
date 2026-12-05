// Collaudo automatico dell'IDE (solo sviluppo): avvia scenari reali nella finestra, salva schermate e un rapporto.
const fs = require("fs");
const path = require("path");
const fw = require("../../lib/firmware");


function makeFakeYocto(root) {
  const w = (rel, c = "", mode) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c, mode ? { mode } : undefined); return p; };
  fs.rmSync(root, { recursive: true, force: true });
  w("poky/oe-init-build-env", '_d="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"\nexport BUILDDIR="$1"\ncd "$1"\nexport PATH="$_d/bitbake/bin:$PATH"\n');
  w("poky/bitbake/bin/bitbake", `#!/bin/bash
echo "Loading cache: 100% |#####| Time: 0:00:00"
echo "NOTE: Resolving any missing task queue dependencies"
R=${root}/poky/meta/recipes-core
if [[ "$*" == *failme* ]]; then
  echo "NOTE: Running task 1 of 3 ($R/busybox/busybox_1.36.bb:do_fetch)"; sleep 0.2
  echo "NOTE: Running task 2 of 3 ($R/busybox/busybox_1.36.bb:do_compile)"; sleep 0.2
  echo "ERROR: busybox-1.36-r0 do_compile: Execution of 'run.do_compile' failed with exit code 1"
  echo "ERROR: Task ($R/busybox/busybox_1.36.bb:do_compile) failed with exit code '1'"
  echo "Summary: 1 task failed:"; exit 1
fi
i=0; for t in do_fetch do_unpack do_patch do_configure do_compile do_install; do i=$((i+1)); echo "NOTE: Running task $i of 6 ($R/busybox/busybox_1.36.bb:$t)"; sleep 0.35; done
echo "NOTE: Tasks Summary: Attempted 6 tasks of which 0 didn't need to be rerun and all succeeded."
`, 0o755);
  w("poky/meta/conf/layer.conf", 'BBFILE_COLLECTIONS += "core"\nLAYERSERIES_COMPAT_core = "scarthgap"\n');
  w("poky/meta/conf/machine/qemuarm.conf"); w("poky/meta/conf/machine/qemux86-64.conf"); w("poky/meta/conf/distro/poky.conf");
  w("poky/meta/recipes-core/images/core-image-minimal.bb", 'SUMMARY = "immagine minima"\nLICENSE = "MIT"\n');
  w("poky/meta/recipes-core/busybox/busybox_1.36.bb", 'SUMMARY = "busybox"\nLICENSE = "GPL-2.0-only"\n');
  w("poky/meta/recipes-extended/nano/nano_7.2.bb", 'SUMMARY = "nano"\nLICENSE = "GPL-3.0-only"\n');
  w("meta-cannide/conf/layer.conf", 'BBFILE_COLLECTIONS += "cannide"\nLAYERSERIES_COMPAT_cannide = "scarthgap"\nLAYERDEPENDS_cannide = "core"\n');
  const hello = w("meta-cannide/recipes-apps/hello/hello_1.0.bb", 'SUMMARY = "Hello"\nLICENSE = "MIT"\nSRC_URI = " \\\n    file://a.c \\\n    file://b.c \\\n"\ninherit cmake\nDEPENDS += "zlib"\n\ndo_install() {\n    install -d ${D}/x\n}\n');
  const local = w("build/conf/local.conf", 'MACHINE ??= "qemux86-64"\n# commento utente\n');
  const bbl = w("build/conf/bblayers.conf", `BBPATH = "\${TOPDIR}"\nBBLAYERS ?= " \\\n  ${root}/poky/meta \\\n  ${root}/meta-cannide \\\n"\n`);
  return { hello, local, bbl, layer: path.join(root, "meta-cannide") };
}

module.exports = (win, { app }) => {
  const arg = process.argv.find((a) => a.startsWith("--self-test="));
  const out = arg ? arg.split("=")[1] : "/tmp/selftest-out";
  fs.mkdirSync(out, { recursive: true });
  const proj = path.join(out, "proj");
  fs.rmSync(proj, { recursive: true, force: true });
  for (const [rel, c] of Object.entries(fw.generateProject({ name: "demo", target: "host" }).files)) { const p = path.join(proj, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c); }
  const samples = process.env.CANNIDE_SAMPLES || path.join(__dirname, "..", "samples");
  const report = [];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ev = (code) => win.webContents.executeJavaScript(code, true);
  const until = async (code, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await ev(code)) return true; } catch (e) { /* riprova */ } await sleep(250); } return false; };
  const shot = async (name) => { await sleep(900); const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(out, name + ".png"), img.toPNG()); };
  const step = async (name, fn) => { fs.writeFileSync(path.join(out, "current.txt"), name); try { const r = await fn(); const good = r === true || r === undefined || (r && r.ok === true); report.push({ name, ok: good, detail: r && r.info ? r.info : good ? "" : r }); fs.writeFileSync(path.join(out, "report.json"), JSON.stringify(report, null, 2)); if (process.env.CANNIDE_STOP_AFTER && name.includes(process.env.CANNIDE_STOP_AFTER)) { app.exit(0); } } catch (e) { report.push({ name, ok: false, detail: String(e.stack || e.message || e).slice(0, 400) }); } };
  const errors = [];
  win.webContents.on("console-message", (_e, level, message) => { if (level >= 3) errors.push(message.slice(0, 300)); });

  win.webContents.once("did-finish-load", async () => {
    await sleep(1200);
    await step("app caricata", async () => (await until("!!window.__cannide")) || "window.__cannide assente");
    await shot("01-welcome");
    await step("apri cartella progetto", async () => { await ev(`__cannide.setWorkspace(${JSON.stringify(proj)})`); return (await until(`document.querySelector('#tree').innerText.includes('CMakeLists.txt')`)) || "esplora risorse senza CMakeLists.txt"; });
    await step("preset CMake rilevati", async () => { const p = await ev("__cannide.S.presets.configure.join(',')"); return p.includes("asan") && p.includes("coverage") ? { ok: true, info: p } : "presets: " + p; });
    await step("apri e modifica src/main.c", async () => {
      await ev(`__cannide.openFile(${JSON.stringify(path.join(proj, "src/main.c"))})`);
      await until("__cannide.S.tabs.length===1 && __cannide.S.tabs[0].id===__cannide.S.activeId && __cannide.view().state.doc.length>0");
      await sleep(300);
      await ev(`(()=>{const v=__cannide.view(); v.dispatch({changes:{from:0,insert:'/* nota */\\n'}}); })()`);
      const dirty = await ev("__cannide.S.tabs[0].dirty");
      if (!dirty) return "la scheda non risulta modificata";
      await ev("__cannide.runCommand('file.save')");
      await until("!__cannide.S.tabs[0].dirty");
      return fs.readFileSync(path.join(proj, "src/main.c"), "utf8").startsWith("/* nota */") || "il file su disco non contiene la modifica";
    });
    await step("riaprire il file attivo non perde le modifiche non salvate", async () => {
      await ev(`__cannide.view().dispatch({changes:{from:0,insert:'X'}})`);
      await ev(`__cannide.openFile(${JSON.stringify(path.join(proj, "src/main.c"))})`);
      await sleep(300);
      const first = await ev("__cannide.view().state.doc.line(1).text");
      const dirty = await ev("__cannide.S.tabs[0].dirty");
      await ev(`__cannide.view().dispatch({changes:{from:0,to:1,insert:''}})`);
      return first.startsWith("X/*") && dirty ? true : "riga1=" + first + " dirty=" + dirty;
    });
    await step("multi-cursore (Alt+Maiusc+.) e duplica riga (Ctrl+D)", async () => {
      await ev(`(()=>{const v=__cannide.view(); const t=v.state.doc.toString(); const i=t.indexOf('include'); v.dispatch({selection:{anchor:i,head:i+7}}); v.focus();})()`);
      await ev("window.focus()");
      win.webContents.sendInputEvent({ type: "keyDown", keyCode: ".", modifiers: ["alt", "shift"] });
      win.webContents.sendInputEvent({ type: "keyUp", keyCode: ".", modifiers: ["alt", "shift"] });
      await sleep(400);
      const n = await ev("__cannide.view().state.selection.ranges.length");
      if (n < 2) return "cursori dopo Alt+Maiusc+.: " + n;
      await ev(`(()=>{const v=__cannide.view(); v.dispatch({selection:{anchor:0}});})()`);
      const before = await ev("__cannide.view().state.doc.lines");
      win.webContents.sendInputEvent({ type: "keyDown", keyCode: "D", modifiers: ["control"] });
      win.webContents.sendInputEvent({ type: "keyUp", keyCode: "D", modifiers: ["control"] });
      await sleep(400);
      const after = await ev("__cannide.view().state.doc.lines");
      await ev("__cannide.runCommand('edit.deleteLine')");
      return after === before + 1 ? true : `righe ${before} -> ${after}`;
    });
    await step("CMake configura + compila", async () => {
      const ok1 = await ev("__cannide.runCommand('cmake.configure')");
      if (!ok1) return "configure fallito";
      const ok2 = await ev("__cannide.runCommand('cmake.build')");
      return ok2 && fs.existsSync(path.join(proj, "build/debug/demo")) ? true : "build fallita o eseguibile assente";
    });
    await shot("02-build");

    // ---------------- debugger (gdb reale) ----------------
    const exe = path.join(proj, "build/debug/demo");
    await step("debug: breakpoint con clic nel margine", async () => {
      await ev(`__cannide.openFile(${JSON.stringify(path.join(proj, "src/main.c"))})`);
      await until("__cannide.S.tabs.some(t=>t.title==='main.c') && __cannide.view().state.doc.lines>=8");
      await ev("__cannide.S.fn.showSide('debug')");
      await sleep(300);
      // trova l'elemento del margine che corrisponde alla riga 7 (printf) e simula il clic
      const ok = await ev(`(()=>{ const v=__cannide.view(); const l=v.state.doc.line(7); const top=v.coordsAtPos(l.from).top; const els=[...document.querySelectorAll('.cm-bp-gutter .cm-gutterElement')]; const el=els.find(e=>top>=e.getBoundingClientRect().top-1 && top<e.getBoundingClientRect().bottom+1 && e.getBoundingClientRect().height>5 && e.getBoundingClientRect().height<30); if(!el) return false; el.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,clientX:el.getBoundingClientRect().left+4,clientY:el.getBoundingClientRect().top+4})); return true; })()`);
      if (!ok) return "elemento del margine non trovato: " + (await ev(`JSON.stringify({top: __cannide.view().coordsAtPos(__cannide.view().state.doc.line(7).from), lines: __cannide.view().state.doc.lines, els: [...document.querySelectorAll('.cm-bp-gutter .cm-gutterElement')].slice(0,12).map(e=>{const r=e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]}), active: __cannide.S.tabs.find(t=>t.id===__cannide.S.activeId).title, gutters: document.querySelectorAll('.cm-gutters').length})`));
      await sleep(300);
      const n = await ev("[...document.querySelectorAll('.cm-bp-gutter .bp-dot')].filter(e=>getComputedStyle(e.closest('.cm-gutterElement')).visibility!=='hidden').length");
      const stored = await ev("[...__cannide.D.bps.values()].map(m=>[...m.keys()]).flat().join(',')");
      return n === 1 && stored === "7" ? true : `marcatori=${n} salvati=${stored}`;
    });
    await step("debug: la finestra di configurazione si apre", async () => {
      await ev("setTimeout(() => __cannide.runCommand('debug.configure'), 0); 0");
      const ok = await until("!!document.querySelector('.modal-title') && document.querySelector('.modal-title').innerText==='Avvia debug'");
      await shot("09-debug-dialog");
      await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
      await sleep(300);
      return ok || "finestra non comparsa";
    });
    await step("debug: avvio, fermata al breakpoint, stack e variabili", async () => {
      const cfg = { type: "native", program: exe, cwd: proj, args: "" };
      await ev(`window.cannide.invoke('settings:set',{debugConfig:${JSON.stringify(cfg)}}).then(()=>{ __cannide.S.settings.debugConfig=${JSON.stringify(cfg)}; })`);
      await ev("__cannide.runCommand('debug.start')");
      const stopped = await until("__cannide.D.state==='stopped'", 20000);
      if (!stopped) return "nessuna fermata: " + (await ev("JSON.stringify({s:__cannide.D.state,a:__cannide.D.active})"));
      await sleep(900);
      const info = await ev(`JSON.stringify({line: __cannide.D.exec && __cannide.D.exec.line, func: __cannide.D.exec && __cannide.D.exec.func, execDom: document.querySelectorAll('.cm-exec-line').length, frames: [...document.querySelectorAll('#side-debug .frame-row .fn')].map(e=>e.textContent), vars: [...document.querySelectorAll('#side-debug .var-row')].length})`);
      const r = JSON.parse(info);
      await shot("10-debug-stopped");
      return r.line === 7 && r.func === "main" && r.execDom === 1 && r.frames.includes("main") ? true : "stato: " + info;
    });
    await step("debug: passo, registri, console gdb", async () => {
      await ev("__cannide.runCommand('debug.over')");
      await until("__cannide.D.state==='running' || __cannide.D.exec && __cannide.D.exec.line===8", 8000);
      await until("__cannide.D.state==='stopped' && __cannide.D.exec && __cannide.D.exec.line===8", 10000);
      const line = await ev("__cannide.D.exec && __cannide.D.exec.line");
      if (line !== 8) return "dopo il passo la riga è " + line;
      await ev("[...document.querySelectorAll('#side-debug summary')].find(s=>s.firstChild.textContent==='REGISTRI').click()");
      await sleep(800);
      const regs = await ev("document.querySelectorAll('#side-debug .reg-row').length");
      await ev("window.cannide.invoke('dbg:exec',{text:'info frame'})");
      await sleep(500);
      const outp = await ev("document.querySelector('#bottom').innerText");
      await shot("11-debug-step");
      return regs > 5 ? true : "registri: " + regs;
    });
    await step("debug: menu tasto destro sulla variabile cambia il formato solo di quella riga", async () => {
      await ev("(()=>{const i=document.querySelector('#side-debug input[placeholder^=\"Aggiungi espressione\"]'); i.value='255'; i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));})()");
      if (!(await until("[...document.querySelectorAll('#side-debug .var-row')].some(r=>r.dataset.exp==='255')", 8000))) return "espressione osservata non comparsa";
      const sel = "[...document.querySelectorAll('#side-debug .var-row')].find(r=>r.dataset.exp==='255')";
      const before = await ev(sel + ".querySelector('.vval').textContent");
      await ev(sel + ".dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:60,clientY:60}))");
      const items = await ev("JSON.stringify([...document.querySelectorAll('.ctx .ctx-item')].map(i=>i.textContent.trim()))");
      if (!/Esadecimale/.test(items) || !/Copia valore/.test(items)) return "voci del menu: " + items;
      await ev("[...document.querySelectorAll('.ctx .ctx-item')].find(i=>/Esadecimale/.test(i.textContent)).click()");
      const ok = await until("/^0xff$/i.test(" + sel + ".querySelector('.vval').textContent)", 6000);
      const saved = await ev("JSON.stringify(__cannide.S.settings.watchFmt||{})");
      if (!ok) return `valore dopo il menu: ${await ev(sel + ".querySelector('.vval').textContent")} (prima ${before})`;
      return /hex/.test(saved) ? true : "formato non salvato: " + saved;
    });
    await step("debug: continua fino alla fine e pulizia", async () => {
      await ev("__cannide.runCommand('debug.start')");
      const ended = await until("__cannide.D.active===false && __cannide.D.state==='idle'", 15000);
      const noExec = await ev("document.querySelectorAll('.cm-exec-line').length===0");
      return ended && noExec ? true : `terminata=${ended} senzaRiga=${noExec}`;
    });

    await step("debug: eseguibile senza simboli mostra la guida e non parte", async () => {
      const { spawnSync } = require("child_process");
      const nog = path.join(proj, "build/debug/demo-senza-simboli");
      const r = spawnSync("gcc", ["-O2", "-o", nog, path.join(proj, "src/main.c"), path.join(proj, "src/mathx.c"), "-I" + path.join(proj, "src")]);
      if (r.status !== 0) return "compilazione di prova fallita: " + String(r.stderr);
      const cfg = { type: "native", program: nog, cwd: proj, args: "" };
      // con un progetto aperto la configurazione di debug e' per-progetto (state.js getDebugConfig)
      await ev(`__cannide.setDebugConfig(${JSON.stringify(cfg)})`);
      await ev("setTimeout(() => __cannide.runCommand('debug.start'), 0); 0");
      const ok = await until("document.querySelector('.modal-title') && document.querySelector('.modal-title').innerText==='Debug: simboli di debug mancanti'", 15000);
      await shot("22-debug-senza-simboli");
      if (!ok) return "la finestra di guida non è comparsa";
      const text = await ev("document.querySelector('.modal-body').innerText");
      await ev("[...document.querySelectorAll('.modal-buttons button')].find(b=>b.textContent==='Annulla').click()");
      await sleep(500);
      const idle = await ev("__cannide.D.active===false && __cannide.D.state==='idle'");
      return idle && /simboli di debug/.test(text) && /-g/.test(text) ? true : "stato dopo Annulla: attivo=" + !idle;
    });

    await step("clangd attivo", async () => { await ev(`__cannide.openFile(${JSON.stringify(path.join(proj, "src/mathx.c"))})`); return (await until("__cannide.S.lspStatus.state==='ready'", 30000)) || "stato LSP: " + (await ev("JSON.stringify(__cannide.S.lspStatus)")); });
    await step("diagnostica clangd su errore introdotto", async () => {
      await ev(`(()=>{const v=__cannide.view(); v.dispatch({changes:{from:v.state.doc.length,insert:'\\nint broken(void){ return undefined_symbol; }\\n'}});})()`);
      const ok = await until("[...__cannide.S.problems.keys()].some(k=>k.startsWith('lsp:')) && [...__cannide.S.problems.values()].flat().some(p=>/undefined_symbol|undeclared/.test(p.message))", 20000);
      return ok || "nessuna diagnostica ricevuta: " + (await ev("JSON.stringify([...__cannide.S.problems.entries()]).slice(0,300)"));
    });
    await shot("03-diagnostics");
    await step("completamento clangd", async () => {
      const uri = "file://" + path.join(proj, "src/mathx.c");
      const r = await ev(`window.cannide.invoke('lsp:request',{method:'textDocument/completion',params:{textDocument:{uri:${JSON.stringify(uri)}},position:{line:0,character:0}}}).then(r=>JSON.stringify(r).length)`);
      return r > 50 ? true : "risposta di completamento vuota";
    });
    await step("hover clangd", async () => {
      const uri = "file://" + path.join(proj, "src/mathx.c");
      const r = await ev(`window.cannide.invoke('lsp:request',{method:'textDocument/hover',params:{textDocument:{uri:${JSON.stringify(uri)}},position:{line:2,character:5}}}).then(r=>JSON.stringify(r))`);
      return /mx_add|int/.test(r) ? true : "hover: " + r.slice(0, 200);
    });
    await step("apri XSA reale", async () => {
      const xsa = process.env.CANNIDE_XSA || path.join(samples, "demo.xsa");
      await ev(`__cannide.openFile(${JSON.stringify(xsa)})`);
      const ok = await until("document.querySelector('#view-host') && document.querySelector('#view-host').innerText.includes('xczu3eg')");
      return ok || "vista XSA senza dispositivo";
    });
    await shot("04-xsa");
    await step("DTS da XSA in editor grafico", async () => {
      await ev(`[...document.querySelectorAll('#view-host button')].find(b=>b.textContent.includes('Apri DTS processore')).click()`);
      await until("__cannide.S.tabs.some(t=>/-ps\\.dts$/.test(t.title))");
      await ev("__cannide.runCommand('view.toggleForm')");
      const ok = await until("document.querySelector('.dt-tree') && document.querySelector('.dt-tree').innerText.length>0");
      return ok || "form DTS non visibile";
    });
    await shot("05-dts-form");
    await step("modifica proprietà dal form DTS", async () => {
      const before = await ev("__cannide.view().state.doc.toString().length");
      await ev(`(()=>{const rows=[...document.querySelectorAll('.dt-tree .tree-row')]; rows[rows.length-1].click();})()`);
      await sleep(400);
      await ev(`(()=>{const i=document.querySelectorAll('.dt-props input.mono')[1]; i.value='"disabled"'; i.dispatchEvent(new Event('change'));})()`);
      await sleep(800);
      const after = await ev("__cannide.view().state.doc.toString().length");
      return after !== before ? true : "il testo non è cambiato dopo la modifica dal form";
    });
    await step("Kconfig: editor grafico su .config", async () => {
      await ev(`__cannide.openFile(${JSON.stringify(path.join(samples, "kconfig", ".config"))})`);
      await until("__cannide.S.tabs.some(t=>t.title==='.config')");
      await ev("__cannide.runCommand('view.toggleForm')");
      const ok = await until("document.querySelector('.kc-list') && document.querySelector('.kc-list').innerText.length>0", 8000);
      if (!ok) return "form Kconfig non visibile: " + (await ev("document.querySelector('#view-host').innerText.slice(0,200)"));
      await ev(`[...document.querySelectorAll('.kc-row.menu')][0].click()`);
      await sleep(400);
      return (await ev("document.querySelector('.kc-list').innerText")).includes("GPIO") || "voci GPIO assenti";
    });
    await shot("06-kconfig");

    // ---------------- Yocto (ambiente simulato) ----------------
    const yroot = path.join(out, "yocto");
    const Yf = makeFakeYocto(yroot);
    await step("yocto: layer, ricette e catalogo rilevati", async () => {
      await ev(`__cannide.setWorkspace(${JSON.stringify(yroot)})`);
      const ok = await until("__cannide.Y.info && __cannide.Y.info.buildDir && __cannide.Y.recipes.length>0", 15000);
      if (!ok) return "info Yocto non caricate";
      const j = JSON.parse(await ev("JSON.stringify({layers: __cannide.Y.info.layers.map(l=>l.collection), init: !!__cannide.Y.info.init, recipes: __cannide.Y.recipes.map(r=>r.name), images: __cannide.Y.catalog.images, machines: __cannide.Y.catalog.machines, warn: __cannide.Y.info.warnings})"));
      await ev("__cannide.S.fn.showSide('yocto')"); await sleep(400); await shot("12-yocto-side");
      return j.layers.join() === "core,cannide" && j.init && j.recipes.includes("hello") && j.recipes.includes("busybox") && j.images.includes("core-image-minimal") && j.machines.includes("qemuarm") && j.warn.length === 0 ? true : JSON.stringify(j);
    });
    await step("yocto: editor ricetta modifica SRC_URI e aggiunge variabile", async () => {
      await ev(`__cannide.S.fn.openRecipe(${JSON.stringify(Yf.hello)})`);
      if (!(await until("document.querySelector('#view-host .rv-box')"))) return "form ricetta non visibile";
      await ev(`(()=>{ const ta=[...document.querySelectorAll('#view-host .rv-box')].find(b=>b.innerText.includes('SRC_URI')).querySelector('textarea'); ta.value='file://a.c\\nfile://nuovo.c'; ta.dispatchEvent(new Event('change')); })()`);
      await sleep(900);
      let doc = await ev("__cannide.view().state.doc.toString()");
      if (!doc.includes("file://nuovo.c") || doc.includes("file://b.c")) return "SRC_URI non aggiornato";
      await ev(`(()=>{ const i=document.querySelectorAll('#view-host input.k')[0]; i.value='RDEPENDS:\${PN}'; const v=document.querySelectorAll('#view-host input.mono'); const val=[...v].find(x=>x.placeholder==='valori separati da spazio'); val.value='bash'; [...document.querySelectorAll('#view-host button')].find(b=>b.textContent==='Aggiungi').click(); })()`);
      await sleep(900);
      doc = await ev("__cannide.view().state.doc.toString()");
      await shot("13-yocto-recipe");
      return /RDEPENDS:\$\{PN\} \+?= "bash"|RDEPENDS:\$\{PN\} = "bash"/.test(doc) && doc.indexOf("RDEPENDS") < doc.indexOf("do_install()") ? true : "variabile non aggiunta: " + doc.slice(-200);
    });
    await step("yocto: editor immagine scrive il blocco in local.conf", async () => {
      await ev(`__cannide.S.fn.openForm(${JSON.stringify(Yf.local)})`);
      if (!(await until("document.querySelector('#view-host h2') && document.querySelector('#view-host h2').innerText.includes('Immagine')"))) return "form immagine non visibile";
      const setInput = (idx, val) => ev(`(()=>{ const i=document.querySelectorAll('#view-host .form input.mono')[${idx}]; i.value=${JSON.stringify(val)}; i.dispatchEvent(new Event('change')); })()`);
      await setInput(0, "qemuarm"); await sleep(700);
      await ev(`(()=>{ const s=document.querySelector('#view-host select'); s.value='core-image-minimal'; s.dispatchEvent(new Event('change')); })()`); await sleep(700);
      await ev(`(()=>{ const c=[...document.querySelectorAll('#view-host .feat input')].find(x=>x.nextSibling.textContent==='ssh-server-openssh'); c.checked=true; c.dispatchEvent(new Event('change')); })()`); await sleep(700);
      await ev(`(()=>{ const f=document.querySelector('#view-host .filter'); f.value='nano'; f.dispatchEvent(new Event('input')); })()`); await sleep(700);
      await ev(`[...document.querySelectorAll('#view-host .chip.res')].find(c=>c.textContent==='nano').click()`); await sleep(800);
      const doc = await ev("__cannide.view().state.doc.toString()");
      await shot("14-yocto-image");
      const need = ['MACHINE = "qemuarm"', "# cannide-image: core-image-minimal", 'IMAGE_INSTALL:append = " nano"', 'EXTRA_IMAGE_FEATURES += "ssh-server-openssh"', "# commento utente", 'MACHINE ??= "qemux86-64"'];
      const miss = need.filter((x) => !doc.includes(x));
      return miss.length ? "mancano: " + miss.join(" | ") + "\n" + doc : true;
    });
    await step("yocto: editor bblayers sposta e rimuove layer", async () => {
      await ev(`__cannide.S.fn.openForm(${JSON.stringify(Yf.bbl)})`);
      if (!(await until("document.querySelectorAll('#view-host .layer-row').length===2"))) return "layer non elencati";
      await ev(`[...document.querySelectorAll('#view-host .layer-row')][1].querySelectorAll('button')[0].click()`); await sleep(900);
      let doc = await ev("__cannide.view().state.doc.toString()");
      if (doc.indexOf("meta-cannide") > doc.indexOf("poky/meta")) return "ordine non cambiato";
      await shot("15-yocto-bblayers");
      await ev(`[...document.querySelectorAll('#view-host .layer-row')][0].querySelectorAll('button')[2].click()`); await sleep(900);
      doc = await ev("__cannide.view().state.doc.toString()");
      return !doc.includes("meta-cannide") && doc.includes("poky/meta") ? true : "rimozione non riuscita: " + doc;
    });
    await step("yocto: bitbake con barra di avanzamento e task", async () => {
      await ev("__cannide.S.fn.saveAll()"); await sleep(400);
      await ev("__cannide.runCommand('yocto.buildImage')");
      const mid = await until("__cannide.Y.bb && __cannide.Y.bb.running && __cannide.Y.bb.n>=2", 15000);
      if (!mid) return "build non avviata: " + (await ev("JSON.stringify(__cannide.Y.bb)"));
      await sleep(600); await shot("16-bitbake-running");
      const done = await until("__cannide.Y.bb && !__cannide.Y.bb.running", 20000);
      const b = JSON.parse(await ev("JSON.stringify({n:__cannide.Y.bb.n,total:__cannide.Y.bb.total,code:__cannide.Y.bb.code,tasks:__cannide.Y.bb.tasks.map(t=>t.task+':'+t.status)})"));
      await shot("17-bitbake-done");
      return done && b.code === 0 && b.n === 6 && b.total === 6 && b.tasks.length === 6 && b.tasks.every((x) => x.endsWith(":done")) ? true : JSON.stringify(b);
    });
    await step("yocto: build fallita segnala il task e l'errore", async () => {
      await ev("__cannide.runBitbake('failme')");
      const done = await until("__cannide.Y.bb && __cannide.Y.bb.label==='failme' && !__cannide.Y.bb.running", 15000);
      const b = JSON.parse(await ev("JSON.stringify({code:__cannide.Y.bb.code,errors:__cannide.Y.bb.errors,tasks:__cannide.Y.bb.tasks.map(t=>t.task+':'+t.status)})"));
      return done && b.code === 1 && b.errors >= 1 && b.tasks.some((x) => x === "do_compile:failed") ? true : JSON.stringify(b);
    });
    await step("yocto: nuova ricetta e bbappend", async () => {
      const r = await ev(`window.cannide.invoke('yo:newrecipe',{layer:${JSON.stringify(Yf.layer)},name:'ciao',version:'0.1',category:'apps',license:'MIT',srcUri:'file://ciao.c'})`);
      if (r.error) return r.error;
      const b = await ev(`window.cannide.invoke('yo:newbbappend',{layer:${JSON.stringify(Yf.layer)},name:'busybox'})`);
      if (b.error) return b.error;
      const bad = await ev(`window.cannide.invoke('yo:newrecipe',{layer:${JSON.stringify(Yf.layer)},name:'../evil',version:'1',category:'x',license:'MIT'})`);
      return fs.existsSync(r.file) && fs.readFileSync(r.file, "utf8").includes('LICENSE = "MIT"') && fs.existsSync(b.file) && bad.error ? true : "file mancanti o nome pericoloso accettato";
    });

    await step("palette comandi e apertura rapida", async () => {
      await ev("__cannide.runCommand('quickopen')");
      await sleep(600);
      await ev(`(()=>{const i=document.querySelector('.pal-in'); i.value='busybox'; i.dispatchEvent(new Event('input'));})()`);
      await sleep(600);
      const txt = await ev("document.querySelector('.pal-list').innerText");
      await shot("07-quickopen");
      await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
      return txt.includes("busybox") || "quick open senza risultati: " + txt;
    });
    await step("ricerca nei file", async () => {
      const r = await ev(`window.cannide.invoke('search:files',{root:${JSON.stringify(proj)},query:'mx_add',regex:false,caseSensitive:false,wholeWord:false}).then(r=>r.hits.length)`);
      return r >= 2 ? { ok: true, info: r + " risultati" } : "troppo pochi risultati: " + r;
    });
    await step("tema chiaro", async () => { await ev("__cannide.runCommand('theme.toggle')"); await sleep(300); await ev(`__cannide.openFile(${JSON.stringify(path.join(proj, "src/main.c"))})`); await sleep(400); await shot("08-light"); await ev("__cannide.runCommand('theme.toggle')"); return true; });

    // ---------------- ambiente di sviluppo (generatore CMake, doctor) ----------------
    await step("ambiente: verifica strumenti", async () => {
      const d = await ev("window.cannide.invoke('env:doctor')");
      const by = Object.fromEntries(d.tools.map((t) => [t.id, t]));
      return by.cmake.found && by.cc.found && by.cmake.version.includes("cmake") && d.generator ? true : JSON.stringify(d).slice(0, 300);
    });
    const nb = path.join(out, "bin-senza-ninja");
    fs.rmSync(nb, { recursive: true, force: true }); fs.mkdirSync(nb);
    for (const f of fs.readdirSync("/usr/bin")) if (f !== "ninja") { try { fs.symlinkSync(path.join("/usr/bin", f), path.join(nb, f)); } catch (e) { /* duplicato */ } }
    const mkProj = (name, withNinja) => { const d = path.join(out, name); fs.rmSync(d, { recursive: true, force: true }); for (const [rel, c] of Object.entries(fw.generateProject({ name: "demo", target: "host" }).files)) { const p = path.join(d, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c); } if (withNinja) { const pp = path.join(d, "CMakePresets.json"); const j = JSON.parse(fs.readFileSync(pp, "utf8")); for (const c of j.configurePresets) if (!c.inherits) c.generator = "Ninja"; fs.writeFileSync(pp, JSON.stringify(j, null, 2)); } return d; };
    await step("ambiente: senza Ninja si usa make e la build riesce", async () => {
      const p2 = mkProj("proj-noninja", false);
      await ev(`window.cannide.invoke('settings:set',{toolchains:[{name:'senza-ninja',extraEnv:{PATH:${JSON.stringify(nb)}}}]}).then(()=>{__cannide.S.settings.toolchains=[{name:'senza-ninja',extraEnv:{PATH:${JSON.stringify(nb)}}}]; return window.cannide.invoke('tc:activate',{name:'senza-ninja'})})`);
      const d = await ev("window.cannide.invoke('env:doctor')");
      if (d.generator !== "Unix Makefiles") return "generatore rilevato: " + d.generator;
      await ev(`__cannide.setWorkspace(${JSON.stringify(p2)})`);
      const ok = await ev("__cannide.runCommand('cmake.build')"); // configura da solo perché la cartella build non esiste
      return ok && fs.existsSync(path.join(p2, "build/debug/Makefile")) && !fs.existsSync(path.join(p2, "build/debug/build.ninja")) && fs.existsSync(path.join(p2, "build/debug/demo")) ? true : "build non riuscita o generatore sbagliato";
    });
    await step("ambiente: preset con Ninja e Ninja assente propongono la correzione", async () => {
      const p3 = mkProj("proj-ninja-preset", true);
      await ev(`__cannide.setWorkspace(${JSON.stringify(p3)})`);
      await ev("setTimeout(() => __cannide.runCommand('cmake.configure'), 0); 0");
      const dlg = await until("document.querySelector('.modal-title') && document.querySelector('.modal-title').innerText==='Generatore CMake non disponibile'", 25000);
      await shot("18-generatore-mancante");
      if (!dlg) return "la finestra di diagnosi non è comparsa";
      await ev("document.querySelector('.modal-buttons button.primary').click()");
      let ok = false; // attende che la riconfigurazione automatica produca il Makefile
      for (let i = 0; i < 120 && !ok; i++) { ok = fs.existsSync(path.join(p3, "build/debug/Makefile")); if (!ok) await sleep(250); }
      const j = JSON.parse(fs.readFileSync(path.join(p3, "CMakePresets.json"), "utf8"));
      return ok && !j.configurePresets.some((c) => c.generator) ? true : "correzione non applicata: Makefile=" + ok;
    });
    await step("ambiente: la finestra di verifica si apre", async () => {
      await ev("setTimeout(() => __cannide.runCommand('env.doctor'), 0); 0");
      const ok = await until("document.querySelector('.modal-title') && document.querySelector('.modal-title').innerText==='Ambiente di sviluppo'", 15000);
      await shot("19-doctor");
      await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
      await ev("window.cannide.invoke('tc:activate',{name:''})");
      return ok || "finestra non comparsa";
    });


    // ---------------- menu del tasto destro e generatore CMake ----------------
    const ctx = (sel, pt = "{x: r.left + r.width/2, y: r.top + r.height/2}") => ev(`(()=>{ const el=document.querySelector(${JSON.stringify(sel)}); if(!el) return false; const r=el.getBoundingClientRect(); const p=${pt}; el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:p.x,clientY:p.y,button:2})); return true; })()`);
    const menuItems = () => ev("[...document.querySelectorAll('.ctx .ctx-item')].map(e=>e.innerText.split(/\\n|\\t/)[0].trim())");
    // clic REALE (mouseDown + mouseUp) sulla voce: un clic simulato via codice non avrebbe rivelato la chiusura del menu al mousedown
    const menuClick = async (label) => {
      const r = await ev(`(()=>{ const it=[...document.querySelectorAll('.ctx .ctx-item')].find(e=>e.innerText.split(/\\n|\\t/)[0].trim()===${JSON.stringify(label)}); if(!it) return null; const b=it.getBoundingClientRect(); return {x:Math.round(b.left+b.width/2), y:Math.round(b.top+b.height/2)}; })()`);
      if (!r) return false;
      win.webContents.sendInputEvent({ type: "mouseMove", x: r.x, y: r.y });
      win.webContents.sendInputEvent({ type: "mouseDown", x: r.x, y: r.y, button: "left", clickCount: 1 });
      win.webContents.sendInputEvent({ type: "mouseUp", x: r.x, y: r.y, button: "left", clickCount: 1 });
      await sleep(250);
      return true;
    };
    const paste = () => ev("window.cannide.paste()");
    await step("tasto destro: Output (copia riga, tutto, pulisci)", async () => {
      await ev("__cannide.runCommand('panel.output')"); await sleep(300);
      await ev("document.querySelector('#bottom .out').textContent='riga uno\\nriga due\\nriga tre'");
      const pt = "(()=>{ const n=el.firstChild; const rg=document.createRange(); rg.setStart(n,12); rg.setEnd(n,13); const b=rg.getBoundingClientRect(); return {x:b.left+2,y:b.top+b.height/2}; })()";
      await ctx("#bottom .out", pt);
      const it = await menuItems();
      for (const need of ["Copia", "Copia riga", "Seleziona tutto", "Copia tutto il contenuto", "Pulisci pannello"]) if (!it.includes(need)) return "voce mancante «" + need + "»: " + it.join(" | ");
      await menuClick("Copia riga");
      if ((await paste()) !== "riga due") return "Copia riga ha copiato: " + JSON.stringify(await paste());
      await ctx("#bottom .out", pt); await menuClick("Copia tutto il contenuto");
      if ((await paste()) !== "riga uno\nriga due\nriga tre") return "Copia tutto: " + JSON.stringify(await paste());
      await shot("20-menu-output");
      await ctx("#bottom .out", pt); await menuClick("Pulisci pannello"); await sleep(200);
      return (await ev("document.querySelector('#bottom .out').textContent")) === "" ? true : "il pannello non è stato pulito";
    });
    await step("tasto destro: Problemi (messaggio e percorso)", async () => {
      await ev("__cannide.setProblems('prova', [{file:'/x/y.c',line:3,col:4,severity:'error',message:'boom: errore di prova',source:'test'}]); __cannide.runCommand('panel.problems')"); await sleep(400);
      const rowCtx = () => ev(`(()=>{ const el=[...document.querySelectorAll('#bottom .prob-row')].find(r=>r.dataset.copy==='boom: errore di prova'); if(!el) return false; const r=el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+20,clientY:r.top+5,button:2})); return true; })()`);
      if (!(await rowCtx())) return "riga non trovata";
      const it = await menuItems();
      if (!it.includes("Copia questa riga") || !it.includes("Copia percorso e riga")) return it.join(" | ");
      await menuClick("Copia percorso e riga");
      if ((await paste()) !== "/x/y.c:3:4") return "percorso: " + (await paste());
      await rowCtx(); await menuClick("Copia questa riga");
      await ev("__cannide.setProblems('prova', [])");
      return (await paste()) === "boom: errore di prova" ? true : "messaggio: " + (await paste());
    });
    await step("tasto destro: editor (taglia, copia, incolla, voci CLion)", async () => {
      await ev(`__cannide.openFile(${JSON.stringify(path.join(out, "proj-ninja-preset/src/main.c"))})`);
      await until("__cannide.S.tabs.some(t=>t.title==='main.c' && t.id===__cannide.S.activeId)");
      await sleep(400);
      await ev(`(()=>{ const v=__cannide.view(); const i=v.state.doc.toString().indexOf('mx_add'); v.dispatch({selection:{anchor:i,head:i+6}}); })()`);
      const pt = "(()=>{ const v=__cannide.view(); const i=v.state.doc.toString().indexOf('mx_add')+3; const c=v.coordsAtPos(i); return {x:c.left+1,y:(c.top+c.bottom)/2}; })()";
      await ctx(".cm-content", pt);
      const it = await menuItems();
      for (const need of ["Taglia", "Copia", "Incolla", "Seleziona tutto", "Vai alla definizione", "Trova riferimenti", "Rinomina simbolo…", "Formatta documento", "Imposta/rimuovi breakpoint", "Copia percorso del file"]) if (!it.includes(need)) return "voce mancante «" + need + "»: " + it.join(" | ");
      await shot("21-menu-editor");
      await menuClick("Copia");
      if ((await paste()) !== "mx_add") return "Copia: " + (await paste());
      const before = await ev("__cannide.view().state.doc.length");
      await ctx(".cm-content", pt); await menuClick("Taglia");
      const after = await ev("__cannide.view().state.doc.length");
      if (after !== before - 6) return `Taglia: ${before} -> ${after}`;
      await ctx(".cm-content", "(()=>{ const v=__cannide.view(); const c=v.coordsAtPos(v.state.selection.main.head); return {x:c.left+1,y:(c.top+c.bottom)/2}; })()"); await menuClick("Incolla");
      return (await ev("__cannide.view().state.doc.length")) === before ? true : "Incolla non ha ripristinato il testo";
    });
    await step("tasto destro: scheda e campo di testo", async () => {
      await ctx(".tab.active");
      const it = await menuItems();
      if (!["Chiudi", "Chiudi le altre", "Chiudi tutte", "Copia percorso"].every((x) => it.includes(x))) return it.join(" | ");
      const tabPath = await ev("__cannide.S.tabs.find(t=>t.id===__cannide.S.activeId).path");
      await menuClick("Copia percorso");
      if ((await paste()) !== tabPath) return "percorso scheda: " + (await paste());
      await ev("__cannide.runCommand('panel.problems')"); await sleep(300);
      await ev("window.cannide.copy('testo incollato')");
      await ctx("#bottom .filter"); await menuClick("Incolla"); await sleep(200);
      return (await ev("document.querySelector('#bottom .filter').value")) === "testo incollato" ? true : "campo: " + (await ev("document.querySelector('#bottom .filter').value"));
    });
    await step("generatore CMake: scelta manuale e valore non valido", async () => {
      const r1 = await ev(`window.cannide.invoke('cmake:setGenerator',{root:${JSON.stringify(path.join(out, "proj-ninja-preset"))},generator:'Unix Makefiles'})`);
      const d1 = await ev("window.cannide.invoke('env:doctor')");
      const bad = await ev("window.cannide.invoke('cmake:setGenerator',{generator:'Generatore; rm -rf /'})");
      await ev(`window.cannide.invoke('cmake:setGenerator',{root:${JSON.stringify(path.join(out, "proj-ninja-preset"))},generator:'auto'})`);
      const d2 = await ev("window.cannide.invoke('env:doctor')");
      const msb = await ev(`window.cannide.invoke('env:analyze',{text:"<CL Condition=\\"'%(ClCompile.CompilerIteration)' == ''\\"",code:1})`);
      return r1.generator === "Unix Makefiles" && d1.generator === "Unix Makefiles" && bad.error && d2.generator !== "Unix Makefiles" && msb.msbuild ? true : JSON.stringify({ r1, g1: d1.generator, bad, g2: d2.generator, msb });
    });

    await step("clangd: nessun avviso sulla configurazione .clangd generata", async () => {
      const w = await ev("JSON.stringify([...__cannide.S.problems.values()].flat().filter(p=>p.source==='clangd-config'))");
      return w === "[]" ? true : w;
    });
    // ---------------- 0.13: tasti, segnalibri, codifiche, selezione a blocco, live watch ----------------
    const key = async (code, mods) => { win.webContents.sendInputEvent({ type: "keyDown", keyCode: code, modifiers: mods }); win.webContents.sendInputEvent({ type: "char", keyCode: code, modifiers: mods }); win.webContents.sendInputEvent({ type: "keyUp", keyCode: code, modifiers: mods }); await sleep(250); };
    await step("0.13: accordo Ctrl+K Ctrl+C commenta la riga", async () => {
      await ev("__cannide.runCommand('debug.stop')"); await sleep(500);
      const f = path.join(out, "tasti.c"); fs.writeFileSync(f, "int a;\nint b;\nint c;\n");
      await ev(`__cannide.openFile(${JSON.stringify(f)})`); await until("__cannide.S.tabs.some(t=>t.title==='tasti.c')");
      await ev("(()=>{const v=__cannide.view(); v.dispatch({selection:{anchor:7}}); v.focus();})()"); await ev("window.focus()");
      await key("K", ["control"]); await key("C", ["control"]);
      const t = await ev("__cannide.view().state.doc.line(2).text");
      return /^\/\/\s*int b;/.test(t) ? true : "riga: " + t;
    });
    await step("0.13: segnalibri (aggiungi, naviga, persistono)", async () => {
      await ev("(()=>{const v=__cannide.view(); v.dispatch({selection:{anchor:0}});})()");
      await ev("__cannide.runCommand('bm.toggle')");
      await ev("(()=>{const v=__cannide.view(); v.dispatch({selection:{anchor:v.state.doc.line(3).from}});})()");
      await ev("__cannide.runCommand('bm.toggle')"); await sleep(300);
      const n = await ev("document.querySelectorAll('.cm-bm-gutter .bm-flag').length");
      await ev("(()=>{const v=__cannide.view(); v.dispatch({selection:{anchor:0}});})()");
      await ev("__cannide.runCommand('bm.next')"); await sleep(200);
      const ln = await ev("(()=>{const v=__cannide.view(); return v.state.doc.lineAt(v.state.selection.main.head).number})()");
      const saved = await ev("JSON.stringify(__cannide.S.settings.bookmarks)");
      return n >= 2 && ln === 3 && /tasti\.c":\[1,3\]/.test(saved) ? true : `flag=${n} riga=${ln} salvati=${saved}`;
    });
    await step("0.13: selezione a blocco (Alt+Maiusc+frecce)", async () => {
      await ev("(()=>{const v=__cannide.view(); v.dispatch({selection:{anchor:0}}); v.focus();})()");
      await key("Right", ["alt", "shift"]); await key("Right", ["alt", "shift"]); await key("Down", ["alt", "shift"]); await key("Down", ["alt", "shift"]);
      const r = await ev("__cannide.view().state.selection.ranges.map(r=>[r.from,r.to]).join(';')");
      return r.split(";").length === 3 ? true : "intervalli: " + r;
    });
    await step("0.13: visualizza spazi e minimappa si attivano senza errori", async () => {
      await ev("__cannide.runCommand('view.whitespace')"); await ev("__cannide.runCommand('view.minimap')"); await sleep(600);
      const ok = await ev("!!document.querySelector('.cm-minimap-gutter, .cm-minimap-host, [class*=minimap]')");
      await shot("11-minimappa");
      await ev("__cannide.runCommand('view.whitespace')"); await ev("__cannide.runCommand('view.minimap')");
      return ok ? true : "minimappa non presente nel DOM";
    });
    await step("0.13: codifica Windows-1252 rilevata, riaperta e salvata in UTF-8", async () => {
      const f = path.join(out, "latin.txt"); fs.writeFileSync(f, Buffer.from("perch\xe9 citt\xe0 €".replace("€", "\x80"), "latin1"));
      await ev(`__cannide.openFile(${JSON.stringify(f)})`); await until("__cannide.S.tabs.some(t=>t.title==='latin.txt')");
      const enc = await ev("__cannide.S.tabs.find(t=>t.title==='latin.txt').enc");
      const txt = await ev("__cannide.view().state.doc.toString()");
      if (!/perché città/.test(txt)) return `testo: ${txt} enc=${enc}`;
      await ev("(async()=>{const t=__cannide.S.tabs.find(t=>t.title==='latin.txt'); await __cannide.S.fn.reopenWithEncoding(t,'iso-8859-1');})()"); await sleep(400);
      await ev("(()=>{const t=__cannide.S.tabs.find(t=>t.title==='latin.txt'); t.enc='utf8'; __cannide.view().dispatch({changes:{from:0,insert:'x'}});})()");
      await ev("__cannide.runCommand('file.save')"); await sleep(500);
      const raw = fs.readFileSync(f);
      return raw.toString("utf8").startsWith("xperché città") ? { ok: true, info: "enc rilevata: " + enc } : "byte salvati: " + raw.toString("hex");
    });
    await step("0.13: finestra scorciatoie e opzioni di compilazione si aprono", async () => {
      await ev("setTimeout(() => __cannide.runCommand('keys.show'), 0); 0");
      const a = await until("!!document.querySelector('.modal-title') && document.querySelector('.modal-title').innerText==='Scorciatoie da tastiera'", 5000);
      const rows = await ev("document.querySelectorAll('.key-row').length"); await shot("12-scorciatoie");
      await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))"); await sleep(300);
      await ev("setTimeout(() => __cannide.runCommand('build.options'), 0); 0");
      const b = await until("!!document.querySelector('.modal-title') && document.querySelector('.modal-title').innerText.startsWith('Opzioni di compilazione')", 5000);
      await shot("13-opzioni-build");
      await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))"); await sleep(300);
      return a && b && rows > 50 ? true : `scorciatoie=${a} righe=${rows} opzioni=${b}`;
    });
    await step("0.13: rilevamento strumenti e scansione Vitis via IPC", async () => {
      const d = await ev("window.cannide.invoke('tools:detect')");
      const vw = path.join(out, "vitis-ws");
      fs.mkdirSync(path.join(vw, "pl", "hw"), { recursive: true }); fs.mkdirSync(path.join(vw, "app", "src"), { recursive: true });
      fs.writeFileSync(path.join(vw, "pl", "vitis-comp.json"), JSON.stringify({ name: "pl", type: "PLATFORM" })); fs.writeFileSync(path.join(vw, "app", "vitis-comp.json"), JSON.stringify({ name: "app", type: "HOST", platform: "pl" })); fs.writeFileSync(path.join(vw, "app", "src", "main.c"), "int main(){return 0;}");
      fs.mkdirSync(path.join(vw, "_ide"), { recursive: true });
      const sc = await ev(`window.cannide.invoke('vitis:scan',{root:${JSON.stringify(vw)}})`);
      const pr = await ev(`window.cannide.invoke('program:prepare',{tool:'openocd',configs:['interface/stlink.cfg'],file:'a.elf'})`);
      return d.tools.length > 20 && sc.components && sc.components.length === 2 && pr.cmd === "openocd" ? true : JSON.stringify({ t: d.tools.length, sc: sc && sc.components && sc.components.length, pr });
    });
    await step("0.13: live watch: il valore cambia mentre il programma gira", async () => {
      const ld = path.join(out, "live"); fs.mkdirSync(ld, { recursive: true });
      const src = path.join(__dirname, "..", "..", "test", "fixtures", "live", "live.c"); fs.copyFileSync(src, path.join(ld, "live.c"));
      const { spawnSync } = require("child_process");
      const c = spawnSync("gcc", ["-g", "-O0", "-o", path.join(ld, "live"), path.join(ld, "live.c")]);
      if (c.status !== 0) return "gcc: " + c.stderr;
      const cfg = { type: "native", program: path.join(ld, "live"), cwd: ld, args: "", ignoreNoSymbols: true };
      await ev(`window.cannide.invoke('settings:set',{debugConfig:${JSON.stringify(cfg)},breakpoints:[]}).then(()=>{ __cannide.S.settings.debugConfig=${JSON.stringify(cfg)}; })`);
      await ev("__cannide.D.bps.clear()");
      await ev("setTimeout(() => __cannide.runCommand('debug.start'), 0); 0");
      if (!(await until("__cannide.D.active && __cannide.D.state==='running'", 15000))) { await shot("14-live-errore"); return "non in esecuzione: " + (await ev("JSON.stringify({s:__cannide.D.state,a:__cannide.D.active,m:document.querySelector('.modal-title')&&document.querySelector('.modal-title').innerText})")); }
      await ev("window.cannide.invoke('dbg:live',{op:'add',expr:'counter',fmt:'natural'})");
      const num = "(()=>{const l=__cannide.D.live; const it=l&&l.items[0]; return it&&it.node&&/^\\d+$/.test(it.node.text)?Number(it.node.text):-1})()";
      if (!(await until(num + ">=0", 12000))) return "nessun valore: " + (await ev("JSON.stringify(__cannide.D.live)"));
      const a = await ev(num); await sleep(1500); const b = await ev(num);
      const state = await ev("__cannide.D.state");
      await shot("14-live");
      await ev("__cannide.runCommand('debug.stop')"); await sleep(500);
      return b > a && state === "running" ? { ok: true, info: `${a} -> ${b}` } : `a=${a} b=${b} stato=${state}`;
    });
    await step("0.15: grafico live (tasto destro → Aggiungi al grafico) e pannelli agganciabili", async () => {
      const ld = path.join(out, "live");
      const cfg = { type: "native", program: path.join(ld, "live"), cwd: ld, args: "", ignoreNoSymbols: true };
      await ev(`window.cannide.invoke('settings:set',{debugConfig:${JSON.stringify(cfg)},breakpoints:[]}).then(()=>{ __cannide.S.settings.debugConfig=${JSON.stringify(cfg)}; })`);
      await ev("__cannide.D.bps.clear()");
      await ev("setTimeout(() => __cannide.runCommand('debug.start'), 0); 0");
      if (!(await until("__cannide.D.active && __cannide.D.state==='running'", 15000))) return "non in esecuzione";
      await ev("window.cannide.invoke('dbg:live',{op:'add',expr:'counter',fmt:'natural'}); window.cannide.invoke('dbg:live',{op:'add',expr:'temperature',fmt:'natural'}); window.cannide.invoke('dbg:live',{op:'add',expr:'cfg',fmt:'natural'}); 0");
      if (!(await until("document.querySelectorAll('#side-debug .var-row[data-exp=\"counter\"]').length>0", 12000))) return "riga live non comparsa";
      const menu = async (sel, label) => {
        await ev(`document.querySelector(${JSON.stringify(sel)}).dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:80,clientY:80}))`);
        const ok = await ev(`(()=>{const i=[...document.querySelectorAll('.ctx .ctx-item')].find(i=>${label}.test(i.textContent)); if(!i) return JSON.stringify([...document.querySelectorAll('.ctx .ctx-item')].map(i=>i.textContent)); i.click(); return 'ok'})()`);
        return ok;
      };
      let r = await menu('#side-debug .var-row[data-exp="counter"]', "/Aggiungi al grafico/"); if (r !== "ok") return "menu counter: " + r;
      r = await menu('#side-debug .var-row[data-exp="temperature"]', "/Aggiungi al grafico/"); if (r !== "ok") return "menu temperature: " + r;
      if (!(await until("__cannide.dock.zoneOfPanel('plot')==='bottom' && document.querySelector('.ptab[data-name=\"dock-plot\"]')", 4000))) return "il pannello Grafico non è nel pannello inferiore";
      if (!(await until("[...__cannide.plot.tracks.values()].every(t=>t.s.length>=2)", 8000))) return "campioni non registrati: " + (await ev("JSON.stringify([...__cannide.plot.tracks.values()].map(t=>[t.key,t.s.length]))"));
      await sleep(800);
      const nonblank = await ev("(()=>{const c=document.querySelector('.plot-canvas'); const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data; const seen=new Set(); for(let i=0;i<d.length;i+=4*7){seen.add(d[i]+','+d[i+1]+','+d[i+2]);} return seen.size})()");
      if (nonblank < 4) return "canvas vuoto: " + nonblank;
      await shot("15-plot-basso");
      // campi di una struct
      r = await menu('#side-debug .var-row[data-exp="cfg"]', "/campi numerici/"); if (r !== "ok") return "menu cfg: " + r;
      const keys = await ev("JSON.stringify([...__cannide.plot.tracks.keys()])");
      if (!/cfg\.x/.test(keys) || !/cfg\.gain/.test(keys)) return "campi di struct non aggiunti: " + keys;
      // docking: destra, finestra mobile, ritorno
      await ev("__cannide.dock.dockTo('plot','right')"); await sleep(300);
      if (await ev("getComputedStyle(document.querySelector('#dock-right')).display") === "none") return "pannello destro non visibile";
      await shot("15-plot-destra");
      await ev("__cannide.dock.dockTo('live','float')"); await sleep(300);
      if (!(await ev("!!document.querySelector('.float-win[data-panel=\"live\"] .var-row')"))) return "live non nella finestra mobile";
      await shot("15-live-mobile");
      await ev("__cannide.dock.dockTo('regs','bottom')"); await sleep(400);
      if (!(await ev("!!document.querySelector('.ptab[data-name=\"dock-regs\"]')"))) return "scheda Registri mancante";
      const saved = await ev("new Promise(r=>setTimeout(()=>window.cannide.invoke('settings:get').then(s=>r(JSON.stringify(s.dock||null))),500))");
      if (!/plot/.test(saved) || !/float/.test(saved)) return "layout non salvato: " + saved;
      await ev("__cannide.dock.resetDock()"); await sleep(300);
      const z = await ev("JSON.stringify(['live','regs','plot','stack'].map(i=>__cannide.dock.zoneOfPanel(i)))");
      await ev("__cannide.runCommand('debug.stop')"); await sleep(500);
      return z === '["side","side","bottom","side"]' ? true : "dopo il ripristino: " + z;
    });
    await step("0.13.1: combobox con colori del tema scuro", async () => {
      const r = await ev("(()=>{const s=document.createElement('select'); s.innerHTML='<option>a</option>'; document.body.appendChild(s); const o=getComputedStyle(s.firstChild); const cs=getComputedStyle(s).colorScheme; const out=[cs,o.backgroundColor,o.color]; s.remove(); return out.join('|')})()");
      return /^dark\|/.test(r) ? true : r;
    });
    await step("0.13.1: progetti host x64 e x86 generati con -m64/-m32 e debug locale", async () => {
      const base = path.join(out, "gen"); fs.mkdirSync(base, { recursive: true });
      const a = await ev(`window.cannide.invoke('fw:generate',{dir:${JSON.stringify(base)},opts:{name:'p64',target:'host-x64'}})`);
      const b = await ev(`window.cannide.invoke('fw:generate',{dir:${JSON.stringify(base)},opts:{name:'p32',target:'host-x86'}})`);
      if (a.error || b.error) return JSON.stringify([a.error, b.error]);
      const j = (r) => JSON.parse(fs.readFileSync(path.join(r, "CMakePresets.json"), "utf8")).configurePresets.find((x) => x.name === "debug").cacheVariables.CMAKE_C_FLAGS;
      if (j(a.root) !== "-m64" || j(b.root) !== "-m32") return `flag ${j(a.root)} ${j(b.root)}`;
      // il progetto x64 si compila e si esegue davvero
      const { spawnSync } = require("child_process");
      const c1 = spawnSync("cmake", ["--preset", "debug"], { cwd: a.root, encoding: "utf8" }); if (c1.status !== 0) return "cmake: " + c1.stderr + c1.stdout;
      const c2 = spawnSync("cmake", ["--build", "--preset", "debug"], { cwd: a.root, encoding: "utf8" }); if (c2.status !== 0) return "build: " + c2.stdout.slice(-400);
      const run = spawnSync(path.join(a.root, "build", "debug", "p64"), [], { encoding: "utf8" });
      return run.stdout.trim() === "5" ? true : "uscita: " + run.stdout;
    });
    await step("0.13.1: finestra di debug con probe (ST-Link, J-Link, HS3, Ethernet…)", async () => {
      await ev("__cannide.S.settings.debugConfig=null; __cannide.S.settings.debugConfigs={}; 0");
      await ev("setTimeout(() => __cannide.runCommand('debug.configure'), 0); 0");
      const ok = await until("!!document.querySelector('.modal-title') && /Avvia debug/.test(document.querySelector('.modal-title').innerText)", 6000);
      if (!ok) return "finestra assente";
      await ev("(()=>{const s=document.querySelector('.modal select'); s.value='probe'; s.dispatchEvent(new Event('change'));})()"); await sleep(300);
      const opts = await ev("[...document.querySelectorAll('.modal optgroup option')].map(o=>o.textContent).join('|')");
      await ev("(()=>{const sel=[...document.querySelectorAll('.modal select')].find(x=>[...x.options].some(o=>o.value==='digilent-hs3')); sel.value='digilent-hs3'; sel.dispatchEvent(new Event('change'));})()"); await sleep(300);
      await shot("15-probe");
      await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))"); await sleep(300);
      return /ST-Link/.test(opts) && /J-Link/.test(opts) && /Digilent JTAG-HS3/.test(opts) && /Ethernet/.test(opts) && /Black Magic/.test(opts) ? true : opts;
    });
    await step("0.14: importa un progetto STM32CubeIDE (IPC reale), poi lo apre e imposta il debug ST-Link", async () => {
      const os = require("os");
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cubeimp-"));
      fs.cpSync(path.join(__dirname, "..", "..", "test", "fixtures", "cube", "f407"), path.join(tmp, "blinky"), { recursive: true });
      fs.cpSync(path.join(__dirname, "..", "..", "test", "fixtures", "cube", "shared_lib"), path.join(tmp, "shared_lib"), { recursive: true });
      const dir = path.join(tmp, "blinky");
      const r = await ev(`window.cannide.invoke("cube:import", { dir: ${JSON.stringify(dir)}, server: "openocd" }).then(JSON.stringify)`);
      const j = JSON.parse(r);
      if (j.error) return j.error;
      if (!["CMakeLists.txt", "cmake/toolchain.cmake", "CMakePresets.json"].every((f) => fs.existsSync(path.join(dir, f)))) return "file CMake mancanti";
      if (!/stm32f4x/.test(JSON.stringify(j.debug))) return "debug senza target STM32F4";
      const again = JSON.parse(await ev(`window.cannide.invoke("cube:import", { dir: ${JSON.stringify(dir)}, server: "stlink-gdbserver" }).then(JSON.stringify)`));
      if (again.written.length || again.skipped.length !== 3) return "la seconda importazione deve rispettare i file esistenti";
      await ev(`window.__cannide.setWorkspace ? window.__cannide.setWorkspace(${JSON.stringify(dir)}) : 0`); await sleep(500);
      return again.debug.type === "server" ? true : "tipo debug " + again.debug.type;
    });
    await step("nessun errore in console", async () => (errors.length ? errors.slice(0, 5).join(" | ") : true));
    fs.writeFileSync(path.join(out, "report.json"), JSON.stringify(report, null, 2));
    app.exit(report.every((r) => r.ok) ? 0 : 1);
  });
};
