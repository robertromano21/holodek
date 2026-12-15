#ifndef Payload
  #error Payload is required
#endif

[Setup]
AppId=Holodek.Desktop
AppName=Holodek
AppVersion=1.0.0
AppPublisher=Holodek
DefaultDirName={localappdata}\Programs\Holodek
DefaultGroupName=Holodek
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
OutputBaseFilename=Holodek-Setup-x64
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
UninstallDisplayIcon={app}\Holodek.exe
CloseApplications=yes
CloseApplicationsFilter=Holodek.exe
RestartApplications=no

[Files]
Source: "{#Payload}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\Holodek"; Filename: "{app}\Holodek.exe"; AppUserModelID: "Holodek.Desktop"

[Run]
Filename: "{app}\Holodek.exe"; Description: "Launch Holodek"; Flags: nowait postinstall skipifsilent
