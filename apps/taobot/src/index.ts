/**
 * Taobot entrypoint — run Echo / Relay / Agentao / Claude Code against a Chatao server.
 *
 *   CHATAO_BOT_TOKEN=chtb_… CHATAO_ROOM_ID=room_… npm run start -w @chatao/taobot
 *   CHATAO_BOT_ROLE=relay|agentao|claude …
 *
 * Optional: ECHO_TEXT_MENTION=1 for Phase 2 text `@Name` fallback (Echo only).
 */
import { loadConfig, roleToRuntimeId } from './config.js';
import { TaobotClient } from './client.js';
import { attachEchoBot } from './echo.js';
import { attachRelayBot } from './relay.js';
import { attachRuntime } from './runtime-host.js';
import { createRuntime } from './runtimes/index.js';

async function main(): Promise<void> {
  const config = loadConfig();
  if (config.roomIds.length === 0) {
    console.warn(
      '[taobot] Warning: no CHATAO_ROOM_ID set — bot will connect/register but not join a room until joinRoom() is called',
    );
  }

  const client = new TaobotClient(config);
  const runtimeId = roleToRuntimeId(config.role);

  if (config.role === 'relay') {
    attachRelayBot(client, {
      ...(config.peerBotId ? { echoBotId: config.peerBotId } : {}),
      echoBotName: config.peerBotName,
    });
  } else if (runtimeId === 'echo') {
    attachEchoBot(client, { textMentionFallback: config.echoTextMention });
  } else if (runtimeId) {
    const runtime = createRuntime(runtimeId);
    console.log(
      `[taobot] runtime=${runtime.id} available=${runtime.available}` +
        (runtime.unavailableReason ? ` (${runtime.unavailableReason})` : ''),
    );
    attachRuntime(client, { runtime });
  } else {
    throw new Error(`Unsupported role: ${config.role}`);
  }

  client.start();
  const connected = await client.waitUntilConnected();
  console.log(
    `[taobot] ${config.role} online as ${config.botName} (${connected.botId}) rooms=${[...config.roomIds].join(',') || '(none)'}`,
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
