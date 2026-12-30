# @chatao/server

Chatao server: Auth, Rooms, Messages, Bot registry, WebSocket realtime.

## Stack

- Node.js ≥ 22 + TypeScript
- Express (HTTP API)
- `ws` (Protocol v1 envelopes)
- SQLite via built-in `node:sqlite`
- `@chatao/protocol` for wire types

## Run locally

From the monorepo root:

```bash
npm install
npm run build -w @chatao/protocol
npm run bootstrap:local   # sets every required value explicitly, then starts server + client
```

The server has **no configuration defaults**. Every value must be set
explicitly in the environment (launch script / docker compose / .env)
or in `~/.chatao/config.json` (machine settings only); startup fails
naming anything missing:

| Variable | Purpose |
| --- | --- |
| `HOST`, `PORT` | Listen address (or config.json `host`/`port`) |
| `CHATAO_DB` | SQLite file path (or config.json `dbPath`) |
| `CHATAO_EXPORT_DIR` | Timeline Markdown export root (or config.json `exportDir`) |
| `CHATAO_ATTACHMENTS_DIR` | Attachment file storage |
| `CHATAO_SEED` | `0` or `1` — seed the catalog in `src/seed/data/` |
| `COOKIE_SECURE` | `0` or `1` |
| `COOKIE_SAMESITE` | `lax`, `strict`, or `none` |
| `CHATAO_CORS_ORIGINS` | `*` (reflect any Origin) or comma-separated origins |
| `CHATAO_ADMIN_USERNAME`, `CHATAO_ADMIN_PASSWORD` | First admin, required when the user table is empty; no default admin account |

First start of an empty database needs `CHATAO_ADMIN_USERNAME` and `CHATAO_ADMIN_PASSWORD`. Later registrations are role `user`. This server does not write automatic exports. Manual UI export writes Markdown under `exportDir`. Production (Render): set `CHATAO_SEED=0`, the admin env vars, `CHATAO_CORS_ORIGINS` to the Static Site origin, `COOKIE_SECURE=1`, and preferably `COOKIE_SAMESITE=none`. Clients should use Bearer `sessionToken` cross-origin. Deploy guide: [`docs/deploy-render.md`](../../docs/deploy-render.md).

### Smoke test (two WS clients in one room)

With the server running in another terminal:

```bash
CHATAO_URL=http://127.0.0.1:8787 npm run smoke -w @chatao/server
```

Expect: `SMOKE OK — Bob received Alice message in realtime`.

Room/bot rename + delete (owner-only + cascades):

```bash
CHATAO_URL=http://127.0.0.1:8787 npm run smoke:rename-delete -w @chatao/server
```

Expect: `SMOKE OK — room/bot rename + delete (owner-only, cascades)`.

Manual UI path: room list **Ren** / **Del** (creator only, confirm on delete); sidebar **Bots** → Rename / Delete (confirm dialog).

## HTTP API (MVP)

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| POST | `/api/auth/register` | — | Create user + session cookie / token |
| POST | `/api/auth/login` | — | Login |
| POST | `/api/auth/logout` | session | Logout |
| GET | `/api/auth/me` | session | Current user (includes `role`) |
| PATCH | `/api/auth/me` | session | Update profile `{ avatarUrl?, currentPassword?, newPassword? }` |
| GET/POST | `/api/rooms` | session | List (role-filtered) / create rooms `{ name, visibility? }` |
| GET | `/api/rooms/:id` | session | Room + members |
| PATCH/PUT | `/api/rooms/:id` | session (creator) | Update room `{ name?, visibility? }` |
| DELETE | `/api/rooms/:id` | session (creator) | Delete room (cascades members/messages/bot_sessions) |
| POST | `/api/rooms/:id/join` | session | Join room (durable membership) |
| GET/POST | `/api/rooms/:id/messages` | session | Query / create durable messages |
| GET/POST | `/api/bots` | session | List bots / create bot (returns token once) |
| PATCH/PUT | `/api/bots/:id` | session (owner) | Update bot `{ name\|displayName, role?, description?, capabilities?, autoAct? }`. Role, duty, and capabilities are required on create. `autoAct` is `always` or `mention`. |
| DELETE | `/api/bots/:id` | session (owner) | Delete bot (revokes tokens, drops memberships) |
| POST | `/api/rooms/:id/bots` | session | Invite bot into room (durable membership) |
| DELETE | `/api/rooms/:id/members/:actorId` | session (owner or admin) | Remove another human or bot. Self-removal is rejected. |
| GET | `/api/bots/me/rooms` | bot token | List durable room memberships for this bot |
| GET | `/api/bots/me/sessions` | bot token | List BotSessions for this bot |
| GET | `/api/bots/me/sessions/:roomId` | bot token | Get BotSession for bot+room |
| PUT | `/api/bots/me/sessions/:roomId` | bot token | Upsert `{ threadId?, runtimeSessionId?, lastSeenMessageId? }` |

Session (humans): `chatao_session` httpOnly cookie, or `Authorization: Bearer <token>`, or WS `?token=`.  
Bot HTTP: `Authorization: Bearer chtb_…`.

## WebSocket

- Endpoint: `ws://host:8787/ws`
- **Humans:** authenticate via session cookie / `?token=` / Bearer on the upgrade — **no `user.connect` frame** (Protocol v1).
- **Bots:** connect without a user session; first frame must be `bot.connect` with bot token → `bot.connected`. `bot.register` announces name, avatar, and runtime; `bot.registered` returns the server role, duty, capabilities, and reply policy.
- Soft reconnect: room subscriptions are **not** restored; re-`room.join` after reconnect.
- `room.joined` includes members (each bot's `autoAct`) and, for the joining human, `activeBot` while continuity with a bot is still open.
- On `room.join`, after `room.joined`, the server syncs `presence.changed` (online) for every actor already subscribed in that room to the joining socket, then broadcasts the joiner as online. Durable `members` alone do not imply online.
- `message.new` / `event.new`: delivered to **all current room subscribers** who have `room.join`'d (MVP). `message.new` carries `autoActContext` and `collaborationDepth`. A second bot reply to the same inbound message is `error` `reply_already_sent`.
- Busy bot: `event.publish` while another task is in-flight returns `error` with code `in_flight_limit`.
- **Agent discovery:** bot profile fields (including `autoAct`) are stored on the bot row and returned on `room.joined.members` / HTTP member lists. After `bot.register`, the server re-broadcasts `presence.changed` (with the updated `ActorRef`) into rooms the bot belongs to so peers refresh their roster. No directed mention routing.

## Models

`User`, `Session`, `Room`, `RoomMember`, `Bot`, `BotSession`, `Message`, `MessageMention`.

`BotSession` is the per-bot-per-room product session (`lastSeenMessageId` / `runtimeSessionId` / `threadId`). It is **not** Room Message history and **not** the Runtime Event stream.
