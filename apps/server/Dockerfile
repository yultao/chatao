# Chatao server — Protocol + HTTP + WS
FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json ./
COPY packages/protocol/package.json packages/protocol/
COPY apps/server/package.json apps/server/
# Workspace install needs the workspace package dirs present.
RUN mkdir -p packages/sdk apps/client taobots/echo-bot taobots/openai-stream-bot taobots/claude-code-bot \
  && printf '{"name":"@chatao/sdk","private":true,"version":"0.0.0"}' > packages/sdk/package.json \
  && printf '{"name":"@chatao/client","private":true,"version":"0.0.0"}' > apps/client/package.json \
  && printf '{"name":"@chatao/echo-bot-example","private":true,"version":"0.0.0"}' > taobots/echo-bot/package.json \
  && printf '{"name":"@chatao/openai-stream-bot-example","private":true,"version":"0.0.0"}' > taobots/openai-stream-bot/package.json \
  && printf '{"name":"@chatao/claude-code-bot-example","private":true,"version":"0.0.0"}' > taobots/claude-code-bot/package.json

RUN npm install --workspace=@chatao/protocol --workspace=@chatao/server --include-workspace-root

COPY packages/protocol packages/protocol
COPY apps/server apps/server

RUN npm run build -w @chatao/protocol && npm run build -w @chatao/server

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
# No config defaults baked into the image: HOST, PORT, CHATAO_DB,
# CHATAO_EXPORT_DIR, CHATAO_ATTACHMENTS_DIR, CHATAO_SEED, COOKIE_SECURE,
# COOKIE_SAMESITE, CHATAO_CORS_ORIGINS (and CHATAO_ADMIN_* on an empty
# DB) must be set by docker compose / the deployment environment.
# The server fails fast naming anything missing.

COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/protocol ./packages/protocol
COPY --from=build /app/apps/server ./apps/server

RUN mkdir -p /data
VOLUME ["/data"]
EXPOSE 8787

CMD ["npm", "run", "start", "-w", "@chatao/server"]
