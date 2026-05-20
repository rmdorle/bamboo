# ─────────────────────────────────────────────────────────────────────────────
# Bamboo API — multi-stage Docker build
# Build context: repo root (required for pnpm workspace + packages/shared)
#
# Usage in docker-compose.yml:
#   build:
#     context: .
#     dockerfile: apps/api/Dockerfile
# ─────────────────────────────────────────────────────────────────────────────

# ── Stage 1: base ─────────────────────────────────────────────────────────────
FROM node:20-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
# corepack ships with Node 20; it manages pnpm without a separate install step
RUN corepack enable

# ── Stage 2: deps ─────────────────────────────────────────────────────────────
# Install ALL dependencies (including devDeps) so we can compile TypeScript.
# We copy only the manifest files first to maximise Docker layer cache hits —
# this layer only rebuilds when a package.json or lockfile changes.
FROM base AS deps
WORKDIR /repo

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json ./
COPY apps/api/package.json          ./apps/api/
COPY packages/shared/package.json   ./packages/shared/

RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile

# ── Stage 3: build ────────────────────────────────────────────────────────────
# Copy source, generate Prisma client, compile TypeScript.
FROM deps AS build
WORKDIR /repo

COPY tsconfig.base.json             ./
COPY packages/shared/               ./packages/shared/
COPY apps/api/                      ./apps/api/

# 1. Compile packages/shared → packages/shared/dist/
#    (shared has its own tsconfig.json with outDir: "dist")
RUN pnpm --filter @bamboo/shared build

# 2. Generate Prisma client (writes to node_modules/.prisma/client)
RUN pnpm --filter @bamboo/api exec prisma generate

# 3. Compile apps/api → apps/api/dist/
#    tsconfig.build.json excludes test files that import vitest globals
RUN pnpm --filter @bamboo/api run build

# ── Stage 4: runtime ──────────────────────────────────────────────────────────
# Minimal final image: production deps only, compiled JS, non-root user.
FROM base AS runtime
ENV NODE_ENV=production
WORKDIR /repo

# Install production deps only — this is a separate pnpm install so devDeps
# (typescript, vitest, tsx, etc.) are excluded from the final image.
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json ./
COPY apps/api/package.json          ./apps/api/
COPY packages/shared/package.json   ./packages/shared/

RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod

# packages/shared exports a runtime value (APP_NAME), so node must be able to
# resolve @bamboo/shared at runtime. We copy the compiled dist/ output and
# patch package.json to point "main" to it instead of the raw TypeScript source.
COPY --from=build /repo/packages/shared/dist    ./packages/shared/dist/
COPY --from=build /repo/packages/shared/src     ./packages/shared/src/

RUN node -e " \
  const fs = require('fs'); \
  const p = JSON.parse(fs.readFileSync('packages/shared/package.json','utf8')); \
  p.main = 'dist/index.js'; \
  p.types = 'dist/index.d.ts'; \
  fs.writeFileSync('packages/shared/package.json', JSON.stringify(p, null, 2)); \
"

# Compiled API output
COPY --from=build /repo/apps/api/dist           ./apps/api/dist/

# Prisma schema + migrations (needed by migrate deploy in entrypoint)
COPY --from=build /repo/apps/api/prisma         ./apps/api/prisma/

# Prisma generated client (lives inside node_modules; pnpm --prod skips generation)
COPY --from=build /repo/apps/api/node_modules/.prisma \
                                                ./apps/api/node_modules/.prisma/
# Also copy from hoisted location if Prisma client was hoisted by pnpm
COPY --from=build /repo/node_modules/.prisma    ./node_modules/.prisma/

# Entrypoint script: runs prisma migrate deploy, then starts the server
COPY apps/api/entrypoint.sh ./apps/api/entrypoint.sh
RUN chmod +x ./apps/api/entrypoint.sh

# Non-root user — never run production containers as root
RUN addgroup -S bamboo && adduser -S bamboo -G bamboo \
    && chown -R bamboo:bamboo /repo
USER bamboo

WORKDIR /repo/apps/api
EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD wget -qO- http://localhost:3001/api/v1/health || exit 1

ENTRYPOINT ["sh", "entrypoint.sh"]
