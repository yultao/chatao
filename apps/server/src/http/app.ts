import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import { config } from '../config.js';
import { buildApiRouter } from './routes.js';

export function createApp() {
  const app = express();
  app.use(
    cors({
      origin: config.corsOrigins,
      credentials: true,
    }),
  );
  // Attachment uploads are raw binary with the file's own Content-Type —
  // a .json attachment must not be consumed (or rejected) by the JSON
  // parser. That route reads the request stream itself.
  app.use(
    express.json({
      limit: '1mb',
      type: (req) =>
        !/^\/api\/rooms\/[^/]+\/attachments$/.test(req.url ?? '') &&
        /^application\/(?:[^;]+\+)?json(?:\s*;.*)?$/i.test(req.headers['content-type'] ?? ''),
    }),
  );
  app.use(cookieParser());

  app.get('/', (_req, res) => {
    res.json({
      name: 'chatao-server',
      protocol: '1.0',
      docs: '/api/health',
      websocket: '/ws',
    });
  });

  app.use('/api', buildApiRouter());

  return app;
}
