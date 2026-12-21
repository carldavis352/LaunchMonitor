# Launch Monitor as a container. docs/docker.md explains how to run it.
#
#   docker build -t launch-monitor --build-arg VERSION=1.2.3 .
#
# The app is built once, on the machine doing the build (its output is plain JavaScript, the same
# for every platform), and the image for each platform gets that app and Node.js. The server's
# packages have no native code. Base images are pinned by digest.

FROM --platform=$BUILDPLATFORM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build
ARG VERSION=0.0.0-development
WORKDIR /src
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
COPY scripts/prepare.ts scripts/
RUN npm ci --no-audit --no-fund
COPY . .
# The same staging as the release archive: the built app, the production packages and the licences.
RUN npm run build \
  && npm run package -- "v${VERSION}" \
  && mkdir /out \
  && tar -xzf release-assets/launch-monitor-v*.tar.gz -C /out --strip-components=1 \
  && rm /out/start.sh

FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
ARG VERSION=0.0.0-development
LABEL org.opencontainers.image.title="Launch Monitor" \
      org.opencontainers.image.description="Rocket launch schedule, email and Home Assistant alerts, and mission briefings" \
      org.opencontainers.image.source="https://github.com/carldavis352/LaunchMonitor" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${VERSION}"
# Settings (config.json, .env) and, unless config.json says otherwise, the data folder are in
# /config. "container" makes the server listen on the container's own interfaces: which host
# address reaches it is chosen where the port is published (compose.yaml uses loopback).
ENV NODE_ENV=production \
    LAUNCH_MONITOR_HOME=/config \
    LAUNCH_MONITOR_BIND=container \
    LAUNCH_MONITOR_CONTAINER=1
WORKDIR /app
COPY --from=build /out/ ./
RUN mkdir /config && chown node:node /config
USER node
VOLUME /config
EXPOSE 8790
HEALTHCHECK --interval=1m --timeout=10s --start-period=30s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8790/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server/dist/server.js"]
