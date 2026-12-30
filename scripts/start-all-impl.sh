#!/usr/bin/env bash
# Local bootstrap: one command from a fresh clone.
# Creates repo-root .env from .env.example when it is missing, npm install,
# build, then starts server + client. Does not start bots.
# This script is the configuration layer: every value the server and
# client need is set explicitly below (shell/.env values win). The code
# has no defaults and fails fast naming anything missing. First start
# (empty DB) creates the admin from CHATAO_ADMIN_USERNAME and
# CHATAO_ADMIN_PASSWORD, set explicitly in the configuration block
# below (admin / 1234 for local dev; shell/.env values win).
# Later accounts use Register in the UI.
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
# Env overrides (values this script sets when unset are in the
# "Explicit local configuration" block below):
#   CHATAO_ENV_FILE — env file to load (this script: $ROOT/.env)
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
  log "no env file at $CHATAO_ENV_FILE"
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

# --- Explicit local configuration -------------------------------------
# Every value below is set here, in the open. A value already set in
# the shell or .env wins. Server/client code has no defaults: anything
# not set here or there is a startup error naming the variable.
HOST="${HOST:-0.0.0.0}"
PORT="${PORT:-8787}"
CHATAO_DB="${CHATAO_DB:-$ROOT/apps/server/data/chatao.sqlite}"
CHATAO_EXPORT_DIR="${CHATAO_EXPORT_DIR:-$HOME/.chatao/exports}"
CHATAO_ATTACHMENTS_DIR="${CHATAO_ATTACHMENTS_DIR:-$ROOT/apps/server/data/attachments}"
CHATAO_SEED="${CHATAO_SEED:-0}"
COOKIE_SECURE="${COOKIE_SECURE:-0}"
COOKIE_SAMESITE="${COOKIE_SAMESITE:-lax}"
CHATAO_CORS_ORIGINS="${CHATAO_CORS_ORIGINS:-*}"
CHATAO_URL="${CHATAO_URL:-http://127.0.0.1:8787}"
CHATAO_SERVER_URL="${CHATAO_SERVER_URL:-$CHATAO_URL}"
CHATAO_CLIENT_HOST="${CHATAO_CLIENT_HOST:-127.0.0.1}"
CHATAO_CLIENT_PORT="${CHATAO_CLIENT_PORT:-5173}"
CHATAO_ADMIN_USERNAME="${CHATAO_ADMIN_USERNAME:-admin}"
CHATAO_ADMIN_PASSWORD="${CHATAO_ADMIN_PASSWORD:-1234}"
LOG_DIR="${CHATAO_LOG_DIR:-$HOME/.chatao/logs}"
export HOST PORT CHATAO_DB CHATAO_EXPORT_DIR CHATAO_ATTACHMENTS_DIR \
  CHATAO_SEED COOKIE_SECURE COOKIE_SAMESITE CHATAO_CORS_ORIGINS \
  CHATAO_URL CHATAO_SERVER_URL CHATAO_CLIENT_HOST CHATAO_CLIENT_PORT \
  CHATAO_ADMIN_USERNAME CHATAO_ADMIN_PASSWORD

# First start on an empty DB needs admin credentials; the block above
# sets them, so this only fires if they were explicitly emptied.
if [[ ! -f "$CHATAO_DB" && ( -z "${CHATAO_ADMIN_USERNAME:-}" || -z "${CHATAO_ADMIN_PASSWORD:-}" ) ]]; then
  printf '[bootstrap] no database yet at %s -- it will be created automatically on first start; you do not need to create it.\n' "$CHATAO_DB" >&2
  printf '[bootstrap] But CHATAO_ADMIN_USERNAME / CHATAO_ADMIN_PASSWORD are not set: they are required to create the first admin account in the new database. Set both in %s (see .env.example). There is no default admin account.\n' "$CHATAO_ENV_FILE" >&2
  exit 1
fi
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
mkdir -p "$(dirname "$CHATAO_DB")"
log "sqlite → $CHATAO_DB"

start_bg server npm run dev:server
wait_health
start_bg client npm run dev:client

cat <<EOF

[bootstrap] ready
  UI:       http://$CHATAO_CLIENT_HOST:$CHATAO_CLIENT_PORT  (sign in as CHATAO_ADMIN_USERNAME; later users register)
  API:      $CHATAO_URL
  Bots:     none started. Create a bot in the UI, copy the token, invite it, then run an example runtime.
  Logs:     $LOG_DIR/<server|client>.log
  Machine:  Node.js 22+ and npx (this run: $(node -v)).
  Env:      $CHATAO_ENV_FILE
  Reset:    rm -f apps/server/data/chatao.sqlite   # then re-run bootstrap

Ctrl-C stops server and client.

EOF

wait
