import { zodResolver } from '@hookform/resolvers/zod';
import { Alert, Button, CircularProgress, Link, Stack, TextField } from '@mui/material';
import { PasswordResetConfirmSchema, type PasswordResetConfirm } from '@vault/shared';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import { authApi } from '../api/auth';
import { ApiError } from '../api/client';
import { AuthPageShell } from '../components/AuthPageShell';
import { PasswordTextField } from '../components/PasswordTextField';

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const initialToken = searchParams.get('token') ?? '';
  const [apiError, setApiError] = useState<string | null>(null);
  const [completed, setCompleted] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<PasswordResetConfirm>({
    resolver: zodResolver(PasswordResetConfirmSchema),
    defaultValues: { token: initialToken, newPassword: '' },
  });

  const onSubmit = async (values: PasswordResetConfirm) => {
    setApiError(null);
    try {
      await authApi.confirmPasswordReset(values);
      setCompleted(true);
    } catch (err) {
      if (err instanceof ApiError) {
        setApiError(err.message);
      } else {
        setApiError('Unable to reset password. Please try again.');
      }
    }
  };

  return (
    <AuthPageShell
      title="Set a new password"
      subtitle="Choose a strong new password for your vault"
    >
      {completed ? (
        <Stack spacing={2.5}>
          <Alert severity="success" role="status">
            Your password has been updated. All previous sessions have been signed out.
          </Alert>
          <Button component={RouterLink} to="/login" variant="contained" fullWidth>
            Continue to sign in
          </Button>
        </Stack>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} noValidate>
          <Stack spacing={2.5}>
            {apiError && (
              <Alert severity="error" role="alert">
                {apiError}
              </Alert>
            )}

            <TextField
              label="Reset token"
              fullWidth
              required
              error={Boolean(errors.token)}
              helperText={errors.token?.message}
              {...register('token')}
            />

            <PasswordTextField
              label="New password"
              toggleLabelPrefix="new password"
              autoComplete="new-password"
              fullWidth
              required
              error={Boolean(errors.newPassword)}
              helperText={
                errors.newPassword?.message ??
                'At least 12 characters with uppercase, lowercase, digit, and symbol.'
              }
              {...register('newPassword')}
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
              {isSubmitting ? 'Updating password...' : 'Update password'}
            </Button>

            <Link component={RouterLink} to="/login" variant="body2" textAlign="center">
              Back to sign in
            </Link>
          </Stack>
        </form>
      )}
    </AuthPageShell>
  );
}
