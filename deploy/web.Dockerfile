# syntax=docker/dockerfile:1
# Контекст — корень репозитория. Собирает фронт с относительным API (/api) и кладёт его в Caddy.
FROM node:24-slim AS build
WORKDIR /app
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY client/ .
ENV VITE_API_URL=/api
RUN npm run build

FROM caddy:2-alpine
COPY --from=build /app/dist /srv
COPY deploy/Caddyfile /etc/caddy/Caddyfile
