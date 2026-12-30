# Dumps the Iris database into C:\ProgramData\Iris\backups (pg_dump custom
# format), keeps the newest 14 and copies the new one to the second location
# chosen in the installer. Run nightly by the IrisBackup scheduled task.

param([string]$Prefix = "iris")

. "$PSScriptRoot\common.ps1"
$LogFile   = Join-Path $DataDir "logs\backup.log"
$BackupDir = Join-Path $DataDir "backups"
$Keep      = 14

try {
    $settings = Read-IrisEnv
    Use-IrisDatabase $settings
    $name   = "$Prefix-$(Get-Date -Format 'yyyyMMdd-HHmmss').dump"
    $target = Join-Path $BackupDir $name
    Invoke-Native "$PgBin\pg_dump.exe" @("--format=custom", "--file=$target", "iris")
    # Reading the table of contents back catches a truncated file.
    & "$PgBin\pg_restore.exe" --list $target | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "$name cannot be read back" }
    Log "Wrote $name ($([math]::Round((Get-Item $target).Length / 1KB)) KB)"

    Get-ChildItem -Path $BackupDir -Filter "$Prefix-*.dump" | Sort-Object LastWriteTime -Descending |
        Select-Object -Skip $Keep | Remove-Item -Force

    $mirror = $settings["IRIS_BACKUP_MIRROR"]
    if ($mirror) {
        Copy-Item -Path $target -Destination $mirror -Force
        Log "Copied $name to $mirror"
    } elseif ($Prefix -eq "iris") {
        Log "WARNING: no second backup location is set; this copy is on the same machine as the database"
    }
}
catch {
    Log "Backup FAILED: $_"
    exit 1
}
