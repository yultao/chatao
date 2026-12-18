#!/usr/bin/env bash
# Local bootstrap: one command from a fresh clone.
# Creates repo-root .env from .env.example when it is missing, npm install,
# build, then starts server + client +
# Glass / Chain / Collect / Check / Robotao openai-stream bots + Devs + Minutes + Specs + Design + Pulls claude-code bots.
# The server creates apps/server/data/chatao.sqlite and seeds it on boot.
# Duty, role, capabilities, and reply policy are seeded on the server.
# Bot processes read duty after connect. They do not write those fields.
# Ctrl-C stops the whole process group.
#
# Already on the machine (not in the clone):
#   Node.js 22+ — includes npm and npx; the server uses node:sqlite
#   Claude Code CLI (`claude`) — live Devs + Minutes + Specs + Design + Pulls; if it is missing those bots mock
#   uv (`uvx`) — MCP servers that launch with uvx (fetch). Current Devs MCP uses npx.
#
# Usage (from repo root):
#   npm run bootstrap:local
#   # or
#   ./scripts/start-all.sh
#
# Env overrides:
#   TAOBOT_HOME   logs + Claude workdirs root (default: $HOME/Taobots)
#   CHATAO_URL    HTTP origin (default: http://127.0.0.1:8787)
#   CHATAO_WS_URL WS origin  (default: ws://127.0.0.1:8787/ws)
#   OPENAI_*      openai-stream (Glass/Chain/Collect/Check) — repo-root .env or shell env
#   BAOTAO_OPENAI_MODEL / BAOTAO_OPENAI_BASE_URL / BAOTAO_OPENAI_API_KEY
#                 Baotao only. Not the shared OPENAI_* block.
#   Room autoActPolicy is seeded (Glass decide; Chain/Collect/Check/Devs/Minutes/Specs/Design/Pulls/Robotao mention).
#   Bot reply policy is seeded (Glass always except English and Teacher mention; every other bot mention).
#   CHATAO_CLAUDE_PROVIDER / MODEL / OLLAMA_BASE_URL — Devs + Minutes + Specs + Design + Pulls (default ollama; .env or shell env)
#   CHATAO_ENV_FILE — env file to load (default: $ROOT/.env; see .env.example)
#   CLAUDE_* / ANTHROPIC_* — inherited by claude-code bots when provider=anthropic
#   BOOTSTRAP_ROOMS — all|english|devteam|meetings|review|design|pulls|chain|collect|check|baotao (default: all)
#                     docanalysis is accepted as an alias for meetings
#                     specs is accepted as an alias for review (Specs room, id room_seed_review)
#   SKIP_INSTALL=1  skip npm install
#   SKIP_BUILD=1    skip npm run build
#
# Display names (process CHATAO_BOT_NAME only):
#   Glass → scripts/emit-english-bot-env.ts → openai-stream
#   Chain → scripts/emit-chain-bot-env.ts → openai-stream
#   Collect → scripts/emit-collect-bot-env.ts → openai-stream
#   Check → scripts/emit-check-bot-env.ts → openai-stream
#   Baotao → scripts/emit-baotao-bot-env.ts → openai-stream
#   Devs → scripts/emit-dev-team-bot-env.ts → claude-code-bot
#   Minutes → scripts/emit-meetings-bot-env.ts → claude-code-bot
#   Specs → scripts/emit-review-bot-env.ts → claude-code-bot
#   Design → scripts/emit-design-bot-env.ts → claude-code-bot
#   Pulls → scripts/emit-pulls-bot-env.ts → claude-code-bot
# Role, duty, capabilities, and reply policy are server seed
# (apps/server/src/seed/bot-profiles.ts), not process env.
# Reset seed DB (required after catalog changes / to drop guest + old rooms):
#   rm -f apps/server/data/chatao.sqlite
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

log() { printf '[bootstrap] %s\n' "$*"; }

# Node.js 22+ is not in the clone. The server uses node:sqlite.
# npx ships with that Node and runs the emit scripts plus Playwright / context7 MCP.
require_node() {
  if ! command -v node >/dev/null 2>&1; then
    printf '[bootstrap] node is not on PATH. Install Node.js 22 or newer on this machine. It cannot be cloned with the repo (node:sqlite).\n' >&2
    exit 1
  fi
  local major
  major="$(node -p 'Number(process.versions.node.split(".")[0])')"
  if (( major < 22 )); then
    printf '[bootstrap] Node %s is too old. Install Node.js 22 or newer on this machine (node:sqlite). It cannot be cloned with the repo.\n' "$(node -v)" >&2
    exit 1
  fi
  if ! command -v npx >/dev/null 2>&1; then
    printf '[bootstrap] npx is not on PATH. It ships with Node.js and is required for workspace scripts and MCP. Reinstall Node.js 22 or newer.\n' >&2
    exit 1
  fi
  if ! command -v curl >/dev/null 2>&1; then
    printf '[bootstrap] curl is not on PATH. The server health check needs it.\n' >&2
    exit 1
  fi
  log "node $(node -v); npx on PATH"
}

require_node

# —— Per-machine env: repo-root .env (gitignored; see .env.example) ——
# A fresh clone has no .env. Create it from the commented template so the
# file is there; built-in defaults still apply until a block is uncommented.
# Loaded once, before defaults. Variables already set in the shell environment
# win over .env, so one-off overrides still work:
#   OPENAI_MODEL=other bash scripts/start-all.sh
# Plain KEY=VALUE lines only (optional `export`, optional quotes, # comments).
# Values are never logged.
CHATAO_ENV_FILE="${CHATAO_ENV_FILE:-$ROOT/.env}"
if [[ ! -f "$CHATAO_ENV_FILE" && "$CHATAO_ENV_FILE" == "$ROOT/.env" && -f "$ROOT/.env.example" ]]; then
  cp "$ROOT/.env.example" "$CHATAO_ENV_FILE"
  log "created $CHATAO_ENV_FILE from .env.example"
  log "template lines are comments, so built-in defaults apply. Uncomment one block for a home or company machine (the company block needs OPENAI_API_KEY)."
elif [[ ! -f "$CHATAO_ENV_FILE" ]]; then
  log "no env file at $CHATAO_ENV_FILE — using built-in defaults"
fi
if [[ -f "$CHATAO_ENV_FILE" ]]; then
  while IFS= read -r _env_line || [[ -n "$_env_line" ]]; do
    _env_line="${_env_line%$'\r'}"
    _env_line="${_env_line#"${_env_line%%[![:space:]]*}"}"
    [[ -z "$_env_line" || "$_env_line" == \#* ]] && continue
    _env_line="${_env_line#export }"
    [[ "$_env_line" == *=* ]] || continue
    _env_key="${_env_line%%=*}"
    _env_key="${_env_key%"${_env_key##*[![:space:]]}"}"
    [[ "$_env_key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
    _env_value="${_env_line#*=}"
    _env_value="${_env_value#"${_env_value%%[![:space:]]*}"}"
    _env_value="${_env_value%"${_env_value##*[![:space:]]}"}"
    if [[ "$_env_value" == \"*\" || "$_env_value" == \'*\' ]]; then
      _env_value="${_env_value:1:${#_env_value}-2}"
    fi
    if [[ -z "${!_env_key+x}" ]]; then
      printf -v "$_env_key" '%s' "$_env_value"
      export "$_env_key"
    fi
  done < "$CHATAO_ENV_FILE"
  unset _env_line _env_key _env_value
  printf '[bootstrap] loaded %s\n' "$CHATAO_ENV_FILE"
fi

# —— OpenAI for Glass / Chain / Collect / Check. Baotao does not use this block. ——
# Defaults target local Ollama. Per-machine overrides go in the repo-root .env
# (gitignored; created from .env.example when missing) — the only env file. No ~/Taobots/.env stacks.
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

# —— Baotao openai-stream process. Its own endpoint. Do not read OPENAI_* above. ——
# Set in repo-root .env or the shell. Passed only to the Baotao process as
# OPENAI_MODEL, OPENAI_BASE_URL, and OPENAI_API_KEY.
BAOTAO_OPENAI_BASE_URL="${BAOTAO_OPENAI_BASE_URL:-$DEFAULT_OLLAMA_BASE_URL}"
BAOTAO_OPENAI_MODEL="${BAOTAO_OPENAI_MODEL:-qwen3}"
BAOTAO_OPENAI_API_KEY="${BAOTAO_OPENAI_API_KEY:-ollama}"
BAOTAO_OPENAI_MOCK="${BAOTAO_OPENAI_MOCK:-}"

# —— Claude / Devs + Minutes + Specs + Design + Pulls claude-code bots (edit these; exported to start_claude) ——
# Before each Claude process, start_claude writes that bot's project MCP config
# into its workdir (`$TAOBOT_HOME/taobot_<slug>/.mcp.json` plus
# `.claude/settings.local.json` so those servers are approved) and the matching
# skills at `$workdir/.claude/skills/<name>/SKILL.md`. Never `~/.claude` or
# `~/skills`. Claude Code loads both for `claude -p` with cwd = that workdir.
# Skills say how to use the tools. Duty stays on the server. No API keys.
# No git MCP — the Claude Code shell already has git.
#
# Devs slugs (skills land in that bot's workdir, never ~/.claude or ~/skills):
#   product   → uvx mcp-server-fetch
#               skill fetch-a-page
#   interface → npx -y @playwright/mcp@latest --config ./playwright-mcp.config.json --caps=devtools,testing
#               skill browser-testing
#   architect → uvx mcp-server-fetch
#               npx -y @upstash/context7-mcp
#               skills fetch-a-page, current-library-docs
#   engineer  → npx -y @playwright/mcp@latest --config ./playwright-mcp.config.json --caps=devtools,testing
#               npx -y @upstash/context7-mcp
#               skills browser-testing, current-library-docs
#   quality   → npx -y @playwright/mcp@latest --config ./playwright-mcp.config.json --caps=devtools,testing
#               skill browser-testing (also records video)
# Interface, Engineer, and Tester also get playwright-mcp.config.json beside
# .mcp.json (webkit, isolated, viewport 1280x800, video in ./playwright-recordings).
# Engineer keeps context7 in that same .mcp.json. Other Claude bots do not.
# Minutes, Specs, Design, and Pulls: no MCP servers. Screenshot and text files are Claude
# Read. Splitting a long text is the shell. Skills land in that bot's workdir.
#   meeting_reader → skills read-caption, split-long-text
#   minutes-translator → skills read-text, split-long-text
#   interpreter, registrar, tracker, inquirer, gaps → skill read-text
#   review_reader → skills read-text, split-long-text
#   conflict → skills read-text, read-the-product
#   design_reader → skills read-text, split-long-text
#   design_questioner, design_commenter → skill read-text
#   pulls_reader → skills read-text, split-long-text
#   pulls_questioner, pulls_commenter → skill read-text
# Chinese (bot_seed_han) stays in Glass only. One openai-stream process,
# started with Glass. He is not a Minutes member and is not started again.
# Minutes Translator (bot_seed_minutes_translator, slug minutes-translator)
# is a Claude bot started once with the other Minutes seats.
# start-all launches only the live Devs, Minutes, Specs, Design, and Pulls ids.
# Any other slug gets an empty server map and no skills.
# Single switch — set in .env or shell env. See taobots/claude-code-bot/README.md.
#   ollama (default): bot sets ANTHROPIC_BASE_URL + AUTH_TOKEN=ollama + empty API_KEY and --model
#                     so Claude Code skips /login (Devs + Minutes + Specs + Design + Pulls bots share this)
#   anthropic: normal claude CLI; inherits ANTHROPIC_* / claude login
CHATAO_CLAUDE_PROVIDER="${CHATAO_CLAUDE_PROVIDER:-ollama}"
CHATAO_CLAUDE_MODEL="${CHATAO_CLAUDE_MODEL:-qwen3}"
CHATAO_CLAUDE_OLLAMA_BASE_URL="${CHATAO_CLAUDE_OLLAMA_BASE_URL:-http://127.0.0.1:11434}"
export CHATAO_CLAUDE_PROVIDER CHATAO_CLAUDE_MODEL CHATAO_CLAUDE_OLLAMA_BASE_URL

TAOBOT_HOME="${TAOBOT_HOME:-$HOME/Taobots}"
CHATAO_URL="${CHATAO_URL:-http://127.0.0.1:8787}"
CHATAO_WS_URL="${CHATAO_WS_URL:-ws://127.0.0.1:8787/ws}"
BOOTSTRAP_ROOMS="${BOOTSTRAP_ROOMS:-all}"
LOG_DIR="$TAOBOT_HOME/logs"
PIDS=()
# Filled by write_claude_mcp as each Claude bot's project config is written.
MCP_NOTES=""

# Seed rooms (rename in UI anytime)
ROOM_ENGLISH=room_seed_english
ROOM_DEV_TEAM=room_seed_dev_team
ROOM_MEETINGS=room_seed_doc_analysis
ROOM_REVIEW=room_seed_review
ROOM_DESIGN=room_seed_design
ROOM_PULLS=room_seed_pulls
ROOM_CHAIN=room_seed_chain
ROOM_COLLECT=room_seed_collect
ROOM_CHECK=room_seed_check
ROOM_ROBOTAO=room_seed_robotao

case "$BOOTSTRAP_ROOMS" in
  all|english|devteam|meetings|review|specs|docanalysis|design|pulls|chain|collect|check|baotao) ;;
  *)
    printf '[bootstrap] invalid BOOTSTRAP_ROOMS=%s (use all|english|devteam|meetings|review|design|pulls|chain|collect|check|baotao; specs aliases review)\n' "$BOOTSTRAP_ROOMS" >&2
    exit 1
    ;;
esac

start_english_bots=0
start_dev_team_bots=0
start_meetings_bots=0
start_review_bots=0
start_design_bots=0
start_pulls_bots=0
start_chain_bots=0
start_collect_bots=0
start_check_bots=0
start_baotao_bots=0
case "$BOOTSTRAP_ROOMS" in
  all)
    start_english_bots=1
    start_dev_team_bots=1
    start_meetings_bots=1
    start_review_bots=1
    start_design_bots=1
    start_pulls_bots=1
    start_chain_bots=1
    start_collect_bots=1
    start_check_bots=1
    start_baotao_bots=1
    ;;
  english)
    start_english_bots=1
    ;;
  devteam)
    start_dev_team_bots=1
    ;;
  meetings|docanalysis)
    start_meetings_bots=1
    ;;
  review|specs)
    start_review_bots=1
    ;;
  design)
    start_design_bots=1
    ;;
  pulls)
    start_pulls_bots=1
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
  baotao)
    start_baotao_bots=1
    ;;
esac

# Display names only. Profile fields are server seed.
# Loaded after npm install so tsx is available.
load_english_bot_duties() {
  # shellcheck disable=SC1090
  eval "$(npx --no-install tsx "$ROOT/scripts/emit-english-bot-env.ts")"
  : "${PROOF_NAME:?}" "${CLIP_NAME:?}" "${BLOOM_NAME:?}"
  : "${REPHRASE_NAME:?}" "${HAN_NAME:?}" "${ENG_NAME:?}" "${TEACHER_NAME:?}"
}

load_dev_team_bot_duties() {
  # shellcheck disable=SC1090
  eval "$(npx --no-install tsx "$ROOT/scripts/emit-dev-team-bot-env.ts")"
  : "${PRODUCT_NAME:?}" "${INTERFACE_NAME:?}" "${ARCHITECT_NAME:?}"
  : "${ENGINEER_NAME:?}" "${QUALITY_NAME:?}"
}

load_meetings_bot_duties() {
  # shellcheck disable=SC1090
  eval "$(npx --no-install tsx "$ROOT/scripts/emit-meetings-bot-env.ts")"
  : "${MEETING_READER_NAME:?}" "${INTERPRETER_NAME:?}" "${REGISTRAR_NAME:?}"
  : "${TRACKER_NAME:?}" "${INQUIRER_NAME:?}" "${MINUTES_TRANSLATOR_NAME:?}"
}

load_review_bot_duties() {
  # shellcheck disable=SC1090
  eval "$(npx --no-install tsx "$ROOT/scripts/emit-review-bot-env.ts")"
  : "${REVIEW_READER_NAME:?}" "${GAPS_NAME:?}" "${CONFLICT_NAME:?}"
}

load_design_bot_duties() {
  # shellcheck disable=SC1090
  eval "$(npx --no-install tsx "$ROOT/scripts/emit-design-bot-env.ts")"
  : "${DESIGN_READER_NAME:?}" "${DESIGN_QUESTIONER_NAME:?}" "${DESIGN_COMMENTER_NAME:?}"
}

load_pulls_bot_duties() {
  # shellcheck disable=SC1090
  eval "$(npx --no-install tsx "$ROOT/scripts/emit-pulls-bot-env.ts")"
  : "${PULLS_READER_NAME:?}" "${PULLS_QUESTIONER_NAME:?}" "${PULLS_COMMENTER_NAME:?}"
}

load_chain_bot_duties() {
  # shellcheck disable=SC1090
  eval "$(npx --no-install tsx "$ROOT/scripts/emit-chain-bot-env.ts")"
  : "${BRIEF_NAME:?}" "${OUTLINE_NAME:?}" "${COMPOSE_NAME:?}" "${POLISH_NAME:?}"
}

load_check_bot_duties() {
  # shellcheck disable=SC1090
  eval "$(npx --no-install tsx "$ROOT/scripts/emit-check-bot-env.ts")"
  : "${WORKER_NAME:?}" "${CHECKER_NAME:?}"
}

load_collect_bot_duties() {
  # shellcheck disable=SC1090
  eval "$(npx --no-install tsx "$ROOT/scripts/emit-collect-bot-env.ts")"
  : "${DISPATCHER_NAME:?}" "${SURVEY_NAME:?}" "${RESEARCHER_NAME:?}" "${REVIEWER_NAME:?}"
}

load_baotao_bot_duties() {
  # shellcheck disable=SC1090
  eval "$(npx --no-install tsx "$ROOT/scripts/emit-baotao-bot-env.ts")"
  : "${BAOTAO_NAME:?}"
}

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

# Baotao only. Never reads or writes the shared OPENAI_* block above.
maybe_fallback_baotao_mock() {
  if [[ -n "${BAOTAO_OPENAI_MOCK:-}" ]]; then
    return 0
  fi
  case "$BAOTAO_OPENAI_BASE_URL" in
    http://127.0.0.1:11434/*|http://localhost:11434/*|"$DEFAULT_OLLAMA_BASE_URL")
      ;;
    *)
      return 0
      ;;
  esac
  local health_url="${BAOTAO_OPENAI_BASE_URL%/v1}/api/tags"
  if curl -fsS --connect-timeout 1 --max-time 2 "$health_url" >/dev/null 2>&1; then
    log "Ollama reachable for Baotao at $BAOTAO_OPENAI_BASE_URL"
    return 0
  fi
  BAOTAO_OPENAI_MOCK=1
  log "WARN: Ollama not reachable at $BAOTAO_OPENAI_BASE_URL — Baotao falling back to OPENAI_MOCK=1"
  log "      Set BAOTAO_OPENAI_BASE_URL / BAOTAO_OPENAI_API_KEY for Baotao's own endpoint."
}

# Same idea for Devs / Minutes / Specs / Design claude-code bots when provider=ollama.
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
  # Id is bot_seed_minutes_translator. Workdir slug is minutes-translator.
  if [[ "$slug" == "minutes_translator" ]]; then
    slug="minutes-translator"
  fi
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
# pulling Chain). Default BOOTSTRAP_ROOMS=all already includes Chain —
# no extra flag needed; a missing row means stale code or CHATAO_SEED=0.
assert_seed_rooms() {
  local db="${CHATAO_DB:-$ROOT/apps/server/data/chatao.sqlite}"
  local expected=()
  local missing=()
  local id found

  (( start_english_bots )) && expected+=("$ROOM_ENGLISH")
  (( start_dev_team_bots )) && expected+=("$ROOM_DEV_TEAM")
  (( start_meetings_bots )) && expected+=("$ROOM_MEETINGS")
  (( start_review_bots )) && expected+=("$ROOM_REVIEW")
  (( start_design_bots )) && expected+=("$ROOM_DESIGN")
  (( start_pulls_bots )) && expected+=("$ROOM_PULLS")
  (( start_chain_bots )) && expected+=("$ROOM_CHAIN")
  (( start_collect_bots )) && expected+=("$ROOM_COLLECT")
  (( start_check_bots )) && expected+=("$ROOM_CHECK")
  (( start_baotao_bots )) && expected+=("$ROOM_ROBOTAO")

  if (( ${#expected[@]} == 0 )); then
    return 0
  fi
  if [[ ! -f "$db" ]]; then
    printf '[bootstrap] seed DB missing at %s — cannot verify rooms\n' "$db" >&2
    exit 1
  fi

  for id in "${expected[@]}"; do
    if ! found="$(
      SEED_DB="$db" SEED_ROOM="$id" NODE_NO_WARNINGS=1 node --input-type=module -e '
        import { DatabaseSync } from "node:sqlite";
        const db = new DatabaseSync(process.env.SEED_DB);
        try {
          const row = db.prepare("SELECT 1 AS ok FROM rooms WHERE id = ? LIMIT 1").get(process.env.SEED_ROOM);
          process.stdout.write(row ? "1" : "");
        } finally {
          db.close();
        }
      '
    )"; then
      printf '[bootstrap] could not read seed DB %s with node:sqlite\n' "$db" >&2
      exit 1
    fi
    if [[ "$found" != "1" ]]; then
      missing+=("$id")
    fi
  done

  if (( ${#missing[@]} > 0 )); then
    printf '[bootstrap] seed rooms missing in DB: %s\n' "${missing[*]}" >&2
    printf '[bootstrap] catalog looks stale or CHATAO_SEED=0. Pull latest main (Chain needs 5c32797+), then:\n' >&2
    printf '  git pull origin main\n' >&2
    printf '  # optional wipe only if you want a clean slate:\n' >&2
    printf '  # rm -f apps/server/data/chatao.sqlite\n' >&2
    printf '  npm run bootstrap:local\n' >&2
    printf '[bootstrap] Default BOOTSTRAP_ROOMS=all already seeds Chain — no flag hunt needed.\n' >&2
    exit 1
  fi
  log "seed rooms ok (${expected[*]})"
}

# claude and uv are not in the clone. Report them when this run starts Claude
# bots. Do not try to install them. npx was already required with Node.
note_external_tools() {
  local claude_bin
  if (( start_dev_team_bots || start_meetings_bots || start_review_bots || start_design_bots )); then
    claude_bin="${CLAUDE_BIN:-${CLAUDE_CODE_BIN:-claude}}"
    if command -v "$claude_bin" >/dev/null 2>&1; then
      log "claude CLI: $claude_bin"
    elif [[ -n "${CLAUDE_MOCK:-}" ]]; then
      log "claude CLI not required (CLAUDE_MOCK is set)"
    else
      log "WARN: $claude_bin is not on PATH. Devs, Minutes, Specs, and Design will mock. Install the Claude Code CLI on this machine; it cannot be cloned."
    fi
  fi
  if (( start_dev_team_bots )); then
    if command -v uvx >/dev/null 2>&1 || command -v uv >/dev/null 2>&1; then
      log "uv on PATH (uvx MCP)"
    else
      log "WARN: uv is not on PATH. uvx MCP (mcp-server-fetch) cannot start. Install uv on this machine; it cannot be cloned. Product and Architect use uvx. Interface designer, Engineer, and Tester use npx."
    fi
  fi
}

note_external_tools

if [[ "${SKIP_INSTALL:-0}" != "1" ]]; then
  log "npm install"
  npm install
else
  log "skip npm install (SKIP_INSTALL=1)"
fi

if (( start_english_bots )); then
  load_english_bot_duties
  log "Glass bot config from scripts/emit-english-bot-env.ts"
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
if (( start_baotao_bots )); then
  load_baotao_bot_duties
  log "Baotao bot config from scripts/emit-baotao-bot-env.ts (openai-stream)"
fi
if (( start_dev_team_bots )); then
  load_dev_team_bot_duties
  log "Devs bot config from scripts/emit-dev-team-bot-env.ts (claude-code)"
fi
if (( start_meetings_bots )); then
  load_meetings_bot_duties
  log "Minutes bot config from scripts/emit-meetings-bot-env.ts (claude-code)"
fi
if (( start_review_bots )); then
  load_review_bot_duties
  log "Specs bot config from scripts/emit-review-bot-env.ts (claude-code)"
fi
if (( start_design_bots )); then
  load_design_bot_duties
  log "Design bot config from scripts/emit-design-bot-env.ts (claude-code)"
fi
if (( start_pulls_bots )); then
  load_pulls_bot_duties
  log "Pulls bot config from scripts/emit-pulls-bot-env.ts (claude-code)"
fi
if [[ "${SKIP_BUILD:-0}" != "1" ]]; then
  log "npm run build"
  npm run build
else
  log "skip npm run build (SKIP_BUILD=1)"
fi

mkdir -p "$LOG_DIR"

if (( start_english_bots || start_chain_bots || start_collect_bots || start_check_bots )); then
  maybe_fallback_openai_mock
fi
if (( start_baotao_bots )); then
  maybe_fallback_baotao_mock
fi
if (( start_dev_team_bots || start_meetings_bots || start_review_bots || start_design_bots || start_pulls_bots )); then
  maybe_fallback_claude_mock
fi

log "logs → $LOG_DIR"
if (( start_english_bots || start_chain_bots || start_collect_bots || start_check_bots )); then
  log "OpenAI → base=$OPENAI_BASE_URL model=$OPENAI_MODEL mock=${OPENAI_MOCK:-0}"
fi
if (( start_baotao_bots )); then
  log "Baotao → base=$BAOTAO_OPENAI_BASE_URL model=$BAOTAO_OPENAI_MODEL mock=${BAOTAO_OPENAI_MOCK:-0}"
fi
if (( start_dev_team_bots || start_meetings_bots || start_review_bots || start_design_bots || start_pulls_bots )); then
  log "Claude → provider=$CHATAO_CLAUDE_PROVIDER model=$CHATAO_CLAUDE_MODEL base=$CHATAO_CLAUDE_OLLAMA_BASE_URL mock=${CLAUDE_MOCK:-0} skipPerms=${CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS:-1}"
fi
log "BOOTSTRAP_ROOMS=$BOOTSTRAP_ROOMS"
seed_db="${CHATAO_DB:-$ROOT/apps/server/data/chatao.sqlite}"
mkdir -p "$(dirname "$seed_db")"
log "sqlite seed runs on server boot → $seed_db (CHATAO_SEED=0 skips it)"

start_bg server npm run dev:server
wait_health
assert_seed_rooms
start_bg client npm run dev:client

# Glass / Chain / Collect / Check: openai-stream.
# Name is process env. Role, duty, capabilities, and reply policy are the server row.
# Drop any inherited profile env so it cannot be treated as a writer.
start_openai() {
  local bot_id="$1" token="$2" name="$3" room_id="$4"
  local slug
  slug="$(bot_log_slug "$bot_id")"
  start_bg "$slug" \
    env -u CHATAO_BOT_ROLE -u CHATAO_BOT_DESCRIPTION -u CHATAO_BOT_CAPABILITIES -u CHATAO_BOT_AUTO_ACT \
    CHATAO_BOT_TOKEN="$token" \
    CHATAO_BOT_NAME="$name" \
    CHATAO_ROOM_ID="$room_id" \
    CHATAO_URL="$CHATAO_URL" \
    CHATAO_WS_URL="$CHATAO_WS_URL" \
    OPENAI_BASE_URL="$OPENAI_BASE_URL" \
    OPENAI_MODEL="$OPENAI_MODEL" \
    OPENAI_API_KEY="$OPENAI_API_KEY" \
    ${OPENAI_MOCK:+OPENAI_MOCK="$OPENAI_MOCK"} \
    npm --prefix "$ROOT" start -w @chatao/openai-stream-bot-example
}

# Baotao: same openai-stream package, its own OpenAI endpoint.
# Unset the shared OPENAI_* block so this process does not inherit it.
start_baotao() {
  local bot_id="$1" token="$2" name="$3" room_id="$4"
  local slug
  slug="$(bot_log_slug "$bot_id")"
  start_bg "$slug" \
    env -u CHATAO_BOT_ROLE -u CHATAO_BOT_DESCRIPTION -u CHATAO_BOT_CAPABILITIES -u CHATAO_BOT_AUTO_ACT \
    -u OPENAI_BASE_URL -u OPENAI_MODEL -u OPENAI_API_KEY -u OPENAI_MOCK \
    CHATAO_BOT_TOKEN="$token" \
    CHATAO_BOT_NAME="$name" \
    CHATAO_ROOM_ID="$room_id" \
    CHATAO_URL="$CHATAO_URL" \
    CHATAO_WS_URL="$CHATAO_WS_URL" \
    OPENAI_BASE_URL="$BAOTAO_OPENAI_BASE_URL" \
    OPENAI_MODEL="$BAOTAO_OPENAI_MODEL" \
    OPENAI_API_KEY="$BAOTAO_OPENAI_API_KEY" \
    ${BAOTAO_OPENAI_MOCK:+OPENAI_MOCK="$BAOTAO_OPENAI_MOCK"} \
    npm --prefix "$ROOT" start -w @chatao/openai-stream-bot-example
}

# Devs + Minutes + Specs + Design + Pulls: claude-code-bot. Duty is the server row; workdir is CLI cwd only.
# Same CHATAO_CLAUDE_* for Devs, Minutes, Specs, Design, and Pulls (provider from block above).
# Sandbox workdirs under $TAOBOT_HOME → default skip-permissions so non-interactive -p
# does not hang on tool prompts (override with CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS=0).
#
# Write `.mcp.json`, `playwright-mcp.config.json` for Playwright bots, and
# `.claude/skills/<name>/SKILL.md` in the workdir before the process starts.
# Role commands live in taobots/claude-code-bot/src/mcp-config.ts.
write_claude_mcp() {
  local bot_id="$1"
  local workdir="$2"
  local role="${bot_id#bot_seed_}"
  if [[ "$role" == "minutes_translator" ]]; then
    role="minutes-translator"
  fi
  local summary
  summary="$(npx --no-install tsx "$ROOT/taobots/claude-code-bot/scripts/write-mcp-config.ts" "$role" "$workdir")"
  if [[ "$summary" == *uvx* ]] && ! command -v uvx >/dev/null 2>&1; then
    printf '[bootstrap] %s MCP uses uvx, which is not on PATH. Install uv on this machine; it cannot be cloned.\n' "$role" >&2
    exit 1
  fi
  if [[ "$summary" == *npx* ]] && ! command -v npx >/dev/null 2>&1; then
    printf '[bootstrap] %s MCP uses npx, which is not on PATH. npx ships with Node.js 22 or newer.\n' "$role" >&2
    exit 1
  fi
  log "MCP ${role} → ${summary}"
  MCP_NOTES+="  ${role} → ${summary}"$'\n'
}

start_claude() {
  local bot_id="$1" token="$2" name="$3" room_id="$4"
  local slug workdir skip_perms
  slug="$(bot_log_slug "$bot_id")"
  workdir="$(bot_workdir "$bot_id")"
  mkdir -p "$workdir"
  write_claude_mcp "$bot_id" "$workdir"
  skip_perms="${CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS:-1}"
  start_bg "$slug" \
    env -u CHATAO_BOT_ROLE -u CHATAO_BOT_DESCRIPTION -u CHATAO_BOT_CAPABILITIES -u CHATAO_BOT_AUTO_ACT \
    CHATAO_BOT_TOKEN="$token" \
    CHATAO_BOT_NAME="$name" \
    CHATAO_ROOM_ID="$room_id" \
    CHATAO_URL="$CHATAO_URL" \
    CHATAO_WS_URL="$CHATAO_WS_URL" \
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
    "$PROOF_NAME" \
    "$ROOM_ENGLISH"

  start_openai bot_seed_clip \
    chtb_local_dev_clip_do_not_use_in_prod \
    "$CLIP_NAME" \
    "$ROOM_ENGLISH"

  start_openai bot_seed_bloom \
    chtb_local_dev_bloom_do_not_use_in_prod \
    "$BLOOM_NAME" \
    "$ROOM_ENGLISH"

  start_openai bot_seed_rephrase \
    chtb_local_dev_rephrase_do_not_use_in_prod \
    "$REPHRASE_NAME" \
    "$ROOM_ENGLISH"

  start_openai bot_seed_han \
    chtb_local_dev_han_do_not_use_in_prod \
    "$HAN_NAME" \
    "$ROOM_ENGLISH"

  start_openai bot_seed_eng \
    chtb_local_dev_eng_do_not_use_in_prod \
    "$ENG_NAME" \
    "$ROOM_ENGLISH"

  start_openai bot_seed_teacher \
    chtb_local_dev_teacher_do_not_use_in_prod \
    "$TEACHER_NAME" \
    "$ROOM_ENGLISH"
fi

if (( start_dev_team_bots )); then
  start_claude bot_seed_product \
    chtb_local_dev_product_do_not_use_in_prod \
    "$PRODUCT_NAME" \
    "$ROOM_DEV_TEAM"

  start_claude bot_seed_interface \
    chtb_local_dev_interface_do_not_use_in_prod \
    "$INTERFACE_NAME" \
    "$ROOM_DEV_TEAM"

  start_claude bot_seed_architect \
    chtb_local_dev_architect_do_not_use_in_prod \
    "$ARCHITECT_NAME" \
    "$ROOM_DEV_TEAM"

  start_claude bot_seed_engineer \
    chtb_local_dev_engineer_do_not_use_in_prod \
    "$ENGINEER_NAME" \
    "$ROOM_DEV_TEAM"

  start_claude bot_seed_quality \
    chtb_local_dev_quality_do_not_use_in_prod \
    "$QUALITY_NAME" \
    "$ROOM_DEV_TEAM"
fi

if (( start_meetings_bots )); then
  # Chinese (bot_seed_han) stays the Glass openai-stream process.
  # start-all starts him once, with Glass. Do not start him again.
  start_claude bot_seed_meeting_reader \
    chtb_local_dev_meeting_reader_do_not_use_in_prod \
    "$MEETING_READER_NAME" \
    "$ROOM_MEETINGS"

  start_claude bot_seed_interpreter \
    chtb_local_dev_interpreter_do_not_use_in_prod \
    "$INTERPRETER_NAME" \
    "$ROOM_MEETINGS"

  start_claude bot_seed_registrar \
    chtb_local_dev_registrar_do_not_use_in_prod \
    "$REGISTRAR_NAME" \
    "$ROOM_MEETINGS"

  start_claude bot_seed_tracker \
    chtb_local_dev_tracker_do_not_use_in_prod \
    "$TRACKER_NAME" \
    "$ROOM_MEETINGS"

  start_claude bot_seed_inquirer \
    chtb_local_dev_inquirer_do_not_use_in_prod \
    "$INQUIRER_NAME" \
    "$ROOM_MEETINGS"

  start_claude bot_seed_minutes_translator \
    chtb_local_dev_minutes_translator_do_not_use_in_prod \
    "$MINUTES_TRANSLATOR_NAME" \
    "$ROOM_MEETINGS"
fi

if (( start_review_bots )); then
  start_claude bot_seed_review_reader \
    chtb_local_dev_review_reader_do_not_use_in_prod \
    "$REVIEW_READER_NAME" \
    "$ROOM_REVIEW"

  start_claude bot_seed_gaps \
    chtb_local_dev_gaps_do_not_use_in_prod \
    "$GAPS_NAME" \
    "$ROOM_REVIEW"

  start_claude bot_seed_conflict \
    chtb_local_dev_conflict_do_not_use_in_prod \
    "$CONFLICT_NAME" \
    "$ROOM_REVIEW"
fi

if (( start_design_bots )); then
  start_claude bot_seed_design_reader \
    chtb_local_dev_design_reader_do_not_use_in_prod \
    "$DESIGN_READER_NAME" \
    "$ROOM_DESIGN"

  start_claude bot_seed_design_questioner \
    chtb_local_dev_design_questioner_do_not_use_in_prod \
    "$DESIGN_QUESTIONER_NAME" \
    "$ROOM_DESIGN"

  start_claude bot_seed_design_commenter \
    chtb_local_dev_design_commenter_do_not_use_in_prod \
    "$DESIGN_COMMENTER_NAME" \
    "$ROOM_DESIGN"
fi

if (( start_pulls_bots )); then
  start_claude bot_seed_pulls_reader \
    chtb_local_dev_pulls_reader_do_not_use_in_prod \
    "$PULLS_READER_NAME" \
    "$ROOM_PULLS"

  start_claude bot_seed_pulls_questioner \
    chtb_local_dev_pulls_questioner_do_not_use_in_prod \
    "$PULLS_QUESTIONER_NAME" \
    "$ROOM_PULLS"

  start_claude bot_seed_pulls_commenter \
    chtb_local_dev_pulls_commenter_do_not_use_in_prod \
    "$PULLS_COMMENTER_NAME" \
    "$ROOM_PULLS"
fi


if (( start_chain_bots )); then
  start_openai bot_seed_brief \
    chtb_local_dev_brief_do_not_use_in_prod \
    "$BRIEF_NAME" \
    "$ROOM_CHAIN"

  start_openai bot_seed_outline \
    chtb_local_dev_outline_do_not_use_in_prod \
    "$OUTLINE_NAME" \
    "$ROOM_CHAIN"

  start_openai bot_seed_compose \
    chtb_local_dev_compose_do_not_use_in_prod \
    "$COMPOSE_NAME" \
    "$ROOM_CHAIN"

  start_openai bot_seed_polish \
    chtb_local_dev_polish_do_not_use_in_prod \
    "$POLISH_NAME" \
    "$ROOM_CHAIN"
fi

if (( start_collect_bots )); then
  start_openai bot_seed_dispatch \
    chtb_local_dev_dispatch_do_not_use_in_prod \
    "$DISPATCHER_NAME" \
    "$ROOM_COLLECT"

  start_openai bot_seed_survey \
    chtb_local_dev_survey_do_not_use_in_prod \
    "$SURVEY_NAME" \
    "$ROOM_COLLECT"

  start_openai bot_seed_researcher \
    chtb_local_dev_researcher_do_not_use_in_prod \
    "$RESEARCHER_NAME" \
    "$ROOM_COLLECT"

  start_openai bot_seed_review \
    chtb_local_dev_review_do_not_use_in_prod \
    "$REVIEWER_NAME" \
    "$ROOM_COLLECT"
fi

if (( start_check_bots )); then
  start_openai bot_seed_worker \
    chtb_local_dev_worker_do_not_use_in_prod \
    "$WORKER_NAME" \
    "$ROOM_CHECK"

  start_openai bot_seed_checker \
    chtb_local_dev_checker_do_not_use_in_prod \
    "$CHECKER_NAME" \
    "$ROOM_CHECK"
fi

if (( start_baotao_bots )); then
  start_baotao bot_seed_baotao \
    chtb_local_dev_baotao_do_not_use_in_prod \
    "$BAOTAO_NAME" \
    "$ROOM_ROBOTAO"
fi

ready_rooms=""
ready_bots=""
if (( start_english_bots )); then
  ready_rooms+="Glass ($ROOM_ENGLISH) — room decide, bots autoAct=always except English and Teacher mention"$'\n'"  "
  ready_bots+="Grammar / Concise / Enrich / Rephrase / Chinese / English / Teacher — openai-stream"$'\n'"  "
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
if (( start_baotao_bots )); then
  ready_rooms+="Robotao ($ROOM_ROBOTAO) — room mention, bots autoAct=mention"$'\n'"  "
  ready_bots+="Baotao — openai-stream"$'\n'"  "
fi
if (( start_dev_team_bots )); then
  ready_rooms+="Devs ($ROOM_DEV_TEAM) — room mention, bots autoAct=mention"$'\n'"  "
  ready_bots+="Product / Interface designer / Architect / Engineer / Tester — claude-code"$'\n'"  "
fi
if (( start_meetings_bots )); then
  ready_rooms+="Minutes ($ROOM_MEETINGS) — room mention, no flow, bots autoAct=mention"$'\n'"  "
  ready_bots+="Reader / Interpreter / Registrar / Tracker / Inquirer / Translator — claude-code"$'\n'"  "
fi
if (( start_review_bots )); then
  ready_rooms+="Specs ($ROOM_REVIEW) — room mention, no flow, bots autoAct=mention"$'\n'"  "
  ready_bots+="Reader / Gaps / Conflict — claude-code"$'\n'"  "
fi
if (( start_design_bots )); then
  ready_rooms+="Design ($ROOM_DESIGN) — room mention, no flow, bots autoAct=mention"$'\n'"  "
  ready_bots+="Reader / Questioner / Commenter — claude-code"$'\n'"  "
fi
if (( start_pulls_bots )); then
  ready_rooms+="Pulls ($ROOM_PULLS) — room mention, no flow, bots autoAct=mention"$'\n'"  "
  ready_bots+="Reader / Questioner / Commenter — claude-code"$'\n'"  "
fi

openai_line="OpenAI:   (not started — BOOTSTRAP_ROOMS=$BOOTSTRAP_ROOMS)"
if (( start_english_bots || start_chain_bots || start_collect_bots || start_check_bots )); then
  openai_line="OpenAI:   ${OPENAI_BASE_URL} model ${OPENAI_MODEL} mock=${OPENAI_MOCK:-0}
            (Glass/Chain/Collect/Check only; unreachable local Ollama → OPENAI_MOCK=1)"
fi

baotao_line=""
if (( start_baotao_bots )); then
  baotao_line="Baotao:  ${BAOTAO_OPENAI_BASE_URL} model ${BAOTAO_OPENAI_MODEL} mock=${BAOTAO_OPENAI_MOCK:-0}
            BAOTAO_OPENAI_MODEL / BAOTAO_OPENAI_BASE_URL / BAOTAO_OPENAI_API_KEY
            (passed to that process as OPENAI_MODEL / OPENAI_BASE_URL / OPENAI_API_KEY)"
fi

claude_line=""
claude_workdirs=""
if (( start_dev_team_bots )); then
  claude_workdirs+="product,interface,architect,engineer,quality"
fi
if (( start_meetings_bots )); then
  [[ -n "$claude_workdirs" ]] && claude_workdirs+=","
  claude_workdirs+="meeting_reader,interpreter,registrar,tracker,inquirer,minutes-translator"
fi
if (( start_review_bots )); then
  [[ -n "$claude_workdirs" ]] && claude_workdirs+=","
  claude_workdirs+="review_reader,gaps,conflict"
fi
if (( start_design_bots )); then
  [[ -n "$claude_workdirs" ]] && claude_workdirs+=","
  claude_workdirs+="design_reader,design_questioner,design_commenter"
fi
if (( start_pulls_bots )); then
  [[ -n "$claude_workdirs" ]] && claude_workdirs+=","
  claude_workdirs+="pulls_reader,pulls_questioner,pulls_commenter"
fi
if (( start_dev_team_bots || start_meetings_bots || start_review_bots || start_design_bots || start_pulls_bots )); then
  claude_line="Claude:   provider=$CHATAO_CLAUDE_PROVIDER model=$CHATAO_CLAUDE_MODEL base=$CHATAO_CLAUDE_OLLAMA_BASE_URL mock=${CLAUDE_MOCK:-0}
            workdirs $TAOBOT_HOME/taobot_{${claude_workdirs}}/ (CLI cwd only; unreachable Ollama → CLAUDE_MOCK=1)
MCP:      project .mcp.json and .claude/skills in each workdir (Playwright bots also get playwright-mcp.config.json; no git MCP, no API keys, not ~/.claude)
${MCP_NOTES}"
fi

cat <<EOF

[bootstrap] ready
  UI:       http://127.0.0.1:5173  (login admin|guest / 1234)
  API:      $CHATAO_URL
  Rooms:    ${ready_rooms}
  Bots:     ${ready_bots}role, duty, capabilities, and reply policy on the server
  Config:   CHATAO_BOT_NAME only (profile is the bots row)
  Select:   BOOTSTRAP_ROOMS=all|english|chain|collect|check|baotao|devteam|meetings|review|design|pulls (current: $BOOTSTRAP_ROOMS; specs aliases review)
  Logs:     $LOG_DIR/<taobot_<slug>|server|client>.log
  Machine:  Node.js 22+ and npx (this run: $(node -v)). Claude CLI and uv are not in the clone.
  Env:      $CHATAO_ENV_FILE
  ${claude_line}
  $openai_line
  $baotao_line
  Reset:    rm -f apps/server/data/chatao.sqlite   # then re-run bootstrap

Ctrl-C stops server, client, and all bots.

EOF

wait
