// Auto-test del pannello Estensioni con un registro Open VSX simulato in locale (nessuna rete).
// Uso: CANNIDE_LANG=en CANNIDE_SELFTEST=./selftest-ext xvfb-run -a npx electron . --no-sandbox --self-test=/tmp/out  (report: <out>/ext-report.json)
const fs = require("fs"), path = require("path"), http = require("http");
const { makeZip } = require("../../test/zipmaker");
module.exports = (win) => {
  const out = (process.argv.find((a) => a.startsWith("--self-test=")) || "").slice(12) || "/tmp/cannide-ext-test";
  fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
  const proj = path.join(out, "proj"); fs.mkdirSync(proj, { recursive: true }); fs.writeFileSync(path.join(proj, "a.c"), "int main(void) {\n  \n}\n");
  let version = "1.0.0", url;
  const vsix = (v) => makeZip({
    "extension/package.json": JSON.stringify({ name: "demo", publisher: "acme", version: v, displayName: "Demo Pack", description: "tema e snippet", contributes: { themes: [{ label: "Demo Red", uiTheme: "vs-dark", path: "./t.json" }], snippets: [{ language: "c", path: "./s.json" }] } }),
    "extension/t.json": JSON.stringify({ colors: { "editor.background": "#220000", "editor.foreground": "#ffeeee" }, tokenColors: [{ scope: "keyword.control", settings: { foreground: "#ff0000" } }] }),
    "extension/s.json": JSON.stringify({ forloop: { prefix: "fori", body: ["for (int ${1:i} = 0; $1 < ${2:n}; $1++) {", "\t$0", "}"] } }),
  });
  const srv = http.createServer((req, res) => {
    const item = { namespace: "acme", name: "demo", version, displayName: "Demo Pack", description: "tema e snippet", downloadCount: 1500, files: { download: url + "/f.vsix" } };
    if (req.url.startsWith("/api/-/search")) return res.end(JSON.stringify({ totalSize: 1, extensions: [item] }));
    if (req.url.startsWith("/api/acme/demo")) return res.end(JSON.stringify(item));
    if (req.url === "/f.vsix") return res.end(vsix(version));
    res.statusCode = 404; res.end();
  });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ev = (c) => win.webContents.executeJavaScript(c, true);
  const until = async (c, ms = 12000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await ev(c)) return true; } catch (e) { /* ancora in avvio */ } await sleep(200); } return false; };
  const res = {};
  win.webContents.once("did-finish-load", async () => {
    await new Promise((r) => srv.listen(0, "127.0.0.1", r)); url = "http://127.0.0.1:" + srv.address().port;
    try {
      await until("!!window.__cannide");
      await ev(`window.cannide.invoke('settings:set',{extRegistry:${JSON.stringify(url)}}).then(()=>0)`);
      await ev(`__cannide.setWorkspace(${JSON.stringify(proj)})`); await sleep(500);
      await ev(`__cannide.openFile(${JSON.stringify(path.join(proj, "a.c"))})`); await sleep(600);
      await ev("__cannide.runCommand('ext.open'); 0");
      res.market = await until("!!document.querySelector('#side-extensions .ext-card')");
      await ev("[...document.querySelectorAll('#side-extensions .ext-btns button')].find(b=>/Install/.test(b.textContent)).click(); 0");
      res.installed = await until("document.querySelectorAll('#side-extensions .ext-list')[0].querySelector('.ext-card')");
      res.listAfter = await ev("window.cannide.invoke('ext:list').then(l=>l.map(e=>e.id+'@'+e.version))");
      // tema
      await ev("document.querySelector('.ext-theme').click(); 0");
      res.themeApplied = await until("getComputedStyle(document.body).getPropertyValue('--bg-editor').trim()==='#220000'");
      res.keywordVar = await ev("getComputedStyle(document.body).getPropertyValue('--tok-keyword').trim()");
      // snippet con Tab
      await ev("{const v=__cannide.view(); v.focus(); v.dispatch({changes:{from:0,to:v.state.doc.length,insert:'fori'},selection:{anchor:4}}); 0}");
      await ev("{const v=__cannide.view(); v.contentDOM.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',code:'Tab',keyCode:9,bubbles:true,cancelable:true})); 0}"); await sleep(400);
      res.docAfterTab = await ev("__cannide.view().state.doc.toString()");
      // aggiornamento
      version = "1.1.0";
      await ev("__cannide.runCommand('ext.check'); 0"); res.updateBtn = await until("[...document.querySelectorAll('#side-extensions .ext-btns button')].some(b=>/Update/.test(b.textContent))");
      await ev("[...document.querySelectorAll('#side-extensions .ext-btns button')].find(b=>/Update/.test(b.textContent)).click(); 0");
      res.updated = await until("window.__x=1") && await (async () => { await sleep(1200); return (await ev("window.cannide.invoke('ext:list').then(l=>l[0]&&l[0].version)")) === "1.1.0"; })();
      // disinstalla
      await ev("[...document.querySelectorAll('#side-extensions .ext-list')[0].querySelectorAll('button')].find(b=>/Uninstall/.test(b.textContent)).click(); 0"); await sleep(1200);
      res.afterUninstall = await ev("window.cannide.invoke('ext:list').then(l=>l.length)");
      res.themeReset = await ev("getComputedStyle(document.body).getPropertyValue('--bg-editor').trim()!=='#220000'");
      res.leftover = await ev("document.querySelectorAll('#side-extensions .ext-list')[0].textContent");
      res.shot = true; fs.writeFileSync(path.join(out, "ext.png"), (await win.webContents.capturePage()).toPNG());
    } catch (e) { res.error = String(e && e.stack || e); }
    const checks = [["nessun errore", !res.error], ["risultati del registro nel pannello", res.market], ["installazione", res.installed && (res.listAfter || [])[0] === "acme.demo@1.0.0"], ["tema applicato", res.themeApplied && res.keywordVar === "#ff0000"],
      ["snippet espanso con Tab", /^for \(int i = 0; i < n; i\+\+\) \{/.test(res.docAfterTab || "")], ["aggiornamento rilevato e installato", res.updateBtn && res.updated], ["disinstallazione e tema ripristinato", res.afterUninstall === 0 && res.themeReset]].map(([name, ok]) => ({ name, ok: !!ok }));
    res.checks = checks; res.failed = checks.filter((c) => !c.ok).map((c) => c.name);
    fs.writeFileSync(path.join(out, "ext-report.json"), JSON.stringify(res, null, 1));
    srv.close(); require("electron").app.quit();
  });
};
