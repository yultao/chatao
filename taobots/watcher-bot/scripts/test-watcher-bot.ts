/**
 * Watcher bot tests: baseline on first run, 30s quiet-period batching
 * in filename order, ledger dedupe across restart, conversion
 * failure marked + room note, unavailable converter retries
 * (start notice once per batch, before the transcript),
 * chunking, screenshot-dir resolution. Fake converter/poster.
 * Run: npm test -w @chatao/watcher-bot
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { resolveScreenshotDir } from '../src/screenshot-dir.js';
import { ConvertUnavailableError, Watcher, chunkText } from '../src/watcher.js';

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-watcher-'));
const shots = path.join(dir, 'shots');
const workdir = path.join(dir, 'taobot_watcher');
mkdirSync(shots, { recursive: true });
mkdirSync(workdir, { recursive: true });

let now = Date.now();
const old = new Date(now - 120_000);
function shot(name: string, content: string): void {
  const p = path.join(shots, name);
  writeFileSync(p, content);
  utimesSync(p, old, old);
}

const posted: string[] = [];
let convertCalls: string[][] = [];
let convertMode: 'ok' | 'fail' | 'unavailable' = 'ok';

function makeWatcher(): Watcher {
  return new Watcher({
    screenshotDir: shots,
    workdir,
    now: () => now,
    log: () => {},
    post: async (text) => {
      posted.push(text);
    },
    convert: async (files) => {
      convertCalls.push(files.map((f) => f.name));
      if (convertMode === 'fail') throw new Error('bad image');
      if (convertMode === 'unavailable') throw new ConvertUnavailableError('mock');
      return files.map((f) => `transcript of ${f.name}`).join('\n\n');
    },
  });
}

// First run: existing screenshots baselined, not posted.
shot('a.png', 'AAA');
shot('ignore.txt', 'not an image');
let watcher = makeWatcher();
assert.equal(await watcher.scanOnce(), 'baselined');
assert.equal(posted.length, 0);
assert.equal(watcher.pendingCount(), 0);

// New screenshots: wait out the 30s quiet period, then one batch
// in filename order with handoff mentions on the posted message.
shot('c.jpg', 'CCC');
shot('b.png', 'BBB');
assert.equal(await watcher.scanOnce(), 'waiting');
now += 29_000;
assert.equal(await watcher.scanOnce(), 'waiting');
now += 2_000;
assert.equal(await watcher.scanOnce(), 'posted');
assert.deepEqual(convertCalls, [['b.png', 'c.jpg']]);
assert.equal(posted.length, 2);
// Start notice first, naming count + files; transcript after.
assert.match(posted[0]!, /Watcher: converting 2 screenshot\(s\):\n- `\/.*\/b\.png`\n- `\/.*\/c\.jpg`/);
assert.match(posted[1]!, /transcript of b\.png/);
assert.match(posted[1]!, /@Interpreter \(id=bot_seed_interpreter kind=bot\)/);
assert.match(posted[1]!, /@Translator \(id=bot_seed_minutes_translator kind=bot\)/);

// Restart: ledger dedupes, nothing reposted.
watcher = makeWatcher();
now += 60_000;
assert.equal(await watcher.scanOnce(), 'idle');
assert.equal(posted.length, 2);

// Conversion failure: marked failed, one room note, no retry.
convertMode = 'fail';
shot('d.webp', 'DDD');
assert.equal(await watcher.scanOnce(), 'waiting');
now += 31_000;
assert.equal(await watcher.scanOnce(), 'failed');
assert.equal(posted.length, 4);
assert.match(posted[2]!, /Watcher: converting 1 screenshot\(s\):\n- `\/.*\/d\.webp`/);
assert.match(posted[3]!, /could not convert[\s\S]*\/d\.webp`[\s\S]*bad image/);
now += 60_000;
assert.equal(await watcher.scanOnce(), 'idle');

// Unavailable converter: stays pending, succeeds later.
convertMode = 'unavailable';
shot('e.jpeg', 'EEE');
await watcher.scanOnce();
now += 31_000;
assert.equal(await watcher.scanOnce(), 'waiting');
assert.equal(watcher.pendingCount(), 1);
convertMode = 'ok';
now += 31_000;
assert.equal(await watcher.scanOnce(), 'posted');
assert.equal(watcher.pendingCount(), 0);
// Notice once per batch: the unavailable attempt notified, the
// successful retry of the same files did not re-notify.
assert.equal(posted.filter((t) => /converting 1 screenshot[\s\S]*e\.jpeg/.test(t)).length, 1);
assert.match(posted[posted.length - 1]!, /transcript of e\.jpeg/);

// Chunking: long transcript splits under the cap, order preserved.
const long = Array.from({ length: 40 }, (_, i) => `para ${i} ${'x'.repeat(200)}`).join('\n\n');
const chunks = chunkText(long);
assert.ok(chunks.length > 1);
assert.ok(chunks.every((c) => c.length <= 3_500));
assert.match(chunks[0]!, /para 0/);
assert.match(chunks[chunks.length - 1]!, /para 39/);

// Screenshot-dir resolution: env > config.json > workdir/screenshots.
const home = path.join(dir, 'home');
mkdirSync(path.join(home, '.chatao'), { recursive: true });
assert.equal(
  resolveScreenshotDir({ env: {}, homeDir: home, workdir }),
  path.join(workdir, 'screenshots'),
);
writeFileSync(
  path.join(home, '.chatao', 'config.json'),
  JSON.stringify({ screenshotDir: '~/Screenshots/meetings' }),
);
assert.equal(
  resolveScreenshotDir({ env: {}, homeDir: home, workdir }),
  path.join(home, 'Screenshots', 'meetings'),
);
assert.equal(
  resolveScreenshotDir({
    env: { CHATAO_SCREENSHOT_DIR: '/tmp/shots' },
    homeDir: home,
    workdir,
  }),
  '/tmp/shots',
);
writeFileSync(
  path.join(home, '.chatao', 'config.json'),
  JSON.stringify({ screenshotDir: 42 }),
);
assert.throws(
  () => resolveScreenshotDir({ env: {}, homeDir: home, workdir }),
  /config\.json.*field "screenshotDir"/,
);

console.log('watcher bot ok');
