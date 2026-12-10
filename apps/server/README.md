# @chatao/server

Phase 1 Chatao server: Auth, Rooms, Messages, Bot registry, WebSocket realtime.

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
npm run dev -w @chatao/server
```

Server listens on `http://127.0.0.1:8787` (override with `PORT` / `HOST`; use `HOST=0.0.0.0` on Render).
SQLite file defaults to `apps/server/data/chatao.sqlite` (`CHATAO_DB` to override).

### Local-dev seed (default on)

Unless `CHATAO_SEED=0`, boot ensures:

| Kind | Id / name | Notes |
| --- | --- | --- |
| Users | `admin`, `guest` | password `1234`; members of all seed rooms |
| Room | `room_seed_public_lobby` (`Lobby`) | `visibility=public` |
| Room | `room_seed_signal` (`Signal Desk`) | intake / translate-CN / reply / risk |
| Room | `room_seed_forge` (`Forge`) | architect / implement / review / test |
| Room | `room_seed_redink` (`Red Ink`) | reader / critic / questioner / fact-check |
| Room | `room_seed_glass` (`Glass`) | English rewrite variants |
| Bots | `taobot-echo`, `taobot-claude-1`, `taobot-cursor-1` | members of Lobby |
| Bots | `Scout`, `Polyglot`, `Quill`, `Sentinel` | members of Signal Desk |
| Bots | `Compass`, `Anvil`, `Lens`, `Probe` | members of Forge |
| Bots | `Atlas`, `Needle`, `Interrogator`, `Verifier` | members of Red Ink |
| Bots | `Proof`, `Alias`, `Starch`, `Soft`, `Bloom`, `Clip`, `Prism` | members of Glass (openai-stream) |

Deterministic bot tokens (local-only — **do not use in production**):

```text
chtb_local_dev_echo_do_not_use_in_prod
chtb_local_dev_claude_do_not_use_in_prod
chtb_local_dev_cursor_do_not_use_in_prod
chtb_local_dev_scout_do_not_use_in_prod
chtb_local_dev_polyglot_do_not_use_in_prod
chtb_local_dev_quill_do_not_use_in_prod
chtb_local_dev_sentinel_do_not_use_in_prod
chtb_local_dev_compass_do_not_use_in_prod
chtb_local_dev_anvil_do_not_use_in_prod
chtb_local_dev_lens_do_not_use_in_prod
chtb_local_dev_probe_do_not_use_in_prod
chtb_local_dev_atlas_do_not_use_in_prod
chtb_local_dev_needle_do_not_use_in_prod
chtb_local_dev_interrogator_do_not_use_in_prod
chtb_local_dev_verifier_do_not_use_in_prod
chtb_local_dev_proof_do_not_use_in_prod
chtb_local_dev_alias_do_not_use_in_prod
chtb_local_dev_starch_do_not_use_in_prod
chtb_local_dev_soft_do_not_use_in_prod
chtb_local_dev_bloom_do_not_use_in_prod
chtb_local_dev_clip_do_not_use_in_prod
chtb_local_dev_prism_do_not_use_in_prod
```

One-command local start: `npm run bootstrap:local` (see root README). Copy-paste bot commands use `CHATAO_ROOM_ID` + per-bot `CHATAO_WORKDIR=$HOME/Taobots/taobot_<slug>`. After renaming from the old `inbox-*` / `dev-*` catalog, wipe `apps/server/data/chatao.sqlite` (or use a fresh `CHATAO_DB`). Rooms have a `visibility` column (`public` | `private`); private ACL is a stub (membership required to join).

Production (Render): set `CHATAO_SEED=0`, `CHATAO_CORS_ORIGINS` to the Static Site origin, `COOKIE_SECURE=1`, and preferably `COOKIE_SAMESITE=none`. Clients should use Bearer `sessionToken` cross-origin. Deploy guide: [`docs/deploy-render.md`](../../docs/deploy-render.md).

### Smoke test (two WS clients in one room)

With the server running in another terminal:

```bash
npm run smoke -w @chatao/server
```

Expect: `SMOKE OK — Bob received Alice message in realtime`.

Room/bot rename + delete (owner-only + cascades):

```bash
npm run smoke:rename-delete -w @chatao/server
```

Expect: `SMOKE OK — room/bot rename + delete (owner-only, cascades)`.

Manual UI path: room list **Ren** / **Del** (creator only, confirm on delete); **My bots** → Rename / Delete (confirm dialog).

## HTTP API (MVP)

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| POST | `/api/auth/register` | — | Create user + session cookie / token |
| POST | `/api/auth/login` | — | Login |
| POST | `/api/auth/logout` | session | Logout |
| GET | `/api/auth/me` | session | Current user |
| GET/POST | `/api/rooms` | session | List / create rooms |
| GET | `/api/rooms/:id` | session | Room + members |
| PATCH/PUT | `/api/rooms/:id` | session (creator) | Update room `{ name?, autoActPolicy?, autoActContinuity? }` |
| DELETE | `/api/rooms/:id` | session (creator) | Delete room (cascades members/messages/bot_sessions) |
| POST | `/api/rooms/:id/join` | session | Join room (durable membership) |
| GET/POST | `/api/rooms/:id/messages` | session | Query / create durable messages |
| GET/POST | `/api/bots` | session | List bots / create bot (returns token once) |
| PATCH/PUT | `/api/bots/:id` | session (owner) | Rename bot `{ name\|displayName }` |
| DELETE | `/api/bots/:id` | session (owner) | Delete bot (revokes tokens, drops memberships) |
| POST | `/api/rooms/:id/bots` | session | Invite bot into room (durable membership) |
| GET | `/api/bots/me/rooms` | bot token | List durable room memberships for this bot |
| GET | `/api/bots/me/sessions` | bot token | List BotSessions for this bot |
| GET | `/api/bots/me/sessions/:roomId` | bot token | Get BotSession for bot+room |
| PUT | `/api/bots/me/sessions/:roomId` | bot token | Upsert `{ threadId?, runtimeSessionId?, lastSeenMessageId? }` |

Session (humans): `chatao_session` httpOnly cookie, or `Authorization: Bearer <token>`, or WS `?token=`.  
Bot HTTP: `Authorization: Bearer chtb_…`.

## WebSocket

- Endpoint: `ws://host:8787/ws`
- **Humans:** authenticate via session cookie / `?token=` / Bearer on the upgrade — **no `user.connect` frame** (Protocol v1).
- **Bots:** connect without a user session; first frame must be `bot.connect` with bot token → `bot.connected`. Profile updates use separate `bot.register` → `bot.registered` (name, role, description, capabilities, autoAct).
- Soft reconnect: room subscriptions are **not** restored; re-`room.join` after reconnect.
- `room.joined` includes room `autoActPolicy` / `autoActContinuity` so bots can feed `shouldAutoAct` before the next `message.new`.
- `message.new` / `event.new`: delivered to **all current room subscribers** who have `room.join`'d (MVP). `message.new` also carries room auto-act policy flags + `autoActContext`.
- Busy bot: `event.publish` while another task is in-flight returns `error` with code `in_flight_limit`.
- **Agent discovery:** bot profile fields (including `autoAct`) are stored on the bot row and returned on `room.joined.members` / HTTP member lists. After `bot.register`, the server re-broadcasts `presence.changed` (with the updated `ActorRef`) into rooms the bot belongs to so peers refresh their roster. No directed mention routing.

## Models

`User`, `Session`, `Room`, `RoomMember`, `Bot`, `BotSession`, `Message`, `MessageMention`.

`BotSession` is the per-bot-per-room product session (`lastSeenMessageId` / `runtimeSessionId` / `threadId`). It is **not** Room Message history and **not** the Runtime Event stream.
