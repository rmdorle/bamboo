#!/bin/sh
set -e

# On Fly.io, migrations run once via release_command before any machine starts.
# FLY_APP_NAME is injected automatically by Fly.io — its absence means we are
# running under local Docker Compose, where there is no release_command.
if [ -z "$FLY_APP_NAME" ]; then
  echo "[bamboo] Running Prisma migrations (local Docker Compose)..."
  node_modules/.bin/prisma migrate deploy
fi

echo "[bamboo] Starting API server..."
exec node dist/index.js
