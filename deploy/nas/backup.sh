#!/bin/sh
# Runs inside the "backup" container. "loop": every night at 02:15.
# "now [prefix]": one dump straight away.
set -eu
KEEP=14

dump() {
  name="$1-$(date +%Y%m%d-%H%M%S).dump"
  part="/backups/.$name.partial"
  if pg_dump --format=custom > "$part" && [ -s "$part" ]; then
    mv "$part" "/backups/$name"
    echo "$(date -Is) wrote $name ($(du -k "/backups/$name" | cut -f1) KB)"
  else
    rm -f "$part"
    echo "$(date -Is) BACKUP FAILED"
    return 1
  fi
  if [ "$1" = iris ]; then
    ls -1t /backups/iris-*.dump | tail -n +$((KEEP + 1)) | while read -r old; do rm -f "$old"; done
  fi
}

umask 077
case "${1:-}" in
  now) dump "${2:-iris}" ;;
  loop)
    while :; do
      next=$(date -d "today 02:15" +%s)
      [ "$next" -gt "$(date +%s)" ] || next=$(date -d "tomorrow 02:15" +%s)
      sleep $((next - $(date +%s)))
      dump iris || true
    done ;;
  *) echo "usage: backup.sh loop | now [prefix]"; exit 2 ;;
esac
