// Creazione di un progetto MPLAB X nativo (cartella .X con nbproject): MPLAB X lo apre e lo compila senza conversioni.
// Funzioni pure: producono il contenuto dei file, la scrittura su disco avviene nel processo principale.
"use strict";

const NAME_RE = /^[A-Za-z][A-Za-z0-9_\-]*$/;
const DEV_RE = /^[A-Za-z0-9]{4,24}$/;

const COMPILERS = {
  xc8: { label: "XC8", element: "XC8", exe: "xc8-cc", mcpu: "-mcpu=", hex: "hex", lang: "C" },
  xc16: { label: "XC16", element: "C30", exe: "xc16-gcc", mcpu: "-mcpu=", hex: "elf", lang: "C" },
  xc32: { label: "XC32", element: "C32", exe: "xc32-gcc", mcpu: "-mprocessor=", hex: "elf", lang: "C" },
  "xc-dsc": { label: "XC-DSC", element: "XCDSC", exe: "xc-dsc-gcc", mcpu: "-mcpu=", hex: "elf", lang: "C" },
};

// codice usato da MPLAB X per il programmatore (platformTool)
const TOOL_CODES = {
  PPK5: "PICkit5PlatformTool", PPK4: "PICkit4PlatformTool", PPK3: "PICkit3PlatformTool",
  PICD5: "ICD5PlatformTool", PICD4: "ICD4PlatformTool", PICD3: "ICD3PlatformTool",
  PSNAP: "SnapPlatformTool", PICE4: "ICE4PlatformTool", SIM: "Simulator",
};

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const mcpuName = (dev) => String(dev).trim().replace(/^(dsPIC|PIC)/i, "");

function projectXml(name, uuid) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://www.netbeans.org/ns/project/1">
    <type>com.microchip.mplab.nbide.embedded.makeproject</type>
    <configuration>
        <data xmlns="http://www.netbeans.org/ns/make-project/1">
            <name>${esc(name)}</name>
            <creation-uuid>${esc(uuid)}</creation-uuid>
            <make-project-type>0</make-project-type>
            <sourceEncoding>UTF-8</sourceEncoding>
            <make-dep-projects/>
        </data>
    </configuration>
</project>
`;
}

function configurationsXml({ name, compiler, device, tool, optimize, defines, includes, clock }) {
  const c = COMPILERS[compiler];
  const props = [
    ["additional-warnings", "false"],
    ["extra-include-directories", includes.join(";")],
    ["preprocessor-macros", defines.join(";")],
    ["optimization-level", optimize || "-O0"],
    ["output-format", "elf"],
    ["warning-level", "0"],
    ["code-model", "small"],
    ["enable-printf-float", "false"],
    ["use-multi-address-space", "false"],
    ["emit-all-errors", "false"],
    ["gcc-option", ""],
    ["linker-option", ""],
    ["library-dir", ""],
    ["library-file", ""],
    ["heap-size", "0"],
    ["stack-size", "0"],
  ];
  const propXml = props.map(([k, v]) => `                <property key="${k}" value="${esc(v)}"/>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<configurationDescriptor version="100">
  <logicalFolder name="root" displayName="root" projectFiles="true" kind="ROOT">
    <logicalFolder name="HeaderFiles" displayName="Header Files" projectFiles="true">
      <itemPath>config.h</itemPath>
    </logicalFolder>
    <logicalFolder name="SourceFiles" displayName="Source Files" projectFiles="true">
      <itemPath>main.c</itemPath>
    </logicalFolder>
    <logicalFolder name="LinkerScript" displayName="Linker Files" projectFiles="true"/>
    <logicalFolder name="ExternalFiles" displayName="Important Files" projectFiles="false">
      <itemPath>Makefile</itemPath>
    </logicalFolder>
  </logicalFolder>
  <sourceRootList>
    <projRootElem>.</projRootElem>
  </sourceRootList>
  <projectmakefile>Makefile</projectmakefile>
  <confs>
    <conf name="default" type="2">
      <toolsSet>
        <developmentServer>localhost</developmentServer>
        <targetDevice>${esc(device)}</targetDevice>
        <targetHeader></targetHeader>
        <targetPluginBoard></targetPluginBoard>
        <platformTool>${esc(TOOL_CODES[tool] || "Simulator")}</platformTool>
        <languageToolchain>${esc(c.element)}</languageToolchain>
        <languageToolchainVersion>${esc(compiler === "xc8" ? "2.46" : "2.50")}</languageToolchainVersion>
        <platform>3</platform>
      </toolsSet>
      <compileKit>
        <name>${esc(c.label)}</name>
      </compileKit>
      <packs>
        <pack name=""/>
      </packs>
      <makeCustomizationType>
        <makeCustomizationPreStepEnabled>false</makeCustomizationPreStepEnabled>
      </makeCustomizationType>
      <makeCustomizationPreStep><value></value></makeCustomizationPreStep>
      <makeCustomizationPostStep><value></value></makeCustomizationPostStep>
      <makeCustomizationPutChecksumInUserID><value>0</value></makeCustomizationPutChecksumInUserID>
      <makeCustomizationEnableLongLines><value>0</value></makeCustomizationEnableLongLines>
      <makeCustomizationNormalizeHexFile><value>0</value></makeCustomizationNormalizeHexFile>
      <${c.element}>
${propXml}
      </${c.element}>
    </conf>
  </confs>
</configurationDescriptor>
`;
}

/** Makefile: usa i makefile generati da MPLAB X se ci sono, altrimenti compila direttamente con il compilatore Microchip. */
function makefile({ name, compiler, device, optimize, defines, includes, clock }) {
  const c = COMPILERS[compiler];
  const flags = [optimize || "-O0", ...defines.map((d) => `-D${d}`), ...includes.map((i) => `-I"${i}"`)].join(" ");
  const extra = compiler === "xc8" && clock ? `-D_XTAL_FREQ=${clock}UL` : "";
  const out = c.hex === "hex" ? `${name}.hex` : `${name}.elf`;
  return `# Makefile del progetto MPLAB X «${name}» (generato da CannIDE).
# MPLAB X rigenera nbproject/Makefile-*.mk quando apre il progetto; questo file resta valido anche da riga di comando.
ifneq ($(wildcard nbproject/Makefile-impl.mk),)
include nbproject/Makefile-impl.mk
else
CC ?= ${c.exe}
CFLAGS ?= ${c.mcpu}${mcpuName(device)} ${flags} ${extra}
SRCS = main.c
all: ${out}

${out}: $(SRCS) config.h
	$(CC) $(CFLAGS) -o $@ $(SRCS)

clean:
	rm -f *.p1 *.d *.o *.elf *.hex *.map

.PHONY: all clean
endif
`;
}

function mainC({ compiler, device, clock }) {
  const x8 = compiler === "xc8";
  return `#include <xc.h>
${x8 ? `\n#define _XTAL_FREQ ${clock || 4000000}UL  /* frequenza di clock per __delay_ms() */\n` : ""}
/*
 * Bit di configurazione (oscillatore, watchdog, ...): dipendono dal dispositivo (${device}).
 * In MPLAB X: Window > Target Memory Views > Configuration Bits > "Generate Source Code to Output",
 * poi incolla qui i #pragma config risultanti.
 */

int main(void)
{
    /* inizializza clock e periferiche */
    for (;;) {
        /* il tuo codice */
    }
    return 0;
}
`;
}

function configH({ device }) {
  return `#ifndef CONFIG_H
#define CONFIG_H

/* Dispositivo: ${device}. Aggiungi qui le definizioni condivise del progetto. */

#endif
`;
}

/** Genera i file di un progetto MPLAB X nativo. Ritorna { dirName, files, compiler, device }. */
function generateMplabProject(opts = {}) {
  const name = String(opts.name || "").trim();
  const compiler = String(opts.compiler || "xc8");
  const device = String(opts.device || "").trim();
  if (!NAME_RE.test(name)) throw new Error("nome progetto non valido (lettere, numeri, _ e -)");
  if (!COMPILERS[compiler]) throw new Error("compilatore sconosciuto (xc8, xc16, xc32, xc-dsc)");
  if (!DEV_RE.test(device)) throw new Error("nome del dispositivo non valido (es. PIC16F877A)");
  const clock = Number(opts.clock) || 0;
  const optimize = /^-O[0-9sg]$/.test(opts.optimize || "") ? opts.optimize : "-O0";
  const defines = (opts.defines || []).map((d) => String(d).trim().replace(/^-D/, "")).filter(Boolean);
  const includes = (opts.includes || []).map((d) => String(d).trim().replace(/^-I/, "")).filter(Boolean);
  const tool = TOOL_CODES[opts.tool] ? opts.tool : "PPK4";
  const dirName = `${name}.X`;
  const uuid = opts.uuid || "00000000-0000-0000-0000-000000000000";
  const files = {
    [`${dirName}/nbproject/project.xml`]: projectXml(name, uuid),
    [`${dirName}/nbproject/configurations.xml`]: configurationsXml({ name, compiler, device, tool, optimize, defines, includes, clock }),
    [`${dirName}/Makefile`]: makefile({ name, compiler, device, optimize, defines, includes, clock }),
    [`${dirName}/main.c`]: mainC({ compiler, device, clock }),
    [`${dirName}/config.h`]: configH({ device }),
    [`${dirName}/.gitignore`]: "build/\n*.p1\n*.d\n*.o\n*.elf\n*.hex\n*.map\nnbproject/private/\n",
  };
  return { dirName, files, compiler, device, tool };
}

module.exports = { COMPILERS, TOOL_CODES, generateMplabProject, projectXml, configurationsXml, makefile };
