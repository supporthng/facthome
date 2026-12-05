<#
  FactHome · Actualizar este servidor a una versión nueva

  Lo lanza el propio servidor (Administración › Actualizaciones › Instalar, o una
  sucursal que sigue al principal) como tarea de Windows de una sola vez:
    1. Detiene el servidor (y su túnel).
    2. Respalda la base de datos completa en "respaldos" (si no se puede, NO se actualiza nada).
    3. Guarda la versión actual en "anterior" por si hay que volver.
    4. Copia la versión nueva (conserva .env, logs, respaldos y bin).
    5. Aplica las migraciones de la base de datos (cada una entra completa o no entra).
    6. Arranca el servidor. Si algo falla, vuelve a la versión anterior del programa; los datos quedan
       intactos y el respaldo de antes de actualizar sigue en "respaldos" (se conservan los últimos 3).
  Las cajas y la administración web se actualizan solas al recargar (las sirve el servidor).
#>
param(
  [Parameter(Mandatory)] [string]$Desde,
  [string]$Carpeta = "C:\FactHome",
  [string]$Instancia = ""   # instancia propia (convive con otro FactHome): sus tareas y su puerto; vacío = la instalación normal
)
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path "$Carpeta\logs" | Out-Null
Start-Transcript -Path "$Carpeta\logs\actualizacion.log" -Append | Out-Null
$Instancia = ($Instancia -replace '[^A-Za-z0-9]', '')
$sfxEsp = if ($Instancia) { " $Instancia" } else { "" }
$tarea = "FactHome Servidor$sfxEsp"
$tareaActualizar = "FactHome Actualizar$sfxEsp"
# Puerto de ESTE servidor (una instancia propia no usa el 3000)
$puertoSrv = 3000
try {
  $mp = Select-String -LiteralPath "$Carpeta\.env" -Pattern '^PUERTO=(\d+)' | Select-Object -First 1
  if ($mp) { $puertoSrv = [int]$mp.Matches[0].Groups[1].Value }
} catch {}
# Avance para las pantallas (ventana de actualización, cajas, administración): archivo que lee el servidor al volver
$archivoEstado = "$Carpeta\logs\actualizacion-estado.json"
$versionNueva = "?"
$copiaBd = $null          # respaldo de la base hecho antes de actualizar
$codigoTocado = $false   # true cuando la versión actual ya se copió a "anterior" y el código puede cambiar
function Estado([string]$estado, [string]$paso, [int]$pct, [string]$mensaje = $null) {
  try {
    $o = [ordered]@{ estado = $estado; version = $versionNueva; paso = $paso; porcentaje = $pct; mensaje = $mensaje; en = (Get-Date).ToUniversalTime().ToString("o") }
    [IO.File]::WriteAllText($archivoEstado, ($o | ConvertTo-Json -Compress), (New-Object System.Text.UTF8Encoding($false)))
  } catch {}
}
function Detener {
  Stop-ScheduledTask -TaskName $tarea -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 2
  # También el proceso que escucha el puerto de este servidor (un servidor viejo lanzado de otra forma)
  $escuchan = @(Get-NetTCPConnection -State Listen -LocalPort $puertoSrv -ErrorAction SilentlyContinue | ForEach-Object { $_.OwningProcess })
  if ($Instancia) {
    # Instancia propia: SOLO lo suyo (el servidor de su puerto y su túnel). Los demás FactHome de la PC no se tocan.
    Get-CimInstance Win32_Process -Filter "Name='node.exe' OR Name='cloudflared.exe'" |
      Where-Object { $_.ProcessId -in $escuchan -or ($_.Name -eq 'cloudflared.exe' -and $_.CommandLine -like "*tunnel*--url*localhost:$puertoSrv*") } |
      ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  } else {
    Get-CimInstance Win32_Process -Filter "Name='node.exe' OR Name='cloudflared.exe'" |
      Where-Object { $_.CommandLine -like "*apps\servidor\dist\index.js*" -or $_.CommandLine -like "*tunnel*--url*" -or $_.ProcessId -in $escuchan } |
      ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  }
  Start-Sleep -Seconds 2
}
$carpetasCodigo = @("apps", "packages", "node_modules", "db", "instalador")
# robocopy sin reintentos infinitos: por omisión reintenta 1 millón de veces cada archivo bloqueado (se queda colgado)
function Copiar($origen, $destino) {
  robocopy $origen $destino /MIR /R:2 /W:2 /MT:16 /NFL /NDL /NJH /NJS /NP | Out-Null
  return $LASTEXITCODE
}
Estado "EN_CURSO" "Iniciando la actualización" 47
try {
  $nueva = (Get-Content -Raw "$Desde\package.json" | ConvertFrom-Json).version
  $actual = try { (Get-Content -Raw "$Carpeta\package.json" | ConvertFrom-Json).version } catch { "?" }
  $versionNueva = $nueva
  Write-Host "Actualizando FactHome $actual -> $nueva ($(Get-Date))"
  Estado "EN_CURSO" "Cerrando FactHome" 50
  Detener

  # Respaldo completo de la base ANTES de tocar nada: si no se logra, no se actualiza (los datos no se arriesgan)
  Estado "EN_CURSO" "Respaldando la base de datos" 52
  $dirRespaldos = "$Carpeta\respaldos"
  New-Item -ItemType Directory -Force -Path $dirRespaldos | Out-Null
  $lineaBd = Get-Content -LiteralPath "$Carpeta\.env" -ErrorAction SilentlyContinue | Where-Object { $_ -match '^DATABASE_URL=' } | Select-Object -First 1
  $urlBd = if ($lineaBd) { ($lineaBd -replace '^DATABASE_URL=', '').Trim().Trim('"') } else { "" }
  if (-not $urlBd) { throw "No se encontró DATABASE_URL en .env: no se actualizó nada" }
  $sello = Get-Date -Format "yyyyMMdd-HHmmss"
  $actualSeguro = $actual -replace '[^0-9A-Za-z._-]', 'x'   # el nombre del archivo no admite "?" ni otros signos
  $copiaBd = "$dirRespaldos\facthome-antes-de-actualizar-$actualSeguro-$sello.fpbak"
  $eapPrevio = $ErrorActionPreference; $ErrorActionPreference = "Continue"
  try { $salidaBd = @(& node "$Carpeta\instalador\bd.cjs" respaldar $urlBd $copiaBd 2>&1 | ForEach-Object { "$_" }); $codigoBd = $LASTEXITCODE } finally { $ErrorActionPreference = $eapPrevio }
  $salidaBd | ForEach-Object { Write-Host "  $_" }
  if ($codigoBd -ne 0 -or -not (Test-Path -LiteralPath $copiaBd) -or (Get-Item -LiteralPath $copiaBd).Length -eq 0) {
    Remove-Item -LiteralPath $copiaBd -Force -ErrorAction SilentlyContinue
    $copiaBd = $null
    throw "No se pudo respaldar la base de datos: no se actualizó nada"
  }
  Write-Host "Respaldo de la base de datos: $copiaBd"

  Estado "EN_CURSO" "Guardando la versión actual" 55
  # Copia de la versión actual para volver atrás si algo falla
  $anterior = "$Carpeta\anterior"
  Remove-Item -Recurse -Force $anterior -ErrorAction SilentlyContinue
  New-Item -ItemType Directory -Force -Path $anterior | Out-Null
  foreach ($c in $carpetasCodigo) { if (Test-Path "$Carpeta\$c") { Write-Host "Respaldando $c…"; [void](Copiar "$Carpeta\$c" "$anterior\$c") } }
  Copy-Item "$Carpeta\package.json" $anterior -ErrorAction SilentlyContinue
  $codigoTocado = $true

  # Versión nueva: el código se reemplaza completo; la configuración y los datos se conservan
  foreach ($c in $carpetasCodigo) {
    if (Test-Path "$Desde\$c") { Estado "EN_CURSO" "Instalando archivos ($c)" (65 + 3 * [array]::IndexOf($carpetasCodigo, $c)); Write-Host "Copiando $c…"; $rc = Copiar "$Desde\$c" "$Carpeta\$c"; if ($rc -ge 8) { throw "No se pudo copiar $c (robocopy $rc). Probablemente un archivo está en uso: cierre FactHome y vuelva a intentar." } }
  }
  Get-ChildItem $Desde -File | Where-Object { $_.Name -notin ".env", "postgres-superusuario.txt" } | Copy-Item -Destination $Carpeta -Force

  # La dirección del portal ahora es factpos.app: si el .env aún apunta a factpos.vercel.app (QR y enlaces), se corrige
  try {
    $envPath = Join-Path $Carpeta ".env"
    if (Test-Path -LiteralPath $envPath) {
      $lin = @(Get-Content -LiteralPath $envPath)
      if ($lin | Where-Object { $_ -match '^FACTHOME_PORTAL_URL=https?://facthome\.vercel\.app/?\s*$' }) {
        $lin = @($lin | ForEach-Object { if ($_ -match '^FACTHOME_PORTAL_URL=') { "FACTHOME_PORTAL_URL=https://factpos.app" } else { $_ } })
        $lin | Set-Content -LiteralPath $envPath -Encoding UTF8
        Write-Host "Dirección del portal actualizada a https://factpos.app"
      }
    }
  } catch { Write-Host "No se pudo revisar FACTHOME_PORTAL_URL: $($_.Exception.Message)" }

  Estado "EN_CURSO" "Actualizando la base de datos" 85
  Push-Location $Carpeta
  & node apps\servidor\dist\migrar.js
  $ok = $LASTEXITCODE -eq 0
  Pop-Location
  if (-not $ok) { throw "Fallaron las migraciones de la base de datos" }
  Estado "EN_CURSO" "Iniciando FactHome" 95
  Write-Host "Listo: FactHome $nueva instalado"
  $resultado = "OK"
} catch {
  Write-Host "ERROR: $($_.Exception.Message). Se vuelve a la versión anterior." -ForegroundColor Red
  $resultado = "ERROR"; $motivo = $_.Exception.Message
  Estado "EN_CURSO" "Hubo un problema: volviendo a la versión anterior" 90
  if ($copiaBd) { Write-Host "Sus datos están intactos. Respaldo de antes de actualizar: $copiaBd" }
  # Solo se vuelve a la versión anterior si ya se había guardado completa (si no, copiarla encima borraría archivos buenos)
  if ($codigoTocado -and (Test-Path "$Carpeta\anterior\apps")) {
    foreach ($c in $carpetasCodigo) { if (Test-Path "$Carpeta\anterior\$c") { [void](Copiar "$Carpeta\anterior\$c" "$Carpeta\$c") } }
    Copy-Item "$Carpeta\anterior\package.json" $Carpeta -Force -ErrorAction SilentlyContinue
  }
} finally {
  if ($resultado -eq "OK") {
    # Se conservan los 3 respaldos más recientes de antes de actualizar
    Get-ChildItem -LiteralPath "$Carpeta\respaldos" -Filter "facthome-antes-de-actualizar-*.fpbak" -ErrorAction SilentlyContinue |
      Sort-Object LastWriteTime -Descending | Select-Object -Skip 3 | Remove-Item -Force -ErrorAction SilentlyContinue
  }
  if ($resultado -eq "OK") { Estado "OK" "Actualización terminada" 100 } else { Estado "ERROR" $(if ($codigoTocado) { "No se pudo actualizar; se restauró la versión anterior" } else { "No se actualizó nada: FactHome sigue como estaba" }) 100 $motivo }
  Start-ScheduledTask -TaskName $tarea -ErrorAction SilentlyContinue
  Remove-Item -Recurse -Force $Desde -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $tareaActualizar -Confirm:$false -ErrorAction SilentlyContinue
  Stop-Transcript | Out-Null
}
