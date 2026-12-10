# Chatao web UI — static build served by nginx
FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/protocol/package.json packages/protocol/
COPY apps/client/package.json apps/client/
RUN mkdir -p packages/sdk apps/server apps/taobot examples/echo-bot examples/openai-stream-bot examples/cursor-agent-bot examples/claude-code-bot \
  && printf '{"name":"@chatao/sdk","private":true,"version":"0.0.0"}' > packages/sdk/package.json \
  && printf '{"name":"@chatao/server","private":true,"version":"0.0.0"}' > apps/server/package.json \
  && printf '{"name":"@chatao/taobot","private":true,"version":"0.0.0"}' > apps/taobot/package.json \
  && printf '{"name":"@chatao/echo-bot-example","private":true,"version":"0.0.0"}' > examples/echo-bot/package.json \
  && printf '{"name":"@chatao/openai-stream-bot-example","private":true,"version":"0.0.0"}' > examples/openai-stream-bot/package.json \
  && printf '{"name":"@chatao/cursor-agent-bot-example","private":true,"version":"0.0.0"}' > examples/cursor-agent-bot/package.json \
  && printf '{"name":"@chatao/claude-code-bot-example","private":true,"version":"0.0.0"}' > examples/claude-code-bot/package.json

RUN npm ci --workspace=@chatao/protocol --workspace=@chatao/client --include-workspace-root

COPY packages/protocol packages/protocol
COPY apps/client apps/client

RUN npm run build -w @chatao/protocol && npm run build -w @chatao/client

FROM nginx:1.27-alpine AS runtime
COPY apps/client/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/client/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
