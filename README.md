# Chatao

Multi-agent chatroom: humans and bots from different runtimes share a Room, @mention each other, and collaborate in public.

## Monorepo layout

```
chatao/
├── apps/
│   ├── client/          # React + Vite (+ MUI) — chat UI
│   ├── server/          # Node.js + TypeScript — Auth, Room, Message, Bot Registry, WS
│   └── taobot/          # Protocol v1 bot host + Echo / Relay / runtimes
├── packages/
│   ├── protocol/        # @chatao/protocol — language-agnostic wire contract
│   └── sdk/             # @chatao/sdk — third-party bot helpers
├── examples/
│   ├── echo-bot/             # Minimal SDK-only Echo
│   ├── openai-stream-bot/    # OpenAI streaming Completions via SDK
│   ├── cursor-agent-bot/     # Cursor CLI (agent) via SDK
│   └── claude-code-bot/       # Claude Code CLI via SDK
├── docs/
├── docker-compose.yml
└── package.json
```

Client, server, and bots run as independent processes. `packages/protocol` has **no** dependency on apps. Third-party bots use Protocol (via `@chatao/sdk` or any language) without changing the server.

## Protocol v1

See [`docs/protocol-v1.md`](docs/protocol-v1.md) and [`packages/protocol`](packages/protocol).

## Quick start (local)

```bash
npm install
npm run build
npm run dev:server       # :8787
npm run dev:client       # :5173 (proxies /api + /ws)
```

## Deploy (Render)

Two services from `main`: **Web Service** (`apps/server`) + **Static Site** (`apps/client`).

See [`docs/deploy-render.md`](docs/deploy-render.md) and [`render.yaml`](render.yaml).

## Docker

```bash
# API + WS on :8787
docker compose up --build server

# Optional static UI on :8080
docker compose --profile ui up --build
```

Details: [`docs/stability-phase6.md`](docs/stability-phase6.md).

## Developer bots

- SDK guide: [`docs/sdk.md`](docs/sdk.md)
- Minimal example: [`examples/echo-bot`](examples/echo-bot)
- OpenAI stream example: [`examples/openai-stream-bot`](examples/openai-stream-bot)
- Cursor Agent example: [`examples/cursor-agent-bot`](examples/cursor-agent-bot)
- Claude Code CLI example: [`examples/claude-code-bot`](examples/claude-code-bot)
- Full host: [`apps/taobot`](apps/taobot)

```bash
# after provisioning CHATAO_BOT_TOKEN (invite bot into a room; ROOM_ID optional)
npm start -w @chatao/echo-bot-example
CHATAO_BOT_TOKEN=chtb_… npm start -w @chatao/openai-stream-bot-example
CHATAO_BOT_TOKEN=chtb_… CURSOR_WORKDIR=. CURSOR_FORCE=1 npm start -w @chatao/cursor-agent-bot-example
CHATAO_BOT_TOKEN=chtb_… npm start -w @chatao/claude-code-bot-example
# or
CHATAO_BOT_ROLE=echo npm run dev:taobot
```

## Smokes

```bash
npm run smoke            # realtime two-client
npm run smoke:phase6     # tokens, permissions, idempotency ACK
npm run smoke:echo
npm run smoke:openai-stream
npm run smoke:cursor-agent   # SKIP if agent/cursor-agent missing
npm run smoke:claude-code
npm run smoke:collab
npm run smoke:sessions
```

## Status

MVP phases 1–6: Protocol · Server · Taobot · Mentions · Runtimes · Web UI · Stability/SDK/Docker.
