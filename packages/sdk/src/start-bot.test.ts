/**
 * startBot gate, duty text, and silence. Run: npm test -w @chatao/sdk
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { MessageNewPayload } from '@chatao/protocol';
import { wsUrlFromHttpUrl } from './http.js';
import {
  botShouldAct,
  dutyTextForModel,
  normalizeBotReply,
  publicReplyText,
  startBot,
} from './start-bot.js';

function payload(
  overrides: Partial<MessageNewPayload['message']> & {
    collaborationDepth?: number;
    roomAutoActPolicy?: MessageNewPayload['roomAutoActPolicy'];
    autoActContext?: MessageNewPayload['autoActContext'];
  } = {},
): MessageNewPayload {
  const {
    collaborationDepth,
    roomAutoActPolicy,
    autoActContext,
    ...message
  } = overrides;
  return {
    message: {
      id: 'm1',
      roomId: 'room_1',
      sender: { id: 'user_1', kind: 'user', displayName: 'Admin' },
      text: 'hello',
      attachments: [],
      createdAt: '2026-12-22T18:00:00.000Z',
      ...message,
    },
    ...(collaborationDepth !== undefined ? { collaborationDepth } : {}),
    ...(roomAutoActPolicy ? { roomAutoActPolicy } : {}),
    ...(autoActContext ? { autoActContext } : {}),
  };
}

describe('botShouldAct', () => {
  it('wakes a mention bot only when structured mentions include it', () => {
    const mentioned = payload({
      text: 'Hey @Helper (id=bot_1 kind=bot)',
      mentions: [
        {
          id: 'bot_1',
          kind: 'bot',
          displayName: 'Helper',
          range: { start: 4, end: 11 },
        },
      ],
    });
    assert.equal(
      botShouldAct(
        { botId: 'bot_1', autoAct: 'mention', roomPolicy: 'decide' },
        mentioned,
      ),
      true,
    );
    assert.equal(
      botShouldAct(
        { botId: 'bot_1', autoAct: 'mention', roomPolicy: 'decide' },
        payload(),
      ),
      false,
    );
  });

  it('honours a room always override', () => {
    assert.equal(
      botShouldAct(
        { botId: 'bot_1', autoAct: 'mention', roomPolicy: 'always' },
        payload({ roomAutoActPolicy: 'always' }),
      ),
      true,
    );
  });

  it('does not wake a bot on its own message', () => {
    assert.equal(
      botShouldAct(
        { botId: 'bot_1', autoAct: 'always', roomPolicy: 'always' },
        payload({
          sender: { id: 'bot_1', kind: 'bot', displayName: 'Helper' },
          roomAutoActPolicy: 'always',
        }),
      ),
      false,
    );
  });

  it('keeps a human follow-up on the active bot', () => {
    assert.equal(
      botShouldAct(
        { botId: 'bot_1', autoAct: 'mention', roomPolicy: 'decide' },
        payload({ autoActContext: { activeBotId: 'bot_1' } }),
      ),
      true,
    );
  });
});

describe('duty and silence', () => {
  it('uses written duty, then the server duty', () => {
    assert.equal(dutyTextForModel('  File the notes.  ', 'Server duty'), 'File the notes.');
    assert.equal(dutyTextForModel('', 'Server duty'), 'Server duty');
    assert.equal(dutyTextForModel(undefined, ''), 'No standing duty is set on the server.');
  });

  it('treats empty model or duty output as silence', () => {
    assert.equal(publicReplyText('  hi  '), 'hi');
    assert.equal(publicReplyText('   '), '');
    assert.equal(publicReplyText(undefined), '');
  });

  it('normalizes string and attachment replies; attachments alone still post', () => {
    assert.deepEqual(normalizeBotReply('  hi  '), { text: 'hi', attachmentIds: [] });
    assert.equal(normalizeBotReply('   '), null);
    assert.equal(normalizeBotReply(undefined), null);
    assert.deepEqual(normalizeBotReply({ text: 'see file', attachmentIds: ['att_1'] }), {
      text: 'see file',
      attachmentIds: ['att_1'],
    });
    assert.deepEqual(normalizeBotReply({ text: '', attachmentIds: ['att_1'] }), {
      text: '',
      attachmentIds: ['att_1'],
    });
    assert.equal(normalizeBotReply({ text: ' ', attachmentIds: [] }), null);
  });
});

describe('CHATAO_URL', () => {
  it('derives the WebSocket URL from the HTTP origin', () => {
    assert.equal(
      wsUrlFromHttpUrl('http://127.0.0.1:8787'),
      'ws://127.0.0.1:8787/ws',
    );
    assert.equal(
      wsUrlFromHttpUrl('https://chatao-server.example/'),
      'wss://chatao-server.example/ws',
    );
  });
});

describe('startBot', () => {
  it('requires a token and a reply method', async () => {
    const previous = process.env.CHATAO_BOT_TOKEN;
    delete process.env.CHATAO_BOT_TOKEN;
    try {
      await assert.rejects(
        () => startBot({ reply: async () => 'hi' }),
        /CHATAO_BOT_TOKEN is required/,
      );
      await assert.rejects(
        () =>
          startBot({
            token: 'chtb_test',
            reply: undefined as unknown as () => string,
          }),
        /reply method/,
      );
      await assert.rejects(
        () =>
          startBot({
            token: 'chtb_test',
            duty: (() => 'no') as unknown as string,
            reply: async () => 'hi',
          }),
        /duty must be a string/,
      );
      // No url option and no CHATAO_URL: fail fast, no default endpoint.
      const previousUrl = process.env.CHATAO_URL;
      delete process.env.CHATAO_URL;
      try {
        await assert.rejects(
          () => startBot({ token: 'chtb_test', reply: async () => 'hi' }),
          /CHATAO_URL is required/,
        );
      } finally {
        if (previousUrl !== undefined) process.env.CHATAO_URL = previousUrl;
      }
    } finally {
      if (previous !== undefined) process.env.CHATAO_BOT_TOKEN = previous;
    }
  });
});
