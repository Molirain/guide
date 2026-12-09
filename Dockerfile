# Stage 1: Build Vite + React 19 frontend on native builder architecture (fast multi-arch builds)
FROM --platform=$BUILDPLATFORM node:22-alpine AS web-builder
WORKDIR /src/web

COPY web/package.json web/package-lock.json* ./
RUN npm ci --no-audit --no-fund

COPY web/ ./
RUN npm run build

# Stage 2: Embed frontend & cross-compile CGO-free static Go binary
FROM --platform=$BUILDPLATFORM golang:1.23-alpine AS server-builder
ARG TARGETOS=linux
ARG TARGETARCH=amd64
WORKDIR /src/server

COPY server/go.mod server/go.sum ./
RUN go mod download

COPY server/ ./
RUN rm -rf ./webembed/dist && mkdir -p ./webembed/dist
COPY --from=web-builder /src/web/dist/ ./webembed/dist/

RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} \
    go build -trimpath -ldflags="-s -w" -o /out/focusguide ./cmd/server

# Stage 3: Ultra-slim runtime image
FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata su-exec \
    && adduser -D -u 10001 focusguide

WORKDIR /app
COPY --from=server-builder /out/focusguide /app/focusguide
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh \
    && chmod +x /usr/local/bin/docker-entrypoint.sh \
    && mkdir -p /app/data && chown -R focusguide:focusguide /app

ENV HOST=0.0.0.0 \
    PORT=8080 \
    DATA_DIR=/app/data \
    GIN_MODE=release \
    PUID=10001 \
    PGID=10001

EXPOSE 8080
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD wget -qO- http://127.0.0.1:8080/api/v1/health || exit 1

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
