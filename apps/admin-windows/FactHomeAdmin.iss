; Instalador de FactHome Admin para Windows (administración remota). Se instala para el usuario actual (sin administrador).
#define MyAppName "FactHome Admin"
#ifndef MyAppVersion
  #define MyAppVersion "1.0.0"
#endif
#define MyAppExeName "FactHomeAdmin.exe"
[Setup]
AppId={{460406C8-5746-4F73-8CD6-7B3F55482928}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher=FactHome
DefaultDirName={localappdata}\Programs\FactHomeAdmin
DefaultGroupName=FactHome
DisableProgramGroupPage=yes
OutputDir=..\..\dist_instalador
OutputBaseFilename=Instalador_Admin_FactHome
SetupIconFile=facthome.ico
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\{#MyAppExeName}
CloseApplications=force
RestartApplications=no
[Languages]
Name: "es"; MessagesFile: "compiler:Languages\Spanish.isl"
[Tasks]
Name: "escritorio"; Description: "Crear un acceso directo en el escritorio"
[Files]
Source: "dist\FactHomeAdmin\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
[Icons]
Name: "{group}\FactHome Admin"; Filename: "{app}\{#MyAppExeName}"
Name: "{userdesktop}\FactHome Admin"; Filename: "{app}\{#MyAppExeName}"; Tasks: escritorio
[Registry]
; Se abre sola al iniciar Windows
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "FactHomeAdmin"; ValueData: """{app}\{#MyAppExeName}"""; Flags: uninsdeletevalue
; Enlace «Abrir y conectar» de la página de instalación (facthome-admin://conectar/<empresa>)
Root: HKCU; Subkey: "Software\Classes\facthome-admin"; ValueType: string; ValueData: "URL:FactHome Admin"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\facthome-admin"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\facthome-admin\shell\open\command"; ValueType: string; ValueData: """{app}\{#MyAppExeName}"" ""%1"""
[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Abrir FactHome Admin ahora"; Flags: postinstall nowait skipifsilent
; Actualización automática (instalación silenciosa): la app se vuelve a abrir sola
Filename: "{app}\{#MyAppExeName}"; Flags: nowait runasoriginaluser; Check: WizardSilent
