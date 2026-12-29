# Iris on Windows Server, native installers

Two installers, no Docker and no virtual machine:

| File | Where | What it does |
| --- | --- | --- |
| `IrisServer-Setup.exe` | the Windows Server (2019 or newer) | PostgreSQL 16 and Iris (API + web app) as two Windows services, firewall rule, nightly backup |
| `IrisKlijent-Setup.exe` | every shop PC | an "Iris" shortcut that opens the app in its own Edge/Chrome window, tied to the server and organization |

The other on-premises options are Docker Desktop ([../README.md](../README.md))
and a Hyper-V VM ([../VM.md](../VM.md), also the choice for Server 2016 and
older).

**Get the installers:** GitHub → Actions → **Windows installers** → Run
workflow on `main` → artifact `iris-windows`. A run that is green has installed
them on a Windows Server 2022 machine, moved a Linux PostgreSQL dump over,
signed in, printed a PDF, backed up, updated and uninstalled. They are not
code-signed, so SmartScreen warns: *More info → Run anyway*.

## Moving Grafika Čobanović from Hetzner

### The day before

1. Ask for the Windows version (`winver`; 2019 or newer), free disk space
   (10 GB) and an administrator sign-in on the server.
2. Rehearse on any Windows 10/11 or Server machine that is **not** theirs:
   install, load a real dump, sign in, print. That copy holds real customer
   data: uninstall afterwards and delete `C:\ProgramData\Iris`.
3. Put both installers and the Ubuntu ISO (fallback, `VM.md`) on a USB stick.

### 1. Install the server (no downtime, any time during the shift)

Run `IrisServer-Setup.exe`. It asks for the port (80 unless IIS or another
program has it) and a folder for the second copy of the database: another disk
or a share. Backups run as the server's SYSTEM account, so a share must accept
the server's *computer* account; if theirs does not, use a second or USB disk.

Reserve the server's IP address in the router. Load the data the same day: until
then the database is new and its Backoffice has the default first password.

### 2. Client PCs (also no downtime)

Open `http://<server>/IrisKlijent-Setup.exe` in the browser and run it. Enter
the server's name or IP; the organization is already `grafika-cobanovic`. Until
the data is loaded it warns that the organization does not exist: continue.

### 3. The move (end of shift, about 15 minutes)

1. Do "Before the window" in [../README.md](../README.md#before-the-window)
   from its second point on: freeze merges and disable the Hetzner deploy. The
   installers must not be older than the version Hetzner runs.
2. Stop Hetzner and make `iris-cutover.dump` exactly as in
   [step 1 there](../README.md#1-stop-hetzner-and-dump-the-outage-starts-here).
   Note the SHA-256 and the row counts (the query is in its step 4).
3. Copy the dump to the Windows server.
4. Start menu → **Iris server → Učitaj podatke iz kopije**, choose the file,
   type `VRATI`. It prints the SHA-256 and the same row counts: compare both.
   A dump that does not load changes nothing.

### 4. Check before leaving

- From a shop PC: sign in, open an old order, print it, create a test order.
- Restart the server and, **without signing in to it**, open Iris from a PC.
- Task Scheduler → `IrisBackup` → Run; the file is in both folders.
- `/backoffice`: sign in, then suspend and delete organizations that do not
  belong there (`demo`). The dump holds every organization on Hetzner.

Leave Hetzner stopped but intact for 2 to 4 weeks; the way back is under
"Afterwards" in [../README.md](../README.md#6-afterwards).

## Afterwards

- **Update:** run a newer `IrisServer-Setup.exe` over the old one. It copies the
  database first (`pre-update-*.dump`) and keeps everything. There is no
  automatic update. Shop PCs need nothing.
- **Everything lives in** `C:\ProgramData\Iris`: `pgdata` (database),
  `backups`, `logs\iris.log`, `setup.log`, `iris.env` (configuration with the
  database password). Uninstalling keeps the folder, and a new install picks it
  up. Only administrators can open it.
- **Services:** `IrisServer` and `IrisPostgres` (127.0.0.1:5433 only).
- **Changing the port or the backup folder:** run the installer again.
- **PDF printing** uses Edge or Chrome installed on the server.

## Limits of plain http on the LAN

Browsers allow installing a PWA and "copy" buttons only over https (or on
`localhost`), which is why clients get a shortcut instead of a PWA. Customer
tracking links work only inside the shop's network.

## How it is built

`.github/workflows/windows-installers.yml` builds the web app with
`VITE_IRIS_API_BASE_URL=/api` and the server, packages them with `server.iss` /
`client.iss` (Inno Setup), and runs `test-install.ps1`. The server binary is the
ordinary `iris-api/cmd/server`: `-env <file>` reads the configuration,
`IRIS_LOG_FILE` logs to a rotating file, and `IRIS_WEB_DIR` + `IRIS_API_PREFIX`
make it serve the web app and `/api` itself, as nginx does elsewhere. The
`.ps1`, `.iss` and `.isi` files must keep their UTF-8 BOM.
