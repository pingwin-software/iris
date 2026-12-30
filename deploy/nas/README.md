# Iris on a NAS with Docker (Asustor)

For a shop with no Windows Server but a NAS that runs Docker. Written for and
tried on an Asustor AS6704T (ADM, x86-64, 4 GB RAM), first used at Grafika
Čobanović. ADM has no `bash` and can rewrite its crontab, so the scripts are
plain `sh` and the nightly backup is a container.

## What runs

`docker-compose.yml` from the parent folder plus `docker-compose.override.yml`
here: PostgreSQL, API, web on port 80, `backup` (02:15 every night, 14 kept) and
`updater`. Everything lives in `/volume1/iris`: `.env` (database password,
version), `pgdata`, `backups`, `updates`. ADM administrators can read that
folder whatever its permissions say, so the ADM password protects Iris as well.

## Install

Requirements: Docker Engine from App Central, port 80 free, SSH switched on for
the time of the work, the NAS's address reserved in the router.

1. Copy `deploy/docker-compose.yml` and everything in this folder into one
   folder on the NAS, for example `iris-setup` in the administrator's home
   (`scp -O`, ADM has no newer protocol switched on by default).
2. On the NAS: `sudo sh iris-setup/install.sh 2.34.0`
3. Change the default Backoffice password at `http://<nas>/backoffice` at once.
4. To load data (a `pg_dump` of the hosted system, or a backup):
   `sudo sh iris-setup/restore.sh <file.dump>`

Copy `/volume1/iris/backups` to another device too: the backups are on the same
disks as the database.

## Updates by the customer (D-033)

1. You approve a released version: GitHub, Actions, **Offer a version to
   on-premises installs**, with the version. It moves the `:stable` tag.
2. Within 6 hours administrators see it in Settings, "Verzija Irisa", with
   the "Ažuriraj" button.
3. The updater downloads it, stops Iris, copies the database
   (`backups/pre-update-*.dump`, 5 kept), starts the new version and checks that
   it answers. If it does not, the old version and the database copy come back.
   An update cut short by a power failure is finished or undone afterwards.

The first version with the button is the one that introduced it. An older
install moves up once by hand: copy the files again and run
`sudo sh install.sh <version>`.

**Limits.** Only a version that fails to start is rolled back; one that runs but
misbehaves is not, so try it before approving. Changes to the updater, the
compose files or PostgreSQL itself need `install.sh` run again. The updater
holds the Docker socket (root on the NAS): it publishes no ports, and Iris can
only ask it for the version already offered.

`docker compose logs updater` in `/volume1/iris` shows what it did.
`test-update.sh` rehearses all of this with real containers.
