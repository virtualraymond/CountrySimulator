; Inno Setup 6 script for the Windows player built by Tools/native-release.mjs.
; Compile: ISCC.exe /DPlayerDir="<release folder with Ledger.exe>" /DAppVersion=<label> /O"<output folder>" Ledger.iss
; Installs per user (no admin prompt), adds Start menu and optional desktop shortcuts and an uninstaller.

#ifndef PlayerDir
  #error Pass /DPlayerDir="<folder containing Ledger.exe>"
#endif
#ifndef AppVersion
  #define AppVersion "v3"
#endif

#define AppName "Ledger of Nations"
#define LaunchArgs "-ledgerEarth -force-d3d11 -screen-fullscreen 1 -window-mode borderless"

[Setup]
AppId={{6F1C9E52-2B7A-4C58-9E3D-5A1B7C0D4E21}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher=Kingdom Simulator
DefaultDirName={localappdata}\Programs\{#AppName}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputBaseFilename=LedgerOfNations-{#AppVersion}-Setup
Compression=lzma2/max
SolidCompression=yes
DiskSpanning=no
WizardStyle=modern
UninstallDisplayIcon={app}\Ledger.exe

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Shortcuts:"

[Files]
Source: "{#PlayerDir}\*"; DestDir: "{app}"; Excludes: "*.lnk"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\Ledger.exe"; Parameters: "{#LaunchArgs}"; WorkingDir: "{app}"
Name: "{group}\{#AppName} (windowed)"; Filename: "{app}\Ledger.exe"; Parameters: "-ledgerEarth -force-d3d11 -screen-fullscreen 0"; WorkingDir: "{app}"
Name: "{group}\Uninstall {#AppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\Ledger.exe"; Parameters: "{#LaunchArgs}"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\Ledger.exe"; Parameters: "{#LaunchArgs}"; WorkingDir: "{app}"; Description: "Play {#AppName} now"; Flags: nowait postinstall skipifsilent
