FROM node:22-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS deps
COPY package.json package-lock.json* ./
RUN npm ci

FROM base AS prod-deps
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM base AS worker
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    DATABASE_PATH=/data/omniagent.sqlite \
    RUN_WORKSPACE_ROOT=/workspaces \
    RUN_RUNTIME_STATE_ROOT=/runtime \
    HOME=/runtime/bootstrap \
    CODEX_HOME=/runtime/bootstrap/codex
RUN apt-get update && \
    apt-get install --yes --no-install-recommends ca-certificates git && \
    rm -rf /var/lib/apt/lists/* && \
    groupadd --system --gid 1001 nodejs && \
    useradd --system --uid 1001 --gid nodejs nextjs && \
    mkdir -p /data /workspaces /runtime/bootstrap/codex && \
    chown -R nextjs:nodejs /app /data /workspaces /runtime
COPY --from=prod-deps --chown=nextjs:nodejs /app/node_modules ./node_modules
COPY --chown=nextjs:nodejs package.json package-lock.json tsconfig.json ./
COPY --chown=nextjs:nodejs lib ./lib
COPY --chown=nextjs:nodejs scripts/run-worker.mts scripts/check-codex-version.mjs scripts/canary-codex-app-server.mjs ./scripts/
COPY --chown=nextjs:nodejs docs/architecture/codex-app-server-schema.snapshot.json ./docs/architecture/codex-app-server-schema.snapshot.json
USER nextjs
RUN npm run codex:version-check && npm run codex:canary
CMD ["npm", "run", "worker"]

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    DATABASE_PATH=/data/omniagent.sqlite
RUN groupadd --system --gid 1001 nodejs && \
    useradd --system --uid 1001 --gid nodejs nextjs && \
    mkdir -p /data /app/.next/cache && chown -R nextjs:nodejs /app /data
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]
