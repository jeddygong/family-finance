# syntax=docker/dockerfile:1.7

FROM node:22-bookworm-slim AS builder

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
ENV CI=true

WORKDIR /workspace

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g pnpm@12.23.0

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/market/package.json ./packages/market/
COPY packages/server/package.json ./packages/server/
COPY packages/web/package.json ./packages/web/

RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install --frozen-lockfile --store-dir /pnpm/store

COPY packages/shared ./packages/shared
COPY packages/market ./packages/market
COPY packages/server ./packages/server
COPY packages/web ./packages/web

RUN pnpm build

RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm --filter @family-finance/server deploy --prod --prefer-offline --store-dir /pnpm/store /prod/server

FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV DATABASE_PATH=/data/family-finance.db
ENV BACKUP_DIR=/backups
ENV STATIC_DIR=/app/web/dist
ENV COOKIE_NAME=family_finance_session
ENV COOKIE_SECURE=true
ENV TRUST_PROXY=false
ENV LOG_LEVEL=warn

WORKDIR /app/server

RUN mkdir -p /app/server /app/web /data /backups \
  && chmod 700 /data /backups \
  && chown -R node:node /app /data /backups

COPY --from=builder --chown=node:node /prod/server/package.json ./package.json
COPY --from=builder --chown=node:node /prod/server/node_modules ./node_modules
COPY --from=builder --chown=node:node /workspace/packages/server/dist ./dist
COPY --from=builder --chown=node:node /workspace/packages/server/drizzle ./drizzle
COPY --from=builder --chown=node:node /workspace/packages/web/dist /app/web/dist

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/index.js"]
