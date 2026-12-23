#!/usr/bin/env bash
set -euo pipefail

# Build multi-arch (linux/amd64 + linux/arm64) Docker image for Windows, macOS (Intel & Apple Silicon), and Linux/NAS.
# Usage:
#   ./scripts/docker-build-multiarch.sh ghcr.io/hayupushrank/whatsapp-photo-downloader:0.1.0-beta.1 --push
#   ./scripts/docker-build-multiarch.sh ghcr.io/hayupushrank/whatsapp-photo-downloader:latest

IMAGE_TAG="${1:-ghcr.io/hayupushrank/whatsapp-photo-downloader:latest}"
PUSH_FLAG="${2:-}"
BUILDER_NAME="wa-foto-multiarch"

if ! docker buildx inspect "${BUILDER_NAME}" >/dev/null 2>&1; then
  docker buildx create --name "${BUILDER_NAME}" --driver docker-container --use
else
  docker buildx use "${BUILDER_NAME}"
fi

docker buildx inspect --bootstrap >/dev/null

if [[ "${PUSH_FLAG}" == "--push" ]]; then
  echo "Building and pushing multi-arch image: ${IMAGE_TAG} (linux/amd64, linux/arm64)..."
  docker buildx build \
    --platform linux/amd64,linux/arm64 \
    -t "${IMAGE_TAG}" \
    --push \
    .
else
  echo "Building local native image: ${IMAGE_TAG} (pass --push with a registry tag to publish amd64+arm64)..."
  docker buildx build \
    -t "${IMAGE_TAG}" \
    --load \
    .
fi
