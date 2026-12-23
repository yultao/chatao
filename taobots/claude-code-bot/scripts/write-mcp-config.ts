/**
 * Write one bot's Claude Code project MCP config.
 *
 *   npx --no-install tsx taobots/claude-code-bot/scripts/write-mcp-config.ts <slug> <workdir> [capabilities]
 *
 * `capabilities` is a comma-separated list or a JSON array of this bot's
 * own capability tags. `CHATAO_BOT_CAPABILITIES` is used when the third
 * argument is omitted. Prints a one-line summary on stdout (MCP commands,
 * then skill names). Skills are written under `<workdir>/.claude/skills/`,
 * never `~/.claude` or `~/skills`.
 */
import {
  formatClaudeMcpSummary,
  parseClaudeMcpCapabilities,
  writeClaudeMcpConfig,
} from '../src/mcp-config.js';

const slug = process.argv[2];
const workdir = process.argv[3];
const capsArg = process.argv[4];
if (!slug || !workdir || slug.startsWith('-') || workdir.startsWith('-')) {
  process.stderr.write(
    'usage: write-mcp-config.ts <slug> <workdir> [capabilities]\n',
  );
  process.exit(2);
}

const capabilities = parseClaudeMcpCapabilities(
  capsArg ?? process.env.CHATAO_BOT_CAPABILITIES,
);
const written = await writeClaudeMcpConfig(workdir, slug, capabilities);
process.stdout.write(`${formatClaudeMcpSummary(written)}\n`);
