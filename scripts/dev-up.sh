#!/usr/bin/env bash
# Local bootstrap: install, build, then start server + client + the 3 English
# openai-stream bots. Duty comes from CHATAO_BOT_DESCRIPTION only (no NOTES.md).
# Ctrl-C stops the whole process group.
#
# Usage (from repo root):
#   npm run bootstrap:local
#   # or
#   ./scripts/dev-up.sh
#
# Env overrides:
#   TAOBOT_HOME   logs root (default: $HOME/Taobots)
#   CHATAO_URL    HTTP origin (default: http://127.0.0.1:8787)
#   CHATAO_WS_URL WS origin  (default: ws://127.0.0.1:8787/ws)
#   OPENAI_*      English openai-stream — edit the block below (not .env files)
#   CHATAO_BOT_AUTO_ACT — mention|always (bot profile; room policy is open)
#   SKIP_INSTALL=1  skip npm install
#   SKIP_BUILD=1    skip npm run build
#
# Bot process config (name/role/description/capabilities): 
# examples/openai-stream-bot/src/english-bot-duties.ts (bot/bootstrap only).
# Server seed keeps token stubs + room invites only — no behavioral profile.
# Reset seed DB (required after catalog changes / to drop guest + old rooms):
#   rm -f apps/server/data/chatao.sqlite
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# —— OpenAI / English rewrite bots (edit these; exported to openai-stream bots) ——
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

TAOBOT_HOME="${TAOBOT_HOME:-$HOME/Taobots}"
CHATAO_URL="${CHATAO_URL:-http://127.0.0.1:8787}"
CHATAO_WS_URL="${CHATAO_WS_URL:-ws://127.0.0.1:8787/ws}"
LOG_DIR="$TAOBOT_HOME/logs"
PIDS=()

# Seed room (English rewrite; rename in UI anytime)
ROOM_ENGLISH=room_seed_english

# Bot profile + duty — single source: examples/openai-stream-bot/src/english-bot-duties.ts
# Exported as CHATAO_BOT_NAME / ROLE / DESCRIPTION / CAPABILITIES (not server seed).
# Loaded after npm install so tsx is available.
load_english_bot_duties() {
  # shellcheck disable=SC1090
  eval "$(npx --no-install tsx "$ROOT/scripts/emit-english-bot-env.ts")"
  : "${PROOF_NAME:?}" "${PROOF_ROLE:?}" "${PROOF_DESC:?}" "${PROOF_CAPS:?}"
  : "${CLIP_NAME:?}" "${CLIP_ROLE:?}" "${CLIP_DESC:?}" "${CLIP_CAPS:?}"
  : "${BLOOM_NAME:?}" "${BLOOM_ROLE:?}" "${BLOOM_DESC:?}" "${BLOOM_CAPS:?}"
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

# Log name for a seed bot id (bot_seed_proof → taobot_proof).
bot_log_slug() {
  local bot_id="$1"
  local slug="${bot_id#bot_seed_}"
  if [[ "$slug" != taobot_* ]]; then
    slug="taobot_${slug}"
  fi
  printf '%s' "$slug"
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

if [[ "${SKIP_INSTALL:-0}" != "1" ]]; then
  log "npm install"
  npm install
else
  log "skip npm install (SKIP_INSTALL=1)"
fi

load_english_bot_duties
log "bot config from examples/openai-stream-bot/src/english-bot-duties.ts"

if [[ "${SKIP_BUILD:-0}" != "1" ]]; then
  log "npm run build"
  npm run build
else
  log "skip npm run build (SKIP_BUILD=1)"
fi

mkdir -p "$LOG_DIR"

maybe_fallback_openai_mock

log "logs → $LOG_DIR"
log "OpenAI → base=$OPENAI_BASE_URL model=$OPENAI_MODEL mock=${OPENAI_MOCK:-0}"

start_bg server npm run dev:server
wait_health
start_bg client npm run dev:client

# English rewrite: openai-stream (OPENAI_* from editable vars at top of this script).
# Profile + duty come from bot-side env only (no workdir / NOTES.md / server seed).
start_openai() {
  local bot_id="$1" token="$2" name="$3" role="$4" description="$5" capabilities="$6" room_id="$7"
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
    ${CHATAO_BOT_AUTO_ACT:+CHATAO_BOT_AUTO_ACT="$CHATAO_BOT_AUTO_ACT"} \
    OPENAI_BASE_URL="$OPENAI_BASE_URL" \
    OPENAI_MODEL="$OPENAI_MODEL" \
    OPENAI_API_KEY="$OPENAI_API_KEY" \
    ${OPENAI_MOCK:+OPENAI_MOCK="$OPENAI_MOCK"} \
    npm --prefix "$ROOT" start -w @chatao/openai-stream-bot-example
}

start_openai bot_seed_proof \
  chtb_local_dev_proof_do_not_use_in_prod \
  "$PROOF_NAME" "$PROOF_ROLE" \
  "$PROOF_DESC" "$PROOF_CAPS" \
  "$ROOM_ENGLISH"

start_openai bot_seed_clip \
  chtb_local_dev_clip_do_not_use_in_prod \
  "$CLIP_NAME" "$CLIP_ROLE" \
  "$CLIP_DESC" "$CLIP_CAPS" \
  "$ROOM_ENGLISH"

start_openai bot_seed_bloom \
  chtb_local_dev_bloom_do_not_use_in_prod \
  "$BLOOM_NAME" "$BLOOM_ROLE" \
  "$BLOOM_DESC" "$BLOOM_CAPS" \
  "$ROOM_ENGLISH"

cat <<EOF

[bootstrap] ready
  UI:       http://127.0.0.1:5173  (login admin / 1234)
  API:      $CHATAO_URL
  Room:     English ($ROOM_ENGLISH) — autoActPolicy=open, autoActContinuity=true
  Bots:     Proof / Clip / Bloom — profile via bot env (register), not server seed
  Config:   CHATAO_BOT_NAME/ROLE/DESCRIPTION/CAPABILITIES (+ optional AUTO_ACT)
  Logs:     $LOG_DIR/<taobot_<slug>|server|client>.log
  OpenAI:   ${OPENAI_BASE_URL} model ${OPENAI_MODEL} mock=${OPENAI_MOCK:-0}
            (edit OPENAI_* at top of scripts/dev-up.sh; unreachable local Ollama → OPENAI_MOCK=1)
  Reset:    rm -f apps/server/data/chatao.sqlite   # then re-run bootstrap

Ctrl-C stops server, client, and all bots.

EOF

wait
