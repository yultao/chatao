/**
 * Run: npx tsx apps/client/scripts/test-timeline-collapse.ts
 */
import assert from 'node:assert/strict';
import { timelineAfterCollapse } from '../src/chat/timelineCollapse.ts';

const messages = [
  { id: 'a', text: 'first' },
  { id: 'b', text: 'second' },
  { id: 'c', text: 'third' },
];

assert.deepEqual(
  timelineAfterCollapse(messages, null).map((message) => message.id),
  ['a', 'b', 'c'],
);
assert.equal(timelineAfterCollapse(messages, null), messages);

assert.deepEqual(
  timelineAfterCollapse(messages, 'b').map((message) => message.id),
  ['b', 'c'],
);
assert.deepEqual(
  messages.map((message) => message.id),
  ['a', 'b', 'c'],
  'collapse does not remove stored messages',
);

assert.equal(timelineAfterCollapse(messages, 'a'), messages);
assert.equal(timelineAfterCollapse(messages, 'missing'), messages);
assert.deepEqual(timelineAfterCollapse([], 'a'), []);

console.log('test-timeline-collapse: ok');
