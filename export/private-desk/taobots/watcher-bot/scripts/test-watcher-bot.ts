/**
 * Watcher bot tests: baseline on first run, 1s quiet-period
 * batching in filename order, one hint post per batch (count +
 * filenames + bare full paths + structured @Reader; images render
 * once, in the hint), ledger dedupe across restart, post failure
 * stays pending
 * and retries, screenshot-dir resolution. Fake poster.
 * Run: npm test -w @chatao/watcher-bot
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
process.env.CHATAO_READER_ID = 'bot_live_reader';
import { resolveScreenshotDir } from '../src/screenshot-dir.js';
import { Watcher } from '../src/watcher.js';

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
let postFails = false;

function makeWatcher(): Watcher {
  return new Watcher({
    screenshotDir: shots,
    workdir,
    now: () => now,
    log: () => {},
    post: async (text) => {
      if (postFails) throw new Error('room offline');
      posted.push(text);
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

// New screenshots: wait out the 1s quiet period, then ONE hint
// in filename order: filenames + bare full paths (images render
// once, here) + @Reader. No transcript, no handoff to the five.
shot('c.jpg', 'CCC');
shot('b.png', 'BBB');
assert.equal(await watcher.scanOnce(), 'waiting');
now += 500;
assert.equal(await watcher.scanOnce(), 'waiting');
now += 1_000;
assert.equal(await watcher.scanOnce(), 'posted');
assert.equal(posted.length, 1);
assert.match(posted[0]!, /Watcher: 2 new screenshot\(s\): `b\.png`, `c\.jpg`/);
assert.ok(
  posted[0]!.includes(`\n${path.join(shots, 'b.png')}\n${path.join(shots, 'c.jpg')}\n`),
  'bare full paths, one per line, filename order',
);
assert.match(posted[0]!, /@Reader \(id=bot_live_reader kind=bot\)/);
assert.doesNotMatch(posted[0]!, /@Interpreter|@Tracker|@Inquirer|@Translator/);
assert.equal(watcher.pendingCount(), 0);

// Restart: ledger dedupes, nothing reposted.
watcher = makeWatcher();
now += 60_000;
assert.equal(await watcher.scanOnce(), 'idle');
assert.equal(posted.length, 1);

// Post failure: stays pending, nothing marked; retry posts once.
postFails = true;
shot('d.webp', 'DDD');
assert.equal(await watcher.scanOnce(), 'waiting');
now += 11_000;
assert.equal(await watcher.scanOnce(), 'waiting');
assert.equal(watcher.pendingCount(), 1);
assert.equal(posted.length, 1);
postFails = false;
now += 11_000;
assert.equal(await watcher.scanOnce(), 'posted');
assert.equal(watcher.pendingCount(), 0);
assert.equal(posted.length, 2);
assert.match(posted[1]!, /Watcher: 1 new screenshot\(s\)[\s\S]*`d\.webp`/);
assert.match(posted[1]!, /@Reader \(id=bot_live_reader kind=bot\)/);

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
