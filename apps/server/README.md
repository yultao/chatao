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
| User | `admin` | role `admin`, password `1234` |
| User | `guest` | role `user`, password `1234` |
| Room | `room_seed_english` (`English`) | `visibility=public`, `autoActPolicy=always`; process `autoAct=always` |
| Bot | `bot_seed_proof` / `clip` / `bloom` / `rephrase` / `han` / `eng` | English invites; role, duty, capabilities, and reply policy seeded on the bots row |
| Room | `room_seed_hub` (`Hub`) | `visibility=public`, `autoActPolicy=mention`; process `autoAct=mention` |
| Bot | `bot_seed_lead` / `hub_scout` / `crafter` / `critic` | Hub invites; role, duty, capabilities, and reply policy seeded on the bots row |
| Room | `room_seed_chain` (`Chain`) | `visibility=public`, `autoActPolicy=mention`, flow id `flow_seed_chain` (Chain code rewrites Brief → Outline → Compose → Polish); process `autoAct=mention` |
| Bot | `bot_seed_brief` / `outline` / `compose` / `polish` | Chain invites; role, duty, capabilities, and reply policy seeded on the bots row |
| Room | `room_seed_collect` (`Collect`) | `visibility=public`, `autoActPolicy=mention`, flow id `flow_seed_collect` (`applyCollectFlow`); process `autoAct=mention` |
| Bot | `bot_seed_dispatch` / `survey` / `review` | Collect invites; role, duty, capabilities, and reply policy seeded on the bots row |
| Room | `room_seed_dev_team` (`Dev Team`) | `visibility=public`, `autoActPolicy=mention`; process `autoAct=mention` |
| Bot | `bot_seed_designer` / `developer` / `tester` | Dev Team invites; role, duty, capabilities, and reply policy seeded on the bots row |
| Room | `room_seed_doc_analysis` (`Docs`) | `visibility=public`, `autoActPolicy=mention`; process `autoAct=mention` |
| Bot | `bot_seed_reader` / `questioner` | Docs invites; role, duty, capabilities, and reply policy seeded on the bots row |

Deterministic bot tokens (local-only — **do not use in production**):

```text
chtb_local_dev_proof_do_not_use_in_prod
chtb_local_dev_clip_do_not_use_in_prod
chtb_local_dev_bloom_do_not_use_in_prod
chtb_local_dev_rephrase_do_not_use_in_prod
chtb_local_dev_han_do_not_use_in_prod
chtb_local_dev_eng_do_not_use_in_prod
chtb_local_dev_lead_do_not_use_in_prod
chtb_local_dev_hub_scout_do_not_use_in_prod
chtb_local_dev_crafter_do_not_use_in_prod
chtb_local_dev_critic_do_not_use_in_prod
chtb_local_dev_brief_do_not_use_in_prod
chtb_local_dev_outline_do_not_use_in_prod
chtb_local_dev_compose_do_not_use_in_prod
chtb_local_dev_polish_do_not_use_in_prod
chtb_local_dev_dispatch_do_not_use_in_prod
chtb_local_dev_survey_do_not_use_in_prod
chtb_local_dev_review_do_not_use_in_prod
chtb_local_dev_designer_do_not_use_in_prod
chtb_local_dev_developer_do_not_use_in_prod
chtb_local_dev_tester_do_not_use_in_prod
chtb_local_dev_reader_do_not_use_in_prod
chtb_local_dev_questioner_do_not_use_in_prod
```

One-command local start: `npm run bootstrap:local` (see root README). Copy-paste bot commands set `CHATAO_BOT_NAME` / `ROLE` / `DESCRIPTION` / `CAPABILITIES` (+ optional `AUTO_ACT`) from `scripts/emit-english-bot-env.ts` / `scripts/emit-hub-bot-env.ts` / `scripts/emit-chain-bot-env.ts` / `scripts/emit-collect-bot-env.ts` / `scripts/emit-dev-team-bot-env.ts` / `scripts/emit-doc-analysis-bot-env.ts` — server seed does not define behavioral profile.

**Reset after catalog changes:** wipe the SQLite file so old rooms/bots disappear:

```bash
rm -f apps/server/data/chatao.sqlite
# or: CHATAO_DB=/tmp/chatao-fresh.sqlite npm run dev:server
```

Boot retires prior seed room/bot ids and leftover non-seed users (`RETIRED_LEGACY_USERNAMES`, currently `yultao`) plus their owned rooms/bots/memberships. Admin + guest + English / Hub / Chain / Collect / Dev Team / Docs rooms + twenty-two bot token stubs remain. Every seeded room, bot, and flow is owned by admin. A clean wipe is still the nuclear reset. Rooms have a `visibility` column (`public` | `private`); users see public + own private, admins see all.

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
