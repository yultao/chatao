import type { ReactNode } from 'react';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from '@mui/material';

type Props = {
  /** Display name shown as the page title. */
  name: string;
  /** Stable id shown as a monospace caption under the name. */
  id: string;
  /** When false, Delete is not rendered at all. */
  canEdit?: boolean;
  busy: boolean;
  confirmDelete: boolean;
  onConfirmDeleteChange: (open: boolean) => void;
  onDelete: () => void;
  deleteTitle: string;
  deleteBody: ReactNode;
  /** Extra lines under the id (runtime, …). */
  subheader?: ReactNode;
};

/**
 * Shared Flow/Bot detail header: name + id, Delete top-right, and a
 * delete confirmation dialog. Name is edited in the page's own form.
 */
export function DetailHeader({
  name,
  id,
  canEdit = true,
  busy,
  confirmDelete,
  onConfirmDeleteChange,
  onDelete,
  deleteTitle,
  deleteBody,
  subheader,
}: Props) {
  return (
    <Box>
      <>
        <Stack
          direction="row"
          alignItems="flex-start"
          justifyContent="space-between"
          spacing={1}
        >
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="h6" sx={{ fontFamily: 'var(--chatao-heading-font)' }}>
              {name}
            </Typography>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ fontFamily: 'ui-monospace, monospace' }}
            >
              {id}
            </Typography>
          </Box>
          {canEdit ? (
            <Button
              size="small"
              color="error"
              disabled={busy}
              onClick={() => onConfirmDeleteChange(true)}
              sx={{ flexShrink: 0 }}
            >
              Delete
            </Button>
          ) : null}
        </Stack>
        {subheader}
      </>

      <Dialog
        open={confirmDelete}
        onClose={() => (!busy ? onConfirmDeleteChange(false) : undefined)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>{deleteTitle}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">{deleteBody}</Typography>
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => onConfirmDeleteChange(false)}>
            Cancel
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={busy}
            onClick={onDelete}
          >
            Delete permanently
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
