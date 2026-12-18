; Launch Monitor for Windows: the app, Node.js and a small tray program in one installer.
; Built by scripts/build-installer.ts, which stages the files and passes the defines below:
;   ISCC /DAppVersion=1.2.3 /DVersionInfo=1.2.3.0 /DStageDir=<stage> /DOutputDir=<output> installer\launch-monitor.iss
;
; It installs for the current user and needs no administrator. On a first install it asks where
; to keep the launch data, which providers to follow, and (optionally) the Gmail account to send
; alerts from, and writes %LOCALAPPDATA%\Launch Monitor\config.json and .env. An update keeps
; them. Uninstalling never deletes the settings or the data.
;
; Without questions:  launch-monitor-setup-1.2.3.exe /SILENT /DATADIR="D:\Launches"

#ifndef AppVersion
  #define AppVersion "0.0.0-development"
#endif
#ifndef VersionInfo
  #define VersionInfo "0.0.0.0"
#endif
#ifndef StageDir
  #define StageDir "output\stage"
#endif
#ifndef OutputDir
  #define OutputDir "output"
#endif

[Setup]
AppId={{5B7E2D41-9C3A-4F6B-8E1D-2A7C4F9B3E60}
AppName=Launch Monitor
AppVersion={#AppVersion}
AppVerName=Launch Monitor {#AppVersion}
AppPublisher=Launch Monitor contributors
AppPublisherURL=https://github.com/carldavis352/LaunchMonitor
DefaultDirName={autopf}\Launch Monitor
DisableDirPage=no
DisableProgramGroupPage=yes
OutputDir={#OutputDir}
OutputBaseFilename=launch-monitor-setup-{#AppVersion}
Compression=lzma2/max
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
WizardStyle=modern
LicenseFile={#StageDir}\app\LICENSE
SetupIconFile=launch-monitor.ico
VersionInfoVersion={#VersionInfo}
UninstallDisplayName=Launch Monitor
UninstallDisplayIcon={app}\LaunchMonitor.exe
SetupLogging=yes

[Tasks]
Name: "startup"; Description: "Start Launch Monitor when I sign in, so alerts keep coming (it waits in the notification area)"
Name: "desktop"; Description: "Put a shortcut on the desktop"; Flags: unchecked

[InstallDelete]
; What an older version left behind: replaced whole, so no stale file is ever loaded.
Type: filesandordirs; Name: "{app}\app"
Type: filesandordirs; Name: "{app}\node"

[Files]
Source: "{#StageDir}\node\*"; DestDir: "{app}\node"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "{#StageDir}\app\*"; DestDir: "{app}\app"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "{#StageDir}\LaunchMonitor.exe"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\Launch Monitor"; Filename: "{app}\LaunchMonitor.exe"
Name: "{autodesktop}\Launch Monitor"; Filename: "{app}\LaunchMonitor.exe"; Tasks: desktop

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "Launch Monitor"; ValueData: """{app}\LaunchMonitor.exe"" --background"; Tasks: startup; Flags: uninsdeletevalue
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: none; ValueName: "Launch Monitor"; Tasks: not startup; Flags: deletevalue

[Run]
Filename: "{app}\LaunchMonitor.exe"; Description: "Open Launch Monitor"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{app}\LaunchMonitor.exe"; Parameters: "--quit"; Flags: runhidden waituntilterminated; RunOnceId: "QuitLaunchMonitor"

[UninstallDelete]
; Only the server's log. Never the settings, the email password file or the launch data.
Type: files; Name: "{localappdata}\Launch Monitor\server.log"

[Code]
var
  DataPage: TInputDirWizardPage;
  ProvidersPage: TInputOptionWizardPage;
  EmailPage: TInputQueryWizardPage;

const
  ProviderCount = 6;

function SettingsDir: String;
begin
  Result := ExpandConstant('{localappdata}\Launch Monitor');
end;

function ConfigPath: String;
begin
  Result := SettingsDir + '\config.json';
end;

function EnvPath: String;
begin
  Result := SettingsDir + '\.env';
end;

{ An update: the settings were written before, and stay as they are. }
function HasConfig: Boolean;
begin
  Result := FileExists(ConfigPath);
end;

function HasEnv: Boolean;
begin
  Result := FileExists(EnvPath);
end;

{ The terms the server matches against Launch Library's provider and agency names. }
function ProviderTerm(I: Integer): String;
begin
  case I of
    0: Result := 'SpaceX';
    1: Result := 'Blue Origin';
    2: Result := 'NASA';
    3: Result := 'Rocket Lab';
    4: Result := 'United Launch Alliance';
    5: Result := 'Arianespace';
  end;
end;

procedure InitializeWizard;
var
  I: Integer;
begin
  DataPage := CreateInputDirPage(wpSelectDir, 'Where should launch data be kept?',
    'Launch history, alert records, and the briefings and notes you or an AI agent write.',
    'To keep it on your other computers too, choose a folder inside OneDrive, Dropbox or Google Drive. ' +
    'It is kept when Launch Monitor is updated or uninstalled.' + #13#10#13#10 +
    'To choose another folder, click Browse.', False, 'Launch Monitor');
  DataPage.Add('');
  DataPage.Values[0] := ExpandConstant('{param:DATADIR|{localappdata}\Launch Monitor\data}');

  ProvidersPage := CreateInputOptionPage(DataPage.ID, 'Which launches should it follow?',
    'Launches by these providers (and missions of these agencies) are shown and alerted.',
    'You can change this later in config.json ("providers").', False, False);
  for I := 0 to ProviderCount - 1 do
    ProvidersPage.Add(ProviderTerm(I));
  ProvidersPage.Values[0] := True;
  ProvidersPage.Values[1] := True;
  ProvidersPage.Values[2] := True;

  EmailPage := CreateInputQueryPage(ProvidersPage.ID, 'Email alerts (optional)',
    'Get an email a day and an hour before each launch, and when a new launch is scheduled.',
    'Alerts are sent from a Gmail account with an app password (not your normal password): ' +
    'create one at myaccount.google.com/apppasswords (2-Step Verification must be on). ' +
    'Leave these empty to skip alerts; you can add them later in the .env file in ' + SettingsDir + '.');
  EmailPage.Add('Gmail address to send from:', False);
  EmailPage.Add('Gmail app password:', True);
  EmailPage.Add('Send alerts to (an email address):', False);
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := ((PageID = DataPage.ID) or (PageID = ProvidersPage.ID)) and HasConfig;
  if (PageID = EmailPage.ID) and HasEnv then
    Result := True;
end;

{ Why a folder can't be used, or nothing. }
function DataFolderProblem(Folder: String): String;
var
  App: String;
begin
  Result := '';
  Folder := AddBackslash(Lowercase(Folder));
  App := AddBackslash(Lowercase(WizardDirValue));
  if (Length(Folder) < 5) or not ((Copy(Folder, 2, 2) = ':\') or (Copy(Folder, 1, 2) = '\\')) or (Pos('"', Folder) > 0) then
    Result := 'Choose a folder with a full path, like D:\Launches, and not a whole drive.'
  else if Pos(App, Folder) = 1 then
    Result := 'Choose a folder outside the program''s own folder: that one is replaced with each update.';
end;

function Clean(S: String): String;
begin
  Result := Trim(S);
end;

{ A value for the .env file: one line, no quotes (it is written in single quotes). }
function EmailProblem: String;
var
  I: Integer;
  V: String;
  Filled: Integer;
begin
  Result := '';
  Filled := 0;
  for I := 0 to 2 do
  begin
    V := Clean(EmailPage.Values[I]);
    if V <> '' then Filled := Filled + 1;
    if (Pos('''', V) > 0) or (Pos('"', V) > 0) or (Pos(#10, V) > 0) or (Pos(#13, V) > 0) then
      Result := 'Quotes and line breaks are not allowed here.';
  end;
  if (Result = '') and (Filled > 0) and (Filled < 3) then
    Result := 'Fill in all three to turn on email alerts, or leave all three empty to skip them.';
  if (Result = '') and (Filled = 3) and ((Pos('@', EmailPage.Values[0]) = 0) or (Pos('@', EmailPage.Values[2]) = 0)) then
    Result := 'Enter email addresses like you@example.com.';
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Problem: String;
  I, Chosen: Integer;
begin
  Result := True;
  Problem := '';
  if CurPageID = DataPage.ID then
    Problem := DataFolderProblem(Trim(DataPage.Values[0]));
  if CurPageID = ProvidersPage.ID then
  begin
    Chosen := 0;
    for I := 0 to ProviderCount - 1 do
      if ProvidersPage.Values[I] then Chosen := Chosen + 1;
    if Chosen = 0 then Problem := 'Choose at least one provider.';
  end;
  if CurPageID = EmailPage.ID then
    Problem := EmailProblem;
  if Problem <> '' then
  begin
    SuppressibleMsgBox(Problem, mbError, MB_OK, IDOK);
    Result := False;
  end;
end;

function UpdateReadyMemo(Space, NewLine, MemoUserInfoInfo, MemoDirInfo, MemoTypeInfo, MemoComponentsInfo, MemoGroupInfo, MemoTasksInfo: String): String;
begin
  Result := MemoDirInfo;
  if not HasConfig then
    Result := Result + NewLine + NewLine + 'Launch data folder:' + NewLine + Space + Trim(DataPage.Values[0]);
  if not HasEnv then
  begin
    if Clean(EmailPage.Values[0]) <> '' then
      Result := Result + NewLine + NewLine + 'Email alerts:' + NewLine + Space + 'to ' + Clean(EmailPage.Values[2])
    else
      Result := Result + NewLine + NewLine + 'Email alerts:' + NewLine + Space + 'off (add them later in .env)';
  end;
  if MemoTasksInfo <> '' then
    Result := Result + NewLine + NewLine + MemoTasksInfo;
end;

{ A running copy is asked to quit before its files are replaced. }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
begin
  Result := '';
  if not HasConfig then
    Result := DataFolderProblem(Trim(DataPage.Values[0]));
  if (Result = '') and not HasEnv then
    Result := EmailProblem;
  if (Result = '') and FileExists(ExpandConstant('{app}\LaunchMonitor.exe')) then
    if not Exec(ExpandConstant('{app}\LaunchMonitor.exe'), '--quit', '', SW_HIDE, ewWaitUntilTerminated, Code) or (Code <> 0) then
      Result := 'Launch Monitor is still running. Quit it from its icon in the notification area, then try again.';
end;

function JsonString(S: String): String;
begin
  Result := S;
  StringChangeEx(Result, '\', '\\', True);
  StringChangeEx(Result, '"', '\"', True);
  Result := '"' + Result + '"';
end;

procedure WriteConfig;
var
  Folder, Providers: String;
  I: Integer;
begin
  Folder := RemoveBackslashUnlessRoot(Trim(DataPage.Values[0]));
  ForceDirectories(Folder);
  Providers := '';
  for I := 0 to ProviderCount - 1 do
    if ProvidersPage.Values[I] then
    begin
      if Providers <> '' then Providers := Providers + ', ';
      Providers := Providers + JsonString(ProviderTerm(I));
    end;
  if not SaveStringToFile(ConfigPath,
    '{' + #10 +
    '  "dataDir": ' + JsonString(Folder) + ',' + #10 +
    '  "port": 8790,' + #10 +
    '  "bind": ["127.0.0.1"],' + #10 +
    '  "providers": [' + Providers + '],' + #10 +
    '  "notifications": {' + #10 +
    '    "enabled": true,' + #10 +
    '    "leadTimesHours": [24, 1],' + #10 +
    '    "alertOnNew": true,' + #10 +
    '    "alertOnDateSet": true,' + #10 +
    '    "checkIntervalMinutes": 15,' + #10 +
    '    "appBaseUrl": "http://127.0.0.1:8790"' + #10 +
    '  }' + #10 +
    '}' + #10, False) then
    SuppressibleMsgBox('The settings could not be written to ' + ConfigPath + '.', mbError, MB_OK, IDOK);
end;

procedure WriteEnv;
var
  Password: String;
begin
  { Google shows app passwords in groups of four; the spaces are not part of it. }
  Password := Clean(EmailPage.Values[1]);
  StringChangeEx(Password, ' ', '', True);
  if not SaveStringToFile(EnvPath,
    '# Email alerts for Launch Monitor (see .env.example in the app folder). Keep this file private.' + #10 +
    'GMAIL_USER=''' + Clean(EmailPage.Values[0]) + '''' + #10 +
    'GMAIL_APP_PASSWORD=''' + Password + '''' + #10 +
    'ALERT_TO_EMAIL=''' + Clean(EmailPage.Values[2]) + '''' + #10, False) then
    SuppressibleMsgBox('The email settings could not be written to ' + EnvPath + '.', mbError, MB_OK, IDOK);
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep <> ssPostInstall then exit;
  ForceDirectories(SettingsDir);
  if not HasConfig then
    WriteConfig;
  if not HasEnv then
    WriteEnv;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if (CurUninstallStep = usPostUninstall) and not UninstallSilent then
    MsgBox('Your settings and launch data were kept, in ' + SettingsDir + ' and the data folder you chose.', mbInformation, MB_OK);
end;
