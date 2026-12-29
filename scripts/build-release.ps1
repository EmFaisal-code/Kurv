param(
    [string]$Version = "",
    [string]$GitHubRepo = ""
)

$ErrorActionPreference = "Stop"

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$UiDir = Join-Path $ProjectRoot "ui"
$CepDir = Join-Path $ProjectRoot "cep"
$DistDir = Join-Path $ProjectRoot "dist"
$ReleaseJsonPath = Join-Path $UiDir "src\release.json"

# Optional version & GitHub repo sync across all files
$relCfg = Get-Content -Raw $ReleaseJsonPath | ConvertFrom-Json
if ($Version -ne "") {
    $cleanVer = $Version.TrimStart("v", "V")
    $relCfg.version = $cleanVer

    $cargoToml = Join-Path $ProjectRoot "Cargo.toml"
    $cargoTxt = (Get-Content -Raw $cargoToml) -replace '(?m)^version\s*=\s*"[^"]+"', ('version = "' + $cleanVer + '"')
    Set-Content -NoNewline -Encoding UTF8 $cargoToml $cargoTxt

    $pkgJson = Join-Path $UiDir "package.json"
    $pkgTxt = (Get-Content -Raw $pkgJson) -replace '("version"\s*:\s*)"[^"]+"', ('$1"' + $cleanVer + '"')
    Set-Content -NoNewline -Encoding UTF8 $pkgJson $pkgTxt

    $manifestXml = Join-Path $CepDir "CSXS\manifest.xml"
    $manTxt = (Get-Content -Raw $manifestXml) -replace 'ExtensionBundleVersion="[^"]+"', ('ExtensionBundleVersion="' + $cleanVer + '"')
    $manTxt = $manTxt -replace '(<Extension Id="com\.kurv\.panel\.main" Version=")[^"]+(")', ('${1}' + $cleanVer + '${2}')
    Set-Content -NoNewline -Encoding UTF8 $manifestXml $manTxt
}

if ($GitHubRepo -ne "") {
    $repoClean = $GitHubRepo.Trim().TrimEnd("/")
    if ($repoClean -match "github\.com/([^/]+/[^/]+)") {
        $repoClean = $Matches[1] -replace "\.git$", ""
    }
    $relCfg.githubRepo = $repoClean
    $relCfg.releasePageUrl = "https://github.com/$repoClean/releases/latest"
}

if ($Version -ne "" -or $GitHubRepo -ne "") {
    ($relCfg | ConvertTo-Json -Depth 4) + "`n" | Set-Content -NoNewline -Encoding UTF8 $ReleaseJsonPath
}

$FinalVersion = $relCfg.version
Write-Host "=== Building Kurv v$FinalVersion Release Package ===" -ForegroundColor Cyan

Write-Host "[1/5] Building UI assets (Tailwind + static sync)..." -ForegroundColor Cyan
Push-Location $UiDir
npm run build
Pop-Location

Write-Host "[2/5] Building kurv-server.exe (release, static CRT)..." -ForegroundColor Cyan
Push-Location $ProjectRoot
cargo build --release -p kurv-server
Pop-Location

$CepBinDir = Join-Path $CepDir "bin"
New-Item -ItemType Directory -Force -Path $CepBinDir | Out-Null
Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $CepBinDir "*.old")
$DstServer = Join-Path $CepBinDir "kurv-server.exe"
try {
    Copy-Item -Force (Join-Path $ProjectRoot "target\release\kurv-server.exe") $DstServer -ErrorAction Stop
} catch {
    Move-Item -Force $DstServer (Join-Path $CepBinDir "kurv-server.exe.old")
    Copy-Item -Force (Join-Path $ProjectRoot "target\release\kurv-server.exe") $DstServer
}

Write-Host "[3/5] Staging clean extension payload (no .debug / no .old)..." -ForegroundColor Cyan
$StageRoot = Join-Path $DistDir "_staging"
$StageExt = Join-Path $StageRoot "com.kurv.panel"
if (Test-Path $StageRoot) { Remove-Item -Recurse -Force $StageRoot }
New-Item -ItemType Directory -Force -Path (Join-Path $StageExt "CSXS"), (Join-Path $StageExt "host"), (Join-Path $StageExt "bin") | Out-Null

$TopFiles = @("index.html", "app.js", "motion-lab.js", "rel-presets.js", "styles.css", "csinterface-lite.js", "release.json")
foreach ($f in $TopFiles) {
    Copy-Item -Force (Join-Path $CepDir $f) (Join-Path $StageExt $f)
}
Copy-Item -Force (Join-Path $ProjectRoot "LICENSE") (Join-Path $CepDir "LICENSE")
Copy-Item -Force (Join-Path $ProjectRoot "LICENSE") (Join-Path $StageExt "LICENSE")
Copy-Item -Force (Join-Path $CepDir "CSXS\manifest.xml") (Join-Path $StageExt "CSXS\manifest.xml")
Copy-Item -Force (Join-Path $CepDir "host\index.jsx") (Join-Path $StageExt "host\index.jsx")
Copy-Item -Force $DstServer (Join-Path $StageExt "bin\kurv-server.exe")

Write-Host "[4/5] Building Kurv-Setup.exe (one-click installer & auto-updater)..." -ForegroundColor Cyan
$env:KURV_PAYLOAD_DIR = $StageExt
Push-Location $ProjectRoot
cargo build --release -p kurv-installer
Pop-Location
Remove-Item Env:\KURV_PAYLOAD_DIR -ErrorAction SilentlyContinue

Write-Host "[5/5] Packaging dist/ deliverables..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $DistDir | Out-Null
$SetupOut = Join-Path $DistDir "Kurv-Setup.exe"
Copy-Item -Force (Join-Path $ProjectRoot "target\release\Kurv-Setup.exe") $SetupOut

$ZipOut = Join-Path $DistDir "Kurv-v$FinalVersion-Portable.zip"
Remove-Item -Force -ErrorAction SilentlyContinue $ZipOut
Compress-Archive -Path $StageExt -DestinationPath $ZipOut -CompressionLevel Optimal

$ReadmeOut = Join-Path $DistDir "README-INSTALL.txt"
$ReadmeText = @"
Kurv v$FinalVersion - After Effects Motion & Easing Panel
=========================================================

CARA INSTALL / UPDATE (1 KLIK - DIREKOMENDASIKAN):
1. Tutup After Effects terlebih dahulu (jika sedang terbuka).
2. Klik 2x file "Kurv-Setup.exe".
   - Otomatis memasang / memperbarui ekstensi ke:
     %APPDATA%\Adobe\CEP\extensions\com.kurv.panel
   - Otomatis mengaktifkan PlayerDebugMode (CSXS.9 - CSXS.13) di Windows Registry.
   - Preset, pengaturan, dan wallpaper kamu di %APPDATA%\Kurv TIDAK akan terhapus.
3. Buka After Effects -> Window -> Extensions -> Kurv.

UNINSTALL (OPSIONAL):
Jalankan lewat CMD/PowerShell:  Kurv-Setup.exe --uninstall

UNTUK DEVELOPER (PUBLISH UPDATE BARU DI GITHUB RELEASES):
1. Pastikan repo GitHub sudah diisi sekali saat build:
   .\scripts\build-release.ps1 -Version "1.0.1" -GitHubRepo "username/nama-repo"
2. Buat Release baru di GitHub dengan tag "v1.0.1" dan upload file:
   dist\Kurv-Setup.exe
3. Semua user Kurv akan otomatis mendapat notifikasi update & bisa klik "Download & Update" langsung dari dalam panel!
"@
Set-Content -Encoding UTF8 $ReadmeOut $ReadmeText

Remove-Item -Recurse -Force $StageRoot

Write-Host ""
Write-Host "Release v$FinalVersion siap dibagikan di: $DistDir" -ForegroundColor Green
Get-ChildItem $DistDir | Select-Object Name, @{Name="SizeMB";Expression={[math]::Round($_.Length/1MB, 2)}}, LastWriteTime | Format-Table -AutoSize
