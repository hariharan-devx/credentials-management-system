import { zodResolver } from '@hookform/resolvers/zod';
import { Alert, Button, CircularProgress, Link, Stack, TextField, Typography } from '@mui/material';
import { LoginRequestSchema, type LoginRequest } from '@vault/shared';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { authApi } from '../api/auth';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { AuthPageShell } from '../components/AuthPageShell';
import { PasswordTextField } from '../components/PasswordTextField';

export function LoginPage() {
  const navigate = useNavigate();
  const { setUser, setMfaPending } = useAuth();
  const [apiError, setApiError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginRequest>({
    resolver: zodResolver(LoginRequestSchema),
    defaultValues: { email: '', password: '' },
  });

  const onSubmit = async (values: LoginRequest) => {
    setApiError(null);
    try {
      const result = await authApi.login(values);
      if (result.mfaRequired) {
        setMfaPending(true);
        navigate('/mfa-verify');
        return;
      }
      setMfaPending(false);
      setUser(result.user);
      navigate('/vault', { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setApiError(err.message);
      } else {
        setApiError('Unable to sign in. Please try again.');
      }
    }
  };

  return (
    <AuthPageShell
      title="Sign in to Vault"
      subtitle="Access your encrypted credentials safely"
      enable3DBackground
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
            autoComplete="current-password"
            fullWidth
            required
            error={Boolean(errors.password)}
            helperText={errors.password?.message}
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
            {isSubmitting ? 'Signing in...' : 'Sign in'}
          </Button>

          <Stack direction="row" justifyContent="space-between" alignItems="center">
            <Link component={RouterLink} to="/forgot-password" variant="body2">
              Forgot password?
            </Link>
            <Typography variant="body2" color="text.secondary">
              New here?{' '}
              <Link component={RouterLink} to="/register">
                Create account
              </Link>
            </Typography>
          </Stack>
        </Stack>
      </form>
    </AuthPageShell>
  );
}
