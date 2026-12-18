# node:22-alpine, pinned by manifest-list digest. Current 22-alpine is Alpine 3.25.1.
# Bump deliberately. https://hub.docker.com/_/node/tags?name=22-alpine
FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci --ignore-scripts

COPY tsconfig.json tsup.config.ts ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# Same digest as the runtime image. Produces nothing when the distro already
# ships busybox >= 1.38.0-r13, and otherwise rebuilds that floor from the
# vendored Alpine aport (aarch64 v3.25 still publishes 1.38.0-r9).
FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS busybox-floor

COPY docker/ensure-busybox-floor.sh /usr/local/sbin/ensure-busybox-floor
COPY docker/alpine-busybox /src/busybox
RUN chmod 755 /usr/local/sbin/ensure-busybox-floor \
  && /usr/local/sbin/ensure-busybox-floor

FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS production

COPY --from=busybox-floor /out/ /tmp/busybox-floor/

# Pull distro updates, then install the rebuilt busybox packages when the
# aports rebuild ran. Fail the image build if either package is still below
# 1.38.0-r13. `apk info -v <pkg>` prints metadata; the version check uses
# `apk list --installed`.
RUN apk upgrade --no-cache \
  && apk upgrade --no-cache busybox busybox-binsh \
  && if ls /tmp/busybox-floor/busybox-[0-9]*.apk >/dev/null 2>&1; then \
       for key in /tmp/busybox-floor/*.rsa.pub; do \
         cp "$key" /etc/apk/keys/; \
       done; \
       apk add --no-cache /tmp/busybox-floor/busybox-[0-9]*.apk /tmp/busybox-floor/busybox-binsh-*.apk; \
       for key in /tmp/busybox-floor/*.rsa.pub; do \
         rm -f "/etc/apk/keys/$(basename "$key")"; \
       done; \
     fi \
  && bb=$(apk list --installed busybox | awk '{ sub(/^busybox-/, "", $1); print $1; exit }') \
  && binsh=$(apk list --installed busybox-binsh | awk '{ sub(/^busybox-binsh-/, "", $1); print $1; exit }') \
  && echo "runtime busybox=${bb} busybox-binsh=${binsh}" \
  && for ver in "$bb" "$binsh"; do \
       cmp=$(apk version -t "$ver" 1.38.0-r13); \
       if [ "$cmp" != "=" ] && [ "$cmp" != ">" ]; then \
         echo "busybox package ${ver} is below 1.38.0-r13" >&2; \
         exit 1; \
       fi; \
     done \
  && rm -rf /tmp/busybox-floor \
  && addgroup -g 1001 -S lighthouse \
  && adduser -S lighthouse -u 1001 -G lighthouse

WORKDIR /app

COPY --from=builder --chown=lighthouse:lighthouse /app/package.json ./
COPY --from=builder --chown=lighthouse:lighthouse /app/dist ./dist
COPY --from=builder --chown=lighthouse:lighthouse /app/node_modules ./node_modules

# npm/npx are not needed at runtime and carry their own CVE surface.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

USER lighthouse

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:8080/health || exit 1

# 0.0.0.0 is safe only because startup refuses to listen without a real
# CONDUIT_S2S_SECRET, which is supplied at runtime by the platform and never
# baked into the image. AUTH_MODE=gateway never falls back to env credentials;
# a short-lived Graph token arrives per request on X-M365-Lighthouse-Access-Token.
ENV NODE_ENV=production \
    LOG_LEVEL=info \
    MCP_TRANSPORT=http \
    MCP_HTTP_PORT=8080 \
    MCP_HTTP_HOST=0.0.0.0 \
    AUTH_MODE=gateway \
    M365_LIGHTHOUSE_TOOL_TIERS=read,admin

CMD ["node", "dist/http.js"]

ARG VERSION="unknown"
ARG COMMIT_SHA="unknown"
ARG BUILD_DATE="unknown"

LABEL io.modelcontextprotocol.server.name="io.github.WYRE-AI/m365-lighthouse-mcp"
LABEL maintainer="engineering@wyre.ai"
LABEL version="${VERSION}"
LABEL description="Microsoft 365 Lighthouse MCP Server - read-only Graph beta managedTenants"
LABEL org.opencontainers.image.title="m365-lighthouse-mcp"
LABEL org.opencontainers.image.description="Read-only Model Context Protocol server for Microsoft 365 Lighthouse managedTenants (Graph beta)"
LABEL org.opencontainers.image.version="${VERSION}"
LABEL org.opencontainers.image.created="${BUILD_DATE}"
LABEL org.opencontainers.image.revision="${COMMIT_SHA}"
LABEL org.opencontainers.image.source="https://github.com/WYRE-AI/m365-lighthouse-mcp"
LABEL org.opencontainers.image.documentation="https://github.com/WYRE-AI/m365-lighthouse-mcp/blob/main/README.md"
LABEL org.opencontainers.image.url="https://github.com/WYRE-AI/m365-lighthouse-mcp/pkgs/container/m365-lighthouse-mcp"
LABEL org.opencontainers.image.vendor="Wyre Technology"
LABEL org.opencontainers.image.licenses="Apache-2.0"
