/**
 * Client UUID helper: randomUUID when present, getRandomValues otherwise.
 * Run: npm run test:uuid -w @chatao/client
 */
import assert from 'node:assert/strict';
import { randomUuid } from '../src/uuid.ts';

const UUID_SHAPE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const nativeRandomUUID = crypto.randomUUID.bind(crypto);

function withMissingRandomUUID(run: () => void): void {
  Object.defineProperty(crypto, 'randomUUID', {
    configurable: true,
    writable: true,
    value: undefined,
  });
  try {
    run();
  } finally {
    Object.defineProperty(crypto, 'randomUUID', {
      configurable: true,
      writable: true,
      value: nativeRandomUUID,
    });
  }
}

const withNative = randomUuid();
assert.equal(UUID_SHAPE.test(withNative), true, `native path: ${withNative}`);
assert.equal(typeof crypto.randomUUID, 'function');

withMissingRandomUUID(() => {
  assert.equal(typeof crypto.randomUUID, 'undefined');
  const ids = new Set<string>();
  for (let i = 0; i < 32; i++) {
    const id = randomUuid();
    assert.equal(UUID_SHAPE.test(id), true, `fallback path: ${id}`);
    ids.add(id);
  }
  assert.equal(ids.size, 32);
});

assert.equal(typeof crypto.randomUUID, 'function');
assert.equal(UUID_SHAPE.test(randomUuid()), true);

console.log('uuid ok');
