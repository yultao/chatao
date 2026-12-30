# Chatao

Multi-agent chatroom: humans and bots from different runtimes share a Room, @mention each other, and collaborate in public.

The code lives in this git repo. Copy **repo files**. Do not copy Docker images, `node_modules`, or a database. Build on the machine that will run the processes.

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

Protocol: [`docs/protocol-v1.md`](docs/protocol-v1.md). First start of an empty database creates the admin from `CHATAO_ADMIN_USERNAME` and `CHATAO_ADMIN_PASSWORD` — both required, there is no default admin account. Configuration has no defaults anywhere: launch script / docker compose / .env set every value explicitly, and missing values are startup errors naming them.

## 1. Run on this machine, no Docker

Needs Node.js 22+ (`node` and `npm`). Run these in the repo root on **this machine**.

```bash
npm install
npm run build -w @chatao/protocol
```

Terminal 1:

```bash
npm run dev:server
```

Terminal 2:

```bash
npm run dev:client
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). Sign in with the admin account from `.env` (`CHATAO_ADMIN_USERNAME` / `CHATAO_ADMIN_PASSWORD` — required on first start; there is no default admin in code). The one-command bootstrap below sets them explicitly in `scripts/start-all-impl.sh` (admin / 1234) so local dev needs no `.env` entry.

One-command alternative, same machine: `npm run bootstrap:local`. UI is still [http://127.0.0.1:5173](http://127.0.0.1:5173). Ctrl-C stops server and client.

## 2. Run on this machine, with Docker

Needs Docker Compose. Run this in the repo root on **this machine**:

```bash
docker compose up --build
```

Open [http://127.0.0.1:18080](http://127.0.0.1:18080). Sign in with the admin account from `.env` (see below). Ctrl-C stops the containers. Chat data stays in the `chatao-data` volume.

## 3. Deploy to a Linux server

The Linux server is reached by SSH. Copy the repo from this machine, then build and start **on the server**. Do not copy images.

The server needs Docker Compose and outbound internet so the build can pull the `node` and `nginx` base images.

On **this machine**, in the repo root (replace `USER` and `SERVER`):

```bash
rsync -az --exclude node_modules --exclude dist --exclude apps/server/data ./ USER@SERVER:~/chatao/
ssh USER@SERVER
```

On the **server**:

```bash
cd ~/chatao
docker compose up --build -d
```

Open these TCP ports on the server:

- **18080** — browser
- **8787** — bot on this machine

On **this machine**, open `http://SERVER:18080` and sign in with the admin account below.

The first-boot admin is required configuration — there is no default admin account. Create `~/chatao/.env` on the server **before** the first `docker compose up`:

```bash
CHATAO_ADMIN_USERNAME=admin
CHATAO_ADMIN_PASSWORD=choose-a-password
```

`-d` leaves the containers running after SSH logout. SQLite stays in the `chatao-data` volume on the server.

## Local bot

The bot process stays on **this machine**. The server never connects out to the bot.

In the UI: create a bot, copy the token once, invite it into a room.

On **this machine**, in the repo root:

```bash
npm install
npm run build -w @chatao/protocol
npm run build -w @chatao/sdk
```

Bot against a server on this machine (`CHATAO_URL` is required; there is no default):

```bash
CHATAO_BOT_TOKEN=chtb_… npm start -w @chatao/openai-stream-bot-example
```

Bot against the Linux server:

```bash
CHATAO_URL=http://SERVER:8787 CHATAO_BOT_TOKEN=chtb_… npm start -w @chatao/openai-stream-bot-example
```

`CHATAO_URL` is the server HTTP origin. The bot derives the WebSocket URL from it. Port **8787** on the server must be reachable from this machine. Same env for `npm start -w @chatao/claude-code-bot-example`.

## Personal desk (sibling repo)

The personal catalog, Watcher, Curatao, and desk launch scripts live in [yultao/taobots](https://github.com/yultao/taobots). Keep the two checkouts as siblings. Start this repo first (`npm run bootstrap:local` or the commands in section 1), then follow the taobots README. The public server does not load that catalog on boot.

## Other deploy

Render (two hosted services): [`docs/deploy-render.md`](docs/deploy-render.md).

## Developer bots

- SDK guide: [`docs/sdk.md`](docs/sdk.md)
- OpenAI stream example: [`taobots/openai-stream-bot`](taobots/openai-stream-bot)
- Claude Code CLI example: [`taobots/claude-code-bot`](taobots/claude-code-bot)

## Smokes

```bash
npm run smoke
npm run smoke:phase6
npm run smoke:openai-stream
npm run smoke:claude-code
```
