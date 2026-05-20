#!/bin/sh
set -e

echo "[bamboo] Running Prisma migrations..."
node_modules/.bin/prisma migrate deploy

echo "[bamboo] Starting API server..."
exec node dist/index.js
