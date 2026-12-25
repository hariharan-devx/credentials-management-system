import { ThemeProvider } from '@mui/material';
import type { CredentialMetadata } from '@vault/shared';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetApiClientState } from '../src/api/client';
import { VaultDashboardPage } from '../src/pages/VaultDashboardPage';
import { vaultTheme } from '../src/theme';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const CREATED_KV_CREDENTIAL: CredentialMetadata = {
  id: '44444444-4444-4444-8444-444444444444',
  type: 'KV_BUNDLE',
  name: 'Production .env',
  description: 'Runtime secrets',
  tags: ['prod'],
  maskedPreview: '2 keys',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function renderDashboard() {
  return render(
    <ThemeProvider theme={vaultTheme}>
      <VaultDashboardPage />
    </ThemeProvider>,
  );
}

describe('VaultDashboardPage & KV_BUNDLE Editor', () => {
  beforeEach(() => {
    resetApiClientState();
    document.cookie = 'vault_csrf=test-csrf-token; path=/';
    vi.restoreAllMocks();
  });

  it('renders loading skeleton, handles api_error with retry, and shows empty state CTA', async () => {
    const user = userEvent.setup();
    let attempt = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      attempt += 1;
      if (attempt === 1) {
        return jsonResponse(
          { error: { code: 'INTERNAL_ERROR', message: 'Database unavailable' } },
          500,
        );
      }
      return jsonResponse({
        items: [],
        pagination: { page: 1, limit: 20, total: 0, totalPages: 1 },
      });
    });

    renderDashboard();

    expect(screen.getByRole('status', { name: /loading credentials/i })).toBeInTheDocument();

    expect(await screen.findByText(/database unavailable/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /retry/i }));

    expect(await screen.findByText(/your vault is empty/i)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /create your first credential/i }),
    ).toBeInTheDocument();
  });

  it('filters by type chip and creates a KV_BUNDLE with dynamic rows', async () => {
    const user = userEvent.setup();
    let created = false;
    let postBody: unknown = null;

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (init?.method === 'POST' && url.endsWith('/credentials')) {
        postBody = JSON.parse(String(init.body));
        created = true;
        return jsonResponse({ credential: CREATED_KV_CREDENTIAL }, 201);
      }
      return jsonResponse({
        items: created ? [CREATED_KV_CREDENTIAL] : [],
        pagination: {
          page: 1,
          limit: 20,
          total: created ? 1 : 0,
          totalPages: 1,
        },
      });
    });

    renderDashboard();

    expect(await screen.findByText(/your vault is empty/i)).toBeInTheDocument();

    // Filter by API Key chip -> shows filtered empty state with Clear filters CTA
    await user.click(screen.getByRole('button', { name: /^API Key$/i }));

    await waitFor(() => {
      expect(
        fetchSpy.mock.calls.some(([url]) => String(url).includes('type=API_KEY')),
      ).toBe(true);
    });
    expect(await screen.findByText(/no credentials match your filters/i)).toBeInTheDocument();

    const clearFilterButtons = screen.getAllByRole('button', { name: /clear filters/i });
    expect(clearFilterButtons.length).toBeGreaterThanOrEqual(1);
    await user.click(clearFilterButtons[0]!);
    expect(await screen.findByText(/your vault is empty/i)).toBeInTheDocument();

    // Open Create dialog and create KV_BUNDLE
    await user.click(screen.getByRole('button', { name: /^new credential$/i }));

    await user.click(screen.getByLabelText(/credential type/i));
    await user.click(await screen.findByRole('option', { name: /kv bundle/i }));

    await user.type(screen.getByLabelText(/^name/i), 'Production .env');

    // Add second KV row
    await user.click(screen.getByRole('button', { name: /add pair/i }));

    // Test duplicate key validation
    await user.type(screen.getByLabelText(/^key 1/i), 'DB_PASS');
    await user.type(screen.getByLabelText(/^value 1/i), 'secret1');
    await user.type(screen.getByLabelText(/^key 2/i), 'DB_PASS');
    await user.type(screen.getByLabelText(/^value 2/i), 'secret2');
    await user.click(screen.getByRole('button', { name: /save credential/i }));

    expect(
      await screen.findByText(/duplicate keys are not allowed in a kv bundle/i),
    ).toBeInTheDocument();

    // Fix key 2 and submit
    const key2 = screen.getByLabelText(/^key 2/i);
    await user.clear(key2);
    await user.type(key2, 'REDIS_URL');
    await user.click(screen.getByRole('button', { name: /save credential/i }));

    expect(await screen.findByText('Production .env')).toBeInTheDocument();
    expect(screen.getByText('2 keys')).toBeInTheDocument();
    expect(postBody).toEqual({
      type: 'KV_BUNDLE',
      name: 'Production .env',
      tags: [],
      payload: {
        entries: [
          { key: 'DB_PASS', value: 'secret1' },
          { key: 'REDIS_URL', value: 'secret2' },
        ],
      },
    });
  });
});
