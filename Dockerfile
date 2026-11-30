FROM node:20-alpine

WORKDIR /app

# 1. Build the React client from source only (never host node_modules)
COPY client/package.json client/package-lock.json ./client/
COPY client/index.html client/vite.config.js client/tailwind.config.js client/postcss.config.js ./client/
COPY client/src ./client/src
RUN npm ci --prefix client && npm run build --prefix client

# 2. Install only production server dependencies
COPY server/package.json server/package-lock.json ./server/
RUN npm ci --prefix server --omit=dev
COPY server/index.js ./server/index.js

EXPOSE 5000
ENV PORT=5000
ENV NODE_ENV=production

CMD ["node", "server/index.js"]
