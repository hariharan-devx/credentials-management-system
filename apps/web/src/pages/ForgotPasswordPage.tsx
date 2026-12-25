import { zodResolver } from '@hookform/resolvers/zod';
import { Alert, Button, CircularProgress, Link, Stack, TextField } from '@mui/material';
import { PasswordResetRequestSchema, type PasswordResetRequest } from '@vault/shared';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link as RouterLink } from 'react-router-dom';
import { authApi } from '../api/auth';
import { ApiError } from '../api/client';
import { AuthPageShell } from '../components/AuthPageShell';

export function ForgotPasswordPage() {
  const [apiError, setApiError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<PasswordResetRequest>({
    resolver: zodResolver(PasswordResetRequestSchema),
    defaultValues: { email: '' },
  });

  const onSubmit = async (values: PasswordResetRequest) => {
    setApiError(null);
    setSuccessMessage(null);
    try {
      const res = await authApi.requestPasswordReset(values);
      setSuccessMessage(res.message);
    } catch (err) {
      if (err instanceof ApiError) {
        setApiError(err.message);
      } else {
        setApiError('Unable to request password reset. Please try again.');
      }
    }
  };

  return (
    <AuthPageShell
      title="Reset your password"
      subtitle="We will send reset instructions if your email is registered"
    >
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <Stack spacing={2.5}>
          {apiError && (
            <Alert severity="error" role="alert">
              {apiError}
            </Alert>
          )}
          {successMessage && (
            <Alert severity="success" role="status">
              {successMessage}
            </Alert>
          )}

          <TextField
            label="Email address"
            type="email"
            autoComplete="email"
            fullWidth
            required
            error={Boolean(errors.email)}
            helperText={errors.email?.message}
            {...register('email')}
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
            {isSubmitting ? 'Submitting...' : 'Send reset instructions'}
          </Button>

          <Stack direction="row" justifyContent="space-between">
            <Link component={RouterLink} to="/login" variant="body2">
              Back to sign in
            </Link>
            <Link component={RouterLink} to="/reset-password" variant="body2">
              Have a reset token?
            </Link>
          </Stack>
        </Stack>
      </form>
    </AuthPageShell>
  );
}
