# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# Stage 1: build the React client
# ---------------------------------------------------------------------------
FROM node:20-alpine AS client-build

WORKDIR /app/client

# Copy the whole client so the Dockerfile works with any Vite/CRA layout.
# Host node_modules (if present) are removed before installing to guarantee
# Linux-native binaries inside the image.
COPY client/ ./
RUN rm -rf node_modules \
    && (npm ci --no-audit --no-fund || npm install --no-audit --no-fund) \
    && npm run build

# ---------------------------------------------------------------------------
# Stage 2: install production server dependencies
# ---------------------------------------------------------------------------
FROM node:20-alpine AS server-deps

WORKDIR /app/server

COPY server/package*.json ./
RUN (npm ci --omit=dev --no-audit --no-fund || npm install --omit=dev --no-audit --no-fund)

# ---------------------------------------------------------------------------
# Stage 3: minimal runtime image
# ---------------------------------------------------------------------------
FROM node:20-alpine AS runtime

ENV NODE_ENV=production \
    PORT=5000

WORKDIR /app

COPY --from=server-deps --chown=node:node /app/server/node_modules ./server/node_modules
COPY --chown=node:node server/package*.json ./server/
COPY --chown=node:node server/index.js ./server/index.js
COPY --from=client-build --chown=node:node /app/client/dist ./client/dist

USER node

EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:5000/api/health || exit 1

CMD ["node", "server/index.js"]