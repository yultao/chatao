/**
 * Watcher core: watch a screenshot folder, batch new meeting-caption
 * screenshots after a 30s quiet period, convert them to transcript
 * text via Claude Code (same runtime/provider switch as Curatao and
 * the Minutes bots — home Ollama qwen3, company Anthropic), and post
 * the transcript to Minutes with the same structured-mention handoff
 * Reader makes (Interpreter/Registrar/Tracker/Inquirer/Translator).
 *
 * Deterministic harness, model only for conversion: fs.watch + poll,
 * size-stability check, quiet-period batching in filename order,
 * processed ledger (content hash) in the bot workdir so restarts
 * never repost. First run with no ledger baselines screenshots
 * already in the folder (status `baseline`, not posted) — a
 * configured folder like ~/Desktop must not dump its history into
 * Minutes on first start; WATCHER_PROCESS_EXISTING=1 overrides.
 * When a batch starts converting, one short start notice naming the
 * files is posted first (once per batch — an unavailable-converter
 * retry of the same files does not re-notify).
 * Conversion failure: one short room note naming the files, ledger
 * marks them failed, no retry loop. Claude unavailable (mock) or
 * room offline: nothing is marked, the batch retries on later scans.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  createClaudeRunner,
  type ClaudeRunner,
} from '@chatao/claude-code-bot-example/src/cli.js';

export const DEFAULT_QUIET_MS = 30_000;
export const DEFAULT_SCAN_MS = 5_000;
const DEFAULT_SETTLE_MS = 2_000;
const MAX_CHUNK_CHARS = 3_500;
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

/** Downstream handoff, identical tokens to Reader's duty. */
export const HANDOFF_MENTIONS =
  '@Interpreter (id=bot_seed_interpreter kind=bot), ' +
  '@Registrar (id=bot_seed_registrar kind=bot), ' +
  '@Tracker (id=bot_seed_tracker kind=bot), ' +
  '@Inquirer (id=bot_seed_inquirer kind=bot), and ' +
  '@Translator (id=bot_seed_minutes_translator kind=bot)';

export interface ScreenshotFile {
  name: string;
  path: string;
  size: number;
  mtimeMs: number;
  hash: string;
}

export class ConvertUnavailableError extends Error {}

export interface WatcherOptions {
  screenshotDir: string;
  /** Ledger + lock live here. */
  workdir: string;
  /** Post one message to Minutes. Throw = offline, batch stays pending. */
  post: (text: string) => Promise<void>;
  env?: NodeJS.ProcessEnv;
  createRunner?: (env: NodeJS.ProcessEnv) => ClaudeRunner;
  /** Injectable converter (tests). Default: Claude Code Read per image. */
  convert?: (files: ScreenshotFile[]) => Promise<string>;
  getDuty?: () => string;
  quietMs?: number;
  scanMs?: number;
  settleMs?: number;
  processExisting?: boolean;
  now?: () => number;
  log?: (msg: string) => void;
}

type LedgerStatus = 'done' | 'failed' | 'baseline';
interface LedgerEntry {
  name: string;
  size: number;
  mtimeMs: number;
  status: LedgerStatus;
  at: string;
  error?: string;
}
interface Ledger {
  version: 1;
  entries: Record<string, LedgerEntry>;
}

/** Split transcript into <=3500-char chunks on blank lines, then lines. */
export function chunkText(text: string, max = MAX_CHUNK_CHARS): string[] {
  const trimmed = text.trim();
  if (trimmed.length <= max) return [trimmed];
  const chunks: string[] = [];
  let current = '';
  const push = () => {
    if (current.trim()) chunks.push(current.trim());
    current = '';
  };
  for (const para of trimmed.split(/\n{2,}/)) {
    if (para.length > max) {
      push();
      let rest = para;
      while (rest.length > max) {
        let cut = rest.lastIndexOf('\n', max);
        if (cut < max / 2) cut = max;
        chunks.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut).trim();
      }
      current = rest;
    } else if (current && current.length + para.length + 2 > max) {
      push();
      current = para;
    } else {
      current = current ? `${current}\n\n${para}` : para;
    }
  }
  push();
  return chunks;
}

export function claudeModelLabel(runner: ClaudeRunner): string {
  return runner.model
    ? `claude-code/${runner.provider}/${runner.model}`
    : `claude-code/${runner.provider}`;
}

export class Watcher {
  readonly screenshotDir: string;
  readonly workdir: string;
  private readonly post: (text: string) => Promise<void>;
  private readonly env: NodeJS.ProcessEnv;
  private readonly createRunner: (env: NodeJS.ProcessEnv) => ClaudeRunner;
  private readonly convertFn: ((files: ScreenshotFile[]) => Promise<string>) | undefined;
  private readonly getDuty: (() => string) | undefined;
  private readonly quietMs: number;
  private readonly scanMs: number;
  private readonly settleMs: number;
  private readonly processExisting: boolean;
  private readonly now: () => number;
  private readonly log: (msg: string) => void;

  private ledger: Ledger = { version: 1, entries: {} };
  private ledgerExisted = false;
  private baselined = false;
  private seen = new Map<string, { size: number; mtimeMs: number; hash: string }>();
  private lastChangeAt = 0;
  private watcher: fs.FSWatcher | undefined;
  private interval: ReturnType<typeof setInterval> | undefined;
  private scanning = false;
  private lockPath: string | undefined;
  /** Batch keys (sorted content hashes) already given a start notice. */
  private notifiedBatches = new Set<string>();

  lastAction = 'nothing yet this run';
  postedThisRun = 0;

  constructor(opts: WatcherOptions) {
    this.screenshotDir = opts.screenshotDir;
    this.workdir = opts.workdir;
    this.post = opts.post;
    this.env = opts.env ?? process.env;
    this.createRunner = opts.createRunner ?? createClaudeRunner;
    this.convertFn = opts.convert;
    this.getDuty = opts.getDuty;
    this.quietMs = opts.quietMs ?? DEFAULT_QUIET_MS;
    this.scanMs = opts.scanMs ?? DEFAULT_SCAN_MS;
    this.settleMs = opts.settleMs ?? DEFAULT_SETTLE_MS;
    this.processExisting = opts.processExisting ?? false;
    this.now = opts.now ?? Date.now;
    this.log = opts.log ?? ((msg) => console.log(`[watcher] ${msg}`));
    this.loadLedger();
  }

  private get ledgerPath(): string {
    return path.join(this.workdir, 'watcher-ledger.json');
  }

  private loadLedger(): void {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.ledgerPath, 'utf8')) as Ledger;
      if (parsed && typeof parsed === 'object' && parsed.entries) {
        this.ledger = { version: 1, entries: parsed.entries };
        this.ledgerExisted = true;
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.log(`ledger unreadable, starting fresh: ${(err as Error).message}`);
      }
    }
  }

  private saveLedger(): void {
    fs.mkdirSync(this.workdir, { recursive: true });
    const tmp = `${this.ledgerPath}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, `${JSON.stringify(this.ledger, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, this.ledgerPath);
  }

  private mark(files: ScreenshotFile[], status: LedgerStatus, error?: string): void {
    for (const f of files) {
      this.ledger.entries[f.hash] = {
        name: f.name,
        size: f.size,
        mtimeMs: f.mtimeMs,
        status,
        at: new Date(this.now()).toISOString(),
        ...(error ? { error } : {}),
      };
    }
    this.saveLedger();
  }

  /** Image files in the folder, filename order, with content hashes. */
  private listScreenshots(): ScreenshotFile[] {
    let names: string[] = [];
    try {
      names = fs
        .readdirSync(this.screenshotDir)
        .filter(
          (f) => !f.startsWith('.') && IMAGE_EXTS.has(path.extname(f).toLowerCase()),
        )
        .sort((a, b) => a.localeCompare(b));
    } catch {
      return [];
    }
    const out: ScreenshotFile[] = [];
    for (const name of names) {
      const filePath = path.join(this.screenshotDir, name);
      try {
        const stat = fs.statSync(filePath);
        if (!stat.isFile() || stat.size === 0) continue;
        const cached = this.seen.get(name);
        let hash: string;
        if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) {
          hash = cached.hash;
        } else {
          hash = createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
          this.seen.set(name, { size: stat.size, mtimeMs: stat.mtimeMs, hash });
          // New or changed file: restart the quiet period.
          this.lastChangeAt = this.now();
        }
        out.push({ name, path: filePath, size: stat.size, mtimeMs: stat.mtimeMs, hash });
      } catch {
        /* vanished mid-scan */
      }
    }
    return out;
  }

  pendingCount(): number {
    return this.listScreenshots().filter((f) => !this.ledger.entries[f.hash]).length;
  }

  private acquireLock(): void {
    fs.mkdirSync(this.workdir, { recursive: true });
    const lockPath = path.join(this.workdir, '.watcher.lock');
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const fd = fs.openSync(lockPath, 'wx');
        fs.writeSync(fd, `${process.pid}\n${new Date(this.now()).toISOString()}\n`);
        fs.closeSync(fd);
        this.lockPath = lockPath;
        return;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
        let holderPid = NaN;
        try {
          holderPid = Number(fs.readFileSync(lockPath, 'utf8').split('\n')[0]);
        } catch { /* stale */ }
        let alive = false;
        if (Number.isInteger(holderPid) && holderPid > 0 && holderPid !== process.pid) {
          try {
            process.kill(holderPid, 0);
            alive = true;
          } catch (err) {
            alive = (err as NodeJS.ErrnoException).code === 'EPERM';
          }
        }
        if (alive) {
          throw new Error(
            `another watcher-bot (pid ${holderPid}) already runs (${lockPath})`,
          );
        }
        fs.unlinkSync(lockPath);
      }
    }
    throw new Error(`could not acquire watcher lock ${lockPath}`);
  }

  private releaseLock(): void {
    if (!this.lockPath) return;
    try {
      const holder = Number(fs.readFileSync(this.lockPath, 'utf8').split('\n')[0]);
      if (holder === process.pid) fs.unlinkSync(this.lockPath);
    } catch { /* gone */ }
    this.lockPath = undefined;
  }

  start(): void {
    this.acquireLock();
    fs.mkdirSync(this.screenshotDir, { recursive: true });
    const scan = () => void this.scanOnce().catch((err) => this.log(`scan failed: ${err instanceof Error ? err.message : String(err)}`));
    this.watcher = fs.watch(this.screenshotDir, scan);
    this.interval = setInterval(scan, this.scanMs);
    this.interval.unref?.();
    scan();
  }

  stop(): void {
    this.watcher?.close();
    this.watcher = undefined;
    if (this.interval) clearInterval(this.interval);
    this.interval = undefined;
    this.releaseLock();
  }

  /** One scan: baseline first run, else batch after the quiet period. */
  async scanOnce(): Promise<'baselined' | 'posted' | 'failed' | 'waiting' | 'idle'> {
    if (this.scanning) return 'waiting';
    this.scanning = true;
    try {
      const files = this.listScreenshots();

      if (!this.baselined && !this.ledgerExisted && !this.processExisting) {
        this.baselined = true;
        const existing = files.filter((f) => !this.ledger.entries[f.hash]);
        if (existing.length) {
          this.mark(existing, 'baseline');
          this.lastAction = `baselined ${existing.length} existing screenshot(s), not posted`;
          this.log(this.lastAction);
          return 'baselined';
        }
        // Persist an (empty) ledger so a later restart is not a first run.
        this.saveLedger();
        this.ledgerExisted = true;
        return 'idle';
      }
      this.baselined = true;

      const pending = files.filter((f) => !this.ledger.entries[f.hash]);
      if (!pending.length) return 'idle';

      const now = this.now();
      const quietFor = now - this.lastChangeAt;
      const allSettled = pending.every((f) => now - f.mtimeMs >= this.settleMs);
      if (quietFor < this.quietMs || !allSettled) return 'waiting';

      return await this.processBatch(pending);
    } finally {
      this.scanning = false;
    }
  }

  private async processBatch(
    files: ScreenshotFile[],
  ): Promise<'posted' | 'failed' | 'waiting'> {
    // Start notice, once per batch: keyed by the files' content
    // hashes, so an unavailable-converter retry of the same batch
    // does not re-notify. A changed batch (new file joined) is a new
    // key and gets its own notice naming the full set.
    const batchKey = files.map((f) => f.hash).sort().join(',');
    if (!this.notifiedBatches.has(batchKey)) {
      try {
        // Filenames only here: a full path in the room renders the
        // image inline, and the transcript header already carries
        // full paths once. Don't show the screenshots twice.
        await this.post(
          `Watcher: converting ${files.length} screenshot(s): ` +
            `${files.map((f) => `\`${f.name}\``).join(', ')}…`,
        );
      } catch (err) {
        // Room offline: don't convert yet — the transcript post
        // would fail too. Nothing marked, no notice recorded, the
        // batch (and its notice) retries on a later scan.
        this.lastAction = `start notice failed, batch stays pending: ${err instanceof Error ? err.message : String(err)}`;
        this.log(this.lastAction);
        return 'waiting';
      }
      this.notifiedBatches.add(batchKey);
    }

    let transcript: string;
    try {
      transcript = this.convertFn
        ? await this.convertFn(files)
        : await this.convertWithClaude(files);
    } catch (err) {
      if (err instanceof ConvertUnavailableError) {
        this.lastAction = `conversion unavailable, ${files.length} screenshot(s) stay pending`;
        this.log(this.lastAction);
        return 'waiting';
      }
      const message = err instanceof Error ? err.message : String(err);
      this.mark(files, 'failed', message);
      this.lastAction = `conversion failed for ${files.map((f) => f.name).join(', ')}: ${message}`;
      this.log(this.lastAction);
      try {
        await this.post(
          `Watcher: could not convert ${files.length} screenshot(s) to transcript text:\n` +
            files.map((f) => `- \`${path.resolve(f.path)}\``).join('\n') +
            `\n${message}`,
        );
      } catch {
        this.log('failure note could not be posted (room offline)');
      }
      return 'failed';
    }

    if (!transcript.trim()) {
      this.mark(files, 'failed', 'empty transcript');
      this.lastAction = `empty transcript for ${files.map((f) => f.name).join(', ')}`;
      this.log(this.lastAction);
      return 'failed';
    }

    const header =
      `Meeting transcript from ${files.length} screenshot(s):\n` +
      files.map((f) => `- \`${path.resolve(f.path)}\``).join('\n');
    const chunks = chunkText(transcript);
    try {
      for (let i = 0; i < chunks.length; i++) {
        const isFirst = i === 0;
        const isLast = i === chunks.length - 1;
        const parts = [
          ...(isFirst ? [header, ''] : []),
          chunks[i]!,
          // Handoff mentions on the last chunk only: downstream bots
          // wake once, with the full transcript already in the room.
          ...(isLast ? ['', `Meeting text is ready. ${HANDOFF_MENTIONS} — please proceed.`] : []),
        ];
        await this.post(parts.join('\n'));
      }
    } catch (err) {
      // Room offline mid-batch: mark nothing; a later scan reposts.
      // (A partial post can duplicate chunks — preferable to losing
      // the transcript; the ledger only records a complete post.)
      this.lastAction = `post failed, batch stays pending: ${err instanceof Error ? err.message : String(err)}`;
      this.log(this.lastAction);
      return 'waiting';
    }

    this.mark(files, 'done');
    this.postedThisRun++;
    this.lastAction = `posted transcript from ${files.length} screenshot(s) (${files.map((f) => f.name).join(', ')})`;
    this.log(this.lastAction);
    return 'posted';
  }

  private async convertWithClaude(files: ScreenshotFile[]): Promise<string> {
    const runner = this.createRunner({
      ...this.env,
      // Conversion needs Claude's Read tool for the images.
      CLAUDE_ALLOWED_TOOLS: this.env.CLAUDE_ALLOWED_TOOLS?.trim() || 'Read',
    });
    if (runner.mode === 'mock') {
      throw new ConvertUnavailableError(
        `Claude Code unavailable (mock mode) via ${claudeModelLabel(runner)}`,
      );
    }
    const duty = this.getDuty?.().trim();
    const prompt = [
      ...(duty ? ['STANDING DUTY (from the server bots row):', duty, ''] : []),
      'Convert meeting caption screenshots to transcript text.',
      'Use the Read tool on each image path below, in this exact order:',
      ...files.map((f, i) => `${i + 1}. ${f.path}`),
      '',
      'Output ONLY the transcript text, in screenshot order:',
      '- Keep the words verbatim, including speaker labels and timestamps when shown.',
      '- Do not summarize, translate, comment, or add headings.',
      '- Overlapping captions between consecutive screenshots: include each line once.',
      '- If an image is unreadable, write one line: [unreadable: <filename>]',
    ].join('\n');

    let text = '';
    try {
      for await (const delta of runner.run({ prompt })) {
        if (delta.text) text = delta.text;
        if (delta.done) break;
      }
    } catch (err) {
      throw new ConvertUnavailableError(
        `Claude Code run failed via ${claudeModelLabel(runner)}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return text;
  }
}
