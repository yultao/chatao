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
├── taobots/
│   ├── echo-bot/             # Minimal SDK-only Echo
│   ├── openai-stream-bot/    # OpenAI streaming Completions via SDK
│   ├── cursor-agent-bot/     # Cursor CLI (agent) via SDK
│   └── claude-code-bot/       # Claude Code CLI via SDK
├── scripts/
│   ├── dev-up.sh                       # One-command local bootstrap
│   ├── emit-english-bot-env.ts         # English-room bot bootstrap duties
│   ├── emit-hub-bot-env.ts             # Hub orchestrator openai-stream duties
│   ├── emit-chain-bot-env.ts           # Chain openai-stream duties (handoff is the room flow)
│   ├── emit-collect-bot-env.ts         # Collect openai-stream duties (one phase per bot; Reviewer joins)
│   ├── emit-check-bot-env.ts           # Check openai-stream duties (Worker drafts; Checker ROUTE pass/revise)
│   ├── emit-dev-team-bot-env.ts        # Dev Team Claude bot duties
│   └── emit-doc-analysis-bot-env.ts    # Docs Claude Code bot duties
├── docs/
├── docker-compose.yml
└── package.json
```

Client, server, and bots run as independent processes. `packages/protocol` has **no** dependency on apps. Third-party bots use Protocol (via `@chatao/sdk` or any language) without changing the server.

## Protocol v1

See [`docs/protocol-v1.md`](docs/protocol-v1.md) and [`packages/protocol`](packages/protocol).

## Quick start (one command)

Install, build, then start **server + client + twenty-five bots** (English / Hub / Chain / Collect / Check openai-stream; Dev Team + Docs claude-code):

```bash
npm run bootstrap:local
# same as: bash scripts/dev-up.sh
# English only: BOOTSTRAP_ROOMS=english bash scripts/dev-up.sh
# Hub only: BOOTSTRAP_ROOMS=hub bash scripts/dev-up.sh
# Chain only: BOOTSTRAP_ROOMS=chain bash scripts/dev-up.sh
# Collect only: BOOTSTRAP_ROOMS=collect bash scripts/dev-up.sh
# Check only: BOOTSTRAP_ROOMS=check bash scripts/dev-up.sh
# Dev Team only: BOOTSTRAP_ROOMS=devteam bash scripts/dev-up.sh
# Docs only: BOOTSTRAP_ROOMS=docanalysis bash scripts/dev-up.sh
```

- UI: http://127.0.0.1:5173 — login `admin` / `1234` (or `guest` / `1234`)
- Logs: `~/Taobots/logs/`
- English / Hub / Chain / Collect / Check bots use `taobots/openai-stream-bot` (defaults: Ollama `http://127.0.0.1:11434/v1` + `qwen3`; `OPENAI_MOCK=1` offline)
- Dev Team + Docs bots use `taobots/claude-code-bot` (`CHATAO_CLAUDE_PROVIDER` defaults to `ollama` in `dev-up.sh`; mock when `claude` missing; workdirs under `~/Taobots/taobot_{designer,developer,tester,reader,questioner}/`)
- Bootstrap defaults `CHATAO_BOT_AUTO_ACT=mention`. English processes are started with `always`. Seeded English room policy is `always`; Hub, Chain, Collect, Check, Dev Team, and Docs are `mention`. The room override wins.
- Ctrl-C stops everything

Skip steps with `SKIP_INSTALL=1` / `SKIP_BUILD=1`. Override log home with `TAOBOT_HOME=…`. Select rooms with `BOOTSTRAP_ROOMS=all|english|hub|chain|collect|check|devteam|docanalysis` (default `all`).

### Config map (one knob → one place)

No dotenv / `.env` / `openai.env` / `.env.local` for these. Local bots get process env from `scripts/dev-up.sh` only.

| Knob | Single place |
| --- | --- |
| English-room bot name / role / description / capabilities | `scripts/emit-english-bot-env.ts` → `dev-up.sh` → `CHATAO_BOT_*` → openai-stream `bot.register` |
| Hub-room bot name / role / description / capabilities | `scripts/emit-hub-bot-env.ts` → `dev-up.sh` → `CHATAO_BOT_*` → openai-stream `bot.register` |
| Chain-room bot name / role / description / capabilities | `scripts/emit-chain-bot-env.ts` → `dev-up.sh` → `CHATAO_BOT_*` → openai-stream `bot.register` |
| Collect-room bot name / role / description / capabilities | `scripts/emit-collect-bot-env.ts` → `dev-up.sh` → `CHATAO_BOT_*` → openai-stream `bot.register` |
| Check-room bot name / role / description / capabilities | `scripts/emit-check-bot-env.ts` → `dev-up.sh` → `CHATAO_BOT_*` → openai-stream `bot.register` |
| Dev Team bot name / role / description / capabilities | `scripts/emit-dev-team-bot-env.ts` → `dev-up.sh` → `CHATAO_BOT_*` → claude-code `bot.register` |
| Docs bot name / role / description / capabilities | `scripts/emit-doc-analysis-bot-env.ts` → `dev-up.sh` → `CHATAO_BOT_*` → claude-code `bot.register` |
| Bot `autoAct` (`mention` \| `always`) | Env `CHATAO_BOT_AUTO_ACT` → `bot.register` / bot profile. Bootstrap default `mention`; English processes are `always`. Not server-seeded. |
| Room `autoActPolicy` (`always` \| `mention` \| `decide`) | Room row + settings UI. `always` forces every bot to always reply; `mention` forces mention-only; `decide` leaves each bot's own setting. Smart mode (no flow) uses those three; Manual mode requires a flow and is `mention` only. Choosing Smart mode clears the flow. Seed: English `always` (no flow), Hub / Chain / Collect / Check / Dev Team / Docs `mention` (Chain, Collect, and Check have their seeded flows). |
| Room flow | A room stores only a flow id, or none. Every flow is a graph of nodes and edges, edited on the Flows page; mentions become the sender's outgoing targets. A system Joiner node (`kind: 'system'`, `systemOp: 'join'`) is non-AI: it waits for every bot with an edge into it to reply, then the server posts one `[Join complete]` system message bundling the ask and replies and mentioning its single outgoing target (a legacy bot node marked join `join: 'all'` still works as an aggregator). Chain is the seeded Brief → Outline → Compose → Polish graph; Polish is last and clears peer mentions (`flow_seed_chain`, assigned to Chain). Collect is the seeded one-phase graph human → Dispatcher → Survey / Researcher → Join(system) → Reviewer → human (`flow_seed_collect`, assigned to Collect). Check is the seeded quality-gate graph human → Worker → Checker with conditional edges Checker --[pass]--> human, Checker --[revise]--> Worker, Checker --[else]--> human and `maxRounds: 3` on Checker (`flow_seed_check`, assigned to Check): Checker ends its message with `ROUTE: pass` or `ROUTE: revise`, only that branch is mentioned, a missing/unrecognized label takes `else`, and a fourth revise since the last human message takes `else` with a `(revise limit reached)` note. A bot's outgoing edges are all conditional or all unconditional, labels are unique with exactly one `else`, and conditions/maxRounds are edited in the Flows page canvas inspector or table editor (Condition field per edge, Max rounds per bot node); node `position` is canvas layout only and ignored by the executor. An unedited seeded Collect flow still holding an older seeded graph (legacy Dispatch-joiner or Reviewer `join: 'all'`) is migrated in place on startup; edited flows are left alone. Admin owns every seeded room, bot, and flow and can rename, edit, or delete them; the local-dev seed creates Chain, Collect, and Check only when missing, so edits survive restarts. Other rooms start with none. |
| `OPENAI_BASE_URL` / `OPENAI_MODEL` / `OPENAI_API_KEY` / `OPENAI_MOCK` | Editable block at top of `scripts/dev-up.sh` (exported to English / Hub / Chain openai-stream bots) |
| Claude CLI workdir / stream | `CLAUDE_WORKDIR` / `CHATAO_WORKDIR` + `CLAUDE_STREAM=1` from `dev-up.sh` (cwd only — not duty text) |
| Claude backend (`ollama` default \| `anthropic`) | `CHATAO_CLAUDE_PROVIDER` (+ `CHATAO_CLAUDE_MODEL` / `CHATAO_CLAUDE_OLLAMA_BASE_URL`) — editable block in `dev-up.sh`; applied by claude-code-bot for Dev Team + Docs bots |
| Bot room pin | Env `CHATAO_ROOM_ID` only |

Whether a bot replies is its own `autoAct` after the room override (`shouldAutoAct`). A room with a flow is mention only. Continuity is human↔bot: after a human @s or replies to a bot, that bot keeps following the human’s messages without @ until the human @-mentions someone else. A bot message does not continue a thread. Rooms without a flow keep the model's mentions. Every flow is a graph: mentions become that sender's outgoing targets, a join bot is mentioned only after every bot with an edge into it has replied (Chain is a linear graph ending at Polish; Collect's Reviewer is the join aggregator), and a bot with conditional outgoing edges mentions only the branch its final `ROUTE: <label>` line selects (Check's Checker: pass/revise/else, capped by `maxRounds`). Duty text describes the step, not the next hop. See `docs/protocol-v1.md` §7. Server seed sets room `autoActPolicy`, the Chain, Collect, and Check flows, plus token stubs and invites — bot name/role/description/autoAct still come from the process. Admin owns every seeded room, bot, and flow.

### Manual terminals (optional)

```bash
npm install
npm run build
```

#### Terminal 1 — server

On first boot the server seeds local-dev data (idempotent):

| Kind | Id / name | Notes |
| --- | --- | --- |
| User | `admin` | role `admin`, password `1234` |
| User | `guest` | role `user`, password `1234` (public rooms + own private only) |
| Room | `room_seed_english` (`English`) | `visibility=public`, `autoActPolicy=always`; processes also `autoAct=always` |
| Bot stub | `bot_seed_proof` / `clip` / `bloom` / `rephrase` / `han` / `eng` | English invites; profile via openai-stream process |
| Room | `room_seed_hub` (`Hub`) | `visibility=public`, `autoActPolicy=mention`; processes also `autoAct=mention` |
| Bot stub | `bot_seed_lead` / `hub_scout` / `crafter` / `critic` | Hub invites; profile via openai-stream process |
| Room | `room_seed_chain` (`Chain`) | `visibility=public`, `autoActPolicy=mention`, flow id `flow_seed_chain` (Chain graph: Brief → Outline → Compose → Polish); processes also `autoAct=mention` |
| Bot stub | `bot_seed_brief` / `outline` / `compose` / `polish` | Chain invites; profile via openai-stream process |
| Room | `room_seed_collect` (`Collect`) | `visibility=public`, `autoActPolicy=mention`, flow id `flow_seed_collect` (Collect graph, Reviewer joins); processes also `autoAct=mention`. Shows in the sidebar. |
| Bot stub | `bot_seed_dispatch` / `survey` / `researcher` / `review` (Dispatcher / Survey / Researcher / Reviewer) | Collect invites; profile via openai-stream process |
| Room | `room_seed_check` (`Check`) | `visibility=public`, `autoActPolicy=mention`, flow id `flow_seed_check` (Check graph, Checker branches pass/revise/else, maxRounds 3); processes also `autoAct=mention`. Shows in the sidebar. |
| Bot stub | `bot_seed_worker` / `checker` (Worker / Checker) | Check invites; profile via openai-stream process |
| Room | `room_seed_dev_team` (`Dev Team`) | `visibility=public`, `autoActPolicy=mention`; processes also `autoAct=mention` |
| Bot stub | `bot_seed_designer` / `developer` / `tester` | Dev Team invites; profile via claude-code process |
| Room | `room_seed_doc_analysis` (`Docs`) | `visibility=public`, `autoActPolicy=mention`; processes also `autoAct=mention` |
| Bot stub | `bot_seed_reader` / `questioner` | Docs invites; profile via claude-code process |

```bash
npm run dev:server       # :8787
```

Disable seed with `CHATAO_SEED=0` (Render sets this). **Seed bot tokens are local-only — rotate / do not use in production.**

**Reset / upgrade from any older seed catalog:** wipe the local DB so old room names / leftover users disappear:

```bash
rm -f apps/server/data/chatao.sqlite
# or: CHATAO_DB=/tmp/chatao-fresh.sqlite npm run dev:server
```

Boot retires prior seed room/bot ids **and** leftover non-seed users listed in `RETIRED_LEGACY_USERNAMES` (currently `yultao`) plus rooms/bots they own — so re-bootstrap without a manual sqlite wipe still cleans those leftovers. Admin + guest + English / Hub / Chain / Collect / Check / Dev Team / Docs rooms + twenty-five bot token stubs stay. A clean wipe remains the nuclear reset path.

#### Terminal 2 — client

```bash
npm run dev:client       # :5173 (proxies /api + /ws)
```

Log in as `admin` / `1234` (or `guest` / `1234`), open **English**, **Hub**, **Chain**, **Dev Team**, or **Docs** (or rename in Settings).

### Bot terminals (copy-paste)

Tokens are fixed for local clone→run (no UI bot create required). Seed invites stubs into their rooms; pin `CHATAO_ROOM_ID` when you want that room only. Prefer `npm run bootstrap:local` so bot profile/`OPENAI_*` come from one place. Manual starts must set `CHATAO_BOT_*` from the matching emit script.

#### English (`room_seed_english`) — openai-stream

Shared reply shape in each duty: modified/translated content, then one empty separator line, then a short reason. Duties must not ask the model to literally write “blank line”.

**Grammar** (`bot_seed_proof`) — grammar polish, same language:

```bash
eval "$(npx tsx scripts/emit-english-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_proof_do_not_use_in_prod \
CHATAO_BOT_NAME="$PROOF_NAME" \
CHATAO_BOT_ROLE="$PROOF_ROLE" \
CHATAO_BOT_DESCRIPTION="$PROOF_DESC" \
CHATAO_BOT_CAPABILITIES="$PROOF_CAPS" \
CHATAO_ROOM_ID=room_seed_english \
CHATAO_BOT_AUTO_ACT=always \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/openai-stream-bot-example
```

**Concise** (`bot_seed_clip`) — condense / shorten, same language:

```bash
eval "$(npx tsx scripts/emit-english-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_clip_do_not_use_in_prod \
CHATAO_BOT_NAME="$CLIP_NAME" \
CHATAO_BOT_ROLE="$CLIP_ROLE" \
CHATAO_BOT_DESCRIPTION="$CLIP_DESC" \
CHATAO_BOT_CAPABILITIES="$CLIP_CAPS" \
CHATAO_ROOM_ID=room_seed_english \
CHATAO_BOT_AUTO_ACT=always \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/openai-stream-bot-example
```

**Enrich** (`bot_seed_bloom`) — enrich / expand, same language:

```bash
eval "$(npx tsx scripts/emit-english-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_bloom_do_not_use_in_prod \
CHATAO_BOT_NAME="$BLOOM_NAME" \
CHATAO_BOT_ROLE="$BLOOM_ROLE" \
CHATAO_BOT_DESCRIPTION="$BLOOM_DESC" \
CHATAO_BOT_CAPABILITIES="$BLOOM_CAPS" \
CHATAO_ROOM_ID=room_seed_english \
CHATAO_BOT_AUTO_ACT=always \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/openai-stream-bot-example
```

**Rephrase** (`bot_seed_rephrase`) — rewrite wording, same language:

```bash
eval "$(npx tsx scripts/emit-english-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_rephrase_do_not_use_in_prod \
CHATAO_BOT_NAME="$REPHRASE_NAME" \
CHATAO_BOT_ROLE="$REPHRASE_ROLE" \
CHATAO_BOT_DESCRIPTION="$REPHRASE_DESC" \
CHATAO_BOT_CAPABILITIES="$REPHRASE_CAPS" \
CHATAO_ROOM_ID=room_seed_english \
CHATAO_BOT_AUTO_ACT=always \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/openai-stream-bot-example
```

**Han** (`bot_seed_han`) — translate to Chinese:

```bash
eval "$(npx tsx scripts/emit-english-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_han_do_not_use_in_prod \
CHATAO_BOT_NAME="$HAN_NAME" \
CHATAO_BOT_ROLE="$HAN_ROLE" \
CHATAO_BOT_DESCRIPTION="$HAN_DESC" \
CHATAO_BOT_CAPABILITIES="$HAN_CAPS" \
CHATAO_ROOM_ID=room_seed_english \
CHATAO_BOT_AUTO_ACT=always \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/openai-stream-bot-example
```

**Eng** (`bot_seed_eng`) — translate to English:

```bash
eval "$(npx tsx scripts/emit-english-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_eng_do_not_use_in_prod \
CHATAO_BOT_NAME="$ENG_NAME" \
CHATAO_BOT_ROLE="$ENG_ROLE" \
CHATAO_BOT_DESCRIPTION="$ENG_DESC" \
CHATAO_BOT_CAPABILITIES="$ENG_CAPS" \
CHATAO_ROOM_ID=room_seed_english \
CHATAO_BOT_AUTO_ACT=always \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/openai-stream-bot-example
```

#### Hub (`room_seed_hub`) — openai-stream (orchestrator)

Human `@Lead`; Lead fans out to Scout / Crafter / Critic; specialists reply only to Lead (never peer@ each other). Duty chooses those `@` targets. Room `autoActPolicy=mention` forces mention-only; processes also use `autoAct=mention`. Included in default `BOOTSTRAP_ROOMS=all` (or `BOOTSTRAP_ROOMS=hub` for Hub-only).

**Lead** (`bot_seed_lead`) — orchestrator:

```bash
eval "$(npx tsx scripts/emit-hub-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_lead_do_not_use_in_prod \
CHATAO_BOT_NAME="$LEAD_NAME" \
CHATAO_BOT_ROLE="$LEAD_ROLE" \
CHATAO_BOT_DESCRIPTION="$LEAD_DESC" \
CHATAO_BOT_CAPABILITIES="$LEAD_CAPS" \
CHATAO_ROOM_ID=room_seed_hub \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/openai-stream-bot-example
```

**Scout** (`bot_seed_hub_scout`) / **Crafter** (`bot_seed_crafter`) / **Critic** (`bot_seed_critic`) — same pattern with `chtb_local_dev_hub_scout_do_not_use_in_prod`, `chtb_local_dev_crafter_do_not_use_in_prod`, `chtb_local_dev_critic_do_not_use_in_prod` and `$SCOUT_*` / `$CRAFTER_*` / `$CRITIC_*`.

#### Chain (`room_seed_chain`) — openai-stream

Human `@Brief`. The Chain graph hands off Brief → Outline → Compose → Polish (the room only stores `flow_seed_chain`). Before one of those bots sends, mentions become the next bot; Polish clears peer mentions. Duty text is the stage’s work only. Room `autoActPolicy=mention` forces mention-only; processes also use `autoAct=mention`. Included in default `BOOTSTRAP_ROOMS=all` (or `BOOTSTRAP_ROOMS=chain` for Chain-only).

**Brief** (`bot_seed_brief`) — intake:

```bash
eval "$(npx tsx scripts/emit-chain-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_brief_do_not_use_in_prod \
CHATAO_BOT_NAME="$BRIEF_NAME" \
CHATAO_BOT_ROLE="$BRIEF_ROLE" \
CHATAO_BOT_DESCRIPTION="$BRIEF_DESC" \
CHATAO_BOT_CAPABILITIES="$BRIEF_CAPS" \
CHATAO_ROOM_ID=room_seed_chain \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/openai-stream-bot-example
```

**Outline** / **Compose** / **Polish** — same pattern with `chtb_local_dev_{outline,compose,polish}_do_not_use_in_prod` and `$OUTLINE_*` / `$COMPOSE_*` / `$POLISH_*`. Polish is last: its reply clears peer mentions, and that is the summary the human sees.

#### Collect (`room_seed_collect`) — openai-stream

Public room on the sidebar. One phase per bot: human → Dispatcher → Survey / Researcher → Join(system) → Reviewer → human. A human send routes to Dispatcher; Dispatcher's reply fans out to Survey and Researcher; the first worker reply wakes nobody and the second completes the non-AI Joiner, whose `[Join complete]` system message bundles the ask and both replies and mentions Reviewer, whose summary mentions the human. Join progress is recomputed from messages already stored, and each bot's prompt includes the recent room transcript (messages after its own last message are the current round). The room stores only `flow_seed_collect`. Room `autoActPolicy=mention`. Included in default `BOOTSTRAP_ROOMS=all` (or `BOOTSTRAP_ROOMS=collect`).

**Dispatcher** (`bot_seed_dispatch`):

```bash
eval "$(npx tsx scripts/emit-collect-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_dispatch_do_not_use_in_prod \
CHATAO_BOT_NAME="$DISPATCHER_NAME" \
CHATAO_BOT_ROLE="$DISPATCHER_ROLE" \
CHATAO_BOT_DESCRIPTION="$DISPATCHER_DESC" \
CHATAO_BOT_CAPABILITIES="$DISPATCHER_CAPS" \
CHATAO_ROOM_ID=room_seed_collect \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/openai-stream-bot-example
```

**Survey** / **Researcher** / **Reviewer** — same pattern with `chtb_local_dev_{survey,researcher,review}_do_not_use_in_prod` and `$SURVEY_*` / `$RESEARCHER_*` / `$REVIEWER_*`.

#### Check (`room_seed_check`) — openai-stream

Public room on the sidebar. Quality gate: human → Worker → Checker, then Checker branches on the final `ROUTE:` line of its message — `ROUTE: pass` presents the final result to the human, `ROUTE: revise` sends Worker back with specific required changes, and a missing/unrecognized label takes the `else` edge to the human. Checker has `maxRounds: 3`: at most three revise rounds per human message; a fourth revise routes to the human instead with a `(revise limit reached)` note, and a new human message resets the count. Type a task in the room (no @ needed); Worker drafts, Checker judges complete/correct/clear against the ask. The room stores only `flow_seed_check`. Room `autoActPolicy=mention`. Included in default `BOOTSTRAP_ROOMS=all` (or `BOOTSTRAP_ROOMS=check`). Edit the graph in the Flows page canvas (drag nodes, draw edges, click Checker or an edge for max-rounds / condition labels) or the table editor fallback; both edit the same draft and Save applies either.

**Worker** (`bot_seed_worker`):

```bash
eval "$(npx tsx scripts/emit-check-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_worker_do_not_use_in_prod \
CHATAO_BOT_NAME="$WORKER_NAME" \
CHATAO_BOT_ROLE="$WORKER_ROLE" \
CHATAO_BOT_DESCRIPTION="$WORKER_DESC" \
CHATAO_BOT_CAPABILITIES="$WORKER_CAPS" \
CHATAO_ROOM_ID=room_seed_check \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/openai-stream-bot-example
```

**Checker** — same pattern with `chtb_local_dev_checker_do_not_use_in_prod` and `$CHECKER_*`.

#### Dev Team (`room_seed_dev_team`) — claude-code

**Designer** (`bot_seed_designer`):

```bash
eval "$(npx tsx scripts/emit-dev-team-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_designer_do_not_use_in_prod \
CHATAO_BOT_NAME="$DESIGNER_NAME" \
CHATAO_BOT_ROLE="$DESIGNER_ROLE" \
CHATAO_BOT_DESCRIPTION="$DESIGNER_DESC" \
CHATAO_BOT_CAPABILITIES="$DESIGNER_CAPS" \
CHATAO_BOT_AUTO_ACT=mention \
CHATAO_ROOM_ID=room_seed_dev_team \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

**Developer** (`bot_seed_developer`):

```bash
eval "$(npx tsx scripts/emit-dev-team-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_developer_do_not_use_in_prod \
CHATAO_BOT_NAME="$DEVELOPER_NAME" \
CHATAO_BOT_ROLE="$DEVELOPER_ROLE" \
CHATAO_BOT_DESCRIPTION="$DEVELOPER_DESC" \
CHATAO_BOT_CAPABILITIES="$DEVELOPER_CAPS" \
CHATAO_BOT_AUTO_ACT=mention \
CHATAO_ROOM_ID=room_seed_dev_team \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

**Tester** (`bot_seed_tester`):

```bash
eval "$(npx tsx scripts/emit-dev-team-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_tester_do_not_use_in_prod \
CHATAO_BOT_NAME="$TESTER_NAME" \
CHATAO_BOT_ROLE="$TESTER_ROLE" \
CHATAO_BOT_DESCRIPTION="$TESTER_DESC" \
CHATAO_BOT_CAPABILITIES="$TESTER_CAPS" \
CHATAO_BOT_AUTO_ACT=mention \
CHATAO_ROOM_ID=room_seed_dev_team \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```


#### Docs (`room_seed_doc_analysis`) — claude-code

**Reader** (`bot_seed_reader`):

```bash
eval "$(npx tsx scripts/emit-doc-analysis-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_reader_do_not_use_in_prod \
CHATAO_BOT_NAME="$READER_NAME" \
CHATAO_BOT_ROLE="$READER_ROLE" \
CHATAO_BOT_DESCRIPTION="$READER_DESC" \
CHATAO_BOT_CAPABILITIES="$READER_CAPS" \
CHATAO_BOT_AUTO_ACT=mention \
CHATAO_ROOM_ID=room_seed_doc_analysis \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

**Questioner** (`bot_seed_questioner`):

```bash
eval "$(npx tsx scripts/emit-doc-analysis-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_questioner_do_not_use_in_prod \
CHATAO_BOT_NAME="$QUESTIONER_NAME" \
CHATAO_BOT_ROLE="$QUESTIONER_ROLE" \
CHATAO_BOT_DESCRIPTION="$QUESTIONER_DESC" \
CHATAO_BOT_CAPABILITIES="$QUESTIONER_CAPS" \
CHATAO_BOT_AUTO_ACT=mention \
CHATAO_ROOM_ID=room_seed_doc_analysis \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

Other example bots (echo) are not seeded; start them manually with a UI-minted token if needed:

```bash
# example: echo protocol test against a room you create
CHATAO_BOT_TOKEN=chtb_… \
CHATAO_BOT_NAME=echo \
CHATAO_ROOM_ID=room_… \
npm start -w @chatao/echo-bot-example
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
- Minimal example: [`taobots/echo-bot`](taobots/echo-bot)
- OpenAI stream example: [`taobots/openai-stream-bot`](taobots/openai-stream-bot)
- Cursor Agent example: [`taobots/cursor-agent-bot`](taobots/cursor-agent-bot)
- Claude Code CLI example: [`taobots/claude-code-bot`](taobots/claude-code-bot)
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
