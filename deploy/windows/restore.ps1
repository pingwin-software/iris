# Loads a pg_dump (custom format) into Iris, REPLACING all data: the move from
# the hosted server, or one of the nightly backups. The dump is first loaded
# into a separate database and only swapped in when that succeeds, so a bad
# file leaves the running system as it was.

param(
    # Asked for in a file dialog when omitted.
    [string]$DumpFile = "",
    [switch]$Yes
)

. "$PSScriptRoot\common.ps1"

# Opened from the Start menu it runs without administrator rights; ask for them.
$identity = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $identity.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    if ($DumpFile) { Write-Host "Pokrenite kao administrator."; exit 1 }
    Start-Process powershell.exe -Verb RunAs -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
    exit
}

$LogFile = Join-Path $DataDir "logs\restore.log"
$failed = $false

function Invoke-Sql($sql) { Invoke-Native "$PgBin\psql.exe" @("-d", "postgres", "-v", "ON_ERROR_STOP=1", "-qc", $sql) }

try {
    if (-not $DumpFile) {
        Add-Type -AssemblyName System.Windows.Forms
        $dialog = New-Object System.Windows.Forms.OpenFileDialog
        $dialog.Title = "Izaberite kopiju baze (.dump)"
        $dialog.Filter = "Kopija Iris baze (*.dump)|*.dump|Svi fajlovi (*.*)|*.*"
        if ($dialog.ShowDialog() -ne "OK") { Write-Host "Otkazano."; exit 1 }
        $DumpFile = $dialog.FileName
    }
    $DumpFile = (Resolve-Path $DumpFile).Path
    if (-not $Yes) {
        Write-Host "Ovo zamenjuje SVE podatke u Irisu sadržajem fajla:`n  $DumpFile`n"
        if ((Read-Host "Upišite VRATI za nastavak") -ne "VRATI") { Write-Host "Otkazano."; exit 1 }
    }

    $settings = Read-IrisEnv
    Use-IrisDatabase $settings
    Log "Restore of $DumpFile started (SHA-256 $((Get-FileHash -Algorithm SHA256 $DumpFile).Hash))"

    Invoke-Sql "drop database if exists iris_incoming"
    Invoke-Sql "create database iris_incoming"
    Invoke-Native "$PgBin\pg_restore.exe" @("-d", "iris_incoming", "--no-owner", "--exit-on-error", $DumpFile)
    Log "The dump loaded cleanly"

    Stop-IfRunning $ServerService
    & "$PSScriptRoot\backup.ps1" -Prefix "pre-restore"
    if ($LASTEXITCODE -ne 0) { throw "the safety copy of the current database failed; see backup.log" }

    Invoke-Sql "drop database if exists iris_previous"
    Invoke-Sql "alter database iris rename to iris_previous"
    try { Invoke-Sql "alter database iris_incoming rename to iris" }
    catch { Invoke-Sql "alter database iris_previous rename to iris"; throw }

    Start-Service $ServerService
    Wait-IrisHealthy $settings["IRIS_PORT"]
    Invoke-Sql "drop database iris_previous"

    Log "Restore complete. Rows now in the database:"
    Invoke-Native "$PgBin\psql.exe" @("-d", "iris", "-c",
        "select (select count(*) from tenants) tenants, (select count(*) from users) users, (select count(*) from customers) customers, (select count(*) from work_orders) work_orders, (select count(*) from catalog_items) catalog_items")
}
catch {
    $failed = $true
    Log "Restore FAILED: $_"
    if ((Test-Service $ServerService) -and (Get-Service $ServerService).Status -eq "Stopped") {
        Start-Service $ServerService -ErrorAction SilentlyContinue
    }
}
if (-not $Yes) { Read-Host "Pritisnite Enter za kraj" | Out-Null }
if ($failed) { exit 1 }
