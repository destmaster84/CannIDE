const { contextBridge, ipcRenderer, webUtils } = require("electron");

// Solo i canali elencati sono raggiungibili dalla pagina.
const INVOKE = new Set(["settings:get", "settings:set", "app:ready", "git:call", "ai:config", "ai:setConfig", "ai:setKey", "ai:models", "ai:detect", "ai:chat", "ai:abort", "exthost:start", "exthost:stop", "exthost:restart", "exthost:state", "exthost:exec", "exthost:provide", "exthost:send", "exthost:reply", "exthost:trust", "exthost:askTrust", "trust:state", "trust:request", "trust:revoke", "trust:list", "mcu:catalog", "mcu:stm32", "mcu:detect", "mcu:sniff", "pic:generate", "pic:scan", "pic:import", "ext:search", "ext:list", "ext:install", "ext:installFile", "ext:uninstall", "ext:updates", "ext:theme", "ext:snippets", "ext:setDisabled", "i18n:set", "dlg:openFolder", "dlg:openFile", "dlg:saveAs", "file:saveBase64", "dlg:pickFile", "fs:readdir", "fs:read", "fs:write", "fs:stat", "fs:create", "fs:rename", "fs:delete", "fs:list", "search:files", "search:replace", "proc:run", "proc:kill", "proc:write", "proc:exec", "lsp:start", "lsp:stop", "lsp:request", "lsp:notify", "xsa:load", "dts:parse", "dts:op", "kc:open", "kc:state", "kc:set", "kc:help", "tc:detect", "tc:activate", "fw:generate", "cmake:presets", "analysis:parse", "shell:open", "shell:reveal", "app:info", "app:quit", "dbg:start", "dbg:ctl", "dbg:bp", "dbg:frames", "dbg:selectFrame", "dbg:locals", "dbg:watches", "dbg:children", "dbg:assign", "dbg:eval", "dbg:regs", "dbg:mem", "dbg:exec", "yo:info", "yo:recipes", "yo:catalog", "yo:bbl:parse", "yo:bbl:op", "yo:recipe:parse", "yo:recipe:op", "yo:image:parse", "yo:image:apply", "yo:newrecipe", "yo:newbbappend", "yo:run", "yo:stop", "env:doctor", "env:analyze", "cmake:fixGenerator", "cmake:setGenerator", "enc:list", "keys:set", "win:fullscreen", "win:theme", "win:devtools", "dbg:watch", "dbg:unwatch", "svd:load", "cov:run", "rtos:snapshot", "ctest:run", "pic:config", "pic:configApply", "mem:analyze", "svd:periph", "dbg:bpUpdate", "dbg:runTo", "dbg:disasm", "dbg:fault", "dbg:stepi", "dbg:writeMem", "dbg:live", "tools:detect", "cube:scan", "cube:import", "zynq:call", "vitis:scan", "vitis:plan", "vitis:script", "program:prepare", "buildopts:args", "proj:load", "proj:save", "proj:detect", "proj:schema", "proj:flags", "proj:close", "proj:settings", "mplabx:generate", "yo:capabilities", "kc:graph", "dts:graph", "yocto:recipeGraph", "graph:layout"]);
const EVENTS = new Set(["proc:data", "proc:exit", "lsp:notify", "lsp:status", "menu:cmd", "app:before-close", "dbg:event", "yo:update", "exthost:event", "ai:event", "exthost:req"]);

const BOOT = (() => { try { return ipcRenderer.sendSync("i18n:boot"); } catch (e) { return { lang: "en", langs: [] }; } })();
contextBridge.exposeInMainWorld("cannide", {
  i18n: BOOT,
  // gli appunti stanno nel processo principale: nel preload isolato il modulo "clipboard" non è disponibile
  copy: (text) => ipcRenderer.sendSync("clipboard:write", String(text)),
  paste: () => ipcRenderer.sendSync("clipboard:read"),
  pathOf: (file) => { try { return webUtils.getPathForFile(file); } catch (e) { return ""; } },
  invoke: (ch, ...args) => (INVOKE.has(ch) ? ipcRenderer.invoke(ch, ...args) : Promise.reject(new Error("canale non consentito: " + ch))),
  on: (ch, fn) => {
    if (!EVENTS.has(ch)) throw new Error("evento non consentito: " + ch);
    const l = (_e, d) => fn(d);
    ipcRenderer.on(ch, l);
    return () => ipcRenderer.removeListener(ch, l);
  },
});
