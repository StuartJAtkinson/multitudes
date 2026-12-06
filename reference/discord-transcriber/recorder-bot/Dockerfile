# NOT THE SUPPORTED WAY TO RUN THIS BOT. Decision 2026-08-23: the recorder
# stays bare Node on the host while the pipeline is still being tweaked.
#
# Docker was abandoned because Docker Desktop's UDP NAT breaks Discord voice
# on Windows: the bot connects, joins, and then receives no voice packets.
# Nothing in this file fixes that; it is kept only because a future Linux
# host has no such problem and this is the starting point for that.
#
# To run the bot:  cd recorder-bot && npm install && npm start   (see README)

# Multi-track Discord recorder. Needs ffmpeg (PCM->FLAC) and a toolchain for the
# native @discordjs/opus module.
FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg python3 make g++ ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install deps first for layer caching. (No package-lock committed — npm install.)
COPY package.json ./
RUN npm install --omit=dev && npm cache clean --force

COPY index.js ./

ENV OUTPUT_DIR=/recordings
VOLUME ["/recordings"]

CMD ["node", "index.js"]
