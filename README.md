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
├── scripts/
│   └── dev-up.sh             # One-command local bootstrap
├── docs/
├── docker-compose.yml
└── package.json
```

Client, server, and bots run as independent processes. `packages/protocol` has **no** dependency on apps. Third-party bots use Protocol (via `@chatao/sdk` or any language) without changing the server.

## Protocol v1

See [`docs/protocol-v1.md`](docs/protocol-v1.md) and [`packages/protocol`](packages/protocol).

## Quick start (one command)

Install, build, create per-bot workdirs under `~/Taobots/taobot_<slug>/`, then start **server + client + all seeded bots**:

```bash
npm run bootstrap:local
# same as: bash scripts/dev-up.sh
```

- UI: http://127.0.0.1:5173 — login `admin` or `guest` / `1234`
- Logs: `~/Taobots/logs/`
- Each bot: `cwd` + `CHATAO_WORKDIR=$HOME/Taobots/taobot_<slug>` (never shared)
- Claude role bots (Lobby Claude + Signal Desk / Forge / Red Ink) use `examples/claude-code-bot` (mock if `claude` missing)
- Glass bots use `examples/openai-stream-bot` (defaults: Ollama `http://127.0.0.1:11434/v1` + `qwen3`; `OPENAI_MOCK=1` offline); Lobby echo/cursor keep their examples
- Ctrl-C stops everything

Skip steps with `SKIP_INSTALL=1` / `SKIP_BUILD=1`. Override home with `TAOBOT_HOME=…`.

**OpenAI / Glass config:** edit `OPENAI_BASE_URL`, `OPENAI_MODEL`, and `OPENAI_API_KEY` at the top of `scripts/dev-up.sh` (exported to Glass openai-stream bots). Defaults stay Ollama `http://127.0.0.1:11434/v1` + `qwen3` (placeholder key `ollama`). Do **not** use `.env` / `openai.env` / `.env.local` for this. Set `OPENAI_MOCK=1` in the script (or the environment) for the offline mock stream.

**Claude Code:** bootstrap sets `CLAUDE_STREAM=1` and `CLAUDE_VERBOSE=1` (`--verbose` is required for `--output-format stream-json` under `--print`).

**Auto-act / follow-ups:** unified in `shouldAutoAct` — bot `autoAct` (`mention` default \| `always` \| `never`) + room `autoActPolicy` (`default`/`bots_decide` \| `mention_only` \| `open`) + continuity (reply-to / active interlocutor; room flag `autoActContinuity` default on). After you `@` a bot and it replies, follow-ups in that room reach it without re-@. See `docs/protocol-v1.md` §7.

- **Bot `autoAct`** is configured on the bot (env `CHATAO_BOT_AUTO_ACT` or `CHATAO_AUTO_ACT`, seed/register/profile) and announced on `bot.register` / room members — not edited on the room page.
- **Room policy** (`autoActPolicy`, `autoActContinuity`) is edited in the client room **Settings** dialog (rename/delete live there too) and persists via `PATCH /api/rooms/:id`. Bots receive it on `room.joined` and each `message.new`.

### Manual terminals (optional)

```bash
npm install
npm run build
```

#### Terminal 1 — server

On first boot the server seeds local-dev data (idempotent):

- Users: `admin` / `guest` (password `1234` for both)
- Public rooms (all seed users are members):
  - `Lobby` (`room_seed_public_lobby`)
  - `Signal Desk` (`room_seed_signal`) — intake / translate-CN / reply drafts / risk
  - `Forge` (`room_seed_forge`) — architect / implement / review / test
  - `Red Ink` (`room_seed_redink`) — reader / critic / questioner / fact-check
  - `Glass` (`room_seed_glass`) — English rewrite (correct / paraphrase / formal / casual / enrich / condense / all-variants)
- Lobby bots: `taobot-echo`, `taobot-claude-1`, `taobot-cursor-1`
- Signal Desk: `Scout`, `Polyglot`, `Quill`, `Sentinel`
- Forge: `Compass`, `Anvil`, `Lens`, `Probe`
- Red Ink: `Atlas`, `Needle`, `Interrogator`, `Verifier`
- Glass (openai-stream): `Proof`, `Alias`, `Starch`, `Soft`, `Bloom`, `Clip`, `Prism`

```bash
npm run dev:server       # :8787
```

Disable seed with `CHATAO_SEED=0` (Render sets this). **Seed bot tokens are local-only — rotate / do not use in production.**

**Upgrading from the old `Inbox` / `Dev Team` / `inbox-*` / `dev-*` seed:** wipe the local DB (delete `apps/server/data/chatao.sqlite` or set a fresh `CHATAO_DB`) so the new catalog is the only set. Boot also deletes retired `room_seed_inbox` / `room_seed_dev` and their bot rows when present, but a clean wipe is the reliable path for rename.

#### Terminal 2 — client

```bash
npm run dev:client       # :5173 (proxies /api + /ws)
```

Log in as `admin` or `guest` / `1234`, open **Lobby**, **Signal Desk**, **Forge**, **Red Ink**, or **Glass**.

### Bot terminals (copy-paste)

Tokens are fixed for local clone→run (no UI bot create required). Bots are already invited into their room; pin `CHATAO_ROOM_ID` when you want that room only. **Every bot must use its own workdir** — `$HOME/Taobots/taobot_<slug>` (set `CHATAO_WORKDIR`; Claude/Cursor examples also honor it / `CLAUDE_WORKDIR` / `CURSOR_WORKDIR`). Glass openai-stream bots use `OPENAI_*` from the top of `scripts/dev-up.sh` (defaults: Ollama `http://127.0.0.1:11434/v1`, model `qwen3`, key `ollama`). For manual terminals, pass the same env vars (or set `OPENAI_MOCK=1` for the offline mock stream).

#### Lobby

**Echo** (`taobot-echo` / `bot_seed_taobot_echo`):

```bash
mkdir -p "$HOME/Taobots/taobot_echo"
CHATAO_BOT_TOKEN=chtb_local_dev_echo_do_not_use_in_prod \
CHATAO_BOT_NAME=taobot-echo \
CHATAO_BOT_ROLE=echo \
CHATAO_BOT_DESCRIPTION='Local-dev Echo bot (protocol test)' \
CHATAO_ROOM_ID=room_seed_public_lobby \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CHATAO_WORKDIR="$HOME/Taobots/taobot_echo" \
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

**Claude** (`taobot-claude-1` / `bot_seed_taobot_claude_1` — needs `claude` on PATH for live; otherwise mock):

```bash
mkdir -p "$HOME/Taobots/taobot_claude_1"
CHATAO_BOT_TOKEN=chtb_local_dev_claude_do_not_use_in_prod \
CHATAO_BOT_NAME=taobot-claude-1 \
CHATAO_BOT_ROLE=claude \
CHATAO_BOT_DESCRIPTION='Local-dev Claude Code CLI bot' \
CHATAO_ROOM_ID=room_seed_public_lobby \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CHATAO_WORKDIR="$HOME/Taobots/taobot_claude_1" \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

**Cursor** (`taobot-cursor-1` / `bot_seed_taobot_cursor_1` — needs `agent` / `cursor-agent` on PATH):

```bash
mkdir -p "$HOME/Taobots/taobot_cursor_1"
CHATAO_BOT_TOKEN=chtb_local_dev_cursor_do_not_use_in_prod \
CHATAO_BOT_NAME=taobot-cursor-1 \
CHATAO_BOT_ROLE=cursor \
CHATAO_BOT_DESCRIPTION='Local-dev Cursor Agent CLI bot' \
CHATAO_ROOM_ID=room_seed_public_lobby \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CHATAO_WORKDIR="$HOME/Taobots/taobot_cursor_1" \
CURSOR_FORCE=1 \
npm start -w @chatao/cursor-agent-bot-example
```

#### Signal Desk (`room_seed_signal`)

Purpose: inbound analysis → understand, translate to Chinese, draft replies, flag risk. One terminal + workdir per bot.

**Scout** (`bot_seed_scout`, intake):

```bash
mkdir -p "$HOME/Taobots/taobot_scout"
CHATAO_BOT_TOKEN=chtb_local_dev_scout_do_not_use_in_prod \
CHATAO_BOT_NAME=Scout \
CHATAO_BOT_ROLE=intake \
CHATAO_BOT_DESCRIPTION='Intake: classify intent, tone, deadlines, and asks from inbound messages' \
CHATAO_ROOM_ID=room_seed_signal \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CHATAO_WORKDIR="$HOME/Taobots/taobot_scout" \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

**Polyglot** (`bot_seed_polyglot`, translate-CN):

```bash
mkdir -p "$HOME/Taobots/taobot_polyglot"
CHATAO_BOT_TOKEN=chtb_local_dev_polyglot_do_not_use_in_prod \
CHATAO_BOT_NAME=Polyglot \
CHATAO_BOT_ROLE=translator \
CHATAO_BOT_DESCRIPTION='Translate-CN: Chinese translation; keep proper nouns and key lines intact' \
CHATAO_ROOM_ID=room_seed_signal \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CHATAO_WORKDIR="$HOME/Taobots/taobot_polyglot" \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

**Quill** (`bot_seed_quill`, reply drafts):

```bash
mkdir -p "$HOME/Taobots/taobot_quill"
CHATAO_BOT_TOKEN=chtb_local_dev_quill_do_not_use_in_prod \
CHATAO_BOT_NAME=Quill \
CHATAO_BOT_ROLE=reply \
CHATAO_BOT_DESCRIPTION='Reply drafts: draft reply suggestions (formal + short)' \
CHATAO_ROOM_ID=room_seed_signal \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CHATAO_WORKDIR="$HOME/Taobots/taobot_quill" \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

**Sentinel** (`bot_seed_sentinel`, risk):

```bash
mkdir -p "$HOME/Taobots/taobot_sentinel"
CHATAO_BOT_TOKEN=chtb_local_dev_sentinel_do_not_use_in_prod \
CHATAO_BOT_NAME=Sentinel \
CHATAO_BOT_ROLE=risk \
CHATAO_BOT_DESCRIPTION='Risk: flag sensitive commitments and legal/business concerns' \
CHATAO_ROOM_ID=room_seed_signal \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CHATAO_WORKDIR="$HOME/Taobots/taobot_sentinel" \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

#### Forge (`room_seed_forge`)

**Compass** (`bot_seed_compass`, architect):

```bash
mkdir -p "$HOME/Taobots/taobot_compass"
CHATAO_BOT_TOKEN=chtb_local_dev_compass_do_not_use_in_prod \
CHATAO_BOT_NAME=Compass \
CHATAO_BOT_ROLE=architect \
CHATAO_BOT_DESCRIPTION='Architect: boundaries, system design, and trade-offs' \
CHATAO_ROOM_ID=room_seed_forge \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CHATAO_WORKDIR="$HOME/Taobots/taobot_compass" \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

**Anvil** (`bot_seed_anvil`, implement):

```bash
mkdir -p "$HOME/Taobots/taobot_anvil"
CHATAO_BOT_TOKEN=chtb_local_dev_anvil_do_not_use_in_prod \
CHATAO_BOT_NAME=Anvil \
CHATAO_BOT_ROLE=implementer \
CHATAO_BOT_DESCRIPTION='Implement: write and land code changes' \
CHATAO_ROOM_ID=room_seed_forge \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CHATAO_WORKDIR="$HOME/Taobots/taobot_anvil" \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

**Lens** (`bot_seed_lens`, review):

```bash
mkdir -p "$HOME/Taobots/taobot_lens"
CHATAO_BOT_TOKEN=chtb_local_dev_lens_do_not_use_in_prod \
CHATAO_BOT_NAME=Lens \
CHATAO_BOT_ROLE=reviewer \
CHATAO_BOT_DESCRIPTION='Review: quality and security review' \
CHATAO_ROOM_ID=room_seed_forge \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CHATAO_WORKDIR="$HOME/Taobots/taobot_lens" \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

**Probe** (`bot_seed_probe`, test):

```bash
mkdir -p "$HOME/Taobots/taobot_probe"
CHATAO_BOT_TOKEN=chtb_local_dev_probe_do_not_use_in_prod \
CHATAO_BOT_NAME=Probe \
CHATAO_BOT_ROLE=tester \
CHATAO_BOT_DESCRIPTION='Test: acceptance and regression checks' \
CHATAO_ROOM_ID=room_seed_forge \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CHATAO_WORKDIR="$HOME/Taobots/taobot_probe" \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

#### Red Ink (`room_seed_redink`)

**Atlas** (`bot_seed_atlas`, reader):

```bash
mkdir -p "$HOME/Taobots/taobot_atlas"
CHATAO_BOT_TOKEN=chtb_local_dev_atlas_do_not_use_in_prod \
CHATAO_BOT_NAME=Atlas \
CHATAO_BOT_ROLE=reader \
CHATAO_BOT_DESCRIPTION='Reader: summarize structure and claims' \
CHATAO_ROOM_ID=room_seed_redink \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CHATAO_WORKDIR="$HOME/Taobots/taobot_atlas" \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

**Needle** (`bot_seed_needle`, critic):

```bash
mkdir -p "$HOME/Taobots/taobot_needle"
CHATAO_BOT_TOKEN=chtb_local_dev_needle_do_not_use_in_prod \
CHATAO_BOT_NAME=Needle \
CHATAO_BOT_ROLE=critic \
CHATAO_BOT_DESCRIPTION='Critic: challenge weak arguments and gaps' \
CHATAO_ROOM_ID=room_seed_redink \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CHATAO_WORKDIR="$HOME/Taobots/taobot_needle" \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

**Interrogator** (`bot_seed_interrogator`, questioner):

```bash
mkdir -p "$HOME/Taobots/taobot_interrogator"
CHATAO_BOT_TOKEN=chtb_local_dev_interrogator_do_not_use_in_prod \
CHATAO_BOT_NAME=Interrogator \
CHATAO_BOT_ROLE=questioner \
CHATAO_BOT_DESCRIPTION='Questioner: pose clarifying / stress-test questions' \
CHATAO_ROOM_ID=room_seed_redink \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CHATAO_WORKDIR="$HOME/Taobots/taobot_interrogator" \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

**Verifier** (`bot_seed_verifier`, fact-check):

```bash
mkdir -p "$HOME/Taobots/taobot_verifier"
CHATAO_BOT_TOKEN=chtb_local_dev_verifier_do_not_use_in_prod \
CHATAO_BOT_NAME=Verifier \
CHATAO_BOT_ROLE=factcheck \
CHATAO_BOT_DESCRIPTION='Fact-check: verify citations and factual claims' \
CHATAO_ROOM_ID=room_seed_redink \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CHATAO_WORKDIR="$HOME/Taobots/taobot_verifier" \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

#### Glass (`room_seed_glass`) — openai-stream

Purpose: paste English → get rewrite variants (correct, paraphrase, formal, casual, enrich, condense, or all via Prism). One terminal + workdir per bot. Bootstrap reads `OPENAI_BASE_URL` / `OPENAI_MODEL` / `OPENAI_API_KEY` from the editable block at the top of `scripts/dev-up.sh` (Ollama defaults). For copy-paste terminals below, pass those vars yourself, or set `OPENAI_MOCK=1` for the offline mock stream.

**Proof** (`bot_seed_proof`, corrector):

```bash
mkdir -p "$HOME/Taobots/taobot_proof"
CHATAO_BOT_TOKEN=chtb_local_dev_proof_do_not_use_in_prod \
CHATAO_BOT_NAME=Proof \
CHATAO_BOT_ROLE=corrector \
CHATAO_BOT_DESCRIPTION='Corrector: fix English errors and explain where the original was wrong' \
CHATAO_ROOM_ID=room_seed_glass \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CHATAO_WORKDIR="$HOME/Taobots/taobot_proof" \
npm start -w @chatao/openai-stream-bot-example
```

**Alias** (`bot_seed_alias`, paraphrase):

```bash
mkdir -p "$HOME/Taobots/taobot_alias"
CHATAO_BOT_TOKEN=chtb_local_dev_alias_do_not_use_in_prod \
CHATAO_BOT_NAME=Alias \
CHATAO_BOT_ROLE=paraphrase \
CHATAO_BOT_DESCRIPTION='Paraphrase: reword / word-swap while keeping meaning' \
CHATAO_ROOM_ID=room_seed_glass \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CHATAO_WORKDIR="$HOME/Taobots/taobot_alias" \
npm start -w @chatao/openai-stream-bot-example
```

**Starch** (`bot_seed_starch`, formal):

```bash
mkdir -p "$HOME/Taobots/taobot_starch"
CHATAO_BOT_TOKEN=chtb_local_dev_starch_do_not_use_in_prod \
CHATAO_BOT_NAME=Starch \
CHATAO_BOT_ROLE=formal \
CHATAO_BOT_DESCRIPTION='Formal: rewrite in a formal tone' \
CHATAO_ROOM_ID=room_seed_glass \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CHATAO_WORKDIR="$HOME/Taobots/taobot_starch" \
npm start -w @chatao/openai-stream-bot-example
```

**Soft** (`bot_seed_soft`, casual):

```bash
mkdir -p "$HOME/Taobots/taobot_soft"
CHATAO_BOT_TOKEN=chtb_local_dev_soft_do_not_use_in_prod \
CHATAO_BOT_NAME=Soft \
CHATAO_BOT_ROLE=casual \
CHATAO_BOT_DESCRIPTION='Casual: rewrite in a casual tone' \
CHATAO_ROOM_ID=room_seed_glass \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CHATAO_WORKDIR="$HOME/Taobots/taobot_soft" \
npm start -w @chatao/openai-stream-bot-example
```

**Bloom** (`bot_seed_bloom`, enrich):

```bash
mkdir -p "$HOME/Taobots/taobot_bloom"
CHATAO_BOT_TOKEN=chtb_local_dev_bloom_do_not_use_in_prod \
CHATAO_BOT_NAME=Bloom \
CHATAO_BOT_ROLE=enrich \
CHATAO_BOT_DESCRIPTION='Enrich: expand / elaborate with more detail' \
CHATAO_ROOM_ID=room_seed_glass \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CHATAO_WORKDIR="$HOME/Taobots/taobot_bloom" \
npm start -w @chatao/openai-stream-bot-example
```

**Clip** (`bot_seed_clip`, condense):

```bash
mkdir -p "$HOME/Taobots/taobot_clip"
CHATAO_BOT_TOKEN=chtb_local_dev_clip_do_not_use_in_prod \
CHATAO_BOT_NAME=Clip \
CHATAO_BOT_ROLE=condense \
CHATAO_BOT_DESCRIPTION='Condense: shorten while keeping the core meaning' \
CHATAO_ROOM_ID=room_seed_glass \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CHATAO_WORKDIR="$HOME/Taobots/taobot_clip" \
npm start -w @chatao/openai-stream-bot-example
```

**Prism** (`bot_seed_prism`, all-variants):

```bash
mkdir -p "$HOME/Taobots/taobot_prism"
CHATAO_BOT_TOKEN=chtb_local_dev_prism_do_not_use_in_prod \
CHATAO_BOT_NAME=Prism \
CHATAO_BOT_ROLE=all-variants \
CHATAO_BOT_DESCRIPTION='All variants: in one reply return corrected+explain, paraphrase, formal, casual, enrich, and condense' \
CHATAO_ROOM_ID=room_seed_glass \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CHATAO_WORKDIR="$HOME/Taobots/taobot_prism" \
npm start -w @chatao/openai-stream-bot-example
```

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
