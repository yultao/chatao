import { createServer } from 'node:http';
import { config } from './config.js';
import { closeDb, initDb } from './db/index.js';
import { createApp } from './http/app.js';
import { sweepOrphanAttachments } from './repos/attachments.js';
import { seedLocalDev } from './seed/local-dev.js';
import { ensureBootstrapAdmin } from './bootstrap-admin.js';
import { hub } from './ws/hub.js';
import { attachWebSocketServer } from './ws/server.js';

initDb();
// Before serving: drop never-sent uploads, row-less files, file-less rows.
const swept = sweepOrphanAttachments();
if (swept.removedRows || swept.removedFiles) {
  console.log(
    `[chatao-server] attachment sweep: removed ${swept.removedRows} row(s), ${swept.removedFiles} file(s)`,
  );
}
seedLocalDev();
ensureBootstrapAdmin();

const app = createApp();
const server = createServer(app);
attachWebSocketServer(server);

server.listen(config.port, config.host, () => {
  console.log(
    `[chatao-server] listening on http://${config.host}:${config.port}  ws://…/ws  db=${config.dbPath}`,
  );
});

function shutdown(signal: string) {
  console.log(`[chatao-server] ${signal}, shutting down`);
  hub.stopHeartbeatWatch();
  server.close(() => {
    closeDb();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
