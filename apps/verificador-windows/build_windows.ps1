$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
py -3 -m venv .venv
& ".\.venv\Scripts\python.exe" -m pip install --upgrade pip
& ".\.venv\Scripts\python.exe" -m pip install -r requirements.txt
# Carpeta (onedir): pywebview + pythonnet funcionan mejor así que en un solo .exe.
& ".\.venv\Scripts\python.exe" -m PyInstaller --noconfirm --clean --windowed --name FactHomeVerificador `
    --icon facthome.ico --add-data "config.html;." --add-data "boton-app.js;." --collect-all webview --collect-all clr_loader --hidden-import clr kiosco.py
if (-not (Test-Path ".\dist\FactHomeVerificador\FactHomeVerificador.exe")) { throw "No se generó FactHomeVerificador.exe" }
Write-Host "App creada: $PSScriptRoot\dist\FactHomeVerificador"
