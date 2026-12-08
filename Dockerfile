FROM node:24-bookworm-slim AS base
WORKDIR /app
RUN corepack enable
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS build
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN SITE_URL=http://localhost:3000 DATABASE_URL=file:/tmp/build.db pnpm db:migrate \
    && SITE_URL=http://localhost:3000 DATABASE_URL=file:/tmp/build.db pnpm build

FROM base AS production
ENV NODE_ENV=production PORT=3000 DATABASE_URL=file:/app/data/skill-reader.db
RUN mkdir /app/data && chown node:node /app/data
COPY --from=build /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/package.json /app/next.config.ts /app/tsconfig.json ./
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/lib ./lib
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/seeds ./seeds
USER node
EXPOSE 3000
CMD ["sh", "-c", "./node_modules/.bin/tsx scripts/migrate.ts && exec node node_modules/next/dist/bin/next start --hostname 0.0.0.0"]
