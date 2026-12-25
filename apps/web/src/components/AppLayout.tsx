import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import LogoutOutlinedIcon from '@mui/icons-material/LogoutOutlined';
import SecurityOutlinedIcon from '@mui/icons-material/SecurityOutlined';
import VpnKeyOutlinedIcon from '@mui/icons-material/VpnKeyOutlined';
import {
  AppBar,
  Box,
  Button,
  Chip,
  Container,
  Stack,
  Toolbar,
  Typography,
} from '@mui/material';
import { Link as RouterLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';

export function AppLayout() {
  const { user, logout } = useAuth();
  const location = useLocation();

  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', bgcolor: 'background.default' }}>
      <AppBar position="static" elevation={1} color="primary">
        <Toolbar sx={{ gap: 2, flexWrap: 'wrap' }}>
          <Stack direction="row" alignItems="center" spacing={1} sx={{ flexGrow: 1 }}>
            <LockOutlinedIcon aria-hidden="true" />
            <Typography
              variant="h6"
              component={RouterLink}
              to="/vault"
              sx={{
                color: 'inherit',
                textDecoration: 'none',
                fontWeight: 700,
              }}
            >
              Personal Vault
            </Typography>
          </Stack>

          <Stack direction="row" alignItems="center" spacing={1} component="nav" aria-label="Primary navigation">
            <Button
              component={RouterLink}
              to="/vault"
              color="inherit"
              startIcon={<VpnKeyOutlinedIcon aria-hidden="true" />}
              variant={location.pathname === '/vault' ? 'outlined' : 'text'}
              sx={{ borderColor: 'rgba(255,255,255,0.45)' }}
            >
              Vault
            </Button>
            <Button
              component={RouterLink}
              to="/settings/security"
              color="inherit"
              startIcon={<SecurityOutlinedIcon aria-hidden="true" />}
              variant={location.pathname === '/settings/security' ? 'outlined' : 'text'}
              sx={{ borderColor: 'rgba(255,255,255,0.45)' }}
            >
              Security
            </Button>
          </Stack>

          {user && (
            <Stack direction="row" alignItems="center" spacing={1.5}>
              <Chip
                label={user.email}
                size="small"
                sx={{
                  bgcolor: 'rgba(255,255,255,0.16)',
                  color: 'inherit',
                  display: { xs: 'none', sm: 'inline-flex' },
                }}
              />
              <Button
                color="inherit"
                onClick={() => void logout()}
                startIcon={<LogoutOutlinedIcon aria-hidden="true" />}
                aria-label="Sign out"
              >
                Sign out
              </Button>
            </Stack>
          )}
        </Toolbar>
      </AppBar>

      <Container component="main" maxWidth="lg" sx={{ py: 4, flexGrow: 1 }}>
        <Outlet />
      </Container>
    </Box>
  );
}
