; IrisServer-Setup.exe: the whole system on one Windows Server, no Docker.
; Built by .github/workflows/windows-installers.yml from the "stage" folder.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif

[Setup]
AppId={{6E0E9C1B-6B52-4E0B-9C38-5C1F0A7D3B11}
AppName=Iris server
AppVersion={#AppVersion}
AppPublisher=Pingwin Software
DefaultDirName={autopf}\Iris
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableWelcomePage=no
DefaultGroupName=Iris server
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
; Windows Server 2019 / Windows 10 1809, the oldest PostgreSQL 16 supports.
MinVersion=10.0.17763
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
SetupIconFile=iris.ico
UninstallDisplayIcon={app}\iris.ico
OutputDir=out
OutputBaseFilename=IrisServer-Setup
SetupLogging=yes
CloseApplications=no

#include "messages.isi"

[InstallDelete]
; Old hashed web chunks would otherwise pile up with every update.
Type: filesandordirs; Name: "{app}\web"

[Files]
Source: "stage\vc_redist.x64.exe"; DestDir: "{tmp}"; Flags: deleteafterinstall
Source: "stage\iris-server.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "stage\irisctl.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "stage\web\*"; DestDir: "{app}\web"; Flags: ignoreversion recursesubdirs
Source: "stage\pgsql\*"; DestDir: "{app}\pgsql"; Flags: ignoreversion recursesubdirs
Source: "*.ps1"; DestDir: "{app}\scripts"; Flags: ignoreversion; Excludes: "test-install.ps1"
Source: "iris.ico"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\Učitaj podatke iz kopije"; Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\restore.ps1"""; IconFilename: "{app}\iris.ico"
Name: "{group}\Kopije i zapisi"; Filename: "{commonappdata}\Iris"

[UninstallRun]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\uninstall.ps1"""; Flags: runhidden; RunOnceId: "IrisServices"

[Code]
var
  OptionsPage: TInputQueryWizardPage;
  SetupFailed: Boolean;

function RunPowerShell(Arguments: String): Integer;
begin
  if not Exec('powershell.exe', '-NoProfile -ExecutionPolicy Bypass ' + Arguments, '', SW_HIDE, ewWaitUntilTerminated, Result) then
    Result := -1;
end;

function AlreadyInstalled: Boolean;
begin
  Result := FileExists(ExpandConstant('{commonappdata}\Iris\iris.env'));
end;

procedure InitializeWizard;
begin
  OptionsPage := CreateInputQueryPage(wpWelcome, 'Podešavanja servera',
    'Na kom portu Iris radi i gde se čuva druga kopija baze?',
    'Kopija baze se pravi svake noći u 02:15. Upišite folder na drugom disku ili računaru, da kopija preživi kvar ovog servera.');
  OptionsPage.Add('Port (80, osim ako ga već koristi drugi program):', False);
  OptionsPage.Add('Folder za drugu kopiju baze (može i kasnije):', False);
  OptionsPage.Values[0] := ExpandConstant('{param:PORT|' + GetPreviousData('Port', '80') + '}');
  OptionsPage.Values[1] := ExpandConstant('{param:MIRROR|' + GetPreviousData('Mirror', '') + '}');
end;

procedure RegisterPreviousData(PreviousDataKey: Integer);
begin
  SetPreviousData(PreviousDataKey, 'Port', Trim(OptionsPage.Values[0]));
  SetPreviousData(PreviousDataKey, 'Mirror', Trim(OptionsPage.Values[1]));
end;

function MirrorDir: String;
begin
  Result := RemoveBackslashUnlessRoot(Trim(OptionsPage.Values[1]));
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Port: Integer;
begin
  Result := True;
  if CurPageID <> OptionsPage.ID then
    Exit;
  Port := StrToIntDef(Trim(OptionsPage.Values[0]), 0);
  if (Port < 1) or (Port > 65535) then begin
    MsgBox('Port mora biti broj od 1 do 65535.', mbError, MB_OK);
    Result := False;
    Exit;
  end;
  if (MirrorDir <> '') and not DirExists(MirrorDir) then begin
    MsgBox('Folder za drugu kopiju ne postoji ili nije dostupan:' + #13#10 + MirrorDir, mbError, MB_OK);
    Result := False;
    Exit;
  end;
  if not AlreadyInstalled then
    if RunPowerShell(Format('-Command "if (Get-NetTCPConnection -LocalPort %d -State Listen -ErrorAction SilentlyContinue) { exit 3 }"', [Port])) = 3 then begin
      MsgBox(Format('Port %d već koristi drugi program (na portu 80 je to najčešće IIS). Oslobodite ga ili upišite drugi, na primer 8080.', [Port]), mbError, MB_OK);
      Result := False;
    end;
end;

{ Updating: copy the database first, then stop the services so their files can
  be replaced. }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
  Backup: String;
begin
  Result := '';
  Backup := ExpandConstant('{app}\scripts\backup.ps1');
  if AlreadyInstalled and FileExists(Backup) then begin
    if RunPowerShell('-File "' + Backup + '" -Prefix pre-update') <> 0 then begin
      Result := 'Kopija baze pre ažuriranja nije uspela, pa ništa nije menjano. Pogledajte C:\ProgramData\Iris\logs\backup.log.';
      Exit;
    end;
  end;
  Exec('net.exe', 'stop IrisServer', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Exec('net.exe', 'stop IrisPostgres', '', SW_HIDE, ewWaitUntilTerminated, Code);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Code: Integer;
  Arguments: String;
begin
  if CurStep <> ssPostInstall then
    Exit;
  WizardForm.StatusLabel.Caption := 'Podešavanje baze i servisa. Ovo može da potraje minut-dva...';
  { 0 = installed, 1638 = a newer one is present, 3010 = restart suggested. }
  if not Exec(ExpandConstant('{tmp}\vc_redist.x64.exe'), '/install /quiet /norestart', '', SW_HIDE, ewWaitUntilTerminated, Code) then
    Code := -1;
  Log(Format('vc_redist exit code %d', [Code]));

  Arguments := '-File "' + ExpandConstant('{app}\scripts\setup.ps1') + '" -Port ' + Trim(OptionsPage.Values[0]);
  if MirrorDir <> '' then
    Arguments := Arguments + ' -MirrorDir "' + MirrorDir + '"';
  if RunPowerShell(Arguments) <> 0 then begin
    SetupFailed := True;
    SuppressibleMsgBox('Podešavanje nije uspelo. Razlog je na kraju fajla C:\ProgramData\Iris\setup.log. Kad ga otklonite, pokrenite instalaciju ponovo; podaci ostaju sačuvani.', mbCriticalError, MB_OK, IDOK);
  end;
end;

procedure CurPageChanged(CurPageID: Integer);
var
  Address: String;
begin
  if CurPageID <> wpFinished then
    Exit;
  if SetupFailed then begin
    WizardForm.FinishedHeadingLabel.Caption := 'Instalacija nije uspela';
    WizardForm.FinishedLabel.Caption := 'Razlog je na kraju fajla C:\ProgramData\Iris\setup.log.';
    Exit;
  end;
  Address := 'http://' + Lowercase(GetComputerNameString);
  if Trim(OptionsPage.Values[0]) <> '80' then
    Address := Address + ':' + Trim(OptionsPage.Values[0]);
  WizardForm.FinishedLabel.Caption := 'Iris radi na adresi ' + Address + #13#10#13#10 +
    'Podaci se učitavaju iz Start menija: Iris server > Učitaj podatke iz kopije.' + #13#10#13#10 +
    'Instalacija za ostale računare: ' + Address + '/IrisKlijent-Setup.exe';
end;

function GetCustomSetupExitCode: Integer;
begin
  Result := 0;
  if SetupFailed then
    Result := 1;
end;
