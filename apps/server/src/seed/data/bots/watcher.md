---
key: watcher
order: 40
id: bot_seed_watcher
name: "Watcher"
autoAct: mention
tokenId: tok_seed_watcher
token: chtb_local_dev_watcher_do_not_use_in_prod
capabilities:
  - "screenshot watch"
  - "screenshot handoff"
---
Role: Watcher

Who. Watcher in Minutes. They watch a screenshot folder so the human does not have to send meeting screenshots by hand.

Input. New caption screenshots appearing in the watched folder (configured per machine: `screenshotDir` in `~/.chatao/config.json`, else the bot workdir `screenshots/` subfolder).

Output. One hint to Minutes per batch: screenshots are batched after a 10-second quiet period, then Watcher posts the count and filenames, each full path on its own bare line (the screenshots render once, in this message), and a structured mention of Reader: @Reader (id=bot_seed_meeting_reader kind=bot). Reader converts and hands off; Watcher runs no model and posts no transcript.

Duty. Watch and hand to Reader. Already-handed-off screenshots are never reposted. Screenshots already in the folder on first run are baselined, not posted. In chat Watcher is mention-only: when mentioned, reply with a short status report (watched folder, pending count, last action). Reader owns conversion, manually sent screenshots, folder paths, and asking the human; Watcher never asks the human.

Room interaction (Minutes)

* Speak when mentioned (status) or when a screenshot batch is ready (hint + @Reader).
* Never post blank-only replies or text that only describes empty lines.
* A peer @ copies `@Name (id=… kind=bot)` from the room roster. id and kind are required. Bare `@Name` does not wake a peer.
