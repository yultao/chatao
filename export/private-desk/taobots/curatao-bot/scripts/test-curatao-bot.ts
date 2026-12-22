/**
 * Curatao bot (Claude Code runtime, stubbed `claude` invocation):
 * confident filing + frontmatter, low confidence stays, invented
 * folder stays (never created), Claude down stays + backoff retry,
 * bad JSON stays, mock mode never files, anthropic provider passes no
 * --model, re-exported segment re-classifies, no overwrite of a
 * different file, attempt recording prevents reclassify loops,
 * export-dir resolution matches the server, single-instance lock.
 * Real Claude Code / Ollama is Mac-pending; this stubs the CLI.
 * Run: npm test -w @chatao/curatao-bot
 */
import assert from 'node:assert/strict';
import {
  chmodSync,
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

// Stubbed `claude` CLI: verdict by prompt marker, records invocations.
// Real Claude Code (Ollama-launched at home, Anthropic at company) is
// Mac-pending; this proves the harness invocation + filing mechanics.
const workdir = path.join(dir, 'taobot_curatao');
mkdirSync(workdir, { recursive: true });
const recordPath = path.join(dir, 'claude-record.jsonl');
const downPath = path.join(dir, 'claude-down');
const fakeClaude = path.join(dir, 'fake-claude.mjs');
writeFileSync(
  fakeClaude,
  [
    '#!/usr/bin/env node',
    "import { appendFileSync, existsSync } from 'node:fs';",
    'const args = process.argv.slice(2);',
    "const prompt = args[args.indexOf('-p') + 1] ?? '';",
    'appendFileSync(process.env.FAKE_CLAUDE_RECORD, JSON.stringify({',
    '  args: args.filter((a) => a !== prompt), prompt,',
    '  anthropicBaseUrl: process.env.ANTHROPIC_BASE_URL ?? null,',
    '  hasAuthToken: Boolean(process.env.ANTHROPIC_AUTH_TOKEN),',
    "}) + '\\n');",
    'if (existsSync(process.env.FAKE_CLAUDE_DOWN_FILE)) {',
    "  console.error('fake claude: provider down'); process.exit(3);",
    '}',
    'let verdict;',
    "if (prompt.includes('Bad JSON')) verdict = 'I think chatao, probably.';",
    "else if (prompt.includes('File somewhere new'))",
    "  verdict = JSON.stringify({ folder: 'no-such-project', confidence: 0.99, topic: 'invented' });",
    "else if (prompt.includes('What is the weather') && !prompt.includes('Late reply'))",
    "  verdict = JSON.stringify({ folder: 'chatao', confidence: 0.3, topic: 'maybe' });",
    "else verdict = JSON.stringify({ folder: 'chatao', confidence: 0.92, topic: 'auto-export' });",
    "if (args.includes('stream-json')) {",
    "  console.log(JSON.stringify({ type: 'result', subtype: 'success', result: verdict, session_id: 'fake-session' }));",
    '} else {',
    "  console.log(JSON.stringify({ type: 'result', result: verdict, session_id: 'fake-session' }));",
    '}',
    '',
  ].join('\n'),
);
chmodSync(fakeClaude, 0o755);

function claudeEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CLAUDE_BIN: fakeClaude,
    CHATAO_WORKDIR: workdir,
    CLAUDE_WORKDIR: workdir,
    CHATAO_CLAUDE_PROVIDER: 'ollama',
    FAKE_CLAUDE_RECORD: recordPath,
    FAKE_CLAUDE_DOWN_FILE: downPath,
    ...extra,
  };
  delete env.CLAUDE_MOCK;
  delete env.CLAUDE_STREAM;
  if (extra.CLAUDE_MOCK) env.CLAUDE_MOCK = extra.CLAUDE_MOCK;
  if (extra.CLAUDE_STREAM) env.CLAUDE_STREAM = extra.CLAUDE_STREAM;
  return env;
}

interface ClaudeRecord {
  args: string[];
  prompt: string;
  anthropicBaseUrl: string | null;
  hasAuthToken: boolean;
}
function claudeRecords(): ClaudeRecord[] {
  if (!existsSync(recordPath)) return [];
  return readFileSync(recordPath, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as ClaudeRecord);
}

let nowMs = Date.now() + 60_000; // ahead of file mtimes; tests advance it explicitly
const curatao = new Curatao({
  exportDir,
  env: claudeEnv(),
  getDuty: () => 'Curate the archive: file segments into existing folders.',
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
    /classification:\n {2}folder: chatao\n {2}confidence: 0\.92\n {2}model: claude-code\/ollama\/qwen3\n {2}by: curatao$/m,
  );
  assert.ok(filed1.includes('Implement auto-export'), 'body verbatim');
  const firstCall = claudeRecords().at(-1)!;
  assert.ok(
    firstCall.prompt.includes('["chatao"]'),
    'Claude sees only existing folders (no _inbox)',
  );
  assert.ok(firstCall.prompt.includes('Curate the archive'), 'duty in prompt');
  assert.ok(firstCall.prompt.includes('Do not use any tools'), 'no-tools instruction');
  assert.deepEqual(
    firstCall.args.slice(firstCall.args.indexOf('--model'), firstCall.args.indexOf('--model') + 2),
    ['--model', 'qwen3'],
    'ollama provider passes --model qwen3',
  );
  assert.equal(firstCall.anthropicBaseUrl, 'http://127.0.0.1:11434');
  assert.ok(firstCall.hasAuthToken, 'ollama auth token set for Claude child');

  // (2) Low confidence → stays, attempt recorded, no reclassify loop.
  const f2 = segmentFile('aaaa0002', 'What is the weather?', 'Sunny.');
  results = await curatao.scanOnce();
  assert.equal(results.find((r) => r.file === f2)?.outcome, 'kept-low-confidence');
  const kept2 = readFileSync(path.join(exportDir, '_inbox', f2), 'utf8');
  assert.match(kept2, / {2}folder: _inbox\n {2}confidence: 0\.3/);
  assert.match(kept2, / {2}suggested: chatao/);
  assert.match(kept2, / {2}by: curatao/);
  assert.match(kept2, / {2}contentHash: [0-9a-f]{16}/);
  const callsBefore = claudeRecords().length;
  results = await curatao.scanOnce();
  assert.equal(results.find((r) => r.file === f2)?.outcome, 'skipped');
  assert.equal(claudeRecords().length, callsBefore, 'same content is not re-classified');

  // (3) Invented folder at high confidence → stays, folder not created.
  const f3 = segmentFile('aaaa0003', 'File somewhere new', 'OK.');
  results = await curatao.scanOnce();
  assert.equal(results.find((r) => r.file === f3)?.outcome, 'kept-low-confidence');
  assert.ok(existsSync(path.join(exportDir, '_inbox', f3)));
  assert.ok(!existsSync(path.join(exportDir, 'no-such-project')), 'never invents');

  // (4) Claude down → stays with error attempt + backoff; retry after
  // retryAfter succeeds when Claude is back.
  writeFileSync(downPath, 'down');
  const f4 = segmentFile('aaaa0004', 'Claude is down', 'Captured anyway.');
  results = await curatao.scanOnce();
  assert.equal(results.find((r) => r.file === f4)?.outcome, 'kept-error');
  const kept4 = readFileSync(path.join(exportDir, '_inbox', f4), 'utf8');
  assert.match(kept4, / {2}error: claude-unavailable/);
  assert.match(kept4, / {2}attempts: 1/);
  assert.match(kept4, / {2}retryAfter: /);
  results = await curatao.scanOnce();
  assert.equal(
    results.find((r) => r.file === f4)?.detail,
    'backoff',
    'no hammering a dead Claude',
  );
  rmSync(downPath);
  nowMs += 2_000; // past retryAfter
  results = await curatao.scanOnce();
  assert.equal(results.find((r) => r.file === f4)?.outcome, 'filed');
  assert.ok(existsSync(path.join(exportDir, 'chatao', f4)));

  // (4b) Bad JSON → stays with bad-response attempt.
  const f4b = segmentFile('aaaa0005', 'Bad JSON please', 'Hmm.');
  results = await curatao.scanOnce();
  assert.equal(results.find((r) => r.file === f4b)?.outcome, 'kept-error');
  assert.match(
    readFileSync(path.join(exportDir, '_inbox', f4b), 'utf8'),
    / {2}error: bad-response/,
  );

  // (5) Late-reply re-export: server rewrites the kept file with new
  // content + classification null → classifiable again, then filed.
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

  // (7) Anthropic provider (company): no --model forced, no Ollama env.
  const anthropic = new Curatao({
    exportDir,
    env: claudeEnv({ CHATAO_CLAUDE_PROVIDER: 'anthropic' }),
    settleMs: 0,
    retryBaseMs: 1_000,
    now: () => nowMs,
    log: () => undefined,
  });
  const f7 = segmentFile('aaaa0007', 'Company machine segment', 'Filed via Anthropic.');
  results = await anthropic.scanOnce();
  assert.equal(results.find((r) => r.file === f7)?.outcome, 'filed');
  assert.match(
    readFileSync(path.join(exportDir, 'chatao', f7), 'utf8'),
    / {2}model: claude-code\/anthropic\n {2}by: curatao$/m,
  );
  const anthropicCall = claudeRecords().at(-1)!;
  assert.ok(!anthropicCall.args.includes('--model'), 'anthropic: no forced --model');

  // (8) Mock mode (CLAUDE_MOCK / claude missing) never files.
  const mock = new Curatao({
    exportDir,
    env: claudeEnv({ CLAUDE_MOCK: '1' }),
    settleMs: 0,
    retryBaseMs: 1_000,
    now: () => nowMs,
    log: () => undefined,
  });
  const f8 = segmentFile('aaaa0008', 'Mock must not file this', 'Stay put.');
  const callsBeforeMock = claudeRecords().length;
  results = await mock.scanOnce();
  assert.equal(results.find((r) => r.file === f8)?.outcome, 'kept-error');
  assert.match(
    readFileSync(path.join(exportDir, '_inbox', f8), 'utf8'),
    / {2}error: claude-unavailable/,
  );
  assert.equal(claudeRecords().length, callsBeforeMock, 'mock spawns no claude');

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
    env: claudeEnv(),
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
      env: claudeEnv(),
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
  rmSync(dir, { recursive: true, force: true });
}

console.log('test-curatao-bot: ok');
