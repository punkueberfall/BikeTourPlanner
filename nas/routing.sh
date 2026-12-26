#!/bin/sh
# Starts BRouter and loads the map tiles in $TILES that are not there yet.
set -eu
mkdir -p segments
# Best-effort group-writable permissions (UID/GID 1000 matches the non-root sync sidecar)
chmod 0775 segments 2>/dev/null || true

# BRouter finds new tiles while it runs, so nobody has to wait for all of them
(
    for tile in $TILES; do
        file=segments/$tile.rd5
        [ ! -e "$file" ] || continue
        echo "Lade Karte $tile ..."
        if curl -fsS --retry 3 -o "$file.part" "https://brouter.de/brouter/segments4/$tile.rd5"; then
            mv "$file.part" "$file"
        else
            rm -f "$file.part"
            echo "Karte $tile konnte nicht geladen werden. Beim naechsten Start wird es wieder versucht."
        fi
    done
    echo "Karten: $(ls segments | grep -c 'rd5$') Kacheln bereit"
) &

# 64 requests at once and a time limit, see routing/serve.ps1; 20 s instead of 8, because a NAS is slower
exec java -Xmx1g -DusePOSTRequests=true -DmaxRunningTime="$MAX_SECONDS" -DmemoryClass=64 \
    -cp brouter.jar btools.server.RouteServer segments profiles profiles 17777 64
