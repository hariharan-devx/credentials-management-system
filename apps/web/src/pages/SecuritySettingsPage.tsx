import { zodResolver } from '@hookform/resolvers/zod';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import SecurityOutlinedIcon from '@mui/icons-material/SecurityOutlined';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import {
  MfaActivateRequestSchema,
  MfaDisableRequestSchema,
  MfaEnrollRequestSchema,
  type MfaActivateRequest,
  type MfaDisableRequest,
  type MfaEnrollRequest,
} from '@vault/shared';
import QRCode from 'qrcode';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { authApi } from '../api/auth';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { PasswordTextField } from '../components/PasswordTextField';

type EnrollStep = 'password' | 'verify' | 'recovery';

export function SecuritySettingsPage() {
  const { user, setUser } = useAuth();

  const [enrollOpen, setEnrollOpen] = useState(false);
  const [enrollStep, setEnrollStep] = useState<EnrollStep>('password');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [manualEntryKey, setManualEntryKey] = useState<string>('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [codesAcknowledged, setCodesAcknowledged] = useState(false);
  const [enrollError, setEnrollError] = useState<string | null>(null);

  const [disableOpen, setDisableOpen] = useState(false);
  const [disableError, setDisableError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const enrollPasswordForm = useForm<MfaEnrollRequest>({
    resolver: zodResolver(MfaEnrollRequestSchema),
    defaultValues: { currentPassword: '' },
  });

  const activateForm = useForm<MfaActivateRequest>({
    resolver: zodResolver(MfaActivateRequestSchema),
    defaultValues: { totpCode: '' },
  });

  const disableForm = useForm<MfaDisableRequest>({
    resolver: zodResolver(MfaDisableRequestSchema),
    defaultValues: { currentPassword: '', code: '' },
  });

  const handleOpenEnroll = () => {
    setEnrollStep('password');
    setQrDataUrl('');
    setManualEntryKey('');
    setRecoveryCodes([]);
    setCodesAcknowledged(false);
    setEnrollError(null);
    enrollPasswordForm.reset();
    activateForm.reset();
    setEnrollOpen(true);
  };

  const handleStartEnroll = async (values: MfaEnrollRequest) => {
    setEnrollError(null);
    try {
      const res = await authApi.enrollMfa(values);
      const dataUrl = await QRCode.toDataURL(res.otpauthUri, {
        width: 220,
        margin: 2,
      });
      setQrDataUrl(dataUrl);
      setManualEntryKey(res.manualEntryKey);
      setEnrollStep('verify');
    } catch (err) {
      setEnrollError(
        err instanceof ApiError
          ? err.message
          : 'Unable to start MFA enrollment. Please try again.',
      );
    }
  };

  const handleActivateMfa = async (values: MfaActivateRequest) => {
    setEnrollError(null);
    try {
      const res = await authApi.activateMfa(values);
      setRecoveryCodes(res.recoveryCodes);
      setEnrollStep('recovery');
      if (user) {
        setUser({ ...user, mfaEnabled: true });
      }
      setStatusMessage('Two-factor authentication has been enabled.');
    } catch (err) {
      setEnrollError(
        err instanceof ApiError
          ? err.message
          : 'Invalid verification code. Please try again.',
      );
    }
  };

  const handleDisableMfa = async (values: MfaDisableRequest) => {
    setDisableError(null);
    try {
      const res = await authApi.disableMfa(values);
      if (user) {
        setUser({ ...user, mfaEnabled: res.mfaEnabled });
      }
      setDisableOpen(false);
      disableForm.reset();
      setStatusMessage('Two-factor authentication has been disabled.');
    } catch (err) {
      setDisableError(
        err instanceof ApiError
          ? err.message
          : 'Unable to disable MFA. Verify your password and code.',
      );
    }
  };

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h4" component="h1">
          Security Settings
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Manage two-factor authentication and account security controls.
        </Typography>
      </Box>

      {statusMessage && (
        <Alert severity="success" role="status">
          {statusMessage}
        </Alert>
      )}

      <Paper variant="outlined" sx={{ p: 3 }}>
        <Stack spacing={2.5}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            justifyContent="space-between"
            alignItems={{ sm: 'center' }}
            spacing={2}
          >
            <Stack direction="row" spacing={1.5} alignItems="center">
              <SecurityOutlinedIcon color="primary" fontSize="large" aria-hidden="true" />
              <Box>
                <Typography variant="h6">TOTP Two-Factor Authentication</Typography>
                <Typography variant="body2" color="text.secondary">
                  Require a 6-digit authenticator code during sign-in for{' '}
                  <strong>{user?.email}</strong>.
                </Typography>
              </Box>
            </Stack>

            <Chip
              label={user?.mfaEnabled ? 'MFA Enabled' : 'MFA Disabled'}
              color={user?.mfaEnabled ? 'success' : 'default'}
              icon={user?.mfaEnabled ? <CheckCircleOutlineIcon /> : undefined}
            />
          </Stack>

          <Divider />

          <Box>
            {user?.mfaEnabled ? (
              <Button
                variant="outlined"
                color="error"
                onClick={() => {
                  setDisableError(null);
                  disableForm.reset();
                  setDisableOpen(true);
                }}
              >
                Disable Two-Factor Authentication
              </Button>
            ) : (
              <Button variant="contained" onClick={handleOpenEnroll}>
                Enable Two-Factor Authentication
              </Button>
            )}
          </Box>
        </Stack>
      </Paper>

      {/* MFA Enrollment Dialog */}
      <Dialog
        open={enrollOpen}
        onClose={enrollStep === 'recovery' ? undefined : () => setEnrollOpen(false)}
        aria-labelledby="mfa-enroll-dialog-title"
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle id="mfa-enroll-dialog-title">
          {enrollStep === 'password' && 'Confirm your password'}
          {enrollStep === 'verify' && 'Scan QR code & verify'}
          {enrollStep === 'recovery' && 'Save your recovery codes'}
        </DialogTitle>

        {enrollStep === 'password' && (
          <form onSubmit={enrollPasswordForm.handleSubmit(handleStartEnroll)} noValidate>
            <DialogContent dividers>
              <Stack spacing={2}>
                {enrollError && (
                  <Alert severity="error" role="alert">
                    {enrollError}
                  </Alert>
                )}
                <Typography variant="body2" color="text.secondary">
                  Enter your current password to begin TOTP authenticator enrollment.
                </Typography>
                <PasswordTextField
                  label="Current password"
                  fullWidth
                  required
                  error={Boolean(enrollPasswordForm.formState.errors.currentPassword)}
                  helperText={
                    enrollPasswordForm.formState.errors.currentPassword?.message
                  }
                  {...enrollPasswordForm.register('currentPassword')}
                />
              </Stack>
            </DialogContent>
            <DialogActions sx={{ px: 3, py: 2 }}>
              <Button onClick={() => setEnrollOpen(false)}>Cancel</Button>
              <Button
                type="submit"
                variant="contained"
                disabled={enrollPasswordForm.formState.isSubmitting}
                startIcon={
                  enrollPasswordForm.formState.isSubmitting ? (
                    <CircularProgress size={16} color="inherit" />
                  ) : undefined
                }
              >
                Continue
              </Button>
            </DialogActions>
          </form>
        )}

        {enrollStep === 'verify' && (
          <form onSubmit={activateForm.handleSubmit(handleActivateMfa)} noValidate>
            <DialogContent dividers>
              <Stack spacing={2.5} alignItems="center">
                {enrollError && (
                  <Alert severity="error" sx={{ width: '100%' }} role="alert">
                    {enrollError}
                  </Alert>
                )}

                <Typography variant="body2" color="text.secondary" sx={{ width: '100%' }}>
                  Scan this QR code with your authenticator app, or enter the setup key
                  manually.
                </Typography>

                {qrDataUrl && (
                  <Box
                    component="img"
                    src={qrDataUrl}
                    alt="TOTP MFA QR Code"
                    sx={{
                      width: 200,
                      height: 200,
                      border: '1px solid',
                      borderColor: 'divider',
                      borderRadius: 1,
                    }}
                  />
                )}

                <Paper variant="outlined" sx={{ p: 1.5, width: '100%' }}>
                  <Typography variant="caption" color="text.secondary" display="block">
                    Manual entry key (Base32)
                  </Typography>
                  <Typography
                    variant="body2"
                    sx={{ fontFamily: 'monospace', wordBreak: 'break-all' }}
                  >
                    {manualEntryKey}
                  </Typography>
                </Paper>

                <TextField
                  label="6-digit authenticator code"
                  fullWidth
                  required
                  placeholder="123456"
                  error={Boolean(activateForm.formState.errors.totpCode)}
                  helperText={activateForm.formState.errors.totpCode?.message}
                  {...activateForm.register('totpCode')}
                />
              </Stack>
            </DialogContent>
            <DialogActions sx={{ px: 3, py: 2 }}>
              <Button onClick={() => setEnrollOpen(false)}>Cancel</Button>
              <Button
                type="submit"
                variant="contained"
                disabled={activateForm.formState.isSubmitting}
                startIcon={
                  activateForm.formState.isSubmitting ? (
                    <CircularProgress size={16} color="inherit" />
                  ) : undefined
                }
              >
                Activate MFA
              </Button>
            </DialogActions>
          </form>
        )}

        {enrollStep === 'recovery' && (
          <>
            <DialogContent dividers>
              <Stack spacing={2}>
                <Alert severity="warning">
                  Store these one-time recovery codes securely. They will only be shown
                  once.
                </Alert>
                <Paper variant="outlined" sx={{ p: 2, bgcolor: 'background.default' }}>
                  <Box
                    sx={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                      gap: 1,
                    }}
                  >
                    {recoveryCodes.map((code) => (
                      <Typography
                        key={code}
                        variant="body2"
                        sx={{ fontFamily: 'monospace', fontWeight: 600 }}
                      >
                        {code}
                      </Typography>
                    ))}
                  </Box>
                </Paper>
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={codesAcknowledged}
                      onChange={(e) => setCodesAcknowledged(e.target.checked)}
                    />
                  }
                  label="I have saved my recovery codes in a secure location"
                />
              </Stack>
            </DialogContent>
            <DialogActions sx={{ px: 3, py: 2 }}>
              <Button
                variant="contained"
                disabled={!codesAcknowledged}
                onClick={() => setEnrollOpen(false)}
              >
                Done
              </Button>
            </DialogActions>
          </>
        )}
      </Dialog>

      {/* Disable MFA Dialog */}
      <Dialog
        open={disableOpen}
        onClose={() => setDisableOpen(false)}
        aria-labelledby="mfa-disable-dialog-title"
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle id="mfa-disable-dialog-title">
          Disable Two-Factor Authentication
        </DialogTitle>
        <form onSubmit={disableForm.handleSubmit(handleDisableMfa)} noValidate>
          <DialogContent dividers>
            <Stack spacing={2}>
              {disableError && (
                <Alert severity="error" role="alert">
                  {disableError}
                </Alert>
              )}
              <Typography variant="body2" color="text.secondary">
                Confirm your password and a valid authenticator or recovery code to disable
                MFA.
              </Typography>
              <PasswordTextField
                label="Current password"
                fullWidth
                required
                error={Boolean(disableForm.formState.errors.currentPassword)}
                helperText={disableForm.formState.errors.currentPassword?.message}
                {...disableForm.register('currentPassword')}
              />
              <TextField
                label="TOTP or recovery code"
                fullWidth
                required
                placeholder="123456 or ABCD-EFGH"
                error={Boolean(disableForm.formState.errors.code)}
                helperText={disableForm.formState.errors.code?.message}
                {...disableForm.register('code')}
              />
            </Stack>
          </DialogContent>
          <DialogActions sx={{ px: 3, py: 2 }}>
            <Button onClick={() => setDisableOpen(false)}>Cancel</Button>
            <Button
              type="submit"
              color="error"
              variant="contained"
              disabled={disableForm.formState.isSubmitting}
            >
              Disable MFA
            </Button>
          </DialogActions>
        </form>
      </Dialog>
    </Stack>
  );
}
