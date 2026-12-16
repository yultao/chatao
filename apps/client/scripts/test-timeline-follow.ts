/**
 * Run: npx tsx apps/client/scripts/test-timeline-follow.ts
 */
import assert from 'node:assert/strict';
import { shouldFollowTimeline, timelineDistanceFromBottom } from '../src/chat/timelineFollow.ts';

assert.equal(timelineDistanceFromBottom({ scrollHeight: 400, scrollTop: 200, clientHeight: 200 }), 0);
assert.equal(shouldFollowTimeline(0), true);
assert.equal(shouldFollowTimeline(48), true);
assert.equal(shouldFollowTimeline(49), false);
assert.equal(shouldFollowTimeline(800), false);

console.log('test-timeline-follow: ok');
