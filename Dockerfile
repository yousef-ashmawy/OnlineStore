FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/mobile/package.json apps/mobile/package.json
COPY packages/catalog/package.json packages/catalog/package.json
RUN npm ci
COPY packages/catalog packages/catalog
COPY apps/web apps/web
RUN cd apps/web && ../../node_modules/.bin/vite build

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production NOOR_HOST=0.0.0.0 PORT=4000 NOOR_WEB_ROOT=/app/apps/web/dist
WORKDIR /app
COPY --from=build /app/node_modules /app/node_modules
COPY --from=build /app/packages/catalog /app/packages/catalog
COPY --from=build /app/apps/web/dist /app/apps/web/dist
COPY apps/api /app/apps/api
USER node
WORKDIR /app/apps/api
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 CMD node -e "fetch('http://127.0.0.1:4000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/server.js"]
