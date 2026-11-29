#!/usr/bin/env bash
# One command for the whole FlagLens demo:
#   1. starts self-hosted Flagsmith with Docker Compose (http://localhost:8000)
#   2. seeds the demo organisation, project, environments and flags
#   3. installs and runs the demo shop (http://localhost:3000)
#
# Needs Docker (Docker Desktop on Windows/macOS) and Node.js 18+.
# Stop everything with: docker compose -f demo/docker-compose.yml down   (add -v to wipe data)

set -euo pipefail
cd "$(dirname "$0")"

command -v docker >/dev/null || { echo "Docker is required: https://docs.docker.com/get-docker/"; exit 1; }
command -v node >/dev/null || { echo "Node.js 18+ is required: https://nodejs.org/"; exit 1; }
docker info >/dev/null 2>&1 || { echo "Docker is installed but not running. Start Docker Desktop and try again."; exit 1; }

echo "Note: this demo uses a fixed demo login and is for local use only. Don't expose it publicly."
echo
echo "Starting self-hosted Flagsmith…"
docker compose up -d

node seed.mjs "${FLAGSMITH_URL:-http://localhost:8000}"

echo
echo "Installing the demo shop…"
(cd shop && npm install --silent --no-fund --no-audit)

echo "Starting the demo shop on http://localhost:3000 (Ctrl+C to stop)…"
echo "Tip: in another terminal, run \"node demo/simulate.mjs\" to send simulated visitors to the A/B test."
cd shop && exec node server.js
