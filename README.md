# CannIDE

**A lightweight, cross-vendor IDE for embedded C/C++ — AMD Zynq, STM32, Microchip PIC and native x86/x64 — in one window, with the LLVM tooling already bundled.**

[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
![Version](https://img.shields.io/badge/version-1.0.0-green.svg)
![Platforms](https://img.shields.io/badge/platforms-Windows%20%7C%20Linux-lightgrey.svg)

CannIDE is an Electron + CodeMirror 6 desktop IDE built around a simple idea: an embedded developer should be able to **import a vendor project, build it, flash it and debug it** without juggling a different IDE for every chip family. It talks to the vendors' own command-line tools (Vitis, OpenOCD, MPLAB/XC) instead of replacing them, and ships with a clang/clangd toolchain so you only have to install what is truly vendor-specific.

> The user interface is in Italian with a complete English translation (`lib/lang/en.json`).

---

## Table of contents
- [Why CannIDE exists](#why-cannide-exists)
- [Goals](#goals)
- [Features](#features)
- [Supported targets](#supported-targets)
- [What you need to install](#what-you-need-to-install)
- [Download and build](#download-and-build)
- [Limitations (please read)](#limitations-please-read)
- [Project layout](#project-layout)
- [Contributing](#contributing)
- [License](#license)

## Why CannIDE exists

Embedded work is fragmented. Zynq projects live in Vitis (Eclipse/Theia based, heavy), STM32 in CubeIDE, PIC in MPLAB X, plain Linux/Windows C++ in yet another editor. Each has its own project format, its own debugger front end, its own quirks — and a developer who touches more than one family pays that cost every day.

At the same time, modern general-purpose IDEs (CLion, VS Code) offer excellent code intelligence, but their embedded support is either commercial, plugin-dependent, or assumes a single vendor.

CannIDE was created to fill that gap with a small, fast, self-contained tool that:
- understands the **project formats vendors already produce** (XSA, STM32CubeIDE (`.cproject`/`.ioc`), MPLAB X, plain CMake/Makefile),
- gives a **uniform workflow** (import → configure → build → program → debug) across families,
- brings **modern code intelligence** (clangd) and **embedded-specific analysis** (memory maps, register views, RTOS awareness, coverage) to every target,
- keeps the installation footprint of *non-vendor* software at zero.

## Goals

1. **One IDE for many families.** Same shortcuts, panels and debugging model for Zynq, STM32, PIC and native code.
2. **Minimal prerequisites.** Bundle LLVM/clang so only vendor tools (AMD, ST, Microchip) must be installed separately.
3. **Don't reinvent vendor tools — orchestrate them.** Use `xsdb`, `bootgen`, OpenOCD, `gdb`, XC compilers and show their results in a consistent UI.
4. **Make embedded-specific insight first-class**: linker map analysis, clock tree, pin muxing, configuration bits, RTOS tasks, code coverage.
5. **Be honest about what is verified.** Features that have only been tested against simulators or fake tools are documented as such (see [Limitations](#limitations-please-read)).
6. **Stay open and hackable.** Plain JavaScript, no framework lock-in, readable modules under `lib/` (main process) and `src/renderer/` (UI).

## Features

### Editor and code intelligence
- CodeMirror 6 editor with syntax highlighting for C/C++, Python, JSON, YAML, XML, Markdown, HTML/CSS/JS, device tree and Kconfig.
- **clangd** language server: completion, hover, diagnostics, go-to-definition, find usages (grouped), code actions, **rename with a preview of affected files**, and **call hierarchy** (callers / callees).
- Minimap, multi-tab editing, command palette, context menus, file explorer, global search.
- Integrated Git client: status, stage, commit, diff, history, branches, fetch/pull/push, stash, clone (uses the system `git`).
- Optional AI chat panel (Claude, OpenAI, GitHub Models, OpenRouter, Ollama, LM Studio) — disabled unless you configure a provider.
- Extension host with a subset of the VS Code extension API.

### Build, run, debug
- CMake / Makefile projects, with generator detection (Ninja, Unix Makefiles, MinGW, …).
- Debugging through **gdb** (`gdb-multiarch` for ARM) with breakpoints, logpoints, watch/evaluate, memory and register views, call stack and fault analysis for Cortex-M (HardFault decoding with the offending source line).
- Native x86/x64 debugging with the system `gdb`.
- One-click re-launch of the debug session with the **last saved launch settings**.

### AMD / Xilinx Zynq-7000
- Import of **XSA** hardware descriptions (viewer for the address map and peripherals).
- Workbench for Vitis tools: new application from XSA, BSP options, compile settings (`UserConfig.cmake`), **boot image** creation (BIF + `bootgen`), program and debug through `xsdb`.
- Device tree and Kconfig editing helpers.

### STM32
- Project detection and import, new-project templates.
- **Pin configurator** (alternate functions, conflicts, generated init code).
- **Clock configurator** (PLL, bus prescalers, flash latency, USB constraints) for **F1 and F4** families, generating register-level code.
- Debugging through OpenOCD + gdb.

### Microchip PIC
- Detection and import of MPLAB X projects, new-project templates.
- **Configuration-bits editor** driven by the device's `.PIC` (EDC) description, with a typical-bits fallback when no Device Family Pack is present.

### Analysis and quality tools
- **Memory analyzer**: parses the GNU ld `.map` file (flash/RAM usage per region, section, object and symbol).
- **Test panel**: discovers and runs **CTest** tests, shows results (JUnit) per test.
- **Code coverage**: `gcov` line coverage shown in the editor gutter and in a summary panel.
- **FreeRTOS awareness**: task list, states, priorities and stack high-water marks read live through gdb.
- **clang-tidy** and **clang-format** integration.

### Packaging
- Windows: NSIS **installer** (per-user) and **portable** executable.
- Linux: **AppImage**, **.deb** and **.tar.gz**.
- Bundled **LLVM/clang 20** (clang, clangd, clang-tidy, clang-format, lld, llvm-ar/objcopy/size) placed at the *end* of `PATH`, so a system gcc/g++ always wins when present.

## Supported targets

| Family | Project import | Build | Program | Debug | Extra tools |
|---|---|---|---|---|---|
| Native x86/x64 (Linux, Windows) | CMake / Makefile | gcc or clang | — | gdb | coverage, CTest, memory/asm views |
| AMD Zynq-7000 | XSA, Vitis workspaces | Vitis tools | xsdb | xsdb / gdb | XSA viewer, boot image |
| STM32 (F1, F4 best supported) | STM32CubeIDE (`.cproject`/`.ioc`), CMake | arm-none-eabi-gcc | OpenOCD / ST-Link | OpenOCD + gdb | pins, clock (F1/F4), FreeRTOS |
| Microchip PIC | MPLAB X projects | XC compilers | MPLAB tools | via MPLAB tools | config bits |

## What you need to install

| Need | Provided by |
|---|---|
| clang, clangd, clang-tidy, clang-format, lld, llvm binutils | **Bundled** in installer/portable builds |
| gcc/g++, make/CMake, gdb for x86/x64 | Your OS (pre-installed or via package manager) |
| AMD Vitis / Vivado tools (`xsdb`, `bootgen`) | AMD — only if you target Zynq |
| Arm GNU toolchain, OpenOCD / ST-Link tools, `gdb-multiarch` | Vendor/OS — only if you target STM32 |
| MPLAB X, XC8/XC16/XC32 | Microchip — only if you target PIC |

## Download and build

Pre-built packages are published under **Releases** (when available).

Build from source (Node.js 22+):

```bash
git clone https://github.com/<your-org>/cannide.git
cd cannide
npm ci
npm test            # unit tests (node:test)
npm run check:i18n  # translation ratchet
npm start           # run in development

npm run dist:linux  # AppImage, deb, tar.gz  (downloads LLVM into vendor/llvm)
npm run dist:win    # NSIS installer + portable (run on Windows; see CI workflow)
```

Variants without LLVM: `npm run dist:linux:nollvm`, `npm run dist:win:nollvm`.
`.github/workflows/release.yml` builds Windows and Linux packages on every `v*` tag.

## Limitations (please read)

CannIDE 1.0 is a first stable release, developed largely without access to every vendor's hardware. Please treat the following as known limits:

- **Hardware verification is incomplete.** AMD debugging/programming flows were exercised with generated scripts and fake tools (no real Vitis/xsdb or Zynq board). The PIC configuration-bit editor, STM32 pin and clock configurators and the FreeRTOS panel were validated with simulators (QEMU, host-compiled register tests) and unit tests, **not on real boards**. Always review generated code before flashing.
- **Platforms:** Windows x64 and Linux x64 only. **macOS is not supported** in 1.0; ARM hosts are not packaged.
- **Unsigned builds.** Windows SmartScreen may warn; installers are not code-signed.
- **Target coverage:** Zynq-7000 only (no Zynq UltraScale+/Versal yet); STM32 clock configurator covers F1/F4; pin data is not generated for every STM32 part; PIC debugging relies on Microchip tooling.
- **RTOS:** FreeRTOS only; no Zephyr/ThreadX/RTX views yet.
- **No SWO/RTT trace console** and no live-expression graphing; those need a real probe and are planned.
- **Git:** no visual merge-conflict resolver.
- **Bundled LLVM is a subset** (no libc++, no sanitizers, no lldb). It is meant for editing, analysis, linting and as a fallback compiler; production firmware builds should use the vendor-recommended toolchain.
- **Large download:** the bundled LLVM makes packages roughly 300–400 MB.
- **UI language** is Italian with English translation; other languages are not available.
- Not a replacement for vendor code generators (CubeMX, MCC, Vivado block design): it complements them.

## Project layout

```
main.js, preload.js      Electron main process and IPC bridge
lib/                     Main-process modules (build, debug, parsers, generators, vendor flows)
src/renderer/            UI (CodeMirror editor, panels, dialogs)
scripts/                 Bundling, LLVM fetch, i18n check
test/                    Unit tests (node:test)
dev/                     Self-tests (Playwright) and sample projects — not shipped
build/                   Icons
```

## Contributing

Contributions are very welcome — code, bug reports, documentation, translations and, above all, **testing on real hardware**.

**Especially valuable right now**
- Verifying the Zynq, STM32 and PIC flows on real boards and reporting what breaks.
- Support for more families (Zynq UltraScale+, STM32 G0/G4/H7/L4, PIC32, nRF, RP2040, ESP32).
- Zephyr / other RTOS awareness, SWO/RTT console, merge-conflict UI.
- macOS and Windows-on-ARM packaging.
- Translations and documentation.

**How to contribute**
1. Open an issue to discuss larger changes before starting.
2. Fork, create a feature branch, keep changes focused.
3. Run `npm test` and `npm run check:i18n` — new user-visible strings must be translated (Italian source + `lib/lang/en.json`).
4. Add tests for new logic (`test/*.test.js`); for hardware-dependent code, say clearly what was and was not verified.
5. Open a pull request describing the change and how you tested it.

By submitting a contribution you agree that it is licensed under the Apache License 2.0 (see section 5 of the license).

## License

Copyright 2026 The CannIDE contributors.

Licensed under the **Apache License, Version 2.0**. You may obtain a copy at <http://www.apache.org/licenses/LICENSE-2.0>. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

Binary releases bundle LLVM/clang (Apache License 2.0 with LLVM Exceptions); Electron and npm dependencies keep their own licenses.
