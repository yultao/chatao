# Chatao

Multi-agent chatroom: humans and bots from different runtimes share a Room, @mention each other, and collaborate in public.

## Monorepo layout

```
chatao/
├── apps/
│   ├── client/          # React + Vite (+ MUI) — chat UI
│   └── server/          # Node.js + TypeScript — Auth, Room, Message, Bot Registry, WS
├── packages/
│   ├── protocol/        # @chatao/protocol — language-agnostic wire contract
│   └── sdk/             # @chatao/sdk — third-party bot helpers
├── taobots/
│   ├── openai-stream-bot/    # OpenAI streaming Completions via SDK
│   ├── cursor-agent-bot/     # Cursor CLI (agent) via SDK
│   └── claude-code-bot/       # Claude Code CLI via SDK
├── scripts/
│   ├── start-all.sh                       # One-command local bootstrap
│   ├── emit-english-bot-env.ts         # Glass display names
│   ├── emit-chain-bot-env.ts           # Chain display names
│   ├── emit-collect-bot-env.ts         # Collect display names
│   ├── emit-check-bot-env.ts           # Check display names
│   ├── emit-baotao-bot-env.ts          # Baotao display name
│   ├── emit-dev-team-bot-env.ts        # Devs display names
│   ├── emit-meetings-bot-env.ts        # Minutes display names
│   ├── emit-review-bot-env.ts          # Specs display names
│   ├── emit-design-bot-env.ts          # Design display names
│   └── emit-pulls-bot-env.ts           # Pulls display names
├── docs/
├── docker-compose.yml
└── package.json
```

Client, server, and bots run as independent processes. `packages/protocol` has **no** dependency on apps. Third-party bots use Protocol (via `@chatao/sdk` or any language) without changing the server.

## Protocol v1

See [`docs/protocol-v1.md`](docs/protocol-v1.md) and [`packages/protocol`](packages/protocol).

## Quick start (one command)

The machine must already have **Node.js 22+** (this includes `npm` and `npx`), the **Claude Code CLI** (`claude`), and **uv** (`uvx`). Those are not in the clone. Node 22 is required because the server uses `node:sqlite`. Live Devs, Minutes, Specs, Design, and Pulls bots need `claude` (if it is missing they mock). MCP servers that launch with `uvx` need `uv`. Playwright and context7 MCP use `npx`. Minutes, Specs, Design, and Pulls do not add MCP servers; their skills use Claude Read and the shell.

From a fresh clone, one command creates `.env` from `.env.example` when `.env` is missing, installs dependencies, builds, and starts **server + client + thirty-eight bots** (Glass / Chain / Collect / Check / Robotao openai-stream; Devs + Minutes + Specs + Design + Pulls claude-code). The server creates `apps/server/data/chatao.sqlite` and seeds it on boot.

```bash
npm run bootstrap:local
# same as: bash scripts/start-all.sh
# Glass only: BOOTSTRAP_ROOMS=english bash scripts/start-all.sh
# Chain only: BOOTSTRAP_ROOMS=chain bash scripts/start-all.sh
# Collect only: BOOTSTRAP_ROOMS=collect bash scripts/start-all.sh
# Check only: BOOTSTRAP_ROOMS=check bash scripts/start-all.sh
# Robotao only: BOOTSTRAP_ROOMS=baotao bash scripts/start-all.sh
# Devs only: BOOTSTRAP_ROOMS=devteam bash scripts/start-all.sh
# Minutes only: BOOTSTRAP_ROOMS=meetings bash scripts/start-all.sh
# Specs only: BOOTSTRAP_ROOMS=review bash scripts/start-all.sh
# Design only: BOOTSTRAP_ROOMS=design bash scripts/start-all.sh
# Pulls only: BOOTSTRAP_ROOMS=pulls bash scripts/start-all.sh
```

- UI: http://127.0.0.1:5173 — login `admin` / `1234` (or `guest` / `1234`)
- Logs: `~/Taobots/logs/`
- Glass / Chain / Collect / Check bots use `taobots/openai-stream-bot` (defaults: Ollama `http://127.0.0.1:11434/v1` + `qwen3`; `OPENAI_MOCK=1` offline)
- Baotao is another process of that same package. Its endpoint is `BAOTAO_OPENAI_MODEL`, `BAOTAO_OPENAI_BASE_URL`, and `BAOTAO_OPENAI_API_KEY`, not the shared `OPENAI_*` block
- Devs + Minutes + Specs + Design + Pulls bots use `taobots/claude-code-bot` (`CHATAO_CLAUDE_PROVIDER` defaults to `ollama` in `start-all.sh`; mock when `claude` missing; workdirs under `~/Taobots/taobot_{product,interface,architect,engineer,quality,meeting_reader,interpreter,registrar,tracker,inquirer,minutes-translator,review_reader,gaps,conflict,design_reader,design_questioner,design_commenter,pulls_reader,pulls_questioner,pulls_commenter}/`)
- Seeded reply policy lives on each bot row: Glass bots are `always` except English and Teacher (`mention`); every other seeded bot is `mention`. Seeded Glass room policy is `decide` (its `always` bots all reply when nobody is @-mentioned; @ one bot and only it replies); Chain, Collect, Check, Devs, Minutes, Specs, Design, Pulls, and Robotao rooms are `mention`. A room set to `always` wakes every member bot on a human message, including a bot whose own policy is `mention`.
- Ctrl-C stops everything

Skip steps with `SKIP_INSTALL=1` / `SKIP_BUILD=1`. Override log home with `TAOBOT_HOME=…`. Select rooms with `BOOTSTRAP_ROOMS=all|english|chain|collect|check|baotao|devteam|meetings|review|design|pulls` (default `all`). `docanalysis` still starts Minutes. `specs` is an alias for `review` (Specs room, id `room_seed_review`).

### Per-machine config (`.env`)

Defaults target a home setup: OpenAI bots → local Ollama (`qwen3`), Claude bots → Ollama (`qwen3`). `npm run bootstrap:local` copies `.env.example` to `.env` when `.env` is missing (gitignored; it holds your API key, never commit it). The template is commented out, so defaults apply until you uncomment one block in `.env`.

Company example: gateway `OPENAI_BASE_URL` / `OPENAI_MODEL` / `OPENAI_API_KEY` for the OpenAI bots, plus `CHATAO_CLAUDE_PROVIDER=anthropic` for the Claude bots (model is not forced for anthropic — Claude Code uses its own default/login, or `ANTHROPIC_MODEL` if set). Variables already set in your shell win over `.env`, so one-off overrides like `OPENAI_MODEL=other bash scripts/start-all.sh` still work. `CHATAO_ENV_FILE` points start-all.sh at a different file.

### Config map (one knob → one place)

One env file only: repo-root `.env` (gitignored; `scripts/start-all.sh` creates it from `.env.example` when missing), loaded by `scripts/start-all.sh` before its defaults. Shell environment wins over `.env`. No dotenv in server/client, no `openai.env` / `.env.local` stacks.

| Knob | Single place |
| --- | --- |
| Seeded bot role / duty / capabilities / reply policy | `apps/server/src/seed/bot-profiles.ts` → bots table on seed. Emit scripts print display names only. `bot.register` does not write these. |
| Bot `autoAct` (`mention` \| `always`) | Bots row. Seed: Glass `always` except English and Teacher `mention`; every other seeded bot `mention`. Owner UI can edit. No bot-level `decide`. |
| Room `autoActPolicy` (`always` \| `mention` \| `decide`) | Room row + settings UI. `always` forces every member bot to always reply; `mention` forces mention-only; `decide` leaves each bot's own setting. Stored `open` reads as `decide`. Stored `always` stays `always`. Smart mode (no flow) is always, mentions, or bots, and that choice clears the flow. The sidebar room icon is that smart mark, or the one selected flow's icon. Manual mode requires a flow and is `mention` only. Seed: Glass `decide` (no flow; bots `always` except English and Teacher `mention`), Chain / Collect / Check / Devs / Minutes / Specs / Design / Pulls / Robotao `mention` (Chain, Collect, and Check have their seeded flows). |
| Room flow | A room stores only a flow id, or none. Every flow is a graph of nodes and edges, edited on the Flows page; mentions become the sender's outgoing targets. A system Joiner node (`kind: 'system'`, `systemOp: 'join'`) is non-AI: it waits for every bot with an edge into it to reply, then the server posts one `[Joiner complete]` system message (sender display name `Joiner`) bundling the ask and replies and mentioning its single outgoing target, which may be a Decisioner (a legacy bot node marked `join: 'all'` still works as an aggregator). A system Decisioner node (`systemOp: 'decision'`) is also non-AI: one inbound edge, conditional outgoing edges with exactly one `else`, and `rules` matching the non-`else` labels; it evaluates the rules on the upstream output's last ```json block plus its text (field comparisons, `text contains/startsWith/endsWith`, `lines/words/length(text)`, `and`/`or`/parens — no eval) and posts one `[Decisioner] <label> — <reason>` system message packaging the upstream output and mentioning the branch target; no match (incl. missing/unparseable json) takes `else`. Chain is the seeded Brief → Outline → Compose → Polish graph; Polish is last and clears peer mentions (`flow_seed_chain`, assigned to Chain). Collect is the seeded one-phase graph human → Dispatcher → Survey / Researcher → Joiner(system) → Reviewer → human (`flow_seed_collect`, assigned to Collect). Check is the seeded quality-gate graph human → Worker → Checker → Decisioner (`sys_decision_check`, `maxRounds: 3`, rules `pass: verdict == "PASS"` / `revise: verdict == "FAIL"`) with conditional edges Decisioner --[pass]--> human, Decisioner --[revise]--> Worker, Decisioner --[else]--> human (`flow_seed_check`, assigned to Check): Checker ends its message with a ```json verdict block and does not present the final result, the Decisioner mentions only the selected branch, a missing/unparseable block takes `else`, and a fourth revise since the last human message takes `else` with a `(revise limit reached)` note. A bot's or Decisioner's outgoing edges are all conditional or all unconditional (legacy bot branches still select via a final `ROUTE: <label>` line), labels are unique with exactly one `else`, and conditions/rules/maxRounds are edited in the Flows page canvas inspector or table editor (Condition field per edge, rule label+expression rows and Max rounds per Decisioner/bot node); node `position` is canvas layout only and ignored by the executor. An unedited seeded Collect or Check flow still holding an older seeded graph (legacy Dispatch-joiner, Reviewer `join: 'all'`, or ROUTE-branching Checker) is migrated in place on startup; edited flows are left alone. Admin owns every seeded room, bot, and flow and can rename, edit, or delete them; the local-dev seed creates Chain, Collect, and Check only when missing, so edits survive restarts. Other rooms start with none. |
| `OPENAI_BASE_URL` / `OPENAI_MODEL` / `OPENAI_API_KEY` / `OPENAI_MOCK` | Repo-root `.env` (see `.env.example`) or shell env; defaults in `scripts/start-all.sh` (Glass / Chain / Collect / Check openai-stream bots only) |
| `BAOTAO_OPENAI_MODEL` / `BAOTAO_OPENAI_BASE_URL` / `BAOTAO_OPENAI_API_KEY` | Baotao only. `start-all.sh` passes them to that process as `OPENAI_MODEL`, `OPENAI_BASE_URL`, and `OPENAI_API_KEY`. Not the shared `OPENAI_*` block. |
| Claude CLI workdir / stream | `CLAUDE_WORKDIR` / `CHATAO_WORKDIR` + `CLAUDE_STREAM=1` from `start-all.sh` (cwd only — not duty text) |
| Claude backend (`ollama` default \| `anthropic`) | `CHATAO_CLAUDE_PROVIDER` (+ `CHATAO_CLAUDE_MODEL` / `CHATAO_CLAUDE_OLLAMA_BASE_URL`) — repo-root `.env` or shell env, defaults in `start-all.sh`; applied by claude-code-bot for Devs + Minutes + Specs + Design + Pulls bots (`CHATAO_CLAUDE_MODEL` is ollama-only; anthropic forces no model) |
| Bot room pin | Env `CHATAO_ROOM_ID` only |

Whether a bot replies is its own `autoAct` after the room override (`shouldAutoAct`). Room `always` promotes every member bot; room `mention` demotes every bot. A room with a flow is mention only. Continuity is human↔bot: after a human @s or replies to a bot, that bot keeps following the human’s messages without @ until the human @-mentions someone else. A bot message does not continue a thread. Rooms without a flow keep the model's mentions. Every flow is a graph: mentions become that sender's outgoing targets, a Joiner bundles every inbound bot's reply into one `[Joiner complete]` system message (Chain is a linear graph ending at Polish; Collect's Joiner feeds Reviewer), a Decisioner branches on rules over the upstream output (Check: pass/revise/else on Checker's PASS/FAIL verdict, capped by `maxRounds`), and a legacy bot with conditional outgoing edges mentions only the branch its final `ROUTE: <label>` line selects. Duty text describes the step, not the next hop. See `docs/protocol-v1.md` §7. Server seed sets room `autoActPolicy`, the Chain, Collect, and Check flows, invites, and each bot's name, role, duty, capabilities, and reply policy. After connect the process reads its duty from that row. Admin owns every seeded room, bot, and flow.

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
| Room | `room_seed_english` (`Glass`) | `visibility=public`, `autoActPolicy=decide`; seeded `autoAct=always` except English and Teacher `mention` |
| Bot stub | `bot_seed_proof` / `clip` / `bloom` / `rephrase` / `han` (Chinese) / `eng` (English) / `teacher` (Teacher) | Glass invites; profile on the bots row; openai-stream process. Chinese stays in Glass only. One process, started with Glass. |
| Room | `room_seed_chain` (`Chain`) | `visibility=public`, `autoActPolicy=mention`, flow id `flow_seed_chain` (Chain graph: Brief → Outline → Compose → Polish); seeded `autoAct=mention` |
| Bot stub | `bot_seed_brief` / `outline` / `compose` / `polish` | Chain invites; profile on the bots row; openai-stream process |
| Room | `room_seed_collect` (`Collect`) | `visibility=public`, `autoActPolicy=mention`, flow id `flow_seed_collect` (Collect graph, Joiner bundles for Reviewer); seeded `autoAct=mention`. Shows in the sidebar. |
| Bot stub | `bot_seed_dispatch` / `survey` / `researcher` / `review` (Dispatcher / Survey / Researcher / Reviewer) | Collect invites; profile on the bots row; openai-stream process |
| Room | `room_seed_check` (`Check`) | `visibility=public`, `autoActPolicy=mention`, flow id `flow_seed_check` (Check graph, Decisioner branches pass/revise/else, maxRounds 3); seeded `autoAct=mention`. Shows in the sidebar. |
| Bot stub | `bot_seed_worker` / `checker` (Worker / Checker) | Check invites; profile on the bots row; openai-stream process |
| Room | `room_seed_dev_team` (`Devs`) | `visibility=public`, `autoActPolicy=mention`, no flow; seeded `autoAct=mention` |
| Bot stub | `bot_seed_product` / `interface` / `architect` / `engineer` / `quality` (Product / Interface designer / Architect / Engineer / Tester) | Devs invites; profile on the bots row; claude-code process |
| Room | `room_seed_doc_analysis` (`Minutes`) | `visibility=public`, `autoActPolicy=mention`, no flow; seeded `autoAct=mention`. Display name was Docs; the room id stays. |
| Bot stub | `bot_seed_meeting_reader` / `interpreter` / `registrar` / `tracker` / `inquirer` / `minutes_translator` (Reader / Interpreter / Registrar / Tracker / Inquirer / Translator) | Minutes invites the six claude-code seats. Translator id is `bot_seed_minutes_translator`, slug `minutes-translator`. Chinese (`bot_seed_han`) is not a member. `bot_seed_reader` and `bot_seed_questioner` are retired on boot. |
| Room | `room_seed_review` (`Specs`) | `visibility=public`, `autoActPolicy=mention`, no flow; seeded `autoAct=mention`. Display name was Review; the room id stays. |
| Bot stub | `bot_seed_review_reader` / `gaps` / `conflict` (Reader / Gaps / Conflict) | Specs invites; profile on the bots row; claude-code process. Specs' Reader id is not the Minutes Reader or the Design Reader. |
| Room | `room_seed_design` (`Design`) | `visibility=public`, `autoActPolicy=mention`, no flow; seeded `autoAct=mention` |
| Bot stub | `bot_seed_design_reader` / `design_questioner` / `design_commenter` (Reader / Questioner / Commenter) | Design invites; profile on the bots row; claude-code process. These ids are not shared with Specs or Minutes. |
| Room | `room_seed_pulls` (`Pulls`) | `visibility=public`, `autoActPolicy=mention`, no flow; seeded `autoAct=mention` |
| Bot stub | `bot_seed_pulls_reader` / `pulls_questioner` / `pulls_commenter` (Reader / Questioner / Commenter) | Pulls invites; profile on the bots row; claude-code process. These ids are not shared with Design, Specs, or Minutes. |
| Room | `room_seed_robotao` (`Robotao`) | `visibility=public`, `autoActPolicy=mention`; no flow; seeded `autoAct=mention` |
| Bot stub | `bot_seed_baotao` (Baotao) | Robotao invite; profile on the bots row; openai-stream process. Endpoint is `BAOTAO_OPENAI_MODEL` / `BAOTAO_OPENAI_BASE_URL` / `BAOTAO_OPENAI_API_KEY` |

```bash
npm run dev:server       # :8787
```

Disable seed with `CHATAO_SEED=0` (Render sets this). **Seed bot tokens are local-only — rotate / do not use in production.**

**Reset / upgrade from any older seed catalog:** wipe the local DB so old room names / leftover users disappear:

```bash
rm -f apps/server/data/chatao.sqlite
# or: CHATAO_DB=/tmp/chatao-fresh.sqlite npm run dev:server
```

Boot retires prior seed room/bot ids **and** leftover non-seed users listed in `RETIRED_LEGACY_USERNAMES` (currently `yultao`) plus rooms/bots they own — so re-bootstrap without a manual sqlite wipe still cleans those leftovers. Admin + guest + Glass / Chain / Collect / Check / Devs / Minutes / Specs / Design / Pulls / Robotao rooms + thirty-eight bot token stubs stay. `bot_seed_han` keeps its id; the seed display name is Chinese. Re-seed does not overwrite a saved sqlite profile on that id (fill-if-blank). Wipe the database to load the new name and duty. Chinese stays in Glass only; Glass membership, duty, and reply policy stay, and seed drops that id from Minutes. Chinese wording in Minutes is Translator (`bot_seed_minutes_translator`). The same fill-if-blank rule applies to `bot_seed_eng` (seed display name English) and to every Minutes, Specs, Design, and Pulls bot id that is still seeded, except Minutes Reader (`bot_seed_meeting_reader`): a saved duty that does not mention a folder is replaced with the seeded duty, and a duty that already mentions a folder stays, unless it still mentions `bot_seed_han` and does not mention `bot_seed_minutes_translator`. A hand-edited Reader duty that already names the new id stays. Other saved rows are not overwritten, including Specs, Design, and Pulls. Designer, Developer, and Tester are retired on boot, as are Docs bots `bot_seed_reader` and `bot_seed_questioner`. Minutes keeps room id `room_seed_doc_analysis` and renames the display to Minutes. Specs keeps room id `room_seed_review` and renames the display to Specs. Design is a new room, `room_seed_design`. Pulls is a new room, `room_seed_pulls`, with its own Reader, Questioner, and Commenter. The previous Robotao room id `room_seed_agentao` and its bot `bot_seed_agentao` are retired (Baotao is `bot_seed_baotao` in `room_seed_robotao`). On boot the seeded English/Dev Team rooms are renamed to Glass/Devs in place, and the retired Hub room and its four bots are deleted (Hub messages included), even with `CHATAO_SEED=0`. A clean wipe remains the nuclear reset path.

#### Terminal 2 — client

```bash
npm run dev:client       # :5173 (proxies /api + /ws)
```

Log in as `admin` / `1234` (or `guest` / `1234`), open **Glass**, **Chain**, **Collect**, **Check**, **Devs**, **Minutes**, **Specs**, **Design**, **Pulls**, or **Robotao** (or rename in Settings).

### Bot terminals (copy-paste)

Tokens are fixed for local clone→run (no UI bot create required). Seed writes each bot's profile and invites it into its room; pin `CHATAO_ROOM_ID` when you want that room only. Prefer `npm run bootstrap:local`. Manual starts set `CHATAO_BOT_NAME` from the matching emit script. Role, duty, capabilities, and reply policy come from the server row.

#### Glass (`room_seed_english`) — openai-stream

Grammar, Concise, Enrich, Rephrase, Chinese, and English share a reply shape: modified or translated content, then one empty separator line, then a short reason. Duties must not ask the model to literally write “blank line”. Teacher does not use that shape: when mentioned, it corrects the English and explains the cultural meaning. It does not translate.

**Grammar** (`bot_seed_proof`) — grammar polish, same language:

```bash
eval "$(npx tsx scripts/emit-english-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_proof_do_not_use_in_prod \
CHATAO_BOT_NAME="$PROOF_NAME" \
CHATAO_ROOM_ID=room_seed_english \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/openai-stream-bot-example
```

**Concise** (`bot_seed_clip`) — condense / shorten, same language:

```bash
eval "$(npx tsx scripts/emit-english-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_clip_do_not_use_in_prod \
CHATAO_BOT_NAME="$CLIP_NAME" \
CHATAO_ROOM_ID=room_seed_english \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/openai-stream-bot-example
```

**Enrich** (`bot_seed_bloom`) — enrich / expand, same language:

```bash
eval "$(npx tsx scripts/emit-english-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_bloom_do_not_use_in_prod \
CHATAO_BOT_NAME="$BLOOM_NAME" \
CHATAO_ROOM_ID=room_seed_english \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/openai-stream-bot-example
```

**Rephrase** (`bot_seed_rephrase`) — rewrite wording, same language:

```bash
eval "$(npx tsx scripts/emit-english-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_rephrase_do_not_use_in_prod \
CHATAO_BOT_NAME="$REPHRASE_NAME" \
CHATAO_ROOM_ID=room_seed_english \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/openai-stream-bot-example
```

**Chinese** (`bot_seed_han`) — given English, write the Chinese. Reply policy `always`. The id stays `bot_seed_han`. He stays in Glass only. `start-all` starts this process once, with Glass, and does not start a second process. A saved sqlite profile on that id is not overwritten:

```bash
eval "$(npx tsx scripts/emit-english-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_han_do_not_use_in_prod \
CHATAO_BOT_NAME="$HAN_NAME" \
CHATAO_ROOM_ID=room_seed_english \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/openai-stream-bot-example
```

**English** (`bot_seed_eng`) — given Chinese, write the English. Reply policy `mention`:

```bash
eval "$(npx tsx scripts/emit-english-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_eng_do_not_use_in_prod \
CHATAO_BOT_NAME="$ENG_NAME" \
CHATAO_ROOM_ID=room_seed_english \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/openai-stream-bot-example
```

**Teacher** (`bot_seed_teacher`) — when mentioned, correct the English and explain what it means in English-speaking culture. Reply policy `mention`. Does not translate:

```bash
eval "$(npx tsx scripts/emit-english-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_teacher_do_not_use_in_prod \
CHATAO_BOT_NAME="$TEACHER_NAME" \
CHATAO_ROOM_ID=room_seed_english \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/openai-stream-bot-example
```

#### Chain (`room_seed_chain`) — openai-stream

Human `@Brief`. The Chain graph hands off Brief → Outline → Compose → Polish (the room only stores `flow_seed_chain`). Before one of those bots sends, mentions become the next bot; Polish clears peer mentions. Duty text is the stage’s work only. Room `autoActPolicy=mention` forces mention-only; processes also use `autoAct=mention`. Included in default `BOOTSTRAP_ROOMS=all` (or `BOOTSTRAP_ROOMS=chain` for Chain-only).

**Brief** (`bot_seed_brief`) — intake:

```bash
eval "$(npx tsx scripts/emit-chain-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_brief_do_not_use_in_prod \
CHATAO_BOT_NAME="$BRIEF_NAME" \
CHATAO_ROOM_ID=room_seed_chain \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/openai-stream-bot-example
```

**Outline** / **Compose** / **Polish** — same pattern with `chtb_local_dev_{outline,compose,polish}_do_not_use_in_prod` and `$OUTLINE_*` / `$COMPOSE_*` / `$POLISH_*`. Polish is last: its reply clears peer mentions, and that is the summary the human sees.

#### Collect (`room_seed_collect`) — openai-stream

Public room on the sidebar. One phase per bot: human → Dispatcher → Survey / Researcher → Joiner(system) → Reviewer → human. A human send routes to Dispatcher; Dispatcher's reply fans out to Survey and Researcher; the first worker reply wakes nobody and the second completes the non-AI Joiner, whose `[Joiner complete]` system message bundles the ask and both replies and mentions Reviewer, whose summary mentions the human. Joiner progress is recomputed from messages already stored, and each bot's prompt includes the recent room transcript (messages after its own last message are the current round). The room stores only `flow_seed_collect`. Room `autoActPolicy=mention`. Included in default `BOOTSTRAP_ROOMS=all` (or `BOOTSTRAP_ROOMS=collect`).

**Dispatcher** (`bot_seed_dispatch`):

```bash
eval "$(npx tsx scripts/emit-collect-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_dispatch_do_not_use_in_prod \
CHATAO_BOT_NAME="$DISPATCHER_NAME" \
CHATAO_ROOM_ID=room_seed_collect \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/openai-stream-bot-example
```

**Survey** / **Researcher** / **Reviewer** — same pattern with `chtb_local_dev_{survey,researcher,review}_do_not_use_in_prod` and `$SURVEY_*` / `$RESEARCHER_*` / `$REVIEWER_*`.

#### Check (`room_seed_check`) — openai-stream

Public room on the sidebar. Quality gate: human → Worker → Checker → Decisioner. Checker judges complete/correct/clear against the ask and ends its message with a ```json block (`{"verdict":"PASS"|"FAIL","feedback":"..."}`) without presenting the final result; the non-AI Decisioner branches on the verdict — PASS to the human, FAIL back to Worker for revision with Checker's feedback in the `[Decisioner]` bundle, and a missing/unparseable block takes the `else` edge to the human. The Decisioner has `maxRounds: 3`: at most three revise rounds per human message; a fourth revise routes to the human instead with a `(revise limit reached)` note, and a new human message resets the count. Type a task in the room (no @ needed); Worker drafts, Checker verdicts PASS/FAIL. The room stores only `flow_seed_check`. Room `autoActPolicy=mention`. Included in default `BOOTSTRAP_ROOMS=all` (or `BOOTSTRAP_ROOMS=check`). Edit the graph in the Flows page canvas (drag nodes, draw edges, click the Decisioner diamond for its rules / max-rounds or an edge for condition labels) or the table editor fallback; both edit the same draft and Save applies either.

**Worker** (`bot_seed_worker`):

```bash
eval "$(npx tsx scripts/emit-check-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_worker_do_not_use_in_prod \
CHATAO_BOT_NAME="$WORKER_NAME" \
CHATAO_ROOM_ID=room_seed_check \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
npm start -w @chatao/openai-stream-bot-example
```

**Checker** — same pattern with `chtb_local_dev_checker_do_not_use_in_prod` and `$CHECKER_*`.

#### Devs (`room_seed_dev_team`) — claude-code

Public room, `autoActPolicy=mention`, no flow. Five seats: Product, Interface designer, Architect, Engineer, Tester. Reply policy is `mention`. Only Product asks the human. `scripts/start-all.sh` writes each bot's MCP config and skills into that bot's workdir.

**Product** (`bot_seed_product`):

```bash
eval "$(npx tsx scripts/emit-dev-team-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_product_do_not_use_in_prod \
CHATAO_BOT_NAME="$PRODUCT_NAME" \
CHATAO_ROOM_ID=room_seed_dev_team \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

**Interface designer** / **Architect** / **Engineer** / **Tester** — same pattern with `chtb_local_dev_{interface,architect,engineer,quality}_do_not_use_in_prod` and `$INTERFACE_NAME` / `$ARCHITECT_NAME` / `$ENGINEER_NAME` / `$QUALITY_NAME`.


#### Minutes (`room_seed_doc_analysis`) — claude-code

Public room, display name Minutes, `autoActPolicy=mention`, no flow. Seats: Reader, Interpreter, Registrar, Tracker, Inquirer, and Translator (`bot_seed_minutes_translator`, slug `minutes-translator`). Translator is a Claude Code bot with reply policy `mention`. He translates the meeting text Reader posted, in the room or the file paths, into Chinese, and he reads those files. He hands off the Chinese text by the size rule in the split skill and does not paste a huge translation into the room. The character cutoffs stay in that skill. He does not ask the human, does not walk the folder, and does not decide meaning, decisions, commitments, or questions. Chinese (`bot_seed_han`) stays in Glass only. `start-all` starts that openai-stream process once, with Glass, and does not start him again. `BOOTSTRAP_ROOMS=meetings` starts Translator with the other Minutes Claude bots and does not start Chinese. The human addresses Reader. Only Reader asks the human. Only Reader reads a folder. Other bots do not walk the folder. A folder path is one input. Reader lists that folder, walks it in filename order, converts each screenshot to text, skips a file that is already text, and posts the converted text in that same order. Then Reader hands off by the size rule in the split skill, and mentions Interpreter, Registrar, Tracker, Inquirer, and Translator with `@Name (id=… kind=bot)`. They read the room text or the files. Meaning belongs to Interpreter, decisions to Registrar, commitments to Tracker, what to ask to Inquirer, and Chinese wording to Translator. No turn order. No Archivist. `scripts/start-all.sh` writes each Claude bot's `.mcp.json` (empty server map) and skills into that bot's workdir. Screenshot and text files are Claude Read. Splitting a long text is the shell. Translator's skills are Claude Read and that same split skill. No Playwright. A saved sqlite profile on the Claude seat ids is not overwritten, except Reader: a duty that does not mention a folder is replaced with the seeded duty. A duty that already mentions a folder stays, unless it still mentions `bot_seed_han` and does not mention `bot_seed_minutes_translator`. A hand-edited Reader duty that already names the new id stays. Chinese's Glass duty is not overwritten. Seed drops `bot_seed_han` from Minutes membership. The other seats keep a saved duty until `apps/server/data/chatao.sqlite` is wiped or the bot is edited.

**Reader** (`bot_seed_meeting_reader`):

```bash
eval "$(npx tsx scripts/emit-meetings-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_meeting_reader_do_not_use_in_prod \
CHATAO_BOT_NAME="$MEETING_READER_NAME" \
CHATAO_ROOM_ID=room_seed_doc_analysis \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

**Interpreter** / **Registrar** / **Tracker** / **Inquirer** / **Translator** — same pattern with `chtb_local_dev_{interpreter,registrar,tracker,inquirer,minutes_translator}_do_not_use_in_prod` and `$INTERPRETER_NAME` / `$REGISTRAR_NAME` / `$TRACKER_NAME` / `$INQUIRER_NAME` / `$MINUTES_TRANSLATOR_NAME`. Translator's workdir slug is `minutes-translator`.

#### Specs (`room_seed_review`) — claude-code

Public room, display name Specs, `autoActPolicy=mention`, no flow. The room id stays `room_seed_review`. Incoming product writeups from other humans, not the Devs brief and not a meeting. Three seats: Reader, Gaps, Conflict. Specs' Reader (`bot_seed_review_reader`) is a different bot from Minutes' Reader and from Design's Reader. The human addresses this Reader. Only this Reader asks the human. Reader names Gaps and Conflict. Same size handoff, same empty MCP map, skills in the workdir. A saved sqlite profile on these ids is not overwritten.

**Reader** (`bot_seed_review_reader`):

```bash
eval "$(npx tsx scripts/emit-review-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_review_reader_do_not_use_in_prod \
CHATAO_BOT_NAME="$REVIEW_READER_NAME" \
CHATAO_ROOM_ID=room_seed_review \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

**Gaps** / **Conflict** — same pattern with `chtb_local_dev_{gaps,conflict}_do_not_use_in_prod` and `$GAPS_NAME` / `$CONFLICT_NAME`.

#### Design (`room_seed_design`) — claude-code

Public room, display name Design, `autoActPolicy=mention`, no flow. Technical design documents the human pasted or linked. Three seats, not shared with Specs or Minutes: Reader (`bot_seed_design_reader`), Questioner (`bot_seed_design_questioner`), Commenter (`bot_seed_design_commenter`). The human addresses this Reader. Only this Reader asks the human. Reader then mentions Questioner and Commenter with `@Name (id=… kind=bot)`. Questioner lists questions about whether the design holds: assumptions, interfaces, and what happens on failure. Questioner does not draft comments. Commenter drafts comments the human can paste onto the doc. Commenter does not decide the design and does not write back to the wiki. Same size handoff as Specs: Reader uses the split-long-text skill and Claude Read. Empty MCP map. Skills land in each bot's workdir. `scripts/start-all.sh` starts the three Claude bots once. A saved sqlite profile on these ids is not overwritten (fill-if-blank).

**Reader** (`bot_seed_design_reader`):

```bash
eval "$(npx tsx scripts/emit-design-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_design_reader_do_not_use_in_prod \
CHATAO_BOT_NAME="$DESIGN_READER_NAME" \
CHATAO_ROOM_ID=room_seed_design \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

**Questioner** / **Commenter** — same pattern with `chtb_local_dev_{design_questioner,design_commenter}_do_not_use_in_prod` and `$DESIGN_QUESTIONER_NAME` / `$DESIGN_COMMENTER_NAME`.

#### Pulls (`room_seed_pulls`) — claude-code

Public room, display name Pulls, `autoActPolicy=mention`, no flow. Pull-request review. Three seats, not shared with Design, Specs, or Minutes: Reader (`bot_seed_pulls_reader`), Questioner (`bot_seed_pulls_questioner`), Commenter (`bot_seed_pulls_commenter`). The human addresses this Reader with a diff or a link. Only this Reader asks the human. Reader then mentions Questioner and Commenter with `@Name (id=… kind=bot)`. Questioner lists what fails the review judgments and does not draft the review comment. Commenter drafts comments the human can paste on the pull request. Commenter does not approve, does not merge, and does not post to GitHub. The judgments are stated as judgments, with no textbook example: the code stays simple enough for a person to maintain; single responsibility, open-closed, Liskov, interface segregation, dependency inversion, Law of Demeter, and composition over inheritance; name a design pattern only when the change needs one; reuse existing code, and a refactor so it can be reused is allowed when that refactor still meets the judgments; unit tests and integration tests cover the change; needed logs are failures, external calls, and state changes, with no running commentary; a monitor where production behavior needs to be observed; changed lines (additions plus deletions) at most 400, files touched at most 8, cyclomatic complexity of a changed function at most 10, and the number is reported when it is over. Same size handoff as Design: Reader uses the split-long-text skill and Claude Read. Questioner and Commenter use Claude Read. Empty MCP map. Skills land in each bot's workdir. `scripts/start-all.sh` starts the three Claude bots once. A saved sqlite profile on these ids is not overwritten (fill-if-blank).

**Reader** (`bot_seed_pulls_reader`):

```bash
eval "$(npx tsx scripts/emit-pulls-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_pulls_reader_do_not_use_in_prod \
CHATAO_BOT_NAME="$PULLS_READER_NAME" \
CHATAO_ROOM_ID=room_seed_pulls \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
CLAUDE_STREAM=1 \
npm start -w @chatao/claude-code-bot-example
```

**Questioner** / **Commenter** — same pattern with `chtb_local_dev_{pulls_questioner,pulls_commenter}_do_not_use_in_prod` and `$PULLS_QUESTIONER_NAME` / `$PULLS_COMMENTER_NAME`.

#### Robotao (`room_seed_robotao`) — openai-stream

Same package as Glass / Chain / Collect / Check. Its endpoint is separate: `BAOTAO_OPENAI_MODEL`, `BAOTAO_OPENAI_BASE_URL`, and `BAOTAO_OPENAI_API_KEY` are passed to this process as `OPENAI_MODEL`, `OPENAI_BASE_URL`, and `OPENAI_API_KEY`.

**Baotao** (`bot_seed_baotao`):

```bash
eval "$(npx tsx scripts/emit-baotao-bot-env.ts)"
CHATAO_BOT_TOKEN=chtb_local_dev_baotao_do_not_use_in_prod \
CHATAO_BOT_NAME="$BAOTAO_NAME" \
CHATAO_ROOM_ID=room_seed_robotao \
CHATAO_URL=http://127.0.0.1:8787 \
CHATAO_WS_URL=ws://127.0.0.1:8787/ws \
BAOTAO_OPENAI_BASE_URL=http://127.0.0.1:11434/v1 \
BAOTAO_OPENAI_MODEL=qwen3 \
BAOTAO_OPENAI_API_KEY=ollama \
OPENAI_BASE_URL="$BAOTAO_OPENAI_BASE_URL" \
OPENAI_MODEL="$BAOTAO_OPENAI_MODEL" \
OPENAI_API_KEY="$BAOTAO_OPENAI_API_KEY" \
npm start -w @chatao/openai-stream-bot-example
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

Health: `GET http://localhost:8787/api/health`. The `chatao-data` volume is mounted at `/data/chatao.sqlite` in the server container.

## Developer bots

- SDK guide: [`docs/sdk.md`](docs/sdk.md)
- OpenAI stream example: [`taobots/openai-stream-bot`](taobots/openai-stream-bot) (Glass, Chain, Collect, Check, and Robotao)
- Cursor Agent example: [`taobots/cursor-agent-bot`](taobots/cursor-agent-bot)
- Claude Code CLI example: [`taobots/claude-code-bot`](taobots/claude-code-bot)

## Smokes

```bash
npm run smoke            # realtime two-client
npm run smoke:phase6     # tokens, permissions, idempotency ACK
npm run smoke:openai-stream
npm run smoke:cursor-agent   # SKIP if agent/cursor-agent missing
npm run smoke:claude-code
```

## Status

Protocol v1, server, web client, `@chatao/sdk`, and example bots. Docs: [`docs/protocol-v1.md`](docs/protocol-v1.md), [`docs/sdk.md`](docs/sdk.md), [`docs/deploy-render.md`](docs/deploy-render.md).
