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
  app.use(express.json({ limit: '1mb' }));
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
