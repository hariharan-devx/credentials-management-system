import { ThemeProvider } from '@mui/material';
import type { CredentialMetadata } from '@vault/shared';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetApiClientState } from '../src/api/client';
import { CredentialDetailDrawer } from '../src/components/CredentialDetailDrawer';
import { vaultTheme } from '../src/theme';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const SAMPLE_API_CREDENTIAL: CredentialMetadata = {
  id: '33333333-3333-4333-8333-333333333333',
  type: 'API_KEY',
  name: 'Stripe Production',
  description: 'Billing service API key',
  tags: ['prod', 'payments'],
  maskedPreview: '••••••••9f2a',
  createdAt: '2026-01-01T10:00:00.000Z',
  updatedAt: '2026-01-02T10:00:00.000Z',
};

describe('CredentialDetailDrawer reveal & copy security controls', () => {
  let writeTextMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    resetApiClientState();
    document.cookie = 'vault_csrf=test-csrf-token; path=/';
    vi.restoreAllMocks();
    writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: writeTextMock },
      configurable: true,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders masked by default, reveals on click, and auto-remasks after 30s', async () => {
    vi.useFakeTimers();

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({
        id: SAMPLE_API_CREDENTIAL.id,
        type: 'API_KEY',
        payload: {
          apiKey: 'sk_live_super_secret_9f2a',
          prefix: 'sk_live',
        },
      }),
    );

    render(
      <ThemeProvider theme={vaultTheme}>
        <CredentialDetailDrawer
          credential={SAMPLE_API_CREDENTIAL}
          open
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onDeleteRequest={vi.fn()}
        />
      </ThemeProvider>,
    );

    // Masked on mount, zero reveal calls yet
    expect(screen.getAllByText('••••••••••••').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('sk_live_super_secret_9f2a')).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Click Reveal
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: /reveal secret for stripe production/i }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0]![0]).toBe(
      `http://localhost:3001/api/v1/credentials/${SAMPLE_API_CREDENTIAL.id}/reveal`,
    );
    expect(JSON.parse(String(fetchSpy.mock.calls[0]![1]?.body))).toEqual({
      intent: 'reveal',
    });

    expect(screen.getByText('sk_live_super_secret_9f2a')).toBeInTheDocument();
    expect(screen.getByText(/auto-hiding in 30s/i)).toBeInTheDocument();

    // Advance 30 seconds -> auto-remasks
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });

    expect(screen.queryByText('sk_live_super_secret_9f2a')).not.toBeInTheDocument();
    expect(screen.getAllByText('••••••••••••').length).toBeGreaterThanOrEqual(1);
  });

  it('re-masks revealed secret when document becomes hidden', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({
        id: SAMPLE_API_CREDENTIAL.id,
        type: 'API_KEY',
        payload: { apiKey: 'sk_live_tab_hidden_1234' },
      }),
    );

    render(
      <ThemeProvider theme={vaultTheme}>
        <CredentialDetailDrawer
          credential={SAMPLE_API_CREDENTIAL}
          open
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onDeleteRequest={vi.fn()}
        />
      </ThemeProvider>,
    );

    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: /reveal secret for stripe production/i }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText('sk_live_tab_hidden_1234')).toBeInTheDocument();

    Object.defineProperty(document, 'visibilityState', {
      value: 'hidden',
      configurable: true,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(screen.queryByText('sk_live_tab_hidden_1234')).not.toBeInTheDocument();

    Object.defineProperty(document, 'visibilityState', {
      value: 'visible',
      configurable: true,
    });
  });

  it('copies via intent=copy, announces via aria-live, and clears clipboard after 30s', async () => {
    vi.useFakeTimers();

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({
        id: SAMPLE_API_CREDENTIAL.id,
        type: 'API_KEY',
        payload: { apiKey: 'sk_live_copy_secret_8888' },
      }),
    );

    render(
      <ThemeProvider theme={vaultTheme}>
        <CredentialDetailDrawer
          credential={SAMPLE_API_CREDENTIAL}
          open
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onDeleteRequest={vi.fn()}
        />
      </ThemeProvider>,
    );

    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: /copy secret for stripe production/i }),
      );
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchSpy.mock.calls[0]![1]?.body))).toEqual({
      intent: 'copy',
    });

    expect(writeTextMock).toHaveBeenCalledWith('sk_live_copy_secret_8888');
    // Plaintext remains masked on screen after copy
    expect(screen.queryByText('sk_live_copy_secret_8888')).not.toBeInTheDocument();

    const liveRegion = screen.getByRole('status');
    expect(liveRegion).toHaveAttribute('aria-live', 'polite');
    expect(liveRegion).toHaveTextContent(/copied to clipboard; clearing in 30s/i);

    await act(async () => {
      vi.advanceTimersByTime(30_000);
      await Promise.resolve();
    });

    expect(writeTextMock).toHaveBeenLastCalledWith('');
    expect(liveRegion).toHaveTextContent(/clipboard cleared/i);
  });

  it('wipes revealed secret when switching to another credential while open', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({
        id: SAMPLE_API_CREDENTIAL.id,
        type: 'API_KEY',
        payload: { apiKey: 'sk_live_first_secret_1111' },
      }),
    );

    const SECOND_CREDENTIAL: CredentialMetadata = {
      ...SAMPLE_API_CREDENTIAL,
      id: '44444444-4444-4444-8444-444444444444',
      name: 'GitHub Token',
    };

    const { rerender } = render(
      <ThemeProvider theme={vaultTheme}>
        <CredentialDetailDrawer
          credential={SAMPLE_API_CREDENTIAL}
          open
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onDeleteRequest={vi.fn()}
        />
      </ThemeProvider>,
    );

    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: /reveal secret for stripe production/i }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText('sk_live_first_secret_1111')).toBeInTheDocument();

    rerender(
      <ThemeProvider theme={vaultTheme}>
        <CredentialDetailDrawer
          credential={SECOND_CREDENTIAL}
          open
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onDeleteRequest={vi.fn()}
        />
      </ThemeProvider>,
    );

    expect(screen.queryByText('sk_live_first_secret_1111')).not.toBeInTheDocument();
    expect(screen.getAllByText('••••••••••••').length).toBeGreaterThanOrEqual(1);
  });
});
