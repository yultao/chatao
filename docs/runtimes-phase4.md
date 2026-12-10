# Phase 4 — Runtime adapters + sessions

Runtimes behind taobot, durable **BotSession** per bot+room, and a clear split between **Room Message** history and the **Runtime Event** stream.

## Runtimes

| Runtime | Role (`CHATAO_BOT_ROLE`) | Live when | Otherwise |
| --- | --- | --- | --- |
| **Echo** | `echo` (default) | Always | — |
| **Agentao** | `agentao` | `AGENTAO_API_KEY` set **and** live HTTP client implemented | Scaffold + stub reply; clear TODOs |
| **Claude Code** | `claude` | `claude` CLI on PATH (or `CLAUDE_CODE_BIN`) | Scaffold; `smoke:claude` exits 0 with **SKIP** |
| Relay (Phase 3) | `relay` | Always (Claude-stub stand-in) | Not a RuntimeAdapter |

Adapters live in `apps/taobot/src/runtimes/`. The host (`runtime-host.ts`) applies auto-act, lastSeen resume, `event.publish`, and `message.send`.

### Separation of streams

| Stream | Wire | Durable? | Used for |
| --- | --- | --- | --- |
| Room Message history | `message.send` → `message.new` | Yes (`messages` table) | Public chat |
| Runtime Event stream | `event.publish` → `event.new` | No (MVP fan-out only) | thinking / tool_call / tool_result / status / completed / failed |

Echo publishes `thinking` + `completed` on the event stream, then a public reply on the message stream.

## BotSession

Table `bot_sessions` keyed by `(bot_id, room_id)`:

```ts
{ botId, roomId, threadId?, runtimeSessionId?, lastSeenMessageId? }
```

HTTP (bot Bearer `chtb_…`):

| Method | Path |
| --- | --- |
| `GET` | `/api/bots/me/sessions` |
| `GET` | `/api/bots/me/sessions/:roomId` |
| `PUT` | `/api/bots/me/sessions/:roomId` body: `{ threadId?, runtimeSessionId?, lastSeenMessageId? }` |

On join, taobot loads the session and seeds a seen-set from room history up to `lastSeenMessageId`, so a restart does not re-act on prior mentions. Claude stores CLI session continuity in `runtimeSessionId`.

## Env requirements

### Always

- `CHATAO_BOT_TOKEN`, `CHATAO_ROOM_ID`
- Optional: `CHATAO_URL`, `CHATAO_BOT_NAME`, `CHATAO_BOT_ROLE`

### Agentao (optional)

- `AGENTAO_API_KEY` — required for any live call (never invent)
- `AGENTAO_API_BASE_URL` — optional base URL override
- `AGENTAO_AGENT_ID` — optional agent id

### Claude Code (optional)

- CLI binary on PATH, or `CLAUDE_CODE_BIN`
- `CLAUDE_CODE_ARGS` — extra CLI args
- `ANTHROPIC_API_KEY` — only if the installed CLI needs it

## Run

```bash
npm install && npm run build
npm run dev:server

# Echo session proof (restart + lastSeen):
npm run smoke:sessions

# Claude — live if CLI present, else honest SKIP:
npm run smoke:claude

# Prior smokes still work:
npm run smoke:echo
npm run smoke:collab
```

Long-running:

```bash
CHATAO_BOT_TOKEN=chtb_… CHATAO_ROOM_ID=room_… CHATAO_BOT_ROLE=echo npm run dev:taobot
CHATAO_BOT_TOKEN=chtb_… CHATAO_ROOM_ID=room_… CHATAO_BOT_ROLE=claude npm run dev:taobot
CHATAO_BOT_TOKEN=chtb_… CHATAO_ROOM_ID=room_… CHATAO_BOT_ROLE=agentao npm run dev:taobot
```

## Gaps / next

- Implement live Agentao HTTP client once a real base URL + key are provisioned
- Prove Claude continuous work + resume on a machine with the CLI installed
- `@chatao/sdk` packaging; client UI for event stream chrome
