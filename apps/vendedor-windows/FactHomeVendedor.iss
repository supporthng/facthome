; Instalador de FactHome Vendedor para Windows (terminal de ventas). Se instala para el usuario actual (sin administrador).
#define MyAppName "FactHome Vendedor"
#ifndef MyAppVersion
  #define MyAppVersion "1.0.0"
#endif
#define MyAppExeName "FactHomeVendedor.exe"
[Setup]
AppId={{EAEA5D79-F165-47F2-836D-606501E8101E}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher=FactHome
DefaultDirName={localappdata}\Programs\FactHomeVendedor
DefaultGroupName=FactHome
DisableProgramGroupPage=yes
OutputDir=..\..\dist_instalador
OutputBaseFilename=Instalador_Vendedor_FactHome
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
Source: "dist\FactHomeVendedor\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
[Icons]
Name: "{group}\FactHome Vendedor"; Filename: "{app}\{#MyAppExeName}"
Name: "{userdesktop}\FactHome Vendedor"; Filename: "{app}\{#MyAppExeName}"; Tasks: escritorio
[Registry]
; Se abre sola al iniciar Windows
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "FactHomeVendedor"; ValueData: """{app}\{#MyAppExeName}"""; Flags: uninsdeletevalue
[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Abrir FactHome Vendedor ahora"; Flags: postinstall nowait skipifsilent
; Actualización automática (instalación silenciosa): la app se vuelve a abrir sola
Filename: "{app}\{#MyAppExeName}"; Flags: nowait runasoriginaluser; Check: WizardSilent
