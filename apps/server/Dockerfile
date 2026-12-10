# Chatao server — Protocol + HTTP + WS
FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/protocol/package.json packages/protocol/
COPY apps/server/package.json apps/server/
# Workspace install needs the workspace package dirs present.
RUN mkdir -p packages/sdk apps/client apps/taobot examples/echo-bot examples/openai-stream-bot examples/cursor-agent-bot examples/claude-code-bot \
  && printf '{"name":"@chatao/sdk","private":true,"version":"0.0.0"}' > packages/sdk/package.json \
  && printf '{"name":"@chatao/client","private":true,"version":"0.0.0"}' > apps/client/package.json \
  && printf '{"name":"@chatao/taobot","private":true,"version":"0.0.0"}' > apps/taobot/package.json \
  && printf '{"name":"@chatao/echo-bot-example","private":true,"version":"0.0.0"}' > examples/echo-bot/package.json \
  && printf '{"name":"@chatao/openai-stream-bot-example","private":true,"version":"0.0.0"}' > examples/openai-stream-bot/package.json \
  && printf '{"name":"@chatao/cursor-agent-bot-example","private":true,"version":"0.0.0"}' > examples/cursor-agent-bot/package.json \
  && printf '{"name":"@chatao/claude-code-bot-example","private":true,"version":"0.0.0"}' > examples/claude-code-bot/package.json

RUN npm ci --workspace=@chatao/protocol --workspace=@chatao/server --include-workspace-root

COPY packages/protocol packages/protocol
COPY apps/server apps/server

RUN npm run build -w @chatao/protocol && npm run build -w @chatao/server

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8787
ENV CHATAO_DB=/data/chatao.sqlite

COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/protocol ./packages/protocol
COPY --from=build /app/apps/server ./apps/server

RUN mkdir -p /data
VOLUME ["/data"]
EXPOSE 8787

CMD ["npm", "run", "start", "-w", "@chatao/server"]
