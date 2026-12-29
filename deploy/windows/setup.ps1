# Configures the native Windows install after the installer has copied the
# files: PostgreSQL cluster, configuration, the two services, firewall and the
# nightly backup. Safe to re-run: an existing database and password are kept.

param(
    [int]$Port = 80,
    # Folder on another disk or machine that receives a copy of every backup.
    [string]$MirrorDir = ""
)

. "$PSScriptRoot\common.ps1"
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
$LogFile = Join-Path $DataDir "setup.log"

function New-HexPassword {
    $bytes = New-Object byte[] 24
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    $random.GetBytes($bytes)
    $random.Dispose()
    return -join ($bytes | ForEach-Object { $_.ToString("x2") })
}

try {
    Log "Iris setup started (port $Port)"

    # Only administrators and the services may read the data folder: it holds
    # the database and its password. SIDs, because account names are localized.
    $admins = "*S-1-5-32-544"; $system = "*S-1-5-18"; $networkService = "*S-1-5-20"
    Invoke-Native icacls.exe @($DataDir, "/inheritance:r", "/grant:r", "${admins}:(OI)(CI)F", "${system}:(OI)(CI)F", "/Q")
    foreach ($name in "logs", "tmp", "backups") {
        New-Item -ItemType Directory -Force -Path (Join-Path $DataDir $name) | Out-Null
    }

    Stop-IfRunning $ServerService

    $listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($listener) {
        $owner = (Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue).ProcessName
        throw "Port $Port is already used by '$owner' (on port 80 usually IIS). Free it or run the installer again with another port."
    }

    # --- PostgreSQL ---------------------------------------------------------
    $password = $null
    if (Test-Path $EnvFile) { $password = (Read-IrisEnv)["IRIS_PG_PASSWORD"] }

    if (-not (Test-Path (Join-Path $PgData "PG_VERSION"))) {
        if (-not $password) { $password = New-HexPassword }
        Log "Creating the database cluster"
        New-Item -ItemType Directory -Force -Path $PgData | Out-Null
        # initdb drops its administrator rights, so the installing user needs
        # access of its own; the service runs as Network Service.
        $me = "*" + [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        Invoke-Native icacls.exe @($PgData, "/grant", "${me}:(OI)(CI)F", "${networkService}:(OI)(CI)F", "/Q")
        $passwordFile = Join-Path $PgData "..\pgpass.tmp"
        [IO.File]::WriteAllText($passwordFile, $password)
        Invoke-Native icacls.exe @($passwordFile, "/grant", "${me}:R", "/Q")
        try {
            # Same encoding and byte-order collation as the container installs.
            Invoke-Native "$PgBin\initdb.exe" @("-D", $PgData, "-U", "iris", "--encoding=UTF8", "--locale=C",
                "--auth=scram-sha-256", "--pwfile=$passwordFile")
        } finally { Remove-Item -Force $passwordFile }
        Add-Content -Path (Join-Path $PgData "postgresql.conf") -Encoding ascii -Value @(
            "", "# Iris: only this machine may connect.",
            "listen_addresses = '127.0.0.1'", "port = $PgPort",
            "logging_collector = on", "log_filename = 'postgresql-%a.log'",
            "log_truncate_on_rotation = on", "log_rotation_age = 1d")
    }
    if (-not $password) { throw "$EnvFile has no IRIS_PG_PASSWORD, but a database already exists in $PgData" }

    if (-not (Test-Service $PostgresService)) {
        Invoke-Native "$PgBin\pg_ctl.exe" @("register", "-N", $PostgresService, "-U", "NT AUTHORITY\NetworkService",
            "-D", $PgData, "-S", "auto", "-w")
    }
    Invoke-Native sc.exe @("failure", $PostgresService, "reset=", "86400", "actions=", "restart/5000/restart/15000/restart/60000")
    Start-Service $PostgresService
    Use-IrisDatabase @{ IRIS_PG_PASSWORD = $password }
    $ready = $false
    for ($i = 0; $i -lt 60 -and -not $ready; $i++) {
        & "$PgBin\pg_isready.exe" -q
        $ready = $LASTEXITCODE -eq 0
        if (-not $ready) { Start-Sleep -Seconds 1 }
    }
    if (-not $ready) { throw "PostgreSQL did not start; see $PgData\log" }
    $exists = & "$PgBin\psql.exe" -d postgres -Atc "select 1 from pg_database where datname = 'iris'"
    if ($LASTEXITCODE -ne 0) { throw "cannot sign in to PostgreSQL" }
    if ($exists -ne "1") { Invoke-Native "$PgBin\createdb.exe" @("iris") }

    # --- Configuration ------------------------------------------------------
    [IO.File]::WriteAllLines($EnvFile, [string[]]@(
        "# Written by the Iris installer; run it again to change the port or the backup folder."
        "IRIS_ENV=production"
        "IRIS_API_ADDR=:$Port"
        "IRIS_API_PREFIX=/api"
        "IRIS_WEB_DIR=$AppDir\web"
        "IRIS_LOG_FILE=$DataDir\logs\iris.log"
        "# The LAN uses plain http, where browsers drop Secure cookies."
        "IRIS_SECURE_COOKIES=false"
        "IRIS_PG_PASSWORD=$password"
        "DATABASE_URL=postgres://iris:$password@127.0.0.1:$PgPort/iris?sslmode=disable"
        "IRIS_PORT=$Port"
        "IRIS_BACKUP_MIRROR=$MirrorDir"
        "# The PDF browser keeps its temporary profile here."
        "TEMP=$DataDir\tmp"
        "TMP=$DataDir\tmp"
    ))

    # --- Iris service -------------------------------------------------------
    $binary = "`"$AppDir\iris-server.exe`" -env `"$EnvFile`""
    if (-not (Test-Service $ServerService)) {
        New-Service -Name $ServerService -DisplayName "Iris" -Description "Iris: radni nalozi (web aplikacija i API)" `
            -BinaryPathName $binary -StartupType Automatic -DependsOn $PostgresService | Out-Null
    }
    # A virtual account with no rights beyond the folders granted below.
    Invoke-Native sc.exe @("config", $ServerService, "obj=", "NT SERVICE\$ServerService")
    Invoke-Native sc.exe @("failure", $ServerService, "reset=", "86400", "actions=", "restart/5000/restart/15000/restart/60000")
    Invoke-Native sc.exe @("failureflag", $ServerService, "1")
    $account = "NT SERVICE\$ServerService"
    Invoke-Native icacls.exe @($DataDir, "/grant", "${account}:(RX)", "/Q")
    Invoke-Native icacls.exe @($EnvFile, "/grant", "${account}:(R)", "/Q")
    Invoke-Native icacls.exe @((Join-Path $DataDir "logs"), "/grant", "${account}:(OI)(CI)M", "/Q")
    Invoke-Native icacls.exe @((Join-Path $DataDir "tmp"), "/grant", "${account}:(OI)(CI)M", "/Q")

    # --- Firewall and nightly backup ----------------------------------------
    # Every profile, because a workgroup server often files its LAN under
    # "Public"; private address ranges only, so it is never open to the internet.
    Get-NetFirewallRule -Name "IrisHTTP" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    New-NetFirewallRule -Name "IrisHTTP" -DisplayName "Iris HTTP" -Direction Inbound -Protocol TCP -LocalPort $Port `
        -Action Allow -Profile Any -RemoteAddress LocalSubnet, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16 | Out-Null

    $action = New-ScheduledTaskAction -Execute "powershell.exe" `
        -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$PSScriptRoot\backup.ps1`""
    Register-ScheduledTask -TaskName $BackupTask -Force -Action $action `
        -Trigger (New-ScheduledTaskTrigger -Daily -At "02:15") `
        -Settings (New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 1)) `
        -Principal (New-ScheduledTaskPrincipal -UserId "S-1-5-18" -LogonType ServiceAccount -RunLevel Highest) | Out-Null

    Start-Service $ServerService
    Wait-IrisHealthy $Port
    Log "Iris is running at http://$($env:COMPUTERNAME):$Port/"
}
catch {
    Log "Setup FAILED: $_"
    exit 1
}
