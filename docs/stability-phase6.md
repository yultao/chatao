# Phase 6 — Stability + developer access

## Delivered

| Area | What landed |
| --- | --- |
| Bot tokens | `bot_tokens` table; HTTP create / list / revoke; legacy hash migration |
| Room permissions | WS send/publish require durable membership **and** live `room.join` |
| Heartbeat / reconnect | Client exponential backoff; hub announces `offline` on detach / timeout |
| ACK / idempotency | `RoomMessage.clientMessageId` echoed; SDK `sendMessageAndWait` |
| Timeouts | `ProtocolLimits.executionTimeoutMs` / `sendAckTimeoutMs`; taobot runtime timeout → `event.failed` |
| SDK | `packages/sdk` (`@chatao/sdk`) |
| Example | `examples/echo-bot` (SDK-only); `apps/taobot` remains the full host |
| Docker | `docker-compose.yml` + server/client Dockerfiles |
| Docs | `docs/sdk.md`, protocol token/limit updates |

## Docker how-to

```bash
# Server only (API + WS on :8787)
docker compose up --build server

# Server + static client UI (:8080 proxies /api and /ws)
docker compose --profile ui up --build
```

Health: `GET http://localhost:8787/api/health`

Data volume: `chatao-data` → `/data/chatao.sqlite` in the server container.

## Known gaps (honest)

- No multi-tenant ACL / invite-only rooms (join is still create-on-join for anyone authenticated).
- Event stream is ephemeral (not durable); no replay API.
- Soft reconnect does not restore room subscriptions server-side (clients must re-`room.join`).
- Agentao / Claude Code adapters still need live credentials / CLI to be more than stubs.
- SDK is TypeScript/Node only; other languages implement Protocol directly.
- No automated CI Docker publish; compose is local/dev oriented.
- Human WS still authenticates via session cookie / `?token=` (no `user.connect` frame).
