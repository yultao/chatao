/**
 * Unit check for per-bot Claude MCP JSON.
 * Run: npm run test:mcp-config -w @chatao/claude-code-bot-example
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  MANAGED_CLAUDE_SKILL_NAMES,
  formatClaudeMcpSummary,
  resolveClaudeMcp,
  writeClaudeMcpConfig,
  type ClaudeMcpConfig,
  type ClaudeMcpServerSpec,
} from '../src/mcp-config.js';

function server(
  config: ClaudeMcpConfig,
  name: string,
): ClaudeMcpServerSpec | undefined {
  return config.mcpServers[name];
}

function assertNoGit(config: ClaudeMcpConfig): void {
  const blob = JSON.stringify(config).toLowerCase();
  assert.equal(blob.includes('git-mcp'), false, blob);
  assert.equal(blob.includes('git_mcp'), false, blob);
  assert.equal(blob.includes('@cyanheads/git'), false, blob);
  assert.equal(Object.hasOwn(config.mcpServers, 'git'), false);
  for (const spec of Object.values(config.mcpServers)) {
    const encoded = JSON.stringify(spec);
    assert.equal(encoded.includes('api_key'), false, encoded);
    assert.equal(encoded.includes('API_KEY'), false, encoded);
    assert.equal(encoded.includes('"env"'), false, encoded);
  }
}

const playwright: ClaudeMcpServerSpec = {
  type: 'stdio',
  command: 'npx',
  args: ['@playwright/mcp@latest'],
};
const playwrightTesting: ClaudeMcpServerSpec = {
  type: 'stdio',
  command: 'npx',
  args: ['@playwright/mcp@latest', '--caps=devtools,testing'],
};
const fetchServer: ClaudeMcpServerSpec = {
  type: 'stdio',
  command: 'uvx',
  args: ['mcp-server-fetch'],
};
const context7: ClaudeMcpServerSpec = {
  type: 'stdio',
  command: 'npx',
  args: ['-y', '@upstash/context7-mcp'],
};

const designer = resolveClaudeMcp('designer');
assert.equal(designer.role, 'interface');
assert.equal(designer.legacyAlias, true);
assert.deepEqual(server(designer.config, 'playwright'), playwright);
assert.equal(server(designer.config, 'context7'), undefined);
assert.equal(server(designer.config, 'fetch'), undefined);

const interfaceRole = resolveClaudeMcp('bot_seed_interface');
assert.equal(interfaceRole.role, 'interface');
assert.equal(interfaceRole.legacyAlias, false);
assert.deepEqual(interfaceRole.config, designer.config);

const developer = resolveClaudeMcp('taobot_developer');
assert.equal(developer.role, 'engineer');
assert.equal(developer.legacyAlias, true);
assert.deepEqual(server(developer.config, 'playwright'), playwright);
assert.deepEqual(server(developer.config, 'context7'), context7);
assert.equal(server(developer.config, 'fetch'), undefined);

const engineer = resolveClaudeMcp('engineer');
assert.deepEqual(engineer.config, developer.config);

const tester = resolveClaudeMcp('bot_seed_tester');
assert.equal(tester.role, 'quality');
assert.equal(tester.legacyAlias, true);
assert.deepEqual(server(tester.config, 'playwright'), playwrightTesting);
assert.equal(server(tester.config, 'context7'), undefined);

const quality = resolveClaudeMcp('quality');
assert.deepEqual(quality.config, tester.config);

const product = resolveClaudeMcp('product');
assert.equal(product.role, 'product');
assert.equal(product.legacyAlias, false);
assert.deepEqual(server(product.config, 'fetch'), fetchServer);
assert.equal(server(product.config, 'playwright'), undefined);
assert.equal(server(product.config, 'context7'), undefined);

const architect = resolveClaudeMcp('architect');
assert.equal(architect.role, 'architect');
assert.deepEqual(server(architect.config, 'fetch'), fetchServer);
assert.deepEqual(server(architect.config, 'context7'), context7);
assert.equal(server(architect.config, 'playwright'), undefined);

for (const slug of ['reader', 'questioner', 'bot_seed_reader']) {
  const resolved = resolveClaudeMcp(slug);
  assert.equal(resolved.role, null, slug);
  assert.deepEqual(resolved.config.mcpServers, {});
  assert.deepEqual(resolved.skills, []);
  assert.equal(formatClaudeMcpSummary(resolved), '(none) | skills: (none)');
}

const meetingReader = resolveClaudeMcp('bot_seed_meeting_reader');
const reviewReader = resolveClaudeMcp('review_reader');
const interpreter = resolveClaudeMcp('interpreter');
const conflict = resolveClaudeMcp('taobot_conflict');
assert.equal(meetingReader.role, null);
assert.equal(reviewReader.role, null);
assert.deepEqual(meetingReader.config.mcpServers, {});
assert.deepEqual(reviewReader.config.mcpServers, {});
assert.deepEqual(interpreter.config.mcpServers, {});
assert.deepEqual(conflict.config.mcpServers, {});
assert.deepEqual(skillNames(meetingReader), ['read-caption', 'split-long-text']);
assert.deepEqual(skillNames(reviewReader), ['read-text', 'split-long-text']);
assert.deepEqual(skillNames(interpreter), ['read-text']);
assert.deepEqual(skillNames(resolveClaudeMcp('registrar')), ['read-text']);
assert.deepEqual(skillNames(resolveClaudeMcp('tracker')), ['read-text']);
assert.deepEqual(skillNames(resolveClaudeMcp('inquirer')), ['read-text']);
assert.deepEqual(skillNames(resolveClaudeMcp('gaps')), ['read-text']);
assert.deepEqual(skillNames(conflict), ['read-text', 'read-the-product']);
assert.equal(
  formatClaudeMcpSummary(meetingReader),
  '(none) | skills: read-caption, split-long-text',
);
assert.equal(interpreter.skills[0]?.body, reviewReader.skills[0]?.body);
assert.equal(meetingReader.skills[1]?.body, reviewReader.skills[1]?.body);
const captionSkill = meetingReader.skills[0];
const splitSkill = meetingReader.skills[1];
const productSkill = conflict.skills[1];
assert.ok(captionSkill);
assert.ok(splitSkill);
assert.ok(productSkill);
assert.match(captionSkill.body, /Read tool/);
assert.match(captionSkill.body, /caption screenshot/);
assert.match(captionSkill.body, /already text/);
assert.match(splitSkill.body, /shell/);
assert.match(splitSkill.body, /4000/);
assert.match(splitSkill.body, /24000/);
assert.match(splitSkill.body, /12000/);
assert.match(productSkill.body, /Read tool/);
assert.match(productSkill.body, /shell/);
for (const resolved of [meetingReader, reviewReader, interpreter, conflict]) {
  const blob = `${JSON.stringify(resolved.config)}\n${resolved.skills.map((item) => item.body).join('\n')}`.toLowerCase();
  assert.equal(blob.includes('playwright'), false, resolved.slug);
  assert.equal(blob.includes('a11y'), false, resolved.slug);
  assert.equal(blob.includes('accessibility'), false, resolved.slug);
  assert.equal(blob.includes('git-mcp'), false, resolved.slug);
  assert.equal(blob.includes('git_mcp'), false, resolved.slug);
  assertNoGit(resolved.config);
}

function skillNames(resolved: { skills: { name: string }[] }): string[] {
  return resolved.skills.map((item) => item.name);
}

assert.deepEqual(skillNames(designer), ['browser-testing']);
assert.deepEqual(skillNames(interfaceRole), ['browser-testing']);
assert.deepEqual(skillNames(developer), ['browser-testing', 'current-library-docs']);
assert.deepEqual(skillNames(engineer), ['browser-testing', 'current-library-docs']);
assert.deepEqual(skillNames(tester), ['browser-testing']);
assert.deepEqual(skillNames(quality), ['browser-testing']);
assert.deepEqual(skillNames(product), ['fetch-a-page']);
assert.deepEqual(skillNames(architect), ['fetch-a-page', 'current-library-docs']);

const designerSkill = designer.skills[0];
const testerSkill = tester.skills[0];
const developerDocs = developer.skills[1];
assert.ok(designerSkill);
assert.ok(testerSkill);
assert.ok(developerDocs);
assert.equal(designerSkill.body, interfaceRole.skills[0]?.body);
assert.equal(designerSkill.body, engineer.skills[0]?.body);
assert.notEqual(designerSkill.body, testerSkill.body);
assert.match(designerSkill.body, /browser_navigate/);
assert.match(designerSkill.body, /browser_take_screenshot/);
assert.doesNotMatch(designerSkill.body, /browser_start_video/);
assert.match(testerSkill.body, /browser_start_video/);
assert.match(testerSkill.body, /browser_stop_video/);
assert.match(testerSkill.body, /browser_verify_text_visible/);
assert.match(product.skills[0]?.body ?? '', /fetch tool/);
assert.match(developerDocs.body, /resolve-library-id/);
assert.match(developerDocs.body, /query-docs/);
assert.equal(architect.skills[1]?.body, developerDocs.body);

for (const resolved of [
  designer,
  developer,
  tester,
  product,
  architect,
  engineer,
  quality,
  interfaceRole,
  meetingReader,
  reviewReader,
  interpreter,
  conflict,
]) {
  for (const item of resolved.skills) {
    assert.equal(item.relativePath, path.join('.claude', 'skills', item.name, 'SKILL.md'));
    assert.ok(item.body.startsWith('---\n'));
    assert.match(item.body, new RegExp(`^name: ${item.name}$`, 'm'));
    assert.doesNotMatch(item.body, /@/);
    assert.doesNotMatch(item.body, /duty/i);
    assert.doesNotMatch(item.body, /\bmention\b/i);
  }
}

for (const resolved of [designer, developer, tester, product, architect, engineer, quality, interfaceRole]) {
  assertNoGit(resolved.config);
}

assert.equal(
  formatClaudeMcpSummary(designer),
  'playwright=npx @playwright/mcp@latest | skills: browser-testing',
);
assert.equal(
  formatClaudeMcpSummary(developer),
  'playwright=npx @playwright/mcp@latest; context7=npx -y @upstash/context7-mcp | skills: browser-testing, current-library-docs',
);
assert.equal(
  formatClaudeMcpSummary(tester),
  'playwright=npx @playwright/mcp@latest --caps=devtools,testing | skills: browser-testing',
);
assert.equal(
  formatClaudeMcpSummary(product),
  'fetch=uvx mcp-server-fetch | skills: fetch-a-page',
);
assert.equal(
  formatClaudeMcpSummary(architect),
  'fetch=uvx mcp-server-fetch; context7=npx -y @upstash/context7-mcp | skills: fetch-a-page, current-library-docs',
);

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-mcp-'));
const writtenTester = await writeClaudeMcpConfig(dir, 'tester');
assert.equal(writtenTester.skillPaths.length, 1);
const testerSkillPath = writtenTester.skillPaths[0];
assert.ok(testerSkillPath);
assert.equal(
  path.relative(writtenTester.workdir, testerSkillPath),
  path.join('.claude', 'skills', 'browser-testing', 'SKILL.md'),
);
assert.equal(readFileSync(testerSkillPath, 'utf8'), testerSkill.body);
assert.equal(
  existsSync(path.join(dir, '.claude', 'skills', 'fetch-a-page', 'SKILL.md')),
  false,
);
assert.equal(
  existsSync(path.join(dir, '.claude', 'skills', 'current-library-docs', 'SKILL.md')),
  false,
);
const mcpOnDisk = JSON.parse(
  readFileSync(writtenTester.mcpPath, 'utf8'),
) as ClaudeMcpConfig;
const approvalOnDisk = JSON.parse(
  readFileSync(writtenTester.approvalPath, 'utf8'),
) as { enableAllProjectMcpServers: boolean; enabledMcpjsonServers: string[] };
assert.deepEqual(mcpOnDisk, tester.config);
assert.deepEqual(approvalOnDisk, {
  enableAllProjectMcpServers: true,
  enabledMcpjsonServers: ['playwright'],
});
assert.equal(path.basename(writtenTester.mcpPath), '.mcp.json');
assert.equal(
  path.relative(writtenTester.workdir, writtenTester.approvalPath),
  path.join('.claude', 'settings.local.json'),
);

const rewritten = await writeClaudeMcpConfig(dir, 'developer');
const replaced = JSON.parse(readFileSync(rewritten.mcpPath, 'utf8')) as ClaudeMcpConfig;
assert.deepEqual(replaced, developer.config);
assert.deepEqual(
  JSON.parse(readFileSync(rewritten.approvalPath, 'utf8')),
  rewritten.approval,
);
const rewrittenBrowser = readFileSync(
  path.join(dir, '.claude', 'skills', 'browser-testing', 'SKILL.md'),
  'utf8',
);
assert.equal(rewrittenBrowser, designerSkill.body);
assert.doesNotMatch(rewrittenBrowser, /browser_start_video/);
assert.equal(
  readFileSync(path.join(dir, '.claude', 'skills', 'current-library-docs', 'SKILL.md'), 'utf8'),
  developerDocs.body,
);

const cleared = await writeClaudeMcpConfig(dir, 'reader');
assert.deepEqual(cleared.skillPaths, []);
for (const name of MANAGED_CLAUDE_SKILL_NAMES) {
  assert.equal(existsSync(path.join(dir, '.claude', 'skills', name, 'SKILL.md')), false, name);
}

const readerDir = mkdtempSync(path.join(tmpdir(), 'chatao-mcp-reader-'));
const writtenReader = await writeClaudeMcpConfig(readerDir, 'reader');
assert.deepEqual(
  JSON.parse(readFileSync(writtenReader.mcpPath, 'utf8')),
  { mcpServers: {} },
);
assert.deepEqual(writtenReader.skillPaths, []);

const meetingsDir = mkdtempSync(path.join(tmpdir(), 'chatao-mcp-meetings-'));
const writtenMeeting = await writeClaudeMcpConfig(meetingsDir, 'bot_seed_meeting_reader');
assert.deepEqual(JSON.parse(readFileSync(writtenMeeting.mcpPath, 'utf8')), { mcpServers: {} });
assert.deepEqual(
  writtenMeeting.skillPaths.map((skillPath) => path.relative(writtenMeeting.workdir, skillPath)).sort(),
  ['read-caption', 'split-long-text']
    .map((name) => path.join('.claude', 'skills', name, 'SKILL.md'))
    .sort(),
);
assert.equal(
  readFileSync(path.join(meetingsDir, '.claude', 'skills', 'read-caption', 'SKILL.md'), 'utf8'),
  captionSkill.body,
);
const replacedByQuality = await writeClaudeMcpConfig(meetingsDir, 'quality');
assert.equal(
  existsSync(path.join(meetingsDir, '.claude', 'skills', 'read-caption', 'SKILL.md')),
  false,
);
assert.equal(
  existsSync(path.join(meetingsDir, '.claude', 'skills', 'split-long-text', 'SKILL.md')),
  false,
);
assert.equal(replacedByQuality.skillPaths.length, 1);

assert.throws(() => resolveClaudeMcp('   '), /empty/);
await assert.rejects(() => writeClaudeMcpConfig(homedir(), 'designer'), /user home/);
await assert.rejects(
  () => writeClaudeMcpConfig(path.join(homedir(), '.claude'), 'designer'),
  /user home/,
);
await assert.rejects(
  () => writeClaudeMcpConfig(path.join(homedir(), 'skills'), 'engineer'),
  /user home/,
);
assert.equal(existsSync(path.join(homedir(), '.claude', 'skills', 'browser-testing', 'SKILL.md')), false);
assert.equal(existsSync(path.join(homedir(), 'skills', 'browser-testing', 'SKILL.md')), false);

const startAllPath = fileURLToPath(new URL('../../../scripts/start-all.sh', import.meta.url));
const startAll = readFileSync(startAllPath, 'utf8');
assert.match(startAll, /write_claude_mcp "\$bot_id" "\$workdir"/);
assert.match(
  startAll,
  /taobots\/claude-code-bot\/scripts\/write-mcp-config\.ts/,
);
assert.doesNotMatch(startAll, /git-mcp/);
const startFn = startAll.slice(startAll.indexOf('start_claude() {'));
const startBody = startFn.slice(0, startFn.indexOf('\nif (( start_english_bots ));'));
const writeAt = startBody.indexOf('write_claude_mcp');
const npmAt = startBody.indexOf('npm --prefix');
assert.ok(writeAt !== -1 && npmAt !== -1 && writeAt < npmAt, 'MCP config is written before the Claude process starts');

process.stdout.write('mcp-config ok\n');
