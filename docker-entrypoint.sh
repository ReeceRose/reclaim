#!/bin/sh
# Drops from root to a uid/gid matching the host's media library ownership
# (PUID/PGID), so the container can write to bind-mounted /movies and /tv
# without the operator having to chown their whole library to a fixed uid.
#
# The ids are used as numbers and need no matching account in the image.
set -e

PUID="${PUID:-1000}"
PGID="${PGID:-1000}"

for id in "$PUID" "$PGID"; do
    case "$id" in
        '' | *[!0-9]*)
            echo "PUID and PGID must be numeric ids (got PUID='$PUID' PGID='$PGID')" >&2
            exit 1
            ;;
    esac
done

mkdir -p /data
chown -R "$PUID:$PGID" /data

exec su-exec "$PUID:$PGID" /reclaim
