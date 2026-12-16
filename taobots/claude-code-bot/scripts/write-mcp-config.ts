/**
 * Write one bot's Claude Code project MCP config.
 *
 *   npx --no-install tsx taobots/claude-code-bot/scripts/write-mcp-config.ts <slug> <workdir>
 *
 * Prints a one-line summary on stdout (MCP commands, then skill names).
 * `scripts/start-all.sh` runs this before each Claude bot process.
 * Skills are written under `<workdir>/.claude/skills/`, never `~/.claude` or `~/skills`.
 */
import { formatClaudeMcpSummary, writeClaudeMcpConfig } from '../src/mcp-config.js';

const slug = process.argv[2];
const workdir = process.argv[3];
if (!slug || !workdir || slug.startsWith('-') || workdir.startsWith('-')) {
  process.stderr.write(
    'usage: write-mcp-config.ts <slug> <workdir>\n',
  );
  process.exit(2);
}

const written = await writeClaudeMcpConfig(workdir, slug);
process.stdout.write(`${formatClaudeMcpSummary(written)}\n`);
