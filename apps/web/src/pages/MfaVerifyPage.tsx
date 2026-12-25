import { zodResolver } from '@hookform/resolvers/zod';
import { Alert, Button, CircularProgress, Link, Stack, TextField } from '@mui/material';
import { MfaLoginVerifyRequestSchema, type MfaLoginVerifyRequest } from '@vault/shared';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { authApi } from '../api/auth';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { AuthPageShell } from '../components/AuthPageShell';

export function MfaVerifyPage() {
  const navigate = useNavigate();
  const { setUser, setMfaPending } = useAuth();
  const [apiError, setApiError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<MfaLoginVerifyRequest>({
    resolver: zodResolver(MfaLoginVerifyRequestSchema),
    defaultValues: { code: '' },
  });

  const onSubmit = async (values: MfaLoginVerifyRequest) => {
    setApiError(null);
    try {
      const result = await authApi.verifyMfaLogin(values);
      setMfaPending(false);
      setUser(result.user);
      navigate('/vault', { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setApiError(err.message);
      } else {
        setApiError('Unable to verify MFA code. Please try again.');
      }
    }
  };

  return (
    <AuthPageShell
      title="Two-Factor Verification"
      subtitle="Enter your 6-digit authenticator code or XXXX-XXXX recovery code"
    >
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <Stack spacing={2.5}>
          {apiError && (
            <Alert severity="error" role="alert">
              {apiError}
            </Alert>
          )}

          <TextField
            label="Verification code"
            autoComplete="one-time-code"
            fullWidth
            required
            placeholder="123456 or ABCD-EFGH"
            error={Boolean(errors.code)}
            helperText={errors.code?.message}
            {...register('code')}
          />

          <Button
            type="submit"
            variant="contained"
            size="large"
            fullWidth
            disabled={isSubmitting}
            startIcon={
              isSubmitting ? <CircularProgress size={18} color="inherit" /> : undefined
            }
          >
            {isSubmitting ? 'Verifying...' : 'Verify & continue'}
          </Button>

          <Link component={RouterLink} to="/login" variant="body2" textAlign="center">
            Back to sign in
          </Link>
        </Stack>
      </form>
    </AuthPageShell>
  );
}
