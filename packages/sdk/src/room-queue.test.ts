/**
 * RoomTurnQueue serialization. Run: npm test -w @chatao/sdk
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RoomTurnQueue } from './room-queue.js';

/** A promise the test resolves by hand, to hold a turn open. */
function gate(): { promise: Promise<void>; open: () => void } {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('RoomTurnQueue', () => {
  it('second turn in a room starts only after the first completes', async () => {
    const queue = new RoomTurnQueue();
    const events: string[] = [];
    const first = gate();

    const p1 = queue.enqueue('minutes', async () => {
      events.push('first:start');
      await first.promise;
      events.push('first:end');
      return 'one';
    });
    const p2 = queue.enqueue('minutes', async () => {
      events.push('second:start');
      return 'two';
    });

    await tick();
    // Back-to-back Watcher hints: second turn is queued, not running.
    assert.deepEqual(events, ['first:start']);
    assert.equal(queue.hasPending('minutes'), true);

    first.open();
    assert.equal(await p1, 'one');
    assert.equal(await p2, 'two');
    assert.deepEqual(events, ['first:start', 'first:end', 'second:start']);
    await tick();
    assert.equal(queue.hasPending('minutes'), false);
  });

  it('turns in different rooms still run in parallel', async () => {
    const queue = new RoomTurnQueue();
    const events: string[] = [];
    const blocked = gate();

    const p1 = queue.enqueue('minutes', async () => {
      events.push('minutes:start');
      await blocked.promise;
      events.push('minutes:end');
    });
    const p2 = queue.enqueue('glass', async () => {
      events.push('glass:start');
      events.push('glass:end');
    });

    await p2;
    assert.deepEqual(events, ['minutes:start', 'glass:start', 'glass:end']);
    blocked.open();
    await p1;
  });

  it('a failed turn does not poison the chain', async () => {
    const queue = new RoomTurnQueue();
    const events: string[] = [];

    const p1 = queue.enqueue('minutes', async () => {
      events.push('first');
      throw new Error('claude failed');
    });
    const p2 = queue.enqueue('minutes', async () => {
      events.push('second');
      return 'recovered';
    });

    await assert.rejects(p1, /claude failed/);
    assert.equal(await p2, 'recovered');
    assert.deepEqual(events, ['first', 'second']);
  });

  it('queued turn sees state persisted by the previous turn', async () => {
    // Mirrors Reader: turn 2 must load the session id turn 1 saved,
    // which only holds if the load happens inside the queued turn.
    const queue = new RoomTurnQueue();
    let sessionId: string | undefined;
    const seen: Array<string | undefined> = [];
    const first = gate();

    const turn = (id: string) => async () => {
      seen.push(sessionId);
      if (id === 'one') await first.promise;
      sessionId = `session-after-${id}`;
    };
    const p1 = queue.enqueue('minutes', turn('one'));
    const p2 = queue.enqueue('minutes', turn('two'));

    await tick();
    first.open();
    await Promise.all([p1, p2]);
    assert.deepEqual(seen, [undefined, 'session-after-one']);
  });
});
