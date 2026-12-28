# Build context: repository root.
FROM node:22-slim
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --prod --filter @quantpilot/api...
COPY packages/shared packages/shared
COPY apps/api apps/api
# /data: the SQLite database, a volume in compose.yaml.
RUN mkdir /data && chown node /data
WORKDIR /repo/apps/api
ENV NODE_ENV=production
USER node
EXPOSE 4000
# Applies pending migrations, then serves. One instance only: SQLite and the backtest queue
# belong to this process. Run directly so the non-root user never needs corepack.
CMD ["./node_modules/.bin/tsx", "src/server.ts"]
