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
  parseClaudeMcpCapabilities,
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

function skillNames(resolved: { skills: { name: string }[] }): string[] {
  return resolved.skills.map((item) => item.name);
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

const designerCaps = ['interaction and screens', 'interface implementation', 'states and copy'];
const engineerCaps = ['end-to-end implementation', 'running product', 'operational self-checks'];
const testerCaps = ['risk and checks', 'evidence and repro', 'acceptance verdict'];
const productCaps = ['problem framing and scope', 'outcome and success', 'product implementation'];
const architectCaps = ['system boundaries', 'data and contracts', 'structural implementation'];
const captionCaps = ['meeting text', 'caption and transcript intake'];
const watchCaps = ['screenshot watch', 'screenshot handoff'];
const textSplitCaps = ['writeup text'];
const chineseCaps = ['Chinese wording of the meeting text'];
const questionCaps = ['questions to ask now'];
const clashCaps = ['clash with the product being built'];

const designerRole = resolveClaudeMcp('bot_seed_designer', designerCaps);
assert.equal(designerRole.slug, 'designer');
assert.deepEqual(server(designerRole.config, 'playwright'), playwright);
assert.equal(server(designerRole.config, 'context7'), undefined);
assert.equal(server(designerRole.config, 'fetch'), undefined);

const engineer = resolveClaudeMcp('engineer', engineerCaps);
assert.deepEqual(server(engineer.config, 'playwright'), playwright);
assert.deepEqual(server(engineer.config, 'context7'), context7);
assert.equal(server(engineer.config, 'fetch'), undefined);

const tester = resolveClaudeMcp('bot_seed_tester', testerCaps);
assert.equal(tester.slug, 'tester');
assert.deepEqual(server(tester.config, 'playwright'), playwright);
assert.equal(server(tester.config, 'context7'), undefined);
assert.deepEqual(server(designerRole.config, 'playwright'), server(engineer.config, 'playwright'));
assert.deepEqual(Object.keys(engineer.config.mcpServers), ['playwright', 'context7']);

const product = resolveClaudeMcp('product', productCaps);
assert.deepEqual(server(product.config, 'fetch'), fetchServer);
assert.equal(server(product.config, 'playwright'), undefined);
assert.equal(server(product.config, 'context7'), undefined);

const architect = resolveClaudeMcp('architect', architectCaps);
assert.deepEqual(server(architect.config, 'fetch'), fetchServer);
assert.deepEqual(server(architect.config, 'context7'), context7);
assert.equal(server(architect.config, 'playwright'), undefined);

for (const slug of ['reader', 'questioner', 'interface_designer', 'developer', 'quality', 'han']) {
  const resolved = resolveClaudeMcp(slug);
  assert.deepEqual(resolved.config.mcpServers, {}, slug);
  assert.deepEqual(resolved.skills, [], slug);
  assert.equal(formatClaudeMcpSummary(resolved), '(none) | skills: (none)', slug);
}

const captionReader = resolveClaudeMcp('bot_seed_caption_reader', captionCaps);
const watchBot = resolveClaudeMcp('watcher', watchCaps);
const textReader = resolveClaudeMcp('text_reader', textSplitCaps);
const chinese = resolveClaudeMcp('bot_seed_minutes_translator', chineseCaps);
const questioner = resolveClaudeMcp('inquirer', questionCaps);
const clash = resolveClaudeMcp('taobot_conflict', clashCaps);
assert.equal(captionReader.slug, 'caption-reader');
assert.equal(chinese.slug, 'minutes-translator');
assert.deepEqual(captionReader.config.mcpServers, {});
assert.deepEqual(textReader.config.mcpServers, {});
assert.deepEqual(chinese.config.mcpServers, {});
assert.deepEqual(questioner.config.mcpServers, {});
assert.deepEqual(clash.config.mcpServers, {});
assert.deepEqual(skillNames(captionReader), ['read-caption', 'split-long-text']);
assert.deepEqual(skillNames(watchBot), ['read-caption']);
assert.deepEqual(skillNames(textReader), ['read-text', 'split-long-text']);
assert.deepEqual(skillNames(chinese), ['read-text', 'split-long-text']);
assert.deepEqual(skillNames(questioner), ['read-text']);
assert.deepEqual(skillNames(clash), ['read-text', 'read-the-product']);
assert.equal(chinese.skills[0]?.body, textReader.skills[0]?.body);
assert.equal(chinese.skills[1]?.body, captionReader.skills[1]?.body);
assert.equal(
  formatClaudeMcpSummary(captionReader),
  '(none) | skills: read-caption, split-long-text',
);

const captionSkill = captionReader.skills[0];
const splitSkill = captionReader.skills[1];
const productSkill = clash.skills[1];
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

for (const resolved of [captionReader, watchBot, textReader, chinese, questioner, clash]) {
  const blob = `${JSON.stringify(resolved.config)}\n${resolved.skills.map((item) => item.body).join('\n')}`.toLowerCase();
  assert.equal(blob.includes('playwright'), false, resolved.slug);
  assert.equal(blob.includes('a11y'), false, resolved.slug);
  assert.equal(blob.includes('accessibility'), false, resolved.slug);
  assert.equal(blob.includes('git-mcp'), false, resolved.slug);
  assert.equal(blob.includes('git_mcp'), false, resolved.slug);
  assertNoGit(resolved.config);
}

assert.deepEqual(skillNames(designerRole), ['browser-testing']);
assert.deepEqual(skillNames(engineer), ['browser-testing', 'current-library-docs']);
assert.deepEqual(skillNames(tester), ['browser-testing']);
assert.deepEqual(skillNames(product), ['fetch-a-page']);
assert.deepEqual(skillNames(architect), ['fetch-a-page', 'current-library-docs']);

const designerSkill = designerRole.skills[0];
const testerSkill = tester.skills[0];
const engineerDocs = engineer.skills[1];
assert.ok(designerSkill);
assert.ok(testerSkill);
assert.ok(engineerDocs);
assert.equal(designerSkill.body, engineer.skills[0]?.body);
assert.notEqual(designerSkill.body, testerSkill.body);
assert.match(designerSkill.body, /browser_navigate/);
assert.match(designerSkill.body, /browser_take_screenshot/);
assert.doesNotMatch(designerSkill.body, /browser_start_video/);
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
  designerRole,
  captionReader,
  textReader,
  questioner,
  clash,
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

for (const resolved of [product, architect, engineer, tester, designerRole]) {
  assertNoGit(resolved.config);
}

const playwrightSummary = `playwright=npx -y @playwright/mcp@latest --config ./${CLAUDE_PLAYWRIGHT_MCP_CONFIG_REL} --caps=devtools,testing`;
assert.equal(
  formatClaudeMcpSummary(designerRole),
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

assert.deepEqual(parseClaudeMcpCapabilities('meeting text, caption and transcript intake'), [
  'meeting text',
  'caption and transcript intake',
]);
assert.deepEqual(parseClaudeMcpCapabilities('["design text"]'), ['design text']);

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-mcp-'));
const writtenTester = await writeClaudeMcpConfig(dir, 'tester', testerCaps);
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

const rewritten = await writeClaudeMcpConfig(dir, 'engineer', engineerCaps);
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
assert.equal(rewrittenBrowser, designerSkill.body);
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

const captionDir = mkdtempSync(path.join(tmpdir(), 'chatao-mcp-caption-'));
const writtenCaption = await writeClaudeMcpConfig(captionDir, 'caption-reader', captionCaps);
assert.deepEqual(JSON.parse(readFileSync(writtenCaption.mcpPath, 'utf8')), { mcpServers: {} });
assert.equal(writtenCaption.playwrightConfigPath, null);
assert.deepEqual(
  writtenCaption.skillPaths.map((skillPath) => path.relative(writtenCaption.workdir, skillPath)).sort(),
  ['read-caption', 'split-long-text']
    .map((name) => path.join('.claude', 'skills', name, 'SKILL.md'))
    .sort(),
);
assert.equal(
  readFileSync(path.join(captionDir, '.claude', 'skills', 'read-caption', 'SKILL.md'), 'utf8'),
  captionSkill.body,
);
const replacedByTester = await writeClaudeMcpConfig(captionDir, 'tester', testerCaps);
assert.equal(
  existsSync(path.join(captionDir, '.claude', 'skills', 'read-caption', 'SKILL.md')),
  false,
);
assert.equal(
  existsSync(path.join(captionDir, '.claude', 'skills', 'split-long-text', 'SKILL.md')),
  false,
);
assert.equal(replacedByTester.skillPaths.length, 1);
assert.deepEqual(
  JSON.parse(readFileSync(path.join(captionDir, CLAUDE_PLAYWRIGHT_MCP_CONFIG_REL), 'utf8')),
  PLAYWRIGHT_MCP_CONFIG,
);

const designerDir = mkdtempSync(path.join(tmpdir(), 'chatao-mcp-designer-'));
const writtenDesigner = await writeClaudeMcpConfig(designerDir, 'bot_seed_designer', designerCaps);
assert.deepEqual(JSON.parse(readFileSync(writtenDesigner.mcpPath, 'utf8')), designerRole.config);
assert.deepEqual(
  JSON.parse(readFileSync(path.join(designerDir, CLAUDE_PLAYWRIGHT_MCP_CONFIG_REL), 'utf8')),
  PLAYWRIGHT_MCP_CONFIG,
);

const productDir = mkdtempSync(path.join(tmpdir(), 'chatao-mcp-product-'));
const writtenProduct = await writeClaudeMcpConfig(productDir, 'product', productCaps);
assert.equal(writtenProduct.playwrightConfigPath, null);
assert.equal(existsSync(path.join(productDir, CLAUDE_PLAYWRIGHT_MCP_CONFIG_REL)), false);
assert.equal(server(writtenProduct.config, 'playwright'), undefined);

assert.throws(() => resolveClaudeMcp('   '), /empty/);
await assert.rejects(() => writeClaudeMcpConfig(homedir(), 'interface'), /user home/);
await assert.rejects(
  () => writeClaudeMcpConfig(path.join(homedir(), '.claude'), 'interface'),
  /user home/,
);
await assert.rejects(
  () => writeClaudeMcpConfig(path.join(homedir(), 'skills'), 'engineer', engineerCaps),
  /user home/,
);
assert.equal(existsSync(path.join(homedir(), '.claude', 'skills', 'browser-testing', 'SKILL.md')), false);
assert.equal(existsSync(path.join(homedir(), 'skills', 'browser-testing', 'SKILL.md')), false);

const startAllPath = fileURLToPath(new URL('../../../scripts/start-all-impl.sh', import.meta.url));
const startAll = readFileSync(startAllPath, 'utf8');
assert.doesNotMatch(startAll, /start_claude/);
assert.doesNotMatch(startAll, /BOOTSTRAP_ROOMS/);
assert.doesNotMatch(startAll, /git-mcp/);
const gitignore = readFileSync(fileURLToPath(new URL('../../../.gitignore', import.meta.url)), 'utf8');
assert.match(gitignore, /^playwright-recordings\/$/m);

process.stdout.write('mcp-config ok\n');
