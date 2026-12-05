; =====================================================================
; FactHome · Instalador de Windows (FactHome-Setup.exe)
;
; Asistente con ventanas: tipo de instalación, datos, impresora, carpeta,
; progreso y final. Por debajo usa los scripts de instalador\*.ps1 (sin
; preguntas: -NoInteractivo), así una sola lógica sirve para todo.
;
; Se arma con NSIS (también en Linux):
;   (Solo Caja: agregar -DTIPO_FIJO=caja; el instalador no trae servidor ni base de datos)
;   (Mono Caja, una sola PC, negocio pequeño: agregar -DUNA_PC=1; trae todo y no pregunta qué es la computadora)
;   (Una sola PC o varias, a elegir al instalar: agregar -DMODO_ELEGIR=1; primera pantalla «Una sola computadora / Varias computadoras»)
;   makensis -DVERSION=0.1.0 -DPAQUETE=../../paquete/FactHome -DSALIDA=../../paquete/FactHome-Setup-0.1.0.exe FactHome.nsi
; (scripts/empaquetar.mjs lo hace solo si encuentra makensis)
; =====================================================================
; Se usa el stub Unicode estandar de NSIS (x86), compatible con Windows x64.
; La aplicacion Electron incluida sigue siendo x64.
ManifestDPIAware true
SetCompressor /SOLID lzma
RequestExecutionLevel admin

!ifndef VERSION
  !define VERSION "0.0.0"
!endif
!ifndef PAQUETE
  !define PAQUETE "..\..\paquete\FactHome"
!endif
!ifndef SALIDA
  !define SALIDA "FactHome-Setup.exe"
!endif
; Instalador de UNA edición (p. ej. -DNEGOCIO_FIJO=FARMACIA -DNOMBRE="FactHome Farmacia"): no pregunta el tipo de negocio
; y lleva el nombre de la edición. Es el mismo programa; la licencia sigue decidiendo la edición al activar.
!ifndef NOMBRE
  !define NOMBRE "FactHome"
!endif

; Producto APARTE (p. ej. FactHome Mueblería: -DAPARTE=1 -DCARPETA="C:\FactHome-Muebleria" -DREGNOMBRE="FactHome Muebleria"): se instala en su propia
; carpeta y aparece con su propio nombre en Programas y características. Sin estos define todo queda como siempre (C:\FactHome).
; Sigue usando el mismo servicio y las mismas tareas de Windows, así que no convive con un FactHome estándar en la misma PC (se avisa al instalar).
!ifndef CARPETA
  !define CARPETA "C:\FactHome"
!endif
!ifndef REGNOMBRE
  !define REGNOMBRE "FactHome"
!endif
!define REGSERV "Software\Microsoft\Windows\CurrentVersion\Uninstall\${REGNOMBRE}"
!define REGCLI "Software\Microsoft\Windows\CurrentVersion\Uninstall\FactHome Cliente"
; INSTANCIA propia (p. ej. -DINSTANCIA=Muebleria junto con -DAPARTE=1): el servidor se instala con su carpeta, su puerto, su PostgreSQL, sus tareas y sus accesos
; ("FactHome Caja Muebleria"), así que convive con otro FactHome en la misma PC. Sin INSTANCIA los nombres quedan como siempre (SFXLNK vacío).
!ifdef INSTANCIA
  !define SFXLNK " ${INSTANCIA}"
!else
  !define SFXLNK ""
!endif

Name "${NOMBRE}"
Caption "${NOMBRE} ${VERSION} · Instalación"
OutFile "${SALIDA}"
InstallDir "${CARPETA}"
BrandingText "${NOMBRE} ${VERSION}"
ShowInstDetails show
ShowUninstDetails show

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${NOMBRE}"
VIAddVersionKey "FileDescription" "Instalador de FactHome"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "FactHome"

!include "MUI2.nsh"
!include "nsDialogs.nsh"
!include "LogicLib.nsh"
!include "TextFunc.nsh"
!include "FileFunc.nsh"

!define MUI_ICON "facthome.ico"
!define MUI_UNICON "facthome.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "bienvenida.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "bienvenida.bmp"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP "encabezado.bmp"
!define MUI_ABORTWARNING
!define MUI_ABORTWARNING_TEXT "¿Cancelar la instalación de FactHome?"

Var Tipo          ; master (completa) | servidor | caja | admin
Var ModoPC        ; (solo con -DMODO_ELEGIR) mono = una sola PC | multi = varias computadoras
Var hMo1
Var hMo2
Var Modulos       ; funciones adicionales (separadas por coma): LAVADO | GOMERA | SALON
Var Negocio       ; tipo de negocio del servidor: TIENDA | MUEBLERIA | RESTAURANTE | BAR | DISCOTECA | COMIDA_RAPIDA
Var Empresa
Var Licencia
Var Codigo
Var Central
Var hCentral
Var Servidor
Var Destino
Var Vende         ; 1 = esta PC también vende (caja aquí)
Var ClavePg
Var PgInstalado
Var TextoFinal
Var Abrir
Var Fallo
Var Registro    ; archivo con todo lo que mostró la instalación
Var Accion        ; nuevo | actualizar | modificar
Var ServLoc       ; carpeta del servidor ya instalado ("" si no hay)
Var ServVer
Var ServTipo
Var CliLoc        ; Caja / Administración ya instaladas ("" si no hay)
Var CliVer
Var Puerto        ; puerto del servidor de esta instalación (3000, o el de la instancia propia)
Var BorrarDatos   ; desinstalador: 1 = borrar configuración y registros (los respaldos nunca se borran)
Var Modo          ; desinstalador: servidor | cliente
Var hA2
Var hA3
Var hBorrar
Var PowerShell  ; powershell.exe de 64 bits si Windows es x64 (el stub NSIS es x86)

; controles
Var hN1
Var hN2
Var hN3
Var hN4
Var hN5
Var hN6
Var hN7
Var hM1
Var hM2
Var hM3
Var hM4
Var hR1
Var hR5
Var hR2
Var hR3
Var hR4
Var hEmpresa
Var hLicencia
Var hCodigo
Var hServidor
Var hDestino
Var hVende
Var hClavePg

; ------------------------------------------------------------------ páginas
!define MUI_WELCOMEPAGE_TITLE "Bienvenido a FactHome ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "Este asistente instala FactHome en esta computadora.$\r$\n$\r$\nPuede instalar el servidor principal de su negocio, el servidor de una sucursal, una caja o la aplicación de administración.$\r$\n$\r$\nTenga a mano el nombre corto de su empresa y, si la tiene, su clave de licencia.$\r$\n$\r$\nPulse Siguiente para continuar."
!insertmacro MUI_PAGE_WELCOME
Page custom PaginaExistente PaginaExistenteSalir
Page custom PaginaModo PaginaModoSalir
Page custom PaginaTipo PaginaTipoSalir
Page custom PaginaNegocio PaginaNegocioSalir
Page custom PaginaModulos PaginaModulosSalir
Page custom PaginaDatos PaginaDatosSalir
; La impresora se elige después: la caja imprime por la predeterminada de Windows
!define MUI_PAGE_CUSTOMFUNCTION_PRE SaltarCarpeta
!define MUI_DIRECTORYPAGE_TEXT_TOP "FactHome se instalará en esta carpeta. Los datos quedan en la base de datos del equipo."
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "FactHome quedó instalado"
!define MUI_FINISHPAGE_TEXT "$TextoFinal"
!define MUI_FINISHPAGE_TEXT_LARGE
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Abrir FactHome ahora"
!define MUI_FINISHPAGE_RUN_FUNCTION AbrirFactHome
!define MUI_PAGE_CUSTOMFUNCTION_PRE PrepararFinal
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
UninstPage custom un.PaginaDatos un.PaginaDatosSalir
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "Spanish"

; ------------------------------------------------------------------ inicio
Function .onInit
  ; Un solo instalador a la vez: dos instaladores a la vez se pisan los archivos, los respaldos y las migraciones
  System::Call 'kernel32::CreateMutex(p 0, i 0, t "FactHome-Instalador-Unico") p .r1 ?e'
  Pop $0
  ${If} $0 == 183
    MessageBox MB_ICONEXCLAMATION "Ya hay otro instalador de FactHome abierto.$\r$\n$\r$\nTermínelo (o ciérrelo) antes de abrir otro."
    Abort
  ${EndIf}
  StrCpy $Tipo "master"
  StrCpy $Vende "1"
  StrCpy $Fallo "0"
  ; La clave de PostgreSQL se gestiona en el script del servidor.
  ; No solicitar credenciales en el asistente gráfico.
  StrCpy $PgInstalado "0"
  StrCpy $Accion "nuevo"
  StrCpy $Puerto "3000"

!ifdef APARTE
!ifndef INSTANCIA
  ; El producto aparte comparte el servicio y las tareas de Windows con FactHome estándar: no se instala sobre uno ya instalado
  ${If} ${FileExists} "C:\FactHome\apps\servidor\dist\index.js"
    MessageBox MB_ICONSTOP "Esta computadora ya tiene FactHome instalado en C:\FactHome.$\r$\n$\r$\n${NOMBRE} se instala en una computadora aparte, o después de quitar el FactHome estándar."
    Quit
  ${EndIf}
!endif
!endif
  ; ---- ¿Ya hay FactHome instalado en esta PC?
  ReadRegStr $ServLoc HKLM "${REGSERV}" "InstallLocation"
  ReadRegStr $ServVer HKLM "${REGSERV}" "DisplayVersion"
  ReadRegStr $ServTipo HKLM "${REGSERV}" "FactHomeTipo"
  ReadRegStr $Empresa HKLM "${REGSERV}" "FactHomeEmpresa"
  ReadRegStr $CliLoc HKLM "${REGCLI}" "InstallLocation"
  ReadRegStr $CliVer HKLM "${REGCLI}" "DisplayVersion"
  ; Versiones anteriores guardaban la Caja/Administración en la clave del servidor
  ${If} $ServLoc == "$LOCALAPPDATA\FactHome"
    ${If} $CliLoc == ""
      StrCpy $CliLoc $ServLoc
      StrCpy $CliVer $ServVer
    ${EndIf}
    StrCpy $ServLoc ""
    StrCpy $ServVer ""
    StrCpy $ServTipo ""
    StrCpy $Empresa ""
  ${EndIf}
  ; Sin clave de registro (instalación muy antigua o dañada): se busca en las carpetas
  ${If} $ServLoc == ""
  ${AndIf} ${FileExists} "${CARPETA}\apps\servidor\dist\index.js"
    StrCpy $ServLoc "${CARPETA}"
    StrCpy $ServVer "anterior"
  ${EndIf}
  ; La clave existe pero la carpeta ya no (la borraron a mano): no hay nada que administrar
  ${If} $ServLoc != ""
  ${AndIfNot} ${FileExists} "$ServLoc\apps\servidor\dist\index.js"
    StrCpy $ServLoc ""
    StrCpy $ServVer ""
    StrCpy $ServTipo ""
  ${EndIf}
  ${If} $CliLoc == ""
  ${AndIf} ${FileExists} "$LOCALAPPDATA\FactHome\Desinstalar FactHome.exe"
    StrCpy $CliLoc "$LOCALAPPDATA\FactHome"
    StrCpy $CliVer "anterior"
  ${EndIf}
  ${If} $CliLoc != ""
  ${AndIfNot} ${FileExists} "$CliLoc\Desinstalar FactHome.exe"
    StrCpy $CliLoc ""
    StrCpy $CliVer ""
  ${EndIf}
  ${If} $ServLoc != ""
    StrCpy $INSTDIR $ServLoc
    ${If} $Empresa == ""
      Call LeerEmpresaEnv
    ${EndIf}
  ${EndIf}
FunctionEnd

; Lee FACTHOME_EMPRESA del .env de la instalación existente (para no volver a pedirlo)
Function LeerEmpresaEnv
  ${IfNot} ${FileExists} "$ServLoc\.env"
    Return
  ${EndIf}
  ClearErrors
  FileOpen $1 "$ServLoc\.env" r
  IfErrors sinarchivo
  leer:
    ClearErrors
    FileRead $1 $2
    IfErrors cerrar
    StrCpy $3 $2 16
    StrCmp $3 "FACTHOME_EMPRESA=" 0 leer
    StrCpy $2 $2 "" 16
  recortar:
    StrCpy $3 $2 1 -1
    StrCmp $3 "$\r" quitar
    StrCmp $3 "$\n" quitar
    Goto listo
  quitar:
    StrCpy $2 $2 -1
    Goto recortar
  listo:
    StrCpy $Empresa $2
  cerrar:
    FileClose $1
  sinarchivo:
FunctionEnd

!ifdef INSTANCIA
; Lee PUERTO= del .env de esta instancia (el instalador del servidor elige el primer puerto libre desde el 3001)
Function LeerPuertoEnv
  ${IfNot} ${FileExists} "$INSTDIR\.env"
    Return
  ${EndIf}
  ClearErrors
  FileOpen $1 "$INSTDIR\.env" r
  IfErrors sinarchivo
  leer:
    ClearErrors
    FileRead $1 $2
    IfErrors cerrar
    StrCpy $3 $2 7
    StrCmp $3 "PUERTO=" 0 leer
    StrCpy $2 $2 "" 7
  recortar:
    StrCpy $3 $2 1 -1
    StrCmp $3 "$\r" quitar
    StrCmp $3 "$\n" quitar
    Goto listo
  quitar:
    StrCpy $2 $2 -1
    Goto recortar
  listo:
    StrCpy $Puerto $2
  cerrar:
    FileClose $1
  sinarchivo:
FunctionEnd
!endif

; ------------------------------------------------------------------ 0. instalación existente
Function PaginaExistente
  ${If} $ServLoc == ""
  ${AndIf} $CliLoc == ""
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "FactHome ya está instalado" "Elija qué desea hacer con la instalación que ya tiene."
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  StrCpy $4 ""
  ${If} $ServLoc != ""
    StrCpy $4 "Servidor: versión $ServVer, en $ServLoc$\r$\n"
  ${EndIf}
  ${If} $CliLoc != ""
    StrCpy $4 "$4Caja / Administración: versión $CliVer$\r$\n"
  ${EndIf}
  StrCpy $4 "$4Este instalador: versión ${VERSION}"
  ${NSD_CreateLabel} 0 0 100% 34u "$4"
  Pop $0
  ${NSD_CreateRadioButton} 0 40u 100% 12u "Actualizar o reparar esta instalación"
  Pop $hR1
  ${NSD_AddStyle} $hR1 ${WS_GROUP}
  ${NSD_CreateLabel} 12u 53u -12u 18u "Instala la versión ${VERSION} sobre la actual. Conserva sus datos, la base de datos y la configuración."
  Pop $0
  ${NSD_CreateRadioButton} 0 76u 100% 12u "Modificar"
  Pop $hA2
  ${NSD_CreateLabel} 12u 89u -12u 18u "Cambiar qué se instala en esta computadora (servidor, caja o administración)."
  Pop $0
  ${NSD_CreateRadioButton} 0 112u 100% 12u "Desinstalar FactHome"
  Pop $hA3
  ${NSD_CreateLabel} 12u 125u -12u 18u "Quita los programas de FactHome de esta computadora. Después podrá elegir si conserva sus datos."
  Pop $0
  ${If} $Accion == "modificar"
    ${NSD_Check} $hA2
  ${Else}
    ${NSD_Check} $hR1
  ${EndIf}
  nsDialogs::Show
FunctionEnd

Function PaginaExistenteSalir
  ${NSD_GetState} $hA2 $0
  ${NSD_GetState} $hA3 $1
  ${If} $1 == ${BST_CHECKED}
    MessageBox MB_YESNO|MB_ICONQUESTION "¿Desinstalar FactHome de esta computadora?" IDYES siDesinstalar
    Abort
    siDesinstalar:
    Call DesinstalarExistente
    Quit
  ${EndIf}
  ${If} $0 == ${BST_CHECKED}
    StrCpy $Accion "modificar"
  ${Else}
    StrCpy $Accion "actualizar"
  ${EndIf}
  ${If} $ServLoc != ""
    StrCpy $INSTDIR $ServLoc
    ${If} $ServTipo == "servidor"
      StrCpy $Tipo "servidor"
    ${ElseIf} $ServTipo == "sucursal"
      StrCpy $Tipo "sucursal"
    ${Else}
      StrCpy $Tipo "master"
    ${EndIf}
  ${Else}
    StrCpy $Tipo "caja"
  ${EndIf}
FunctionEnd

; Ejecuta el desinstalador de cada parte instalada y espera a que termine
Function DesinstalarExistente
  ${If} $ServLoc != ""
    ${If} ${FileExists} "$ServLoc\Desinstalar FactHome.exe"
      ExecWait '"$ServLoc\Desinstalar FactHome.exe" _?=$ServLoc' $0
      ${If} $0 == 0
        Delete "$ServLoc\Desinstalar FactHome.exe"
        RMDir "$ServLoc"
      ${EndIf}
    ${Else}
      MessageBox MB_ICONEXCLAMATION "No se encontró el desinstalador del servidor en $ServLoc. Quite FactHome desde Configuración › Aplicaciones."
    ${EndIf}
  ${EndIf}
  ${If} $CliLoc != ""
    ${If} ${FileExists} "$CliLoc\Desinstalar FactHome.exe"
      ExecWait '"$CliLoc\Desinstalar FactHome.exe" _?=$CliLoc' $0
      ${If} $0 == 0
        Delete "$CliLoc\Desinstalar FactHome.exe"
        RMDir "$CliLoc"
      ${EndIf}
    ${EndIf}
  ${EndIf}
FunctionEnd

; ------------------------------------------------------------------ 0. una sola PC o varias (solo con -DMODO_ELEGIR=1)
; Pregunta primero cómo se usará FactHome: «Una sola PC» instala todo aquí sin más preguntas del equipo (igual que Mono Caja);
; «Varias computadoras» sigue con la pantalla de siempre (servidor principal, sucursal, caja o administración).
; Sin -DMODO_ELEGIR esta pantalla no existe y el instalador se comporta exactamente como antes.
Function PaginaModo
!ifndef MODO_ELEGIR
  Abort
!else
  !ifdef TIPO_FIJO
    Abort
  !endif
  !ifdef UNA_PC
    Abort
  !endif
  ${If} $Accion == "actualizar"
  ${AndIf} $ServLoc != ""
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "¿Cómo usará FactHome?" "Elija cómo se va a instalar en su negocio."
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateRadioButton} 0 0 100% 12u "Una sola computadora"
  Pop $hMo1
  ${NSD_AddStyle} $hMo1 ${WS_GROUP}
  ${NSD_CreateLabel} 12u 12u -12u 24u "Todo en este equipo: servidor, Caja y Administración. Es lo más sencillo para un negocio con una sola caja."
  Pop $0
  ${NSD_CreateRadioButton} 0 44u 100% 12u "Varias computadoras (en red)"
  Pop $hMo2
  ${NSD_CreateLabel} 12u 56u -12u 36u "Un servidor principal y varias cajas u oficinas conectadas, o una sucursal. En la siguiente pantalla elige qué es este equipo."
  Pop $0
  ${If} $ModoPC == "multi"
    ${NSD_Check} $hMo2
  ${Else}
    ${NSD_Check} $hMo1
  ${EndIf}
  nsDialogs::Show
!endif
FunctionEnd

Function PaginaModoSalir
!ifdef MODO_ELEGIR
  ${NSD_GetState} $hMo2 $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $ModoPC "multi"
  ${Else}
    StrCpy $ModoPC "mono"
    StrCpy $Tipo "master"
  ${EndIf}
!endif
FunctionEnd

; ------------------------------------------------------------------ 1. tipo
Function PaginaTipo
!ifdef TIPO_FIJO
  ; Instalador de un solo tipo (p. ej. solo Caja): no se pregunta qué se instala
  StrCpy $Tipo "${TIPO_FIJO}"
  Abort
!endif
  ${If} $Accion == "actualizar"
  ${AndIf} $ServLoc != ""
    Abort
  ${EndIf}
!ifdef MODO_ELEGIR
  ${If} $ModoPC == "mono"
    Abort ; eligió «Una sola computadora»: ya quedó como instalación completa
  ${EndIf}
!endif
!ifdef UNA_PC
  ; Instalador «Mono Caja» (negocio pequeño): esta computadora es todo: servidor, caja y administración. No se pregunta nada del equipo.
  StrCpy $Tipo "master"
  Abort
!endif
  !insertmacro MUI_HEADER_TEXT "¿Qué es esta computadora?" "Elija qué parte de FactHome se instala aquí."
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  ${NSD_CreateRadioButton} 0 0 100% 12u "Instalación completa (Caja + Administración + Servidor principal)"
  Pop $hR1
  ${NSD_AddStyle} $hR1 ${WS_GROUP}
  ${NSD_CreateLabel} 12u 12u -12u 16u "Servidor principal de su negocio en esta PC, con los accesos de Caja y Administración."
  Pop $0
  ${NSD_CreateRadioButton} 0 28u 100% 12u "Solo Servidor principal"
  Pop $hR2
  ${NSD_CreateLabel} 12u 40u -12u 16u "El servidor principal sin Caja. Las terminales se conectan desde otros equipos."
  Pop $0
  ${NSD_CreateRadioButton} 0 56u 100% 12u "Servidor de sucursal (otro local)"
  Pop $hR5
  ${NSD_CreateLabel} 12u 68u -12u 16u "Una tienda que se conecta a su servidor principal con un código de instalación."
  Pop $0
  ${NSD_CreateRadioButton} 0 84u 100% 12u "Solo Caja (terminal de venta)"
  Pop $hR3
  ${NSD_CreateLabel} 12u 96u -12u 16u "Encuentra sola el servidor de la tienda en la red y deja «FactHome Caja» en pantalla completa."
  Pop $0
  ${NSD_CreateRadioButton} 0 112u 100% 12u "Solo Administración"
  Pop $hR4
  ${NSD_CreateLabel} 12u 124u -12u 16u "Para la oficina o el dueño: abre la administración de su empresa. No necesita servidor."
  Pop $0

  ${If} $Tipo == "servidor"
    ${NSD_Check} $hR2
  ${ElseIf} $Tipo == "sucursal"
    ${NSD_Check} $hR5
  ${ElseIf} $Tipo == "caja"
    ${NSD_Check} $hR3
  ${ElseIf} $Tipo == "admin"
    ${NSD_Check} $hR4
  ${Else}
!ifdef MODO_ELEGIR
    ${NSD_Check} $hR2 ; varias computadoras: lo normal es el servidor principal
!else
    ${NSD_Check} $hR1
!endif
  ${EndIf}
  nsDialogs::Show
FunctionEnd

Function PaginaTipoSalir
  ${NSD_GetState} $hR2 $0
  ${NSD_GetState} $hR3 $1
  ${NSD_GetState} $hR4 $2
  ${NSD_GetState} $hR5 $3
  ${If} $0 == ${BST_CHECKED}
    StrCpy $Tipo "servidor"
  ${ElseIf} $3 == ${BST_CHECKED}
    StrCpy $Tipo "sucursal"
  ${ElseIf} $1 == ${BST_CHECKED}
    StrCpy $Tipo "caja"
  ${ElseIf} $2 == ${BST_CHECKED}
    StrCpy $Tipo "admin"
  ${Else}
    StrCpy $Tipo "master"
  ${EndIf}
FunctionEnd

; ------------------------------------------------------------------ 1b. tipo de negocio
; Solo donde se instala el servidor principal: define qué funciones quedan activas (las de los demás tipos quedan apagadas).
; Las cajas y las sucursales toman el tipo del servidor. El cliente no lo cambia después: lo fija la instalación y la licencia.
Function PaginaNegocio
!ifdef NEGOCIO_FIJO
  StrCpy $Negocio "${NEGOCIO_FIJO}"
  Abort
!endif
  ${If} $Tipo != "master"
  ${AndIf} $Tipo != "servidor"
    Abort
  ${EndIf}
  ${If} $Accion == "actualizar"
  ${AndIf} $ServLoc != ""
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "¿Qué tipo de negocio es?" "Solo se activan las funciones de su tipo de negocio. Después no se cambia desde el programa."
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  ${NSD_CreateRadioButton} 0 0 100% 12u "Tienda, colmado, licorería o supermercado"
  Pop $hN1
  ${NSD_AddStyle} $hN1 ${WS_GROUP}
  ${NSD_CreateRadioButton} 0 18u 100% 12u "Mueblería y electrodomésticos (venta a plazos, apartados y entregas)"
  Pop $hN2
  ${NSD_CreateRadioButton} 0 36u 100% 12u "Restaurante (mesas, comandas, cuentas abiertas y propina)"
  Pop $hN3
  ${NSD_CreateRadioButton} 0 54u 100% 12u "Bar (mesas, cuentas abiertas, propina y control de aforo)"
  Pop $hN4
  ${NSD_CreateRadioButton} 0 72u 100% 12u "Discoteca (cuentas abiertas, entradas y control de aforo)"
  Pop $hN5
  ${NSD_CreateRadioButton} 0 90u 100% 12u "Comida rápida"
  Pop $hN6
  ${NSD_CreateRadioButton} 0 108u 100% 12u "Farmacia (vencimientos, ubicación en tramería y venta con receta)"
  Pop $hN7

  ${If} $Negocio == "MUEBLERIA"
    ${NSD_Check} $hN2
  ${ElseIf} $Negocio == "RESTAURANTE"
    ${NSD_Check} $hN3
  ${ElseIf} $Negocio == "BAR"
    ${NSD_Check} $hN4
  ${ElseIf} $Negocio == "DISCOTECA"
    ${NSD_Check} $hN5
  ${ElseIf} $Negocio == "COMIDA_RAPIDA"
    ${NSD_Check} $hN6
  ${ElseIf} $Negocio == "FARMACIA"
    ${NSD_Check} $hN7
  ${Else}
    ${NSD_Check} $hN1
  ${EndIf}
  nsDialogs::Show
FunctionEnd

Function PaginaNegocioSalir
  ${NSD_GetState} $hN2 $0
  ${NSD_GetState} $hN3 $1
  ${NSD_GetState} $hN4 $2
  ${NSD_GetState} $hN5 $3
  ${NSD_GetState} $hN6 $4
  ${NSD_GetState} $hN7 $5
  ${If} $0 == ${BST_CHECKED}
    StrCpy $Negocio "MUEBLERIA"
  ${ElseIf} $1 == ${BST_CHECKED}
    StrCpy $Negocio "RESTAURANTE"
  ${ElseIf} $2 == ${BST_CHECKED}
    StrCpy $Negocio "BAR"
  ${ElseIf} $3 == ${BST_CHECKED}
    StrCpy $Negocio "DISCOTECA"
  ${ElseIf} $4 == ${BST_CHECKED}
    StrCpy $Negocio "COMIDA_RAPIDA"
  ${ElseIf} $5 == ${BST_CHECKED}
    StrCpy $Negocio "FARMACIA"
  ${Else}
    StrCpy $Negocio "TIENDA"
  ${EndIf}
FunctionEnd

; ------------------------------------------------------------------ 1c. funciones adicionales
; Sobre cualquier tipo de negocio: taller o lavado de vehículos, gomera (neumáticos) y salón (citas y servicios). El instalador de una edición
; las trae ya definidas (MODULOS_FIJO) y no pregunta.
Function PaginaModulos
!ifdef NEGOCIO_FIJO
  !ifdef MODULOS_FIJO
    StrCpy $Modulos "${MODULOS_FIJO}"
  !endif
  Abort
!endif
  ${If} $Tipo != "master"
  ${AndIf} $Tipo != "servidor"
    Abort
  ${EndIf}
  ${If} $Accion == "actualizar"
  ${AndIf} $ServLoc != ""
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "¿Necesita alguna función adicional?" "Marque las que usa su negocio. Puede dejar todas sin marcar."
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateCheckBox} 0 0 100% 12u "Taller o lavado de vehículos (órdenes, operarios y comisión)"
  Pop $hM1
  ${NSD_CreateCheckBox} 0 22u 100% 12u "Gomera: neumáticos por medida, DOT y ubicación (marque también la de arriba para los pinchazos)"
  Pop $hM2
  ${NSD_CreateCheckBox} 0 44u 100% 12u "Peluquería, barbería, uñas o spa (citas, turnos y comisión por servicio)"
  Pop $hM3
  ${NSD_CreateCheckBox} 0 66u 100% 12u "Ropa, zapatos, carteras y accesorios (modelos con tallas y colores, etiquetas)"
  Pop $hM4
  ${NSD_CreateLabel} 0 92u 100% 24u "Estas funciones se pueden activar o apagar después en Administración > Datos de la empresa."
  Pop $0
  nsDialogs::Show
FunctionEnd

Function PaginaModulosSalir
  StrCpy $Modulos ""
  ${NSD_GetState} $hM1 $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $Modulos "LAVADO"
  ${EndIf}
  ${NSD_GetState} $hM2 $0
  ${If} $0 == ${BST_CHECKED}
    ${If} $Modulos == ""
      StrCpy $Modulos "GOMERA"
    ${Else}
      StrCpy $Modulos "$Modulos,GOMERA"
    ${EndIf}
  ${EndIf}
  ${NSD_GetState} $hM3 $0
  ${If} $0 == ${BST_CHECKED}
    ${If} $Modulos == ""
      StrCpy $Modulos "SALON"
    ${Else}
      StrCpy $Modulos "$Modulos,SALON"
    ${EndIf}
  ${EndIf}
  ${NSD_GetState} $hM4 $0
  ${If} $0 == ${BST_CHECKED}
    ${If} $Modulos == ""
      StrCpy $Modulos "BOUTIQUE"
    ${Else}
      StrCpy $Modulos "$Modulos,BOUTIQUE"
    ${EndIf}
  ${EndIf}
FunctionEnd

; ------------------------------------------------------------------ 2. datos
Function PaginaDatos
  ; La Caja no pregunta nada: el instalador busca solo el servidor de la tienda en la red (como el verificador)
  ${If} $Tipo == "caja"
    Abort
  ${EndIf}
  nsDialogs::Create 1018
  Pop $0
  ${If} $Tipo == "master"
  ${OrIf} $Tipo == "servidor"
    !insertmacro MUI_HEADER_TEXT "Servidor FactHome" "Su empresa y su licencia de FactHome."
    ${NSD_CreateLabel} 0 0 100% 10u "Nombre corto de su empresa (se lo da su proveedor, ej. mitienda):"
    Pop $0
    ${NSD_CreateText} 0 11u 60% 12u "$Empresa"
    Pop $hEmpresa
    ${NSD_SetFocus} $hEmpresa
    ${NSD_CreateLabel} 0 30u 100% 10u "Clave de licencia (FPS-XXXX-XXXX-XXXX-XXXX). Puede dejarla vacía y activarla después:"
    Pop $0
    ${NSD_CreateText} 0 41u 60% 12u "$Licencia"
    Pop $hLicencia
    ${NSD_CreateCheckBox} 0 62u 100% 12u "Esta computadora también vende (instalar una caja aquí)"
    Pop $hVende
  ${ElseIf} $Tipo == "sucursal"
    !insertmacro MUI_HEADER_TEXT "Servidor de sucursal" "A qué empresa pertenece esta tienda."
    ${NSD_CreateLabel} 0 0 100% 10u "1. Código de enlace de la sucursal (se genera en la central; empieza con FPS1-):"
    Pop $0
    ${NSD_CreateText} 0 11u 90% 12u "$Codigo"
    Pop $hCodigo
    ${NSD_SetFocus} $hCodigo
    ${NSD_CreateLabel} 0 30u 100% 10u "2. Nombre corto de su empresa (solo si NO usa código de enlace):"
    Pop $0
    ${NSD_CreateText} 0 41u 60% 12u "$Empresa"
    Pop $hEmpresa
    ${NSD_CreateLabel} 0 58u 100% 10u "Dirección de la central (solo si no usa código de enlace):"
    Pop $0
    ${NSD_CreateText} 0 69u 90% 12u "$Central"
    Pop $hCentral
    ${NSD_CreateLabel} 0 84u 100% 18u "Con el código queda dada de alta sola. Sin código, aparece en Sucursales › Servidores esperando alta."
    Pop $0
    ${NSD_CreateCheckBox} 0 106u 100% 12u "Esta computadora también vende (instalar una caja aquí)"
    Pop $hVende
  ${ElseIf} $Tipo == "caja"
    !insertmacro MUI_HEADER_TEXT "Caja" "El servidor de la tienda."
    ${NSD_CreateLabel} 0 0 100% 28u "El instalador busca solo el servidor FactHome de esta tienda en la red local. Solo si no lo encuentra, escriba aquí su dirección IP (ej. 192.168.1.10):"
    Pop $0
    ${NSD_CreateText} 0 30u 50% 12u "$Servidor"
    Pop $hServidor
    ${NSD_SetFocus} $hServidor
  ${Else}
    !insertmacro MUI_HEADER_TEXT "Administración" "Qué administración abrir."
    ${NSD_CreateLabel} 0 0 100% 28u "Escriba el nombre corto de su empresa (ej. mitienda) para la administración por internet, o la IP del servidor de su tienda (ej. 192.168.1.10) para la administración local, que funciona sin internet:"
    Pop $0
    ${NSD_CreateText} 0 30u 60% 12u "$Destino"
    Pop $hDestino
    ${NSD_SetFocus} $hDestino
  ${EndIf}

  ${If} $Tipo == "master"
  ${OrIf} $Tipo == "servidor"
    ${If} $Tipo == "servidor"
      EnableWindow $hVende 0
    ${ElseIf} $Vende == "1"
      ${NSD_Check} $hVende
    ${EndIf}

  ${EndIf}
  nsDialogs::Show
FunctionEnd

Function PaginaDatosSalir
  ${If} $Tipo == "master"
  ${OrIf} $Tipo == "servidor"
  ${OrIf} $Tipo == "sucursal"
    ${NSD_GetText} $hEmpresa $Empresa
    StrCpy $5 ""
    ${If} $Tipo == "sucursal"
      ${NSD_GetText} $hCodigo $Codigo
      StrCpy $5 $Codigo 5
    ${EndIf}
    ; Un código de instalación (ej. K7PD-4QX9) escrito por error en el campo del nombre
    ${If} $Tipo == "sucursal"
      StrLen $0 $Empresa
      StrCpy $2 $Empresa 1 4
      ${If} $0 == 9
      ${AndIf} $2 == "-"
      ${AndIf} $Codigo == ""
        MessageBox MB_ICONEXCLAMATION "Lo que escribió en «Nombre corto» parece un código de instalación. Péguelo en el primer campo (código de enlace) y deje el nombre vacío."
        Abort
      ${EndIf}
    ${EndIf}
    StrLen $0 $Empresa
    ; Con un código de enlace (FPS1-...) no hace falta el nombre de la empresa
    ${If} $0 < 3
    ${AndIf} $5 != "FPS1-"
      MessageBox MB_ICONEXCLAMATION "Escriba el nombre corto de su empresa (se lo da su proveedor de FactHome)."
      Abort
    ${EndIf}
    ${NSD_GetState} $hVende $0
    ${If} $Tipo == "servidor"
      StrCpy $Vende "0"
    ${ElseIf} $0 == ${BST_CHECKED}
      StrCpy $Vende "1"
    ${Else}
      StrCpy $Vende "0"
    ${EndIf}

  ${EndIf}
  ${If} $Tipo == "master"
  ${OrIf} $Tipo == "servidor"
    ${NSD_GetText} $hLicencia $Licencia
  ${ElseIf} $Tipo == "sucursal"
    ${NSD_GetText} $hCodigo $Codigo
    ${NSD_GetText} $hCentral $Central
    ; Con código, se comprueba contra la central antes de seguir (sin gastarlo)
    Call ValidarEnlace
    Pop $0
    ${If} $0 != ""
      MessageBox MB_ICONEXCLAMATION "$0"
      Abort
    ${EndIf}
  ${ElseIf} $Tipo == "caja"
    ${NSD_GetText} $hServidor $Servidor
  ${ElseIf} $Tipo == "admin"
    ${NSD_GetText} $hDestino $Destino
    StrLen $0 $Destino
    ${If} $0 < 3
      MessageBox MB_ICONEXCLAMATION "Escriba el nombre corto de su empresa o la IP del servidor de su tienda."
      Abort
    ${EndIf}
  ${EndIf}
FunctionEnd


; ------------------------------------------------------------------ 4. carpeta (solo servidores)
Function SaltarCarpeta
  ; Con un servidor ya instalado se usa su misma carpeta (no se duplica la instalación)
  ${If} $ServLoc != ""
    Abort
  ${EndIf}
  ${If} $Tipo == "caja"
  ${OrIf} $Tipo == "admin"
    Abort
  ${EndIf}
FunctionEnd

; ------------------------------------------------------------------ instalación
; El stub NSIS es de 32 bits: "powershell" a secas abriría el PowerShell de 32 bits,
; donde $env:ProgramFiles = "C:\Program Files (x86)" y no se ve PostgreSQL de 64 bits
; (ni pg_dump, ni su registro). Desde un proceso x86, Sysnative da el de 64 bits.
!macro ElegirPowerShell
  StrCpy $PowerShell "powershell.exe"
  ${If} ${FileExists} "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
    StrCpy $PowerShell "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
  ${EndIf}
!macroend

!macro Ejecutar SCRIPT ARGS
  DetailPrint ""
  !insertmacro ElegirPowerShell
  nsExec::ExecToLog `"$PowerShell" -NoProfile -ExecutionPolicy Bypass -Command "[Console]::OutputEncoding=[Text.Encoding]::Default; try { Start-Transcript -Path '$Registro' -Append | Out-Null } catch {}; try { & '${SCRIPT}' ${ARGS}; $$c = 0 } catch { Write-Host ('ERROR: ' + $$_.Exception.Message); $$c = 1 }; try { Stop-Transcript | Out-Null } catch {}; exit $$c"`
  Pop $0
  ${If} $0 != "0"
    StrCpy $Fallo "1"
  ${EndIf}
!macroend

; Comprueba el código de instalación con la central. Deja en la pila "" si sirve, o el motivo si no.
Function ValidarEnlace
  ${If} $Codigo == ""
    Push ""
    Return
  ${EndIf}
!ifndef TIPO_FIJO
  !insertmacro ElegirPowerShell
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "${PAQUETE}\instalador\validar-enlace.ps1"
  nsExec::ExecToStack `"$PowerShell" -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\validar-enlace.ps1" -Codigo "$Codigo" -CentralUrl "$Central" -Empresa "$Empresa"`
  Pop $0
  Pop $1
  ${If} $0 != "0"
    ${If} $1 == ""
      StrCpy $1 "No se pudo comprobar el código. Revise la conexión a internet."
    ${EndIf}
    Push $1
    Return
  ${EndIf}
!endif
  Push ""
FunctionEnd

Section "FactHome" SecPrincipal
  SetDetailsPrint both
  System::Call 'Kernel32::SetEnvironmentVariable(t "FACTHOME_INSTALADOR", t "1")'
  StrCpy $Fallo "0"

  ; Las ventanas de FactHome abiertas bloquean sus archivos y dejan la copia esperando: se cierran antes
  DetailPrint "Cerrando las ventanas de FactHome que estén abiertas…"
  nsExec::ExecToLog '"$WINDIR\System32\taskkill.exe" /F /T /IM FactHome-Escritorio.exe'
  Pop $0

  ${If} $Tipo == "master"
  ${OrIf} $Tipo == "servidor"
  ${OrIf} $Tipo == "sucursal"
    CreateDirectory "$INSTDIR\logs"
    StrCpy $Registro "$INSTDIR\logs\instalacion.log"
  ${Else}
    CreateDirectory "$LOCALAPPDATA\FactHome"
    StrCpy $Registro "$LOCALAPPDATA\FactHome\instalacion.log"
  ${EndIf}
  ${If} $Tipo == "master"
  ${OrIf} $Tipo == "servidor"
  ${OrIf} $Tipo == "sucursal"
    DetailPrint "Preparando los archivos de FactHome…"
    SetDetailsPrint textonly
    SetOutPath "$PLUGINSDIR\paquete"
!ifndef TIPO_FIJO
    File /r "${PAQUETE}\*.*"
!endif
    SetDetailsPrint both
    DetailPrint "Archivos listos."
    StrCpy $1 "-Carpeta '$INSTDIR' -NoInteractivo -Empresa '$Empresa'"
!ifdef INSTANCIA
    StrCpy $1 "$1 -Instancia '${INSTANCIA}'"
!endif
    ${If} $Tipo == "master"
    ${OrIf} $Tipo == "servidor"
      StrCpy $1 "$1 -Master"
      ${If} $Negocio != ""
        StrCpy $1 "$1 -TipoNegocio '$Negocio'"
      ${EndIf}
      ${If} $Modulos != ""
        StrCpy $1 "$1 -Modulos '$Modulos'"
      ${EndIf}
      ${If} $Licencia != ""
        StrCpy $1 "$1 -Licencia '$Licencia'"
      ${EndIf}
    ${Else}
      ${If} $Codigo != ""
        StrCpy $1 "$1 -CodigoInstalacion '$Codigo'"
      ${EndIf}
      ${If} $Central != ""
        StrCpy $1 "$1 -CentralUrl '$Central'"
      ${EndIf}
    ${EndIf}

    DetailPrint "Instalando el servidor y preparando la base de datos. Puede tardar de 5 a 15 minutos; por favor espere…"
    SetDetailsPrint both
    !insertmacro Ejecutar "$PLUGINSDIR\paquete\instalador\instalar-servidor.ps1" "$1"
!ifdef INSTANCIA
    Call LeerPuertoEnv
!endif
!ifndef INSTANCIA
    ${If} $Fallo == "0"
    ${AndIf} $Vende == "1"
      StrCpy $2 "-Servidor 'http://localhost:$Puerto' -NoInteractivo"
      DetailPrint "Instalando la caja en esta computadora…"
      !insertmacro Ejecutar "$PLUGINSDIR\paquete\instalador\instalar-caja.ps1" "$2"
    ${EndIf}
    ${If} $Fallo == "0"
    ${AndIf} $Tipo == "master"
      DetailPrint "Creando acceso de Administración como aplicación de escritorio…"
      !insertmacro Ejecutar "$PLUGINSDIR\paquete\instalador\instalar-administracion.ps1" "-Url 'http://localhost:$Puerto/admin/' -NoInteractivo"
    ${EndIf}
!endif
    ; Los accesos Electron deben quedar en el escritorio del usuario actual.
    ; Eliminar accesos globales anteriores que pudieran apuntar a Edge.
!ifndef INSTANCIA
    SetShellVarContext all
    Delete "$DESKTOP\FactHome Caja.lnk"
    Delete "$SMPROGRAMS\FactHome Caja.lnk"
    SetShellVarContext current
!endif
    ; Sustituir los accesos creados por los scripts antiguos por Electron.
    ${If} $Fallo == "0"
      ${If} ${FileExists} "$PLUGINSDIR\paquete\escritorio\FactHome-Escritorio.exe"
        ; La aplicación va descomprimida (carpeta): el .exe portable se descomprimía en %TEMP% en cada apertura y tardaba ~1 minuto
        RMDir /r "$INSTDIR\escritorio"
        CreateDirectory "$INSTDIR\escritorio"
        CopyFiles /SILENT "$PLUGINSDIR\paquete\escritorio\*.*" "$INSTDIR\escritorio"
        ; Administración ve este equipo en la red (UDP 41236 Caja / 41237 Administración), solo desde la red local
        nsExec::ExecToLog `"$PowerShell" -NoProfile -ExecutionPolicy Bypass -Command "Get-NetFirewallRule -DisplayName 'FactHome equipo en la red' -ErrorAction SilentlyContinue | Remove-NetFirewallRule; New-NetFirewallRule -DisplayName 'FactHome equipo en la red' -Direction Inbound -Action Allow -Protocol UDP -LocalPort 41236,41237 -RemoteAddress LocalSubnet,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16 -Profile Any | Out-Null"`
        Pop $0
        ${If} $Tipo == "master"
          CreateShortCut "$DESKTOP\FactHome Administración${SFXLNK}.lnk" "$INSTDIR\escritorio\FactHome-Escritorio.exe" "--modo=admin --servidor=http://127.0.0.1:$Puerto" "$INSTDIR\instalador\facthome.ico"
          CreateShortCut "$SMPROGRAMS\FactHome Administración${SFXLNK}.lnk" "$INSTDIR\escritorio\FactHome-Escritorio.exe" "--modo=admin --servidor=http://127.0.0.1:$Puerto" "$INSTDIR\instalador\facthome.ico"
          CreateShortCut "$DESKTOP\FactHome Caja${SFXLNK}.lnk" "$INSTDIR\escritorio\FactHome-Escritorio.exe" "--modo=caja --servidor=http://127.0.0.1:$Puerto" "$INSTDIR\instalador\facthome.ico"
          ; Se abren solas al iniciar Windows (el servidor arranca antes; las apps reintentan hasta que responda)
          CreateShortCut "$SMSTARTUP\FactHome Caja${SFXLNK}.lnk" "$INSTDIR\escritorio\FactHome-Escritorio.exe" "--modo=caja --servidor=http://127.0.0.1:$Puerto" "$INSTDIR\instalador\facthome.ico"
          CreateShortCut "$SMSTARTUP\FactHome Administración${SFXLNK}.lnk" "$INSTDIR\escritorio\FactHome-Escritorio.exe" "--modo=admin --servidor=http://127.0.0.1:$Puerto" "$INSTDIR\instalador\facthome.ico"
        ${ElseIf} $Tipo == "sucursal"
          ; La administración de la sucursal es la aplicación (no el navegador): reemplaza al acceso web del script
          CreateShortCut "$DESKTOP\FactHome Administración${SFXLNK}.lnk" "$INSTDIR\escritorio\FactHome-Escritorio.exe" "--modo=admin --servidor=http://127.0.0.1:$Puerto" "$INSTDIR\instalador\facthome.ico"
          CreateShortCut "$SMPROGRAMS\FactHome Administración${SFXLNK}.lnk" "$INSTDIR\escritorio\FactHome-Escritorio.exe" "--modo=admin --servidor=http://127.0.0.1:$Puerto" "$INSTDIR\instalador\facthome.ico"
          SetShellVarContext all
          Delete "$DESKTOP\FactHome Administración${SFXLNK}.url"
          SetShellVarContext current
          ${If} $Vende == "1"
            CreateShortCut "$DESKTOP\FactHome Caja${SFXLNK}.lnk" "$INSTDIR\escritorio\FactHome-Escritorio.exe" "--modo=caja --servidor=http://127.0.0.1:$Puerto" "$INSTDIR\instalador\facthome.ico"
            CreateShortCut "$SMSTARTUP\FactHome Caja${SFXLNK}.lnk" "$INSTDIR\escritorio\FactHome-Escritorio.exe" "--modo=caja --servidor=http://127.0.0.1:$Puerto" "$INSTDIR\instalador\facthome.ico"
            SetShellVarContext all
            Delete "$DESKTOP\FactHome Caja (navegador)${SFXLNK}.url"
            SetShellVarContext current
          ${EndIf}
        ${EndIf}
      ${Else}
        StrCpy $Fallo "1"
        DetailPrint "ERROR: Falta Electron en el paquete de instalación."
      ${EndIf}
    ${EndIf}
    WriteUninstaller "$INSTDIR\Desinstalar FactHome.exe"
    StrCpy $3 "$INSTDIR"
  ${Else}
    SetOutPath "$PLUGINSDIR\instalador"
    File "${PAQUETE}\instalador\instalar-caja.ps1"
    File "${PAQUETE}\instalador\instalar-administracion.ps1"
    File "${PAQUETE}\instalador\facthome.ico"
    SetOutPath "$PLUGINSDIR\escritorio"
    File /r "${PAQUETE}\escritorio\*.*"
    SetOutPath "$PLUGINSDIR\instalador"
    ${If} $Tipo == "caja"
      StrCpy $2 "-NoInteractivo"
      ${If} $Servidor != ""
        StrCpy $2 "$2 -Servidor '$Servidor'"
      ${EndIf}
      DetailPrint "Buscando el servidor de la tienda e instalando la caja…"
      Delete "$LOCALAPPDATA\FactHome\servidor-detectado.txt"
      !insertmacro Ejecutar "$PLUGINSDIR\instalador\instalar-caja.ps1" "$2"
      ; Si lo encontró el script (no se escribió a mano), el acceso de la caja queda apuntando a ese servidor
      ${If} $Servidor == ""
        ClearErrors
        FileOpen $0 "$LOCALAPPDATA\FactHome\servidor-detectado.txt" r
        ${IfNot} ${Errors}
          FileRead $0 $Servidor
          FileClose $0
        ${EndIf}
      ${EndIf}
    ${Else}
      DetailPrint "Instalando la aplicación de Administración…"
      !insertmacro Ejecutar "$PLUGINSDIR\instalador\instalar-administracion.ps1" "-Url '$Destino' -NoInteractivo"
    ${EndIf}
    ${If} $Fallo == "0"
      ${If} ${FileExists} "$PLUGINSDIR\escritorio\FactHome-Escritorio.exe"
        RMDir /r "$LOCALAPPDATA\FactHome\escritorio"
        CreateDirectory "$LOCALAPPDATA\FactHome\escritorio"
        CopyFiles /SILENT "$PLUGINSDIR\escritorio\*.*" "$LOCALAPPDATA\FactHome\escritorio"
        ; Administración ve esta caja en la red (UDP 41236 Caja / 41237 Administración), solo desde la red local
        nsExec::ExecToLog `"$PowerShell" -NoProfile -ExecutionPolicy Bypass -Command "Get-NetFirewallRule -DisplayName 'FactHome equipo en la red' -ErrorAction SilentlyContinue | Remove-NetFirewallRule; New-NetFirewallRule -DisplayName 'FactHome equipo en la red' -Direction Inbound -Action Allow -Protocol UDP -LocalPort 41236,41237 -RemoteAddress LocalSubnet,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16 -Profile Any | Out-Null"`
        Pop $0
        ${If} $Tipo == "caja"
          ${If} $Servidor != ""
            CreateShortCut "$DESKTOP\FactHome Caja${SFXLNK}.lnk" "$LOCALAPPDATA\FactHome\escritorio\FactHome-Escritorio.exe" "--modo=caja --servidor=$Servidor"
            CreateShortCut "$SMSTARTUP\FactHome Caja${SFXLNK}.lnk" "$LOCALAPPDATA\FactHome\escritorio\FactHome-Escritorio.exe" "--modo=caja --servidor=$Servidor"
          ${Else}
            CreateShortCut "$DESKTOP\FactHome Caja${SFXLNK}.lnk" "$LOCALAPPDATA\FactHome\escritorio\FactHome-Escritorio.exe" "--modo=caja"
            CreateShortCut "$SMSTARTUP\FactHome Caja${SFXLNK}.lnk" "$LOCALAPPDATA\FactHome\escritorio\FactHome-Escritorio.exe" "--modo=caja"
          ${EndIf}
        ${Else}
          CreateShortCut "$DESKTOP\FactHome Administración${SFXLNK}.lnk" "$LOCALAPPDATA\FactHome\escritorio\FactHome-Escritorio.exe" "--modo=admin --servidor=$Destino"
          CreateShortCut "$SMPROGRAMS\FactHome Administración${SFXLNK}.lnk" "$LOCALAPPDATA\FactHome\escritorio\FactHome-Escritorio.exe" "--modo=admin --servidor=$Destino"
          CreateShortCut "$SMSTARTUP\FactHome Administración${SFXLNK}.lnk" "$LOCALAPPDATA\FactHome\escritorio\FactHome-Escritorio.exe" "--modo=admin --servidor=$Destino"
        ${EndIf}
      ${Else}
        StrCpy $Fallo "1"
        DetailPrint "ERROR: Falta Electron en el paquete."
      ${EndIf}
    ${EndIf}
    CreateDirectory "$LOCALAPPDATA\FactHome"
    WriteUninstaller "$LOCALAPPDATA\FactHome\Desinstalar FactHome.exe"
    StrCpy $3 "$LOCALAPPDATA\FactHome"
  ${EndIf}

  ; Programas y características: una entrada para el servidor y otra para Caja/Administración
  ${If} $3 == "$LOCALAPPDATA\FactHome"
    StrCpy $4 "${REGCLI}"
    ; Quitar la clave heredada, que antes se compartía con el servidor
    ReadRegStr $5 HKLM "${REGSERV}" "InstallLocation"
    ${If} $5 == $3
      DeleteRegKey HKLM "${REGSERV}"
    ${EndIf}
    WriteRegStr HKLM "$4" "DisplayName" "FactHome Caja / Administración"
  ${Else}
    StrCpy $4 "${REGSERV}"
!ifdef APARTE
    WriteRegStr HKLM "$4" "DisplayName" "${NOMBRE}"
!else
    WriteRegStr HKLM "$4" "DisplayName" "FactHome"
!endif
    WriteRegStr HKLM "$4" "FactHomeTipo" "$Tipo"
    WriteRegStr HKLM "$4" "FactHomeEmpresa" "$Empresa"
  ${EndIf}
  WriteRegStr HKLM "$4" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "$4" "Publisher" "FactHome"
  WriteRegStr HKLM "$4" "InstallLocation" "$3"
  WriteRegStr HKLM "$4" "DisplayIcon" "$3\Desinstalar FactHome.exe"
  WriteRegStr HKLM "$4" "UninstallString" "$\"$3\Desinstalar FactHome.exe$\""
  WriteRegDWORD HKLM "$4" "NoModify" 1
  WriteRegDWORD HKLM "$4" "NoRepair" 1

  ${If} $Fallo == "1"
    SetDetailsView show
    DetailPrint ""
    DetailPrint "La instalación no terminó bien. Lea los mensajes de arriba (también quedaron en $Registro)."
    MessageBox MB_ICONEXCLAMATION "La instalación no terminó bien. Revise los mensajes en la lista de detalles y corrija lo que indican; luego vuelva a ejecutar el instalador (conserva lo ya instalado)."
  ${EndIf}
SectionEnd

; ------------------------------------------------------------------ final
Function PrepararFinal
  ${If} $Fallo == "1"
    StrCpy $TextoFinal "La instalación no terminó bien.$\r$\n$\r$\nRevise los mensajes que se mostraron y vuelva a ejecutar el instalador. Si necesita ayuda, envíe a su proveedor el archivo $Registro."
    StrCpy $Abrir ""
    Return
  ${EndIf}
  ${If} $Tipo == "master"
    StrCpy $TextoFinal "FactHome completo instalado: servidor, Caja y Administración. Use los accesos del escritorio."
    StrCpy $Abrir "$DESKTOP\FactHome Administración${SFXLNK}.lnk"
  ${ElseIf} $Tipo == "servidor"
    StrCpy $TextoFinal "Servidor FactHome instalado. Conecte las cajas desde otros equipos. La administración local está disponible en http://localhost:$Puerto/admin/."
    StrCpy $Abrir ""
  ${ElseIf} $Tipo == "sucursal"
    ReadEnvStr $4 COMPUTERNAME
    ${If} $Codigo != ""
      StrCpy $TextoFinal "El servidor de la sucursal quedó instalado y se dio de alta con su código.$\r$\n$\r$\nVende aunque no haya internet. Al terminar se abre el estado del alta."
    ${Else}
      StrCpy $TextoFinal "El servidor de la sucursal quedó instalado.$\r$\n$\r$\nFalta confirmarlo en el servidor principal: Sucursales y terminales › Servidores esperando alta › $4."
    ${EndIf}
    StrCpy $Abrir "http://localhost:$Puerto/alta"
  ${ElseIf} $Tipo == "caja"
    StrCpy $TextoFinal "La caja quedó instalada: «FactHome Caja» en el escritorio, en pantalla completa.$\r$\n$\r$\nLa primera vez elija qué caja es y entre con su PIN. Para salir: Alt + F4."
    StrCpy $Abrir "$DESKTOP\FactHome Caja.lnk"
  ${Else}
    StrCpy $TextoFinal "La aplicación de Administración quedó en el escritorio y en el menú Inicio como «FactHome Administración»."
    StrCpy $Abrir "$DESKTOP\FactHome Administración${SFXLNK}.lnk"
  ${EndIf}
FunctionEnd

Function AbrirFactHome
  ${If} $Abrir != ""
    ExecShell "open" "$Abrir"
  ${EndIf}
FunctionEnd

; ------------------------------------------------------------------ desinstalar
Function un.onInit
  StrCpy $BorrarDatos "0"
  StrCpy $Modo "servidor"
  ; Un desinstalador guardado en %LOCALAPPDATA%\FactHome es el de Caja/Administración
  ${If} $INSTDIR == "$LOCALAPPDATA\FactHome"
    StrCpy $Modo "cliente"
  ${EndIf}
FunctionEnd

Function un.PaginaDatos
  !insertmacro MUI_HEADER_TEXT "Sus datos" "Elija qué se conserva al desinstalar."
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${If} $Modo == "servidor"
    ${NSD_CreateLabel} 0 0 100% 44u "Se quitan los programas de FactHome. La base de datos (ventas, productos, clientes) NO se borra: queda en PostgreSQL, así que puede volver a instalar FactHome y seguir donde estaba.$\r$\n$\r$\nLos respaldos de $INSTDIR\respaldos NUNCA se borran al desinstalar. Por defecto también se conservan la configuración (.env) y los registros."
    Pop $0
    ${NSD_CreateCheckBox} 0 52u 100% 24u "Eliminar también la configuración (.env) y los registros de $INSTDIR (los respaldos se conservan siempre)"
    Pop $hBorrar
  ${Else}
    ${NSD_CreateLabel} 0 0 100% 30u "Se quitan los accesos y la aplicación de Caja / Administración de esta computadora. Los datos del negocio están en el servidor y no se tocan."
    Pop $0
    ${NSD_CreateCheckBox} 0 38u 100% 24u "Eliminar también la configuración guardada de esta aplicación (servidor elegido, empresa)"
    Pop $hBorrar
  ${EndIf}
  nsDialogs::Show
FunctionEnd

Function un.PaginaDatosSalir
  ${NSD_GetState} $hBorrar $0
  ${If} $0 == ${BST_CHECKED}
    ${If} $Modo == "servidor"
      MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "Se borrarán la configuración (.env) y los registros de $INSTDIR. Los respaldos se conservan. Esto no se puede deshacer.$\r$\n$\r$\n¿Continuar?" IDYES siBorrar
      Abort
      siBorrar:
    ${EndIf}
    StrCpy $BorrarDatos "1"
  ${Else}
    StrCpy $BorrarDatos "0"
  ${EndIf}
FunctionEnd

Section "Uninstall"
  DetailPrint "Deteniendo FactHome…"
  SetShellVarContext current
  Delete "$DESKTOP\FactHome Caja${SFXLNK}.lnk"
  Delete "$SMSTARTUP\FactHome Caja${SFXLNK}.lnk"
  Delete "$SMSTARTUP\FactHome Administración${SFXLNK}.lnk"
  Delete "$DESKTOP\FactHome Administración${SFXLNK}.lnk"
  Delete "$SMPROGRAMS\FactHome Administración${SFXLNK}.lnk"

  ${If} $Modo == "cliente"
    ; ---- Caja / Administración
    RMDir /r "$LOCALAPPDATA\FactHome\escritorio"
    RMDir /r "$LOCALAPPDATA\FactHome\Administracion"
    Delete "$LOCALAPPDATA\FactHome\facthome.ico"
    Delete "$LOCALAPPDATA\FactHome\instalacion.log"
    ${If} $BorrarDatos == "1"
      RMDir /r "$APPDATA\FactHome Escritorio"
    ${EndIf}
    Delete "$LOCALAPPDATA\FactHome\Desinstalar FactHome.exe"
    RMDir "$LOCALAPPDATA\FactHome"
    DeleteRegKey HKLM "${REGCLI}"
    ; clave heredada (versiones anteriores guardaban aquí la Caja/Administración)
    ReadRegStr $0 HKLM "${REGSERV}" "InstallLocation"
    ${If} $0 == "$LOCALAPPDATA\FactHome"
      DeleteRegKey HKLM "${REGSERV}"
    ${EndIf}
    DetailPrint "Caja / Administración desinstaladas."
  ${Else}
    ; ---- Servidor
    !insertmacro ElegirPowerShell
    nsExec::ExecToLog `"$PowerShell" -NoProfile -ExecutionPolicy Bypass -Command "Stop-ScheduledTask -TaskName 'FactHome Servidor${SFXLNK}' -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName 'FactHome Servidor${SFXLNK}' -Confirm:$$false -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName 'FactHome Respaldo' -Confirm:$$false -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName 'FactHome Actualizar' -Confirm:$$false -ErrorAction SilentlyContinue; Get-CimInstance Win32_Process -Filter \"Name='node.exe' OR Name='cloudflared.exe'\" | Where-Object { $$_.CommandLine -like '*apps\servidor\dist\index.js*' -or $$_.CommandLine -like '*tunnel*--url*' } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force }; Get-NetFirewallRule -DisplayName 'FactHome*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule"`
    Pop $0
    SetShellVarContext all
    Delete "$DESKTOP\FactHome - Servidor.url"
    Delete "$DESKTOP\FactHome Administración${SFXLNK}.url"
    Delete "$DESKTOP\FactHome Caja (navegador)${SFXLNK}.url"
    SetShellVarContext current
    ; Programa (por defecto se conservan .env, logs y respaldos; la base de datos queda en PostgreSQL)
    RMDir /r "$INSTDIR\apps"
    RMDir /r "$INSTDIR\packages"
    RMDir /r "$INSTDIR\node_modules"
    RMDir /r "$INSTDIR\db"
    RMDir /r "$INSTDIR\escritorio"
    RMDir /r "$INSTDIR\instalador"
    RMDir /r "$INSTDIR\anterior"
    RMDir /r "$INSTDIR\bin"
    Delete "$INSTDIR\package.json"
    Delete "$INSTDIR\package-lock.json"
    Delete "$INSTDIR\README.md"
    Delete "$INSTDIR\.env.example"
    Delete "$INSTDIR\INSTALAR FactHome.bat"
    ${If} $BorrarDatos == "1"
      DetailPrint "Eliminando configuración y registros (los respaldos se conservan)…"
      RMDir /r "$INSTDIR\logs"
      Delete "$INSTDIR\.env"
      Delete "$INSTDIR\postgres-superusuario.txt"
    ${EndIf}
    Delete "$INSTDIR\Desinstalar FactHome.exe"
    RMDir "$INSTDIR"
    DeleteRegKey HKLM "${REGSERV}"
    ${If} $BorrarDatos == "1"
      DetailPrint "FactHome se desinstaló. La base de datos sigue en PostgreSQL; bórrela solo si no la va a necesitar."
    ${Else}
      DetailPrint "FactHome se desinstaló. Sus datos siguen en la base de datos y en $INSTDIR (.env, logs, respaldos); bórrelos solo si no los va a necesitar."
    ${EndIf}
  ${EndIf}
SectionEnd
