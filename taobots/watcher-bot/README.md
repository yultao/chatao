# Watcher bot (`@chatao/watcher-bot`)

Thin sensor for Minutes. Watcher watches a folder; new meeting-caption screenshots are batched after a **1s quiet period** and handed to **Reader** with one hint message — count, filenames, each full path on its own bare line, and a structured `@Reader` mention. The bare paths render the screenshots inline, once, in Watcher's message. Reader reads those paths, converts them to transcript text, posts the transcript text only (no paths — no second rendering), and hands off to Registrar, Translator, and Inquirer (Inquirer immediately proposes questions from the transcript). Watcher runs no model and posts no transcript.

Hint format:

```
Watcher: 2 new screenshot(s): `b.png`, `c.jpg`
/Users/yultao/Taobots/taobot_watcher/screenshots/b.png
/Users/yultao/Taobots/taobot_watcher/screenshots/c.jpg
@Reader (id=bot_seed_meeting_reader kind=bot) — please read these screenshots, convert them to transcript text in filename order, post the transcript text only (no paths), then hand off.
```

## Configure the screenshot folder

Precedence: `CHATAO_SCREENSHOT_DIR` env > `screenshotDir` in `~/.chatao/config.json` > `<bot workdir>/screenshots` (default workdir `~/Taobots/taobot_watcher`, so `~/Taobots/taobot_watcher/screenshots`).

```json
{ "screenshotDir": "~/Screenshots/meetings" }
```

First run baselines screenshots already in the folder (recorded in the ledger, **not** posted) so pointing Watcher at e.g. `~/Desktop` does not dump history into Minutes. `WATCHER_PROCESS_EXISTING=1` hands the backlog to Reader instead. Handed-off files are recorded by content hash in `<workdir>/watcher-ledger.json` when the hint post succeeds; restarts never repost. Room offline / no token: nothing is marked, the batch retries on later scans. Mention `@Watcher` in Minutes for a status report.

## Env

| Variable | Required | Notes |
| --- | --- | --- |
| `CHATAO_BOT_TOKEN` | to post | Local seed token (see seed `watcher.md`). Unset = batches stay pending. |
| `CHATAO_ROOM_ID` | no | Default `room_seed_minutes`. |
| `CHATAO_SCREENSHOT_DIR` / `CHATAO_CONFIG` | no | Folder override / config file location. Invalid config fails startup naming file + field. |
| `CHATAO_WORKDIR` / `CLAUDE_WORKDIR` | no | Default `~/Taobots/taobot_watcher` (ledger, lock, default screenshots/). |
| `WATCHER_QUIET_MS` / `WATCHER_SCAN_MS` | no | Defaults 1000 / 1000. |
| `WATCHER_PROCESS_EXISTING` | no | `1` = hand pre-existing screenshots to Reader on first run instead of baselining. |

## Run

```bash
npm run bootstrap:local   # starts Watcher with the Minutes bots
npm test -w @chatao/watcher-bot
```
