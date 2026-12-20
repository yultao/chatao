import type { FormEvent, ReactNode } from 'react';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from '@mui/material';

type Props = {
  /** Display name shown as the page title. */
  name: string;
  /** Stable id shown as a monospace caption under the name. */
  id: string;
  /** Label for the rename text field, e.g. "Name" or "Display name". */
  renameLabel: string;
  /** When false, Rename/Delete are not rendered at all. */
  canEdit?: boolean;
  busy: boolean;
  renaming: boolean;
  renameValue: string;
  onRenameValueChange: (value: string) => void;
  onStartRename: () => void;
  onCancelRename: () => void;
  onSubmitRename: (e: FormEvent) => void;
  confirmDelete: boolean;
  onConfirmDeleteChange: (open: boolean) => void;
  onDelete: () => void;
  deleteTitle: string;
  deleteBody: ReactNode;
  /** Extra lines under the id (runtime, …), hidden while renaming. */
  subheader?: ReactNode;
};

/**
 * Shared Flow/Bot detail header: name + id, Rename/Delete top-right,
 * inline rename form, and a delete confirmation dialog.
 */
export function DetailHeader({
  name,
  id,
  renameLabel,
  canEdit = true,
  busy,
  renaming,
  renameValue,
  onRenameValueChange,
  onStartRename,
  onCancelRename,
  onSubmitRename,
  confirmDelete,
  onConfirmDeleteChange,
  onDelete,
  deleteTitle,
  deleteBody,
  subheader,
}: Props) {
  return (
    <Box>
      {renaming ? (
        <Box component="form" onSubmit={onSubmitRename}>
          <TextField
            size="small"
            fullWidth
            label={renameLabel}
            value={renameValue}
            onChange={(e) => onRenameValueChange(e.target.value)}
            autoFocus
            sx={{ mb: 1 }}
          />
          <Stack direction="row" spacing={1}>
            <Button
              type="submit"
              size="small"
              variant="contained"
              disabled={busy || !renameValue.trim()}
            >
              Save name
            </Button>
            <Button size="small" disabled={busy} onClick={onCancelRename}>
              Cancel
            </Button>
          </Stack>
        </Box>
      ) : (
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
              <Stack direction="row" spacing={0.5} flexShrink={0}>
                <Button size="small" disabled={busy} onClick={onStartRename}>
                  Rename
                </Button>
                <Button
                  size="small"
                  color="error"
                  disabled={busy}
                  onClick={() => onConfirmDeleteChange(true)}
                >
                  Delete
                </Button>
              </Stack>
            ) : null}
          </Stack>
          {subheader}
        </>
      )}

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
