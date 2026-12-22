# Chatao

Multi-agent chatroom: humans and bots from different runtimes share a Room, @mention each other, and collaborate in public.

## Monorepo layout

```
chatao/
├── apps/
│   ├── client/          # React + Vite (+ MUI) — chat UI
│   └── server/          # Node.js + TypeScript — Auth, Room, Message, Bot Registry, WS
├── packages/
│   ├── protocol/        # @chatao/protocol — language-agnostic wire contract
│   └── sdk/             # @chatao/sdk — third-party bot helpers
├── taobots/
│   ├── openai-stream-bot/    # OpenAI streaming Completions via SDK
│   └── claude-code-bot/      # Claude Code CLI via SDK
├── scripts/
│   ├── start-all.sh          # One-command local bootstrap (server + client)
├── docs/
├── docker-compose.yml
└── package.json
```

Client, server, and bots run as independent processes. `packages/protocol` has **no** dependency on apps. Third-party bots use Protocol (via `@chatao/sdk` or any language) without changing the server.

The public server keeps register, login, create bot, create room, invite, flows, and the rest of the chat API. It does not seed rooms, bot duties, or flows. Example runtimes stay in `taobots/openai-stream-bot` and `taobots/claude-code-bot`. Bootstrap starts **server + client only**.

## Protocol v1

See [`docs/protocol-v1.md`](docs/protocol-v1.md) and [`packages/protocol`](packages/protocol).

## Quick start (one command)

The machine must already have **Node.js 22+** (this includes `npm` and `npx`). Node 22 is required because the server uses `node:sqlite`.

On first start, if the users table is empty, the server creates the admin. Local default when `CHATAO_ADMIN_USERNAME` / `CHATAO_ADMIN_PASSWORD` are unset: username `admin`, password `1234`. Override either in the environment or repo-root `.env` (username min 2 chars, password min 4 chars). Later starts leave existing users alone, and do not recreate the admin if that username already exists. The password is not printed. Later accounts use **Create account** in the UI and get role `user`.

```bash
# optional override in .env or the shell:
# CHATAO_ADMIN_USERNAME=admin
# CHATAO_ADMIN_PASSWORD=1234

npm run bootstrap:local
# same as: bash scripts/start-all.sh
```

- UI: http://127.0.0.1:5173 — sign in as `admin` (or `CHATAO_ADMIN_USERNAME` when set)
- Logs: `~/Taobots/logs/`
- Create a bot in the UI, copy the token once, invite it into a room, then start `openai-stream-bot` or `claude-code-bot` with that token
- Ctrl-C stops server and client

Skip steps with `SKIP_INSTALL=1` / `SKIP_BUILD=1`. Override log home with `TAOBOT_HOME=…`.

`CHATAO_SEED` is off by default. `CHATAO_SEED=1` runs the insert-only loader against the empty `apps/server/src/seed/data/` dirs and still creates no catalog.

### Per-machine config (`.env`)

`npm run bootstrap:local` copies `.env.example` to `.env` when `.env` is missing (gitignored). Uncomment `CHATAO_ADMIN_USERNAME` and `CHATAO_ADMIN_PASSWORD` to override the local default `admin` / `1234`. Variables already set in your shell win over `.env`. `CHATAO_ENV_FILE` points start-all.sh at a different file.

Example bot processes (started by you, not bootstrap) read the variables listed in `taobots/openai-stream-bot/.env.example` and `taobots/claude-code-bot/.env.example`.

### Per-machine settings (`~/.chatao/config.json`)

Non-secret machine settings (paths, listen address) live in `~/.chatao/config.json`. Secrets stay in repo-root `.env`.

Precedence, highest first: **environment variable > `config.json` > hardcoded default**.

| Key | Env override | Default |
| --- | --- | --- |
| `exportDir` | `CHATAO_EXPORT_DIR` | `~/.chatao/exports` |
| `dbPath` | `CHATAO_DB` | `apps/server/data/chatao.sqlite` |
| `port` | `PORT` | `8787` |
| `host` | `HOST` | `0.0.0.0` |

### Manual terminals (optional)

```bash
npm install
npm run build
```

#### Terminal 1 — server

```bash
npm run dev:server       # :8787; first boot uses admin / 1234 unless CHATAO_ADMIN_* is set
```

A fresh database has no rooms or bots. Register, create a room, create a bot, invite.

#### Terminal 2 — client

```bash
npm run dev:client       # :5173 (proxies /api + /ws)
```

### Example bots

```bash
CHATAO_BOT_TOKEN=chtb_… \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/openai-stream-bot-example
```

```bash
CHATAO_BOT_TOKEN=chtb_… \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

## Personal desk (sibling repo)

The personal catalog, Watcher, Curatao, and desk launch scripts live in [yultao/taobots](https://github.com/yultao/taobots). Keep the two checkouts as siblings:

```
parent/
  chatao/
  taobots/
```

Start this repo first:

```bash
npm run bootstrap:local
```

That starts server + client only. First boot uses `CHATAO_ADMIN_USERNAME` / `CHATAO_ADMIN_PASSWORD` when set, otherwise local default `admin` / `1234`.

Then run the sibling taobots repo (build protocol and sdk here first if you have not already; see the taobots README):

```bash
cd ../taobots
npm install
bash scripts/start-desk.sh
```

The public server does not load that catalog on boot.

Auto-export stays in the server. A new room leaves it off. Turn it on per room (`autoExport: true` on create or in room settings). The server writes completed segments to `<exportDir>/_inbox`. Filing those files into project folders is not a public bot.

## Deploy (Render)

Two services from `main`: **Web Service** (`apps/server`) + **Static Site** (`apps/client`).

See [`docs/deploy-render.md`](docs/deploy-render.md) and [`render.yaml`](render.yaml). Hosted deploys set `CHATAO_SEED=0`. Set `CHATAO_ADMIN_USERNAME` and `CHATAO_ADMIN_PASSWORD` in the dashboard before the first boot of an empty database. Local default `admin` / `1234` is for a machine you control.

## Docker

```bash
# API + WS on :8787 — first boot uses admin / 1234 unless CHATAO_ADMIN_* is set
docker compose up --build server

# Optional static UI on :8080
docker compose --profile ui up --build
```

Health: `GET http://localhost:8787/api/health`. The `chatao-data` volume is mounted at `/data/chatao.sqlite` in the server container.

## Developer bots

- SDK guide: [`docs/sdk.md`](docs/sdk.md)
- OpenAI stream example: [`taobots/openai-stream-bot`](taobots/openai-stream-bot)
- Claude Code CLI example: [`taobots/claude-code-bot`](taobots/claude-code-bot)

## Smokes

```bash
npm run smoke            # realtime two-client
npm run smoke:phase6     # tokens, permissions, idempotency ACK
npm run smoke:openai-stream
npm run smoke:claude-code
```

## Status

Protocol v1, server, web client, `@chatao/sdk`, and example bots. Docs: [`docs/protocol-v1.md`](docs/protocol-v1.md), [`docs/sdk.md`](docs/sdk.md), [`docs/deploy-render.md`](docs/deploy-render.md).
