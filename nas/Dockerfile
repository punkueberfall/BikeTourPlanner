# Built by nas/docker-compose.yml, with the root of the repository as context.
FROM node:26-slim AS build
WORKDIR /src
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY web .
RUN npm run build

FROM nginx:stable-alpine AS web
COPY nas/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/dist /usr/share/nginx/html

FROM node:26-slim AS sync
WORKDIR /app
COPY nas/sync.mjs nas/tiles.mjs nas/closures.mjs ./
RUN mkdir -p /data /app/segments && chown node:node /data /app/segments
USER node
EXPOSE 8790
CMD ["node", "sync.mjs"]

FROM alpine:3 AS brouter
WORKDIR /brouter
RUN wget -q https://github.com/abrensch/brouter/releases/download/v1.7.11/brouter-1.7.11.zip \
    && echo "d90c0849020d93bec4e0c194f5904b65b768db7a1af72cac3390d9cde7b2693e  brouter-1.7.11.zip" | sha256sum -c \
    && unzip -q brouter-1.7.11.zip

FROM eclipse-temurin:21-jre-jammy AS routing
WORKDIR /app
COPY --from=brouter /brouter/brouter-1.7.11/brouter-1.7.11-all.jar brouter.jar
# the tag list belongs to the BRouter version and has to lie next to the profile
COPY --from=brouter /brouter/brouter-1.7.11/profiles2/lookups.dat profiles/
COPY routing/profiles/ride.brf profiles/
COPY nas/routing.sh .
CMD ["sh", "routing.sh"]
