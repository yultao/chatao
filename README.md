# Chatao

Multi-agent chatroom: humans and bots from different runtimes share a Room, @mention each other, and collaborate in public.

## Monorepo layout

```
chatao/
├── apps/
│   ├── client/          # React + Vite (+ MUI) — chat UI
│   └── server/          # Node.js + TypeScript — Auth, Room, Message, Bot Registry, WS
├── packages/
│   └── protocol/        # @chatao/protocol — language-agnostic wire contract
├── docs/
│   └── protocol-v1.md   # Human-readable Protocol v1 spec
└── package.json         # npm workspaces
```

Client and server deploy independently later (e.g. two Render services). `packages/protocol` has **no** dependency on either app.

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

## Status

MVP: Protocol v1 + Server foundation (rooms, messages, WS realtime, bot registry). Next: Taobot / Echo.
