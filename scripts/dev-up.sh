#!/usr/bin/env bash
# Local bootstrap: install, build, then start server + client +
# English / Hub / Chain / Collect / Check openai-stream bots + Dev Team + Docs claude-code bots.
# Duty comes from CHATAO_BOT_DESCRIPTION only (no NOTES.md / CLAUDE.md).
# Ctrl-C stops the whole process group.
#
# Usage (from repo root):
#   npm run bootstrap:local
#   # or
#   ./scripts/dev-up.sh
#
# Env overrides:
#   TAOBOT_HOME   logs + Claude workdirs root (default: $HOME/Taobots)
#   CHATAO_URL    HTTP origin (default: http://127.0.0.1:8787)
#   CHATAO_WS_URL WS origin  (default: ws://127.0.0.1:8787/ws)
#   OPENAI_*      openai-stream (English/Hub/Chain/Collect/Check) — edit the block below (not .env files)
#   CHATAO_BOT_AUTO_ACT — mention|always (default mention). English processes are always.
#   Room autoActPolicy is seeded (English always; Hub/Chain/Collect/Check/Dev Team/Docs mention) and overrides the process.
#   CHATAO_CLAUDE_PROVIDER / MODEL / OLLAMA_BASE_URL — Dev Team + Docs (default ollama; edit block)
#   CLAUDE_* / ANTHROPIC_* — inherited by claude-code bots when provider=anthropic
#   BOOTSTRAP_ROOMS — all|english|devteam|docanalysis|hub|chain|collect|check (default: all)
#   SKIP_INSTALL=1  skip npm install
#   SKIP_BUILD=1    skip npm run build
#
# Bot process config (name/role/description/capabilities):
#   English → scripts/emit-english-bot-env.ts → openai-stream
#   Hub → scripts/emit-hub-bot-env.ts → openai-stream
#   Chain → scripts/emit-chain-bot-env.ts → openai-stream
#   Collect → scripts/emit-collect-bot-env.ts → openai-stream
#   Check → scripts/emit-check-bot-env.ts → openai-stream
#   Dev Team → scripts/emit-dev-team-bot-env.ts → claude-code-bot
#   Docs → scripts/emit-doc-analysis-bot-env.ts → claude-code-bot
# Server seed keeps token stubs + room invites only — no behavioral profile.
# Reset seed DB (required after catalog changes / to drop guest + old rooms):
#   rm -f apps/server/data/chatao.sqlite
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# —— OpenAI / English openai-stream bots (edit these; exported to English bots) ——
# Defaults target local Ollama. Do not use ~/Taobots/.env, openai.env, or .env.local.
# Set OPENAI_MOCK=1 for an offline mock stream (no model call).
# If the default local Ollama endpoint is unreachable and OPENAI_MOCK is unset,
# bootstrap falls back to OPENAI_MOCK=1 (does not override intentional remote OpenAI_*).
DEFAULT_OLLAMA_BASE_URL="http://127.0.0.1:11434/v1"
OPENAI_BASE_URL="${OPENAI_BASE_URL:-$DEFAULT_OLLAMA_BASE_URL}"
OPENAI_MODEL="${OPENAI_MODEL:-qwen3}"
OPENAI_API_KEY="${OPENAI_API_KEY:-ollama}"
OPENAI_MOCK="${OPENAI_MOCK:-}"
export OPENAI_BASE_URL OPENAI_MODEL OPENAI_API_KEY
[[ -n "$OPENAI_MOCK" ]] && export OPENAI_MOCK

# —— Claude / Dev Team + Docs claude-code bots (edit these; exported to start_claude) ——
# Single switch — no NOTES/.env priority stacks. See taobots/claude-code-bot/README.md.
#   ollama (default): bot sets ANTHROPIC_BASE_URL + AUTH_TOKEN=ollama + empty API_KEY and --model
#                     so Claude Code skips /login (Dev Team + Docs bots share this)
#   anthropic: normal claude CLI; inherits ANTHROPIC_* / claude login
CHATAO_CLAUDE_PROVIDER="${CHATAO_CLAUDE_PROVIDER:-ollama}"
CHATAO_CLAUDE_MODEL="${CHATAO_CLAUDE_MODEL:-qwen3}"
CHATAO_CLAUDE_OLLAMA_BASE_URL="${CHATAO_CLAUDE_OLLAMA_BASE_URL:-http://127.0.0.1:11434}"
export CHATAO_CLAUDE_PROVIDER CHATAO_CLAUDE_MODEL CHATAO_CLAUDE_OLLAMA_BASE_URL

# Default mention. English processes pass always explicitly (reply without @).
CHATAO_BOT_AUTO_ACT="${CHATAO_BOT_AUTO_ACT:-mention}"
export CHATAO_BOT_AUTO_ACT

TAOBOT_HOME="${TAOBOT_HOME:-$HOME/Taobots}"
CHATAO_URL="${CHATAO_URL:-http://127.0.0.1:8787}"
CHATAO_WS_URL="${CHATAO_WS_URL:-ws://127.0.0.1:8787/ws}"
BOOTSTRAP_ROOMS="${BOOTSTRAP_ROOMS:-all}"
LOG_DIR="$TAOBOT_HOME/logs"
PIDS=()

# Seed rooms (rename in UI anytime)
ROOM_ENGLISH=room_seed_english
ROOM_DEV_TEAM=room_seed_dev_team
ROOM_DOC_ANALYSIS=room_seed_doc_analysis
ROOM_HUB=room_seed_hub
ROOM_CHAIN=room_seed_chain
ROOM_COLLECT=room_seed_collect
ROOM_CHECK=room_seed_check

case "$BOOTSTRAP_ROOMS" in
  all|english|devteam|docanalysis|hub|chain|collect|check) ;;
  *)
    printf '[bootstrap] invalid BOOTSTRAP_ROOMS=%s (use all|english|devteam|docanalysis|hub|chain|collect|check)\n' "$BOOTSTRAP_ROOMS" >&2
    exit 1
    ;;
esac

start_english_bots=0
start_dev_team_bots=0
start_doc_analysis_bots=0
start_hub_bots=0
start_chain_bots=0
start_collect_bots=0
start_check_bots=0
case "$BOOTSTRAP_ROOMS" in
  all)
    start_english_bots=1
    start_dev_team_bots=1
    start_doc_analysis_bots=1
    start_hub_bots=1
    start_chain_bots=1
    start_collect_bots=1
    start_check_bots=1
    ;;
  english)
    start_english_bots=1
    ;;
  devteam)
    start_dev_team_bots=1
    ;;
  docanalysis)
    start_doc_analysis_bots=1
    ;;
  hub)
    start_hub_bots=1
    ;;
  chain)
    start_chain_bots=1
    ;;
  collect)
    start_collect_bots=1
    ;;
  check)
    start_check_bots=1
    ;;
esac

# Bot profile + duty — single sources under scripts/ (not server seed).
# Exported as CHATAO_BOT_NAME / ROLE / DESCRIPTION / CAPABILITIES.
# Loaded after npm install so tsx is available.
load_english_bot_duties() {
  # shellcheck disable=SC1090
  eval "$(npx --no-install tsx "$ROOT/scripts/emit-english-bot-env.ts")"
  : "${PROOF_NAME:?}" "${PROOF_ROLE:?}" "${PROOF_DESC:?}" "${PROOF_CAPS:?}"
  : "${CLIP_NAME:?}" "${CLIP_ROLE:?}" "${CLIP_DESC:?}" "${CLIP_CAPS:?}"
  : "${BLOOM_NAME:?}" "${BLOOM_ROLE:?}" "${BLOOM_DESC:?}" "${BLOOM_CAPS:?}"
  : "${REPHRASE_NAME:?}" "${REPHRASE_ROLE:?}" "${REPHRASE_DESC:?}" "${REPHRASE_CAPS:?}"
  : "${HAN_NAME:?}" "${HAN_ROLE:?}" "${HAN_DESC:?}" "${HAN_CAPS:?}"
  : "${ENG_NAME:?}" "${ENG_ROLE:?}" "${ENG_DESC:?}" "${ENG_CAPS:?}"
}

load_dev_team_bot_duties() {
  # shellcheck disable=SC1090
  eval "$(npx --no-install tsx "$ROOT/scripts/emit-dev-team-bot-env.ts")"
  : "${DESIGNER_NAME:?}" "${DESIGNER_ROLE:?}" "${DESIGNER_DESC:?}" "${DESIGNER_CAPS:?}"
  : "${DEVELOPER_NAME:?}" "${DEVELOPER_ROLE:?}" "${DEVELOPER_DESC:?}" "${DEVELOPER_CAPS:?}"
  : "${TESTER_NAME:?}" "${TESTER_ROLE:?}" "${TESTER_DESC:?}" "${TESTER_CAPS:?}"
}

load_doc_analysis_bot_duties() {
  # shellcheck disable=SC1090
  eval "$(npx --no-install tsx "$ROOT/scripts/emit-doc-analysis-bot-env.ts")"
  : "${READER_NAME:?}" "${READER_ROLE:?}" "${READER_DESC:?}" "${READER_CAPS:?}"
  : "${QUESTIONER_NAME:?}" "${QUESTIONER_ROLE:?}" "${QUESTIONER_DESC:?}" "${QUESTIONER_CAPS:?}"
}

load_hub_bot_duties() {
  # shellcheck disable=SC1090
  eval "$(npx --no-install tsx "$ROOT/scripts/emit-hub-bot-env.ts")"
  : "${LEAD_NAME:?}" "${LEAD_ROLE:?}" "${LEAD_DESC:?}" "${LEAD_CAPS:?}"
  : "${SCOUT_NAME:?}" "${SCOUT_ROLE:?}" "${SCOUT_DESC:?}" "${SCOUT_CAPS:?}"
  : "${CRAFTER_NAME:?}" "${CRAFTER_ROLE:?}" "${CRAFTER_DESC:?}" "${CRAFTER_CAPS:?}"
  : "${CRITIC_NAME:?}" "${CRITIC_ROLE:?}" "${CRITIC_DESC:?}" "${CRITIC_CAPS:?}"
}

load_chain_bot_duties() {
  # shellcheck disable=SC1090
  eval "$(npx --no-install tsx "$ROOT/scripts/emit-chain-bot-env.ts")"
  : "${BRIEF_NAME:?}" "${BRIEF_ROLE:?}" "${BRIEF_DESC:?}" "${BRIEF_CAPS:?}"
  : "${OUTLINE_NAME:?}" "${OUTLINE_ROLE:?}" "${OUTLINE_DESC:?}" "${OUTLINE_CAPS:?}"
  : "${COMPOSE_NAME:?}" "${COMPOSE_ROLE:?}" "${COMPOSE_DESC:?}" "${COMPOSE_CAPS:?}"
  : "${POLISH_NAME:?}" "${POLISH_ROLE:?}" "${POLISH_DESC:?}" "${POLISH_CAPS:?}"
}

load_check_bot_duties() {
  # shellcheck disable=SC1090
  eval "$(npx --no-install tsx "$ROOT/scripts/emit-check-bot-env.ts")"
  : "${WORKER_NAME:?}" "${WORKER_ROLE:?}" "${WORKER_DESC:?}" "${WORKER_CAPS:?}"
  : "${CHECKER_NAME:?}" "${CHECKER_ROLE:?}" "${CHECKER_DESC:?}" "${CHECKER_CAPS:?}"
}

load_collect_bot_duties() {
  # shellcheck disable=SC1090
  eval "$(npx --no-install tsx "$ROOT/scripts/emit-collect-bot-env.ts")"
  : "${DISPATCHER_NAME:?}" "${DISPATCHER_ROLE:?}" "${DISPATCHER_DESC:?}" "${DISPATCHER_CAPS:?}"
  : "${SURVEY_NAME:?}" "${SURVEY_ROLE:?}" "${SURVEY_DESC:?}" "${SURVEY_CAPS:?}"
  : "${RESEARCHER_NAME:?}" "${RESEARCHER_ROLE:?}" "${RESEARCHER_DESC:?}" "${RESEARCHER_CAPS:?}"
  : "${REVIEWER_NAME:?}" "${REVIEWER_ROLE:?}" "${REVIEWER_DESC:?}" "${REVIEWER_CAPS:?}"
}

log() { printf '[bootstrap] %s\n' "$*"; }

# Health-check local Ollama when using the default base URL (or explicit :11434).
# Unreachable → OPENAI_MOCK=1 so bots still demo. Never force mock for intentional
# remote OpenAI / custom OPENAI_BASE_URL configs.
maybe_fallback_openai_mock() {
  if [[ -n "${OPENAI_MOCK:-}" ]]; then
    return 0
  fi
  case "$OPENAI_BASE_URL" in
    http://127.0.0.1:11434/*|http://localhost:11434/*|"$DEFAULT_OLLAMA_BASE_URL")
      ;;
    *)
      return 0
      ;;
  esac
  local health_url="${OPENAI_BASE_URL%/v1}/api/tags"
  if curl -fsS --connect-timeout 1 --max-time 2 "$health_url" >/dev/null 2>&1; then
    log "Ollama reachable at $OPENAI_BASE_URL"
    return 0
  fi
  OPENAI_MOCK=1
  export OPENAI_MOCK
  log "WARN: Ollama not reachable at $OPENAI_BASE_URL — falling back to OPENAI_MOCK=1"
  log "      Start Ollama (or set OPENAI_BASE_URL / OPENAI_API_KEY for real OpenAI) to use a live model."
}

# Same idea for Dev Team / Docs claude-code bots when provider=ollama.
# Without this, a present `claude` binary + dead Ollama → live spawn fails and
# looked like silent bots (failed Runtime Event only). Never force mock when
# provider=anthropic or CLAUDE_MOCK is already set.
maybe_fallback_claude_mock() {
  if [[ -n "${CLAUDE_MOCK:-}" ]]; then
    return 0
  fi
  if [[ "$CHATAO_CLAUDE_PROVIDER" != "ollama" ]]; then
    return 0
  fi
  local health_url="${CHATAO_CLAUDE_OLLAMA_BASE_URL%/}/api/tags"
  if curl -fsS --connect-timeout 1 --max-time 2 "$health_url" >/dev/null 2>&1; then
    log "Ollama reachable for Claude at $CHATAO_CLAUDE_OLLAMA_BASE_URL"
    return 0
  fi
  CLAUDE_MOCK=1
  export CLAUDE_MOCK
  log "WARN: Ollama not reachable at $CHATAO_CLAUDE_OLLAMA_BASE_URL — falling back to CLAUDE_MOCK=1"
  log "      Start Ollama (ollama serve + ollama pull $CHATAO_CLAUDE_MODEL) for live Claude Code bots."
}

# Log name for a seed bot id (bot_seed_rephrase → taobot_rephrase).
bot_log_slug() {
  local bot_id="$1"
  local slug="${bot_id#bot_seed_}"
  if [[ "$slug" != taobot_* ]]; then
    slug="taobot_${slug}"
  fi
  printf '%s' "$slug"
}

# Per-bot Claude/Cursor workdir under $TAOBOT_HOME/taobot_<slug> (never share across bots).
bot_workdir() {
  printf '%s/%s' "$TAOBOT_HOME" "$(bot_log_slug "$1")"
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

# Run a command from repo root. Logs to ~/Taobots/logs/<name>.log
start_bg() {
  local name="$1"
  shift
  local logfile="$LOG_DIR/${name}.log"
  mkdir -p "$LOG_DIR"
  log "start $name → $logfile"
  (
    cd "$ROOT"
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

# Fail loud if the running server seeded an older catalog (e.g. bootstrap before
# pulling Hub/Chain). Default BOOTSTRAP_ROOMS=all already includes Hub+Chain —
# no extra flag needed; a missing row means stale code or CHATAO_SEED=0.
assert_seed_rooms() {
  local db="${CHATAO_DB:-$ROOT/apps/server/data/chatao.sqlite}"
  local expected=()
  local missing=()
  local id found

  (( start_english_bots )) && expected+=("$ROOM_ENGLISH")
  (( start_dev_team_bots )) && expected+=("$ROOM_DEV_TEAM")
  (( start_doc_analysis_bots )) && expected+=("$ROOM_DOC_ANALYSIS")
  (( start_hub_bots )) && expected+=("$ROOM_HUB")
  (( start_chain_bots )) && expected+=("$ROOM_CHAIN")
  (( start_collect_bots )) && expected+=("$ROOM_COLLECT")
  (( start_check_bots )) && expected+=("$ROOM_CHECK")

  if (( ${#expected[@]} == 0 )); then
    return 0
  fi
  if [[ ! -f "$db" ]]; then
    printf '[bootstrap] seed DB missing at %s — cannot verify rooms\n' "$db" >&2
    exit 1
  fi

  for id in "${expected[@]}"; do
    found="$(
      python3 -c '
import sqlite3, sys
con = sqlite3.connect(sys.argv[1])
row = con.execute("SELECT 1 FROM rooms WHERE id = ? LIMIT 1", (sys.argv[2],)).fetchone()
print("1" if row else "")
' "$db" "$id"
    )"
    if [[ "$found" != "1" ]]; then
      missing+=("$id")
    fi
  done

  if (( ${#missing[@]} > 0 )); then
    printf '[bootstrap] seed rooms missing in DB: %s\n' "${missing[*]}" >&2
    printf '[bootstrap] catalog looks stale or CHATAO_SEED=0. Pull latest main (Hub/Chain need 5c32797+), then:\n' >&2
    printf '  git pull origin main\n' >&2
    printf '  # optional wipe only if you want a clean slate:\n' >&2
    printf '  # rm -f apps/server/data/chatao.sqlite\n' >&2
    printf '  npm run bootstrap:local\n' >&2
    printf '[bootstrap] Default BOOTSTRAP_ROOMS=all already seeds Hub + Chain — no flag hunt needed.\n' >&2
    exit 1
  fi
  log "seed rooms ok (${expected[*]})"
}

if [[ "${SKIP_INSTALL:-0}" != "1" ]]; then
  log "npm install"
  npm install
else
  log "skip npm install (SKIP_INSTALL=1)"
fi

if (( start_english_bots )); then
  load_english_bot_duties
  log "English bot config from scripts/emit-english-bot-env.ts"
fi
if (( start_hub_bots )); then
  load_hub_bot_duties
  log "Hub bot config from scripts/emit-hub-bot-env.ts (openai-stream)"
fi
if (( start_chain_bots )); then
  load_chain_bot_duties
  log "Chain bot config from scripts/emit-chain-bot-env.ts (openai-stream)"
fi
if (( start_collect_bots )); then
  load_collect_bot_duties
  log "Collect bot config from scripts/emit-collect-bot-env.ts (openai-stream)"
fi
if (( start_check_bots )); then
  load_check_bot_duties
  log "Check bot config from scripts/emit-check-bot-env.ts (openai-stream)"
fi
if (( start_dev_team_bots )); then
  load_dev_team_bot_duties
  log "Dev Team bot config from scripts/emit-dev-team-bot-env.ts (claude-code)"
fi
if (( start_doc_analysis_bots )); then
  load_doc_analysis_bot_duties
  log "Docs bot config from scripts/emit-doc-analysis-bot-env.ts (claude-code)"
fi
log "CHATAO_BOT_AUTO_ACT=$CHATAO_BOT_AUTO_ACT"

if [[ "${SKIP_BUILD:-0}" != "1" ]]; then
  log "npm run build"
  npm run build
else
  log "skip npm run build (SKIP_BUILD=1)"
fi

mkdir -p "$LOG_DIR"

if (( start_english_bots || start_hub_bots || start_chain_bots || start_collect_bots || start_check_bots )); then
  maybe_fallback_openai_mock
fi
if (( start_dev_team_bots || start_doc_analysis_bots )); then
  maybe_fallback_claude_mock
fi

log "logs → $LOG_DIR"
if (( start_english_bots || start_hub_bots || start_chain_bots || start_collect_bots || start_check_bots )); then
  log "OpenAI → base=$OPENAI_BASE_URL model=$OPENAI_MODEL mock=${OPENAI_MOCK:-0}"
fi
if (( start_dev_team_bots || start_doc_analysis_bots )); then
  log "Claude → provider=$CHATAO_CLAUDE_PROVIDER model=$CHATAO_CLAUDE_MODEL base=$CHATAO_CLAUDE_OLLAMA_BASE_URL mock=${CLAUDE_MOCK:-0} skipPerms=${CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS:-1}"
fi
log "BOOTSTRAP_ROOMS=$BOOTSTRAP_ROOMS"

start_bg server npm run dev:server
wait_health
assert_seed_rooms
start_bg client npm run dev:client

# English: openai-stream (OPENAI_* from editable vars at top of this script).
# Profile + duty come from bot-side env only (no workdir / NOTES.md / server seed).
start_openai() {
  local bot_id="$1" token="$2" name="$3" role="$4" description="$5" capabilities="$6" room_id="$7"
  local auto_act="${8:-$CHATAO_BOT_AUTO_ACT}"
  local slug
  slug="$(bot_log_slug "$bot_id")"
  start_bg "$slug" \
    env \
    CHATAO_BOT_TOKEN="$token" \
    CHATAO_BOT_NAME="$name" \
    CHATAO_BOT_ROLE="$role" \
    CHATAO_BOT_DESCRIPTION="$description" \
    CHATAO_BOT_CAPABILITIES="$capabilities" \
    CHATAO_ROOM_ID="$room_id" \
    CHATAO_URL="$CHATAO_URL" \
    CHATAO_WS_URL="$CHATAO_WS_URL" \
    CHATAO_BOT_AUTO_ACT="$auto_act" \
    OPENAI_BASE_URL="$OPENAI_BASE_URL" \
    OPENAI_MODEL="$OPENAI_MODEL" \
    OPENAI_API_KEY="$OPENAI_API_KEY" \
    ${OPENAI_MOCK:+OPENAI_MOCK="$OPENAI_MOCK"} \
    npm --prefix "$ROOT" start -w @chatao/openai-stream-bot-example
}

# Dev Team + Docs: claude-code-bot. Duty = CHATAO_BOT_DESCRIPTION; workdir is CLI cwd only.
# Same CHATAO_CLAUDE_* for Designer / Developer / Tester / Reader / Questioner (provider from block above).
# Sandbox workdirs under $TAOBOT_HOME → default skip-permissions so non-interactive -p
# does not hang on tool prompts (override with CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS=0).
start_claude() {
  local bot_id="$1" token="$2" name="$3" role="$4" description="$5" capabilities="$6" room_id="$7"
  local auto_act="${8:-$CHATAO_BOT_AUTO_ACT}"
  local slug workdir skip_perms
  slug="$(bot_log_slug "$bot_id")"
  workdir="$(bot_workdir "$bot_id")"
  mkdir -p "$workdir"
  skip_perms="${CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS:-1}"
  start_bg "$slug" \
    env \
    CHATAO_BOT_TOKEN="$token" \
    CHATAO_BOT_NAME="$name" \
    CHATAO_BOT_ROLE="$role" \
    CHATAO_BOT_DESCRIPTION="$description" \
    CHATAO_BOT_CAPABILITIES="$capabilities" \
    CHATAO_ROOM_ID="$room_id" \
    CHATAO_URL="$CHATAO_URL" \
    CHATAO_WS_URL="$CHATAO_WS_URL" \
    CHATAO_BOT_AUTO_ACT="$auto_act" \
    CHATAO_WORKDIR="$workdir" \
    CLAUDE_WORKDIR="$workdir" \
    CLAUDE_STREAM=1 \
    CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS="$skip_perms" \
    CHATAO_CLAUDE_PROVIDER="$CHATAO_CLAUDE_PROVIDER" \
    CHATAO_CLAUDE_MODEL="$CHATAO_CLAUDE_MODEL" \
    CHATAO_CLAUDE_OLLAMA_BASE_URL="$CHATAO_CLAUDE_OLLAMA_BASE_URL" \
    ${CLAUDE_MOCK:+CLAUDE_MOCK="$CLAUDE_MOCK"} \
    npm --prefix "$ROOT" start -w @chatao/claude-code-bot-example
}

if (( start_english_bots )); then
  start_openai bot_seed_proof \
    chtb_local_dev_proof_do_not_use_in_prod \
    "$PROOF_NAME" "$PROOF_ROLE" \
    "$PROOF_DESC" "$PROOF_CAPS" \
    "$ROOM_ENGLISH" always

  start_openai bot_seed_clip \
    chtb_local_dev_clip_do_not_use_in_prod \
    "$CLIP_NAME" "$CLIP_ROLE" \
    "$CLIP_DESC" "$CLIP_CAPS" \
    "$ROOM_ENGLISH" always

  start_openai bot_seed_bloom \
    chtb_local_dev_bloom_do_not_use_in_prod \
    "$BLOOM_NAME" "$BLOOM_ROLE" \
    "$BLOOM_DESC" "$BLOOM_CAPS" \
    "$ROOM_ENGLISH" always

  start_openai bot_seed_rephrase \
    chtb_local_dev_rephrase_do_not_use_in_prod \
    "$REPHRASE_NAME" "$REPHRASE_ROLE" \
    "$REPHRASE_DESC" "$REPHRASE_CAPS" \
    "$ROOM_ENGLISH" always

  start_openai bot_seed_han \
    chtb_local_dev_han_do_not_use_in_prod \
    "$HAN_NAME" "$HAN_ROLE" \
    "$HAN_DESC" "$HAN_CAPS" \
    "$ROOM_ENGLISH" always

  start_openai bot_seed_eng \
    chtb_local_dev_eng_do_not_use_in_prod \
    "$ENG_NAME" "$ENG_ROLE" \
    "$ENG_DESC" "$ENG_CAPS" \
    "$ROOM_ENGLISH" always
fi

if (( start_dev_team_bots )); then
  start_claude bot_seed_designer \
    chtb_local_dev_designer_do_not_use_in_prod \
    "$DESIGNER_NAME" "$DESIGNER_ROLE" \
    "$DESIGNER_DESC" "$DESIGNER_CAPS" \
    "$ROOM_DEV_TEAM"

  start_claude bot_seed_developer \
    chtb_local_dev_developer_do_not_use_in_prod \
    "$DEVELOPER_NAME" "$DEVELOPER_ROLE" \
    "$DEVELOPER_DESC" "$DEVELOPER_CAPS" \
    "$ROOM_DEV_TEAM"

  start_claude bot_seed_tester \
    chtb_local_dev_tester_do_not_use_in_prod \
    "$TESTER_NAME" "$TESTER_ROLE" \
    "$TESTER_DESC" "$TESTER_CAPS" \
    "$ROOM_DEV_TEAM"
fi

if (( start_doc_analysis_bots )); then
  start_claude bot_seed_reader \
    chtb_local_dev_reader_do_not_use_in_prod \
    "$READER_NAME" "$READER_ROLE" \
    "$READER_DESC" "$READER_CAPS" \
    "$ROOM_DOC_ANALYSIS"

  start_claude bot_seed_questioner \
    chtb_local_dev_questioner_do_not_use_in_prod \
    "$QUESTIONER_NAME" "$QUESTIONER_ROLE" \
    "$QUESTIONER_DESC" "$QUESTIONER_CAPS" \
    "$ROOM_DOC_ANALYSIS"
fi

if (( start_hub_bots )); then
  start_openai bot_seed_lead \
    chtb_local_dev_lead_do_not_use_in_prod \
    "$LEAD_NAME" "$LEAD_ROLE" \
    "$LEAD_DESC" "$LEAD_CAPS" \
    "$ROOM_HUB"

  start_openai bot_seed_hub_scout \
    chtb_local_dev_hub_scout_do_not_use_in_prod \
    "$SCOUT_NAME" "$SCOUT_ROLE" \
    "$SCOUT_DESC" "$SCOUT_CAPS" \
    "$ROOM_HUB"

  start_openai bot_seed_crafter \
    chtb_local_dev_crafter_do_not_use_in_prod \
    "$CRAFTER_NAME" "$CRAFTER_ROLE" \
    "$CRAFTER_DESC" "$CRAFTER_CAPS" \
    "$ROOM_HUB"

  start_openai bot_seed_critic \
    chtb_local_dev_critic_do_not_use_in_prod \
    "$CRITIC_NAME" "$CRITIC_ROLE" \
    "$CRITIC_DESC" "$CRITIC_CAPS" \
    "$ROOM_HUB"
fi

if (( start_chain_bots )); then
  start_openai bot_seed_brief \
    chtb_local_dev_brief_do_not_use_in_prod \
    "$BRIEF_NAME" "$BRIEF_ROLE" \
    "$BRIEF_DESC" "$BRIEF_CAPS" \
    "$ROOM_CHAIN"

  start_openai bot_seed_outline \
    chtb_local_dev_outline_do_not_use_in_prod \
    "$OUTLINE_NAME" "$OUTLINE_ROLE" \
    "$OUTLINE_DESC" "$OUTLINE_CAPS" \
    "$ROOM_CHAIN"

  start_openai bot_seed_compose \
    chtb_local_dev_compose_do_not_use_in_prod \
    "$COMPOSE_NAME" "$COMPOSE_ROLE" \
    "$COMPOSE_DESC" "$COMPOSE_CAPS" \
    "$ROOM_CHAIN"

  start_openai bot_seed_polish \
    chtb_local_dev_polish_do_not_use_in_prod \
    "$POLISH_NAME" "$POLISH_ROLE" \
    "$POLISH_DESC" "$POLISH_CAPS" \
    "$ROOM_CHAIN"
fi

if (( start_collect_bots )); then
  start_openai bot_seed_dispatch \
    chtb_local_dev_dispatch_do_not_use_in_prod \
    "$DISPATCHER_NAME" "$DISPATCHER_ROLE" \
    "$DISPATCHER_DESC" "$DISPATCHER_CAPS" \
    "$ROOM_COLLECT"

  start_openai bot_seed_survey \
    chtb_local_dev_survey_do_not_use_in_prod \
    "$SURVEY_NAME" "$SURVEY_ROLE" \
    "$SURVEY_DESC" "$SURVEY_CAPS" \
    "$ROOM_COLLECT"

  start_openai bot_seed_researcher \
    chtb_local_dev_researcher_do_not_use_in_prod \
    "$RESEARCHER_NAME" "$RESEARCHER_ROLE" \
    "$RESEARCHER_DESC" "$RESEARCHER_CAPS" \
    "$ROOM_COLLECT"

  start_openai bot_seed_review \
    chtb_local_dev_review_do_not_use_in_prod \
    "$REVIEWER_NAME" "$REVIEWER_ROLE" \
    "$REVIEWER_DESC" "$REVIEWER_CAPS" \
    "$ROOM_COLLECT"
fi

if (( start_check_bots )); then
  start_openai bot_seed_worker \
    chtb_local_dev_worker_do_not_use_in_prod \
    "$WORKER_NAME" "$WORKER_ROLE" \
    "$WORKER_DESC" "$WORKER_CAPS" \
    "$ROOM_CHECK"

  start_openai bot_seed_checker \
    chtb_local_dev_checker_do_not_use_in_prod \
    "$CHECKER_NAME" "$CHECKER_ROLE" \
    "$CHECKER_DESC" "$CHECKER_CAPS" \
    "$ROOM_CHECK"
fi

ready_rooms=""
ready_bots=""
if (( start_english_bots )); then
  ready_rooms+="English ($ROOM_ENGLISH) — room always, bots autoAct=always"$'\n'"  "
  ready_bots+="Grammar / Concise / Enrich / Rephrase / Han / Eng — openai-stream"$'\n'"  "
fi
if (( start_hub_bots )); then
  ready_rooms+="Hub ($ROOM_HUB) — room mention, bots autoAct=mention"$'\n'"  "
  ready_bots+="Lead / Scout / Crafter / Critic — openai-stream"$'\n'"  "
fi
if (( start_chain_bots )); then
  ready_rooms+="Chain ($ROOM_CHAIN) — room mention, bots autoAct=mention"$'\n'"  "
  ready_bots+="Brief / Outline / Compose / Polish — openai-stream"$'\n'"  "
fi
if (( start_collect_bots )); then
  ready_rooms+="Collect ($ROOM_COLLECT) — room mention, bots autoAct=mention"$'\n'"  "
  ready_bots+="Dispatcher / Survey / Researcher / Reviewer — openai-stream"$'\n'"  "
fi
if (( start_check_bots )); then
  ready_rooms+="Check ($ROOM_CHECK) — room mention, bots autoAct=mention"$'\n'"  "
  ready_bots+="Worker / Checker — openai-stream"$'\n'"  "
fi
if (( start_dev_team_bots )); then
  ready_rooms+="Dev Team ($ROOM_DEV_TEAM) — room mention, bots autoAct=mention"$'\n'"  "
  ready_bots+="Designer / Developer / Tester — claude-code"$'\n'"  "
fi
if (( start_doc_analysis_bots )); then
  ready_rooms+="Docs ($ROOM_DOC_ANALYSIS) — room mention, bots autoAct=mention"$'\n'"  "
  ready_bots+="Reader / Questioner — claude-code"$'\n'"  "
fi

openai_line="OpenAI:   (not started — BOOTSTRAP_ROOMS=$BOOTSTRAP_ROOMS)"
if (( start_english_bots || start_hub_bots || start_chain_bots || start_collect_bots || start_check_bots )); then
  openai_line="OpenAI:   ${OPENAI_BASE_URL} model ${OPENAI_MODEL} mock=${OPENAI_MOCK:-0}
            (edit OPENAI_* at top of scripts/dev-up.sh; unreachable local Ollama → OPENAI_MOCK=1)"
fi

claude_line=""
claude_workdirs=""
if (( start_dev_team_bots )); then
  claude_workdirs+="designer,developer,tester"
fi
if (( start_doc_analysis_bots )); then
  [[ -n "$claude_workdirs" ]] && claude_workdirs+=","
  claude_workdirs+="reader,questioner"
fi
if (( start_dev_team_bots || start_doc_analysis_bots )); then
  claude_line="Claude:   provider=$CHATAO_CLAUDE_PROVIDER model=$CHATAO_CLAUDE_MODEL base=$CHATAO_CLAUDE_OLLAMA_BASE_URL mock=${CLAUDE_MOCK:-0}
            workdirs $TAOBOT_HOME/taobot_{${claude_workdirs}}/ (CLI cwd only; unreachable Ollama → CLAUDE_MOCK=1)"
fi

cat <<EOF

[bootstrap] ready
  UI:       http://127.0.0.1:5173  (login admin|guest / 1234)
  API:      $CHATAO_URL
  Rooms:    ${ready_rooms}
  Bots:     ${ready_bots}profile via bot env (register), not server seed
  Config:   CHATAO_BOT_NAME/ROLE/DESCRIPTION/CAPABILITIES + AUTO_ACT=$CHATAO_BOT_AUTO_ACT
  Select:   BOOTSTRAP_ROOMS=all|english|hub|chain|collect|check|devteam|docanalysis (current: $BOOTSTRAP_ROOMS)
  Logs:     $LOG_DIR/<taobot_<slug>|server|client>.log
  ${claude_line}
  $openai_line
  Reset:    rm -f apps/server/data/chatao.sqlite   # then re-run bootstrap

Ctrl-C stops server, client, and all bots.

EOF

wait
