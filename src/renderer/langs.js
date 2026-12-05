// Evidenziazione sintassi: linguaggi CodeMirror + linguaggi propri (device tree, Kconfig, BitBake).
import { StreamLanguage } from "@codemirror/language";
import { cpp } from "@codemirror/lang-cpp";
import { python } from "@codemirror/lang-python";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { xml } from "@codemirror/lang-xml";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { yaml } from "@codemirror/lang-yaml";
import { cmake } from "@codemirror/legacy-modes/mode/cmake";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { tcl } from "@codemirror/legacy-modes/mode/tcl";
import { verilog } from "@codemirror/legacy-modes/mode/verilog";
import { vhdl } from "@codemirror/legacy-modes/mode/vhdl";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { dockerFile } from "@codemirror/legacy-modes/mode/dockerfile";
import { rust } from "@codemirror/legacy-modes/mode/rust";
import { gas } from "@codemirror/legacy-modes/mode/gas";
import { powerShell } from "@codemirror/legacy-modes/mode/powershell";
import { diff } from "@codemirror/legacy-modes/mode/diff";
import { extname, basename } from "./util.mjs";

const dts = StreamLanguage.define({
  name: "dts",
  startState: () => ({ comment: false }),
  token(stream, st) {
    if (st.comment) { if (stream.match(/.*?\*\//)) st.comment = false; else stream.skipToEnd(); return "comment"; }
    if (stream.eatSpace()) return null;
    if (stream.match("//")) { stream.skipToEnd(); return "comment"; }
    if (stream.match("/*")) { st.comment = true; return "comment"; }
    if (stream.sol() && stream.match(/#\s*\w+/)) { stream.skipToEnd(); return "meta"; }
    if (stream.match(/"(?:[^"\\]|\\.)*"/)) return "string";
    if (stream.match(/\/[a-z0-9-]+\//)) return "keyword";
    if (stream.match(/&[A-Za-z_][\w]*/)) return "atom";
    if (stream.match(/0x[0-9a-fA-F]+|\b\d+\b/)) return "number";
    if (stream.match(/[A-Za-z_][\w]*(?=\s*:)/)) return "labelName";
    if (stream.match(/[A-Za-z_][\w,.+-]*(@[0-9a-fA-F,]+)?(?=\s*\{)/)) return "typeName";
    if (stream.match(/[#A-Za-z_][\w,.+#?-]*(?=\s*(=|;))/)) return "propertyName";
    stream.next();
    return null;
  },
});

const KC_KEYWORDS = /^(mainmenu|config|menuconfig|menu|endmenu|choice|endchoice|if|endif|source|rsource|osource|orsource|comment|depends|on|select|imply|default|def_bool|def_tristate|range|prompt|visible|option|optional|modules|bool|tristate|string|int|hex|help)\b/;
const kconfig = StreamLanguage.define({
  name: "kconfig",
  startState: () => ({ help: 0, helpIndent: -1 }),
  token(stream, st) {
    if (stream.sol()) {
      const ind = stream.indentation();
      if (st.help === 2) { if (stream.eol() || ind >= st.helpIndent) { stream.skipToEnd(); return stream.current().trim() || ind >= st.helpIndent ? "comment" : null; } st.help = 0; }
      else if (st.help === 1 && !stream.match(/^\s*$/, false)) { st.help = 2; st.helpIndent = ind; stream.skipToEnd(); return "comment"; }
    }
    if (stream.eatSpace()) return null;
    if (stream.match(/#.*/)) return "comment";
    if (stream.match(/"(?:[^"\\]|\\.)*"|'[^']*'/)) return "string";
    if (stream.match(/\b(help|---help---)\b/)) { st.help = 1; return "keyword"; }
    if (stream.match(KC_KEYWORDS)) return "keyword";
    if (stream.match(/\b[yYnNmM]\b/)) return "atom";
    if (stream.match(/0x[0-9a-fA-F]+|\b\d+\b/)) return "number";
    if (stream.match(/[A-Z][A-Z0-9_]+/)) return "variableName";
    stream.next();
    return null;
  },
});

const BB_KW = /^(inherit|require|include|addtask|deltask|addhandler|export|EXPORT_FUNCTIONS|python|fakeroot|def|before|after)\b/;
const bitbake = StreamLanguage.define({
  name: "bitbake",
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.match(/#.*/)) return "comment";
    if (stream.match(/"(?:[^"\\]|\\.)*"/)) return "string";
    if (stream.match(/\$\{[A-Za-z0-9_.:+\-@]+\}/)) return "variableName";
    if (stream.sol() && stream.match(BB_KW)) return "keyword";
    if (stream.sol() && stream.match(/[A-Za-z_][A-Za-z0-9_${}.:+\-\/\[\]]*(?=\s*(\?\?=|\?=|:=|\+=|=\+|\.=|=\.|=))/)) return "propertyName";
    if (stream.sol() && stream.match(/[A-Za-z0-9_${}:\-]+(?=\s*\(\)\s*\{)/)) return "function";
    if (stream.match(/\?\?=|\?=|:=|\+=|=\+|\.=|=\./)) return "operator";
    stream.next();
    return null;
  },
});

const BY_EXT = {
  c: ["C", () => cpp()], h: ["C/C++ header", () => cpp()], cpp: ["C++", () => cpp()], cc: ["C++", () => cpp()], cxx: ["C++", () => cpp()], hpp: ["C++ header", () => cpp()], hh: ["C++ header", () => cpp()], hxx: ["C++ header", () => cpp()], ino: ["Arduino", () => cpp()], ld: ["Linker script", () => cpp()], lds: ["Linker script", () => cpp()],
  py: ["Python", () => python()], js: ["JavaScript", () => javascript()], mjs: ["JavaScript", () => javascript()], cjs: ["JavaScript", () => javascript()], ts: ["TypeScript", () => javascript({ typescript: true })],
  json: ["JSON", () => json()], jsonc: ["JSON", () => json()], md: ["Markdown", () => markdown()], xml: ["XML", () => xml()], xsd: ["XML", () => xml()], hwh: ["XML (HWH)", () => xml()], svg: ["SVG", () => xml()], html: ["HTML", () => html()], htm: ["HTML", () => html()], css: ["CSS", () => css()], yml: ["YAML", () => yaml()], yaml: ["YAML", () => yaml()],
  cmake: ["CMake", () => StreamLanguage.define(cmake)], sh: ["Shell", () => StreamLanguage.define(shell)], bash: ["Shell", () => StreamLanguage.define(shell)], tcl: ["Tcl", () => StreamLanguage.define(tcl)], xdc: ["Tcl (XDC)", () => StreamLanguage.define(tcl)],
  v: ["Verilog", () => StreamLanguage.define(verilog)], sv: ["SystemVerilog", () => StreamLanguage.define(verilog)], vh: ["Verilog", () => StreamLanguage.define(verilog)], vhd: ["VHDL", () => StreamLanguage.define(vhdl)], vhdl: ["VHDL", () => StreamLanguage.define(vhdl)],
  toml: ["TOML", () => StreamLanguage.define(toml)], ini: ["INI", () => StreamLanguage.define(properties)], properties: ["Properties", () => StreamLanguage.define(properties)], rs: ["Rust", () => StreamLanguage.define(rust)],
  s: ["Assembly", () => StreamLanguage.define(gas)], asm: ["Assembly", () => StreamLanguage.define(gas)], ps1: ["PowerShell", () => StreamLanguage.define(powerShell)], diff: ["Diff", () => StreamLanguage.define(diff)], patch: ["Diff", () => StreamLanguage.define(diff)],
  dts: ["Device Tree", () => dts], dtsi: ["Device Tree", () => dts], overlay: ["Device Tree", () => dts],
  bb: ["BitBake", () => bitbake], bbappend: ["BitBake", () => bitbake], bbclass: ["BitBake", () => bitbake], inc: ["BitBake/Include", () => bitbake],
  kconfig: ["Kconfig", () => kconfig],
};
const BY_NAME = { "cmakelists.txt": "cmake", kconfig: "kconfig", dockerfile: "docker", makefile: "sh", ".config": "ini", "defconfig": "ini", "local.conf": "bb", "bblayers.conf": "bb" };

export function languageFor(path) {
  const name = basename(path).toLowerCase();
  let key = extname(path);
  const n = BY_NAME[name];
  if (n === "cmake") key = "cmake"; else if (n === "kconfig" || name.startsWith("kconfig")) key = "kconfig"; else if (n === "docker") return { name: "Dockerfile", ext: StreamLanguage.define(dockerFile) };
  else if (n === "bb") key = "bb"; else if (n === "ini") key = "ini"; else if (n === "sh") key = "sh";
  if (key === "conf") key = "ini";
  const e = BY_EXT[key];
  return e ? { name: e[0], ext: e[1]() } : { name: "Testo", ext: [] };
}
