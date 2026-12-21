/**
 * Per-room turn serialization for bot runtimes.
 *
 * The SDK dispatches `messageNew` handlers concurrently, so a bot
 * @-mentioned again while a turn is still running (e.g. Watcher
 * sending Reader a second screenshot hint seconds after the first)
 * would run two turns in parallel — for session-resuming runtimes
 * that means two processes resuming the same session and racing to
 * overwrite its id. Enqueue acting turns here instead: same room
 * runs one at a time, in arrival order; different rooms stay
 * parallel. Build prompts / load session state inside the queued
 * turn so a waiting turn sees the previous turn's reply and the
 * session id it persisted.
 */
export class RoomTurnQueue {
  /** Settled-safe tail promise per room (never rejects). */
  private readonly chains = new Map<string, Promise<void>>();

  /**
   * Run `turn` after every previously enqueued turn for `roomId`
   * settles. A turn that throws rejects only its own returned
   * promise; the chain continues with the next turn.
   */
  enqueue<T>(roomId: string, turn: () => Promise<T>): Promise<T> {
    const prior = this.chains.get(roomId) ?? Promise.resolve();
    const run = prior.then(turn);
    const tail: Promise<void> = run.then(
      () => undefined,
      () => undefined,
    );
    this.chains.set(roomId, tail);
    void tail.then(() => {
      // Drop the entry once this tail is the last one standing, so
      // idle rooms do not accumulate in the map.
      if (this.chains.get(roomId) === tail) this.chains.delete(roomId);
    });
    return run;
  }

  /** Whether a turn for `roomId` is running or waiting. */
  hasPending(roomId: string): boolean {
    return this.chains.has(roomId);
  }
}
