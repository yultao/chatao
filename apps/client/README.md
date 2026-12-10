# @chatao/client

React + Vite + MUI chat UI for Chatao.

Three-pane messenger: **rooms** · **timeline** · **members**, with structured `@mention` autocomplete and light bot status chrome from the runtime event stream (`thinking` / `running` / `completed`).

Also: **My bots** (create / list / one-time token / rotate+revoke) and **Invite bot** into a room (durable membership). Live WS still needs `npm run dev:taobot` with `CHATAO_BOT_TOKEN` + `CHATAO_ROOM_ID`.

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

Register / login against `/api/auth/*`. Session token is stored for Bearer + `?token=` WebSocket auth (cookie also set by the server).

## Build

```bash
npm run build -w @chatao/client
```
