# [re]tuned hub - backend + the TV web UI. Build context = this folder.

# --- stage 1: build the web prototype (web/ -> dist)
FROM node:20-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

# --- stage 2: hub
FROM node:20-alpine
RUN apk add --no-cache ffmpeg font-dejavu openssh-client
WORKDIR /app
COPY app/package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY app/ ./
# Baked-in config = fallback; the live config is bind-mounted at /app/config (editable, no rebuild).
COPY config/ ./config-default/
COPY --from=web /web/dist ./web
ENV WEB_DIR=/app/web
RUN mkdir -p /app/data && chown node:node /app/data
EXPOSE 4600
USER node
CMD ["node", "server.js"]
