import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import { Avatar, Box, Container, Paper, Stack, Typography } from '@mui/material';
import { lazy, Suspense, type ReactNode } from 'react';
import { StaticVaultBackdrop } from './StaticVaultBackdrop';

const LazyVault3DBackground = lazy(() => import('./Vault3DBackground'));

interface AuthPageShellProps {
  title: string;
  subtitle: string;
  children: ReactNode;
  enable3DBackground?: boolean;
}

export function AuthPageShell({
  title,
  subtitle,
  children,
  enable3DBackground = false,
}: AuthPageShellProps) {
  return (
    <Box
      sx={{
        position: 'relative',
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        overflow: 'hidden',
        bgcolor: enable3DBackground ? '#091124' : 'background.default',
        py: 6,
      }}
    >
      {enable3DBackground && (
        <Suspense fallback={<StaticVaultBackdrop />}>
          <LazyVault3DBackground />
        </Suspense>
      )}

      <Container maxWidth="xs" sx={{ position: 'relative', zIndex: 1 }}>
        <Paper
          elevation={enable3DBackground ? 8 : 2}
          sx={
            enable3DBackground
              ? {
                  p: 4,
                  backgroundColor: 'rgba(255, 255, 255, 0.92)',
                  backdropFilter: 'blur(16px)',
                  WebkitBackdropFilter: 'blur(16px)',
                  border: '1px solid rgba(255, 255, 255, 0.45)',
                  boxShadow: '0 24px 60px rgba(2, 6, 23, 0.48)',
                }
              : { p: 4 }
          }
        >
          <Stack spacing={3}>
            <Stack spacing={1} alignItems="center" textAlign="center">
              <Avatar sx={{ bgcolor: 'primary.main', width: 48, height: 48 }}>
                <LockOutlinedIcon aria-hidden="true" />
              </Avatar>
              <Typography component="h1" variant="h5">
                {title}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {subtitle}
              </Typography>
            </Stack>
            {children}
          </Stack>
        </Paper>
      </Container>
    </Box>
  );
}
