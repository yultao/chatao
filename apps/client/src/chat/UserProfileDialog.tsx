import { useEffect, useState, type FormEvent } from 'react';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { useColorScheme } from '@mui/material/styles';
import { api } from '../api/http';
import type { PublicUser } from '../api/types';
import {
  useAppearanceStyle,
  writeAppearanceStyle,
  type AppearanceStyle,
} from '../appearance';
import { ink } from '../theme';

type Props = {
  open: boolean;
  user: PublicUser;
  onClose: () => void;
  onUpdated: (user: PublicUser) => void;
  onLogout: () => void;
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
}

export function UserProfileDialog({ open, user, onClose, onUpdated, onLogout }: Props) {
  const { mode, setMode } = useColorScheme();
  const style = useAppearanceStyle();
  const plain = style === 'plain';
  const [displayName, setDisplayName] = useState(user.displayName);
  const [avatarUrl, setAvatarUrl] = useState(user.avatarUrl ?? '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDisplayName(user.displayName);
    setAvatarUrl(user.avatarUrl ?? '');
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setError(null);
    setOk(null);
  }, [open, user]);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      const patch: {
        displayName?: string;
        avatarUrl?: string | null;
        currentPassword?: string;
        newPassword?: string;
      } = {};

      const nextDisplayName = displayName.trim();
      if (!nextDisplayName) {
        setError('Display name must not be empty');
        setBusy(false);
        return;
      }
      if (nextDisplayName !== user.displayName) {
        patch.displayName = nextDisplayName;
      }

      const nextAvatar = avatarUrl.trim();
      const prevAvatar = user.avatarUrl ?? '';
      if (nextAvatar !== prevAvatar) {
        patch.avatarUrl = nextAvatar === '' ? null : nextAvatar;
      }

      const changingPassword = Boolean(currentPassword || newPassword || confirmPassword);
      if (changingPassword) {
        if (!currentPassword || !newPassword) {
          setError('Enter current and new password to change it');
          setBusy(false);
          return;
        }
        if (newPassword.length < 4) {
          setError('New password must be at least 4 characters');
          setBusy(false);
          return;
        }
        if (newPassword !== confirmPassword) {
          setError('New password confirmation does not match');
          setBusy(false);
          return;
        }
        patch.currentPassword = currentPassword;
        patch.newPassword = newPassword;
      }

      if (Object.keys(patch).length === 0) {
        onClose();
        return;
      }

      const { user: updated } = await api.updateMe(patch);
      onUpdated(updated);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      const updatedParts = [
        ...(patch.displayName !== undefined ? ['display name'] : []),
        ...(patch.avatarUrl !== undefined ? ['avatar'] : []),
        ...(changingPassword ? ['password'] : []),
      ];
      setOk(`Updated: ${updatedParts.join(', ')}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update profile');
    } finally {
      setBusy(false);
    }
  }

  const roleLabel = user.role === 'admin' ? 'admin' : 'user';

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle sx={{ fontFamily: 'var(--chatao-heading-font)' }}>Profile</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2.5} component="form" id="user-profile-form" onSubmit={handleSave}>
          {error ? <Alert severity="error">{error}</Alert> : null}
          {ok ? <Alert severity="success">{ok}</Alert> : null}

          <Stack direction="row" spacing={2} alignItems="center">
            {plain ? null : (
            <Avatar
              src={avatarUrl.trim() || undefined}
              sx={{ width: 56, height: 56, bgcolor: ink.humanAvatarBg, fontSize: 18 }}
            >
              {initials(displayName || user.username)}
            </Avatar>
            )}
            <Stack spacing={0.25} sx={{ minWidth: 0 }}>
              <Typography variant="h6" noWrap sx={{ letterSpacing: '-0.02em' }}>
                {user.displayName}
              </Typography>
              <Typography variant="body2" color="text.secondary" noWrap>
                @{user.username}
              </Typography>
              <Typography
                variant="caption"
                sx={{
                  color: user.role === 'admin' ? ink.botAmber : 'text.secondary',
                  fontWeight: 700,
                  letterSpacing: '0.06em',
                  textTransform: 'uppercase',
                }}
              >
                role · {roleLabel}
              </Typography>
            </Stack>
          </Stack>

          <TextField
            label="Username"
            value={user.username}
            fullWidth
            size="small"
            disabled
            helperText="Login name — cannot be changed"
          />

          <TextField
            label="Display name"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            fullWidth
            size="small"
            disabled={busy}
            helperText="Name shown in rooms"
          />

          <TextField
            label="Avatar URL"
            value={avatarUrl}
            onChange={(e) => setAvatarUrl(e.target.value)}
            fullWidth
            size="small"
            disabled={busy}
            helperText="Paste an image URL, or clear to remove"
          />

          <Stack spacing={1}>
            <Typography variant="overline" color="text.secondary" sx={{ letterSpacing: '0.08em' }}>
              Appearance
            </Typography>
            <Stack direction="row" spacing={1.5} alignItems="center">
              <Typography variant="body2" color="text.secondary" sx={{ width: 44 }}>
                Style
              </Typography>
              <ToggleButtonGroup
                exclusive
                size="small"
                value={style}
                onChange={(_, next: AppearanceStyle | null) => {
                  if (next) writeAppearanceStyle(next);
                }}
                aria-label="Appearance style"
              >
                <ToggleButton value="normal">Normal</ToggleButton>
                <ToggleButton value="plain">Plain</ToggleButton>
              </ToggleButtonGroup>
            </Stack>
            <Stack direction="row" spacing={1.5} alignItems="center">
              <Typography variant="body2" color="text.secondary" sx={{ width: 44 }}>
                Mode
              </Typography>
              <ToggleButtonGroup
                exclusive
                size="small"
                value={mode ?? 'system'}
                onChange={(_, next: 'light' | 'dark' | 'system' | null) => {
                  if (next) setMode(next);
                }}
                aria-label="Color mode"
              >
                <ToggleButton value="light">Light</ToggleButton>
                <ToggleButton value="dark">Dark</ToggleButton>
                <ToggleButton value="system">System</ToggleButton>
              </ToggleButtonGroup>
            </Stack>
          </Stack>

          <Stack spacing={1.5}>
            <Typography variant="overline" color="text.secondary" sx={{ letterSpacing: '0.08em' }}>
              Change password
            </Typography>
            <TextField
              label="Current password"
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              fullWidth
              size="small"
              disabled={busy}
              autoComplete="current-password"
            />
            <TextField
              label="New password"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              fullWidth
              size="small"
              disabled={busy}
              autoComplete="new-password"
            />
            <TextField
              label="Confirm new password"
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              fullWidth
              size="small"
              disabled={busy}
              autoComplete="new-password"
            />
          </Stack>

          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ fontFamily: 'ui-monospace, monospace' }}
          >
            id: {user.id}
          </Typography>

          <Box
            sx={{
              pt: 1,
              borderTop: '1px solid',
              borderColor: 'divider',
            }}
          >
            <Button disabled={busy} onClick={onLogout} title="Sign out">
              Out
            </Button>
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          Close
        </Button>
        <Button type="submit" form="user-profile-form" variant="contained" disabled={busy}>
          Save
        </Button>
      </DialogActions>
    </Dialog>
  );
}
