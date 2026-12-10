/**
 * Taobot entrypoint — run Echo (or a thin host) against a Chatao server.
 *
 *   CHATAO_BOT_TOKEN=chtb_… CHATAO_ROOM_ID=room_… npm run start -w @chatao/taobot
 *
 * Optional: ECHO_TEXT_MENTION=1 for Phase 2 text `@Name` fallback.
 */
import { loadConfig } from './config.js';
import { TaobotClient } from './client.js';
import { attachEchoBot } from './echo.js';

async function main(): Promise<void> {
  const config = loadConfig();
  if (config.roomIds.length === 0) {
    console.warn(
      '[taobot] Warning: no CHATAO_ROOM_ID set — bot will connect/register but not join a room until joinRoom() is called',
    );
  }

  const client = new TaobotClient(config);
  attachEchoBot(client, { textMentionFallback: config.echoTextMention });

  client.start();
  const connected = await client.waitUntilConnected();
  console.log(
    `[taobot] Echo online as ${config.botName} (${connected.botId}) rooms=${[...config.roomIds].join(',') || '(none)'}`,
  );

  const shutdown = () => {
    console.log('[taobot] Shutting down…');
    client.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[taobot] Fatal:', err);
  process.exit(1);
});
