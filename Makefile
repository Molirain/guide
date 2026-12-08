.PHONY: all build web embed server agent test clean dev-server dev-web docker

APP_NAME ?= focusguide
BIN_DIR  ?= bin
EXT      := $(if $(filter Windows_NT,$(OS)),.exe,)

all: build

## One-click single binary build: web -> server/webembed/dist -> bin/focusguide
build: embed
	@mkdir -p $(BIN_DIR)
	cd server && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o ../$(BIN_DIR)/$(APP_NAME)$(EXT) ./cmd/server
	@echo "Built single binary: $(BIN_DIR)/$(APP_NAME)$(EXT)"

## Build frontend and copy output into server/webembed/dist for go:embed
embed:
	cd web && npm ci --no-audit --no-fund || npm install
	cd web && npm run build:embed

## Build frontend only to web/dist
web:
	cd web && npm run build

## Build backend binary only (with whatever is currently in server/webembed/dist)
server:
	@mkdir -p $(BIN_DIR)
	cd server && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o ../$(BIN_DIR)/$(APP_NAME)$(EXT) ./cmd/server

## Cross-compile lightweight telemetry agent for linux/amd64, linux/arm64, windows/amd64
agent:
	bash agent/build.sh

## Run backend unit tests and frontend typecheck
test:
	cd server && go vet ./... && go test -v ./...
	cd web && npm run typecheck

## Local development helpers
dev-server:
	cd server && ENABLE_MOCK_NODES=true go run ./cmd/server

dev-web:
	cd web && npm run dev

## Build Docker image
docker:
	docker build -t focusguide:latest .

clean:
	rm -rf $(BIN_DIR) web/dist agent/dist
