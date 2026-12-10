# Server Phase 1 — Foundation

Implements Auth, Rooms, Messages, Bot registry, and WebSocket fan-out against `@chatao/protocol`.

## Locked protocol choices (MVP)

| Topic | Choice |
| --- | --- |
| Human WS auth | HTTP session cookie / Bearer / `?token=` on upgrade — **no `user.connect`** |
| `event.new` delivery | All current room subscribers who have `room.join`'d (same as `message.new`) |
| In-flight busy | Explicit `error` with code `in_flight_limit` |
| Soft reconnect | Room subscriptions are socket-local; clients/bots **must re-`room.join`** |
| Bot auth vs profile | Separate `bot.connected` (auth) and `bot.registered` (profile ack) |

## Gaps vs full Protocol v1

Intentionally deferred (later phases):

- Auto-act orchestration / mention chain depth enforcement on the server
- Per-bot-per-room Session product surface beyond `sessionId` on `bot.connected`
- Presence offline fan-out on abrupt disconnect (heartbeat timeout closes socket; room presence may lag)
- Rate limiting, token rotation UI, ACL beyond room membership
- Guaranteed event-stream persistence
- Full Taobot / Echo / Claude adapters

## Run

See [`apps/server/README.md`](../apps/server/README.md).
