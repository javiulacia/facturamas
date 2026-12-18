#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
  echo "Se necesita Docker con Docker Compose." >&2
  exit 1
fi

docker compose config --quiet
# Older containers stored logos in the writable layer. Do not lose that
# directory on recreation. The upgrade procedure is in README.md.
if docker container inspect facturamas-backend >/dev/null 2>&1; then
  mounts="$(docker inspect --format '{{range .Mounts}}{{println .Destination}}{{end}}' facturamas-backend)"
  if ! grep -Fxq /root/storage/logos <<<"$mounts"; then
    echo "La instalación anterior no usa un volumen de logotipos. Sigue la migración de Docker en README.md antes de actualizar." >&2
    exit 1
  fi
fi
exec docker compose up --build
