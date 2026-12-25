import { CssBaseline, ThemeProvider } from '@mui/material';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './auth/AuthContext';
import { AuthGuard, PublicOnlyGuard } from './auth/AuthGuard';
import { AppLayout } from './components/AppLayout';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { LoginPage } from './pages/LoginPage';
import { MfaVerifyPage } from './pages/MfaVerifyPage';
import { RegisterPage } from './pages/RegisterPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { SecuritySettingsPage } from './pages/SecuritySettingsPage';
import { VaultDashboardPage } from './pages/VaultDashboardPage';
import { vaultTheme } from './theme';

export function AppRoutes() {
  return (
    <AuthProvider>
      <Routes>
        <Route element={<PublicOnlyGuard />}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/mfa-verify" element={<MfaVerifyPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
        </Route>

        <Route element={<AuthGuard />}>
          <Route element={<AppLayout />}>
            <Route path="/vault" element={<VaultDashboardPage />} />
            <Route path="/settings/security" element={<SecuritySettingsPage />} />
          </Route>
        </Route>

        <Route path="/" element={<Navigate to="/vault" replace />} />
        <Route path="*" element={<Navigate to="/vault" replace />} />
      </Routes>
    </AuthProvider>
  );
}

export function App() {
  return (
    <ThemeProvider theme={vaultTheme}>
      <CssBaseline />
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </ThemeProvider>
  );
}
