FROM node:20-alpine

WORKDIR /app

# 1. Install client dependencies (including devDependencies like vite) & build frontend
COPY client/package*.json ./client/
RUN npm install --prefix client --include=dev
COPY client/ ./client/
RUN npm run build --prefix client

# 2. Install server production dependencies
COPY server/package*.json ./server/
RUN npm install --prefix server --omit=dev
COPY server/ ./server/

EXPOSE 5000
ENV PORT=5000
ENV NODE_ENV=production

CMD ["node", "server/index.js"]