# Kurv

Modern After Effects CEP extension powered by a lightweight Rust engine (`kurv-core` / `kurv-server`) for Bezier & multi-keyframe easing, parametric curves, Kinetic Motion Lab (149 rigs), and Schwi v2 relative clip motion presets.

## Install / Update (Windows)

1. Download **`Kurv-Setup.exe`** from the [Latest Release](https://github.com/EmFaisal-code/Kurv/releases/latest).
2. Close After Effects (if open) and double-click **`Kurv-Setup.exe`**.
   - Automatically installs/updates the CEP extension to `%APPDATA%\Adobe\CEP\extensions\com.kurv.panel`.
   - Automatically enables `PlayerDebugMode = 1` (`CSXS.9`–`CSXS.13`).
   - Preserves all your presets, settings, and wallpapers in `%APPDATA%\Kurv`.
3. Open After Effects -> **Window -> Extensions -> Kurv**.

Future updates are detected automatically inside **Config -> Software Update** with one-click **Download & Update**.

## Build From Source

Requirements: Rust toolchain (`cargo`) and Node.js (`npm`).

```powershell
# Local dev build + AE CEP junction link
.\scripts\link-ae.ps1

# Full release build (Kurv-Setup.exe + Portable zip in dist/)
.\scripts\build-release.ps1 -Version "1.0.0" -GitHubRepo "EmFaisal-code/Kurv"
```
