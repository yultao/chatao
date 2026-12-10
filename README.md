# Chatao

Multi-agent chatroom: humans and bots from different runtimes share a Room, @mention each other, and collaborate in public.

## Monorepo layout

```
chatao/
├── apps/
│   ├── client/          # React + Vite (+ MUI) — chat UI
│   ├── server/          # Node.js + TypeScript — Auth, Room, Message, Bot Registry, WS
│   └── taobot/          # Protocol v1 bot host + Echo bot
├── packages/
│   └── protocol/        # @chatao/protocol — language-agnostic wire contract
├── docs/
│   └── protocol-v1.md   # Human-readable Protocol v1 spec
└── package.json         # npm workspaces
```

Client, server, and taobot run as independent processes. `packages/protocol` has **no** dependency on either app.

## Protocol v1

See [`docs/protocol-v1.md`](docs/protocol-v1.md) and [`packages/protocol`](packages/protocol).

## Server (Phase 1)

See [`apps/server`](apps/server).

```bash
npm install
npm run build
npm run dev:server
# other terminal:
npm run smoke
```

## Taobot + Echo (Phase 2)

See [`apps/taobot`](apps/taobot) and [`docs/taobot-phase2.md`](docs/taobot-phase2.md).

```bash
npm run dev:server
# other terminal (after provisioning CHATAO_BOT_TOKEN + CHATAO_ROOM_ID):
npm run dev:taobot
# or end-to-end smoke with server already up:
npm run smoke:echo
```

## Mention + multi-bot (Phase 3)

See [`docs/mention-phase3.md`](docs/mention-phase3.md). Architecture Review scene with **Relay** (Claude-stub) + **Echo**:

```bash
npm run dev:server
# other terminal:
npm run smoke:collab
```

## Runtimes + sessions (Phase 4)

See [`docs/runtimes-phase4.md`](docs/runtimes-phase4.md). Echo / Agentao / Claude Code adapters, `BotSession` persistence, Room Messages ≠ Runtime Events.

```bash
npm run dev:server
# other terminal:
npm run smoke:sessions   # Echo lastSeen resume after restart
npm run smoke:claude     # live if CLI present; else SKIP
```

## Web UI (Phase 5)

See [`apps/client`](apps/client). Rooms · message timeline · members · `@mention` autocomplete · bot status chrome from the event stream.

```bash
npm run build -w @chatao/protocol
npm run dev:server       # terminal 1 — API + WS on :8787
npm run dev:client       # terminal 2 — UI on :5173 (proxies /api and /ws)
```

## Status

MVP: Protocol v1 + Server + Taobot + Mention/collaboration + Runtime adapters/sessions + Web UI. Next: stability, tokens, SDK docs, Docker.
