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
```

### Terminal 1 — server

On first boot the server seeds local-dev data (idempotent):

- Users: `admin` / `guest` (password `1234` for both)
- Public rooms (all seed users are members):
  - `Lobby` (`room_seed_public_lobby`)
  - `Inbox` (`room_seed_inbox`) — inbound analysis / translate / reply / risk
  - `Dev Team` (`room_seed_dev`) — architecture / implement / review / test
- Lobby bots (already members): `taobot-echo`, `taobot-claude-1`, `taobot-cursor-1`
- Inbox bots: `inbox-intake`, `inbox-translator`, `inbox-reply`, `inbox-risk`
- Dev Team bots: `dev-architect`, `dev-implementer`, `dev-reviewer`, `dev-tester`

```bash
npm run dev:server       # :8787
```

Disable seed with `CHATAO_SEED=0` (Render sets this). **Seed bot tokens are local-only — rotate / do not use in production.**

### Terminal 2 — client

```bash
npm run dev:client       # :5173 (proxies /api + /ws)
```

Log in as `admin` or `guest` / `1234`, open **Lobby**, **Inbox**, or **Dev Team**.

### Bot terminals (copy-paste)

Tokens are fixed for local clone→run (no UI bot create required). Bots are already invited into their room; pin `CHATAO_ROOM_ID` when you want that room only. Use a **distinct `CLAUDE_WORKDIR` per bot process** so CLI work does not serialize across roles.

#### Lobby

**Echo** (`taobot-echo`):

```bash
CHATAO_BOT_TOKEN=chtb_local_dev_echo_do_not_use_in_prod \
CHATAO_BOT_NAME=taobot-echo \
CHATAO_BOT_ROLE=echo \
CHATAO_BOT_DESCRIPTION='Local-dev Echo bot (protocol test)' \
CHATAO_ROOM_ID=room_seed_public_lobby \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/echo-bot-example
```

Or via taobot host:

```bash
CHATAO_BOT_TOKEN=chtb_local_dev_echo_do_not_use_in_prod \
CHATAO_BOT_NAME=taobot-echo \
CHATAO_BOT_ROLE=echo \
CHATAO_BOT_DESCRIPTION='Local-dev Echo bot (protocol test)' \
CHATAO_ROOM_ID=room_seed_public_lobby \
CHATAO_URL=http://127.0.0.1:8787 \
npm run dev:taobot
```

**Claude** (`taobot-claude-1` — needs `claude` on PATH for live; otherwise mock):

```bash
CHATAO_BOT_TOKEN=chtb_local_dev_claude_do_not_use_in_prod \
CHATAO_BOT_NAME=taobot-claude-1 \
CHATAO_BOT_ROLE=claude \
CHATAO_BOT_DESCRIPTION='Local-dev Claude Code CLI bot' \
CHATAO_ROOM_ID=room_seed_public_lobby \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CLAUDE_STREAM=1 \
CLAUDE_WORKDIR=/tmp/chatao-lobby-claude \
npm start -w @chatao/claude-code-bot-example
```

**Cursor** (`taobot-cursor-1` — needs `agent` / `cursor-agent` on PATH):

```bash
CHATAO_BOT_TOKEN=chtb_local_dev_cursor_do_not_use_in_prod \
CHATAO_BOT_NAME=taobot-cursor-1 \
CHATAO_BOT_ROLE=cursor \
CHATAO_BOT_DESCRIPTION='Local-dev Cursor Agent CLI bot' \
CHATAO_ROOM_ID=room_seed_public_lobby \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CURSOR_WORKDIR=/tmp/chatao-lobby-cursor \
CURSOR_FORCE=1 \
npm start -w @chatao/cursor-agent-bot-example
```

#### Inbox Analysis (`room_seed_inbox`)

Purpose: analyze inbound messages/emails → understand, translate to Chinese, draft replies, flag risk. Run each bot in its own terminal with a distinct workdir.

**Intake** (`inbox-intake`):

```bash
CHATAO_BOT_TOKEN=chtb_local_dev_inbox_intake_do_not_use_in_prod \
CHATAO_BOT_NAME=inbox-intake \
CHATAO_BOT_ROLE=intake \
CHATAO_BOT_DESCRIPTION='Intake: classify intent, tone, deadlines, and asks from inbound messages' \
CHATAO_ROOM_ID=room_seed_inbox \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CLAUDE_STREAM=1 \
CLAUDE_WORKDIR=/tmp/chatao-inbox-intake \
npm start -w @chatao/claude-code-bot-example
```

**Translator** (`inbox-translator`):

```bash
CHATAO_BOT_TOKEN=chtb_local_dev_inbox_translator_do_not_use_in_prod \
CHATAO_BOT_NAME=inbox-translator \
CHATAO_BOT_ROLE=translator \
CHATAO_BOT_DESCRIPTION='Translator: Chinese translation; keep proper nouns and key lines intact' \
CHATAO_ROOM_ID=room_seed_inbox \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CLAUDE_STREAM=1 \
CLAUDE_WORKDIR=/tmp/chatao-inbox-translator \
npm start -w @chatao/claude-code-bot-example
```

**Reply** (`inbox-reply`):

```bash
CHATAO_BOT_TOKEN=chtb_local_dev_inbox_reply_do_not_use_in_prod \
CHATAO_BOT_NAME=inbox-reply \
CHATAO_BOT_ROLE=reply \
CHATAO_BOT_DESCRIPTION='Reply: draft reply suggestions (formal + short)' \
CHATAO_ROOM_ID=room_seed_inbox \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CLAUDE_STREAM=1 \
CLAUDE_WORKDIR=/tmp/chatao-inbox-reply \
npm start -w @chatao/claude-code-bot-example
```

**Risk** (`inbox-risk`):

```bash
CHATAO_BOT_TOKEN=chtb_local_dev_inbox_risk_do_not_use_in_prod \
CHATAO_BOT_NAME=inbox-risk \
CHATAO_BOT_ROLE=risk \
CHATAO_BOT_DESCRIPTION='Risk: flag sensitive commitments and legal/business concerns' \
CHATAO_ROOM_ID=room_seed_inbox \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CLAUDE_STREAM=1 \
CLAUDE_WORKDIR=/tmp/chatao-inbox-risk \
npm start -w @chatao/claude-code-bot-example
```

#### Dev Team (`room_seed_dev`)

**Architect** (`dev-architect`):

```bash
CHATAO_BOT_TOKEN=chtb_local_dev_dev_architect_do_not_use_in_prod \
CHATAO_BOT_NAME=dev-architect \
CHATAO_BOT_ROLE=architect \
CHATAO_BOT_DESCRIPTION='Architecture: boundaries, system design, and trade-offs' \
CHATAO_ROOM_ID=room_seed_dev \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CLAUDE_STREAM=1 \
CLAUDE_WORKDIR=/tmp/chatao-dev-architect \
npm start -w @chatao/claude-code-bot-example
```

**Implementer** (`dev-implementer`):

```bash
CHATAO_BOT_TOKEN=chtb_local_dev_dev_implementer_do_not_use_in_prod \
CHATAO_BOT_NAME=dev-implementer \
CHATAO_BOT_ROLE=implementer \
CHATAO_BOT_DESCRIPTION='Implementer: write and land code changes' \
CHATAO_ROOM_ID=room_seed_dev \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CLAUDE_STREAM=1 \
CLAUDE_WORKDIR=/tmp/chatao-dev-implementer \
npm start -w @chatao/claude-code-bot-example
```

**Reviewer** (`dev-reviewer`):

```bash
CHATAO_BOT_TOKEN=chtb_local_dev_dev_reviewer_do_not_use_in_prod \
CHATAO_BOT_NAME=dev-reviewer \
CHATAO_BOT_ROLE=reviewer \
CHATAO_BOT_DESCRIPTION='Reviewer: quality and security review' \
CHATAO_ROOM_ID=room_seed_dev \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CLAUDE_STREAM=1 \
CLAUDE_WORKDIR=/tmp/chatao-dev-reviewer \
npm start -w @chatao/claude-code-bot-example
```

**Tester** (`dev-tester`):

```bash
CHATAO_BOT_TOKEN=chtb_local_dev_dev_tester_do_not_use_in_prod \
CHATAO_BOT_NAME=dev-tester \
CHATAO_BOT_ROLE=tester \
CHATAO_BOT_DESCRIPTION='Tester: acceptance and regression checks' \
CHATAO_ROOM_ID=room_seed_dev \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CLAUDE_STREAM=1 \
CLAUDE_WORKDIR=/tmp/chatao-dev-tester \
npm start -w @chatao/claude-code-bot-example
```

### Future room (README only — not seeded yet)

**Doc Critique** — planned public room for document review. Suggested bot roles (seed later):

| Bot name (suggested) | Role | Description |
| --- | --- | --- |
| `doc-reader` | Reader | Summarize structure and claims |
| `doc-critic` | Critic | Challenge weak arguments and gaps |
| `doc-questioner` | Questioner | Pose clarifying / stress-test questions |
| `doc-factcheck` | Fact-check | Optional: verify citations and factual claims |

## Deploy (Render)

Two services from `main`: **Web Service** (`apps/server`) + **Static Site** (`apps/client`).

See [`docs/deploy-render.md`](docs/deploy-render.md) and [`render.yaml`](render.yaml). Hosted deploys set `CHATAO_SEED=0` — create real users/bots/tokens via the UI.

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
