/**
 * Watcher core: a thin sensor. Watch a screenshot folder, batch new
 * meeting-caption screenshots after a 1s quiet period, and post ONE
 * hint to Minutes: count + filenames + each full path on its own
 * bare line + a structured @Reader mention. The bare paths render
 * the screenshots inline — once, in Watcher's message. Reader
 * owns conversion: it reads those paths, posts the transcript
 * text only (no paths, no second rendering), and hands off to
 * Translator/Inquirer. Watcher
 * itself runs no model and posts no transcript.
 *
 * Deterministic harness: fs.watch + poll, size-stability check,
 * quiet-period batching in filename order, processed ledger
 * (content hash) in the bot workdir so restarts never repost.
 * First run with no ledger baselines screenshots already in the
 * folder (status `baseline`, not posted) — a configured folder
 * like ~/Desktop must not dump its history into Minutes on first
 * start; WATCHER_PROCESS_EXISTING=1 overrides. Ledger marks a
 * batch done when the hint post succeeds — Watcher's
 * responsibility ends at delivery to Reader. Post failure (room
 * offline / no token): nothing is marked, the batch retries on
 * later scans.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
export const DEFAULT_QUIET_MS = 1_000;
export const DEFAULT_SCAN_MS = 1_000;
const DEFAULT_SETTLE_MS = 500;
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

/** Structured mention token; the server parses it into mentions[]. */
export function readerMention(readerId = process.env.CHATAO_READER_ID?.trim()): string {
  if (!readerId) {
    throw new Error('CHATAO_READER_ID is required (live Reader bot id from provision)');
  }
  return `@Reader (id=${readerId} kind=bot)`;
}

/** @deprecated catalog default; live desk sets CHATAO_READER_ID. */
export const READER_MENTION = '@Reader (id=bot_seed_meeting_reader kind=bot)';
export interface ScreenshotFile {
  name: string;
  path: string;
  size: number;
  mtimeMs: number;
  hash: string;
}

export interface WatcherOptions {
  screenshotDir: string;
  /** Ledger + lock live here. */
  workdir: string;
  /** Post one message to Minutes. Throw = offline, batch stays pending. */
  post: (text: string) => Promise<void>;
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

export class Watcher {
  readonly screenshotDir: string;
  readonly workdir: string;
  private readonly post: (text: string) => Promise<void>;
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
  lastAction = 'nothing yet this run';
  postedThisRun = 0;

  constructor(opts: WatcherOptions) {
    this.screenshotDir = opts.screenshotDir;
    this.workdir = opts.workdir;
    this.post = opts.post;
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
  async scanOnce(): Promise<'baselined' | 'posted' | 'waiting' | 'idle'> {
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

  /**
   * Post the hint and mark done. The hint IS the delivery: count +
   * filenames + bare full paths (images render once, here) +
   * structured @Reader. Reader's transcript carries no paths.
   */
  private async processBatch(
    files: ScreenshotFile[],
  ): Promise<'posted' | 'waiting'> {
    const hint =
      `Watcher: ${files.length} new screenshot(s): ` +
      `${files.map((f) => `\`${f.name}\``).join(', ')}\n` +
      `${files.map((f) => path.resolve(f.path)).join('\n')}\n` +
      `${readerMention()} — please read these screenshots, convert ` +
      'them to transcript text in filename order, post the ' +
      'transcript text only (no paths), then hand off.';
    try {
      await this.post(hint);
    } catch (err) {
      // Room offline: nothing marked; the batch (and its hint)
      // retries on a later scan.
      this.lastAction = `hint post failed, batch stays pending: ${err instanceof Error ? err.message : String(err)}`;
      this.log(this.lastAction);
      return 'waiting';
    }
    this.mark(files, 'done');
    this.postedThisRun++;
    this.lastAction = `handed ${files.length} screenshot(s) to Reader (${files.map((f) => f.name).join(', ')})`;
    this.log(this.lastAction);
    return 'posted';
  }
}
