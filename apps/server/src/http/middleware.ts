import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';
import { authenticateBotToken, type BotRow } from '../repos/bots.js';
import { getUserForSession, type UserRow } from '../repos/users.js';

export type AuthedRequest = Request & { user?: UserRow; bot?: BotRow };

export function requireUser(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = readSessionToken(req);
  if (!token) {
    res.status(401).json({ error: 'unauthorized', message: 'Login required' });
    return;
  }
  // Bot tokens must not authenticate as users.
  if (token.startsWith('chtb_')) {
    res.status(401).json({ error: 'unauthorized', message: 'Login required' });
    return;
  }
  const user = getUserForSession(token);
  if (!user) {
    res.status(401).json({ error: 'unauthorized', message: 'Invalid or expired session' });
    return;
  }
  req.user = user;
  next();
}

/** Authenticate with a bot token (`chtb_…`) via Authorization: Bearer. */
export function requireBot(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = readBearerToken(req);
  if (!token || !token.startsWith('chtb_')) {
    res.status(401).json({ error: 'unauthorized', message: 'Bot token required' });
    return;
  }
  const bot = authenticateBotToken(token);
  if (!bot) {
    res.status(401).json({ error: 'unauthorized', message: 'Invalid bot token' });
    return;
  }
  req.bot = bot;
  next();
}

/**
 * Authenticate as a human session OR a bot token, whichever was presented.
 * A `chtb_…` Bearer token authenticates the bot (`req.bot`); anything else
 * falls through to the human session check (`req.user`). Used by endpoints
 * both humans and bots call (attachment upload and download).
 */
export function requireUserOrBot(req: AuthedRequest, res: Response, next: NextFunction): void {
  const bearer = readBearerToken(req);
  if (bearer?.startsWith('chtb_')) {
    requireBot(req, res, next);
    return;
  }
  requireUser(req, res, next);
}

export function optionalUser(req: AuthedRequest, _res: Response, next: NextFunction): void {
  const token = readSessionToken(req);
  if (token) {
    const user = getUserForSession(token);
    if (user) req.user = user;
  }
  next();
}

export function readBearerToken(req: Request): string | undefined {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return undefined;
}

export function readSessionToken(req: Request): string | undefined {
  const cookie = req.cookies?.[config.sessionCookie];
  if (typeof cookie === 'string' && cookie.length > 0) return cookie;
  return readBearerToken(req);
}

export function setSessionCookie(res: Response, token: string): void {
  // SameSite=None requires Secure. Cross-site Static Site → API cookies need both;
  // the web client primarily uses Authorization: Bearer + WS ?token= (Render-safe).
  const sameSite = config.cookieSameSite;
  const secure = sameSite === 'none' ? true : config.cookieSecure;
  res.cookie(config.sessionCookie, token, {
    httpOnly: true,
    sameSite,
    secure,
    maxAge: config.sessionTtlMs,
    path: '/',
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(config.sessionCookie, { path: '/' });
}
