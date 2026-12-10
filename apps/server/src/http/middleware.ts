import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';
import { getUserForSession, type UserRow } from '../repos/users.js';

export type AuthedRequest = Request & { user?: UserRow };

export function requireUser(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = readSessionToken(req);
  if (!token) {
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

export function optionalUser(req: AuthedRequest, _res: Response, next: NextFunction): void {
  const token = readSessionToken(req);
  if (token) {
    const user = getUserForSession(token);
    if (user) req.user = user;
  }
  next();
}

export function readSessionToken(req: Request): string | undefined {
  const cookie = req.cookies?.[config.sessionCookie];
  if (typeof cookie === 'string' && cookie.length > 0) return cookie;

  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return undefined;
}

export function setSessionCookie(res: Response, token: string): void {
  res.cookie(config.sessionCookie, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    maxAge: config.sessionTtlMs,
    path: '/',
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(config.sessionCookie, { path: '/' });
}
