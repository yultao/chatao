# Deploy Chatao on Render

Two independent services from one repo (`github.com/yultao/chatao`, branch `main`):

| Service | Render type | Root path | Role |
| --- | --- | --- | --- |
| **chatao-server** | Web Service (Node) | monorepo root → `apps/server` | HTTP API + WebSocket + SQLite |
| **chatao-web** | Static Site | monorepo root → `apps/client` dist | React UI |

Bots (`taobots/openai-stream-bot` and the other `taobots/` examples) stay **local / third-party** — point them at the Render server URL (see [Bots (local)](#bots-local)).

Repo Blueprint: [`render.yaml`](../render.yaml). Use either **Blueprint** or **Dashboard** steps below.

---

## Option A — Blueprint (`render.yaml`)

1. Open [Render Dashboard](https://dashboard.render.com/) → **New** → **Blueprint**.
2. Connect `yultao/chatao` (or paste the GitHub URL). Branch: **`main`**.
3. Confirm Render finds `render.yaml` (services `chatao-server` + `chatao-web`).
4. Apply. Note the two public URLs, e.g.:
   - Server: `https://chatao-server-xxxx.onrender.com`
   - Web: `https://chatao-web-xxxx.onrender.com`
5. **Wire cross-service env** (Blueprint leaves these `sync: false`):
   - On **chatao-server** → Environment:
     - `CHATAO_CORS_ORIGINS` = `https://chatao-web-xxxx.onrender.com`  
       (comma-separate extra origins if needed)
   - On **chatao-web** → Environment:
     - `VITE_CHATAO_API_URL` = `https://chatao-server-xxxx.onrender.com`  
       (no trailing slash)
     - Optional: `VITE_CHATAO_WS_URL` = `wss://chatao-server-xxxx.onrender.com`  
       (omit to derive `wss://` from the API URL)
6. **Rebuild** the Static Site after setting `VITE_*` (Vite bakes them into the JS at build time).
7. Open the Static Site URL → register / login → create a room.

Health check: `GET https://<server>/api/health`.

---

## Option B — Dashboard (manual)

### 1. Web Service — API + WS

1. **New** → **Web Service** → connect `yultao/chatao`, branch **`main`**.
2. Settings:

| Field | Value |
| --- | --- |
| Name | `chatao-server` |
| Runtime | Node |
| Build command | `npm ci && npm run build -w @chatao/protocol && npm run build -w @chatao/server` |
| Start command | `npm run start -w @chatao/server` |
| Instance | Free (or Starter+ if you need a disk) |

3. Environment:

| Key | Value | Notes |
| --- | --- | --- |
| `NODE_VERSION` | `22` | Server uses `node:sqlite` (Node ≥ 22) |
| `HOST` | `0.0.0.0` | Required so Render’s proxy can reach the process |
| `PORT` | *(leave unset)* | Render injects this |
| `CHATAO_DB` | `/var/data/chatao.sqlite` | Use this path **with** a disk; otherwise any writable path is fine but ephemeral |
| `COOKIE_SECURE` | `1` | HTTPS |
| `COOKIE_SAMESITE` | `none` | Cross-site cookie (optional; see [Auth](#cors--cookies--sessions)) |
| `CHATAO_CORS_ORIGINS` | `https://<your-static>.onrender.com` | Set after the Static Site exists |
| `CHATAO_SEED` | `0` | Leave off. Public tree has no seed catalog |
| `CHATAO_ADMIN_USERNAME` | *(dashboard)* | First boot of an empty DB creates this admin |
| `CHATAO_ADMIN_PASSWORD` | *(dashboard)* | Password for that admin. Not logged |

4. Health check path: `/api/health`.
5. Deploy → copy the `.onrender.com` URL.

#### Persistent disk (SQLite)

- **Free web services cannot attach a persistent disk.** The filesystem is ephemeral: SQLite is **wiped on spin-down (≈15 min idle), restart, and redeploy**.
- For durable data: upgrade the service to **Starter (or higher)** → **Disks** → add a disk (e.g. 1 GB) mounted at `/var/data`, set `CHATAO_DB=/var/data/chatao.sqlite`, redeploy.
- Free Render Postgres exists as an alternative store, but this MVP is SQLite-only — disk on a paid web instance is the supported path.

### 2. Static Site — UI

1. **New** → **Static Site** → same repo, branch **`main`**.
2. Settings:

| Field | Value |
| --- | --- |
| Name | `chatao-web` |
| Build command | `npm ci && npm run build -w @chatao/protocol && npm run build -w @chatao/client` |
| Publish directory | `apps/client/dist` |

3. Environment (**build-time**):

| Key | Value |
| --- | --- |
| `NODE_VERSION` | `22` |
| `VITE_CHATAO_API_URL` | `https://chatao-server-xxxx.onrender.com` |
| `VITE_CHATAO_WS_URL` | `wss://chatao-server-xxxx.onrender.com` (optional) |

4. SPA rewrite (if not using Blueprint routes): Redirects/Rewrites → Rewrite `/*` → `/index.html`.
5. Deploy. Update server `CHATAO_CORS_ORIGINS` to this site’s URL, then restart/redeploy the server if needed.

---

## Root build (workspaces)

Both services build from the **repo root** (npm workspaces):

```text
npm ci
npm run build -w @chatao/protocol   # required by server + client
npm run build -w @chatao/server     # or @chatao/client
```

`@chatao/sdk` is **not** required for server/client deploy builds. Node **22** is required for the server (`node:sqlite`).

---

## Client → server URLs

Local Vite proxies `/api` and `/ws`. That **does not** exist on a Static Site CDN.

Production client reads:

- `VITE_CHATAO_API_URL` — absolute HTTP origin for `fetch` (Bearer + credentials)
- `VITE_CHATAO_WS_URL` — absolute `wss://` origin (optional; derived from API URL)

Implemented in `apps/client/src/config.ts`. Rebuild the Static Site whenever these change.

---

## CORS + cookies + sessions

Cross-origin layout: Static Site origin ≠ API origin.

| Mechanism | Render behavior |
| --- | --- |
| **Bearer `sessionToken`** | Client stores token in `localStorage` and sends `Authorization: Bearer …` on HTTP; WS uses `?token=`. **This is the Render-safe primary path.** |
| **httpOnly cookie** | Server still sets `chatao_session`. With `COOKIE_SAMESITE=none` + `COOKIE_SECURE=1`, cross-site cookies can work if the browser allows them. Prefer Bearer; do not rely on cookies alone. |
| **CORS** | Set `CHATAO_CORS_ORIGINS` to the Static Site origin(s). Unset → reflect request `Origin` (ok for local; lock down in prod). `credentials: true` is enabled. |

---

## Free-tier limits (summary)

- Static sites: free CDN publish; build minutes / bandwidth count against workspace quotas.
- Free web service: spins down after ~15 minutes idle; cold start ~1 minute; **no persistent disk**; local SQLite lost on spin-down/redeploy.
- 750 Free instance hours / month / workspace (spun-down time does not count).

---

## Bots (local)

Do **not** deploy bot processes as Render services for MVP. Run them locally (or anywhere) against the hosted API. Glass, Chain, Collect, Check, and Baotao are processes of `taobots/openai-stream-bot`. Baotao does not use the shared `OPENAI_*` block: set `BAOTAO_OPENAI_MODEL`, `BAOTAO_OPENAI_BASE_URL`, and `BAOTAO_OPENAI_API_KEY`, and pass those three to that process as `OPENAI_MODEL`, `OPENAI_BASE_URL`, and `OPENAI_API_KEY`.

```bash
export CHATAO_URL='https://chatao-server-xxxx.onrender.com'
export CHATAO_WS_URL='wss://chatao-server-xxxx.onrender.com/ws'
export CHATAO_BOT_TOKEN='chtb_…'   # from UI → Bots (shown once)
# CHATAO_ROOM_ID is optional — bot auto-joins durable invite memberships

npm start -w @chatao/openai-stream-bot-example
```

Create the bot + invite it into the room from the deployed web UI first. On start the bot calls `GET /api/bots/me/rooms` and `room.join`s each membership (no `CHATAO_ROOM_ID` required). Cold starts: wait for the Free web service to wake before the bot connects.

---

## Smoke checklist

1. `curl -sS https://<server>/api/health` → ok
2. Open Static Site → register → create room → send a message (HTTP path)
3. Confirm WS status goes open (realtime) after cold start
4. Create bot + invite into room → run an openai-stream process with token only (`CHATAO_WS_URL`) → @mention it → stop → restart without `CHATAO_ROOM_ID` → @mention again
