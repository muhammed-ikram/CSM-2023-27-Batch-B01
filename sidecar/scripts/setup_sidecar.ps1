# Setup script for the Sentinel Python sidecar (Windows PowerShell)
$ErrorActionPreference = "Stop"

$SidecarDir = Split-Path -Parent $PSScriptRoot
$VenvPython = Join-Path $SidecarDir ".venv\Scripts\python.exe"

if (-not (Test-Path $VenvPython)) {
    Write-Host "Creating virtual environment in $SidecarDir\.venv..."
    python -m venv (Join-Path $SidecarDir ".venv")
}

Write-Host "Installing pinned sidecar requirements..."
& $VenvPython -m pip install -r (Join-Path $SidecarDir "requirements.txt")

Write-Host "Downloading spaCy en_core_web_sm model..."
& $VenvPython -m spacy download en_core_web_sm

Write-Host "Sidecar setup complete."
