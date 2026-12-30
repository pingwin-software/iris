# Removes the services, firewall rule and backup task. The database, its
# backups and the configuration stay in C:\ProgramData\Iris, and a later
# install picks them up again.

. "$PSScriptRoot\common.ps1"
$LogFile = Join-Path $DataDir "setup.log"

try {
    Unregister-ScheduledTask -TaskName $BackupTask -Confirm:$false -ErrorAction SilentlyContinue
    Get-NetFirewallRule -Name "IrisHTTP" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    foreach ($name in $ServerService, $PostgresService) {
        if (Test-Service $name) {
            Stop-IfRunning $name
            Invoke-Native sc.exe @("delete", $name)
        }
    }
    Log "Iris services removed; data kept in $DataDir"
}
catch {
    Log "Uninstall FAILED: $_"
    exit 1
}
