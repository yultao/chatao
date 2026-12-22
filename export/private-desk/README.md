# Private desk

Personal rooms, bot duties, flows, Watcher, Curatao, and Baotao launch. Copy this folder into a new private repo. Do not put it back on the public Chatao server as seed data.

The public server keeps register, login, create bot, create room, invite, and flows. This desk is created **through that HTTP API** after the server is up. Boot does not write these rows.

## What to copy

Copy the whole `private-desk/` folder:

| Path | Role |
| --- | --- |
| `catalog/` | Room, bot duty, and flow files. Catalog ids (`bot_seed_*`, `room_seed_*`, `flow_seed_*`) are rewrite keys only. |
| `scripts/provision.mjs` | Login or register, then `POST /api/bots`, `POST /api/flows`, `POST /api/rooms`, invite, assign flow. Writes `desk-state.json` with live ids and tokens. |
| `scripts/start-desk.sh` | Runs provision when needed, then starts the desk bots. |
| `scripts/launch.json` | Which runtime starts each catalog bot. |
| `taobots/watcher-bot` | Minutes screenshot intake. |
| `taobots/curatao-bot` | Robotao archive filing. |

Public Chatao still provides the server, client, `taobots/openai-stream-bot`, and `taobots/claude-code-bot`. Point `CHATAO_ROOT` at that checkout.

## Run

1. Start public Chatao (`npm run bootstrap:local` in the chatao clone). That starts server + client only. First boot needs `CHATAO_ADMIN_USERNAME` and `CHATAO_ADMIN_PASSWORD`.
2. From this folder, log in as that admin (or any owner account):

```bash
export CHATAO_ROOT=/path/to/chatao
export CHATAO_USERNAME="$CHATAO_ADMIN_USERNAME"
export CHATAO_PASSWORD="$CHATAO_ADMIN_PASSWORD"
bash scripts/start-desk.sh
```

`provision.mjs` logs in, or registers if the username is new. It does not use seed users or seed bot tokens. Tokens from `POST /api/bots` are stored in `desk-state.json` (keep that file private). Re-run with `CHATAO_DESK_REPROVISION=1` only on a fresh database; otherwise the script reuses the state file.

Baotao still needs its own OpenAI-compatible endpoint (`BAOTAO_OPENAI_*`, default agentao on `127.0.0.1:8325`). Curatao and the Claude seats use the same `CHATAO_CLAUDE_*` switch as the public Claude example.

## API sequence

`provision.mjs` uses only:

- `POST /api/auth/login` or `POST /api/auth/register`
- `POST /api/bots` then `PATCH /api/bots/:id` so duties name the live bot ids
- `POST /api/flows` with graph node ids remapped to those live ids
- `POST /api/rooms` (catalog rooms set `autoExport: true`; the public server default is off)
- `POST /api/rooms/:id/bots` for each member
- `PATCH /api/rooms/:id` to assign a flow
