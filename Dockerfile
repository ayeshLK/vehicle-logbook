# syntax=docker/dockerfile:1
# Copyright 2026 Ayesh Almeida
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.


# ---- build: compile the server and build the web screens ------------------------------------------------------------------
FROM node:22-bookworm-slim AS build
WORKDIR /app

# Only needed if the SQLite library has no prebuilt binary for this platform; they stay out of the final image.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY scripts/logbook.mts ./scripts/logbook.mts
COPY web ./web
RUN npm run build && npm run build:web \
 && npm prune --omit=dev

# ---- runtime: plain Node, no compiler, not root ----------------------------------------------------------------------------
FROM node:22-bookworm-slim AS runtime

LABEL org.opencontainers.image.title="Vehicle Logbook" \
      org.opencontainers.image.description="A personal logbook for an electric vehicle: charges, services, what is due and how the battery is trending." \
      org.opencontainers.image.licenses="Apache-2.0"

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATA_DIR=/data \
    BACKUP_DIR=/backups
WORKDIR /app

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/web/dist ./web/dist
COPY package.json LICENSE NOTICE THIRD-PARTY-NOTICES.md ./

# `logbook` runs the command-line tools (export, import, backup, restore, check) inside the container.
RUN printf '#!/bin/sh\nexec node /app/dist/scripts/logbook.mjs "$@"\n' > /usr/local/bin/logbook \
 && chmod +x /usr/local/bin/logbook \
 && mkdir -p /data /backups \
 && chown node:node /data /backups

USER node
VOLUME ["/data", "/backups"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/src/main.js"]
