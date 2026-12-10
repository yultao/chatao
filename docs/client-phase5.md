# Phase 5 — Web UI

React + Vite + MUI messenger against the live Chatao server.

## Layout

| Pane | Role |
| --- | --- |
| Left | Room list, create room, sign out |
| Center | Message timeline + composer |
| Right | Members (humans + bots), presence, bot status chrome |

## Wired surfaces

- Auth: register / login / logout / me
- Rooms: list, create, join (by select or room id), detail + members
- Bots: My bots panel — create, list owned bots, show one-time token, list/create/revoke tokens
- Invite bot: `POST /api/rooms/:roomId/bots` from Members → durable membership (taobot still needs token + room id for live WS)
- Messages: history + send (HTTP) with structured `MessageMention[]`
- WebSocket: `room.join`, `message.new`, `event.new`, `presence.changed`, heartbeat
- Mentions: `@` autocomplete from room members; ranges attached on send
- Bot chrome: Thinking / Running / Completed from `event.new` (not durable history)

## Run

```bash
npm run build -w @chatao/protocol
npm run dev:server
npm run dev:client
```

Open `http://127.0.0.1:5173`. Vite proxies `/api` and `/ws` to `:8787`.
