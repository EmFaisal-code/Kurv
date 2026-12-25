$ErrorActionPreference = "Stop"

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$CepSource = Join-Path $ProjectRoot "cep"
$CepBinDir = Join-Path $CepSource "bin"
$UserCepExt = Join-Path $env:APPDATA "Adobe\CEP\extensions"
$LinkPath = Join-Path $UserCepExt "com.kurv.panel"
$OldLinkPath = Join-Path $UserCepExt "com.graphframe.panel"

Write-Host "[1/4] Building Tailwind UI assets..." -ForegroundColor Cyan
Push-Location (Join-Path $ProjectRoot "ui")
npm run build
Pop-Location

Write-Host "[2/4] Building kurv-server (release)..." -ForegroundColor Cyan
Push-Location $ProjectRoot
cargo build --release -p kurv-server
Pop-Location

Write-Host "[3/4] Copying kurv-server.exe into cep/bin..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $CepBinDir | Out-Null
$DstExe = Join-Path $CepBinDir "kurv-server.exe"
$OldExe = Join-Path $CepBinDir "kurv-server.exe.old"
Remove-Item -Force -ErrorAction SilentlyContinue $OldExe
if (Test-Path $DstExe) {
    try {
        Copy-Item -Force (Join-Path $ProjectRoot "target\release\kurv-server.exe") $DstExe -ErrorAction Stop
    } catch {
        Move-Item -Force $DstExe $OldExe
        Copy-Item -Force (Join-Path $ProjectRoot "target\release\kurv-server.exe") $DstExe
    }
} else {
    Copy-Item -Force (Join-Path $ProjectRoot "target\release\kurv-server.exe") $DstExe
}

Write-Host "[4/4] Linking After Effects CEP extension..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $UserCepExt | Out-Null
if (Test-Path $OldLinkPath) {
    $oldItem = Get-Item $OldLinkPath -Force
    if ($oldItem.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        $oldItem.Delete()
    }
}
if (Test-Path $LinkPath) {
    $item = Get-Item $LinkPath -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        $item.Delete()
    } else {
        throw "Existing non-junction folder found at $LinkPath. Please move or remove it manually."
    }
}
New-Item -ItemType Junction -Path $LinkPath -Target $CepSource | Out-Null

Write-Host "Done! Linked $LinkPath -> $CepSource" -ForegroundColor Green
Write-Host "Restart After Effects and open: Window -> Extensions -> Kurv" -ForegroundColor Yellow
