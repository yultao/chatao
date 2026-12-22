#!/usr/bin/env bash
# Local bootstrap: one command from a fresh clone.
# Creates repo-root .env from .env.example when it is missing, npm install,
# build, then starts server + client. Does not start bots.
# The server creates apps/server/data/chatao.sqlite. Seed is off unless
# CHATAO_SEED=1. First start needs CHATAO_ADMIN_USERNAME and
# CHATAO_ADMIN_PASSWORD. Later accounts use Register in the UI.
# Ctrl-C stops the whole process group.
#
# Already on the machine (not in the clone):
#   Node.js 22+ — includes npm and npx; the server uses node:sqlite
#
# Usage (from repo root):
#   npm run bootstrap:local
#   # or
#   ./scripts/start-all.sh
#
# Env overrides:
#   TAOBOT_HOME   logs root (default: $HOME/Taobots)
#   CHATAO_URL    HTTP origin (default: http://127.0.0.1:8787)
#   CHATAO_ENV_FILE — env file to load (default: $ROOT/.env; see .env.example)
#   SKIP_INSTALL=1  skip npm install
#   SKIP_BUILD=1    skip npm run build
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

log() { printf '[bootstrap] %s\n' "$*"; }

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
    printf '[bootstrap] npx is not on PATH. It ships with Node.js and is required for workspace scripts. Reinstall Node.js 22 or newer.\n' >&2
    exit 1
  fi
  if ! command -v curl >/dev/null 2>&1; then
    printf '[bootstrap] curl is not on PATH. The server health check needs it.\n' >&2
    exit 1
  fi
  log "node $(node -v); npx on PATH"
}

require_node

CHATAO_ENV_FILE="${CHATAO_ENV_FILE:-$ROOT/.env}"
if [[ ! -f "$CHATAO_ENV_FILE" && "$CHATAO_ENV_FILE" == "$ROOT/.env" && -f "$ROOT/.env.example" ]]; then
  cp "$ROOT/.env.example" "$CHATAO_ENV_FILE"
  log "created $CHATAO_ENV_FILE from .env.example"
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

seed_db_check="${CHATAO_DB:-$ROOT/apps/server/data/chatao.sqlite}"
if [[ ! -f "$seed_db_check" && ( -z "${CHATAO_ADMIN_USERNAME:-}" || -z "${CHATAO_ADMIN_PASSWORD:-}" ) ]]; then
  printf '[bootstrap] set CHATAO_ADMIN_USERNAME and CHATAO_ADMIN_PASSWORD in the environment or repo-root .env before first start.\n' >&2
  exit 1
fi

TAOBOT_HOME="${TAOBOT_HOME:-$HOME/Taobots}"
CHATAO_URL="${CHATAO_URL:-http://127.0.0.1:8787}"
LOG_DIR="$TAOBOT_HOME/logs"
PIDS=()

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

if [[ "${SKIP_BUILD:-0}" != "1" ]]; then
  log "npm run build"
  npm run build
else
  log "skip npm run build (SKIP_BUILD=1)"
fi

mkdir -p "$LOG_DIR"
log "logs → $LOG_DIR"
seed_db="${CHATAO_DB:-$ROOT/apps/server/data/chatao.sqlite}"
mkdir -p "$(dirname "$seed_db")"
log "sqlite → $seed_db (first start creates admin from CHATAO_ADMIN_USERNAME)"

start_bg server npm run dev:server
wait_health
start_bg client npm run dev:client

cat <<EOF

[bootstrap] ready
  UI:       http://127.0.0.1:5173  (sign in as CHATAO_ADMIN_USERNAME; later users register)
  API:      $CHATAO_URL
  Bots:     none started. Create a bot in the UI, copy the token, invite it, then run an example runtime.
  Logs:     $LOG_DIR/<server|client>.log
  Machine:  Node.js 22+ and npx (this run: $(node -v)).
  Env:      $CHATAO_ENV_FILE
  Reset:    rm -f apps/server/data/chatao.sqlite   # then re-run bootstrap

Ctrl-C stops server and client.

EOF

wait
