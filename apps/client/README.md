# @chatao/client

React + Vite + MUI chat UI for Chatao.

Three-pane messenger: **rooms** · **timeline** · **members**, with structured `@mention` autocomplete and light bot status chrome from the runtime event stream (`thinking` / `running` / `completed`).

Also: **My bots** (create / list / one-time token / rotate+revoke) and **Invite bot** into a room (durable membership). Local seed provides `admin` (`1234`), rooms `English` (`room_seed_english`, open auto-act), `Dev Team` (`room_seed_dev_team`, mention_only + continuity), and `Doc Analysis` (`room_seed_doc_analysis`, mention_only + continuity), and nine bot token stubs (profile via bot process register) — see root README. Live WS: `npm run dev:taobot` with `CHATAO_BOT_TOKEN` (auto-joins invited rooms; `CHATAO_ROOM_ID` optional).

## Run locally

From the monorepo root (server must be up):

```bash
npm install
npm run build -w @chatao/protocol
npm run dev:server          # terminal 1 — http://127.0.0.1:8787
npm run dev:client          # terminal 2 — http://127.0.0.1:5173
```

Vite proxies `/api` and `/ws` to the server (`CHATAO_SERVER_URL` overrides the default `http://127.0.0.1:8787`).

Optional: start Echo in a third terminal after creating a bot token + room (see `apps/taobot`).

## Auth

Register / login against `/api/auth/*`. Session token is stored for Bearer + `?token=` WebSocket auth (cookie also set by the server). Bearer is the production/cross-origin path (Render Static Site → API).

## Production env (Static Site)

| Variable | Required | Purpose |
| --- | --- | --- |
| `VITE_CHATAO_API_URL` | yes (hosted) | Absolute API origin, e.g. `https://chatao-server.onrender.com` |
| `VITE_CHATAO_WS_URL` | no | Absolute WS origin, e.g. `wss://chatao-server.onrender.com` (derived from API URL if unset) |

Baked in at `vite build` time. See [`docs/deploy-render.md`](../../docs/deploy-render.md).

## Build

```bash
npm run build -w @chatao/client
```
