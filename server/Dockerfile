# syntax=docker/dockerfile:1
# Сборка: docker build -t mixback-server -f server/Dockerfile server
# Запуск: docker run -p 4000:4000 -v mixback-data:/data -e CORS_ORIGINS=https://your-frontend.example mixback-server

FROM node:24-slim AS build
WORKDIR /app
# better-sqlite3 при отсутствии готового бинарника собирается из исходников
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-slim
ENV NODE_ENV=production \
    PORT=4000 \
    DATABASE_PATH=/data/mixback.db \
    UPLOADS_DIR=/data/uploads \
    TRUST_PROXY=1
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/package.json ./
RUN mkdir -p /data && chown node:node /data
USER node
# VOLUME не объявляем: Railway его запрещает; том подключается снаружи (railway volume / docker -v / compose)
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]
