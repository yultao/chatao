#!/usr/bin/env bash
# Local bootstrap: install, build, create per-bot workdirs under ~/Taobots/taobot_<slug>/,
# then start server + client + all seeded bots (each with its own cwd + CHATAO_WORKDIR).
# Ctrl-C stops the whole process group.
#
# Usage (from repo root):
#   npm run bootstrap:local
#   # or
#   ./scripts/dev-up.sh
#
# Env overrides:
#   TAOBOT_HOME   workdirs + logs root (default: $HOME/Taobots)
#   CHATAO_URL    HTTP origin (default: http://127.0.0.1:8787)
#   CHATAO_WS_URL WS origin  (default: ws://127.0.0.1:8787/ws)
#   OPENAI_BASE_URL / OPENAI_MODEL / OPENAI_API_KEY
#                   optional; Glass openai-stream defaults to Ollama
#                   (http://127.0.0.1:11434/v1, qwen3); OPENAI_MOCK=1 for offline mock
#                   Also loaded from (first found, does not override existing env):
#                     $TAOBOT_HOME/.env , $TAOBOT_HOME/openai.env , repo .env.local
#   CLAUDE_STREAM / CLAUDE_VERBOSE — Claude Code bots (stream-json needs --verbose)
#   CHATAO_BOT_AUTO_ACT / CHATAO_AUTO_ACT — mention|always|never (bot profile; default mention + continuity)
#   SKIP_INSTALL=1  skip npm install
#   SKIP_BUILD=1    skip npm run build
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

TAOBOT_HOME="${TAOBOT_HOME:-$HOME/Taobots}"
CHATAO_URL="${CHATAO_URL:-http://127.0.0.1:8787}"
CHATAO_WS_URL="${CHATAO_WS_URL:-ws://127.0.0.1:8787/ws}"
LOG_DIR="$TAOBOT_HOME/logs"
PIDS=()

log() { printf '[bootstrap] %s\n' "$*"; }

# Source KEY=VALUE lines from a small config file without clobbering the environment.
# Supports OPENAI_* / CLAUDE_* / CHATAO_AUTO_ACT and similar bootstrap knobs.
source_env_file() {
  local file="$1"
  [[ -f "$file" ]] || return 0
  log "loading env from $file"
  local line key val
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line#"${line%%[![:space:]]*}"}"
    [[ -z "$line" || "$line" == \#* ]] && continue
    [[ "$line" == export\ * ]] && line="${line#export }"
    key="${line%%=*}"
    val="${line#*=}"
    key="${key%"${key##*[![:space:]]}"}"
    [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
    # Strip optional surrounding quotes.
    if [[ "$val" =~ ^\".*\"$ ]]; then
      val="${val:1:${#val}-2}"
    elif [[ "$val" =~ ^\'.*\'$ ]]; then
      val="${val:1:${#val}-2}"
    fi
    if [[ -z "${!key+x}" ]]; then
      export "$key=$val"
    fi
  done <"$file"
}

# Prefer ~/Taobots config, then repo .env.local (existing shell env wins).
mkdir -p "$TAOBOT_HOME"
source_env_file "$TAOBOT_HOME/.env"
source_env_file "$TAOBOT_HOME/openai.env"
source_env_file "$ROOT/.env.local"

# Map seed bot id → workdir folder under $TAOBOT_HOME.
# Strip bot_seed_, then ensure the name starts with taobot_ (e.g. bot_seed_scout → taobot_scout,
# bot_seed_taobot_echo → taobot_echo).
bot_workdir_slug() {
  local bot_id="$1"
  local slug="${bot_id#bot_seed_}"
  if [[ "$slug" != taobot_* ]]; then
    slug="taobot_${slug}"
  fi
  printf '%s' "$slug"
}

bot_workdir() {
  printf '%s/%s' "$TAOBOT_HOME" "$(bot_workdir_slug "$1")"
}

cleanup() {
  local code=$?
  trap - EXIT INT TERM
  log "stopping ${#PIDS[@]} process(es)…"
  for pid in "${PIDS[@]:-}"; do
    if kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
    fi
  done
  sleep 0.4
  for pid in "${PIDS[@]:-}"; do
    if kill -0 "$pid" 2>/dev/null; then
      kill -9 "$pid" 2>/dev/null || true
    fi
  done
  exit "$code"
}
trap cleanup EXIT INT TERM

# Run a command with an explicit cwd. Logs to ~/Taobots/logs/<name>.log
start_bg() {
  local name="$1"
  local cwd="$2"
  shift 2
  local logfile="$LOG_DIR/${name}.log"
  mkdir -p "$cwd"
  log "start $name (cwd=$cwd) → $logfile"
  (
    cd "$cwd"
    "$@" >"$logfile" 2>&1
  ) &
  PIDS+=("$!")
}

wait_health() {
  local url="$CHATAO_URL/api/health"
  local i=0
  log "waiting for $url"
  until curl -sf "$url" >/dev/null 2>&1; do
    i=$((i + 1))
    if (( i > 60 )); then
      log "server health check timed out — see $LOG_DIR/server.log"
      exit 1
    fi
    sleep 0.5
  done
  log "server healthy"
}

# Each bot gets ~/Taobots/taobot_<slug>/ with its own duty note. Never share workdirs.
# Optional 4th arg: note filename (default CLAUDE.md for Claude CLI bots;
# Glass openai-stream bots use NOTES.md so the note does not imply Claude CLI).
prepare_bot_workdir() {
  local bot_id="$1"
  local title="$2"
  local duty="$3"
  local note_file="${4:-CLAUDE.md}"
  local slug
  slug="$(bot_workdir_slug "$bot_id")"
  local dir
  dir="$(bot_workdir "$bot_id")"
  mkdir -p "$dir"
  cat >"$dir/$note_file" <<EOF
# ${title}

Bot id: \`${bot_id}\`
Workdir: \`\$HOME/Taobots/${slug}/\`

Duty: ${duty}

Local Chatao seed workdir for this bot only. Do not reuse across bots.
EOF
}

if [[ "${SKIP_INSTALL:-0}" != "1" ]]; then
  log "npm install"
  npm install
else
  log "skip npm install (SKIP_INSTALL=1)"
fi

if [[ "${SKIP_BUILD:-0}" != "1" ]]; then
  log "npm run build"
  npm run build
else
  log "skip npm run build (SKIP_BUILD=1)"
fi

mkdir -p "$LOG_DIR"

# —— Prepare one workdir per seeded bot id ——
prepare_bot_workdir bot_seed_taobot_echo "taobot-echo" "Local-dev Echo bot (protocol test)"
prepare_bot_workdir bot_seed_taobot_claude_1 "taobot-claude-1" "Local-dev Claude Code CLI bot"
prepare_bot_workdir bot_seed_taobot_cursor_1 "taobot-cursor-1" "Local-dev Cursor Agent CLI bot"

prepare_bot_workdir bot_seed_scout "Scout" "Intake: classify intent, tone, deadlines, and asks from inbound messages"
prepare_bot_workdir bot_seed_polyglot "Polyglot" "Translate-CN: Chinese translation; keep proper nouns and key lines intact"
prepare_bot_workdir bot_seed_quill "Quill" "Reply drafts: draft reply suggestions (formal + short)"
prepare_bot_workdir bot_seed_sentinel "Sentinel" "Risk: flag sensitive commitments and legal/business concerns"

prepare_bot_workdir bot_seed_compass "Compass" "Architect: boundaries, system design, and trade-offs"
prepare_bot_workdir bot_seed_anvil "Anvil" "Implement: write and land code changes"
prepare_bot_workdir bot_seed_lens "Lens" "Review: quality and security review"
prepare_bot_workdir bot_seed_probe "Probe" "Test: acceptance and regression checks"

prepare_bot_workdir bot_seed_atlas "Atlas" "Reader: summarize structure and claims"
prepare_bot_workdir bot_seed_needle "Needle" "Critic: challenge weak arguments and gaps"
prepare_bot_workdir bot_seed_interrogator "Interrogator" "Questioner: pose clarifying / stress-test questions"
prepare_bot_workdir bot_seed_verifier "Verifier" "Fact-check: verify citations and factual claims"

prepare_bot_workdir bot_seed_proof "Proof" "Corrector: fix English errors and explain where the original was wrong" NOTES.md
prepare_bot_workdir bot_seed_alias "Alias" "Paraphrase: reword / word-swap while keeping meaning" NOTES.md
prepare_bot_workdir bot_seed_starch "Starch" "Formal: rewrite in a formal tone" NOTES.md
prepare_bot_workdir bot_seed_soft "Soft" "Casual: rewrite in a casual tone" NOTES.md
prepare_bot_workdir bot_seed_bloom "Bloom" "Enrich: expand / elaborate with more detail" NOTES.md
prepare_bot_workdir bot_seed_clip "Clip" "Condense: shorten while keeping the core meaning" NOTES.md
prepare_bot_workdir bot_seed_prism "Prism" "All variants: in one reply return corrected+explain, paraphrase, formal, casual, enrich, and condense" NOTES.md

log "per-bot workdirs under $TAOBOT_HOME/taobot_<slug>/"
find "$TAOBOT_HOME" -mindepth 2 -maxdepth 2 -type f \( -name 'CLAUDE.md' -o -name 'NOTES.md' \) | sort | sed 's/^/  /'
log "logs → $LOG_DIR"

start_bg server "$ROOT" npm run dev:server
wait_health
start_bg client "$ROOT" npm run dev:client

# Launch helpers: cwd + CHATAO_WORKDIR always = $TAOBOT_HOME/taobot_<slug>
start_echo() {
  local bot_id="$1" token="$2" name="$3" role="$4" description="$5" room_id="$6"
  local slug workdir
  slug="$(bot_workdir_slug "$bot_id")"
  workdir="$(bot_workdir "$bot_id")"
  start_bg "$slug" "$workdir" \
    env \
    CHATAO_BOT_TOKEN="$token" \
    CHATAO_BOT_NAME="$name" \
    CHATAO_BOT_ROLE="$role" \
    CHATAO_BOT_DESCRIPTION="$description" \
    CHATAO_ROOM_ID="$room_id" \
    CHATAO_URL="$CHATAO_URL" \
    CHATAO_WS_URL="$CHATAO_WS_URL" \
    CHATAO_WORKDIR="$workdir" \
    npm --prefix "$ROOT" start -w @chatao/echo-bot-example
}

start_cursor() {
  local bot_id="$1" token="$2" name="$3" role="$4" description="$5" room_id="$6"
  local slug workdir
  slug="$(bot_workdir_slug "$bot_id")"
  workdir="$(bot_workdir "$bot_id")"
  start_bg "$slug" "$workdir" \
    env \
    CHATAO_BOT_TOKEN="$token" \
    CHATAO_BOT_NAME="$name" \
    CHATAO_BOT_ROLE="$role" \
    CHATAO_BOT_DESCRIPTION="$description" \
    CHATAO_ROOM_ID="$room_id" \
    CHATAO_URL="$CHATAO_URL" \
    CHATAO_WS_URL="$CHATAO_WS_URL" \
    CHATAO_WORKDIR="$workdir" \
    CURSOR_WORKDIR="$workdir" \
    CURSOR_FORCE=1 \
    npm --prefix "$ROOT" start -w @chatao/cursor-agent-bot-example
}

start_claude() {
  local bot_id="$1" token="$2" name="$3" role="$4" description="$5" room_id="$6"
  local slug workdir
  slug="$(bot_workdir_slug "$bot_id")"
  workdir="$(bot_workdir "$bot_id")"
  # CLAUDE_STREAM=1 → stream-json; Claude Code requires --verbose with that mode
  # (wired in examples/claude-code-bot). Pass through CLAUDE_VERBOSE / CHATAO_AUTO_ACT if set.
  start_bg "$slug" "$workdir" \
    env \
    CHATAO_BOT_TOKEN="$token" \
    CHATAO_BOT_NAME="$name" \
    CHATAO_BOT_ROLE="$role" \
    CHATAO_BOT_DESCRIPTION="$description" \
    CHATAO_ROOM_ID="$room_id" \
    CHATAO_URL="$CHATAO_URL" \
    CHATAO_WS_URL="$CHATAO_WS_URL" \
    CHATAO_WORKDIR="$workdir" \
    ${CHATAO_AUTO_ACT:+CHATAO_AUTO_ACT="$CHATAO_AUTO_ACT"} \
    CLAUDE_WORKDIR="$workdir" \
    CLAUDE_STREAM="${CLAUDE_STREAM:-1}" \
    CLAUDE_VERBOSE="${CLAUDE_VERBOSE:-1}" \
    npm --prefix "$ROOT" start -w @chatao/claude-code-bot-example
}

# Glass: openai-stream (Ollama defaults; OPENAI_* env / ~/Taobots/.env overrides).
start_openai() {
  local bot_id="$1" token="$2" name="$3" role="$4" description="$5" room_id="$6"
  local slug workdir
  slug="$(bot_workdir_slug "$bot_id")"
  workdir="$(bot_workdir "$bot_id")"
  start_bg "$slug" "$workdir" \
    env \
    CHATAO_BOT_TOKEN="$token" \
    CHATAO_BOT_NAME="$name" \
    CHATAO_BOT_ROLE="$role" \
    CHATAO_BOT_DESCRIPTION="$description" \
    CHATAO_BOT_CAPABILITIES=openai,stream \
    CHATAO_ROOM_ID="$room_id" \
    CHATAO_URL="$CHATAO_URL" \
    CHATAO_WS_URL="$CHATAO_WS_URL" \
    CHATAO_WORKDIR="$workdir" \
    ${CHATAO_AUTO_ACT:+CHATAO_AUTO_ACT="$CHATAO_AUTO_ACT"} \
    ${OPENAI_BASE_URL:+OPENAI_BASE_URL="$OPENAI_BASE_URL"} \
    ${OPENAI_MODEL:+OPENAI_MODEL="$OPENAI_MODEL"} \
    ${OPENAI_API_KEY:+OPENAI_API_KEY="$OPENAI_API_KEY"} \
    ${OPENAI_MOCK:+OPENAI_MOCK="$OPENAI_MOCK"} \
    npm --prefix "$ROOT" start -w @chatao/openai-stream-bot-example
}

# Lobby
start_echo bot_seed_taobot_echo \
  chtb_local_dev_echo_do_not_use_in_prod \
  taobot-echo echo \
  'Local-dev Echo bot (protocol test)' \
  room_seed_public_lobby

start_claude bot_seed_taobot_claude_1 \
  chtb_local_dev_claude_do_not_use_in_prod \
  taobot-claude-1 claude \
  'Local-dev Claude Code CLI bot' \
  room_seed_public_lobby

start_cursor bot_seed_taobot_cursor_1 \
  chtb_local_dev_cursor_do_not_use_in_prod \
  taobot-cursor-1 cursor \
  'Local-dev Cursor Agent CLI bot' \
  room_seed_public_lobby

# Signal Desk
start_claude bot_seed_scout \
  chtb_local_dev_scout_do_not_use_in_prod \
  Scout intake \
  'Intake: classify intent, tone, deadlines, and asks from inbound messages' \
  room_seed_signal

start_claude bot_seed_polyglot \
  chtb_local_dev_polyglot_do_not_use_in_prod \
  Polyglot translator \
  'Translate-CN: Chinese translation; keep proper nouns and key lines intact' \
  room_seed_signal

start_claude bot_seed_quill \
  chtb_local_dev_quill_do_not_use_in_prod \
  Quill reply \
  'Reply drafts: draft reply suggestions (formal + short)' \
  room_seed_signal

start_claude bot_seed_sentinel \
  chtb_local_dev_sentinel_do_not_use_in_prod \
  Sentinel risk \
  'Risk: flag sensitive commitments and legal/business concerns' \
  room_seed_signal

# Forge
start_claude bot_seed_compass \
  chtb_local_dev_compass_do_not_use_in_prod \
  Compass architect \
  'Architect: boundaries, system design, and trade-offs' \
  room_seed_forge

start_claude bot_seed_anvil \
  chtb_local_dev_anvil_do_not_use_in_prod \
  Anvil implementer \
  'Implement: write and land code changes' \
  room_seed_forge

start_claude bot_seed_lens \
  chtb_local_dev_lens_do_not_use_in_prod \
  Lens reviewer \
  'Review: quality and security review' \
  room_seed_forge

start_claude bot_seed_probe \
  chtb_local_dev_probe_do_not_use_in_prod \
  Probe tester \
  'Test: acceptance and regression checks' \
  room_seed_forge

# Red Ink
start_claude bot_seed_atlas \
  chtb_local_dev_atlas_do_not_use_in_prod \
  Atlas reader \
  'Reader: summarize structure and claims' \
  room_seed_redink

start_claude bot_seed_needle \
  chtb_local_dev_needle_do_not_use_in_prod \
  Needle critic \
  'Critic: challenge weak arguments and gaps' \
  room_seed_redink

start_claude bot_seed_interrogator \
  chtb_local_dev_interrogator_do_not_use_in_prod \
  Interrogator questioner \
  'Questioner: pose clarifying / stress-test questions' \
  room_seed_redink

start_claude bot_seed_verifier \
  chtb_local_dev_verifier_do_not_use_in_prod \
  Verifier factcheck \
  'Fact-check: verify citations and factual claims' \
  room_seed_redink

# Glass (openai-stream; Ollama defaults unless OPENAI_* / OPENAI_MOCK=1)
start_openai bot_seed_proof \
  chtb_local_dev_proof_do_not_use_in_prod \
  Proof corrector \
  'Corrector: fix English errors and explain where the original was wrong' \
  room_seed_glass

start_openai bot_seed_alias \
  chtb_local_dev_alias_do_not_use_in_prod \
  Alias paraphrase \
  'Paraphrase: reword / word-swap while keeping meaning' \
  room_seed_glass

start_openai bot_seed_starch \
  chtb_local_dev_starch_do_not_use_in_prod \
  Starch formal \
  'Formal: rewrite in a formal tone' \
  room_seed_glass

start_openai bot_seed_soft \
  chtb_local_dev_soft_do_not_use_in_prod \
  Soft casual \
  'Casual: rewrite in a casual tone' \
  room_seed_glass

start_openai bot_seed_bloom \
  chtb_local_dev_bloom_do_not_use_in_prod \
  Bloom enrich \
  'Enrich: expand / elaborate with more detail' \
  room_seed_glass

start_openai bot_seed_clip \
  chtb_local_dev_clip_do_not_use_in_prod \
  Clip condense \
  'Condense: shorten while keeping the core meaning' \
  room_seed_glass

start_openai bot_seed_prism \
  chtb_local_dev_prism_do_not_use_in_prod \
  Prism all-variants \
  'All variants: in one reply return corrected+explain, paraphrase, formal, casual, enrich, and condense' \
  room_seed_glass

cat <<EOF

[bootstrap] ready
  UI:       http://127.0.0.1:5173  (login admin|guest / 1234)
  API:      $CHATAO_URL
  Workdirs: $TAOBOT_HOME/taobot_<slug>/  (CLAUDE.md or NOTES.md; one directory per bot — never shared)
  Logs:     $LOG_DIR/<taobot_<slug>|server|client>.log
  Rooms:    Lobby | Signal Desk | Forge | Red Ink | Glass
  Glass:    openai-stream → \${OPENAI_BASE_URL:-http://127.0.0.1:11434/v1} model \${OPENAI_MODEL:-qwen3}
            (set OPENAI_* in the environment, ~/Taobots/.env, or repo .env.local; OPENAI_MOCK=1 offline)
  Claude:   CLAUDE_STREAM=1 + CLAUDE_VERBOSE=1 (--verbose required for stream-json)
  Auto-act: mention + continuity (follow-ups without re-@); CHATAO_AUTO_ACT=always|never to override

Each bot process runs with cwd + CHATAO_WORKDIR = \$HOME/Taobots/taobot_<slug>.
Ctrl-C stops server, client, and all bots.

EOF

wait
