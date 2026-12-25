import { CssBaseline, ThemeProvider } from '@mui/material';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../src/App';
import { resetApiClientState } from '../src/api/client';
import { vaultTheme } from '../src/theme';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderApp(initialEntries: string[]) {
  return render(
    <ThemeProvider theme={vaultTheme}>
      <CssBaseline />
      <MemoryRouter initialEntries={initialEntries}>
        <AppRoutes />
      </MemoryRouter>
    </ThemeProvider>,
  );
}

describe('Auth & MFA Flows', () => {
  beforeEach(() => {
    resetApiClientState();
    document.cookie = 'vault_csrf=test-csrf-token; path=/';
    vi.restoreAllMocks();
  });

  it('shows inline validation errors on invalid login submission', async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({ error: { code: 'UNAUTHORIZED', message: 'Not logged in' } }, 401),
    );

    renderApp(['/login']);

    const emailInput = await screen.findByLabelText(/email address/i);
    await user.type(emailInput, 'not-an-email');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByText(/invalid email address/i)).toBeInTheDocument();
    expect(await screen.findByText(/password is required/i)).toBeInTheDocument();
  });

  it('redirects to /mfa-verify when login returns mfaRequired and completes MFA login', async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse(
          { error: { code: 'UNAUTHORIZED', message: 'Not authenticated' } },
          401,
        );
      }
      if (url.endsWith('/auth/login')) {
        return jsonResponse({ mfaRequired: true }, 200);
      }
      if (url.endsWith('/auth/mfa/login-verify')) {
        return jsonResponse(
          {
            user: {
              id: '11111111-1111-4111-8111-111111111111',
              email: 'alice@example.com',
              mfaEnabled: true,
              createdAt: '2026-01-01T00:00:00.000Z',
            },
          },
          200,
        );
      }
      if (url.includes('/credentials')) {
        return jsonResponse({
          items: [],
          pagination: { page: 1, limit: 20, total: 0, totalPages: 1 },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderApp(['/login']);

    await user.type(await screen.findByLabelText(/email address/i), 'alice@example.com');
    await user.type(screen.getByLabelText(/^password/i), 'StrongPass123!');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(
      await screen.findByRole('heading', { name: /two-factor verification/i }),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText(/verification code/i), '123456');
    await user.click(screen.getByRole('button', { name: /verify & continue/i }));

    expect(
      await screen.findByRole('heading', { name: /credentials vault/i }),
    ).toBeInTheDocument();

    expect(
      fetchSpy.mock.calls.some(([url]) => String(url).endsWith('/auth/mfa/login-verify')),
    ).toBe(true);
  });

  it('validates password policy on register and navigates to /vault on success', async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return jsonResponse(
          { error: { code: 'UNAUTHORIZED', message: 'Not authenticated' } },
          401,
        );
      }
      if (url.endsWith('/auth/register')) {
        return jsonResponse(
          {
            user: {
              id: '22222222-2222-4222-8222-222222222222',
              email: 'bob@example.com',
              mfaEnabled: false,
              createdAt: '2026-01-01T00:00:00.000Z',
            },
          },
          201,
        );
      }
      if (url.includes('/credentials')) {
        return jsonResponse({
          items: [],
          pagination: { page: 1, limit: 20, total: 0, totalPages: 1 },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderApp(['/register']);

    const emailField = await screen.findByLabelText(/email address/i);
    const passwordField = screen.getByLabelText(/^password/i);

    await user.type(emailField, 'bob@example.com');
    await user.type(passwordField, 'weak');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    expect(
      await screen.findByText(/password must be at least 12 characters/i),
    ).toBeInTheDocument();

    await user.clear(passwordField);
    await user.type(passwordField, 'VeryStrongPass!23');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /credentials vault/i }),
      ).toBeInTheDocument();
    });
  });
});
