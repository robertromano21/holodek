#ifndef Payload
  #error Payload is required
#endif
#ifdef Utilities
  #define Product "Holodek Utilities"
  #define Identifier "Holodek.Utilities"
  #define Executable "HolodekUtilities.exe"
  #define Output "Holodek-Utilities-Setup-x64"
#else
  #define Product "Holodek"
  #define Identifier "Holodek.Desktop"
  #define Executable "Holodek.exe"
  #define Output "Holodek-Setup-x64"
#endif

[Setup]
AppId={#Identifier}{param:VerifyInstallId|}
AppName={#Product}
AppVersion=1.1.1
AppPublisher=Holodek
DefaultDirName={localappdata}\Programs\{#Product}
DefaultGroupName={#Product}
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
UsePreviousLanguage=no
OutputBaseFilename={#Output}
Compression=lzma2/fast
LZMADictionarySize=131072
SolidCompression=yes
WizardStyle=modern
UninstallDisplayIcon={app}\{#Executable}
CloseApplications=yes
CloseApplicationsFilter={#Executable}
RestartApplications=no

[Files]
Source: "{#Payload}\*"; DestDir: "{app}"; Excludes: "\Holodek.exe,\resources\game\models\piper\*.onnx,\resources\game\node_modules\onnxruntime-node\bin\napi-v6\darwin\*,\resources\game\node_modules\onnxruntime-node\bin\napi-v6\linux\*,\resources\game\node_modules\onnxruntime-node\bin\napi-v6\win32\arm64\*"; Flags: ignoreversion recursesubdirs createallsubdirs
; Keep each original voice next to its duration export in the solid archive to share the model weights.
Source: "{#Payload}\resources\game\models\piper\en_US-ljspeech-high.onnx"; DestDir: "{app}\resources\game\models\piper"; Flags: ignoreversion solidbreak
Source: "{#Payload}\resources\game\models\piper\en_US-ljspeech-high-dur.onnx"; DestDir: "{app}\resources\game\models\piper"; Flags: ignoreversion
Source: "{#Payload}\resources\game\models\piper\en_US-ryan-high.onnx"; DestDir: "{app}\resources\game\models\piper"; Flags: ignoreversion solidbreak
Source: "{#Payload}\resources\game\models\piper\en_US-ryan-high-dur.onnx"; DestDir: "{app}\resources\game\models\piper"; Flags: ignoreversion
Source: "{#Payload}\Holodek.exe"; DestDir: "{app}"; DestName: "{#Executable}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\{#Product}"; Filename: "{app}\{#Executable}"; AppUserModelID: "{#Identifier}"
#ifndef Utilities
Name: "{autoprograms}\Holodek Game Utilities"; Filename: "{app}\Holodek.exe"; Parameters: "--utilities"; AppUserModelID: "Holodek.Desktop.Utilities"
#endif

[Run]
Filename: "{app}\{#Executable}"; Description: "Launch {#Product}"; Flags: nowait postinstall skipifsilent
