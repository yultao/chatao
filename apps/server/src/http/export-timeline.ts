import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response } from 'express';
import { config } from '../config.js';

/**
 * Timeline export: write one collaboration segment as Markdown under
 * CHATAO_EXPORT_DIR/<folder>/<filename>. Folder = topic; the user picks it
 * at export time. Original message text only — no summarization here.
 */

const MAX_CONTENT = 4 * 1024 * 1024;

function safeName(raw: unknown, max = 120): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.trim();
  if (!name || name.length > max) return null;
  if (name.includes('/') || name.includes('\\') || name.includes('\0')) return null;
  if (name === '.' || name === '..' || name.startsWith('.')) return null;
  return name;
}

export function listExportFolders(_req: Request, res: Response): void {
  const root = config.exportDir;
  let folders: string[] = [];
  try {
    folders = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    folders = [];
  }
  res.json({ root, folders });
}

export function exportTimelineHandler(req: Request, res: Response): void {
  const { folder, filename, content } = req.body ?? {};
  const safeFolder = folder === '' || folder == null ? '' : safeName(folder, 80);
  if (safeFolder === null) {
    res.status(400).json({ error: 'invalid_folder', message: 'Folder name is not allowed' });
    return;
  }
  let safeFile = safeName(filename);
  if (!safeFile) {
    res.status(400).json({ error: 'invalid_filename', message: 'Filename is not allowed' });
    return;
  }
  if (!safeFile.toLowerCase().endsWith('.md')) safeFile = `${safeFile}.md`;
  if (typeof content !== 'string' || !content || content.length > MAX_CONTENT) {
    res.status(400).json({ error: 'invalid_content', message: 'Content required (max 4 MB)' });
    return;
  }

  const dir = safeFolder ? path.join(config.exportDir, safeFolder) : config.exportDir;
  try {
    fs.mkdirSync(dir, { recursive: true });
    // Never overwrite: suffix -2, -3, …
    let target = path.join(dir, safeFile);
    const base = safeFile.slice(0, -3);
    for (let n = 2; fs.existsSync(target); n += 1) {
      target = path.join(dir, `${base}-${n}.md`);
    }
    fs.writeFileSync(target, content, { encoding: 'utf8', flag: 'wx' });
    res.json({ ok: true, path: target, folder: safeFolder, filename: path.basename(target) });
  } catch (err) {
    res.status(500).json({
      error: 'export_failed',
      message: err instanceof Error ? err.message : 'Export failed',
    });
  }
}
