FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --legacy-peer-deps
COPY . .
RUN npm run build && npm prune --omit=dev --legacy-peer-deps

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production     SKYGUARD_DATA_DIR=/data/runtime
RUN groupadd --system skyguard  && useradd --system --gid skyguard --create-home skyguard  && mkdir -p /data/runtime  && chown -R skyguard:skyguard /data
COPY --from=build --chown=skyguard:skyguard /app/package.json ./package.json
COPY --from=build --chown=skyguard:skyguard /app/node_modules ./node_modules
COPY --from=build --chown=skyguard:skyguard /app/dist ./dist
COPY --from=build --chown=skyguard:skyguard /app/scripts/start.mjs ./scripts/start.mjs
COPY --from=build --chown=skyguard:skyguard /app/reports ./reports
COPY --from=build --chown=skyguard:skyguard /app/data/noaa ./data/noaa
USER skyguard
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3   CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "scripts/start.mjs"]
