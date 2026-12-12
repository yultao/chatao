/**
 * Roster prompt formatting. Default output stays the fan-out wording;
 * sequential rooms opt into a slimmer roster.
 * Run: npm test -w @chatao/sdk
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatRoomRosterForPrompt } from './collaboration.js';
import type { ActorRef } from '@chatao/protocol';

const outline: ActorRef = {
  id: 'bot_seed_outline',
  kind: 'bot',
  displayName: 'Outline',
  role: 'planner',
  description: 'Turn the brief into an outline.\nHand off to @Compose.',
  capabilities: ['openai', 'stream'],
};

describe('formatRoomRosterForPrompt', () => {
  it('keeps description bodies and the fan-out header by default', () => {
    assert.equal(
      formatRoomRosterForPrompt([outline]),
      [
        'Room roster (peers you may @mention — copy the full `@Name (id=… kind=…)` token; bare @Name is not valid peer addressing):',
        '- @Outline (id=bot_seed_outline kind=bot) role=planner description=Turn the brief into an outline.\nHand off to @Compose. capabilities=[openai, stream]',
      ].join('\n'),
    );
  });

  it('can omit description bodies so later-stage @tokens are not inlined', () => {
    const slim = formatRoomRosterForPrompt([outline], {
      includeDescriptions: false,
      preamble: 'Roster:',
    });
    assert.equal(
      slim,
      'Roster:\n- @Outline (id=bot_seed_outline kind=bot) role=planner capabilities=[openai, stream]',
    );
    assert.doesNotMatch(slim, /description=/);
    assert.doesNotMatch(slim, /@Compose/);
  });
});
