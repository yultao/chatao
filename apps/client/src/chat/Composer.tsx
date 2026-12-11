import { useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  Box,
  Button,
  List,
  ListItemButton,
  ListItemText,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import type { ActorRef, MessageMention } from '@chatao/protocol';

type Props = {
  members: ActorRef[];
  disabled?: boolean;
  onSend: (input: { text: string; mentions: MessageMention[] }) => Promise<void> | void;
};

type MentionCandidate = ActorRef & { label: string };

/**
 * Build structured mentions for send.
 *
 * Prefer ids captured from autocomplete selection (`selectedById`) so the
 * mention target matches the roster ActorRef.id (seed bot ids), not a fragile
 * name-only guess. Fall back to scanning `@displayName` against current members
 * for manually typed mentions.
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
  //    `@Developer (id=bot_seed_developer kind=bot)`
  {
    const annotatedRe =
      /@([^\s(@（]+)\s*[(（]\s*id=([^\s)）]+)\s+kind=(bot|user|room)\s*[)）]/gi;
    let match: RegExpExecArray | null;
    while ((match = annotatedRe.exec(text)) !== null) {
      const displayName = match[1]!;
      const id = match[2]!;
      const kind = match[3]!.toLowerCase() as MessageMention['kind'];
      pushMention({
        id,
        kind,
        displayName,
        range: { start: match.index, end: match.index + match[0].length },
      });
    }
  }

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
  for (const m of sorted) {
    const needle = `@${m.label}`;
    let from = 0;
    while (from < text.length) {
      const idx = text.indexOf(needle, from);
      if (idx === -1) break;
      const after = idx + needle.length;
      const beforeOk = idx === 0 || /\s|[([{"']/.test(text[idx - 1] ?? '');
      const afterOk =
        after >= text.length || /[\s,.!?;:)\]（(]/.test(text[after] ?? '');
      if (beforeOk && afterOk) {
        pushMention({
          id: m.id,
          kind: m.kind === 'bot' ? 'bot' : 'user',
          displayName: m.label,
          range: { start: idx, end: after },
        });
      }
      from = idx + 1;
    }
  }

  mentions.sort((a, b) => (a.range?.start ?? 0) - (b.range?.start ?? 0));
  return { text, mentions };
}

export function Composer({ members, disabled, onSend }: Props) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionStart, setMentionStart] = useState<number | null>(null);
  const [highlight, setHighlight] = useState(0);
  /** Ids chosen via autocomplete — authoritative for structured mentions[].id. */
  const selectedMentionsRef = useRef<Map<string, MessageMention>>(new Map());
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);

  const candidates: MentionCandidate[] = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return members
      .map((m) => ({ ...m, label: m.displayName ?? m.id }))
      .filter((m) => m.label.toLowerCase().includes(q))
      .slice(0, 8);
  }, [members, mentionQuery]);

  function updateMentionState(value: string, caret: number) {
    const before = value.slice(0, caret);
    const match = before.match(/(^|[\s([{"'])@([^\s@]*)$/);
    if (!match) {
      setMentionQuery(null);
      setMentionStart(null);
      setHighlight(0);
      return;
    }
    const atIndex = before.lastIndexOf('@');
    setMentionStart(atIndex);
    setMentionQuery(match[2] ?? '');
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

  async function submit() {
    const trimmed = text.trim();
    if (!trimmed || busy || disabled) return;
    setBusy(true);
    try {
      const payload = buildMentions(trimmed, members, selectedMentionsRef.current);
      await onSend(payload);
      setText('');
      selectedMentionsRef.current.clear();
      setMentionQuery(null);
      setMentionStart(null);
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
        bgcolor: 'rgba(247,250,252,0.95)',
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

      <Stack direction="row" spacing={1} alignItems="flex-end">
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
          fullWidth
          multiline
          maxRows={5}
          size="small"
          disabled={disabled}
        />
        <Button
          type="submit"
          variant="contained"
          disabled={disabled || busy || !text.trim()}
          sx={{ minWidth: 88, height: 40 }}
        >
          Send
        </Button>
      </Stack>
    </Box>
  );
}
