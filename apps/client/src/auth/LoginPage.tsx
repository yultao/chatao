import { useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Paper,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useAuth } from './AuthContext';
import { ink } from '../theme';

export function LoginPage() {
  const { login, register, error, clearError } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setLocalError(null);
    clearError();
    setBusy(true);
    try {
      if (mode === 'login') await login(username.trim(), password);
      else await register(username.trim(), password, displayName.trim() || undefined);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Auth failed');
    } finally {
      setBusy(false);
    }
  }

  const shownError = localError ?? error;

  return (
    <Box
      sx={{
        flex: 1,
        minHeight: 0,
        width: '100%',
        height: '100%',
        display: 'grid',
        placeItems: 'center',
        overflow: 'auto',
        px: 2,
        py: 4,
      }}
    >
      <Paper
        elevation={0}
        sx={{
          width: '100%',
          maxWidth: 420,
          p: { xs: 3, sm: 4 },
          border: '1px solid',
          borderColor: 'divider',
          background: 'rgba(247, 250, 252, 0.92)',
          backdropFilter: 'blur(8px)',
        }}
      >
        <Stack spacing={0.5} sx={{ mb: 3 }}>
          <Typography
            variant="h3"
            sx={{
              fontSize: { xs: '2rem', sm: '2.35rem' },
              letterSpacing: '-0.03em',
              color: ink.sidebar,
            }}
          >
            Chatao
          </Typography>
          <Typography color="text.secondary">
            Humans and bots in the same room.
          </Typography>
        </Stack>

        <Tabs
          value={mode}
          onChange={(_, v: 'login' | 'register') => {
            setMode(v);
            setLocalError(null);
            clearError();
          }}
          sx={{ mb: 2, minHeight: 36 }}
        >
          <Tab value="login" label="Sign in" />
          <Tab value="register" label="Create account" />
        </Tabs>

        <Stack component="form" spacing={2} onSubmit={onSubmit}>
          {shownError ? <Alert severity="error">{shownError}</Alert> : null}
          <TextField
            label="Username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            required
            fullWidth
            size="small"
          />
          {mode === 'register' ? (
            <TextField
              label="Display name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              fullWidth
              size="small"
              helperText="Optional — shown in rooms"
            />
          ) : null}
          <TextField
            label="Password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            required
            fullWidth
            size="small"
          />
          <Button type="submit" variant="contained" size="large" disabled={busy}>
            {busy ? 'Working…' : mode === 'login' ? 'Enter' : 'Create account'}
          </Button>
        </Stack>
      </Paper>
    </Box>
  );
}
