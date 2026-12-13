# Phase 3 — Mention + multi-bot collaboration

Structured Mentions (`MessageMention`) drive routing and auto-act. All room subscribers receive public `message.new`; bots **auto-act only when mentioned**, subject to anti-noise rules.

## Architecture Review scene (MVP stand-in)

Claude runtime is not required yet. Phase 3 proves the pattern with:

| Actor | Role |
| --- | --- |
| Human | Starts the chain with a structured `@Relay` mention |
| **Relay** | Claude-stub — on human mention, `@Echo`; on Echo re-mention, continues publicly |
| **Echo** | Validates / echoes; structured-mentions the sender so Relay can continue |

Chain: **Human → Relay → Echo → Relay** (all public room messages).

## Anti-noise (enforced)

| Rule | Where |
| --- | --- |
| No self-trigger | `shouldAutoAct` + bot handlers |
| One in-flight task per bot per room | Bot-local `inFlight` set (`ProtocolLimits.maxInFlightTasksPerBotPerRoom = 1`); server also errors on busy `event.publish` |
| Collaboration chain cap (~10) | Server tracks depth per `correlationId`, advertises `message.new.collaborationDepth`; bots pass it into `shouldAutoAct` |
| Continuity (until the human @s someone else) | Human↔bot only: `room_active_interlocutors` + `message.new.autoActContext` |
| One reply per inbound message | Server claim `(bot id, replyToMessageId)`; lost claim → `reply_already_sent` |
| Idempotency | `clientMessageId` / envelope id unique per room; retries replay without bumping depth |

**Reply policy:** bot `autoAct` (`mention`\|`always`) after the room override (`always`\|`mention`\|`decide`), resolved in `shouldAutoAct`. A room with a flow is `mention` only. Duty chooses `@` targets. See [`protocol-v1.md`](protocol-v1.md) §7.

## Run smoke

```bash
npm install && npm run build
npm run dev:server
# other terminal:
npm run smoke:collab
```

Also keeps Phase 2 Echo-only smoke: `npm run smoke:echo`.

## Long-running bots

```bash
# Echo
CHATAO_BOT_TOKEN=… CHATAO_ROOM_ID=… CHATAO_BOT_ROLE=echo npm run dev:taobot

# Relay (point at Echo's bot id)
CHATAO_BOT_TOKEN=… CHATAO_ROOM_ID=… CHATAO_BOT_ROLE=relay \
  CHATAO_PEER_BOT_ID=bot_… CHATAO_BOT_NAME=Relay npm run dev:taobot
```

## Follow-ups (Phase 4+)

Phase 4 lands runtime adapters + `BotSession` — see [`runtimes-phase4.md`](runtimes-phase4.md). Still open:

- Replace Relay with live Claude in the Architecture Review smoke when CLI is present
- `@chatao/sdk` packaging
- Durable collaboration depth across server restarts (in-memory today)
- Richer busy UX when a mention arrives while a bot is mid-task
