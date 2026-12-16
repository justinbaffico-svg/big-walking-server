# Big Walking — one container that serves the web game AND runs the multiplayer room server.
#   docker compose up -d --build        (see HOSTING.md)
# Stage 1 installs everything and builds the client; stage 2 is the slim runtime.

FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/server/package.json packages/server/
COPY packages/client/package.json packages/client/
RUN npm ci --no-audit --no-fund
COPY tsconfig.base.json vitest.config.ts ./
COPY packages ./packages
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
ARG APP_VERSION=0.2.0-private.1
ARG APP_COMMIT=unknown
ENV NODE_ENV=production \
    PORT=3000 \
    APP_VERSION=$APP_VERSION \
    APP_COMMIT=$APP_COMMIT
COPY --from=build /app /app
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npm", "run", "start", "-w", "@bigwalk/server"]
