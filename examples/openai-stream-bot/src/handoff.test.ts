/**
 * Chain handoff marker + reply rewrite.
 * Run: npm test -w @chatao/openai-stream-bot-example
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CHAIN_BOTS } from '../../../scripts/emit-chain-bot-env.ts';
import {
  parseSequentialHandoff,
  prepareSequentialReply,
  stripSequentialHandoffMarker,
} from './handoff.ts';

const roster = [
  { id: 'bot_seed_brief', kind: 'bot' as const, displayName: 'Brief' },
  { id: 'bot_seed_outline', kind: 'bot' as const, displayName: 'Outline' },
  { id: 'bot_seed_compose', kind: 'bot' as const, displayName: 'Compose' },
  { id: 'bot_seed_polish', kind: 'bot' as const, displayName: 'Polish' },
];

function peerAts(description: string): string[] {
  const found = new Set<string>();
  const re = /@(Brief|Outline|Compose|Polish)\b/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(description)) !== null) {
    if (match[1]) found.add(match[1]);
  }
  return [...found].sort();
}

describe('parseSequentialHandoff', () => {
  it('reads only the immediate next display name', () => {
    assert.deepEqual(parseSequentialHandoff('Hello\nSEQUENTIAL_NEXT: Outline\n'), {
      allowDisplayNames: ['Outline'],
    });
    assert.deepEqual(parseSequentialHandoff('SEQUENTIAL_NEXT: none'), {
      allowDisplayNames: [],
    });
    assert.equal(parseSequentialHandoff('No marker here'), null);
    assert.equal(parseSequentialHandoff(''), null);
  });

  it('strips the control line from the registered duty', () => {
    const cleaned = stripSequentialHandoffMarker(
      'Role: Brief\n\nSEQUENTIAL_NEXT: Outline\n',
    );
    assert.equal(cleaned, 'Role: Brief');
    assert.equal(parseSequentialHandoff(cleaned), null);
  });
});

describe('Chain duties', () => {
  it('each stage names only its next peer', () => {
    assert.deepEqual(peerAts(CHAIN_BOTS.brief.description), ['Outline']);
    assert.deepEqual(peerAts(CHAIN_BOTS.outline.description), ['Compose']);
    assert.deepEqual(peerAts(CHAIN_BOTS.compose.description), ['Polish']);
    assert.deepEqual(peerAts(CHAIN_BOTS.polish.description), []);
    assert.deepEqual(parseSequentialHandoff(CHAIN_BOTS.brief.description), {
      allowDisplayNames: ['Outline'],
    });
    assert.deepEqual(parseSequentialHandoff(CHAIN_BOTS.outline.description), {
      allowDisplayNames: ['Compose'],
    });
    assert.deepEqual(parseSequentialHandoff(CHAIN_BOTS.compose.description), {
      allowDisplayNames: ['Polish'],
    });
    assert.deepEqual(parseSequentialHandoff(CHAIN_BOTS.polish.description), {
      allowDisplayNames: [],
    });
    for (const bot of Object.values(CHAIN_BOTS)) {
      assert.match(bot.description, /One public message per wake/);
      assert.match(bot.description, /Do not send a second or follow-up message/);
    }
  });
});

describe('prepareSequentialReply', () => {
  it('returns one body that mentions only the next peer', () => {
    const text = [
      '<think>I should also ping @Compose and then send a second note.</think>',
      'Goal: ship the note.',
      '@Outline (id=bot_seed_outline kind=bot) outline from this.',
      '@Compose (id=bot_seed_compose kind=bot) compose from this.',
      'SEQUENTIAL_NEXT: Outline',
    ].join('\n');
    const reply = prepareSequentialReply({
      text,
      members: roster,
      allowDisplayNames: ['Outline'],
    });
    assert.equal(
      reply,
      'Goal: ship the note.\n@Outline (id=bot_seed_outline kind=bot) outline from this.',
    );
    assert.doesNotMatch(reply, /@Compose/);
    assert.doesNotMatch(reply, /SEQUENTIAL_NEXT/);
    assert.doesNotMatch(reply, /<think>/);
  });
});
