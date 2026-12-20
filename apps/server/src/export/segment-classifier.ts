import { config } from '../config.js';

/**
 * Smart classification for auto-export: ask a local model which EXISTING
 * project folder under the export dir a segment belongs to. The model
 * never invents a folder — the answer is validated against the folder
 * list, and anything unusable (endpoint down, bad JSON, unknown folder)
 * returns null so the segment stays in _inbox. Classification never
 * blocks capture; the caller writes _inbox first.
 */

export interface SegmentClassification {
  /** Folder the model picked, validated against the existing list; null = none fits. */
  folder: string | null;
  /** 0..1 as reported by the model. */
  confidence: number;
  topic?: string;
  model: string;
}

const CLASSIFY_TIMEOUT_MS = 15_000;
const MAX_ASK_CHARS = 2_000;
const MAX_REPLY_CHARS = 1_000;

function excerpt(text: string, max: number): string {
  const trimmed = text.trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max)}…`;
}

/** Parse strict-JSON model output, tolerating fences and qwen3 <think> blocks. */
function parseClassificationJson(raw: string): Record<string, unknown> | null {
  const withoutThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, '');
  const start = withoutThink.indexOf('{');
  const end = withoutThink.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(withoutThink.slice(start, end + 1));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function classifySegment(input: {
  humanAsk: string;
  firstBotReply?: string;
  /** Existing project folders (no _inbox, no dotfiles). */
  folders: readonly string[];
}): Promise<SegmentClassification | null> {
  if (input.folders.length === 0) return null;
  const { baseUrl, model, apiKey } = config.classify;
  const url = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;

  const system = [
    'You file chat segments into existing project folders.',
    'Reply with strict JSON only, no markdown, no explanation:',
    '{"folder": <one folder name from the list, or null>, "confidence": <number 0..1>, "topic": <short topic phrase>}',
    'Pick a folder only when the segment clearly belongs to that project.',
    'If none clearly fits, use folder null and a low confidence.',
    'Never invent a folder name that is not in the list.',
  ].join('\n');
  const user = [
    `Existing project folders: ${JSON.stringify(input.folders)}`,
    '',
    'Human ask:',
    excerpt(input.humanAsk, MAX_ASK_CHARS),
    ...(input.firstBotReply
      ? ['', 'First bot reply (excerpt):', excerpt(input.firstBotReply, MAX_REPLY_CHARS)]
      : []),
  ].join('\n');

  let content: unknown;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
      signal: AbortSignal.timeout(CLASSIFY_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    content = body.choices?.[0]?.message?.content;
  } catch {
    return null;
  }
  if (typeof content !== 'string') return null;

  const parsed = parseClassificationJson(content);
  if (!parsed) return null;

  const rawConfidence = parsed.confidence;
  if (typeof rawConfidence !== 'number' || !Number.isFinite(rawConfidence)) {
    return null;
  }
  const confidence = Math.min(1, Math.max(0, rawConfidence));

  let folder: string | null = null;
  if (typeof parsed.folder === 'string' && input.folders.includes(parsed.folder)) {
    folder = parsed.folder;
  } else if (parsed.folder !== null && parsed.folder !== undefined) {
    // Model named a folder that does not exist: never invent one.
    folder = null;
  }

  const topic =
    typeof parsed.topic === 'string' && parsed.topic.trim()
      ? parsed.topic.trim().slice(0, 120)
      : undefined;

  return { folder, confidence, ...(topic ? { topic } : {}), model };
}
