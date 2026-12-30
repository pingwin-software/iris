# Native Windows installers: design

Status: approved in conversation (2026-12-29), decision D-032.

- **Why:** Grafika Čobanović moves from Hetzner to its own, recently bought
  Windows Server at the end of a shift. Installing must be a wizard, not a
  Docker or Linux job, and shop PCs must open Iris without typing addresses.
- **Goals:** one server installer (services that survive a restart with nobody
  signed in), one client installer tied to a server and an organization, an
  exact copy of the hosted data, nightly backups to a second place.
- **Non-goals:** automatic updates, code signing, https, offline clients. The
  organization preset is a convenience, not an access restriction.
- **Approaches:**
  1. *Native services + browser shortcut* (chosen): fewest moving parts on site.
  2. *Docker Desktop / Hyper-V VM*: exist already, but need a signed-in user or
     a second operating system; the VM stays as the fallback.
  3. *Electron client*: works, but every PC then needs updating. A real PWA
     cannot be installed over plain http.
- **Database:** PostgreSQL 16, not SQLite: the hosted database is PostgreSQL and
  there is no tool for the reverse conversion.
- **Safety:** a dump loads into a separate database and is swapped in only when
  it succeeds; updates copy the database first; uninstalling keeps the data.
- **Proof:** CI installs both on Windows Server 2022 and rehearses the move with
  a dump made by the Linux image.
