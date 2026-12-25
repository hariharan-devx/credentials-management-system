import CloseIcon from '@mui/icons-material/Close';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import TimerOutlinedIcon from '@mui/icons-material/TimerOutlined';
import VisibilityIcon from '@mui/icons-material/Visibility';
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  Drawer,
  IconButton,
  Paper,
  Stack,
  Typography,
} from '@mui/material';
import type { CredentialMetadata } from '@vault/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../api/client';
import { credentialsApi, type RevealCredentialResponse } from '../api/credentials';
import { getRevealTimeoutSeconds } from '../config/env';
import {
  CREDENTIAL_TYPE_META,
  extractPrimarySecret,
  formatIsoTimestamp,
} from '../utils/credentialLabels';

const MASKED_VALUE = '••••••••••••';

interface CredentialDetailDrawerProps {
  credential: CredentialMetadata | null;
  open: boolean;
  onClose: () => void;
  onEdit: (credential: CredentialMetadata) => void;
  onDeleteRequest: (credential: CredentialMetadata) => void;
}

interface SecretRowProps {
  label: string;
  value: string;
  masked: boolean;
  monospace?: boolean;
  onCopyField?: (value: string, label: string) => void;
}

function SecretRow({
  label,
  value,
  masked,
  monospace = true,
  onCopyField,
}: SecretRowProps) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
        {label}
      </Typography>
      <Paper
        variant="outlined"
        sx={{
          px: 1.5,
          py: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1,
          bgcolor: 'background.default',
        }}
      >
        <Typography
          variant="body2"
          sx={{
            fontFamily: monospace ? 'monospace' : 'inherit',
            wordBreak: 'break-all',
          }}
        >
          {masked ? MASKED_VALUE : value}
        </Typography>
        {!masked && onCopyField && (
          <IconButton
            size="small"
            onClick={() => onCopyField(value, label)}
            aria-label={`Copy ${label}`}
          >
            <ContentCopyIcon fontSize="inherit" />
          </IconButton>
        )}
      </Paper>
    </Box>
  );
}

export function CredentialDetailDrawer({
  credential,
  open,
  onClose,
  onEdit,
  onDeleteRequest,
}: CredentialDetailDrawerProps) {
  const [revealed, setRevealed] = useState<RevealCredentialResponse | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [isLoadingReveal, setIsLoadingReveal] = useState(false);
  const [isCopying, setIsCopying] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState<string>('');
  const [clipboardNotice, setClipboardNotice] = useState<string | null>(null);

  const isMountedRef = useRef(true);
  const clipboardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const clearRevealedState = useCallback((announceHide = false) => {
    setRevealed(null);
    setSecondsLeft(0);
    if (announceHide) {
      setLiveAnnouncement('Secret hidden.');
    }
  }, []);

  // Wipe secret from memory on close or credential switch
  useEffect(() => {
    if (!open) {
      clearRevealedState(false);
      setApiError(null);
      setClipboardNotice(null);
    }
  }, [open, credential?.id, clearRevealedState]);

  // Wipe secret from memory on tab hidden
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        clearRevealedState(true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [clearRevealedState]);

  // Auto-remask countdown timer
  useEffect(() => {
    if (!revealed || secondsLeft <= 0) {
      return;
    }
    const timer = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setRevealed(null);
          setLiveAnnouncement('Secret automatically re-masked.');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [revealed, secondsLeft]);

  const scheduleClipboardClear = useCallback((timeoutSeconds: number) => {
    if (clipboardTimerRef.current) {
      clearTimeout(clipboardTimerRef.current);
    }
    clipboardTimerRef.current = setTimeout(() => {
      clipboardTimerRef.current = null;
      if (!navigator.clipboard?.writeText) {
        return;
      }
      navigator.clipboard
        .writeText('')
        .then(() => {
          if (isMountedRef.current) {
            setLiveAnnouncement('Clipboard cleared.');
            setClipboardNotice('Clipboard cleared.');
          }
        })
        .catch(() => {
          if (isMountedRef.current) {
            const msg =
              'Unable to automatically clear clipboard; please clear it manually.';
            setLiveAnnouncement(msg);
            setClipboardNotice(msg);
          }
        });
    }, timeoutSeconds * 1000);
  }, []);

  const copyValueToClipboard = useCallback(
    async (value: string, label: string) => {
      const timeoutSeconds = getRevealTimeoutSeconds();
      if (!navigator.clipboard?.writeText) {
        const msg = 'Clipboard access is unavailable in this browser.';
        setApiError(msg);
        setLiveAnnouncement(msg);
        return;
      }
      try {
        await navigator.clipboard.writeText(value);
        const message = `${label} copied to clipboard; clearing in ${timeoutSeconds}s.`;
        setClipboardNotice(message);
        setLiveAnnouncement(message);
        scheduleClipboardClear(timeoutSeconds);
      } catch {
        const msg = 'Failed to write to clipboard. Please check browser permissions.';
        setApiError(msg);
        setLiveAnnouncement(msg);
      }
    },
    [scheduleClipboardClear],
  );

  const handleRevealToggle = async () => {
    if (!credential) return;
    if (revealed) {
      clearRevealedState(true);
      return;
    }

    setIsLoadingReveal(true);
    setApiError(null);
    try {
      const res = await credentialsApi.reveal(credential.id, { intent: 'reveal' });
      const timeoutSeconds = getRevealTimeoutSeconds();
      setRevealed(res);
      setSecondsLeft(timeoutSeconds);
      setLiveAnnouncement(
        `Secret revealed for ${credential.name}; hiding in ${timeoutSeconds} seconds.`,
      );
    } catch (err) {
      if (err instanceof ApiError) {
        setApiError(err.message);
      } else {
        setApiError('Unable to reveal credential secret.');
      }
    } finally {
      setIsLoadingReveal(false);
    }
  };

  const handleAuditedCopy = async () => {
    if (!credential) return;
    setIsCopying(true);
    setApiError(null);
    try {
      const res = await credentialsApi.reveal(credential.id, { intent: 'copy' });
      const secret = extractPrimarySecret(res);
      await copyValueToClipboard(secret, 'Secret');
    } catch (err) {
      if (err instanceof ApiError) {
        setApiError(err.message);
      } else {
        setApiError('Unable to copy credential secret.');
      }
    } finally {
      setIsCopying(false);
    }
  };

  const renderSecretFields = () => {
    if (!credential) return null;
    const isMasked = !revealed;

    switch (credential.type) {
      case 'API_KEY': {
        const payload = revealed?.type === 'API_KEY' ? revealed.payload : null;
        return (
          <Stack spacing={2}>
            <SecretRow
              label="API Key"
              value={payload?.apiKey ?? ''}
              masked={isMasked}
              onCopyField={(val, lbl) => void copyValueToClipboard(val, lbl)}
            />
            {(isMasked || payload?.prefix) && (
              <SecretRow
                label="Prefix"
                value={payload?.prefix ?? '—'}
                masked={isMasked}
                onCopyField={
                  payload?.prefix
                    ? (val, lbl) => void copyValueToClipboard(val, lbl)
                    : undefined
                }
              />
            )}
          </Stack>
        );
      }

      case 'LOGIN': {
        const payload = revealed?.type === 'LOGIN' ? revealed.payload : null;
        return (
          <Stack spacing={2}>
            <SecretRow
              label="Username"
              value={payload?.username ?? ''}
              masked={isMasked}
              monospace={false}
              onCopyField={(val, lbl) => void copyValueToClipboard(val, lbl)}
            />
            <SecretRow
              label="Password"
              value={payload?.password ?? ''}
              masked={isMasked}
              onCopyField={(val, lbl) => void copyValueToClipboard(val, lbl)}
            />
            {(isMasked || payload?.url) && (
              <SecretRow
                label="URL"
                value={payload?.url ?? '—'}
                masked={isMasked}
                monospace={false}
                onCopyField={
                  payload?.url
                    ? (val, lbl) => void copyValueToClipboard(val, lbl)
                    : undefined
                }
              />
            )}
          </Stack>
        );
      }

      case 'OAUTH2_CLIENT': {
        const payload = revealed?.type === 'OAUTH2_CLIENT' ? revealed.payload : null;
        return (
          <Stack spacing={2}>
            <SecretRow
              label="Client ID"
              value={payload?.clientId ?? ''}
              masked={isMasked}
              onCopyField={(val, lbl) => void copyValueToClipboard(val, lbl)}
            />
            <SecretRow
              label="Client Secret"
              value={payload?.clientSecret ?? ''}
              masked={isMasked}
              onCopyField={(val, lbl) => void copyValueToClipboard(val, lbl)}
            />
            <SecretRow
              label="Token URL"
              value={payload?.tokenUrl ?? ''}
              masked={isMasked}
              monospace={false}
              onCopyField={(val, lbl) => void copyValueToClipboard(val, lbl)}
            />
            <SecretRow
              label="Scopes"
              value={payload?.scopes.length ? payload.scopes.join(', ') : 'None'}
              masked={isMasked}
              monospace={false}
            />
          </Stack>
        );
      }

      case 'KV_BUNDLE': {
        const payload = revealed?.type === 'KV_BUNDLE' ? revealed.payload : null;
        if (isMasked || !payload) {
          return (
            <SecretRow
              label="Key-Value Entries"
              value=""
              masked
            />
          );
        }
        return (
          <Stack spacing={1.5}>
            {payload.entries.map((entry) => (
              <SecretRow
                key={entry.key}
                label={entry.key}
                value={entry.value}
                masked={false}
                onCopyField={(val, lbl) => void copyValueToClipboard(val, lbl)}
              />
            ))}
          </Stack>
        );
      }
    }
  };

  return (
    <Drawer
      anchor="right"
      open={open}
      onClose={onClose}
      aria-labelledby="credential-detail-drawer-title"
      PaperProps={{
        sx: { width: { xs: '100%', sm: 460 }, p: 3 },
      }}
    >
      {credential && (
        <Stack spacing={2.5} sx={{ height: '100%' }}>
          <Stack direction="row" alignItems="flex-start" justifyContent="space-between" spacing={1}>
            <Box>
              <Chip
                size="small"
                color="primary"
                variant="outlined"
                label={CREDENTIAL_TYPE_META[credential.type].label}
                sx={{ mb: 1 }}
              />
              <Typography id="credential-detail-drawer-title" variant="h6">
                {credential.name}
              </Typography>
            </Box>
            <IconButton onClick={onClose} aria-label="Close credential details">
              <CloseIcon />
            </IconButton>
          </Stack>

          {credential.description && (
            <Typography variant="body2" color="text.secondary">
              {credential.description}
            </Typography>
          )}

          {credential.tags.length > 0 && (
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
              {credential.tags.map((tag) => (
                <Chip key={tag} label={tag} size="small" />
              ))}
            </Stack>
          )}

          <Divider />

          <Box>
            <Stack
              direction="row"
              alignItems="center"
              justifyContent="space-between"
              sx={{ mb: 1.5 }}
              spacing={1}
              flexWrap="wrap"
            >
              <Typography variant="subtitle2">Secret Payload</Typography>
              {revealed && (
                <Chip
                  size="small"
                  color="warning"
                  icon={<TimerOutlinedIcon />}
                  label={`Auto-hiding in ${secondsLeft}s`}
                />
              )}
            </Stack>

            {apiError && (
              <Alert severity="error" sx={{ mb: 2 }} role="alert">
                {apiError}
              </Alert>
            )}

            {clipboardNotice && (
              <Alert severity="info" sx={{ mb: 2 }}>
                {clipboardNotice}
              </Alert>
            )}

            {renderSecretFields()}

            <Stack direction="row" spacing={1.5} sx={{ mt: 2 }}>
              <Button
                variant={revealed ? 'outlined' : 'contained'}
                onClick={() => void handleRevealToggle()}
                disabled={isLoadingReveal}
                startIcon={
                  isLoadingReveal ? (
                    <CircularProgress size={16} color="inherit" />
                  ) : revealed ? (
                    <VisibilityOffIcon />
                  ) : (
                    <VisibilityIcon />
                  )
                }
                aria-label={
                  revealed
                    ? `Hide secret for ${credential.name}`
                    : `Reveal secret for ${credential.name}`
                }
              >
                {revealed ? 'Hide' : 'Reveal'}
              </Button>

              <Button
                variant="outlined"
                onClick={() => void handleAuditedCopy()}
                disabled={isCopying}
                startIcon={
                  isCopying ? (
                    <CircularProgress size={16} color="inherit" />
                  ) : (
                    <ContentCopyIcon />
                  )
                }
                aria-label={`Copy secret for ${credential.name}`}
              >
                Copy
              </Button>
            </Stack>
          </Box>

          {/* Screen-reader polite live region for reveal, hide, and clipboard announcements */}
          <Box
            role="status"
            aria-live="polite"
            aria-atomic="true"
            sx={{
              position: 'absolute',
              width: 1,
              height: 1,
              overflow: 'hidden',
              clip: 'rect(0 0 0 0)',
              whiteSpace: 'nowrap',
            }}
          >
            {liveAnnouncement}
          </Box>

          <Divider />

          <Stack spacing={0.5}>
            <Typography variant="caption" color="text.secondary">
              Preview: {credential.maskedPreview}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Created: {formatIsoTimestamp(credential.createdAt)}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Updated: {formatIsoTimestamp(credential.updatedAt)}
            </Typography>
          </Stack>

          <Box sx={{ flexGrow: 1 }} />

          <Divider />
          <Stack direction="row" justifyContent="space-between" spacing={1}>
            <Button
              variant="outlined"
              startIcon={<EditOutlinedIcon />}
              onClick={() => onEdit(credential)}
              aria-label={`Edit ${credential.name}`}
            >
              Edit
            </Button>
            <Button
              variant="outlined"
              color="error"
              startIcon={<DeleteOutlineIcon />}
              onClick={() => onDeleteRequest(credential)}
              aria-label={`Delete ${credential.name}`}
            >
              Delete
            </Button>
          </Stack>
        </Stack>
      )}
    </Drawer>
  );
}
