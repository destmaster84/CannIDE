# CannIDE 1.0

IDE (Electron + CodeMirror 6) per sviluppo embedded in C/C++: AMD Vitis/Zynq, STM32, Microchip PIC e nativo x86/x64 su Linux e Windows.

## Cosa serve installare
- **Già incluso**: LLVM/clang 20 (compilatore, clangd, clang-tidy, clang-format, lld, llvm-ar/objcopy/size).
- **Dal sistema** (preinstallati): gcc/g++, make/CMake, gdb per x86/x64. Se presenti hanno la precedenza sul clang incluso (che è in coda al PATH).
- **Dal vendor, solo se usi quel target**: AMD Vitis/xsdb, ARM GNU Toolchain + OpenOCD/ST-Link per STM32, MPLAB X/XC per PIC.

## Distribuzione
| Piattaforma | Installer | Portabile |
|---|---|---|
| Windows x64 | `CannIDE-1.0.0-win-x64.exe` (NSIS, per utente) | `CannIDE-1.0.0-portable-x64.exe` |
| Linux x64 | `.deb` | `.AppImage`, `.tar.gz` |

## Build
```
npm ci
npm test
npm run dist:linux     # scarica LLVM in vendor/llvm e crea release/
npm run dist:win       # Windows (consigliato su runner Windows, vedi .github/workflows/release.yml)
```
Varianti senza LLVM: `dist:linux:nollvm`, `dist:win:nollvm`. Sviluppo: `npm start`. Autoverifica: `dev/selftest/`.
Le build sono senza firma digitale (SmartScreen può avvisare su Windows). macOS non è supportato in 1.0.

Cronologia: [CHANGELOG.md](CHANGELOG.md). Licenza: Apache-2.0 (LLVM: Apache-2.0 con LLVM Exceptions).
