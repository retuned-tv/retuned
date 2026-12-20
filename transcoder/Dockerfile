FROM node:20-bookworm-slim

# Debian's ffmpeg ships the h264_nvenc encoder; it links to libnvidia-encode
# at runtime, provided by the NVIDIA container runtime (same one Plex uses).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY server.js .

ENV PORT=8888
EXPOSE 8888
CMD ["node", "server.js"]
