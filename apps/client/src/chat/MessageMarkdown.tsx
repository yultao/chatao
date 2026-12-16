import { Children, isValidElement, useMemo, type ReactNode } from 'react';
import { Box } from '@mui/material';
import ReactMarkdown, { type Options as MarkdownOptions } from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import type { Element, Root, Text } from 'hast';
import { visit } from 'unist-util-visit';
import type { MessageMention } from '@chatao/protocol';
import { MermaidBlock } from './MermaidBlock';

/** Private-use markers — survive Markdown parse as plain text. */
const MENTION_START = '\uE000';
const MENTION_END = '\uE001';
const MENTION_RE = /\uE000(\d+)\uE001/g;

/**
 * Trailing id/kind annotations bots embed for routing, ASCII or fullwidth parens:
 * `@Developer (id=bot_seed_developer kind=bot)` / `@Developer（id=… kind=bot）`.
 * Strip for display only — structured `mentions[]` stays authoritative for wake.
 */
const MENTION_ANNOTATION_RE =
  /\s*[(（]\s*id=[^\s)）]+\s+kind=(?:bot|user|room)\s*[)）]/gi;

type MentionSlot = {
  mention: MessageMention;
  label: string;
};

/** Visible chip text: `@Name` only (no id/kind annotation). */
export function displayMentionLabel(mention: MessageMention, rawSlice: string): string {
  const name = mention.displayName?.trim();
  if (name) return `@${name}`;
  const cleaned = rawSlice.replace(MENTION_ANNOTATION_RE, '').trim();
  if (cleaned.startsWith('@')) return cleaned;
  if (cleaned) return `@${cleaned}`;
  return rawSlice.trim() || '@';
}

/** Remove orphan id/kind annotations from visible message text. */
export function stripMentionAnnotations(text: string): string {
  return text.replace(MENTION_ANNOTATION_RE, '');
}

const sanitizeSchema = {
  ...defaultSchema,
  tagNames: (defaultSchema.tagNames ?? []).filter((tag) => tag !== 'img' && tag !== 'iframe'),
  attributes: {
    ...defaultSchema.attributes,
    span: [
      ...(defaultSchema.attributes?.span ?? []),
      'className',
      'dataMentionKind',
      'dataMentionIndex',
    ],
    code: [...(defaultSchema.attributes?.code ?? []), 'className'],
  },
};

function encodeMentions(
  text: string,
  mentions: readonly MessageMention[],
): { markdown: string; slots: MentionSlot[] } {
  const ranges = mentions
    .filter((m) => m.range && m.range.start >= 0 && m.range.end > m.range.start)
    .map((m) => ({ start: m.range!.start, end: m.range!.end, mention: m }))
    .sort((a, b) => a.start - b.start);

  const slots: MentionSlot[] = [];
  let markdown = '';
  let cursor = 0;
  let lastEnd = 0;

  for (const r of ranges) {
    if (r.start < lastEnd) continue;
    if (r.start > text.length || r.end > text.length) continue;
    markdown += stripMentionAnnotations(text.slice(cursor, r.start));
    const rawSlice = text.slice(r.start, r.end);
    const label = displayMentionLabel(r.mention, rawSlice);
    const idx = slots.length;
    slots.push({ mention: r.mention, label });
    markdown += `${MENTION_START}${idx}${MENTION_END}`;
    cursor = r.end;
    lastEnd = r.end;
  }
  markdown += stripMentionAnnotations(text.slice(cursor));
  return { markdown, slots };
}

/** Turn mention placeholders in text nodes into styled `<span class="chatao-mention">`. */
function rehypeChataoMentions(slots: MentionSlot[]) {
  return () => (tree: Root) => {
    visit(tree, 'text', (node: Text, index, parent) => {
      if (parent == null || index == null) return;
      if (!node.value.includes(MENTION_START)) return;

      const value = node.value;
      const parts: Array<Text | Element> = [];
      let last = 0;
      const re = new RegExp(MENTION_RE.source, 'g');
      let match: RegExpExecArray | null;

      while ((match = re.exec(value)) !== null) {
        if (match.index > last) {
          parts.push({ type: 'text', value: value.slice(last, match.index) });
        }
        const idx = Number(match[1]);
        const slot = slots[idx];
        if (slot) {
          parts.push({
            type: 'element',
            tagName: 'span',
            properties: {
              className: ['chatao-mention'],
              dataMentionKind: slot.mention.kind,
              dataMentionIndex: String(idx),
            },
            children: [{ type: 'text', value: slot.label }],
          });
        } else {
          parts.push({ type: 'text', value: match[0] });
        }
        last = match.index + match[0].length;
      }

      if (last < value.length) {
        parts.push({ type: 'text', value: value.slice(last) });
      }
      if (!parts.length) return;

      parent.children.splice(index, 1, ...parts);
      return index + parts.length;
    });
  };
}

function classList(className: unknown): string[] {
  if (typeof className === 'string') return className.split(/\s+/).filter(Boolean);
  if (Array.isArray(className)) return className.map(String);
  return [];
}

function nodeText(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return nodeText(node.props.children);
  return '';
}

/** Source of a ```mermaid fence, or null when this pre is any other code block. */
function mermaidFenceSource(children: ReactNode): string | null {
  for (const part of Children.toArray(children)) {
    if (!isValidElement<{ className?: unknown; children?: ReactNode }>(part)) continue;
    const isMermaid = classList(part.props.className).some(
      (name) => name.toLowerCase() === 'language-mermaid',
    );
    if (!isMermaid) continue;
    return nodeText(part.props.children).replace(/\n$/, '');
  }
  return null;
}

function mentionChipSx(kind: string) {
  const isBot = kind === 'bot';
  return {
    color: isBot ? '#b45309' : 'primary.dark',
    fontWeight: 600,
    bgcolor: isBot ? 'rgba(245,158,11,0.15)' : 'rgba(15,118,110,0.12)',
    px: 0.4,
    borderRadius: 0.75,
  } as const;
}

function markdownComponents(): NonNullable<MarkdownOptions['components']> {
  return {
    span: ({ className, children, ...props }) => {
      const classes = classList(className);
      if (classes.includes('chatao-mention')) {
        const kind =
          (props as { 'data-mention-kind'?: string; dataMentionKind?: string })[
            'data-mention-kind'
          ] ??
          (props as { dataMentionKind?: string }).dataMentionKind ??
          'user';
        return (
          <Box component="span" sx={mentionChipSx(kind)}>
            {children as ReactNode}
          </Box>
        );
      }
      return (
        <span className={className} {...props}>
          {children}
        </span>
      );
    },
    a: ({ href, children }) => (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ),
    table: ({ children }) => (
      <Box className="chatao-md-table-wrap">
        <table>{children}</table>
      </Box>
    ),
    pre: ({ children }) => {
      const source = mermaidFenceSource(children);
      if (source != null) return <MermaidBlock source={source} />;
      return <pre>{children}</pre>;
    },
  };
}

const markdownSx = {
  wordBreak: 'break-word',
  fontSize: '1rem',
  lineHeight: 1.5,
  color: 'text.primary',
  '& p': { m: 0, mb: 1, '&:last-child': { mb: 0 } },
  '& h1, & h2, & h3, & h4, & h5, & h6': {
    fontFamily: '"Syne", sans-serif',
    fontWeight: 700,
    lineHeight: 1.25,
    mt: 1,
    mb: 0.75,
    '&:first-child': { mt: 0 },
  },
  '& h1': { fontSize: '1.35rem' },
  '& h2': { fontSize: '1.2rem' },
  '& h3': { fontSize: '1.1rem' },
  '& h4, & h5, & h6': { fontSize: '1rem' },
  '& ul, & ol': { m: 0, mb: 1, pl: 2.5, '&:last-child': { mb: 0 } },
  '& li': { mb: 0.25 },
  '& blockquote': {
    m: 0,
    mb: 1,
    pl: 1.5,
    borderLeft: '3px solid',
    borderColor: 'divider',
    color: 'text.secondary',
    '&:last-child': { mb: 0 },
  },
  '& pre': {
    m: 0,
    mb: 1,
    p: 1.25,
    overflow: 'auto',
    borderRadius: 1,
    bgcolor: 'rgba(15,23,32,0.06)',
    fontSize: '0.85rem',
    lineHeight: 1.45,
    '&:last-child': { mb: 0 },
  },
  '& .chatao-mermaid': {
    mb: 1,
    overflowX: 'auto',
    maxWidth: '100%',
    borderRadius: 1,
    bgcolor: 'background.paper',
    border: '1px solid',
    borderColor: 'divider',
    p: 1,
    '&:last-child': { mb: 0 },
    '& svg': {
      display: 'block',
      maxWidth: '100%',
      height: 'auto',
    },
  },
  '& code': {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    fontSize: '0.9em',
  },
  '& :not(pre) > code': {
    px: 0.5,
    py: 0.15,
    borderRadius: 0.5,
    bgcolor: 'rgba(15,23,32,0.06)',
  },
  '& a': {
    color: 'primary.main',
    textDecoration: 'underline',
    textUnderlineOffset: 2,
  },
  '& hr': {
    my: 1.5,
    border: 0,
    borderTop: '1px solid',
    borderColor: 'divider',
  },
  '& .chatao-md-table-wrap': {
    overflowX: 'auto',
    maxWidth: '100%',
    mb: 1,
    WebkitOverflowScrolling: 'touch',
    '&:last-child': { mb: 0 },
  },
  '& .chatao-md-table-wrap table': {
    borderCollapse: 'collapse',
    width: '100%',
    minWidth: 'max-content',
    fontSize: '0.9rem',
    lineHeight: 1.4,
  },
  '& thead th': {
    bgcolor: 'rgba(15,23,32,0.06)',
    fontWeight: 700,
    textAlign: 'left',
  },
  '& th, & td': {
    border: '1px solid',
    borderColor: 'divider',
    px: 1,
    py: 0.5,
    verticalAlign: 'top',
  },
  '& tbody tr:nth-of-type(even)': {
    bgcolor: 'rgba(15,23,32,0.03)',
  },
} as const;

const EMPTY_MENTIONS: readonly MessageMention[] = [];

type Props = {
  text: string;
  mentions?: readonly MessageMention[];
};

/**
 * Safe Markdown body for room messages. Preserves structured @mention chips
 * via range placeholders; plain multi-line text still wraps with soft breaks.
 * ```mermaid fences render as diagrams; a bad diagram stays a code block.
 */
export function MessageMarkdown({ text, mentions }: Props) {
  const mentionList = mentions ?? EMPTY_MENTIONS;
  const { markdown, slots } = useMemo(
    () => encodeMentions(text, mentionList),
    [text, mentionList],
  );

  const rehypePlugins = useMemo(
    (): NonNullable<MarkdownOptions['rehypePlugins']> => [
      [rehypeSanitize, sanitizeSchema],
      rehypeChataoMentions(slots),
    ],
    [slots],
  );

  const components = useMemo(() => markdownComponents(), []);

  return (
    <Box sx={markdownSx}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkBreaks]}
        rehypePlugins={rehypePlugins}
        components={components}
      >
        {markdown}
      </ReactMarkdown>
    </Box>
  );
}
