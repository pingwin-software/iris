# Shared helpers for the native Windows install. Dot-sourced by the others.

$ErrorActionPreference = "Stop"

$AppDir  = Split-Path -Parent $PSScriptRoot
$DataDir = Join-Path $env:ProgramData "Iris"
$EnvFile = Join-Path $DataDir "iris.env"
$PgBin   = Join-Path $AppDir "pgsql\bin"
$PgData  = Join-Path $DataDir "pgdata"

$ServerService   = "IrisServer"
$PostgresService = "IrisPostgres"
$BackupTask      = "IrisBackup"
# Not 5432, so a PostgreSQL of another program can live on the same server.
$PgPort = 5433

function Log($message) {
    $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $message"
    Write-Host $line
    Add-Content -Path $LogFile -Value $line -Encoding UTF8
}

# Runs a program, logs what it prints and throws when it fails. stderr is
# folded in with "Continue", because Windows PowerShell otherwise turns the
# first stderr line of a healthy program into a terminating error.
function Invoke-Native([string]$Exe, [string[]]$Arguments) {
    $previous = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try { & $Exe @Arguments 2>&1 | ForEach-Object { Log "  $_" } }
    finally { $ErrorActionPreference = $previous }
    if ($LASTEXITCODE -ne 0) { throw "$(Split-Path -Leaf $Exe) exited with code $LASTEXITCODE" }
}

function Read-IrisEnv {
    $values = @{}
    foreach ($line in [IO.File]::ReadAllLines($EnvFile)) {
        if ($line -match '^\s*([^#=\s]+)\s*=(.*)$') { $values[$Matches[1]] = $Matches[2].Trim() }
    }
    return $values
}

# Points the PostgreSQL tools at the Iris database through their environment
# variables, so the password never shows on a command line.
function Use-IrisDatabase($settings) {
    $env:PGHOST     = "127.0.0.1"
    $env:PGPORT     = "$PgPort"
    $env:PGUSER     = "iris"
    $env:PGPASSWORD = $settings["IRIS_PG_PASSWORD"]
    $env:PGCLIENTENCODING = "UTF8"
}

function Test-Service($name) { [bool](Get-Service -Name $name -ErrorAction SilentlyContinue) }

function Stop-IfRunning($name) {
    if ((Test-Service $name) -and (Get-Service $name).Status -ne "Stopped") {
        Log "Stopping $name"
        Stop-Service -Name $name -Force
        (Get-Service $name).WaitForStatus("Stopped", [TimeSpan]::FromSeconds(60))
    }
}

function Wait-IrisHealthy($port) {
    for ($i = 0; $i -lt 60; $i++) {
        try {
            $response = Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 -Uri "http://127.0.0.1:$port/api/healthz"
            if ($response.StatusCode -eq 200) { return }
        } catch { }
        Start-Sleep -Seconds 1
    }
    throw "Iris does not answer on port $port; see $DataDir\logs\iris.log"
}
