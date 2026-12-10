import type { Server as HttpServer, IncomingMessage } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { config } from '../config.js';
import { getUserForSession, userToActor } from '../repos/users.js';
import { hub } from './hub.js';
import { wireBotPendingSocket, wireHumanSocket } from './handler.js';
import { errorEnvelope } from './envelopes.js';

/**
 * Attach WebSocket server.
 *
 * Human auth: HTTP session cookie (or `?token=` / `Authorization` for smoke scripts)
 * then upgrade — no `user.connect` frame in v1.
 *
 * Bot auth: open `/ws` (or `/ws/bot`) without session; first frame must be `bot.connect`.
 */
export function attachWebSocketServer(server: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    if (url.pathname !== '/ws' && url.pathname !== '/ws/bot') {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const sessionToken = extractSessionToken(req, url);

    if (sessionToken) {
      const user = getUserForSession(sessionToken);
      if (!user) {
        ws.send(
          JSON.stringify(
            errorEnvelope('unauthorized', 'Invalid or expired session'),
          ),
        );
        ws.close(4401, 'unauthorized');
        return;
      }
      const state = hub.attach(ws, 'user', userToActor(user));
      wireHumanSocket(state);
      return;
    }

    // No human session → treat as bot pending connect.
    wireBotPendingSocket(ws);
  });

  hub.startHeartbeatWatch();
  return wss;
}

function parseCookieHeader(header: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}

function extractSessionToken(req: IncomingMessage, url: URL): string | undefined {
  const cookieHeader = req.headers.cookie;
  if (cookieHeader) {
    const cookies = parseCookieHeader(cookieHeader);
    const fromCookie = cookies[config.sessionCookie];
    if (fromCookie) return fromCookie;
  }

  const q = url.searchParams.get('token');
  if (q) return q;

  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }

  return undefined;
}
