# Changelog

## 1.0.0
- Prima versione stabile. LLVM/clang (clang, clangd, clang-tidy, clang-format, lld, llvm-ar/objcopy/size) incluso negli installer e nel portabile: su Windows/Linux servono solo i tool dei vendor (AMD Vitis, STM32 / OpenOCD, Microchip XC/MPLAB).
- Analizzatore memoria (.map), configuratori PIC config bits / pin / clock STM32 (F1, F4), pannello CTest, copertura codice (gcov), pannello FreeRTOS, rinomina con anteprima, gerarchia chiamate.
- Il debug AMD riparte con le ultime impostazioni salvate invece di aprire la finestra.
- Pulizia del repository: test di autoverifica e esempi in dev/.

## 0.20.1 — Percorso installazione AMD, correzione rilevamento Zynq-7000

- **Correzione:** un progetto Vitis Zynq-7000 (Cortex-A9) poteva essere rilevato come MicroBlaze (vinceva il primo nome di processore trovato nei file). Ora vince il processore più specifico e MicroBlaze vale solo se non c'è un core ARM; la finestra di programmazione sceglie la famiglia dal progetto importato.
- **Strumenti → Rileva strumenti → Installazione AMD / Xilinx:** indichi la cartella di installazione (va bene la radice, `Vitis/<versione>` o `Vivado/<versione>`) e la versione; CannIDE guarda dentro (`bin`, `gnu/**/bin`) e, di default, usa compilatori AMD (gcc/gdb arm-none-eabi, aarch64, MicroBlaze), xsdb, hw_server, bootgen e program_flash **prima** di quelli nel PATH, anche per compilazione e debug.

## 0.20.0 — Banco di lavoro AMD Zynq-7000 (strumenti Vitis)

*Menu Progetto → Banco di lavoro Zynq-7000… (o palette "Zynq-7000: …").* CannIDE usa gli **strumenti nativi AMD** (xsdb/xsct, hw_server, bootgen, `vitis`), rilevati in automatico (cartelle di installazione standard, PATH) o indicati a mano in Strumenti → Rileva strumenti.

- **Configurazione Run / Debug** come le *Debug Configurations* di Vitis: host:porta di hw_server, filtro cavo JTAG, reset di sistema, programmazione del bitstream, inizializzazione PS (`ps7_init`/`ps7_post_config` oppure **flusso FSBL**), accesso forzato alla memoria, ELF per core (A9 #0 / #1) con stop a `main`/entry, Tcl utente prima/dopo. Esegui, Debug (server gdb di xsdb + debugger di CannIDE), solo FPGA, *Mostra script*. Salvata in `.cannide/zynq-launch.json`.
- **Linker script**: legge `lscript.ld`, cambia stack/heap e la regione di memoria di ogni sezione, oppure genera quello standard Zynq-7000 (resta una copia `.bak`).
- **Compilazione**: `UserConfig.cmake` (define, percorsi include/librerie, ottimizzazione, avvisi, opzioni extra, linker script).
- **BSP**: stdin/stdout, librerie (xilffs, lwip…), opzioni extra — Vitis Unified (python) o classico (xsct).
- **Nuova applicazione da XSA** (piattaforma + app da modello) e **immagine di boot** (BIF + `bootgen -arch zynq`).

**Limiti onesti:** durante lo sviluppo non c'erano Vitis/Vivado/hardware Zynq. Sono stati provati solo gli script generati e l'interfaccia (test unitari e selftest GUI con strumenti finti). Comandi xsdb/xsct, nomi dell'API Python di Vitis, nomi dei modelli e variabili di `UserConfig.cmake` seguono la documentazione AMD come la ricordo e **potrebbero richiedere ritocchi per la tua versione** (usa *Mostra script* per leggere e modificare ciò che viene eseguito). **Non è identico** all'IDE nativo: mancano le pagine Eclipse/Vitis (modifica piattaforma hardware, block design Vivado, trace/profiling di sistema, analisi prestazioni, avvio QEMU, debug Linux/Petalinux).

## 0.19.0 — Extension host, client Git, chat AI, pagina iniziale e avvio

- Extension host: il codice delle estensioni VS Code gira in un processo Node separato, con un sottoinsieme dell'API `vscode` (comandi, messaggi, configurazione, documenti, completamento/hover/definizione/riferimenti/formattazione, diagnostica, barra di stato, output). Alla prima esecuzione ti viene chiesto di autorizzare ogni estensione. Webview, viste ad albero, debug adapter, SCM, test e altre API NON sono supportate (vedi README.md in inglese per l'elenco).
- Client Git (Ctrl+Maiusc+G): stato, stage, commit, diff, cronologia, branch, fetch/pull/push, stash, init, clone. Usa il `git` di sistema; niente richiesta password (usa credential helper o chiave SSH).
- Chat AI (Ctrl+Alt+I): Claude, OpenAI, GitHub Models, OpenRouter, Ollama e LM Studio (rilevamento automatico), endpoint compatibili OpenAI. Copilot Chat non ha API pubbliche: l'opzione usa GitHub Models con un token.
- Splash all'avvio, pagina iniziale con progetti e file recenti, preferenze «All'avvio» (riapri progetto e file / solo progetto / pagina iniziale), disattivabili.
- Limiti: provato con test automatici, un'estensione di prova e un server AI finto; nessuna estensione VS Code reale, servizio AI reale o account Copilot disponibili.

## 0.18.0 — STM32 e Microchip PIC: rilevamento, nuovi progetti, importazione

- Rilevamento automatico di compilatori, debugger e programmatori (Strumenti → *Rileva strumenti STM32 e PIC…*), anche nelle cartelle standard di CubeIDE/CubeCLT e MPLAB X/XC.
- Nuovo progetto STM32 (≈33 MCU nel catalogo o qualsiasi nome) e nuovo progetto PIC (XC8/XC16/XC32/XC-DSC) con CMake, preset e programmazione via ipecmd/pymcuprog.
- Importazione di progetti MPLAB X (genera CMake senza toccare nbproject); all'apertura di una cartella CubeIDE/MPLAB X viene proposta l'importazione.
- Limiti: compilatori XC, MPLAB X e CubeIDE non erano disponibili durante lo sviluppo (rilevamento provato su filesystem simulato, build con compilatore finto); percorsi, codici ipecmd e formato XML da verificare; tabella memorie STM32 da controllare sul datasheet; nessun debug gdb per PIC.

# CannIDE (italiano)

> English version: [README.md](README.md). Questo file conserva la documentazione italiana completa (note di ogni versione e limiti).

IDE desktop (Electron) per sviluppo embedded. Editor scritto su CodeMirror 6, C/C++ tramite clangd.

## Funzioni (v0.14.0)
**Editor (stile Notepad++ / CLion):** schede, multi-cursore (Alt+Maiusc+., Ctrl+clic), selezione a blocco (Alt+trascina o Maiusc+Alt+frecce), trova/sostituisci con regex, trova/sostituisci nei file,
piegatura codice, parentesi automatiche, evidenziazione per ~40 linguaggi (C/C++, Python, Verilog/VHDL, Tcl, CMake, device tree, Kconfig, BitBake, …),
tema scuro/chiaro, zoom (Ctrl+rotella), fine riga LF/CRLF, ripristino sessione, apertura rapida (Ctrl+P), palette comandi (Ctrl+Shift+P).

**C/C++ con clangd:** completamento, diagnostica e clang-tidy in tempo reale, hover, vai alla definizione (F12 / Ctrl+clic),
trova riferimenti (Shift+F12), rinomina simbolo su più file (F2), formattazione (Shift+Alt+F).

**Progetto e build:** preset CMake, configura/compila/test (CTest), errori del compilatore nel pannello Problemi, terminale semplificato,
analisi cppcheck, Valgrind, sanitizer (ASan/UBSan/TSan), copertura (gcovr), nuovo progetto (host con test, Cortex-M, Zynq, Linux aarch64).

**Toolchain da file di script** (come CLion): `settings64.sh/.bat` di Vitis, `environment-setup-*` di un SDK Yocto, `zephyr-env.sh`, … L'ambiente viene catturato e usato da build, terminale e clangd.

**Hardware Xilinx:** apertura di file `.xsa` (dispositivo, board, periferiche PS, IP nella PL) e generazione di bozze di device tree;
editor grafico per device tree (`.dts/.dtsi/.overlay`) e per Kconfig (`.config`).

**Debugger (gdb via GDB/MI):** breakpoint con clic nel margine o F9 (anche non risolti/pending), riga di esecuzione evidenziata, F5/F10/F11/Shift+F11,
stack delle chiamate, variabili locali espandibili (strutture, array, puntatori) con modifica del valore, espressioni osservate, valutazione al passaggio del mouse,
registri (con evidenza dei valori cambiati), memoria, console gdb. Tre modalità: programma locale, target remoto (gdbserver/QEMU) e microcontrollori/SoC con OpenOCD
(avvia OpenOCD, collega gdb, `reset halt`, `load`, ferma su `main`). Il gdb usato è quello della toolchain attiva.

**Yocto Project (solo Linux):** pannello con layer e ricette, build dell'immagine o di una singola ricetta, vista dei task bitbake con avanzamento (n/totale), errori e avvisi,
editor ricette `.bb/.bbappend` (variabili, inherit, esecuzione dei task), editor immagine su `local.conf` (machine, distro, pacchetti, feature, formati),
editor layer su `bblayers.conf` (aggiungi, rimuovi, riordina, controlli di compatibilità), nuova ricetta e nuovo bbappend.

## Novità 0.13
**Barra dei menu completa** (File, Modifica, Vai, Visualizza, Compila, Debug, Strumenti, Yocto, Aiuto) con le scorciatoie accanto a ogni voce. Le scorciatoie seguono **Visual Studio** (F5 avvia, Ctrl+F5 senza debug, Shift+F5 ferma, F9 breakpoint, Alt+F9 condizione, F10/F11/Shift+F11 passi, Ctrl+F10 fino al cursore, F7 compila, Ctrl+K Ctrl+C commenta, Ctrl+K Ctrl+K segnalibro, Ctrl+M Ctrl+M comprimi, F12, Shift+F12…); sono supportati gli accordi a due tasti. «Strumenti → Scorciatoie da tastiera…» le mostra tutte, segnala i conflitti e permette di cambiarle.

**Editor:** selezione a blocco da tastiera (Maiusc+Alt+frecce), segnalibri nel margine (persistenti per progetto, navigazione tra file), spazi e tabulazioni visibili, minimappa, valori delle variabili accanto al codice durante il debug, duplica/sposta/elimina/unisci/ordina righe, MAIUSCOLO/minuscolo, commenta/decommenta. **Codifiche:** UTF-8 (con/senza BOM), UTF-16, Windows-125x, ISO-8859-x, CP437, Shift_JIS, GBK e altre; rilevamento automatico e, dalla barra di stato, «riapri con codifica» o «salva con codifica».

**Opzioni di compilazione e link** (Compila → Opzioni…): tipo di build, ottimizzazione, debug info, standard C/C++, avvisi, sanitizer, LTO, gc-sections, file .map, -D/-I/-l, linker script, flag aggiuntivi. Sono salvate per progetto e passate a CMake come `-D…` (sopra al preset).

**Debug:** formato dei valori per variabili locali, espressioni e singole voci (naturale, esadecimale, decimale con/senza segno, binario, ottale, carattere, stringa ASCII, virgola mobile) anche per **array, strutture e puntatori**; **osservazione in tempo reale** (il valore si aggiorna mentre il programma gira: lettura diretta della memoria di processo su Linux, lettura via OpenOCD sui target in corsa, oppure campionamento con pausa breve opzionale); condizioni e «salta N volte» sui breakpoint; esegui fino al cursore; istruzione macchina (stepi/nexti); **disassemblato**; collegamento a un processo (attach); memoria in più viste (byte, 8/16/32/64 bit con e senza segno, float/double, ASCII) con scrittura; impostazioni di debug (print elements, ambiente, sostituzione percorsi, comandi gdb iniziali).

**Strumenti e hardware:** «Rileva strumenti installati» cerca nel PATH e nelle installazioni AMD standard (cmake, compilatori, gdb, OpenOCD, XSDB, program_flash, bootgen, STM32CubeProgrammer, J-Link, pyOCD, esptool…) e permette di indicare i percorsi a mano. **Importa workspace Vitis** (Unified IDE 2023.2+, in particolare 2026.1, e progetti Eclipse classici): componenti, piattaforma/XSA, ELF, configurazioni di lancio; compilazione dalla cartella di build già configurata o con `vitis -s`. **Programma dispositivo**: bitstream/ELF/flash/BOOT.bin con XSDB, program_flash e bootgen, OpenOCD, STM32CubeProgrammer, st-flash, J-Link, pyOCD, nrfjprog, esptool, dfu-util, avrdude (i comandi sono eseguiti senza shell).

### Cosa NON è stato verificato
La logica è coperta da test automatici e il collaudo grafico gira in un display virtuale con gdb reale; **non sono stati provati** (anche per i probe) hardware reale (JTAG, schede, flash), OpenOCD/hw_server dal vivo e un'installazione reale di Vitis: i comandi AMD, lo script `vitis -s` e la lettura dei workspace Vitis seguono il formato noto della documentazione e vanno controllati sul tuo ambiente. Il live watch su target in corsa via OpenOCD e la lettura di `/proc/<pid>/mem` sono testati solo con programmi locali. Il file `ide/` (estensione VS Code) non è stato modificato.

## Aggiornamento 0.13.1
- **Menu «Progetto»** nella barra dei menu: nuovo progetto, apri cartella, importa workspace Vitis, apri XSA, editor Device Tree/Kconfig, Kconfig radice, toolchain (seleziona/aggiungi/info/rimuovi), analisi (cppcheck, Valgrind, sanitizer, copertura), verifica ambiente, clangd. Sono le stesse voci del pannello «#» (Strumenti).
- **Elenchi a discesa** (combobox) con i colori del tema: il tema scuro/chiaro viene comunicato anche al sistema (`color-scheme` e `nativeTheme`).
- **Nuovi tipi di progetto nativo:** `host-x64` (64 bit) e `host-x86` (32 bit, `-m32`, richiede gcc-multilib o una toolchain i686), oltre a `host`; tutti con preset debug/release/asan/ubsan/tsan/coverage, test CTest e configurazione di debug locale (gdb) già pronta.
- **Debug con probe e server gdb** per qualsiasi progetto (Debug → Configura e avvia… → «Probe di debug / server gdb»): ST-Link, SEGGER J-Link (via OpenOCD o JLinkGDBServer), CMSIS-DAP, Digilent JTAG-HS3/HS2, TI XDS110, FTDI/OpenOCD personalizzato, st-util, pyOCD, Black Magic Probe e gdbserver remoto via Ethernet/TCP (scheda Linux, QEMU, stub). Parametri: file target, trasporto SWD/JTAG, velocità, numero di serie, porta, caricamento e reset all'avvio, comandi gdb dopo la connessione. Nel dialogo «Nuovo progetto» si può preimpostare il probe.
- La configurazione di debug è ora **per progetto**.

### 0.13.2
I progetti nativi generati aggiungono `-gdwarf-4` con Clang su Windows (LLVM usa di default il target MSVC e produce simboli `.pdb` che gdb non legge). Non verificato su Windows reale.

### 0.15.0
- **Pannelli agganciabili singolarmente**: Stack, Variabili, Espressioni, Osservazione live, Breakpoint, Registri, Disassemblato, Memoria e il nuovo Grafico live si possono spostare uno per uno
  nella barra laterale, in un **pannello destro** (ridimensionabile), come **scheda del pannello inferiore** o in una **finestra mobile** (trascinabile e ridimensionabile).
  Si sposta trascinando il titolo del pannello (compare l'area di rilascio) oppure dal menu «⋮» / tasto destro sul titolo; il trascinamento dentro la stessa zona li riordina.
  Il layout è salvato nelle impostazioni; comando «Pannelli: ripristina il layout predefinito» (e «sposta tutti…»). Comandi «Pannello: mostra …» per ognuno.
- **Grafico live**: tasto destro su una variabile numerica dell'Osservazione live (anche campo di struct o elemento di array) → «Aggiungi al grafico» (per le strutture/array: «campi numerici»).
  Tracce con colore (clic sul quadratino per cambiarlo), visibilità, finestra 5 s…10 min (anche con la rotella), scala Y automatica o manuale, «a scalino», «normalizza» (0–100% per confrontare grandezze diverse),
  pausa, cursore con i valori sotto il mouse, esportazione **PNG** e **CSV**. I campioni sono registrati a ogni aggiornamento del live watch (intervallo impostabile); il valore resta fino al campione successivo.
- **Aspetto stile VS Code**: palette scura/chiara aggiornata, sezioni con chevron, schede con filetto superiore, breadcrumb del file, barra di stato azzurra (arancione durante il debug),
  **barra di debug fluttuante** con icone, scrollbar sottili, menu e finestre arrotondati.
- Nessuna funzione tolta: i pannelli sono gli stessi elementi di prima, spostati nel DOM.

#### Non verificato / limiti in 0.15.0
Provato nella finestra reale (xvfb) con un programma nativo e gdb; non su Windows né con un target hardware (il live watch su hardware dipende da OpenOCD/halt sampling, già descritti sopra).
Problemi, Output, Console debug, Terminale e Risultati restano schede fisse del pannello inferiore (non agganciabili altrove); le finestre mobili non si agganciano trascinandole (si usa il menu «⋮»).
La frequenza massima del grafico è quella del live watch (250 ms di default; la lettura via gdb/OpenOCD è più lenta).

### 0.14.0
- **Importa progetto STM32CubeIDE** (Progetto/Strumenti → «Importa progetto STM32CubeIDE…», comando `cube.import`): legge `.project`, `.cproject`, `.ioc` e i `.launch`
  e genera `CMakeLists.txt`, `cmake/toolchain.cmake` e `CMakePresets.json` **senza toccare i file di CubeIDE** (i file già presenti non vengono sovrascritti; un
  `CMakeLists.txt` esistente resta quello in uso). Importati, per ogni configurazione (Debug/Release/personalizzate): core (`-mcpu`, FPU, float-ABI, thumb), simboli
  (`-D`), percorsi di include, ottimizzazione e livello di debug, standard C/C++, altre opzioni del compilatore/assemblatore/linker, librerie, linker script,
  newlib-nano, `--gc-sections`, `-u _printf_float`, cartelle sorgenti con le esclusioni (anche diverse per configurazione) e risorse collegate (`linkedResources`).
  Dal `.ioc`: MCU, package, scheda, periferiche, pacchetto firmware. Dal `.launch`: interfaccia SWD/JTAG, porta, SVD.
  Il debug è impostato con ST-Link: OpenOCD (`target/stm32XXx.cfg` scelto dalla famiglia) oppure **ST-LINK GDB server** di CubeIDE (nuovo probe `stlink-gdbserver`).
  Rileva l'installazione di CubeIDE (toolchain, ST-LINK_gdbserver, CubeProgrammer).
  Non importati: opzioni per singola cartella/file, rigenerazione da CubeMX (resta compito di CubeIDE/CubeMX; poi basta reimportare), variabili Eclipse di altri progetti.
- **Versione portable**: `npm run dist:portable` (Windows, `CannIDE-<versione>-portable-x64.exe`, un solo file, nessuna installazione). Impostazioni e sessione vivono nella
  cartella `CannIDE-data` accanto al file. Funziona anche con la cartella decompressa o l'AppImage: basta un file `portable.txt` accanto (o una cartella `CannIDE-data`).
  Il target Linux produce anche un `.tar.gz`.

### 0.14.1
- **Formato per singola riga**: tasto destro su una variabile locale, un'espressione osservata, un campo di struttura/array o una riga del live watch → menu con Copia e **Formato** (naturale, esadecimale, decimale, binario, ottale, carattere, stringa ASCII, virgola mobile), con «Ripristina formato predefinito». Ogni riga può avere un formato diverso dal formato generale del pannello; i formati di locali ed espressioni sono salvati nelle impostazioni (i campi annidati valgono per la sessione e per i percorsi salvati).

#### Non verificato in 0.14.0
Nessun progetto CubeIDE reale né hardware ST-Link a disposizione: parser e generatore sono provati su un progetto sintetico costruito sul formato noto di CubeIDE
(configurazione CMake provata con GCC host, non con arm-none-eabi-gcc); i nomi esatti delle opzioni `.cproject` e degli attributi `.launch` possono cambiare tra versioni di CubeIDE;
gli argomenti di `ST-LINK_gdbserver` (-p -l -d -cp -i) sono scritti dalla documentazione ricordata e vanno verificati. Il file portable per Windows non è stato costruito qui (serve Windows o Wine).

## Non ancora presente
Terminale PTY completo, SDTGen/Lopper e generazione BSP, interrupt/clock da XSA, programmi che leggono da stdin sotto il debugger, firma del codice dell'installer, macOS.

## Sviluppo
    npm install
    npm test            # test della logica
    npm start           # compila l'interfaccia e avvia l'IDE
    npm run dist:win    # installer Windows (da eseguire su Windows)
    npm run dist:linux  # AppImage e .deb (da eseguire su Linux)

Requisiti: Node 22 LTS. Per C/C++ servono `cmake`, un compilatore e `clangd` nel PATH (o una toolchain attivata da script); per il debug `gdb`.
Tasto destro ovunque: nell'editor (taglia, copia, incolla, definizione, riferimenti, rinomina, breakpoint…), nei campi di testo, nelle schede e in tutti i pannelli (Output, Problemi, Terminale, Console debug, Bitbake, Risultati, variabili e stack del debugger): copia selezione, riga, percorso e riga, valore, tutto il contenuto, pulisci.
Il comando «CMake: scegli il generatore» permette di forzare Ninja, MinGW Makefiles, Visual Studio…
Il comando «Ambiente: verifica gli strumenti di sviluppo» mostra cosa manca e come installarlo (su Windows con `winget`). Se Ninja non c'è, l'IDE usa da sola `make`/`mingw32-make`.
Collaudo automatico con display virtuale (Linux): `xvfb-run -a electron . --no-sandbox --self-test=/tmp/out` (oltre 55 scenari reali: clangd, CMake, gdb, gdbserver, XSA, Yocto simulato).

## Installer Windows senza Windows
`installer/cannide.nsi` costruisce un installer per utente (senza amministratore) con `makensis` anche da Linux:
    npx electron-builder --win dir --x64
    makensis -DVERSION=0.11.0 -DSRCDIR=../release/win-unpacked -DOUTFILE=../release/Setup.exe installer/cannide.nsi
