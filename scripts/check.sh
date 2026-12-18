#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import desktop from './desktop/package.json' with { type: 'json' }
import frontend from './frontend/package.json' with { type: 'json' }
assert.equal(frontend.version, desktop.version, 'Las versiones de frontend y desktop deben coincidir.')
JS

(
  cd backend
  test -z "$(gofmt -l cmd internal)" || { gofmt -l cmd internal; exit 1; }
  go mod verify
  go vet ./...
  go test -count=1 -race ./...
)
(
  cd frontend
  npm run lint
  npm test -- --run
  npm run build
)
(
  cd desktop
  for module in main.mjs local-server.mjs preload.cjs mac/*.mjs mac/*.cjs scripts/*.mjs; do
    node --check "$module"
  done
  bash -n scripts/install-mac.sh
  npm run test:mac
)
bash -n start.sh
if command -v docker >/dev/null && docker compose version >/dev/null 2>&1; then
  docker compose config --quiet
fi
if [[ "${1:-}" == "--audit" ]]; then
  (cd backend && govulncheck ./...)
  (cd frontend && npm audit)
  (cd desktop && npm audit)
fi
git diff --check
