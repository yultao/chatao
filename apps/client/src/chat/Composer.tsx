import { ink } from '../theme';
import { usePlainAppearance } from '../appearance';
import {
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  Box,
  Button,
  Chip,
  List,
  ListItemButton,
  ListItemText,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import {
  parseAnnotatedMentions,
  parseRosterMentions,
  type ActorRef,
  type MessageMention,
} from '@chatao/protocol';
import type { AttachmentRef } from '../api/types';
import { randomUuid } from '../uuid';
import { formatAttachmentSize } from './MessageAttachments';

type Props = {
  members: ActorRef[];
  disabled?: boolean;
  onSend: (input: {
    text: string;
    mentions: MessageMention[];
    /** Ids of attachments uploaded for this draft, in attach order. */
    attachmentIds: string[];
  }) => Promise<void> | void;
  /** Upload one picked file to the room; resolves with its attachment ref. */
  onUploadAttachment?: (file: File) => Promise<AttachmentRef>;
  /** Follow-up bot: plain messages keep going to it. Null hides the chip. */
  followUpName?: string | null;
  /** Clear the follow-up target (chip click). */
  onClearFollowUp?: () => void;
};

type MentionCandidate = ActorRef & { label: string };

/**
 * Build structured mentions for send.
 *
 * Prefer ids captured from autocomplete selection (`selectedById`) so the
 * mention target matches the roster ActorRef.id (seed bot ids), not a fragile
 * name-only guess. Fall back to scanning `@displayName` against current members
 * for manually typed mentions (case-insensitive, fullwidth ＠, CJK beside @).
 */
export function buildMentions(
  text: string,
  members: ActorRef[],
  selectedById?: ReadonlyMap<string, MessageMention>,
): { text: string; mentions: MessageMention[] } {
  // Prefer longest display names so "@EchoBot" wins over "@Echo".
  const sorted = [...members]
    .map((m) => ({
      ...m,
      label: m.displayName ?? m.id,
    }))
    .filter((m) => m.label.length > 0)
    .sort((a, b) => b.label.length - a.label.length);

  const mentions: MessageMention[] = [];
  const usedRanges = new Set<string>();

  const pushMention = (m: MessageMention) => {
    const start = m.range?.start ?? -1;
    const key = `${m.id}:${start}`;
    if (usedRanges.has(key)) return;
    usedRanges.add(key);
    mentions.push(m);
  };

  // 1) Id/kind-annotated @mentions from LLM/bot handoffs:
  //    `@Engineer (id=bot_seed_engineer kind=bot)`
  for (const mention of parseAnnotatedMentions(text)) pushMention(mention);

  // 2) Autocomplete-selected ids: keep only if `@label` still appears in text.
  if (selectedById?.size) {
    for (const sel of selectedById.values()) {
      const label = sel.displayName ?? members.find((m) => m.id === sel.id)?.displayName ?? sel.id;
      const needle = `@${label}`;
      let from = 0;
      while (from < text.length) {
        const idx = text.indexOf(needle, from);
        if (idx === -1) break;
        const after = idx + needle.length;
        const beforeOk = idx === 0 || /\s|[([{"']/.test(text[idx - 1] ?? '');
        // Allow bare `@Name`, punctuation, or annotated `@Name (id=… kind=…)`.
        const afterOk =
          after >= text.length || /[\s,.!?;:)\]（(]/.test(text[after] ?? '');
        if (beforeOk && afterOk) {
          pushMention({
            id: sel.id,
            kind: sel.kind === 'bot' ? 'bot' : sel.kind === 'room' ? 'room' : 'user',
            displayName: label,
            range: { start: idx, end: after },
          });
        }
        from = idx + 1;
      }
    }
  }

  // 3) Text scan against roster (manual @Name typing / any missed selection).
  for (const mention of parseRosterMentions(text, sorted)) pushMention(mention);

  mentions.sort((a, b) => (a.range?.start ?? 0) - (b.range?.start ?? 0));
  return { text, mentions };
}

/** One picked file: uploading until `attachment` lands, then ready to send. */
type PendingAttachment = {
  key: string;
  filename: string;
  attachment: AttachmentRef | null;
};

function PaperclipGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      style={{ display: 'block' }}
    >
      <path
        d="M20.5 11.5 12.6 19.4a5.25 5.25 0 0 1-7.4-7.4l7.9-7.9a3.5 3.5 0 0 1 5 5l-7.9 7.9a1.75 1.75 0 0 1-2.5-2.5l7-7"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Composer({
  members,
  disabled,
  onSend,
  onUploadAttachment,
  followUpName,
  onClearFollowUp,
}: Props) {
  const plain = usePlainAppearance();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionStart, setMentionStart] = useState<number | null>(null);
  const [highlight, setHighlight] = useState(0);
  /** Ids chosen via autocomplete — authoritative for structured mentions[].id. */
  const selectedMentionsRef = useRef<Map<string, MessageMention>>(new Map());
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  // Bumped when the draft is cleared so a late upload cannot resurrect chips.
  const uploadGenerationRef = useRef(0);
  const uploading = pendingAttachments.some((pending) => pending.attachment === null);
  const readyAttachmentIds = pendingAttachments.flatMap((pending) =>
    pending.attachment ? [pending.attachment.id] : [],
  );

  const candidates: MentionCandidate[] = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return members
      .map((m) => ({ ...m, label: m.displayName ?? m.id }))
      .filter((m) => m.label.toLowerCase().includes(q))
      .slice(0, 8);
  }, [members, mentionQuery]);

  function updateMentionState(value: string, caret: number) {
    const raw = value.slice(0, caret);
    const folded = raw.normalize('NFKC');
    // Same length keeps the caret index valid for the original text.
    const before = folded.length === raw.length ? folded : raw;
    const match = before.match(/(?:^|[^A-Za-z0-9_@])@([^\s@]*)$/);
    if (!match) {
      setMentionQuery(null);
      setMentionStart(null);
      setHighlight(0);
      return;
    }
    const atIndex = before.lastIndexOf('@');
    setMentionStart(atIndex);
    setMentionQuery(match[1] ?? '');
    setHighlight(0);
  }

  function applyMention(candidate: MentionCandidate) {
    if (mentionStart === null) return;
    const el = inputRef.current;
    const caret = el?.selectionStart ?? text.length;
    const before = text.slice(0, mentionStart);
    const after = text.slice(caret);
    const insertion = `@${candidate.label} `;
    const next = `${before}${insertion}${after}`;
    // Record the roster id at selection time (seed bot ids, not display names).
    selectedMentionsRef.current.set(candidate.id, {
      id: candidate.id,
      kind: candidate.kind === 'bot' ? 'bot' : 'user',
      displayName: candidate.label,
    });
    setText(next);
    setMentionQuery(null);
    setMentionStart(null);
    requestAnimationFrame(() => {
      const pos = before.length + insertion.length;
      el?.setSelectionRange(pos, pos);
      el?.focus();
    });
  }

  function clearPendingAttachments() {
    uploadGenerationRef.current += 1;
    setPendingAttachments([]);
    setUploadError(null);
  }

  async function handleFilesPicked(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    // Reset so picking the same file again still fires onChange.
    event.target.value = '';
    if (!files.length || !onUploadAttachment) return;
    const generation = uploadGenerationRef.current;
    const picked: PendingAttachment[] = files.map((file) => ({
      key: randomUuid(),
      filename: file.name,
      attachment: null,
    }));
    setUploadError(null);
    setPendingAttachments((prev) => [...prev, ...picked]);
    await Promise.all(
      files.map(async (file, index) => {
        const key = picked[index]!.key;
        try {
          const attachment = await onUploadAttachment(file);
          if (uploadGenerationRef.current !== generation) return;
          setPendingAttachments((prev) =>
            prev.map((pending) =>
              pending.key === key ? { ...pending, attachment } : pending,
            ),
          );
        } catch (err) {
          if (uploadGenerationRef.current !== generation) return;
          setPendingAttachments((prev) => prev.filter((pending) => pending.key !== key));
          const message = err instanceof Error ? err.message : 'Upload failed';
          const failure = `Could not upload ${file.name}: ${message}`;
          setUploadError((prev) => (prev ? `${prev} ${failure}` : failure));
        }
      }),
    );
  }

  async function submit() {
    const trimmed = text.trim();
    if ((!trimmed && readyAttachmentIds.length === 0) || busy || disabled || uploading) return;
    setBusy(true);
    try {
      const payload = buildMentions(trimmed, members, selectedMentionsRef.current);
      await onSend({ ...payload, attachmentIds: readyAttachmentIds });
      setText('');
      selectedMentionsRef.current.clear();
      setMentionQuery(null);
      setMentionStart(null);
      clearPendingAttachments();
    } finally {
      setBusy(false);
      // Keep typing focus after send (disabled-while-busy would steal it).
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void submit();
  }

  function onKeyDown(e: KeyboardEvent) {
    // Ctrl+U clears the whole draft (terminal habit). Not during IME
    // composition, where the keystroke belongs to the input method.
    if (
      e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      e.key.toLowerCase() === 'u' &&
      !e.nativeEvent.isComposing
    ) {
      e.preventDefault();
      setText('');
      selectedMentionsRef.current.clear();
      setMentionQuery(null);
      setMentionStart(null);
      clearPendingAttachments();
      return;
    }
    if (mentionQuery !== null && candidates.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlight((h) => (h + 1) % candidates.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlight((h) => (h - 1 + candidates.length) % candidates.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        applyMention(candidates[highlight]!);
        return;
      }
      if (e.key === 'Escape') {
        // Close autocomplete only; don't also exit room fullscreen.
        e.preventDefault();
        e.stopPropagation();
        setMentionQuery(null);
        setMentionStart(null);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  }

  return (
    <Box
      component="form"
      onSubmit={onSubmit}
      sx={{
        position: 'relative',
        px: 2,
        py: 1.5,
        borderTop: '1px solid',
        borderColor: 'divider',
        bgcolor: ink.panelBg,
      }}
    >
      {mentionQuery !== null && candidates.length > 0 ? (
        <Paper
          elevation={4}
          sx={{
            position: 'absolute',
            left: 16,
            right: 16,
            bottom: '100%',
            mb: 0.5,
            maxHeight: 240,
            overflow: 'auto',
            zIndex: 5,
          }}
        >
          <Typography
            variant="caption"
            sx={{ px: 1.5, pt: 1, display: 'block', color: 'text.secondary' }}
          >
            Mention
          </Typography>
          <List dense disablePadding>
            {candidates.map((c, i) => (
              <ListItemButton
                key={c.id}
                selected={i === highlight}
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyMention(c);
                }}
              >
                <ListItemText
                  primary={`@${c.label}`}
                  secondary={c.kind === 'bot' ? 'Bot' : 'Person'}
                />
              </ListItemButton>
            ))}
          </List>
        </Paper>
      ) : null}

      {followUpName ? (
        <Box sx={{ mb: 0.75 }}>
          <Chip
            size="small"
            variant="outlined"
            label={`↪ ${followUpName}`}
            title={`Follow-up goes to ${followUpName} — click to clear`}
            aria-label={`Follow-up goes to ${followUpName}. Click to clear.`}
            onClick={onClearFollowUp}
            onDelete={onClearFollowUp}
            sx={{ color: 'text.secondary', borderColor: 'divider', boxShadow: 'none' }}
          />
        </Box>
      ) : null}

      {pendingAttachments.length > 0 ? (
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mb: 0.75 }}>
          {pendingAttachments.map((pending) => (
            <Chip
              key={pending.key}
              size="small"
              variant="outlined"
              label={
                pending.attachment
                  ? `${pending.filename} (${formatAttachmentSize(pending.attachment.sizeBytes)})`
                  : `${pending.filename} — uploading…`
              }
              onDelete={() =>
                setPendingAttachments((prev) =>
                  prev.filter((item) => item.key !== pending.key),
                )
              }
              sx={{
                color: 'text.secondary',
                borderColor: 'divider',
                boxShadow: 'none',
                ...(plain ? { borderRadius: 0 } : {}),
              }}
            />
          ))}
        </Stack>
      ) : null}

      {uploadError ? (
        <Typography variant="body2" role="alert" sx={{ mb: 0.75, color: 'error.main' }}>
          {uploadError}
        </Typography>
      ) : null}

      <Stack direction="row" spacing={1} alignItems="flex-end">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,video/*"
          multiple
          hidden
          onChange={(event) => void handleFilesPicked(event)}
        />
        <Button
          type="button"
          variant="text"
          color="inherit"
          disabled={disabled || busy || !onUploadAttachment}
          onClick={() => fileInputRef.current?.click()}
          startIcon={<PaperclipGlyph />}
          aria-label="Attach image or video"
          title="Attach image or video"
          sx={{
            minWidth: 0,
            height: 40,
            flexShrink: 0,
            textTransform: 'none',
            // Plain (and normal): a quiet gray text button, no filled chrome.
            color: 'text.secondary',
          }}
        >
          Attach
        </Button>
        <TextField
          inputRef={inputRef}
          value={text}
          onChange={(e) => {
            const value = e.target.value;
            setText(value);
            updateMentionState(value, e.target.selectionStart ?? value.length);
          }}
          onKeyDown={onKeyDown}
          onClick={(e) => {
            const t = e.currentTarget.querySelector('textarea') ?? e.currentTarget.querySelector('input');
            if (t) updateMentionState(text, t.selectionStart ?? text.length);
          }}
          placeholder="Message the room — use @ to mention"
          sx={
            plain
              ? {
                  '& .MuiOutlinedInput-root': { borderRadius: 0 },
                  '& .MuiOutlinedInput-notchedOutline': {
                    border: 'none',
                    borderBottom: '1px solid var(--mui-palette-divider)',
                  },
                  '& .MuiOutlinedInput-root:hover .MuiOutlinedInput-notchedOutline': {
                    borderBottomColor: 'var(--mui-palette-text-secondary)',
                  },
                  '& .MuiOutlinedInput-root.Mui-focused .MuiOutlinedInput-notchedOutline': {
                    borderBottom: '1px solid var(--mui-palette-text-secondary)',
                  },
                  '& .MuiInputBase-input::placeholder': {
                    color: 'var(--mui-palette-text-secondary)',
                    opacity: 0.7,
                  },
                }
              : undefined
          }
          fullWidth
          multiline
          maxRows={5}
          size="small"
          disabled={disabled}
        />
        <Button
          type="submit"
          variant="contained"
          disabled={
            disabled || busy || uploading || (!text.trim() && readyAttachmentIds.length === 0)
          }
          sx={{ minWidth: 88, height: 40 }}
        >
          Send
        </Button>
      </Stack>
    </Box>
  );
}
