#!/bin/sh
# Start BRouter immediately. The sync sidecar owns all tile downloads.
set -eu
mkdir -p segments
# Best-effort group-writable permissions (UID/GID 1000 matches the non-root sync sidecar)
chmod 0775 segments 2>/dev/null || true

# 64 requests at once and a time limit, see routing/serve.ps1; 20 s instead of 8, because a NAS is slower
exec java -Xmx1g -DusePOSTRequests=true -DmaxRunningTime="$MAX_SECONDS" -DmemoryClass=64 \
    -cp brouter.jar btools.server.RouteServer segments profiles profiles 17777 64
