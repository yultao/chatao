# Chatao Protocol v1

Language-agnostic wire contract for the Multi-Agent Chatroom. Humans and bots share rooms over WebSocket using a single envelope shape. TypeScript types and JSON Schema live in `packages/protocol` (`@chatao/protocol`). The protocol package **must not** depend on the server or client.

**Version:** `1.0` (`PROTOCOL_VERSION`)  
**Transport:** WebSocket, text frames containing JSON envelopes  
**Status:** Draft for review before Server implementation

---

## 1. Goals

- One contract that Claude-backed bots, Baotao, and future Java/Python bots can implement without sharing runtime code.
- Clear separation of **Room Message history** (durable chat) vs **Runtime Event stream** (thinking / tools / status).
- Structured **mentions** (IDs), not string-only `@name` parsing, for routing and auto-act.
- Anti-noise defaults so bot↔bot collaboration stays bounded.

---

## 2. Envelope

Every protocol frame is an **Envelope**:

```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "type": "message.send",
  "timestamp": "2026-12-10T04:00:00.000Z",
  "payload": {},
  "correlationId": "optional-root-task-id",
  "roomId": "optional-room-id",
  "senderId": "optional-actor-id"
}
```

| Field | Required | Description |
| --- | --- | --- |
| `id` | yes | Unique message id (UUID recommended). Used for idempotency and error correlation. |
| `type` | yes | Discriminant string (see §3). |
| `timestamp` | yes | ISO-8601 UTC when the sender created the envelope. |
| `payload` | yes | Type-specific object (may be empty for heartbeat). |
| `correlationId` | recommended | Links replies, runtime events, and collaboration chains to a root task/message. Bots SHOULD set this for any work they start or continue. |
| `roomId` | when room-scoped | Routing hint; required on room-scoped types. Server may also read room from payload. |
| `senderId` | optional | Client hint only; **server overwrites/validates** from the authenticated session. |

JSON Schema: `packages/protocol/schemas/envelope.schema.json`

---

## 3. Message types

Constants are exported as `MessageTypes` from `@chatao/protocol`.

### 3.1 Auth / connect

| Type | Direction | Purpose |
| --- | --- | --- |
| `bot.connect` | Bot → Server | Authenticate the WebSocket with a bot token; optionally resume a session. |
| `bot.connected` | Server → Bot | Connection accepted; returns `botId`, `sessionId`, `protocolVersion`. |

**`bot.connect` payload**

```json
{
  "token": "<bot-token>",
  "protocolVersion": "1.0",
  "botId": "optional-claimed-id",
  "resumeSessionId": "optional-prior-session"
}
```

Human clients use a separate auth path (e.g. HTTP session / cookie then WS upgrade, or a future `user.connect`). Protocol v1 only specifies **bot** connect on the wire; the server may accept user WS after HTTP auth without a `bot.connect` frame.

### 3.2 Bot registry

| Type | Direction | Purpose |
| --- | --- | --- |
| `bot.register` | Bot → Server | Announce runtime identity. Name, avatar, duty, capabilities, and reply policy are managed in the server database. |
| `bot.registered` | Server → Bot | Ack with canonical `ActorRef` (`kind: "bot"`) including discovery fields. |

**`bot.register` payload**

```json
{
  "runtime": {
    "implementation": "openai-bot",
    "baseUrl": "http://127.0.0.1:11434/v1",
    "model": "optional",
    "params": { "mode": "live" }
  }
}
```

`bot.register` accepts only optional runtime. Name, avatar, duty (`description`), capabilities, and reply policy (`autoAct`) are managed in the server database once the bot exists there — set by the owner HTTP API / client — and ignored if an old client still sends them. `bot.registered` echoes the server profile. After a successful register, the server re-fans `presence.changed` into rooms the bot already belongs to so peers refresh their local roster. `runtime` is bot-reported identity only (implementation / baseUrl / model / safe params) — omit secrets, API keys, and local paths; the UI shows type, base URL, and model read-only. Empty values stay empty. A bot reads its own duty from `bot.registered` and uses that as the standing prompt. Peer rosters show name and capabilities only, not duty.

### 3.3 Rooms

| Type | Direction | Purpose |
| --- | --- | --- |
| `room.join` | Client\|Bot → Server | Join / subscribe; may request history bootstrap. |
| `room.joined` | Server → Client\|Bot | Confirmed; may include `members`, recent `history`, in-flight `activeEvents` (thinking/status chrome), and the joining human's `activeBot`. |
| `room.leave` | Client\|Bot → Server | Leave the room. |
| `room.left` | Server → Client\|Bot | Leave confirmed or forced. |

### 3.4 Durable chat messages

| Type | Direction | Purpose |
| --- | --- | --- |
| `message.send` | Client\|Bot → Server | Publish a chat message into a room. |
| `message.new` | Server → Room subscribers | Fan-out of an accepted, durable message (includes optional `collaborationDepth`). |

**`message.send` payload**

```json
{
  "roomId": "room_arch_review",
  "text": "Hey @Helper, take a look.",
  "mentions": [
    { "id": "bot_helper", "kind": "bot", "displayName": "Helper" }
  ],
  "replyToMessageId": "optional-parent-message-id",
  "clientMessageId": "optional-idempotency-key"
}
```

Accepted durable messages fan out as `message.new`. When `clientMessageId` was supplied, the server echoes it on `RoomMessage.clientMessageId` so clients can treat `message.new` as an ACK.

**Attachments.** Files never ride the WebSocket. Upload first over HTTP: `POST /api/rooms/:roomId/attachments` with the raw binary body, `Content-Type` set to the file's mime type, and `X-Filename` set to the percent-encoded filename. Auth is a human session or a bot Bearer token; room membership is required either way. Limit 100 MB, empty bodies rejected. The 201 response is `{ attachment: AttachmentRef }` where `AttachmentRef = { id, filename, mimeType, sizeBytes, kind: 'image' | 'video' | 'file' }`. Then name the ids in `attachmentIds` on `message.send` (or the human `POST /api/rooms/:roomId/messages` body); each id must exist, belong to that room, have been uploaded by the sender, and still be unattached, or the whole send is rejected. Empty `text` is allowed when `attachmentIds` is non-empty. Every `RoomMessage` carries `attachments: AttachmentRef[]` (always an array). Bytes are served at `GET /api/attachments/:id` to a human session or a bot Bearer token, room membership required either way (inline disposition, single-range support) — so a bot member can read files another member attached. Uploads never named by a message are swept at server startup; deleting a message (or clearing/deleting the room) deletes its attachment rows and files.

### 3.5 Runtime events (not chat history)

| Type | Direction | Purpose |
| --- | --- | --- |
| `event.publish` | Bot → Server | Publish thinking / tool / status for a task. |
| `event.new` | Server → interested subscribers | Fan-out of a runtime event. |

**Kinds:** `thinking` | `tool_call` | `tool_result` | `status` | `completed` | `failed` | `custom`

These **must not** be written into Room Message history. UI may show them as ephemeral session chrome: one temporary card per bot, updated as the phase changes (running, thinking, streaming). The server retains at most one latest **active** (non-terminal) event per actor and includes those as `room.joined.activeEvents` so clients can rehydrate that card after a room switch or re-join. A durable message from that bot, or `completed` / `failed`, clears that actor’s in-flight chrome.

### 3.6 Presence (and discovery refresh)

| Type | Direction | Purpose |
| --- | --- | --- |
| `presence.update` | Client\|Bot → Server | Declare `online` \| `offline` \| `away`. |
| `presence.changed` | Server → Room | Member presence changed; `actor` carries current discovery fields. |

Connecting successfully SHOULD imply `online`. Clean disconnect or heartbeat timeout SHOULD flip to `offline`.

**Agent discovery (MVP):** ChatAo stores and fans out participant capability fields only. Collaboration prompts and `@mention` decisions live in `@chatao/sdk`. Peers build a room roster from `room.joined.members`, HTTP member lists, and `presence.changed.actor` (including after `bot.register`). There is no directed mention routing and no `participant.updated` type in v1 — profile refresh reuses presence fan-out.

### 3.7 Heartbeat & errors

| Type | Direction | Purpose |
| --- | --- | --- |
| `heartbeat` | Either | Liveness; either side may send. |
| `error` | Server → Client\|Bot | Protocol or application failure for a prior message. |

**Suggested timing** (`ProtocolLimits`): heartbeat every ~25s; treat connection dead after ~60s without traffic.

**`error` codes (selected):** `unauthorized`, `forbidden`, `not_found`, `invalid_payload`, `unsupported_protocol`, `rate_limited`, `idempotency_conflict`, `in_flight_limit`, `collaboration_chain_limit`, `self_trigger_blocked`, `internal`.

---

## 4. Direction, auth, and routing

### 4.1 Direction

- **Client/Bot → Server:** `bot.connect`, `bot.register`, `room.join`, `room.leave`, `message.send`, `event.publish`, `presence.update`, `heartbeat`.
- **Server → Client/Bot:** `bot.connected`, `bot.registered`, `room.joined`, `room.left`, `message.new`, `event.new`, `presence.changed`, `heartbeat`, `error`.

Bots MUST NOT emit `message.new` or `event.new` directly; they send `message.send` / `event.publish` and the server fans out.

### 4.2 Auth

1. Open WebSocket to the server.
2. Bot sends `bot.connect` with `token` as the **first** protocol message (except optional early `heartbeat`).
3. Server validates token, binds the socket to `botId` + `sessionId`, replies `bot.connected`.
4. Until connected, room/message/event frames are rejected with `error` (`unauthorized`).
5. Token create / list / revoke is out of band via HTTP (`POST /api/bots`, `POST|GET /api/bots/:id/tokens`, revoke endpoints). See `@chatao/sdk` docs.

### 4.3 Routing rules

| Concern | Rule |
| --- | --- |
| Room subscription | Only actors that have successfully `room.join`'d receive room-scoped fan-out for that room. |
| `message.new` delivery | **All** current room subscribers (humans and bots) receive public room messages. |
| Auto-act | Unified in `shouldAutoAct()` only (bot `autoAct` after the room override, plus hard rules). Receiving ≠ acting. No runtime special cases. |
| Server authority | Server validates sender, room membership, payload shape, tracks each human’s active bot, and claims one reply per bot per inbound message. |
| Correlation | When a bot continues a chain, it SHOULD reuse the root `correlationId` on envelopes, durable replies, and events. |

See §7 for the full auto-act scheme.

---

## 5. ActorRef discovery fields

`ActorRef` is the shared member / sender identity:

| Field | Who | Purpose |
| --- | --- | --- |
| `id`, `kind`, `displayName`, `avatarUrl` | user \| bot | Identity / UI |
| `description` | bot (optional) | Standing duty. Server column. The bot uses its own; peer rosters omit it. |
| `capabilities` | bot (optional) | Free-form tags. Server column. |
| `autoAct` | bot (optional) | Reply policy `mention` \| `always` (no bot-level `decide`). Server column. A room `autoActPolicy` can override it. |
| `runtime` | bot (optional) | Safe runtime identity (`implementation`, `baseUrl`, `model`, `params`). Process-reported on `bot.register`. |

Humans typically omit discovery fields. Duty, capabilities, and reply policy are edited on the server (owner HTTP). Runtime is process-reported and not a server setting.

---

## 6. Mentions

Mentions are **structured**, not string-only:

```json
{
  "id": "bot_claude",
  "kind": "bot",
  "displayName": "Claude",
  "range": { "start": 4, "end": 11 }
}
```

- `id` is authoritative for routing and auto-act.
- `displayName` / `@Name` in `text` are for humans; bare `@Name` MUST NOT be the wake/routing source (senders populate `mentions[]` before send).
- Optional annotated text `@Name (id=… kind=bot)` is a redundant structured signal, not a substitute for omitting `mentions[]` on purpose.
- `kind`: `bot` | `user` | `room`.
- Schema: `packages/protocol/schemas/mention.schema.json`.

---

## 7. Who receives vs who auto-acts

**Single gate:** every bot implementation calls only `shouldAutoAct(...)` from `@chatao/protocol`. Do not special-case rooms or runtimes (Glass / Forge / etc.).

### 7.1 Bot profile `autoAct` (default `mention`) and room override

Whether a bot replies is the bot's own `autoAct`, unless the room override says otherwise. `shouldAutoAct` does not strip `@` targets. A room flow, when assigned, replaces mentions before the message is stored (§7.4). Duty text does not name that next hop.

| Bot `autoAct` | Behavior when the room is `decide` |
| --- | --- |
| `mention` | Structured `@`, or later human messages without `@` until that human `@`s someone else |
| `always` | Every non-bot message that does not @ someone else, plus a peer `@` (a human @ of one bot wakes only the mentioned bots) |

Stored on the bots row (`autoAct`) and returned on `bot.registered` and room member lists. Seed and the owner HTTP API write it. `bot.register` and `CHATAO_BOT_AUTO_ACT` do not. Legacy `never` / `off` / `none` and retired bot-level `decide` parse as `mention` when reading a stored row. HTTP create/update accept only `always` or `mention`.

Room `autoActPolicy` is an override, not a second copy of the bot setting. It is stored on the room, editable in room settings, and carried on `room.joined` (`autoActPolicy`) and `message.new` (`roomAutoActPolicy`).

| Room `autoActPolicy` | Effect |
| --- | --- |
| `always` | Force every bot in the room to `always`. This outranks a bot set to `mention` |
| `mention` | Force every bot in the room down to `mention` (formerly `mention_only`) |
| `decide` | Do not override. Each bot uses its own `always` or `mention` (formerly room `default` / `bots_decide`; stored `open` also reads as `decide`) |

New rooms default to `decide`. Seeded Glass is `decide` (its bots are `always`). Chain, Collect, Check, Devs, Minutes, Specs, Design, Pulls, and Robotao are `mention`. Leftover stored names are rewritten on read (`open` → `decide`, `mention_only` → `mention`, `bots_decide` and old room `default` → `decide`). Stored `always` stays `always`. Those old strings are not public API names and are rejected by the API. A bot that is not a member is not woken.

Room collaboration is one mode at a time. Smart mode stores no flow (`flowId` null) and one of `always`, `mention`, or `decide` (settings labels always, mentions, bots). That selection with `flowId` null succeeds, and model mentions stand. Manual mode requires a flow id; a blank flow id is incomplete. Assigning a flow sets `autoActPolicy` to `mention`. `always` and `decide` are rejected while a flow id remains. Choosing Smart mode, including always, clears `flowId`. There is no separate clear-flow control. The sidebar room icon shows the smart choice, or the selected flow's icon.

### 7.2 Continuity (human-only, until the human @s someone else)

For a `mention` bot, a **human** message addresses that bot without `@` if:

1. `replyToMessageId` points at that bot’s durable message → `autoActContext.replyToBotId`, and this message does not `@` someone else, or
2. That bot is the human’s **active bot** for `(roomId, humanUserId)` → `autoActContext.activeBotId`

**Follow until a different @.** After a human `@`s a bot (or replies to a bot message), later messages from that human with no `@` keep waking that bot. There is no one-message cap and no TTL.

**Ends.** Continuity ends on the human’s next message that `@`-mentions someone else — another person, or another bot. That message is not a follow-up for the previous bot. An `@` of a bot starts continuity with the first mentioned bot. An `@` of a person and no bot clears the active bot. The human’s own `@` of themselves does not end it. A room `@` does not end it.

**Breaks.** Continuity for that human also clears if someone else speaks in the room (another human, or a bot that is not their active bot).

**Peer bots never use continuity.** A bot message wakes another bot only via structured `@`: explicit `mentions[]` (id + kind, optional display name) and optionally redundant id/kind-annotated text (`@Name (id=… kind=bot)`). Bare `@DisplayName` is **not** a wake signal — UI and SDK send helpers must populate `mentions[]` before `message.send` (server does not roster-guess). Reply-to / active-bot must not re-wake a prior assigner when peer A `@`s peer B (e.g. Developer `@Tester` while replying to Designer — only Tester wakes).

**Active bot store** (server table `room_active_interlocutors`): one bot per `(room, human)`.

| Event | Update |
| --- | --- |
| Human @mentions bot(s) | Active ← first mentioned bot. Previous continuity ends when that bot is different |
| Human replies to a bot message (no @ of someone else) | Active ← that bot |
| Human plain message (no @ of someone else) | Advertise prior `activeBotId` on this `message.new`, and **keep** the active bot |
| Human @mentions another person (no bot) | Do not advertise the prior bot; **clear** |
| Human @mentions a different bot | Do not advertise the prior bot; active switches to the first mentioned bot |
| Bot posts in the room | Does **not** grant continuity; leaves its human’s active row alone if it is that active bot; otherwise clears other humans’ rows when it is “someone else” |
| Someone else speaks | Clear interrupted humans’ active bots |

`room.joined` may include `activeBot: { id, displayName? }` for the joining human while continuity is still open.

`message.new` carries:

```json
{
  "autoActContext": { "replyToBotId": "bot_…", "activeBotId": "bot_…" }
}
```

`activeBotId` is the prior active bot (snapshot **before** this message’s updates).

### 7.3 `shouldAutoAct` inputs (canonical)

```ts
shouldAutoAct({
  botId,
  sender,
  mentions,
  botAutoAct,           // mention | always
  roomPolicy,           // always | mention | decide  (from message.new.roomAutoActPolicy)
  autoActContext,       // { replyToBotId?, activeBotId? }
  // or flat: replyToBotId, activeInterlocutorBotId
  collaborationDepth,
  hasInFlightTaskInRoom,
})
```

`message.new` also carries the override:

```json
{ "roomAutoActPolicy": "mention" }
```

Hard rules (always applied, not written into duty text): continuity is human↔bot only; a bot never wakes itself (own message, and a sender's `@` of itself is ignored); collaboration chain depth cap; one durable reply per bot per inbound message (claimed at send). Effective `always` (bot or room) does not treat a peer message without `@` as a continuation, and a non-bot message that @s someone else does not wake unmentioned always bots. A room `mention` override still allows human follow-ups without `@` until that human `@`-mentions someone else. A room `always` override wakes every member bot, including one set to `mention`.

```
Human sends message with mentions: [one bot]
        │
        ▼
Server persists RoomMessage → broadcasts message.new
        │
        ├─► Human UIs: render in chat history
        ├─► Another bot socket: receives message.new (aware) but does NOT auto-act
        └─► Mentioned bot: receives message.new AND shouldAutoAct → starts task
                │
                ├─► event.publish (thinking, tool_*)  → event stream only
                └─► message.send (public reply, maybe @ the other bot)
                        │
                        └─► Other bot: mentioned → auto-acts (if anti-noise allows)
```

Acceptance scene target: a human @-mentions one bot, that bot may @ another, and the mentioned bot auto-acts. All public.

### 7.4 Room flow

A room stores only a flow id (`flowId`), or none. It does not store who has replied, which step is current, or how to pick edges. It does not interpret a graph.

Every flow is a graph: bot nodes, one optional human node, optional system nodes, and directed edges, edited on the Flows page — a drag-and-drop canvas (drag nodes, draw edges from handles, click a node/edge for its Joiner / Decisioner rules / max-rounds / condition inspector) with the table editor as a fallback view over the same draft. A node may carry `position: {x, y}` for canvas layout; the executor ignores it, and positionless graphs are auto-laid-out in the editor. On `message.send`, before the message is stored, the server rewrites mentions from the selected flow's graph. No flow means the model's mentions stand. Assigning a flow sets the room reply policy to `mention`.

Graph rewrite:

- When the sender is a node, mentions become exactly that node's outgoing targets (one structured mention per target). A human target becomes the room's user members. No outgoing edges clears peer mentions and keeps user and room mentions. A sender who is not a node is left unchanged. Edges may fan out and point back.
- A system node (`kind: 'system'`, `systemOp: 'join'`) is a non-AI Joiner: no registration, membership, or duty. It needs at least two inbound edges, all from bots, and exactly one outgoing edge to a bot, the human, or a Decisioner. Worker replies into it clear peer mentions and wake nobody; the reply that completes the round (every inbound bot has replied since the Joiner's previous system message) makes the server store and broadcast one system message — sender kind `system`, id = node id, display name `Joiner` — bundling the round's human ask and each inbound bot's latest reply under `[Joiner complete] Collected N replies.`, mentioning the outgoing target. A duplicate worker reply in the same round does not refire it, and there is no timeout.
- A system node with `systemOp: 'decision'` is a non-AI Decisioner: exactly one inbound edge (bot or system — a Joiner may feed it, in which case it evaluates the Joiner bundle), at least two conditional outgoing edges to bots/the human with unique labels including exactly one `else`, and `rules: [{label, expression}]` whose labels exactly match the non-`else` edge labels. A send into it clears peer mentions; the server evaluates the rules in order against the upstream output — fields from its last ```json fenced block, plus `text` (the full upstream text) — and stores/broadcasts one system message (sender kind `system`, id = node id, display name `Decisioner`) of the form `[Decisioner] <label> — <reason with actual values>` packaging the upstream output and mentioning the branch target. The rule DSL (hand-written parser, no eval) supports field comparisons against number/string/boolean literals (`>= <= > < == !=`), `text contains/not contains/startsWith/endsWith "str"`, `lines(text)`/`words(text)`/`length(text)` numeric comparisons, and `and`/`or`/parentheses. A missing or wrong-typed field makes that comparison false with a note; no rule matching (including a missing/unparseable json block) takes the `else` edge with the reason noted. `maxRounds` on a Decisioner caps repeated same-label routes to a bot since the last human message; beyond the cap the `else` edge is taken with a `(<label> limit reached)` note.
- Legacy: a bot node marked `join: 'all'` is an aggregator. It is mentioned only by the reply that completes its join: every bot with an edge into it has replied since it last spoke. Earlier replies clear peer mentions and wake nobody, and a worker speaking again does not mention it twice. Progress is recomputed from messages already stored; no waiting list is kept. A human sender is not gated by the barrier.
- When an aggregator speaks after its join completed, that message is its summary: it addresses its outgoing targets except the bots it collected from. A dispatcher that is its own aggregator therefore clears peer mentions on the summary and fans out again on its next message.
- Legacy: a bot's outgoing edges may be conditional instead of unconditional: every edge carries a `condition` label, labels are unique per sender (stored lowercase), and exactly one is `else`. The sender selects the branch by ending its message with a `ROUTE: <label>` line (last such line wins, label match is case-insensitive); only the matching target is mentioned. A missing or unrecognized label takes the `else` edge. Mixing conditional and unconditional outgoing edges from one node is invalid, as are conditions on the human node. Join gating still applies to the selected target.
- `maxRounds` on a conditional bot node caps loops the same way (same non-`else` ROUTE label to a bot target since the last human message, then `else` with a `(<label> limit reached)` note appended). The count is recomputed from stored messages; a new human message resets it. `maxRounds` must be a positive integer and is only valid on a bot or Decisioner node.

Example graphs (created through the HTTP API; the public server does not seed them):

- **Chain**. Brief → Outline → Compose → Polish. Polish has no outgoing edge: it clears peer (bot) mentions and keeps user and room mentions, and that reply is the summary the human sees. No human node, so a human send keeps its own mentions.
- **Check**. Quality gate: human → Worker → Checker → Decisioner (`sys_decision_check`, `maxRounds: 3`, rules `pass: verdict == "PASS"`, `revise: verdict == "FAIL"`), with conditional edges Decisioner --[pass]--> human, Decisioner --[revise]--> Worker, Decisioner --[else]--> human. Checker ends its message with a ```json block `{"verdict":"PASS"|"FAIL","feedback":"..."}` and does not present the final result; the Decisioner routes on the verdict, a missing/invalid verdict takes `else` to the human, and a fourth revise since the last human message also takes `else` with a `(revise limit reached)` note. An unedited Check flow still holding an older graph (ROUTE-branching Checker or score-rules Decisioner) is migrated to this graph in place on startup; an edited flow is left untouched.
- **Collect**. One phase per bot: human → Dispatcher → Survey / Researcher → Joiner (`sys_join_collect`, system) → Reviewer → human. A human send routes to Dispatcher; Dispatcher's reply fans out along the edges whatever the model mentioned; the first worker reply wakes nobody, the second completes the Joiner, whose system message bundles the ask and both replies and mentions Reviewer; Reviewer's summary mentions the human. An existing Collect flow that still exactly matches an older graph (legacy Dispatch-joiner, or Reviewer `join: 'all'`) is migrated to this graph in place on startup (same flow id and room assignment); an edited flow is left untouched.

The rewrite does not choose whether a bot replies. A room with a flow is `mention`, so the override is mention-only. The four hard rules stay: human↔bot continuity only, a bot never wakes itself, the turn/depth cap, and one reply per bot per inbound message.

Duty text describes what the step does. The global collaboration instruction does not name the next hop.

A fresh public server has no rooms, bots, or flows. Create them through the HTTP API or the client. An admin can rename, edit, and delete rooms, bots, and flows, including Chain, Collect, and Check once those exist. The guarded legacy-Collect and legacy-Check graph migrations above still run on startup for matching stored graphs.

---

## 8. Anti-noise rules

| Rule | Default |
| --- | --- |
| No self-trigger | A bot MUST NOT auto-act on its own durable `message.new`, and a sender's `@` of itself is ignored. |
| One in-flight task per bot per room | Cap = `1` (`ProtocolLimits.maxInFlightTasksPerBotPerRoom`). Further mentions while busy → ignore or `error` `in_flight_limit` (server policy). |
| Collaboration chain cap | Max ~**10** bot↔bot auto-act hops under one `correlationId` (`maxCollaborationChainDepth`). Beyond that: stop auto-act; optional `error` `collaboration_chain_limit`. |
| One reply per inbound message | Before persisting a bot reply, the server atomically claims `(bot id, replyToMessageId)`. Claim won → send. Claim lost → `error` `reply_already_sent` and the bot stops. A failed insert rolls the claim back so a retry can proceed. Restarts and duplicate delivery hit the same claim. Same `clientMessageId` is still a silent replay (`idempotency_conflict`), checked before the claim. |
| Message id idempotency | Retries of `message.send` with the same `clientMessageId` (or envelope `id` if omitted) in a room MUST NOT create duplicate durable messages. Conflict → `idempotency_conflict` or silent replay of the original `message.new`. |

Depth counting: root human (or non-auto) message = depth `0`. Each bot reply that causes another bot to auto-act increments depth by 1 along that correlation chain.

---

## 9. Room Message history vs Runtime Event stream

| | Room Message history | Runtime Event stream |
| --- | --- | --- |
| Wire | `message.send` → `message.new` | `event.publish` → `event.new` |
| Durable | Yes (persisted; returned on `room.joined` history) | No requirement to persist long-term (session/ephemeral OK) |
| Contents | User/bot chat text + structured mentions | `thinking`, `tool_call`, `tool_result`, `status`, `completed`, `failed`, … |
| UI | Main transcript | Side status / agent chrome; **not** mixed into history as chat rows |
| Triggers auto-act | Yes (via mentions on durable messages) | No |

Bots SHOULD emit progress on the event stream and only post final (or meaningful intermediate) natural-language results as `message.send`.

---

## 10. Heartbeat & reconnect

1. After `bot.connected`, either side may send `heartbeat` periodically (~25s).
2. If the server sees no frames for ~60s, it MAY close the socket and mark presence `offline`.
3. On reconnect, bot sends `bot.connect` again; MAY set `resumeSessionId` from the prior `bot.connected`.
4. Reconnect does **not** automatically restore room membership unless the server documents resume semantics; bots SHOULD re-`room.join` after connect.
5. In-flight tasks: bot-local; after resume the bot MAY republish `event.publish` with the same `correlationId` / `taskId`. Durable messages remain idempotent via message ids.

---

## 11. Soft limits (v1 defaults)

| Limit | Value |
| --- | --- |
| `maxCollaborationChainDepth` | 10 |
| `maxInFlightTasksPerBotPerRoom` | 1 |
| `heartbeatIntervalMs` | 25000 |
| `heartbeatTimeoutMs` | 60000 |
| `defaultHistoryLimit` | 50 |
| `executionTimeoutMs` | 60000 |
| `sendAckTimeoutMs` | 15000 |

Exported as `ProtocolLimits` in `@chatao/protocol`.

---

## 12. Package layout

```
packages/protocol/
├── package.json          # @chatao/protocol
├── schemas/              # JSON Schema (envelope, mention, message-send, …)
├── src/
│   ├── index.ts
│   ├── envelope.ts
│   ├── message-types.ts
│   ├── actors.ts
│   ├── mentions.ts
│   ├── payloads.ts
│   ├── messages.ts
│   └── routing.ts        # shouldAutoAct, messageIdempotencyKey
└── README.md
```

Monorepo (MVP):

```
chatao/
├── apps/client/          # React + Vite (placeholder in this PR)
├── apps/server/          # Node + TS (placeholder in this PR)
├── packages/protocol/    # this contract
├── docs/protocol-v1.md
└── package.json          # npm workspaces
```

---

## 13. Out of scope for Protocol v1

- Full Server, Taobot, Claude adapters, or client UI behavior
- DMs, file upload, multi-tenant ACL, bot marketplace
- Binary WS frames, protobuf, or compression profiles
- Guaranteed at-least-once event stream persistence
- Server-side mention routing (`message.mentioned`) or collaborator selection
- Full Role vs Agent vs Participant IAM (room-scoped display identity beyond bot profile)

---

## 14. Open design questions

See the PR description / Project notes for items still open with the user (human WS auth shape, event subscriber ACL, exact in-flight busy UX, resume membership).
