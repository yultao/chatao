/**
 * Per-bot Claude Code MCP config.
 *
 * Each Claude process gets its own project config in its workdir
 * (`.mcp.json`) and the matching project skills
 * (`<workdir>/.claude/skills/<name>/SKILL.md`) before `claude -p` runs.
 * Claude Code loads both from the workdir cwd. Skills say how to use that
 * bot's MCP servers. Duty stays on the server. Nothing is written to
 * `~/.claude` or `~/skills`. There are no API keys and no git MCP — the
 * Claude Code shell already has git.
 *
 * Tools follow this bot's own capability tags. A slug is only this
 * process identity after `bot_seed_` / `taobot_` prefixes are stripped.
 * Unknown capabilities get an empty server map and no skills.
 */
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

/** Project MCP file Claude Code reads from the workdir (cwd). */
export const CLAUDE_PROJECT_MCP_REL = '.mcp.json';

/**
 * Browser config for the Playwright MCP server. Written next to `.mcp.json`
 * only for bots that already run Playwright. The server loads it via
 * `--config ./playwright-mcp.config.json` and `--caps=devtools,testing`.
 */
export const CLAUDE_PLAYWRIGHT_MCP_CONFIG_REL = 'playwright-mcp.config.json';

export const PLAYWRIGHT_MCP_CONFIG = {
  browser: {
    browserName: 'webkit',
    isolated: true,
    contextOptions: {
      viewport: { width: 1280, height: 800 },
      recordVideo: {
        dir: './playwright-recordings',
        size: { width: 1280, height: 800 },
      },
    },
  },
  outputDir: './playwright-recordings',
} as const;

/**
 * Local project settings in the workdir. Approves the servers in `.mcp.json`
 * (`enableAllProjectMcpServers` / `enabledMcpjsonServers`) so a trusted
 * session in that workdir does not leave them pending. `claude -p` also
 * loads project servers without an approval prompt.
 */
export const CLAUDE_PROJECT_MCP_APPROVAL_REL = '.claude/settings.local.json';

/** Project skills live in the bot workdir, one folder per skill. */
export const CLAUDE_PROJECT_SKILLS_REL = join('.claude', 'skills');

/** Skill folders this writer creates and may remove. It does not touch others. */
export const MANAGED_CLAUDE_SKILL_NAMES = [
  'browser-testing',
  'fetch-a-page',
  'current-library-docs',
  'read-caption',
  'read-text',
  'split-long-text',
  'read-the-product',
] as const;

export type ManagedClaudeSkillName = (typeof MANAGED_CLAUDE_SKILL_NAMES)[number];

export type ClaudeMcpServerSpec = {
  type: 'stdio';
  command: string;
  args: string[];
};

export type ClaudeMcpConfig = {
  mcpServers: Record<string, ClaudeMcpServerSpec>;
};

export type ClaudeMcpApproval = {
  enableAllProjectMcpServers: true;
  enabledMcpjsonServers: string[];
};

export type ClaudeSkillFile = {
  name: ManagedClaudeSkillName;
  /** Path relative to the bot workdir. */
  relativePath: string;
  body: string;
};

const PLAYWRIGHT: ClaudeMcpServerSpec = {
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

const FETCH_SERVER: ClaudeMcpServerSpec = {
  type: 'stdio',
  command: 'npx',
  args: ['-y', 'mcp-fetch-server@2.0.1'],
};

const CONTEXT7: ClaudeMcpServerSpec = {
  type: 'stdio',
  command: 'npx',
  args: ['-y', '@upstash/context7-mcp'],
};

function copyServer(spec: ClaudeMcpServerSpec): ClaudeMcpServerSpec {
  return { type: spec.type, command: spec.command, args: [...spec.args] };
}

function skillFile(name: ManagedClaudeSkillName, description: string, instructions: string): ClaudeSkillFile {
  return {
    name,
    relativePath: join(CLAUDE_PROJECT_SKILLS_REL, name, 'SKILL.md'),
    body: `---\nname: ${name}\ndescription: ${description}\n---\n\n${instructions.trim()}\n`,
  };
}

const BROWSER_TESTING = skillFile(
  'browser-testing',
  'Open the running app in the Playwright browser, act on it, and take a screenshot.',
  `Use the playwright MCP server.

1. browser_navigate to the running app URL.
2. browser_snapshot, then browser_click or browser_type using the snapshot refs.
3. browser_take_screenshot after the action that matters.
4. Report the URL, the action, and what the screenshot shows.`,
);

const BROWSER_TESTING_WITH_RECORDING = skillFile(
  'browser-testing',
  'Open the running app in the Playwright browser, act on it, screenshot it, and record the flow.',
  `Use the playwright MCP server. Devtools and testing caps are already enabled.

1. browser_start_video before the flow.
2. browser_navigate to the running app URL.
3. browser_snapshot, then browser_click or browser_type using the snapshot refs.
4. browser_verify_text_visible or browser_verify_element_visible for a check.
5. browser_take_screenshot after the action that matters.
6. browser_stop_video and keep the saved .webm path with the screenshot.
7. Report the URL, the action, the screenshot, and the video path.`,
);

const FETCH_A_PAGE = skillFile(
  'fetch-a-page',
  'Fetch a URL as text with the fetch MCP server. Use when you need the contents of a page.',
  `Use the fetch MCP server.

1. Call fetch_markdown (or fetch_readable for article pages) with the page URL.
2. Use the returned text. Do not describe a page you did not fetch.`,
);

const CURRENT_LIBRARY_DOCS = skillFile(
  'current-library-docs',
  'Look up current library documentation with the context7 MCP server before calling an API.',
  `Use the context7 MCP server.

1. resolve-library-id for the package you are about to call.
2. query-docs for that library id, limited to the API you need.
3. Follow the fetched docs when they disagree with memory.`,
);

const READ_CAPTION = skillFile(
  'read-caption',
  'Turn a caption screenshot into text with Claude Read. A transcript file is already text.',
  `Use Claude's Read tool. No extra server.

1. An image, or a path to an image, is a caption screenshot. Read it and write down the words on the screen.
2. A transcript, or a path to a text file, is already text. Read the file. Do not treat it as an image.
3. Keep the words. Do not shorten them in this step.`,
);

const READ_TEXT = skillFile(
  'read-text',
  'Read a text file with Claude Read. Text already in the message needs no file.',
  `Use Claude's Read tool. No extra server.

1. If the message names a file path, Read that file.
2. If the text is already in the message, use that text.
3. Keep the words.`,
);

const SPLIT_LONG_TEXT = skillFile(
  'split-long-text',
  'Put long text into files with the shell, by size. Short text stays as text.',
  `Use the shell. No extra server.

Count the characters of the full text.

- Under 4000 characters: the reply is the text. Write no file.
- From 4000 through 24000 characters: write one UTF-8 file in the current directory. The reply is that file's absolute path.
- Over 24000 characters: split on blank lines into parts of at most 12000 characters, in order. Write each part to its own file. The reply is those absolute paths, in order.

Never put text of 4000 characters or more into the reply.`,
);

const READ_THE_PRODUCT = skillFile(
  'read-the-product',
  'See the product already being built, with Claude Read and the shell.',
  `Use Claude's Read tool and the shell. No extra server.

1. Use the shell to list the project files.
2. Read the files that show what the product already does.`,
);

function normalizeCaps(capabilities: readonly string[]): string[] {
  return capabilities.map((item) => item.trim().toLowerCase()).filter(Boolean);
}

function hasCap(caps: readonly string[], ...needles: string[]): boolean {
  return needles.some((needle) => caps.includes(needle.toLowerCase()));
}

function serversForCapabilities(caps: readonly string[]): Record<string, ClaudeMcpServerSpec> {
  const servers: Record<string, ClaudeMcpServerSpec> = {};
  const browser =
    hasCap(caps, 'interaction and screens', 'interface implementation') ||
    hasCap(caps, 'end-to-end implementation', 'running product') ||
    hasCap(caps, 'risk and checks', 'acceptance verdict');
  const docs =
    hasCap(caps, 'end-to-end implementation') ||
    hasCap(caps, 'system boundaries', 'data and contracts', 'structural implementation');
  const fetch =
    hasCap(caps, 'problem framing and scope', 'outcome and success', 'product implementation') ||
    hasCap(caps, 'system boundaries', 'data and contracts', 'structural implementation');
  if (browser) servers.playwright = copyServer(PLAYWRIGHT);
  if (fetch) servers.fetch = copyServer(FETCH_SERVER);
  if (docs) servers.context7 = copyServer(CONTEXT7);
  return servers;
}

function skillsForCapabilities(caps: readonly string[]): ClaudeSkillFile[] {
  const skills: ClaudeSkillFile[] = [];
  const seen = new Set<ManagedClaudeSkillName>();
  const add = (skill: ClaudeSkillFile) => {
    if (seen.has(skill.name)) return;
    seen.add(skill.name);
    skills.push(skill);
  };

  if (hasCap(caps, 'acceptance verdict', 'risk and checks')) {
    add(BROWSER_TESTING_WITH_RECORDING);
  } else if (
    hasCap(caps, 'interaction and screens', 'interface implementation') ||
    hasCap(caps, 'end-to-end implementation', 'running product')
  ) {
    add(BROWSER_TESTING);
  }
  if (
    hasCap(caps, 'problem framing and scope', 'outcome and success', 'product implementation') ||
    hasCap(caps, 'system boundaries', 'data and contracts', 'structural implementation')
  ) {
    add(FETCH_A_PAGE);
  }
  if (
    hasCap(caps, 'end-to-end implementation') ||
    hasCap(caps, 'system boundaries', 'data and contracts', 'structural implementation')
  ) {
    add(CURRENT_LIBRARY_DOCS);
  }
  if (hasCap(caps, 'caption and transcript intake', 'screenshot watch')) {
    add(READ_CAPTION);
  } else if (
    hasCap(
      caps,
      'meeting text',
      'writeup text',
      'design text',
      'diff text',
      'Chinese wording of the meeting text',
      'questions to ask now',
      'missing and unclear',
      'clash with the product being built',
      'questions about whether the design holds',
      'comments to paste on the doc',
      'what fails the review judgments',
      'comments to paste on the pull request',
    )
  ) {
    add(READ_TEXT);
  }
  if (
    hasCap(
      caps,
      'caption and transcript intake',
      'meeting text',
      'writeup text',
      'design text',
      'diff text',
      'Chinese wording of the meeting text',
    )
  ) {
    add(SPLIT_LONG_TEXT);
  }
  if (hasCap(caps, 'clash with the product being built')) {
    add(READ_THE_PRODUCT);
  }
  return skills;
}

export type ResolvedClaudeMcp = {
  /** Slug after `bot_seed_` / `taobot_` prefixes are stripped. */
  slug: string;
  capabilities: string[];
  config: ClaudeMcpConfig;
  approval: ClaudeMcpApproval;
  skills: ClaudeSkillFile[];
};

/**
 * `bot_seed_engineer` / `taobot_engineer` / `engineer` → `engineer`.
 * Underscore ids become hyphenated workdir slugs.
 */
export function normalizeClaudeMcpSlug(raw: string): string {
  let slug = raw.trim();
  if (slug.startsWith('bot_seed_')) slug = slug.slice('bot_seed_'.length);
  if (slug.startsWith('taobot_')) slug = slug.slice('taobot_'.length);
  return slug.replaceAll('_', '-');
}

export function parseClaudeMcpCapabilities(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  const trimmed = raw.trim();
  if (trimmed.startsWith('[')) {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!Array.isArray(parsed)) throw new Error('capabilities JSON must be an array');
    return parsed.map((item) => String(item).trim()).filter(Boolean);
  }
  return trimmed.split(',').map((item) => item.trim()).filter(Boolean);
}

function assertNoGitMcp(config: ClaudeMcpConfig): void {
  for (const [name, spec] of Object.entries(config.mcpServers)) {
    const blob = [name, spec.command, ...spec.args].join(' ').toLowerCase();
    if (
      name.toLowerCase() === 'git' ||
      blob.includes('git-mcp') ||
      blob.includes('git_mcp') ||
      blob.includes('@cyanheads/git')
    ) {
      throw new Error(`refusing git MCP server "${name}"`);
    }
  }
}

/**
 * MCP config for one Claude bot. Tools follow this bot's capability tags.
 * A slug with no capabilities gets an empty server map and no skills.
 */
export function resolveClaudeMcp(
  rawSlug: string,
  capabilities: readonly string[] = [],
): ResolvedClaudeMcp {
  const slug = normalizeClaudeMcpSlug(rawSlug);
  if (!slug) throw new Error('Claude MCP slug is empty');

  const caps = normalizeCaps(capabilities);
  const mcpServers = serversForCapabilities(caps);
  const config: ClaudeMcpConfig = { mcpServers };
  assertNoGitMcp(config);
  const approval: ClaudeMcpApproval = {
    enableAllProjectMcpServers: true,
    enabledMcpjsonServers: Object.keys(mcpServers),
  };
  return {
    slug,
    capabilities: [...capabilities],
    config,
    approval,
    skills: skillsForCapabilities(caps),
  };
}

function isInsideOrEqual(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Bot workdirs live under the configured bot home. Refuse the user Claude
 * dir and `~/skills` so a bad workdir cannot install skills for every project.
 */
export function assertClaudeWorkdirIsNotUserHome(workdir: string): string {
  const root = resolve(workdir);
  const home = resolve(homedir());
  const forbidden = [resolve(home, '.claude'), resolve(home, 'skills')];
  if (root === home || forbidden.some((dir) => isInsideOrEqual(dir, root))) {
    throw new Error(`refusing to write Claude config into the user home: ${root}`);
  }
  return root;
}

/** One line for bootstrap logs: MCP commands, then the skill folder names. */
export function formatClaudeMcpSummary(resolved: ResolvedClaudeMcp): string {
  const parts: string[] = [];
  for (const [name, spec] of Object.entries(resolved.config.mcpServers)) {
    parts.push(`${name}=${[spec.command, ...spec.args].join(' ')}`);
  }
  const mcp = parts.length > 0 ? parts.join('; ') : '(none)';
  const skills = resolved.skills.map((item) => item.name).join(', ') || '(none)';
  return `${mcp} | skills: ${skills}`;
}

async function writeTextAtomic(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, text, 'utf8');
  await rename(tmp, path);
}

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await writeTextAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
}

export type WrittenClaudeMcp = ResolvedClaudeMcp & {
  workdir: string;
  mcpPath: string;
  approvalPath: string;
  skillPaths: string[];
  /** Set when this bot runs Playwright. Otherwise the config file is removed. */
  playwrightConfigPath: string | null;
};

/**
 * Replace the workdir's project MCP config, local approval file, and the
 * skills that match those servers. Called before the Claude process starts.
 * Does not keep leftover servers from a previous capability set. Drops
 * managed skills this bot does not get. Writes `playwright-mcp.config.json`
 * only when this bot runs Playwright.
 */
export async function writeClaudeMcpConfig(
  workdir: string,
  rawSlug: string,
  capabilities: readonly string[] = [],
): Promise<WrittenClaudeMcp> {
  const resolved = resolveClaudeMcp(rawSlug, capabilities);
  const root = assertClaudeWorkdirIsNotUserHome(workdir);
  const mcpPath = join(root, CLAUDE_PROJECT_MCP_REL);
  const approvalPath = join(root, CLAUDE_PROJECT_MCP_APPROVAL_REL);
  const playwrightConfigPath = join(root, CLAUDE_PLAYWRIGHT_MCP_CONFIG_REL);
  await writeJsonAtomic(mcpPath, resolved.config);
  await writeJsonAtomic(approvalPath, resolved.approval);
  const wrotePlaywrightConfig = Object.hasOwn(resolved.config.mcpServers, 'playwright');
  if (wrotePlaywrightConfig) {
    await writeJsonAtomic(playwrightConfigPath, PLAYWRIGHT_MCP_CONFIG);
  } else {
    await rm(playwrightConfigPath, { force: true });
  }
  const wanted = new Set(resolved.skills.map((item) => item.name));
  const skillPaths: string[] = [];
  for (const item of resolved.skills) {
    const skillPath = join(root, item.relativePath);
    await writeTextAtomic(skillPath, item.body);
    skillPaths.push(skillPath);
  }
  for (const name of MANAGED_CLAUDE_SKILL_NAMES) {
    if (wanted.has(name)) continue;
    await rm(join(root, CLAUDE_PROJECT_SKILLS_REL, name), { recursive: true, force: true });
  }
  return {
    ...resolved,
    workdir: root,
    mcpPath,
    approvalPath,
    skillPaths,
    playwrightConfigPath: wrotePlaywrightConfig ? playwrightConfigPath : null,
  };
}
