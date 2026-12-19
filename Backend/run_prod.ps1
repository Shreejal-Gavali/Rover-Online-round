# Production Backend Runner (NO --reload to prevent WatchFiles overhead or mid-run restarts)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$PyExe = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"
if (-not (Test-Path $PyExe)) {
  $PyExe = Join-Path $PSScriptRoot "venv\Scripts\python.exe"
}
if (-not (Test-Path $PyExe)) {
  throw "Backend virtual environment not found (.venv or venv under $PSScriptRoot)"
}

& $PyExe -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1
