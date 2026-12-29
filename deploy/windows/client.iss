; IrisKlijent-Setup.exe: a desktop and Start menu shortcut that opens Iris in
; its own Edge (or Chrome) window, tied to one server and one organization.
; Nothing of the app is installed here, so clients never need updating.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif

[Setup]
AppId={{B7C1B0B5-2D0F-4D0C-8C6B-0E8B8E2A5F42}
AppName=Iris
AppVersion={#AppVersion}
AppPublisher=Pingwin Software
DefaultDirName={autopf}\Iris klijent
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableWelcomePage=yes
; No administrator needed: installs for the signed-in user (/ALLUSERS for all).
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=commandline
MinVersion=10.0
WizardStyle=modern
SetupIconFile=iris.ico
UninstallDisplayIcon={app}\iris.ico
OutputDir=out
OutputBaseFilename=IrisKlijent-Setup

#include "messages.isi"

[Files]
Source: "iris.ico"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autodesktop}\Iris"; Filename: "{code:BrowserPath}"; Parameters: "--app={code:StartUrl}"; IconFilename: "{app}\iris.ico"
Name: "{autoprograms}\Iris"; Filename: "{code:BrowserPath}"; Parameters: "--app={code:StartUrl}"; IconFilename: "{app}\iris.ico"

[Run]
Filename: "{code:BrowserPath}"; Parameters: "--app={code:StartUrl}"; Description: "Otvori Iris"; Flags: postinstall nowait skipifsilent

[Code]
var
  ServerPage: TInputQueryWizardPage;

function BrowserPath(Param: String): String;
begin
  if RegQueryStringValue(HKLM, 'SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe', '', Result) and FileExists(Result) then
    Exit;
  if RegQueryStringValue(HKLM, 'SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe', '', Result) and FileExists(Result) then
    Exit;
  Result := '';
end;

{ Accepts "server", "192.168.1.10:8080" or a pasted "http://server/". }
function ServerAddress: String;
begin
  Result := Lowercase(Trim(ServerPage.Values[0]));
  if Pos('http://', Result) = 1 then
    Delete(Result, 1, 7);
  if Pos('/', Result) > 0 then
    Result := Copy(Result, 1, Pos('/', Result) - 1);
end;

function Organization: String;
begin
  Result := Lowercase(Trim(ServerPage.Values[1]));
end;

function StartUrl(Param: String): String;
begin
  Result := 'http://' + ServerAddress + '/login/' + Organization;
end;

{ HTTP status of a GET, or 0 when the server cannot be reached. }
function HttpStatus(Url: String): Integer;
var
  Request: Variant;
begin
  Result := 0;
  try
    Request := CreateOleObject('WinHttp.WinHttpRequest.5.1');
    Request.SetTimeouts(4000, 4000, 4000, 4000);
    Request.Open('GET', Url, False);
    Request.Send('');
    Result := Request.Status;
  except
    Log('GET ' + Url + ': ' + GetExceptionMessage);
  end;
end;

function InitializeSetup: Boolean;
begin
  Result := BrowserPath('') <> '';
  if not Result then
    SuppressibleMsgBox('Na ovom računaru nema ni Edge ni Chrome. Instalirajte jedan od njih, pa pokrenite instalaciju ponovo.', mbCriticalError, MB_OK, IDOK);
end;

procedure InitializeWizard;
begin
  ServerPage := CreateInputQueryPage(wpWelcome, 'Veza sa serverom', 'Na koji server i organizaciju se povezuje ovaj računar?', '');
  ServerPage.Add('Adresa servera (ime ili IP, na primer 192.168.1.10):', False);
  ServerPage.Add('Oznaka organizacije:', False);
  ServerPage.Values[0] := ExpandConstant('{param:SERVER|' + GetPreviousData('Server', '') + '}');
  ServerPage.Values[1] := ExpandConstant('{param:ORG|' + GetPreviousData('Org', 'grafika-cobanovic') + '}');
end;

procedure RegisterPreviousData(PreviousDataKey: Integer);
begin
  SetPreviousData(PreviousDataKey, 'Server', ServerAddress);
  SetPreviousData(PreviousDataKey, 'Org', Organization);
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Status: Integer;
  Problem: String;
begin
  Result := True;
  if CurPageID <> ServerPage.ID then
    Exit;
  if (ServerAddress = '') or (Organization = '') then begin
    SuppressibleMsgBox('Upišite adresu servera i oznaku organizacije.', mbError, MB_OK, IDOK);
    Result := False;
    Exit;
  end;
  Problem := '';
  if HttpStatus('http://' + ServerAddress + '/api/healthz') <> 200 then
    Problem := 'Iris ne odgovara na adresi http://' + ServerAddress + '.'
  else begin
    Status := HttpStatus('http://' + ServerAddress + '/api/public/organizations/' + Organization);
    if Status <> 200 then
      Problem := 'Server radi, ali na njemu nema organizacije „' + Organization + '”.';
  end;
  if Problem <> '' then
    Result := SuppressibleMsgBox(Problem + #13#10#13#10 + 'Želite li ipak da nastavite?', mbConfirmation, MB_YESNO, IDYES) = IDYES;
end;
