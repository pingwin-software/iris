# End-to-end check of the two installers on a clean Windows machine (CI only;
# it installs Iris and replaces its data). -DumpFile is a pg_dump of a database
# holding the "demo" organization, made on Linux like the real move.

param(
    [Parameter(Mandatory = $true)][string]$DumpFile,
    [Parameter(Mandatory = $true)][string]$AdminPassword,
    [Parameter(Mandatory = $true)][int]$ExpectedOrders,
    [int]$Port = 8090
)

$ErrorActionPreference = "Stop"
$out     = Join-Path $PSScriptRoot "out"
$scripts = "$env:ProgramFiles\Iris\scripts"
$mirror  = "C:\iris-mirror"
$base    = "http://127.0.0.1:$Port"
New-Item -ItemType Directory -Force $mirror | Out-Null

function Check($name, [bool]$ok) {
    if (-not $ok) { throw "FAILED: $name" }
    Write-Host "ok: $name"
}

function Install-Server {
    $process = Start-Process -Wait -PassThru "$out\IrisServer-Setup.exe" `
        "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /PORT=$Port /MIRROR=$mirror /LOG=C:\iris-installer.log"
    Check "server installer exit code $($process.ExitCode)" ($process.ExitCode -eq 0)
}

function Invoke-Script($name, $arguments = "") {
    $process = Start-Process -Wait -PassThru -NoNewWindow powershell.exe "-NoProfile -ExecutionPolicy Bypass -File `"$scripts\$name`" $arguments"
    return $process.ExitCode
}

function Connect-Iris {
    $body = @{ orgSlug = "demo"; username = "admin"; password = $AdminPassword } | ConvertTo-Json
    Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$base/api/auth/login" -ContentType "application/json" -Body $body -SessionVariable session | Out-Null
    return $session
}

function Get-Orders($session) {
    return Invoke-RestMethod -Uri "$base/api/work-orders?limit=1000" -WebSession $session
}

Install-Server
Check "Iris service runs" ((Get-Service IrisServer).Status -eq "Running")
Check "service account is the virtual one" ((Get-CimInstance Win32_Service -Filter "Name='IrisServer'").StartName -eq "NT SERVICE\IrisServer")
Check "web app is served" ((Invoke-WebRequest -UseBasicParsing "$base/login/demo").Content -match "<div id=.root")
$chunk = [regex]::Match((Invoke-WebRequest -UseBasicParsing "$base/").Content, '/assets/[^"]+\.js').Value
Check "scripts have a JavaScript type" ((Invoke-WebRequest -UseBasicParsing "$base$chunk").Headers["Content-Type"] -like "text/javascript*")
Check "client installer can be downloaded" ((Invoke-WebRequest -UseBasicParsing "$base/IrisKlijent-Setup.exe").RawContentLength -gt 100KB)
$acl = (Get-Acl "$env:ProgramData\Iris\iris.env").Access.IdentityReference.Value -join ";"
Check "ordinary users cannot read the configuration ($acl)" ($acl -notmatch "BUILTIN\\Users|Everyone")

$garbage = "C:\garbage.dump"; Set-Content $garbage "not a dump"
Check "a broken dump is refused" ((Invoke-Script "restore.ps1" "-Yes -DumpFile $garbage") -ne 0)
Check "Iris still runs after it" ((Invoke-WebRequest -UseBasicParsing "$base/api/healthz").StatusCode -eq 200)

Check "the Linux dump restores" ((Invoke-Script "restore.ps1" "-Yes -DumpFile `"$DumpFile`"") -eq 0)
$session = Connect-Iris
$orders = Get-Orders $session
$total = if ($null -ne $orders.total) { $orders.total } else { @($orders.items).Count }
Check "all $ExpectedOrders work orders are there (got $total)" ($total -eq $ExpectedOrders)

$pdf = "C:\order.pdf"
$id = @($orders.items)[0].id
Invoke-WebRequest -UseBasicParsing -Uri "$base/api/work-orders/$id/report" -WebSession $session -OutFile $pdf
Check "PDF prints from the service ($((Get-Item $pdf).Length) bytes)" ([Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($pdf), 0, 5) -eq "%PDF-")

Start-ScheduledTask IrisBackup
for ($i = 0; $i -lt 60 -and -not (Get-ChildItem $mirror -Filter "iris-*.dump"); $i++) { Start-Sleep 1 }
Check "the nightly task writes a backup to both places" ((Get-ChildItem $mirror -Filter "iris-*.dump") -and (Get-ChildItem "$env:ProgramData\Iris\backups" -Filter "iris-*.dump"))

Install-Server
Check "installing over it keeps the data" ((Get-Orders (Connect-Iris)).items.Count -gt 0)
Check "and copies the database first" ([bool](Get-ChildItem "$env:ProgramData\Iris\backups" -Filter "pre-update-*.dump"))

$process = Start-Process -Wait -PassThru "$out\IrisKlijent-Setup.exe" "/VERYSILENT /SUPPRESSMSGBOXES /SERVER=http://127.0.0.1:$Port/ /ORG=demo"
Check "client installer exit code $($process.ExitCode)" ($process.ExitCode -eq 0)
$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath("Desktop")) "Iris.lnk"))
Check "shortcut opens the organization ($($shortcut.TargetPath) $($shortcut.Arguments))" ($shortcut.Arguments -eq "--app=$base/login/demo" -and (Test-Path $shortcut.TargetPath))

Start-Process -Wait "$env:ProgramFiles\Iris\unins000.exe" "/VERYSILENT /SUPPRESSMSGBOXES"
Check "uninstall removes the services" (-not (Get-Service IrisServer, IrisPostgres -ErrorAction SilentlyContinue))
Check "uninstall keeps the database" (Test-Path "$env:ProgramData\Iris\pgdata\PG_VERSION")
Install-Server
Check "reinstalling finds the old data" ((Get-Orders (Connect-Iris)).items.Count -gt 0)
Write-Host "All checks passed."
