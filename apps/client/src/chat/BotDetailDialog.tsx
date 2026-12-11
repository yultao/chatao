import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from '@mui/material';
import type { ActorRef } from '@chatao/protocol';
import { ink } from '../theme';
import { botAutoActCopy } from './autoActCopy';

type Props = {
  open: boolean;
  bot: ActorRef | null;
  onClose: () => void;
};

/** Read-only bot detail — full duty/description, matching room settings dialog shape. */
export function BotDetailDialog({ open, bot, onClose }: Props) {
  const name = bot?.displayName ?? bot?.id ?? 'Bot';
  const duty = bot?.description?.trim() || null;
  const role = bot?.role?.trim() || null;
  const caps = bot?.capabilities?.filter(Boolean) ?? [];
  const autoAct = botAutoActCopy(bot?.autoAct);

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" scroll="paper">
      <DialogTitle sx={{ fontFamily: '"Syne", sans-serif', pr: 2 }}>
        <Stack direction="row" spacing={1} alignItems="center">
          <Box component="span">{name}</Box>
          <Typography
            component="span"
            variant="caption"
            sx={{
              color: ink.botAmber,
              fontWeight: 700,
              letterSpacing: '0.04em',
              textTransform: 'uppercase',
              fontSize: 10,
            }}
          >
            bot
          </Typography>
        </Stack>
      </DialogTitle>
      <DialogContent dividers>
        {!bot ? (
          <Typography color="text.secondary">No bot selected.</Typography>
        ) : (
          <Stack spacing={2}>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ fontFamily: 'ui-monospace, monospace' }}
            >
              id: {bot.id}
            </Typography>

            {role ? (
              <Box>
                <Typography
                  variant="overline"
                  color="text.secondary"
                  sx={{ letterSpacing: '0.08em' }}
                >
                  Role
                </Typography>
                <Typography variant="body2" sx={{ mt: 0.5 }}>
                  {role}
                </Typography>
              </Box>
            ) : null}

            <Box>
              <Typography
                variant="overline"
                color="text.secondary"
                sx={{ letterSpacing: '0.08em' }}
              >
                Auto-act
              </Typography>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.75 }}>
                <Chip size="small" label={autoAct.label} variant="outlined" />
                <Typography variant="caption" color="text.secondary">
                  {autoAct.value}
                </Typography>
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
                {autoAct.hint}
              </Typography>
            </Box>

            {caps.length ? (
              <Box>
                <Typography
                  variant="overline"
                  color="text.secondary"
                  sx={{ letterSpacing: '0.08em' }}
                >
                  Capabilities
                </Typography>
                <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
                  {caps.map((c) => (
                    <Chip key={c} size="small" label={c} variant="outlined" />
                  ))}
                </Stack>
              </Box>
            ) : null}

            <Box>
              <Typography
                variant="overline"
                color="text.secondary"
                sx={{ letterSpacing: '0.08em' }}
              >
                Duty
              </Typography>
              {duty ? (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{
                    mt: 0.75,
                    whiteSpace: 'pre-wrap',
                    lineHeight: 1.55,
                    maxHeight: 360,
                    overflow: 'auto',
                  }}
                >
                  {duty}
                </Typography>
              ) : (
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
                  No standing duty / description set.
                </Typography>
              )}
            </Box>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
