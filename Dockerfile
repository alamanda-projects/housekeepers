# syntax=docker/dockerfile:1

# Build the app on the build machine's architecture. Running next build under
# emulation (for example linux/amd64 on an ARM machine) crashes with a
# segmentation fault; its output is architecture-independent.
FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci
COPY apps/web/ ./
RUN npm run build \
  && npx tsc src/lib/demo/seed-cli.ts --outDir /app/demo-seed --rootDir src \
    --module commonjs --moduleResolution node --target ES2020 \
    --esModuleInterop --skipLibCheck --resolveJsonModule

# Production dependencies for the target architecture, so native addons such
# as better-sqlite3 match the platform the image runs on.
FROM node:22-bookworm-slim AS prod-deps
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY apps/web/package.json apps/web/package-lock.json ./
# playwright is an optional peer of Next and stays after --omit=dev; remove it
# so no dev tooling (or its bundled SKILL.md files) ships in the image, and
# remove the leftover .bin links that would point at deleted packages.
RUN npm ci --omit=dev \
  && rm -rf node_modules/@playwright node_modules/playwright node_modules/playwright-core \
  && rm -f node_modules/.bin/playwright node_modules/.bin/playwright-core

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
