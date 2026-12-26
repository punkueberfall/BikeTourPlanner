#!/bin/sh
# Puts BikeTourPlanner in place and starts it. Run on the NAS: sudo sh start.sh
# Run it again after copying a new version. The containers then show up in Portainer.
set -eu
PATH=$PATH:/usr/local/bin
[ "$(id -u)" = 0 ] || { echo "Bitte mit sudo starten: sudo sh $0"; exit 1; }

SOURCE=$(cd "$(dirname "$0")" && pwd)
export BIKETOUR_DIR="${BIKETOUR_DIR:-/volume1/docker/biketourplanner-brouter}"
export BIKETOUR_PORT="${BIKETOUR_PORT:-8788}"
if docker compose version >/dev/null 2>&1; then compose="docker compose"; else compose="docker-compose"; fi

if [ "$SOURCE" != "$BIKETOUR_DIR" ]; then
    if [ -e "$BIKETOUR_DIR" ] && [ ! -e "$BIKETOUR_DIR/routing/brouter.jar" ]; then
        echo "$BIKETOUR_DIR gibt es schon und gehoert nicht zu dieser Version von BikeTourPlanner. Abgebrochen."
        exit 1
    fi
    [ ! -e "$BIKETOUR_DIR/docker-compose.yml" ] || $compose -f "$BIKETOUR_DIR/docker-compose.yml" down
    echo "Kopiere nach $BIKETOUR_DIR ..."
    mkdir -p "$BIKETOUR_DIR"
    rm -rf "$BIKETOUR_DIR/web" "$BIKETOUR_DIR/routing"
    cp -R "$SOURCE/web" "$SOURCE/routing" "$SOURCE/nginx.conf" "$SOURCE/docker-compose.yml" "$SOURCE/start.sh" "$BIKETOUR_DIR/"
fi
# nginx reads the files as its own user
chmod -R a+rX "$BIKETOUR_DIR"

$compose -f "$BIKETOUR_DIR/docker-compose.yml" up -d

printf 'Warte auf den Routing-Server '
tries=0
# without a request BRouter answers 404, nginx without BRouter 502
until [ "$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$BIKETOUR_PORT/brouter")" = 404 ]; do
    tries=$((tries + 1))
    if [ $tries -ge 90 ]; then
        echo
        docker logs --tail 20 biketourplanner-brouter-routing
        echo "Der Routing-Server antwortet nicht. Die letzten Meldungen stehen oben."
        exit 1
    fi
    printf .
    sleep 1
done
echo " bereit"
echo "BikeTourPlanner: http://$(hostname):$BIKETOUR_PORT"
