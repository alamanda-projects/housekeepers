# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS deps
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci

FROM deps AS prod-deps
# playwright is an optional peer of Next and stays after --omit=dev; remove it
# so no dev tooling (or its bundled SKILL.md files) ships in the image.
RUN npm prune --omit=dev \
  && rm -rf node_modules/@playwright node_modules/playwright node_modules/playwright-core

FROM deps AS builder
COPY apps/web/ ./
RUN npm run build \
  && npx tsc src/lib/demo/seed-cli.ts --outDir /app/demo-seed --rootDir src \
    --module commonjs --moduleResolution node --target ES2020 \
    --esModuleInterop --skipLibCheck --resolveJsonModule

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOUSEKEEPERS_CONFIG=/config/housekeepers.yaml \
    HOUSEKEEPERS_DATA=/data
RUN mkdir -p /data /config && chown -R node:node /data /config
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/next.config.mjs ./next.config.mjs
COPY --from=builder /app/demo-seed ./demo-seed
USER node
EXPOSE 3200
VOLUME ["/data"]
# Inside the container Next must bind all interfaces; compose publishes only
# 127.0.0.1:3200 on the host.
CMD ["./node_modules/.bin/next", "start", "-p", "3200", "-H", "0.0.0.0"]
