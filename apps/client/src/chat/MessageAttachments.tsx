import { Box, Stack, Typography } from '@mui/material';
import { attachmentUrl } from '../api/http';
import type { AttachmentRef } from '../api/types';
import { usePlainAppearance } from '../appearance';

/** Human-readable byte size, e.g. `812 B`, `12.4 KB`, `3.1 MB`. */
export function formatAttachmentSize(sizeBytes: number): string {
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0) return '';
  if (sizeBytes < 1024) return `${Math.round(sizeBytes)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = sizeBytes / 1024;
  let unit = units[0]!;
  for (let i = 1; i < units.length && value >= 1024; i += 1) {
    value /= 1024;
    unit = units[i]!;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${unit}`;
}

/**
 * Files attached to a message, rendered under its text (not inside the
 * Markdown): images inline, videos with controls, anything else as a
 * download link with name and size. Bytes come from
 * `GET /api/attachments/:id` with the session cookie.
 */
export function MessageAttachments({ attachments }: { attachments: readonly AttachmentRef[] }) {
  const plain = usePlainAppearance();
  if (!attachments.length) return null;
  return (
    <Stack spacing={0.75} sx={{ mt: 0.75 }}>
      {attachments.map((attachment) => {
        const src = attachmentUrl(attachment.id);
        if (attachment.kind === 'image') {
          return (
            <Box
              key={attachment.id}
              component="img"
              src={src}
              alt={attachment.filename}
              title={attachment.filename}
              sx={{
                display: 'block',
                // Stack is a flex column: without flex-start the img is
                // stretched to the full message width, and maxHeight then
                // distorts it in wide windows. Natural size, capped only.
                alignSelf: 'flex-start',
                width: 'auto',
                maxWidth: '100%',
                maxHeight: 480,
                height: 'auto',
                objectFit: 'contain',
                borderRadius: plain ? 0 : 1,
              }}
            />
          );
        }
        if (attachment.kind === 'video') {
          return (
            <Box
              key={attachment.id}
              component="video"
              src={src}
              title={attachment.filename}
              controls
              preload="metadata"
              playsInline
              sx={{
                display: 'block',
                alignSelf: 'flex-start',
                width: 'auto',
                maxWidth: '100%',
                maxHeight: 480,
                height: 'auto',
                objectFit: 'contain',
                borderRadius: plain ? 0 : 1,
                bgcolor: 'black',
              }}
            />
          );
        }
        const size = formatAttachmentSize(attachment.sizeBytes);
        return (
          <Typography key={attachment.id} variant="body2">
            <Box
              component="a"
              href={src}
              download={attachment.filename}
              sx={{ color: 'primary.main', textDecoration: 'underline', textUnderlineOffset: 2 }}
            >
              {attachment.filename}
            </Box>
            {size ? (
              <Box component="span" sx={{ color: 'text.secondary' }}>
                {' '}
                ({size})
              </Box>
            ) : null}
          </Typography>
        );
      })}
    </Stack>
  );
}
