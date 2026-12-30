# @chatao/client

React + Vite + MUI chat UI for Chatao.

Three-pane messenger: **rooms** · **timeline** · **members**, with structured `@mention` autocomplete and light bot status chrome from the runtime event stream (`thinking` / `running` / `completed`).

## Run locally

From the monorepo root (server must be up):

```bash
npm install
npm run build -w @chatao/protocol
npm run dev:server          # terminal 1 — http://127.0.0.1:8787
npm run dev:client          # terminal 2 — http://127.0.0.1:5173
```

Vite proxies `/api` and `/ws` to the server. Dev configuration is explicit, with no defaults: `CHATAO_SERVER_URL` (proxy target), `CHATAO_CLIENT_HOST`, and `CHATAO_CLIENT_PORT` must be set — `npm run bootstrap:local` sets them; running `npm run dev:client` directly requires them in your shell.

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

## Progressive Web App

Production builds register a service worker (`vite-plugin-pwa`) that:

- Precaches the SPA shell (JS/CSS/HTML/icons) for offline load of the UI
- Uses **NetworkOnly** for `/api/*` so auth/session responses are never stale
- Does not intercept WebSockets (`/ws`)

Manifest theme/background colors match `src/theme.ts` (`#0f766e` / `#dfe7ee`).

### Install / verify

1. Build and serve over **HTTPS** (or `localhost`):

   ```bash
   npm run build -w @chatao/client
   npm run preview -w @chatao/client
   ```

2. Open the preview URL in Chromium (or Edge). DevTools → **Application** → **Manifest** should list name, icons, and theme color; **Service Workers** should show an activated worker.

3. Install: browser install icon in the address bar, or **Application** → **Manifest** → **Install**. On iOS Safari: Share → **Add to Home Screen**.

4. Spot-check: with the SW active, login still works, room list loads from the network, and the WebSocket stays connected (Network tab → WS). Offline, the shell may load but API/WS will fail until back online.
