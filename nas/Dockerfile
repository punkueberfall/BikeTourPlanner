# Built by nas/docker-compose.yml, with the root of the repository as context.
FROM node:22-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS build
WORKDIR /src
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY web .
RUN npm run build

FROM nginx:1.28-alpine@sha256:a8b39bd9cf0f83869a2162827a0caf6137ddf759d50a171451b335cecc87d236 AS web
COPY nas/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/dist /usr/share/nginx/html

FROM node:22-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS sync
WORKDIR /app
COPY nas/sync.mjs nas/tiles.mjs nas/closures.mjs ./
RUN mkdir -p /data /app/segments && chown node:node /data /app/segments && chmod 0775 /app/segments
USER node
EXPOSE 8790
CMD ["node", "sync.mjs"]

FROM alpine:3.21@sha256:bc21487101ae47172509130ee1092cc273a831968d64b617776d1f69c81e42ab AS brouter
WORKDIR /brouter
RUN wget -q https://github.com/abrensch/brouter/releases/download/v1.7.11/brouter-1.7.11.zip \
    && echo "d90c0849020d93bec4e0c194f5904b65b768db7a1af72cac3390d9cde7b2693e  brouter-1.7.11.zip" | sha256sum -c \
    && unzip -q brouter-1.7.11.zip

FROM eclipse-temurin:25-jre-jammy@sha256:61902da0fe68cdaaf5f17c467b2caefad3fe5c82c8de7bc5a994b6d3cb32c9d0 AS routing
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
