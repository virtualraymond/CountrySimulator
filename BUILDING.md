# Building Ledger of Nations (v3) on Windows

This guide is written for a person or a Claude Code agent building the game on a fresh Windows PC.
**Just want to play?** Download `LedgerOfNations-v3-Setup.exe` from this repository's Releases page and run it. Nothing below is needed.

## What the build produces

A Windows x64 player (`Ledger.exe`, IL2CPP / C++ backend, Master compiler configuration) and, optionally, a setup installer.
The game has no internet or library downloads at build time: the one Unity package it uses (Newtonsoft Json 3.2.2) is stored in `game/Unity/Packages/`, and the verified 1836 Earth starting balance is stored in `game/seeds/earth1836/`. **Victoria 3 is not needed.**

## Requirements (install once)

| Tool | Version | Notes |
|---|---|---|
| Windows | 10/11 x64 | |
| Git | any recent | to clone this repo |
| Unity Editor | **6000.7.1f1** exactly | Install through Unity Hub with the module **Windows Build Support (IL2CPP)**. A Unity account (free Personal licence) must be signed in once in Unity Hub so batch-mode builds are licensed. |
| Visual Studio 2022 (Community is fine) or VS Build Tools 2022 | 17.x | Workload **Desktop development with C++** (MSVC v143 + Windows 10/11 SDK). IL2CPP compiles C++ with it. |
| Node.js | 22 or newer (24 tested) | runs the build script |
| Inno Setup | 6.x | only for the installer (`winget install JRSoftware.InnoSetup`) |

The build script expects Unity at `C:\6000.7.1f1\Editor\Unity.exe`. Unity Hub normally installs to `C:\Program Files\Unity\Hub\Editor\6000.7.1f1\Editor\Unity.exe`; in that case set `UNITY_EDITOR` (below).

## Build steps (PowerShell)

```powershell
git clone https://github.com/virtualraymond/CountrySimulator.git
cd CountrySimulator
git checkout v3
cd game

# Only if Unity is not at C:\6000.7.1f1\Editor\Unity.exe:
$env:UNITY_EDITOR = 'C:\Program Files\Unity\Hub\Editor\6000.7.1f1\Editor\Unity.exe'

# Optional quick check that the bundled starting balance is accepted (seconds, no Unity):
node Unity/Tools/native-release.mjs --content-check

# Full build: stages a private copy of the Unity project in %TEMP%, runs Unity in batch mode, audits the result.
node Unity/Tools/native-release.mjs
```

The full build takes roughly 15–40 minutes (IL2CPP Master is slow). It prints `Unity build log: <path>` near the start; read that file if Unity fails. On success the last line is the path to `Ledger.exe`, inside `game\Unity\Builds\Native-XXXX-YYYY\`. That folder is the complete game; `Play Fullscreen.lnk` in it starts the game the intended way (`Ledger.exe -ledgerEarth -force-d3d11 -screen-fullscreen 1 -window-mode borderless`).

## Make the installer

```powershell
$player = (Get-ChildItem game\Unity\Builds -Directory | Sort-Object LastWriteTime | Select-Object -Last 1).FullName
& "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe" /DPlayerDir="$player" /DAppVersion=v3 /O"$PWD\dist" game\Unity\Tools\installer\Ledger.iss
```

(If Inno Setup was installed for all users, ISCC is at `C:\Program Files (x86)\Inno Setup 6\ISCC.exe`.) The result is `dist\LedgerOfNations-v3-Setup.exe`: a per-user install (no admin prompt) with Start menu and optional desktop shortcuts and an uninstaller in Windows Settings > Apps.

## Troubleshooting

- **`Stale Earth simulation` / `Missing required historical Earth seed`:** the stored starting balance only matches the exact simulation sources it was verified against (a fingerprint of `game/core`, `game/Unity/Assets/Simulation` and a few tools). An unmodified v3 checkout matches. If you change simulation code, the balance must be regenerated with `game/tools/seed-balance` (see its README). That step imports Victoria 3 data and therefore needs Victoria 3 installed, so ask the repository owner for a regenerated `game/seeds/earth1836` instead. Do not edit `verified.json` to silence the check.
- **`LEDGER_EARTH_SEED_DIR`:** if set, it overrides the stored balance. Leave it unset.
- **Unity licence errors in the log:** open Unity Hub, sign in and activate a Personal licence, then rerun.
- **IL2CPP / C++ errors (`Unable to find a C++ compiler`):** install the Visual Studio *Desktop development with C++* workload.
- **Unity opens the project and wants to download packages:** only built-in Unity modules and the bundled Newtonsoft package are used; no registry access is required.
- **Other tools in this repo** (tests, harness, profiling, seed balancing, `game/tools/v3-*`) are development tools. Several read a local Victoria 3 install; none of them are needed to build or play.
