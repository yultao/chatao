#!/usr/bin/env bash
# Provision the personal desk through the Chatao HTTP API, then start
# the desk bot processes. Does not start the server or client — run
# public chatao `scripts/start-all.sh` first.
#
#   bash scripts/start-desk.sh
# Unset CHATAO_USERNAME / CHATAO_PASSWORD use CHATAO_ADMIN_* when set,
# otherwise local default admin / 1234.
#
# CHATAO_ROOT  chatao checkout with openai-stream-bot and claude-code-bot
#              (default: two levels above this folder when it still lives
#              at export/private-desk inside chatao)
set -euo pipefail

DESK="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CHATAO_ROOT="${CHATAO_ROOT:-$(cd "$DESK/../.." && pwd)}"
CHATAO_URL="${CHATAO_URL:-http://127.0.0.1:8787}"
CHATAO_WS_URL="${CHATAO_WS_URL:-ws://127.0.0.1:8787/ws}"
TAOBOT_HOME="${TAOBOT_HOME:-$HOME/Taobots}"
STATE="${CHATAO_DESK_STATE:-$DESK/desk-state.json}"
LOG_DIR="$TAOBOT_HOME/logs"
PIDS=()

if [[ ! -f "$CHATAO_ROOT/package.json" ]]; then
  printf 'start-desk: CHATAO_ROOT=%s is not a chatao checkout\n' "$CHATAO_ROOT" >&2
  exit 1
fi
if [[ -z "${CHATAO_USERNAME:-}" ]]; then
  CHATAO_USERNAME="${CHATAO_ADMIN_USERNAME:-admin}"
fi
if [[ -z "${CHATAO_PASSWORD:-}" ]]; then
  CHATAO_PASSWORD="${CHATAO_ADMIN_PASSWORD:-1234}"
fi
export CHATAO_USERNAME CHATAO_PASSWORD

if ! curl -sf "$CHATAO_URL/api/health" >/dev/null; then
  printf 'start-desk: server is not healthy at %s — start chatao first\n' "$CHATAO_URL" >&2
  exit 1
fi

if [[ ! -f "$STATE" || "${CHATAO_DESK_REPROVISION:-0}" == "1" ]]; then
  CHATAO_URL="$CHATAO_URL" CHATAO_DESK_STATE="$STATE" node "$DESK/scripts/provision.mjs"
fi

cleanup() {
  local code=$?
  trap - EXIT INT TERM
  for pid in "${PIDS[@]:-}"; do
    kill "$pid" 2>/dev/null || true
  done
  sleep 0.3
  for pid in "${PIDS[@]:-}"; do
    kill -9 "$pid" 2>/dev/null || true
  done
  exit "$code"
}
trap cleanup EXIT INT TERM

start_bg() {
  local name="$1"
  shift
  mkdir -p "$LOG_DIR"
  (
    cd "$CHATAO_ROOT"
    "$@" >"$LOG_DIR/${name}.log" 2>&1
  ) &
  PIDS+=("$!")
}

write_mcp() {
  local slug="$1" workdir="$2"
  mkdir -p "$workdir"
  npx --no-install tsx "$CHATAO_ROOT/taobots/claude-code-bot/scripts/write-mcp-config.ts" "$slug" "$workdir" >/dev/null
}

READER_ID="$(
  STATE="$STATE" node --input-type=module -e \
    'import { readFileSync } from "node:fs";
     const state = JSON.parse(readFileSync(process.env.STATE, "utf8"));
     process.stdout.write(state.readerId || "");'
)"

while IFS=$'\t' read -r kind token room slug; do
  case "$kind" in
    openai)
      start_bg "taobot_${slug}" \
        env CHATAO_BOT_TOKEN="$token" CHATAO_ROOM_ID="$room" \
        CHATAO_URL="$CHATAO_URL" CHATAO_WS_URL="$CHATAO_WS_URL" \
        npm start -w @chatao/openai-stream-bot-example
      ;;
    baotao)
      start_bg "taobot_${slug}" \
        env -u OPENAI_BASE_URL -u OPENAI_MODEL -u OPENAI_API_KEY \
        CHATAO_BOT_TOKEN="$token" CHATAO_ROOM_ID="$room" \
        CHATAO_URL="$CHATAO_URL" CHATAO_WS_URL="$CHATAO_WS_URL" \
        OPENAI_BASE_URL="${BAOTAO_OPENAI_BASE_URL:-http://127.0.0.1:8325/v1}" \
        OPENAI_MODEL="${BAOTAO_OPENAI_MODEL:-projects}" \
        OPENAI_API_KEY="${BAOTAO_OPENAI_API_KEY:-ollama}" \
        npm start -w @chatao/openai-stream-bot-example
      ;;
    claude)
      workdir="$TAOBOT_HOME/taobot_${slug}"
      write_mcp "$slug" "$workdir"
      start_bg "taobot_${slug}" \
        env CHATAO_BOT_TOKEN="$token" CHATAO_ROOM_ID="$room" \
        CHATAO_URL="$CHATAO_URL" CHATAO_WS_URL="$CHATAO_WS_URL" \
        CHATAO_WORKDIR="$workdir" CLAUDE_WORKDIR="$workdir" CLAUDE_STREAM=1 \
        CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS="${CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS:-1}" \
        npx tsx "$CHATAO_ROOT/taobots/claude-code-bot/src/index.ts"
      ;;
    curatao)
      workdir="$TAOBOT_HOME/taobot_curatao"
      write_mcp "$slug" "$workdir"
      start_bg "taobot_curatao" \
        env CHATAO_BOT_TOKEN="$token" CHATAO_ROOM_ID="$room" \
        CHATAO_URL="$CHATAO_URL" CHATAO_WS_URL="$CHATAO_WS_URL" \
        CHATAO_WORKDIR="$workdir" CLAUDE_WORKDIR="$workdir" CLAUDE_STREAM=1 \
        CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS="${CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS:-1}" \
        npx tsx "$DESK/taobots/curatao-bot/src/index.ts"
      ;;
    watcher)
      workdir="$TAOBOT_HOME/taobot_watcher"
      mkdir -p "$workdir"
      start_bg "taobot_watcher" \
        env CHATAO_BOT_TOKEN="$token" CHATAO_ROOM_ID="$room" \
        CHATAO_URL="$CHATAO_URL" CHATAO_WS_URL="$CHATAO_WS_URL" \
        CHATAO_WORKDIR="$workdir" CHATAO_READER_ID="$READER_ID" \
        npx tsx "$DESK/taobots/watcher-bot/src/index.ts"
      ;;
    *)
      printf 'start-desk: unknown launch kind %s\n' "$kind" >&2
      exit 1
      ;;
  esac
done < <(
  STATE="$STATE" DESK="$DESK" node --input-type=module -e '
    import { readFileSync } from "node:fs";
    import path from "node:path";
    const state = JSON.parse(readFileSync(process.env.STATE, "utf8"));
    const launch = JSON.parse(readFileSync(path.join(process.env.DESK, "scripts/launch.json"), "utf8"));
    const kinds = ["openai", "baotao", "claude", "curatao", "watcher"];
    for (const kind of kinds) {
      for (const key of launch[kind]) {
        const bot = state.bots[key];
        const room = state.rooms[launch.roomForBot[key]];
        if (!bot || !room) {
          console.error("missing state for " + key);
          process.exit(1);
        }
        const slug = launch.claudeSlug[key] || key;
        process.stdout.write([kind, bot.token, room.id, slug].join("\t") + "\n");
      }
    }
  '
)

printf 'start-desk: launching bots from %s\n' "$STATE"
wait
