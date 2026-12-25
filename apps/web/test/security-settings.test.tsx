import { CssBaseline, ThemeProvider } from '@mui/material';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import QRCode from 'qrcode';
import { AppRoutes } from '../src/App';
import { resetApiClientState } from '../src/api/client';
import { vaultTheme } from '../src/theme';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('SecuritySettingsPage MFA enrollment', () => {
  beforeEach(() => {
    resetApiClientState();
    document.cookie = 'vault_csrf=test-csrf-token; path=/';
    vi.restoreAllMocks();
    vi.spyOn(QRCode, 'toDataURL').mockImplementation((async () =>
      'data:image/png;base64,MOCK_QR') as unknown as typeof QRCode.toDataURL);
  });

  it('completes TOTP enrollment from step-up password through recovery code acknowledgement', async () => {
    const user = userEvent.setup();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse({
          user: {
            id: '55555555-5555-4555-8555-555555555555',
            email: 'owner@example.com',
            mfaEnabled: false,
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        });
      }
      if (url.endsWith('/auth/mfa/enroll')) {
        return jsonResponse({
          otpauthUri: 'otpauth://totp/Vault:owner@example.com?secret=JBSWY3DPEHPK3PXP',
          manualEntryKey: 'JBSWY3DPEHPK3PXP',
        });
      }
      if (url.endsWith('/auth/mfa/activate')) {
        return jsonResponse({
          recoveryCodes: ['ABCD-1234', 'EFGH-5678'],
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(
      <ThemeProvider theme={vaultTheme}>
        <CssBaseline />
        <MemoryRouter initialEntries={['/settings/security']}>
          <AppRoutes />
        </MemoryRouter>
      </ThemeProvider>,
    );

    const enableButton = await screen.findByRole('button', {
      name: /enable two-factor authentication/i,
    });
    await user.click(enableButton);

    await user.type(screen.getByLabelText(/current password/i), 'StrongPass123!');
    await user.click(screen.getByRole('button', { name: /^continue$/i }));

    const qrImage = await screen.findByRole('img', { name: /totp mfa qr code/i });
    expect(qrImage).toHaveAttribute('src', 'data:image/png;base64,MOCK_QR');
    expect(screen.getByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument();

    await user.type(screen.getByLabelText(/6-digit authenticator code/i), '654321');
    await user.click(screen.getByRole('button', { name: /activate mfa/i }));

    expect(await screen.findByText('ABCD-1234')).toBeInTheDocument();
    expect(screen.getByText('EFGH-5678')).toBeInTheDocument();

    const doneButton = screen.getByRole('button', { name: /^done$/i });
    expect(doneButton).toBeDisabled();

    await user.click(
      screen.getByLabelText(/i have saved my recovery codes in a secure location/i),
    );
    expect(doneButton).toBeEnabled();
    await user.click(doneButton);

    expect(await screen.findByText('MFA Enabled')).toBeInTheDocument();
  });
});
