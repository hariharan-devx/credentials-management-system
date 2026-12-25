import { zodResolver } from '@hookform/resolvers/zod';
import { Alert, Button, CircularProgress, Link, Stack, TextField, Typography } from '@mui/material';
import { RegisterRequestSchema, type RegisterRequest } from '@vault/shared';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { authApi } from '../api/auth';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { AuthPageShell } from '../components/AuthPageShell';
import { PasswordTextField } from '../components/PasswordTextField';

export function RegisterPage() {
  const navigate = useNavigate();
  const { setUser } = useAuth();
  const [apiError, setApiError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterRequest>({
    resolver: zodResolver(RegisterRequestSchema),
    defaultValues: { email: '', password: '' },
  });

  const onSubmit = async (values: RegisterRequest) => {
    setApiError(null);
    try {
      const result = await authApi.register(values);
      setUser(result.user);
      navigate('/vault', { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setApiError(err.message);
      } else {
        setApiError('Unable to create account. Please try again.');
      }
    }
  };

  return (
    <AuthPageShell
      title="Create Vault Account"
      subtitle="Protect your API keys, logins, and secrets"
    >
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <Stack spacing={2.5}>
          {apiError && (
            <Alert severity="error" role="alert">
              {apiError}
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

          <PasswordTextField
            label="Password"
            autoComplete="new-password"
            fullWidth
            required
            error={Boolean(errors.password)}
            helperText={
              errors.password?.message ??
              'At least 12 characters with uppercase, lowercase, digit, and symbol.'
            }
            {...register('password')}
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
            {isSubmitting ? 'Creating account...' : 'Create account'}
          </Button>

          <Typography variant="body2" color="text.secondary" textAlign="center">
            Already have an account?{' '}
            <Link component={RouterLink} to="/login">
              Sign in
            </Link>
          </Typography>
        </Stack>
      </form>
    </AuthPageShell>
  );
}
