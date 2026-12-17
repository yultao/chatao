/**
 * Per-bot Claude Code MCP config for `scripts/start-all.sh`.
 *
 * Each Claude process gets its own project config in its workdir
 * (`$TAOBOT_HOME/taobot_<slug>/.mcp.json`) and the matching project skills
 * (`<workdir>/.claude/skills/<name>/SKILL.md`) before `claude -p` runs.
 * Claude Code loads both from the workdir cwd. Skills say how to use that
 * bot's MCP servers. Duty stays on the server. Nothing is written to
 * `~/.claude` or `~/skills`. There are no API keys and no git MCP — the
 * Claude Code shell already has git.
 *
 * Devs slugs are product, interface, architect, engineer, and quality.
 * start-all launches those five. Retired designer / developer / tester still
 * resolve to interface / engineer / quality.
 *
 * Meetings and Review slugs get skills and an empty server map. Screenshot
 * and text files are Claude's Read tool. Splitting a long text is the shell.
 * Those bots do not get Playwright, an accessibility server, or git MCP.
 * Retired reader / questioner stay empty. Skills are written in the bot
 * workdir, never ~/.claude or ~/skills.
 */
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

/** Project MCP file Claude Code reads from the workdir (cwd). */
export const CLAUDE_PROJECT_MCP_REL = '.mcp.json';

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

export const CLAUDE_DEVS_MCP_ROLES = [
  'product',
  'interface',
  'architect',
  'engineer',
  'quality',
] as const;

export type ClaudeDevsMcpRole = (typeof CLAUDE_DEVS_MCP_ROLES)[number];

/** Legacy seed slugs start-all launches today, mapped onto the new roles. */
export const LEGACY_CLAUDE_MCP_SLUGS = {
  designer: 'interface',
  developer: 'engineer',
  tester: 'quality',
} as const satisfies Record<string, ClaudeDevsMcpRole>;

const PLAYWRIGHT: ClaudeMcpServerSpec = {
  type: 'stdio',
  command: 'npx',
  args: ['@playwright/mcp@latest'],
};

const PLAYWRIGHT_TESTING: ClaudeMcpServerSpec = {
  type: 'stdio',
  command: 'npx',
  args: ['@playwright/mcp@latest', '--caps=devtools,testing'],
};

const FETCH_SERVER: ClaudeMcpServerSpec = {
  type: 'stdio',
  command: 'uvx',
  args: ['mcp-server-fetch'],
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

1. Call the fetch tool with the page URL.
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

/** Meetings and Review. Claude Read and the shell. No MCP servers. */
const FILE_SHELL_SKILLS: Record<string, ClaudeSkillFile[]> = {
  meeting_reader: [READ_CAPTION, SPLIT_LONG_TEXT],
  interpreter: [READ_TEXT],
  registrar: [READ_TEXT],
  tracker: [READ_TEXT],
  inquirer: [READ_TEXT],
  review_reader: [READ_TEXT, SPLIT_LONG_TEXT],
  gaps: [READ_TEXT],
  conflict: [READ_TEXT, READ_THE_PRODUCT],
};

function serversForRole(role: ClaudeDevsMcpRole): Record<string, ClaudeMcpServerSpec> {
  switch (role) {
    case 'interface':
      return { playwright: copyServer(PLAYWRIGHT) };
    case 'engineer':
      return {
        playwright: copyServer(PLAYWRIGHT),
        context7: copyServer(CONTEXT7),
      };
    case 'quality':
      return { playwright: copyServer(PLAYWRIGHT_TESTING) };
    case 'product':
      return { fetch: copyServer(FETCH_SERVER) };
    case 'architect':
      return {
        fetch: copyServer(FETCH_SERVER),
        context7: copyServer(CONTEXT7),
      };
  }
}

/** Skills that match the MCP servers for this role. How to use the tools, not the duty. */
function skillsForRole(role: ClaudeDevsMcpRole): ClaudeSkillFile[] {
  switch (role) {
    case 'interface':
      return [BROWSER_TESTING];
    case 'engineer':
      return [BROWSER_TESTING, CURRENT_LIBRARY_DOCS];
    case 'quality':
      return [BROWSER_TESTING_WITH_RECORDING];
    case 'product':
      return [FETCH_A_PAGE];
    case 'architect':
      return [FETCH_A_PAGE, CURRENT_LIBRARY_DOCS];
  }
}

export type ResolvedClaudeMcp = {
  /** Slug after `bot_seed_` / `taobot_` prefixes are stripped. */
  slug: string;
  /**
   * Canonical Devs role. Null when this process is not on the Devs tool
   * list (Meetings, Review, and retired Reader / Questioner).
   */
  role: ClaudeDevsMcpRole | null;
  /** True when `slug` is a retired seed name (designer, developer, tester). */
  legacyAlias: boolean;
  config: ClaudeMcpConfig;
  approval: ClaudeMcpApproval;
  /**
   * Devs skills follow the MCP servers. Meetings and Review skills describe
   * Claude Read and the shell, with an empty server map. Retired Reader and
   * Questioner stay empty.
   */
  skills: ClaudeSkillFile[];
};

const CANONICAL_ROLE_SET = new Set<string>(CLAUDE_DEVS_MCP_ROLES);

function isCanonicalRole(slug: string): slug is ClaudeDevsMcpRole {
  return CANONICAL_ROLE_SET.has(slug);
}

/** `bot_seed_designer` / `taobot_designer` / `designer` → `designer`. */
export function normalizeClaudeMcpSlug(raw: string): string {
  let slug = raw.trim();
  if (slug.startsWith('bot_seed_')) slug = slug.slice('bot_seed_'.length);
  if (slug.startsWith('taobot_')) slug = slug.slice('taobot_'.length);
  return slug;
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

function skillsForSlug(slug: string, role: ClaudeDevsMcpRole | null): ClaudeSkillFile[] {
  if (role) return skillsForRole(role);
  return FILE_SHELL_SKILLS[slug] ?? [];
}

/**
 * MCP config for one Claude bot slug. Meetings and Review get skills and an
 * empty server map. Unknown slugs, including retired reader and questioner,
 * get an empty server map so the workdir still has its own project file.
 */
export function resolveClaudeMcp(rawSlug: string): ResolvedClaudeMcp {
  const slug = normalizeClaudeMcpSlug(rawSlug);
  if (!slug) throw new Error('Claude MCP slug is empty');

  const legacy = LEGACY_CLAUDE_MCP_SLUGS[slug as keyof typeof LEGACY_CLAUDE_MCP_SLUGS];
  const role: ClaudeDevsMcpRole | null = legacy
    ? legacy
    : isCanonicalRole(slug)
      ? slug
      : null;
  const mcpServers = role ? serversForRole(role) : {};
  const config: ClaudeMcpConfig = { mcpServers };
  assertNoGitMcp(config);
  const approval: ClaudeMcpApproval = {
    enableAllProjectMcpServers: true,
    enabledMcpjsonServers: Object.keys(mcpServers),
  };
  return {
    slug,
    role,
    legacyAlias: legacy !== undefined,
    config,
    approval,
    skills: skillsForSlug(slug, role),
  };
}

function isInsideOrEqual(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Bot workdirs live under `$HOME/Taobots`. Refuse the user Claude dir and
 * `~/skills` so a bad workdir cannot install skills for every project.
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
};

/**
 * Replace the workdir's project MCP config, local approval file, and the
 * skills that match those servers. Called before the Claude process starts.
 * Does not merge leftover servers. Drops managed skills this role does not get.
 */
export async function writeClaudeMcpConfig(
  workdir: string,
  rawSlug: string,
): Promise<WrittenClaudeMcp> {
  const resolved = resolveClaudeMcp(rawSlug);
  const root = assertClaudeWorkdirIsNotUserHome(workdir);
  const mcpPath = join(root, CLAUDE_PROJECT_MCP_REL);
  const approvalPath = join(root, CLAUDE_PROJECT_MCP_APPROVAL_REL);
  await writeJsonAtomic(mcpPath, resolved.config);
  await writeJsonAtomic(approvalPath, resolved.approval);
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
  return { ...resolved, workdir: root, mcpPath, approvalPath, skillPaths };
}
