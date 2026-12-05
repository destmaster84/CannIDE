// Auto-test di: pagina iniziale, Git, chat AI (server finto), extension host (estensione di prova), preferenze di avvio.
// Uso: CANNIDE_LANG=en CANNIDE_SELFTEST=./selftest-new xvfb-run -a npx electron . --no-sandbox --self-test=/tmp/out  (report: <out>/new-report.json)
const fs = require("fs"), path = require("path"), http = require("http"), { execFileSync } = require("child_process");
const { makeZip } = require("../../test/zipmaker");
module.exports = (win) => {
  const out = (process.argv.find((a) => a.startsWith("--self-test=")) || "").slice(12) || "/tmp/cannide-new-test";
  fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
  const proj = path.join(out, "proj"); fs.mkdirSync(proj, { recursive: true });
  const g = (...a) => execFileSync("git", a, { cwd: proj, encoding: "utf8" });
  g("init", "-q"); g("config", "user.email", "t@t.t"); g("config", "user.name", "T"); g("config", "commit.gpgsign", "false");
  fs.writeFileSync(path.join(proj, "a.c"), "int main(void) {\n  return 0;\n}\n"); g("add", "."); g("commit", "-q", "-m", "primo");
  fs.writeFileSync(path.join(proj, "a.c"), "int main(void) {\n  return 1;\n}\n"); fs.writeFileSync(path.join(proj, "nuovo.txt"), "x\n");
  // server AI finto (compatibile OpenAI)
  const ai = http.createServer((req, res) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => { res.writeHead(200, { "Content-Type": "text/event-stream" }); const t = "Ecco:\n```c\nint x = 1;\n```\nfatto"; for (const ch of [t.slice(0, 6), t.slice(6)]) res.write("data: " + JSON.stringify({ choices: [{ delta: { content: ch } }] }) + "\n\n"); res.end("data: [DONE]\n\n"); }); });
  const extPkg = { name: "hello", publisher: "acme", version: "1.0.0", displayName: "Hello Code", main: "./extension.js", activationEvents: ["*"], contributes: { commands: [{ command: "hello.say", title: "Say hello", category: "Hello" }] } };
  const extJs = `const vscode=require("vscode");exports.activate=(ctx)=>{const sb=vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left);sb.text="HELLO-EXT";sb.show();ctx.subscriptions.push(vscode.commands.registerCommand("hello.say",()=>vscode.window.showInformationMessage("hello from ext")));};`;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ev = (c) => win.webContents.executeJavaScript(c, true);
  const until = async (c, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await ev(c)) return true; } catch (e) { /* ancora in avvio */ } await sleep(250); } return false; };
  const shot = async (n) => { await sleep(600); fs.writeFileSync(path.join(out, n + ".png"), (await win.webContents.capturePage()).toPNG()); };
  const res = {};
  win.webContents.once("did-finish-load", async () => {
    try {
      await ai.listen(0, "127.0.0.1"); const aiUrl = "http://127.0.0.1:" + ai.address().port + "/v1";
      await until("!!window.__cannide"); await sleep(1200);
      // 1) pagina iniziale con recenti
      await ev("__cannide.runCommand('tab.closeAll')"); await sleep(600); await ev(`__cannide.S.settings.recent=[${JSON.stringify(proj)}];__cannide.S.settings.recentFiles=[${JSON.stringify(path.join(proj, "a.c"))}];__cannide.showWelcome()`).catch(() => {});
      res.tabs = await ev("__cannide.S.tabs.length"); res.welcome = await ev("(()=>{const w=document.querySelector('.welcome-in');return w?{text:w.textContent.slice(0,400),recent:w.querySelectorAll('.recent2').length,opt:!!w.querySelector('.welcome-opt input')}:null})()");
      await shot("n1-welcome");
      // 2) Git
      await ev(`__cannide.setWorkspace(${JSON.stringify(proj)})`); await sleep(800); await ev("__cannide.runCommand('git.open')"); await until("document.querySelectorAll('.git-row').length>=2");
      res.git = await ev("(()=>({branch:document.querySelector('.git-branch')?.textContent,rows:[...document.querySelectorAll('.git-row')].map(r=>r.textContent.replace(/[↗+↶−]/g,'').trim())}))()");
      res.placeholders = await ev("({git:document.querySelector('.git-msg').placeholder,ai:null})");
      await shot("n2-git");
      await ev("[...document.querySelectorAll('.git-sech .git-act')].find(b=>b.textContent==='+').click()"); await until("!document.querySelector('.git-commit').disabled && document.querySelectorAll('.git-sec').length>=2");
      await sleep(1200);
      await ev("{const t=document.querySelector('.git-msg');t.value='secondo';t.dispatchEvent(new Event('input'));document.querySelector('.git-commit').click()}"); await sleep(2500);
      res.gitLog = g("log", "--format=%s").trim().split("\n");
      res.gitClean = g("status", "--porcelain").trim() === "";
      // 3) chat AI
      await ev(`window.cannide.invoke("ai:setConfig",{provider:"custom",models:{custom:"mock"},baseUrls:{custom:${JSON.stringify(aiUrl)}}})`); await ev("__cannide.runCommand('ai.open')"); await sleep(1200);
      await ev("{const sel=document.querySelector('.ai-sel');sel.value='custom';sel.dispatchEvent(new Event('change'))}"); await sleep(500);
      await ev("{const m=document.querySelector('.ai-model');m.value='mock';m.dispatchEvent(new Event('change'))}");
      await ev("{const t=document.querySelector('.ai-input');t.value='ciao';t.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))}");
      res.aiDone = await until("document.querySelectorAll('.ai-code').length===1 && !document.querySelector('.ai-dots')", 10000);
      res.ai = await ev("(()=>({msgs:[...document.querySelectorAll('.ai-msg')].map(m=>m.className+': '+m.textContent.slice(0,80)),buttons:[...document.querySelectorAll('.ai-codehead .ai-cb')].map(b=>b.textContent)}))()");
      res.placeholders.ai = await ev("document.querySelector('.ai-input').placeholder"); res.aiShot = await ev("document.getElementById('side-ai').innerText.slice(0,300)");
      await shot("n3-ai");
      // 4) extension host: installa un .vsix con codice, autorizza e riavvia l'host
      const vsix = path.join(out, "hello.vsix"); fs.writeFileSync(vsix, makeZip({ "extension/package.json": JSON.stringify(extPkg), "extension/extension.js": extJs }));
      res.install = await ev(`window.cannide.invoke("ext:installFile",{file:${JSON.stringify(vsix)}}).then(e=>e.id||e.error)`);
      await ev(`window.cannide.invoke("exthost:trust",{id:"acme.hello",trust:true})`);
      await ev("__cannide.runCommand('exthost.restart')");
      res.statusItem = await until("[...document.querySelectorAll('#statusbar *')].some(e=>e.textContent==='HELLO-EXT')", 12000);
      res.hostState = await ev(`window.cannide.invoke("exthost:state").then(s=>({running:s.running,act:s.activated,cmds:s.commands}))`);
      await ev("__cannide.runCommand('ext:hello.say')"); res.toast = await until("[...document.querySelectorAll('.toast, #toasts *')].some(e=>/hello from ext/.test(e.textContent))", 8000);
      await shot("n4-ext");
      // 5) preferenze di avvio
      await ev("__cannide.runCommand('prefs.open')"); await sleep(600);
      res.prefs = await ev("[...document.querySelectorAll('.pref-row')].map(r=>r.dataset.key).filter(k=>['startup','showWelcome','showSplash','extHostEnabled'].includes(k))");
      // 6) banco di lavoro Zynq-7000
      for (const f of ["top.bit", "ps7_init.tcl", "app.elf"]) fs.writeFileSync(path.join(proj, f), "x");
      await ev("__cannide.runCommand('tab.closeAll')"); await ev("document.querySelectorAll('.modal-back').forEach(e=>e.remove())");
      await ev("__cannide.runCommand('zynq.open')"); res.zynqOpen = await until("document.querySelectorAll('.zynq-tabs .tab').length===6", 8000);
      res.zynqVals = await ev("[...document.querySelectorAll('.zynq-page input')].map(i=>i.value).filter(Boolean).slice(0,6)");
      res.zynqTabs = await ev("[...document.querySelectorAll('.zynq-tabs .tab')].map(b=>b.textContent)");
      await shot("n5-zynq");
      await ev("document.querySelectorAll('.zynq-tabs .tab')[1].click()"); await sleep(300); res.zynqLinkBtns = await ev("[...document.querySelectorAll('.zynq-page button')].map(b=>b.textContent)");
      await ev("[...document.querySelectorAll('.zynq-page button')].find(b=>/Generate|Genera/.test(b.textContent)).click()"); await sleep(500);
      await ev("[...document.querySelectorAll('.modal-buttons button')].find(b=>/Generate|Genera/.test(b.textContent)).click()"); await sleep(800);
      res.zynqLscript = fs.existsSync(path.join(proj, "src", "lscript.ld")); res.zynqRegions = await ev("document.querySelectorAll('.zynq-page .zrow select').length");
      await ev("document.querySelectorAll('.modal-back').forEach(e=>e.remove())"); await ev("__cannide.runCommand('tools.detect')"); await sleep(1500);
      res.amdUi = await ev("(()=>{const m=document.querySelector('.modal');return m?m.innerText.slice(0,400):''})()"); await shot("n6-tools");
    } catch (e) { res.error = String(e && e.stack || e); }
    fs.writeFileSync(path.join(out, "new-report.json"), JSON.stringify(res, null, 1));
    ai.close(); setTimeout(() => process.exit(0), 300);
  });
};
