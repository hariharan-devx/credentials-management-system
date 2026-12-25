import { Box, Container, Skeleton, Stack } from '@mui/material';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from './AuthContext';

export function AuthGuard() {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <Container maxWidth="md" sx={{ py: 6 }}>
        <Box role="status" aria-label="Checking session" aria-busy="true">
          <Stack spacing={2}>
            <Skeleton variant="rectangular" height={48} />
            <Skeleton variant="rectangular" height={120} />
            <Skeleton variant="rectangular" height={120} />
          </Stack>
        </Box>
      </Container>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return <Outlet />;
}

export function PublicOnlyGuard() {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return (
      <Container maxWidth="xs" sx={{ py: 8 }}>
        <Box role="status" aria-label="Loading application" aria-busy="true">
          <Stack spacing={2}>
            <Skeleton variant="rectangular" height={40} />
            <Skeleton variant="rectangular" height={240} />
          </Stack>
        </Box>
      </Container>
    );
  }

  if (user) {
    return <Navigate to="/vault" replace />;
  }

  return <Outlet />;
}
