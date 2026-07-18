# Dogear production image — multi-stage build on node:20-slim (NOT alpine:
# better-sqlite3 and argon2 are native modules compiled in the builder).

FROM node:20-slim AS builder
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /app

COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/

RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter @dogear/server --filter @dogear/web --filter @dogear/shared

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/server apps/server
COPY apps/web apps/web

RUN pnpm --filter @dogear/server build && pnpm --filter @dogear/web build

# Produce a pruned production deployment of the server package.
RUN pnpm --filter @dogear/server --prod deploy --legacy /deploy/server

FROM node:20-slim AS runtime
ENV NODE_ENV=production \
    DATA_DIR=/data \
    PORT=3000 \
    WEB_DIST_DIR=/app/web

RUN groupadd -r dogear && useradd -r -g dogear -d /app dogear \
    && mkdir -p /data /app && chown -R dogear:dogear /data /app

WORKDIR /app
COPY --from=builder --chown=dogear:dogear /deploy/server/dist ./dist
COPY --from=builder --chown=dogear:dogear /deploy/server/drizzle ./drizzle
COPY --from=builder --chown=dogear:dogear /deploy/server/node_modules ./node_modules
COPY --from=builder --chown=dogear:dogear /deploy/server/package.json ./package.json
COPY --from=builder --chown=dogear:dogear /app/apps/web/dist ./web

USER dogear
EXPOSE 3000
VOLUME /data

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

CMD ["node", "dist/index.js"]
