/**
 * Curatao bot: confident filing + frontmatter, low confidence stays,
 * invented folder stays (never created), model down stays + backoff
 * retry, bad JSON stays, re-exported segment re-classifies, no
 * overwrite of a different file, attempt recording prevents reclassify
 * loops, export-dir resolution matches the server, single-instance lock.
 * Run: npm test -w @chatao/curatao-bot
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Curatao } from '../src/curatao.js';
import { resolveExportDir } from '../src/export-dir.js';

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-curatao-'));
const exportDir = path.join(dir, 'exports');
mkdirSync(path.join(exportDir, '_inbox'), { recursive: true });
mkdirSync(path.join(exportDir, 'chatao'), { recursive: true });

// Stub model (OpenAI-compatible) with switchable behaviour.
type Mode = 'confident' | 'low' | 'invented' | 'down' | 'badjson';
let mode: Mode = 'confident';
let modelCalls = 0;
let lastUserPrompt = '';
const stub: Server = createServer((req, res) => {
  if (mode === 'down') {
    req.socket.destroy();
    return;
  }
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
  });
  req.on('end', () => {
    modelCalls++;
    const parsed = JSON.parse(body) as {
      model?: string;
      messages?: Array<{ role: string; content: string }>;
    };
    assert.equal(parsed.model, 'stub-model');
    lastUserPrompt =
      parsed.messages?.find((m) => m.role === 'user')?.content ?? '';
    const content =
      mode === 'badjson'
        ? 'I think it goes in chatao, probably.'
        : `<think>filing…</think>\n${JSON.stringify(
            mode === 'confident'
              ? { folder: 'chatao', confidence: 0.92, topic: 'auto-export' }
              : mode === 'low'
                ? { folder: 'chatao', confidence: 0.3, topic: 'maybe' }
                : { folder: 'no-such-project', confidence: 0.99, topic: 'invented' },
          )}`;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
});
stub.listen(0, '127.0.0.1');
await once(stub, 'listening');
const port = (stub.address() as { port: number }).port;

let nowMs = Date.now() + 60_000; // ahead of file mtimes; tests advance it explicitly
const curatao = new Curatao({
  exportDir,
  baseUrl: `http://127.0.0.1:${port}/v1`,
  model: 'stub-model',
  settleMs: 0,
  retryBaseMs: 1_000,
  now: () => nowMs,
  log: () => undefined,
});

function segmentFile(name: string, ask: string, reply: string): string {
  const content = [
    '---',
    'room: Devs',
    'date: 2026-12-20T00:00:00.000Z',
    `timeline: msg_${name}`,
    'messages: 2',
    'auto: true',
    `segment: corr-${name}`,
    'classification: null',
    '---',
    '',
    `# Devs · ${ask}`,
    '',
    `## George · 2026-12-20T00:00:00.000Z · msg_${name}`,
    '',
    ask,
    '',
    '## Coder · 2026-12-20T00:01:00.000Z · msg_reply',
    '',
    reply,
    '',
  ].join('\n');
  const file = `2026-12-20-0000-Devs-${name}.md`;
  writeFileSync(path.join(exportDir, '_inbox', file), content);
  return file;
}

try {
  // (1) Confident → moved into existing folder, frontmatter updated.
  const f1 = segmentFile('aaaa0001', 'Implement auto-export', 'Done.');
  let results = await curatao.scanOnce();
  assert.equal(results.find((r) => r.file === f1)?.outcome, 'filed');
  assert.ok(!existsSync(path.join(exportDir, '_inbox', f1)), 'left _inbox');
  const filed1 = readFileSync(path.join(exportDir, 'chatao', f1), 'utf8');
  assert.match(
    filed1,
    /classification:\n {2}folder: chatao\n {2}confidence: 0\.92\n {2}model: stub-model\n {2}by: curatao/,
  );
  assert.ok(filed1.includes('Implement auto-export'), 'body verbatim');
  assert.ok(
    lastUserPrompt.includes('["chatao"]'),
    'model sees only existing folders (no _inbox)',
  );

  // (2) Low confidence → stays, attempt recorded, no reclassify loop.
  mode = 'low';
  const f2 = segmentFile('aaaa0002', 'What is the weather?', 'Sunny.');
  results = await curatao.scanOnce();
  assert.equal(results.find((r) => r.file === f2)?.outcome, 'kept-low-confidence');
  const kept2 = readFileSync(path.join(exportDir, '_inbox', f2), 'utf8');
  assert.match(kept2, / {2}folder: _inbox\n {2}confidence: 0\.3/);
  assert.match(kept2, / {2}suggested: chatao/);
  assert.match(kept2, / {2}by: curatao/);
  assert.match(kept2, / {2}contentHash: [0-9a-f]{16}/);
  const callsBefore = modelCalls;
  results = await curatao.scanOnce();
  assert.equal(results.find((r) => r.file === f2)?.outcome, 'skipped');
  assert.equal(modelCalls, callsBefore, 'same content is not re-classified');

  // (3) Invented folder at high confidence → stays, folder not created.
  mode = 'invented';
  const f3 = segmentFile('aaaa0003', 'File somewhere new', 'OK.');
  results = await curatao.scanOnce();
  assert.equal(results.find((r) => r.file === f3)?.outcome, 'kept-low-confidence');
  assert.ok(existsSync(path.join(exportDir, '_inbox', f3)));
  assert.ok(!existsSync(path.join(exportDir, 'no-such-project')), 'never invents');

  // (4) Model down → stays with error attempt + backoff; retry after
  // retryAfter succeeds when the model is back.
  mode = 'down';
  const f4 = segmentFile('aaaa0004', 'Model is down', 'Captured anyway.');
  results = await curatao.scanOnce();
  assert.equal(results.find((r) => r.file === f4)?.outcome, 'kept-error');
  const kept4 = readFileSync(path.join(exportDir, '_inbox', f4), 'utf8');
  assert.match(kept4, / {2}error: model-unavailable/);
  assert.match(kept4, / {2}attempts: 1/);
  assert.match(kept4, / {2}retryAfter: /);
  results = await curatao.scanOnce();
  assert.equal(
    results.find((r) => r.file === f4)?.detail,
    'backoff',
    'no hammering a dead model',
  );
  mode = 'confident';
  nowMs += 2_000; // past retryAfter
  results = await curatao.scanOnce();
  assert.equal(results.find((r) => r.file === f4)?.outcome, 'filed');
  assert.ok(existsSync(path.join(exportDir, 'chatao', f4)));

  // (4b) Bad JSON → stays with bad-response attempt.
  mode = 'badjson';
  const f4b = segmentFile('aaaa0005', 'Bad JSON please', 'Hmm.');
  results = await curatao.scanOnce();
  assert.equal(results.find((r) => r.file === f4b)?.outcome, 'kept-error');
  assert.match(
    readFileSync(path.join(exportDir, '_inbox', f4b), 'utf8'),
    / {2}error: bad-response/,
  );

  // (5) Late-reply re-export: server rewrites the kept file with new
  // content + classification null → classifiable again, then filed.
  mode = 'confident';
  const f2b = segmentFile('aaaa0002', 'What is the weather?', 'Sunny. Late reply added.');
  assert.equal(f2b, f2, 'same deterministic filename');
  results = await curatao.scanOnce();
  assert.equal(results.find((r) => r.file === f2)?.outcome, 'filed');
  assert.ok(
    readFileSync(path.join(exportDir, 'chatao', f2), 'utf8').includes('Late reply'),
  );

  // (6) Never overwrite a different file in the target folder.
  const f6 = segmentFile('aaaa0006', 'Collision course', 'Watch out.');
  writeFileSync(path.join(exportDir, 'chatao', f6), '# Someone elses file\n');
  results = await curatao.scanOnce();
  assert.equal(results.find((r) => r.file === f6)?.outcome, 'kept-error');
  assert.equal(
    readFileSync(path.join(exportDir, 'chatao', f6), 'utf8'),
    '# Someone elses file\n',
    'existing different file untouched',
  );
  assert.match(
    readFileSync(path.join(exportDir, '_inbox', f6), 'utf8'),
    / {2}error: target-exists/,
  );

  // Non-segment files in _inbox are left alone.
  writeFileSync(path.join(exportDir, '_inbox', 'manual-note.md'), '# Manual\n');
  results = await curatao.scanOnce();
  assert.equal(
    results.find((r) => r.file === 'manual-note.md')?.outcome,
    'skipped',
  );
  assert.equal(
    readFileSync(path.join(exportDir, '_inbox', 'manual-note.md'), 'utf8'),
    '# Manual\n',
  );

  // Export-dir resolution matches the server: env > config.json > default.
  const home = path.join(dir, 'home');
  mkdirSync(path.join(home, '.chatao'), { recursive: true });
  assert.equal(
    resolveExportDir({ env: {}, homeDir: home }),
    path.join(home, '.chatao', 'exports'),
  );
  writeFileSync(
    path.join(home, '.chatao', 'config.json'),
    JSON.stringify({ exportDir: '~/Projects/contextao/projects' }),
  );
  assert.equal(
    resolveExportDir({ env: {}, homeDir: home }),
    path.join(home, 'Projects', 'contextao', 'projects'),
  );
  assert.equal(
    resolveExportDir({ env: { CHATAO_EXPORT_DIR: '/tmp/elsewhere' }, homeDir: home }),
    '/tmp/elsewhere',
    'env wins over config.json',
  );
  writeFileSync(
    path.join(home, '.chatao', 'config.json'),
    JSON.stringify({ exportDir: 42 }),
  );
  assert.throws(
    () => resolveExportDir({ env: {}, homeDir: home }),
    /config\.json.*field "exportDir"/,
    'invalid config fails naming file + field, like the server',
  );

  // Single-instance lock: a second start() on the same exportDir fails.
  const first = new Curatao({
    exportDir,
    baseUrl: `http://127.0.0.1:${port}/v1`,
    model: 'stub-model',
    settleMs: 0,
    log: () => undefined,
  });
  first.start();
  try {
    assert.ok(existsSync(path.join(exportDir, '.curatao.lock')));
    assert.deepEqual(
      first.listProjectFolders(),
      ['chatao'],
      'lock dotfile is not a project folder',
    );
    const second = new Curatao({
      exportDir,
      baseUrl: `http://127.0.0.1:${port}/v1`,
      model: 'stub-model',
      log: () => undefined,
    });
    // Same pid in this test process: simulate another holder by pid file.
    writeFileSync(path.join(exportDir, '.curatao.lock'), '1\n');
    assert.throws(() => second.start(), /already watches/);
  } finally {
    writeFileSync(
      path.join(exportDir, '.curatao.lock'),
      `${process.pid}\n`,
    );
    first.stop();
  }
  assert.ok(!existsSync(path.join(exportDir, '.curatao.lock')), 'lock released');
  assert.deepEqual(
    readdirSync(path.join(exportDir, '_inbox')).filter((f) => f.startsWith('.tmp')),
    [],
    'no temp files left behind',
  );
} finally {
  stub.close();
  rmSync(dir, { recursive: true, force: true });
}

console.log('test-curatao-bot: ok');
