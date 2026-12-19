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
  CLAUDE_PLAYWRIGHT_MCP_CONFIG_REL,
  MANAGED_CLAUDE_SKILL_NAMES,
  PLAYWRIGHT_MCP_CONFIG,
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
  args: [
    '-y',
    '@playwright/mcp@latest',
    '--config',
    `./${CLAUDE_PLAYWRIGHT_MCP_CONFIG_REL}`,
    '--caps=devtools,testing',
  ],
};
const fetchServer: ClaudeMcpServerSpec = {
  type: 'stdio',
  command: 'npx',
  args: ['-y', 'mcp-fetch-server@2.0.1'],
};
const context7: ClaudeMcpServerSpec = {
  type: 'stdio',
  command: 'npx',
  args: ['-y', '@upstash/context7-mcp'],
};

const interfaceRole = resolveClaudeMcp('bot_seed_interface_designer');
assert.equal(interfaceRole.role, 'interface_designer');
assert.equal(interfaceRole.slug, 'interface_designer');
assert.deepEqual(server(interfaceRole.config, 'playwright'), playwright);
assert.equal(server(interfaceRole.config, 'context7'), undefined);
assert.equal(server(interfaceRole.config, 'fetch'), undefined);

const engineer = resolveClaudeMcp('engineer');
assert.equal(engineer.role, 'engineer');
assert.deepEqual(server(engineer.config, 'playwright'), playwright);
assert.deepEqual(server(engineer.config, 'context7'), context7);
assert.equal(server(engineer.config, 'fetch'), undefined);

const tester = resolveClaudeMcp('bot_seed_tester');
assert.equal(tester.role, 'tester');
assert.equal(tester.slug, 'tester');
assert.deepEqual(server(tester.config, 'playwright'), playwright);
assert.equal(server(tester.config, 'context7'), undefined);
assert.deepEqual(server(interfaceRole.config, 'playwright'), server(engineer.config, 'playwright'));
assert.deepEqual(Object.keys(engineer.config.mcpServers), ['playwright', 'context7']);

const product = resolveClaudeMcp('product');
assert.equal(product.role, 'product');
assert.deepEqual(server(product.config, 'fetch'), fetchServer);
assert.equal(server(product.config, 'playwright'), undefined);
assert.equal(server(product.config, 'context7'), undefined);

for (const slug of [
  'reader',
  'questioner',
  'designer',
  'developer',
  'quality',
  'bot_seed_reader',
  'bot_seed_questioner',
  'bot_seed_designer',
  'bot_seed_developer',
  'taobot_designer',
  'taobot_developer',
  'bot_seed_chinese',
  'han',
]) {
  const resolved = resolveClaudeMcp(slug);
  assert.equal(resolved.role, null, slug);
  assert.deepEqual(resolved.config.mcpServers, {}, slug);
  assert.deepEqual(resolved.skills, [], slug);
  assert.equal(formatClaudeMcpSummary(resolved), '(none) | skills: (none)', slug);
}

const architect = resolveClaudeMcp('architect');
assert.equal(architect.role, 'architect');
assert.deepEqual(server(architect.config, 'fetch'), fetchServer);
assert.deepEqual(server(architect.config, 'context7'), context7);
assert.equal(server(architect.config, 'playwright'), undefined);

const meetingReader = resolveClaudeMcp('bot_seed_meeting_reader');
const reviewReader = resolveClaudeMcp('review_reader');
const designReader = resolveClaudeMcp('bot_seed_design_reader');
const designQuestioner = resolveClaudeMcp('design_questioner');
const designCommenter = resolveClaudeMcp('taobot_design_commenter');
const pullsReader = resolveClaudeMcp('bot_seed_pulls_reader');
const pullsQuestioner = resolveClaudeMcp('pulls_questioner');
const pullsCommenter = resolveClaudeMcp('taobot_pulls_commenter');
assert.notEqual(meetingReader.slug, reviewReader.slug);
assert.notEqual(reviewReader.slug, designReader.slug);
assert.notEqual(meetingReader.slug, designReader.slug);
assert.notEqual(pullsReader.slug, designReader.slug);
assert.notEqual(pullsReader.slug, reviewReader.slug);
assert.notEqual(pullsReader.slug, meetingReader.slug);
assert.equal(designReader.slug, 'design_reader');
assert.equal(designQuestioner.slug, 'design_questioner');
assert.equal(designCommenter.slug, 'design_commenter');
assert.equal(pullsReader.slug, 'pulls_reader');
assert.equal(pullsQuestioner.slug, 'pulls_questioner');
assert.equal(pullsCommenter.slug, 'pulls_commenter');
const interpreter = resolveClaudeMcp('interpreter');
const conflict = resolveClaudeMcp('taobot_conflict');
assert.equal(meetingReader.role, null);
assert.equal(reviewReader.role, null);
assert.equal(designReader.role, null);
assert.equal(designQuestioner.role, null);
assert.equal(designCommenter.role, null);
assert.equal(pullsReader.role, null);
assert.equal(pullsQuestioner.role, null);
assert.equal(pullsCommenter.role, null);
assert.deepEqual(meetingReader.config.mcpServers, {});
assert.deepEqual(reviewReader.config.mcpServers, {});
assert.deepEqual(designReader.config.mcpServers, {});
assert.deepEqual(designQuestioner.config.mcpServers, {});
assert.deepEqual(designCommenter.config.mcpServers, {});
assert.deepEqual(pullsReader.config.mcpServers, {});
assert.deepEqual(pullsQuestioner.config.mcpServers, {});
assert.deepEqual(pullsCommenter.config.mcpServers, {});
assert.deepEqual(interpreter.config.mcpServers, {});
assert.deepEqual(conflict.config.mcpServers, {});
assert.deepEqual(skillNames(meetingReader), ['read-caption', 'split-long-text']);
assert.deepEqual(skillNames(reviewReader), ['read-text', 'split-long-text']);
assert.deepEqual(skillNames(designReader), ['read-text', 'split-long-text']);
assert.deepEqual(skillNames(designQuestioner), ['read-text']);
assert.deepEqual(skillNames(designCommenter), ['read-text']);
assert.deepEqual(skillNames(pullsReader), ['read-text', 'split-long-text']);
assert.deepEqual(skillNames(pullsQuestioner), ['read-text']);
assert.deepEqual(skillNames(pullsCommenter), ['read-text']);
assert.equal(designReader.skills[0]?.body, reviewReader.skills[0]?.body);
assert.equal(designReader.skills[1]?.body, reviewReader.skills[1]?.body);
assert.equal(pullsReader.skills[0]?.body, designReader.skills[0]?.body);
assert.equal(pullsReader.skills[1]?.body, designReader.skills[1]?.body);
assert.equal(designQuestioner.skills[0]?.body, resolveClaudeMcp('gaps').skills[0]?.body);
assert.equal(designCommenter.skills[0]?.body, designQuestioner.skills[0]?.body);
assert.equal(pullsQuestioner.skills[0]?.body, designQuestioner.skills[0]?.body);
assert.equal(pullsCommenter.skills[0]?.body, designCommenter.skills[0]?.body);
assert.deepEqual(skillNames(interpreter), ['read-text']);
assert.deepEqual(skillNames(resolveClaudeMcp('registrar')), ['read-text']);
assert.deepEqual(skillNames(resolveClaudeMcp('tracker')), ['read-text']);
assert.deepEqual(skillNames(resolveClaudeMcp('inquirer')), ['read-text']);
const translator = resolveClaudeMcp('bot_seed_minutes_translator');
const translatorSlug = resolveClaudeMcp('minutes-translator');
assert.equal(translator.slug, 'minutes-translator');
assert.equal(translatorSlug.slug, 'minutes-translator');
assert.equal(translator.role, null);
assert.deepEqual(translator.config.mcpServers, {});
assert.deepEqual(skillNames(translator), ['read-text', 'split-long-text']);
assert.deepEqual(skillNames(translatorSlug), ['read-text', 'split-long-text']);
assert.equal(translator.skills[1]?.body, meetingReader.skills[1]?.body);
assert.equal(translator.skills[0]?.body, resolveClaudeMcp('interpreter').skills[0]?.body);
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
for (const resolved of [
  meetingReader,
  reviewReader,
  interpreter,
  conflict,
  translator,
  designReader,
  designQuestioner,
  designCommenter,
  pullsReader,
  pullsQuestioner,
  pullsCommenter,
]) {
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

assert.deepEqual(skillNames(interfaceRole), ['browser-testing']);
assert.deepEqual(skillNames(engineer), ['browser-testing', 'current-library-docs']);
assert.deepEqual(skillNames(tester), ['browser-testing']);
assert.deepEqual(skillNames(product), ['fetch-a-page']);
assert.deepEqual(skillNames(architect), ['fetch-a-page', 'current-library-docs']);

const interfaceSkill = interfaceRole.skills[0];
const testerSkill = tester.skills[0];
const engineerDocs = engineer.skills[1];
assert.ok(interfaceSkill);
assert.ok(testerSkill);
assert.ok(engineerDocs);
assert.equal(interfaceSkill.body, engineer.skills[0]?.body);
assert.notEqual(interfaceSkill.body, testerSkill.body);
assert.match(interfaceSkill.body, /browser_navigate/);
assert.match(interfaceSkill.body, /browser_take_screenshot/);
assert.doesNotMatch(interfaceSkill.body, /browser_start_video/);
assert.match(testerSkill.body, /browser_start_video/);
assert.match(testerSkill.body, /browser_stop_video/);
assert.match(testerSkill.body, /browser_verify_text_visible/);
assert.match(testerSkill.body, /caps are already enabled/);
assert.match(testerSkill.body, /\.webm/);
assert.match(product.skills[0]?.body ?? '', /fetch_markdown/);
assert.match(engineerDocs.body, /resolve-library-id/);
assert.match(engineerDocs.body, /query-docs/);
assert.equal(architect.skills[1]?.body, engineerDocs.body);

for (const resolved of [
  product,
  architect,
  engineer,
  tester,
  interfaceRole,
  meetingReader,
  reviewReader,
  interpreter,
  conflict,
  designReader,
  designQuestioner,
  designCommenter,
  pullsReader,
  pullsQuestioner,
  pullsCommenter,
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

for (const resolved of [product, architect, engineer, tester, interfaceRole]) {
  assertNoGit(resolved.config);
}

const playwrightSummary = `playwright=npx -y @playwright/mcp@latest --config ./${CLAUDE_PLAYWRIGHT_MCP_CONFIG_REL} --caps=devtools,testing`;
assert.equal(
  formatClaudeMcpSummary(interfaceRole),
  `${playwrightSummary} | skills: browser-testing`,
);
assert.equal(
  formatClaudeMcpSummary(engineer),
  `${playwrightSummary}; context7=npx -y @upstash/context7-mcp | skills: browser-testing, current-library-docs`,
);
assert.equal(
  formatClaudeMcpSummary(tester),
  `${playwrightSummary} | skills: browser-testing`,
);
assert.equal(
  formatClaudeMcpSummary(product),
  'fetch=npx -y mcp-fetch-server@2.0.1 | skills: fetch-a-page',
);
assert.equal(
  formatClaudeMcpSummary(architect),
  'fetch=npx -y mcp-fetch-server@2.0.1; context7=npx -y @upstash/context7-mcp | skills: fetch-a-page, current-library-docs',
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
assert.equal(writtenTester.playwrightConfigPath, path.join(dir, CLAUDE_PLAYWRIGHT_MCP_CONFIG_REL));
assert.deepEqual(
  JSON.parse(readFileSync(writtenTester.playwrightConfigPath, 'utf8')),
  PLAYWRIGHT_MCP_CONFIG,
);
assert.equal(
  path.relative(writtenTester.workdir, writtenTester.approvalPath),
  path.join('.claude', 'settings.local.json'),
);

const rewritten = await writeClaudeMcpConfig(dir, 'engineer');
const replaced = JSON.parse(readFileSync(rewritten.mcpPath, 'utf8')) as ClaudeMcpConfig;
assert.deepEqual(replaced, engineer.config);
assert.deepEqual(server(replaced, 'playwright'), playwright);
assert.deepEqual(server(replaced, 'context7'), context7);
assert.equal(rewritten.playwrightConfigPath, path.join(dir, CLAUDE_PLAYWRIGHT_MCP_CONFIG_REL));
assert.deepEqual(
  JSON.parse(readFileSync(rewritten.playwrightConfigPath, 'utf8')),
  PLAYWRIGHT_MCP_CONFIG,
);
assert.deepEqual(
  JSON.parse(readFileSync(rewritten.approvalPath, 'utf8')),
  rewritten.approval,
);
const rewrittenBrowser = readFileSync(
  path.join(dir, '.claude', 'skills', 'browser-testing', 'SKILL.md'),
  'utf8',
);
assert.equal(rewrittenBrowser, interfaceSkill.body);
assert.doesNotMatch(rewrittenBrowser, /browser_start_video/);
assert.equal(
  readFileSync(path.join(dir, '.claude', 'skills', 'current-library-docs', 'SKILL.md'), 'utf8'),
  engineerDocs.body,
);

const cleared = await writeClaudeMcpConfig(dir, 'reader');
assert.deepEqual(cleared.skillPaths, []);
assert.equal(cleared.playwrightConfigPath, null);
assert.equal(existsSync(path.join(dir, CLAUDE_PLAYWRIGHT_MCP_CONFIG_REL)), false);
assert.deepEqual(JSON.parse(readFileSync(cleared.mcpPath, 'utf8')), { mcpServers: {} });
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
assert.equal(writtenReader.playwrightConfigPath, null);
assert.equal(existsSync(path.join(readerDir, CLAUDE_PLAYWRIGHT_MCP_CONFIG_REL)), false);

const meetingsDir = mkdtempSync(path.join(tmpdir(), 'chatao-mcp-meetings-'));
const writtenMeeting = await writeClaudeMcpConfig(meetingsDir, 'bot_seed_meeting_reader');
assert.deepEqual(JSON.parse(readFileSync(writtenMeeting.mcpPath, 'utf8')), { mcpServers: {} });
assert.equal(writtenMeeting.playwrightConfigPath, null);
assert.equal(existsSync(path.join(meetingsDir, CLAUDE_PLAYWRIGHT_MCP_CONFIG_REL)), false);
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
const replacedByTester = await writeClaudeMcpConfig(meetingsDir, 'tester');
assert.equal(
  existsSync(path.join(meetingsDir, '.claude', 'skills', 'read-caption', 'SKILL.md')),
  false,
);
assert.equal(
  existsSync(path.join(meetingsDir, '.claude', 'skills', 'split-long-text', 'SKILL.md')),
  false,
);
assert.equal(replacedByTester.skillPaths.length, 1);
assert.deepEqual(
  JSON.parse(readFileSync(path.join(meetingsDir, CLAUDE_PLAYWRIGHT_MCP_CONFIG_REL), 'utf8')),
  PLAYWRIGHT_MCP_CONFIG,
);

const interfaceDir = mkdtempSync(path.join(tmpdir(), 'chatao-mcp-interface-'));
const writtenInterface = await writeClaudeMcpConfig(interfaceDir, 'bot_seed_interface_designer');
assert.deepEqual(JSON.parse(readFileSync(writtenInterface.mcpPath, 'utf8')), interfaceRole.config);
assert.deepEqual(
  JSON.parse(readFileSync(path.join(interfaceDir, CLAUDE_PLAYWRIGHT_MCP_CONFIG_REL), 'utf8')),
  PLAYWRIGHT_MCP_CONFIG,
);

const productDir = mkdtempSync(path.join(tmpdir(), 'chatao-mcp-product-'));
const writtenProduct = await writeClaudeMcpConfig(productDir, 'product');
assert.equal(writtenProduct.playwrightConfigPath, null);
assert.equal(existsSync(path.join(productDir, CLAUDE_PLAYWRIGHT_MCP_CONFIG_REL)), false);
assert.equal(server(writtenProduct.config, 'playwright'), undefined);

for (const slug of [
  'architect',
  'bot_seed_meeting_reader',
  'minutes-translator',
  'review_reader',
  'gaps',
  'conflict',
  'design_reader',
  'design_questioner',
  'design_commenter',
  'pulls_reader',
  'pulls_questioner',
  'pulls_commenter',
  'han',
]) {
  const resolved = resolveClaudeMcp(slug);
  assert.equal(server(resolved.config, 'playwright'), undefined, slug);
  const args = Object.values(resolved.config.mcpServers).flatMap((spec) => spec.args);
  assert.equal(args.includes(`./${CLAUDE_PLAYWRIGHT_MCP_CONFIG_REL}`), false, slug);
}

assert.throws(() => resolveClaudeMcp('   '), /empty/);
await assert.rejects(() => writeClaudeMcpConfig(homedir(), 'interface'), /user home/);
await assert.rejects(
  () => writeClaudeMcpConfig(path.join(homedir(), '.claude'), 'interface'),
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
assert.match(
  startAll,
  /interface_designer → npx -y @playwright\/mcp@latest --config \.\/playwright-mcp\.config\.json --caps=devtools,testing/,
);
assert.match(
  startAll,
  /engineer  → npx -y @playwright\/mcp@latest --config \.\/playwright-mcp\.config\.json --caps=devtools,testing/,
);
assert.match(
  startAll,
  /tester    → npx -y @playwright\/mcp@latest --config \.\/playwright-mcp\.config\.json --caps=devtools,testing/,
);
const gitignore = readFileSync(fileURLToPath(new URL('../../../.gitignore', import.meta.url)), 'utf8');
assert.match(gitignore, /^playwright-recordings\/$/m);
const startFn = startAll.slice(startAll.indexOf('start_claude() {'));
const startBody = startFn.slice(0, startFn.indexOf('\nif (( start_glass_bots ));'));
const writeAt = startBody.indexOf('write_claude_mcp');
const npmAt = startBody.indexOf('npm --prefix');
assert.ok(writeAt !== -1 && npmAt !== -1 && writeAt < npmAt, 'MCP config is written before the Claude process starts');

process.stdout.write('mcp-config ok\n');
