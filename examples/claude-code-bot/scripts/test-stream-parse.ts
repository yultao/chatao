/**
 * Offline asserts for stream-json thinking / text delta parsing.
 * Run: npx tsx examples/claude-code-bot/scripts/test-stream-parse.ts
 */
import {
  applyStreamJsonLine,
  buildClaudeArgs,
  extractAssistantTextFromBlocks,
  extractThinkingFromBlocks,
} from '../src/cli.js';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

const state = { text: '', thinking: '' };

const thinkingLine = JSON.stringify({
  type: 'stream_event',
  event: {
    type: 'content_block_delta',
    index: 0,
    delta: { type: 'thinking_delta', thinking: 'Let me reason' },
  },
});
const thinkingDeltas = applyStreamJsonLine(state, thinkingLine);
assert(thinkingDeltas.length === 1, 'expected thinking delta');
assert(thinkingDeltas[0]!.channel === 'thinking', 'channel thinking');
assert(thinkingDeltas[0]!.thinking === 'Let me reason', 'thinking accum');
assert(thinkingDeltas[0]!.text === '', 'text untouched');

const textLine = JSON.stringify({
  type: 'stream_event',
  event: {
    type: 'content_block_delta',
    index: 1,
    delta: { type: 'text_delta', text: 'Hello' },
  },
});
const textDeltas = applyStreamJsonLine(state, textLine);
assert(textDeltas[0]!.channel === 'text', 'channel text');
assert(textDeltas[0]!.text === 'Hello', 'text accum');
assert(textDeltas[0]!.thinking === 'Let me reason', 'thinking preserved');

const assistantLine = JSON.stringify({
  type: 'assistant',
  message: {
    content: [
      { type: 'thinking', thinking: 'Let me reason more' },
      { type: 'text', text: 'Hello world' },
    ],
  },
});
const assistantDeltas = applyStreamJsonLine(state, assistantLine);
assert(
  assistantDeltas.some((d) => d.channel === 'thinking' && d.thinking.startsWith('Let me reason')),
  'assistant thinking growth',
);
assert(
  assistantDeltas.some((d) => d.channel === 'text' && d.text === 'Hello world'),
  'assistant text growth',
);

const blocks = [
  { type: 'thinking', thinking: 'secret thoughts' },
  { type: 'text', text: 'public reply' },
];
assert(extractThinkingFromBlocks(blocks) === 'secret thoughts', 'extract thinking');
assert(extractAssistantTextFromBlocks(blocks) === 'public reply', 'extract text skips thinking');

const args = buildClaudeArgs(
  { prompt: 'hi' },
  { outputFormat: 'stream-json', verbose: true, includePartialMessages: true },
);
assert(args.includes('--include-partial-messages'), 'argv include-partial-messages');
assert(args.includes('--verbose'), 'argv verbose');
assert(args.includes('stream-json'), 'argv stream-json');

console.log(JSON.stringify({ ok: true, checks: 8 }, null, 2));
