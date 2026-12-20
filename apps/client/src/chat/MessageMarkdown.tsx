import { Children, isValidElement, useEffect, useRef, useState, useMemo, type ReactNode } from 'react';
import { Box } from '@mui/material';
import ReactMarkdown, { type Options as MarkdownOptions } from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import type { Element, Root, Text } from 'hast';
import type { Image, PhrasingContent, Root as MdastRoot } from 'mdast';
import { SKIP, visit } from 'unist-util-visit';
import type { MessageMention } from '@chatao/protocol';
import { getStoredToken } from '../api/http';
import { apiUrl } from '../config';
import { MermaidBlock } from './MermaidBlock';
import {
  allowedImageKind,
  bareMessageImage,
  localImageRoute,
  mediaKindOfSrc,
  preparedImageSrc,
  splitMessageImages,
  type TimelineImage,
} from './messageImage';

/** Private-use markers — survive Markdown parse as plain text. */
const MENTION_START = '\uE000';
const MENTION_END = '\uE001';
const MENTION_RE = /\uE000(\d+)\uE001/g;

/**
 * Trailing id/kind annotations bots embed for routing, ASCII or fullwidth parens:
 * `@Engineer (id=bot_seed_engineer kind=bot)` / `@Engineer（id=… kind=bot）`.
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
  tagNames: (defaultSchema.tagNames ?? []).filter((tag) => tag !== 'iframe'),
  attributes: {
    ...defaultSchema.attributes,
    img: ['src', 'alt', 'title'],
    span: [
      ...(defaultSchema.attributes?.span ?? []),
      'className',
      'dataMentionKind',
      'dataMentionIndex',
    ],
    code: [...(defaultSchema.attributes?.code ?? []), 'className'],
  },
  protocols: {
    ...defaultSchema.protocols,
    src: ['http', 'https'],
  },
};

function hastSrc(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Point local markdown images at the file route before sanitize checks the src scheme. */
function rehypePrepareImages() {
  return (tree: Root) => {
    visit(tree, 'element', (node: Element) => {
      if (node.tagName !== 'img') return;
      const next = preparedImageSrc(hastSrc(node.properties?.src));
      if (!next) return;
      node.properties = { ...node.properties, src: next };
    });
  };
}

function toMdImage(image: TimelineImage): Image {
  return { type: 'image', url: image.src, alt: '' };
}

/** The fragment is one image token, optionally wrapped or surrounded by space. */
function onlyImage(value: string): TimelineImage | null {
  const parts = splitMessageImages(value.trim());
  if (parts.length === 1 && parts[0]?.kind === 'image') return parts[0].image;
  return null;
}

function phrasingText(node: PhrasingContent): string {
  switch (node.type) {
    case 'text':
    case 'inlineCode':
    case 'html':
      return node.value;
    case 'delete':
    case 'emphasis':
    case 'link':
    case 'linkReference':
    case 'strong':
      return node.children.map(phrasingText).join('');
    default:
      return '';
  }
}

/**
 * Turn each image URL or local image path in prose into an image node.
 * Fenced code is left alone. A backtick span counts only when it is the token.
 * Runs before autolink so a picture URL does not become a plain link.
 */
function remarkInlineImages() {
  return (tree: MdastRoot) => {
    visit(tree, 'link', (node, index, parent) => {
      if (!parent || index == null) return;
      const image = onlyImage(node.url);
      if (!image) return;
      const children = parent.children as PhrasingContent[];
      const picture = toMdImage(image);
      if (phrasingText(node).trim() === node.url.trim()) {
        children.splice(index, 1, picture);
        return [SKIP, index + 1];
      }
      children.splice(index, 1, node, picture);
      return [SKIP, index + 2];
    });

    visit(tree, 'inlineCode', (node, index, parent) => {
      if (!parent || index == null) return;
      const image = onlyImage(node.value);
      if (!image) return;
      const children = parent.children as PhrasingContent[];
      children.splice(index, 1, toMdImage(image));
      return [SKIP, index + 1];
    });

    visit(tree, 'text', (node, index, parent) => {
      if (!parent || index == null) return;
      const parts = splitMessageImages(node.value);
      if (!parts.some((part) => part.kind === 'image')) return;
      const nodes: PhrasingContent[] = parts.map((part) =>
        part.kind === 'text' ? { type: 'text', value: part.value } : toMdImage(part.image),
      );
      const children = parent.children as PhrasingContent[];
      children.splice(index, 1, ...nodes);
      return index + nodes.length;
    });
  };
}

/** Drop img nodes whose src is not http(s) or the local image route. */
function rehypeDropDisallowedImages() {
  return (tree: Root) => {
    visit(tree, 'element', (node: Element, index, parent) => {
      if (node.tagName !== 'img' || parent == null || index == null) return;
      if (allowedImageKind(hastSrc(node.properties?.src))) return;
      parent.children.splice(index, 1);
      return index;
    });
  };
}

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
    color: isBot ? 'var(--chatao-mention-bot)' : 'var(--chatao-mention-human)',
    fontWeight: 600,
    bgcolor: isBot ? 'var(--chatao-mention-bot-bg)' : 'var(--chatao-mention-human-bg)',
    px: 0.4,
    borderRadius: 0.75,
  } as const;
}

const imageSx = {
  display: 'block',
  maxWidth: '100%',
  height: 'auto',
  borderRadius: 1,
  my: 0.5,
} as const;

const videoSx = {
  display: 'block',
  maxWidth: '100%',
  maxHeight: 480,
  borderRadius: 1,
  my: 0.5,
  bgcolor: 'black',
} as const;

/**
 * The src is the authenticated file route. If the browser does not send the
 * session cookie (cross-site), load the same route with the bearer token.
 */
function LocalImage({
  src,
  alt,
  title,
  media = 'image',
}: {
  src: string;
  alt: string;
  title?: string;
  media?: 'image' | 'video';
}) {
  const [shown, setShown] = useState(src);
  const blobUrl = useRef<string | null>(null);
  const attempted = useRef(false);

  useEffect(() => {
    attempted.current = false;
    setShown(src);
    // <video> does not reliably fire onError for a failed src load, so the
    // img-style fallback never runs. Fetch local videos up front with the
    // bearer token and play the blob instead.
    if (media !== 'video') return;
    let cancelled = false;
    const token = getStoredToken();
    void fetch(src, {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then(async (res) => {
        if (!res.ok) return null;
        const type = res.headers.get('content-type') ?? '';
        if (!type.startsWith('video/')) return null;
        return res.blob();
      })
      .then((blob) => {
        if (!blob || cancelled) return;
        const url = URL.createObjectURL(blob);
        if (blobUrl.current) URL.revokeObjectURL(blobUrl.current);
        blobUrl.current = url;
        setShown(url);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [src, media]);

  useEffect(() => {
    return () => {
      if (blobUrl.current) {
        URL.revokeObjectURL(blobUrl.current);
        blobUrl.current = null;
      }
    };
  }, []);

  const onError = () => {
        if (attempted.current) return;
        attempted.current = true;
        const token = getStoredToken();
        void fetch(src, {
          credentials: 'include',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        })
          .then(async (res) => {
            if (!res.ok) return null;
            const type = res.headers.get('content-type') ?? '';
            if (!type.startsWith('image/') && !type.startsWith('video/')) return null;
            return res.blob();
          })
          .then((blob) => {
            if (!blob) return;
            const url = URL.createObjectURL(blob);
            if (blobUrl.current) URL.revokeObjectURL(blobUrl.current);
            blobUrl.current = url;
            setShown(url);
          })
          .catch(() => undefined);
  };

  if (media === 'video') {
    return (
      <Box
        component="video"
        src={shown}
        title={title ?? alt}
        controls
        preload="metadata"
        playsInline
        sx={videoSx}
        onError={onError}
      />
    );
  }
  return (
    <Box component="img" src={shown} alt={alt} title={title} sx={imageSx} onError={onError} />
  );
}

function remoteVideo(src: string, alt: string, title?: string) {
  return (
    <Box
      component="video"
      src={src}
      title={title ?? alt}
      controls
      preload="metadata"
      playsInline
      sx={videoSx}
    />
  );
}

function remoteImage(src: string, alt: string, title?: string) {
  return (
    <Box
      component="img"
      src={src}
      alt={alt}
      title={title}
      referrerPolicy="no-referrer"
      sx={imageSx}
    />
  );
}

function markdownComponents(streaming = false): NonNullable<MarkdownOptions['components']> {
  return {
    img: ({ src, alt, title }) => {
      if (streaming) return null;
      const raw = typeof src === 'string' ? src : '';
      const kind = allowedImageKind(raw);
      if (!kind) return null;
      const label = typeof alt === 'string' ? alt : '';
      const tip = typeof title === 'string' ? title : undefined;
      const media = mediaKindOfSrc(raw);
      if (kind === 'local') {
        const route = raw.trim().startsWith('/api/local-images?') ? raw.trim() : localImageRoute(raw);
        return <LocalImage src={apiUrl(route)} alt={label} title={tip} media={media} />;
      }
      return media === 'video'
        ? remoteVideo(raw.trim(), label, tip)
        : remoteImage(raw.trim(), label, tip);
    },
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
    fontFamily: 'var(--chatao-heading-font)',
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
    bgcolor: 'var(--chatao-code-bg)',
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
    bgcolor: 'var(--chatao-code-bg)',
  },
  '& a': {
    color: 'primary.main',
    textDecoration: 'underline',
    textUnderlineOffset: 2,
  },
  '& img': {
    display: 'block',
    maxWidth: '100%',
    height: 'auto',
    borderRadius: 1,
    my: 0.5,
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
    bgcolor: 'var(--chatao-code-bg)',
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
    bgcolor: 'var(--chatao-row-alt)',
  },
} as const;

const EMPTY_MENTIONS: readonly MessageMention[] = [];

type Props = {
  text: string;
  mentions?: readonly MessageMention[];
  /**
   * Partial streamed text: render Markdown, but do not turn image/video
   * tokens into media yet — a half-typed path would flicker broken media.
   * The durable message re-renders with media enabled.
   */
  streaming?: boolean;
};

/**
 * Safe Markdown body for room messages. Preserves structured @mention chips
 * via range placeholders; plain multi-line text still wraps with soft breaks.
 * ```mermaid fences render as diagrams; a bad diagram stays a code block.
 * Each remote image URL and each local image path renders as a picture,
 * including when other words are in the same message. A query string still
 * counts, and so does a token wrapped in quotes or backticks. Fenced code
 * stays code. The stored text is not changed here.
 */
export function MessageMarkdown({ text, mentions, streaming = false }: Props) {
  const mentionList = mentions ?? EMPTY_MENTIONS;
  const picture = !streaming && mentionList.length === 0 ? bareMessageImage(text) : null;
  const { markdown, slots } = useMemo(
    () => encodeMentions(text, mentionList),
    [text, mentionList],
  );

  const rehypePlugins = useMemo(
    (): NonNullable<MarkdownOptions['rehypePlugins']> => [
      rehypePrepareImages,
      [rehypeSanitize, sanitizeSchema],
      rehypeDropDisallowedImages,
      rehypeChataoMentions(slots),
    ],
    [slots],
  );

  const components = useMemo(() => markdownComponents(streaming), [streaming]);

  if (picture) {
    return (
      <Box sx={markdownSx}>
        {picture.kind === 'local' ? (
          <LocalImage src={apiUrl(picture.src)} alt="" media={picture.media} />
        ) : picture.media === 'video' ? (
          remoteVideo(picture.src, '')
        ) : (
          remoteImage(picture.src, '')
        )}
      </Box>
    );
  }

  return (
    <Box sx={markdownSx}>
      <ReactMarkdown
        remarkPlugins={streaming ? [remarkGfm, remarkBreaks] : [remarkInlineImages, remarkGfm, remarkBreaks]}
        rehypePlugins={rehypePlugins}
        components={components}
      >
        {markdown}
      </ReactMarkdown>
    </Box>
  );
}
