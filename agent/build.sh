#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT_DIR="${SCRIPT_DIR}/dist"
mkdir -p "${OUT_DIR}"

TARGETS=(
  "linux/amd64"
  "linux/arm64"
  "windows/amd64"
)

cd "${SCRIPT_DIR}"

for target in "${TARGETS[@]}"; do
  GOOS="${target%/*}"
  GOARCH="${target#*/}"
  EXT=""
  if [ "${GOOS}" = "windows" ]; then
    EXT=".exe"
  fi
  OUT_FILE="${OUT_DIR}/focusguide-agent-${GOOS}-${GOARCH}${EXT}"
  echo "Building ${OUT_FILE}..."
  CGO_ENABLED=0 GOOS="${GOOS}" GOARCH="${GOARCH}" \
    go build -trimpath -ldflags="-s -w" -o "${OUT_FILE}" .
done

echo "Done! Artifacts in ${OUT_DIR}:"
ls -lh "${OUT_DIR}"
