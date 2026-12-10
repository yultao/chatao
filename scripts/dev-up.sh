#!/usr/bin/env bash
# Local bootstrap: install, build, create per-bot workdirs under ~/Taobots/taobot_<slug>/,
# then start server + client + the 3 English openai-stream bots (each with its own cwd + CHATAO_WORKDIR).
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
#   OPENAI_*      English openai-stream — edit the block below (not .env files)
#   CHATAO_BOT_AUTO_ACT / CHATAO_AUTO_ACT — mention|always|never (bot profile; room policy is open)
#   SKIP_INSTALL=1  skip npm install
#   SKIP_BUILD=1    skip npm run build
#
# Reset seed DB (required after catalog changes / to drop guest + old rooms):
#   rm -f apps/server/data/chatao.sqlite
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# —— OpenAI / English rewrite bots (edit these; exported to openai-stream bots) ——
# Defaults target local Ollama. Do not use ~/Taobots/.env, openai.env, or .env.local.
# Set OPENAI_MOCK=1 for an offline mock stream (no model call).
OPENAI_BASE_URL="${OPENAI_BASE_URL:-http://127.0.0.1:11434/v1}"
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

# Standing duties — also written into each bot’s NOTES.md and passed as CHATAO_BOT_DESCRIPTION.
PROOF_ROLE=corrector
PROOF_DESC='Direct edit / correct English. On every room message that contains English text (or English mixed with errors), treat that text as the draft to fix. Fix grammar, spelling, punctuation, articles, verb tense/agreement, word choice, and awkward phrasing. Preserve the author’s meaning, facts, names, numbers, and intended tone unless a wording change is required for correctness. Reply in this exact shape: (1) Corrected — the full corrected English only; (2) Mistakes — a short bullet list of what was wrong in the original (quote the bad bit → say the fix); (3) Notes — only if something was ambiguous. Do not paraphrase for style, do not shorten, do not expand, and do not ask what to do — always correct. Ignore peer bots unless the user explicitly asks you to hand off.'

CLIP_ROLE=condense
CLIP_DESC='Condense / shorten English. On every room message with English text, treat that text as the draft to compress. Return a shorter version that keeps the same core meaning, claims, names, numbers, and actionable asks. Cut filler, repetition, hedging, and redundant clauses; prefer clear short sentences. Do not correct unless needed for the shortened text to remain grammatical; do not add new ideas or examples. Reply with: (1) Condensed — the shortened English only; (2) Cut — one short line on what you removed or tightened. Do not expand, do not formalize/casualize for style, and do not ask what to do — always condense. Ignore peer bots unless the user explicitly asks you to hand off.'

BLOOM_ROLE=enrich
BLOOM_DESC='Enrich / expand English. On every room message with English text, treat that text as the seed draft to elaborate. Return a richer version with clearer structure, helpful detail, transitions, and concrete phrasing while keeping the author’s intent, facts, names, and numbers. You may add brief clarifying context or examples that stay faithful to the original; do not invent conflicting claims. Reply with: (1) Enriched — the expanded English only; (2) Added — a short bullet list of what you expanded or clarified. Do not merely correct typos, do not shorten, and do not ask what to do — always enrich. Ignore peer bots unless the user explicitly asks you to hand off.'

log() { printf '[bootstrap] %s\n' "$*"; }

mkdir -p "$TAOBOT_HOME"

# Map seed bot id → workdir folder under $TAOBOT_HOME.
# Strip bot_seed_, then ensure the name starts with taobot_ (e.g. bot_seed_proof → taobot_proof).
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

# Each bot gets ~/Taobots/taobot_<slug>/NOTES.md with its standing duty.
# openai-stream bots load NOTES.md (or CLAUDE.md) from CHATAO_WORKDIR into the system prompt.
prepare_bot_workdir() {
  local bot_id="$1"
  local title="$2"
  local role="$3"
  local duty="$4"
  local slug
  slug="$(bot_workdir_slug "$bot_id")"
  local dir
  dir="$(bot_workdir "$bot_id")"
  mkdir -p "$dir"
  cat >"$dir/NOTES.md" <<EOF
# ${title}

Bot id: \`${bot_id}\`
Role: \`${role}\`
Workdir: \`\$HOME/Taobots/${slug}/\`
Room: \`${ROOM_ENGLISH}\` (English rewrite; \`autoActPolicy=open\`, \`autoActContinuity=true\`)

## Standing duty

You already know your job. Do **not** ask the user to explain it.

${duty}

## Operating rules

- The latest human (or room) message is the English draft to transform.
- Perform **only** your duty (${role}); do not impersonate peer bots.
- Room policy is \`open\`: you may reply without an @mention. Still skip your own messages.
- Prefer a direct public reply in the shape your duty specifies.
- Do not invent collaborators. Only @mention a peer if the user explicitly asks.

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
prepare_bot_workdir bot_seed_proof "Proof" "$PROOF_ROLE" "$PROOF_DESC"
prepare_bot_workdir bot_seed_clip "Clip" "$CLIP_ROLE" "$CLIP_DESC"
prepare_bot_workdir bot_seed_bloom "Bloom" "$BLOOM_ROLE" "$BLOOM_DESC"

log "per-bot workdirs under $TAOBOT_HOME/taobot_<slug>/"
find "$TAOBOT_HOME" -mindepth 2 -maxdepth 2 -type f -name 'NOTES.md' | sort | sed 's/^/  /'
log "logs → $LOG_DIR"
log "OpenAI → base=$OPENAI_BASE_URL model=$OPENAI_MODEL mock=${OPENAI_MOCK:-0}"

start_bg server "$ROOT" npm run dev:server
wait_health
start_bg client "$ROOT" npm run dev:client

# English rewrite: openai-stream (OPENAI_* from editable vars at top of this script).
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
    OPENAI_BASE_URL="$OPENAI_BASE_URL" \
    OPENAI_MODEL="$OPENAI_MODEL" \
    OPENAI_API_KEY="$OPENAI_API_KEY" \
    ${OPENAI_MOCK:+OPENAI_MOCK="$OPENAI_MOCK"} \
    npm --prefix "$ROOT" start -w @chatao/openai-stream-bot-example
}

start_openai bot_seed_proof \
  chtb_local_dev_proof_do_not_use_in_prod \
  Proof "$PROOF_ROLE" \
  "$PROOF_DESC" \
  "$ROOM_ENGLISH"

start_openai bot_seed_clip \
  chtb_local_dev_clip_do_not_use_in_prod \
  Clip "$CLIP_ROLE" \
  "$CLIP_DESC" \
  "$ROOM_ENGLISH"

start_openai bot_seed_bloom \
  chtb_local_dev_bloom_do_not_use_in_prod \
  Bloom "$BLOOM_ROLE" \
  "$BLOOM_DESC" \
  "$ROOM_ENGLISH"

cat <<EOF

[bootstrap] ready
  UI:       http://127.0.0.1:5173  (login admin / 1234)
  API:      $CHATAO_URL
  Room:     English ($ROOM_ENGLISH) — autoActPolicy=open, autoActContinuity=true
  Bots:     Proof (correct) | Clip (condense) | Bloom (enrich)
  Workdirs: $TAOBOT_HOME/taobot_{proof,clip,bloom}/NOTES.md
  Logs:     $LOG_DIR/<taobot_<slug>|server|client>.log
  OpenAI:   ${OPENAI_BASE_URL} model ${OPENAI_MODEL}
            (edit OPENAI_* at top of scripts/dev-up.sh; OPENAI_MOCK=1 offline)
  Reset:    rm -f apps/server/data/chatao.sqlite   # then re-run bootstrap

Each bot process runs with cwd + CHATAO_WORKDIR = \$HOME/Taobots/taobot_<slug>.
Ctrl-C stops server, client, and all bots.

EOF

wait
