<#
.SYNOPSIS
  One-click launcher for Rover Backend, Control Station (5173), and Ground Station (5174).

.DESCRIPTION
  Runs Backend via uvicorn WITHOUT --reload (stable for live runs) and serves
  Control_Station & Ground_Station production builds (or dev servers with -Dev).

.EXAMPLE
  .\start_station.ps1
  .\start_station.ps1 -Build
  .\start_station.ps1 -ControlOnly
  .\start_station.ps1 -GroundOnly
#>
param(
  [switch]$Build,
  [switch]$Dev,
  [switch]$ControlOnly,
  [switch]$GroundOnly
)

$ErrorActionPreference = "Stop"
$Root = $PSScriptRoot
$BackendDir = Join-Path $Root "Backend"
$CsDir = Join-Path $Root "Control_Station"
$GsDir = Join-Path $Root "Ground_Station"

$RunControl = -not $GroundOnly
$RunGround = -not $ControlOnly

if (-not $Dev) {
  if ($RunControl -and ($Build -or -not (Test-Path (Join-Path $CsDir "dist\index.html")))) {
    Write-Host "[BUILD] Building Control_Station production bundle..." -ForegroundColor Cyan
    Push-Location $CsDir
    npm run build
    Pop-Location
  }
  if ($RunGround -and ($Build -or -not (Test-Path (Join-Path $GsDir "dist\index.html")))) {
    Write-Host "[BUILD] Building Ground_Station production bundle..." -ForegroundColor Cyan
    Push-Location $GsDir
    npm run build
    Pop-Location
  }
}

Write-Host "[LAUNCH] Starting Backend on http://0.0.0.0:8000 (no --reload)..." -ForegroundColor Green
Start-Process powershell -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", "`"$(Join-Path $BackendDir 'run_prod.ps1')`""

if ($RunControl) {
  $csCmd = if ($Dev) { "npx vite --host 0.0.0.0 --port 5173" } else { "npx vite preview --host 0.0.0.0 --port 5173" }
  Write-Host "[LAUNCH] Starting Control Station on http://localhost:5173 ..." -ForegroundColor Green
  Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '`"$CsDir`"'; $csCmd"
}

if ($RunGround) {
  $gsCmd = if ($Dev) { "npx vite --host 0.0.0.0 --port 5174" } else { "npx vite preview --host 0.0.0.0 --port 5174" }
  Write-Host "[LAUNCH] Starting Ground Station on http://localhost:5174 ..." -ForegroundColor Green
  Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '`"$GsDir`"'; $gsCmd"
}

$LocalLanIp = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -like "10.42.0.*" } |
  Select-Object -First 1 -ExpandProperty IPAddress
if (-not $LocalLanIp) {
  $LocalLanIp = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -notmatch "^127\.|^169\.254\." -and $_.InterfaceAlias -match "Wi-Fi|Ethernet" } |
    Select-Object -First 1 -ExpandProperty IPAddress
}

Write-Host ""
Write-Host "=====================================================" -ForegroundColor DarkGray
Write-Host " Backend API     : http://127.0.0.1:8000" -ForegroundColor White
if ($RunControl) { Write-Host " Control Station : http://localhost:5173" -ForegroundColor White }
if ($RunGround)  { Write-Host " Ground Station  : http://localhost:5174" -ForegroundColor White }
if ($LocalLanIp) {
  Write-Host "-----------------------------------------------------" -ForegroundColor DarkGray
  Write-Host " Detected LAN IP : $LocalLanIp (Pi 5 auto-discovers via UDP 8001)" -ForegroundColor Cyan
  if ($RunGround) { Write-Host " Open on Laptop 2: http://${LocalLanIp}:5174" -ForegroundColor Green }
}
Write-Host "=====================================================" -ForegroundColor DarkGray
