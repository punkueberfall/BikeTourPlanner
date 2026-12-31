# Built by nas/docker-compose.yml, with the root of the repository as context.
FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS build
WORKDIR /src
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY web .
RUN npm run build

FROM nginx:1.31-alpine@sha256:25a0ee122bb000ec1286aa01f6dd34c8e01fb1a2c730e723398c513093cdc2c8 AS web
COPY nas/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/dist /usr/share/nginx/html
RUN mkdir /guest && sed 's/<head>/<head><meta name="bike-guest" content="1">/' /usr/share/nginx/html/index.html > /guest/index.html

FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS sync
WORKDIR /app
COPY web/src/lib/tourContract.ts /web/src/lib/tourContract.ts
COPY nas/guests.mjs nas/sync.mjs nas/tiles.mjs nas/closures.mjs ./
RUN mkdir -p /data /app/segments && chown node:node /data /app/segments && chmod 0775 /app/segments
USER node
EXPOSE 8790
CMD ["node", "sync.mjs"]

FROM alpine:3.25@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e AS brouter
WORKDIR /brouter
RUN wget -q https://github.com/abrensch/brouter/releases/download/v1.7.11/brouter-1.7.11.zip \
    && echo "d90c0849020d93bec4e0c194f5904b65b768db7a1af72cac3390d9cde7b2693e  brouter-1.7.11.zip" | sha256sum -c \
    && unzip -q brouter-1.7.11.zip

FROM eclipse-temurin:25-jre-jammy@sha256:61902da0fe68cdaaf5f17c467b2caefad3fe5c82c8de7bc5a994b6d3cb32c9d0 AS routing
# for the health check; the Java 25 image no longer has it
RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=brouter /brouter/brouter-1.7.11/brouter-1.7.11-all.jar brouter.jar
# the tag list belongs to the BRouter version and has to lie next to the profile
COPY --from=brouter /brouter/brouter-1.7.11/profiles2/lookups.dat profiles/
COPY routing/profiles/ride.brf profiles/
COPY nas/routing.sh .
# Run BRouter as UID/GID 1000 (matching the non-root `node` user in `sync`) so the shared tiles volume needs no 0777
RUN groupadd -g 1000 -f brouter \
    && (id -u 1000 >/dev/null 2>&1 || useradd -u 1000 -g 1000 -m -s /bin/sh brouter) \
    && mkdir -p /app/segments \
    && chown -R 1000:1000 /app \
    && chmod 0775 /app/segments
USER 1000:1000
CMD ["sh", "routing.sh"]
