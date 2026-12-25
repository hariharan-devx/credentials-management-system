import { ThemeProvider } from '@mui/material';
import type { CredentialMetadata } from '@vault/shared';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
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

function makeCredential(index: number): CredentialMetadata {
  return {
    id: `55555555-5555-4555-8555-${String(index).padStart(12, '0')}`,
    type: 'API_KEY',
    name: `Credential ${index}`,
    description: null,
    tags: ['prod'],
    maskedPreview: '••••1234',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function LocationSearchProbe() {
  const location = useLocation();
  return <div data-testid="location-search">{location.search}</div>;
}

function renderDashboard(initialEntry = '/vault') {
  return render(
    <ThemeProvider theme={vaultTheme}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <VaultDashboardPage />
        <LocationSearchProbe />
      </MemoryRouter>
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
        pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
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
          totalPages: created ? 1 : 0,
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
    expect(screen.getByText(/showing 1–1 of 1 credential$/i)).toBeInTheDocument();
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

  it('syncs page and limit with URL query params, displays item range summary, and resets page on page-size or filter changes', async () => {
    const user = userEvent.setup();
    const allItems = Array.from({ length: 25 }, (_, idx) => makeCredential(idx + 1));

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input));
      const reqPage = Number(url.searchParams.get('page') ?? '1');
      const reqLimit = Number(url.searchParams.get('limit') ?? '20');
      const start = (reqPage - 1) * reqLimit;
      const slice = allItems.slice(start, start + reqLimit);
      return jsonResponse({
        items: slice,
        pagination: {
          page: reqPage,
          limit: reqLimit,
          total: allItems.length,
          totalPages: Math.ceil(allItems.length / reqLimit),
        },
      });
    });

    renderDashboard('/vault?page=2&limit=10');

    expect(await screen.findByText('Credential 11')).toBeInTheDocument();
    expect(screen.getByText(/showing 11–20 of 25 credentials/i)).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith(
      'http://localhost:3001/api/v1/credentials?page=2&limit=10',
      expect.any(Object),
    );

    // Change page size to 50 -> resets to page 1 and updates URL params
    await user.click(screen.getByLabelText(/per page/i));
    await user.click(await screen.findByRole('option', { name: '50' }));

    await waitFor(() => {
      expect(screen.getByTestId('location-search').textContent).toContain('page=1');
      expect(screen.getByTestId('location-search').textContent).toContain('limit=50');
    });
    expect(await screen.findByText(/showing 1–25 of 25 credentials/i)).toBeInTheDocument();

    // Navigate to page 2 with limit 10 after switching to 10, then filter -> resets page to 1 while keeping limit=10
    await user.click(screen.getByLabelText(/per page/i));
    await user.click(await screen.findByRole('option', { name: '10' }));
    await waitFor(() => {
      expect(screen.getByText(/showing 1–10 of 25 credentials/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Go to page 2' }));
    await waitFor(() => {
      expect(screen.getByTestId('location-search').textContent).toContain('page=2');
      expect(screen.getByText(/showing 11–20 of 25 credentials/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /^API Key$/i }));
    await waitFor(() => {
      expect(screen.getByTestId('location-search').textContent).toContain('page=1');
      expect(screen.getByTestId('location-search').textContent).toContain('limit=10');
    });
  });

  it('sanitizes invalid or overflowing URL page and limit params back to defaults (page=1, limit=20)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({
        items: [makeCredential(1)],
        pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
      }),
    );

    renderDashboard('/vault?page=-3&limit=999');

    expect(await screen.findByText('Credential 1')).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith(
      'http://localhost:3001/api/v1/credentials?page=1&limit=20',
      expect.any(Object),
    );

    // Overflowing page param (> 100000) also clamps safely to page=1
    renderDashboard('/vault?page=9007199254740991&limit=10');
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        'http://localhost:3001/api/v1/credentials?page=1&limit=10',
        expect.any(Object),
      );
    });
  });

  it('clamps page > totalPages to the last valid page and resets page on search and Clear filters', async () => {
    const user = userEvent.setup();
    const allItems = Array.from({ length: 15 }, (_, idx) => makeCredential(idx + 1));

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input));
      const reqPage = Number(url.searchParams.get('page') ?? '1');
      const reqLimit = Number(url.searchParams.get('limit') ?? '20');
      const q = url.searchParams.get('q');
      const filtered = q
        ? allItems.filter((item) => item.name.toLowerCase().includes(q.toLowerCase()))
        : allItems;
      const start = (reqPage - 1) * reqLimit;
      const slice = filtered.slice(start, start + reqLimit);
      return jsonResponse({
        items: slice,
        pagination: {
          page: reqPage,
          limit: reqLimit,
          total: filtered.length,
          totalPages: filtered.length === 0 ? 0 : Math.ceil(filtered.length / reqLimit),
        },
      });
    });

    // Start at page 5 with limit 10 for 15 items (totalPages=2) -> clamps to page=2
    renderDashboard('/vault?page=5&limit=10');

    expect(await screen.findByText('Credential 11')).toBeInTheDocument();
    expect(screen.getByText(/showing 11–15 of 15 credentials/i)).toBeInTheDocument();
    expect(screen.getByTestId('location-search').textContent).toContain('page=2');

    // Typing into search resets page back to 1 while preserving limit=10
    await user.type(screen.getByLabelText(/search credentials/i), 'Credential 1');
    await waitFor(() => {
      expect(screen.getByTestId('location-search').textContent).toContain('page=1');
      expect(screen.getByTestId('location-search').textContent).toContain('limit=10');
    });

    // Navigate to page 2 again, then click Clear filters -> resets back to page 1
    await user.click(screen.getByRole('button', { name: /clear filters/i }));
    await waitFor(() => {
      expect(screen.getByText(/showing 1–10 of 15 credentials/i)).toBeInTheDocument();
    });
  });
});
