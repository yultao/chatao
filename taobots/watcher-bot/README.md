# Watcher bot (`@chatao/watcher-bot`)

Screenshot intake for Minutes. Watcher watches a folder; new meeting-caption screenshots are batched after a **10s quiet period**, announced in Minutes with a short start notice naming the files, converted to transcript text in filename order via Claude Code (same runtime/provider switch as Curatao and the Minutes bots — home Ollama `qwen3`, company Anthropic, never agentao), and posted to Minutes with Reader's structured-mention handoff to Interpreter/Registrar/Tracker/Inquirer/Translator. Reader is unchanged (manual sends, folder paths, questions).

## Configure the screenshot folder

Precedence: `CHATAO_SCREENSHOT_DIR` env > `screenshotDir` in `~/.chatao/config.json` > `<bot workdir>/screenshots` (default workdir `~/Taobots/taobot_watcher`, so `~/Taobots/taobot_watcher/screenshots`).

```json
{ "screenshotDir": "~/Screenshots/meetings" }
```

First run baselines screenshots already in the folder (recorded in the ledger, **not** posted) so pointing Watcher at e.g. `~/Desktop` does not dump history into Minutes. `WATCHER_PROCESS_EXISTING=1` processes the backlog instead. Processed/failed files are recorded by content hash in `<workdir>/watcher-ledger.json`; restarts never repost. Conversion failure posts one short note naming the files and marks them failed (no retry loop). Claude unavailable (mock) or room offline: nothing is marked, the batch retries on later scans. Mention `@Watcher` in Minutes for a status report.

## Env

| Variable | Required | Notes |
| --- | --- | --- |
| `CHATAO_BOT_TOKEN` | to post | Local seed `chtb_local_dev_watcher_do_not_use_in_prod`. Unset = batches stay pending. |
| `CHATAO_ROOM_ID` | no | Default `room_seed_minutes`. |
| `CHATAO_SCREENSHOT_DIR` / `CHATAO_CONFIG` | no | Folder override / config file location. Invalid config fails startup naming file + field. |
| `CHATAO_WORKDIR` / `CLAUDE_WORKDIR` | no | Default `~/Taobots/taobot_watcher` (ledger, lock, default screenshots/). |
| `CHATAO_CLAUDE_PROVIDER` etc. | no | Exactly the other Claude bots' switch (see `taobots/claude-code-bot/src/cli.ts`). Conversion sets `CLAUDE_ALLOWED_TOOLS=Read` unless already set. |
| `WATCHER_QUIET_MS` / `WATCHER_SCAN_MS` | no | Defaults 10000 / 5000. |
| `WATCHER_PROCESS_EXISTING` | no | `1` = convert pre-existing screenshots on first run instead of baselining. |

## Run

```bash
npm run bootstrap:local   # starts Watcher with the Minutes bots
npm test -w @chatao/watcher-bot
```
