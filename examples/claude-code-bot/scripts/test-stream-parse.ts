/**
 * Offline asserts for stream-json thinking / text / tool delta parsing.
 * Run: npx tsx examples/claude-code-bot/scripts/test-stream-parse.ts
 */
import {
  applyStreamJsonLine,
  buildClaudeArgs,
  extractAssistantTextFromBlocks,
  extractThinkingFromBlocks,
  extractToolNamesFromBlocks,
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

// content_block_start thinking → status hint (no tokens yet).
const startState = { text: '', thinking: '' };
const thinkingStart = JSON.stringify({
  type: 'stream_event',
  event: {
    type: 'content_block_start',
    index: 0,
    content_block: { type: 'thinking', thinking: '' },
  },
});
const startDeltas = applyStreamJsonLine(startState, thinkingStart);
assert(startDeltas.length === 1, 'thinking start hint');
assert(startDeltas[0]!.channel === 'thinking', 'thinking start channel');
assert(startDeltas[0]!.statusHint === 'Thinking…', 'thinking start hint text');
assert(startDeltas[0]!.delta === '', 'thinking start no delta');

// content_block_start tool_use → tool status.
const toolStart = JSON.stringify({
  type: 'stream_event',
  event: {
    type: 'content_block_start',
    index: 1,
    content_block: { type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} },
  },
});
const toolDeltas = applyStreamJsonLine(startState, toolStart);
assert(toolDeltas.length === 1, 'tool start');
assert(toolDeltas[0]!.channel === 'tool', 'tool channel');
assert(toolDeltas[0]!.toolName === 'Read', 'tool name');
assert(toolDeltas[0]!.statusHint === 'Running Read…', 'tool hint');

// Assistant tool_use blocks (no thinking tokens — Ollama-shaped turn).
const toolOnlyState = { text: '', thinking: '' };
const toolAssistant = JSON.stringify({
  type: 'assistant',
  message: {
    content: [{ type: 'tool_use', id: 'toolu_2', name: 'Bash', input: { command: 'ls' } }],
  },
});
const toolAssistantDeltas = applyStreamJsonLine(toolOnlyState, toolAssistant);
assert(
  toolAssistantDeltas.some((d) => d.channel === 'tool' && d.toolName === 'Bash'),
  'assistant tool_use',
);
assert(extractToolNamesFromBlocks([{ type: 'tool_use', name: 'Bash' }])[0] === 'Bash', 'extract tools');

// No thinking_delta ever — empty assistant text frame still yields Thinking… hint.
const emptyState = { text: '', thinking: '' };
const emptyAssistant = JSON.stringify({
  type: 'assistant',
  message: { content: [] },
});
const emptyDeltas = applyStreamJsonLine(emptyState, emptyAssistant);
assert(
  emptyDeltas.some((d) => d.channel === 'thinking' && d.statusHint === 'Thinking…'),
  'empty assistant thinking heartbeat',
);

console.log(JSON.stringify({ ok: true, checks: 14 }, null, 2));
