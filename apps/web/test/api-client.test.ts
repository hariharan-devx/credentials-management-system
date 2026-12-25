import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient, ApiError, resetApiClientState, setOnUnauthorized } from '../src/api/client';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('apiClient', () => {
  beforeEach(() => {
    resetApiClientState();
    document.cookie = 'vault_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    vi.restoreAllMocks();
  });

  it('always includes credentials and attaches X-CSRF-Token from cookie on mutating requests', async () => {
    document.cookie = 'vault_csrf=csrf-abc-123; path=/';
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(makeJsonResponse({ items: [] }, 200))
      .mockResolvedValueOnce(makeJsonResponse({ deleted: true }, 200));

    await apiClient.get('/credentials');
    await apiClient.delete('/credentials/123');

    expect(fetchSpy).toHaveBeenCalledTimes(2);

    const [getUrl, getInit] = fetchSpy.mock.calls[0]!;
    expect(getUrl).toBe('http://localhost:3001/api/v1/credentials');
    expect(getInit?.credentials).toBe('include');
    const getHeaders = new Headers(getInit?.headers);
    expect(getHeaders.get('X-CSRF-Token')).toBeNull();

    const [delUrl, delInit] = fetchSpy.mock.calls[1]!;
    expect(delUrl).toBe('http://localhost:3001/api/v1/credentials/123');
    expect(delInit?.credentials).toBe('include');
    expect(delInit?.method).toBe('DELETE');
    const delHeaders = new Headers(delInit?.headers);
    expect(delHeaders.get('X-CSRF-Token')).toBe('csrf-abc-123');
  });

  it('automatically fetches GET /auth/csrf when vault_csrf cookie is missing before POST', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce(async () => {
        document.cookie = 'vault_csrf=bootstrapped-csrf; path=/';
        return makeJsonResponse({ csrfToken: 'bootstrapped-csrf' }, 200);
      })
      .mockResolvedValueOnce(makeJsonResponse({ ok: true }, 201));

    await apiClient.post('/credentials', { name: 'Test' });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[0]![0]).toBe('http://localhost:3001/api/v1/auth/csrf');
    expect(fetchSpy.mock.calls[0]![1]?.method).toBe('GET');

    const postHeaders = new Headers(fetchSpy.mock.calls[1]![1]?.headers);
    expect(postHeaders.get('X-CSRF-Token')).toBe('bootstrapped-csrf');
  });

  it('deduplicates concurrent 401 responses with a single POST /auth/refresh and retries both', async () => {
    document.cookie = 'vault_csrf=csrf-token-1; path=/';
    let firstCredCall = 0;
    let secondCredCall = 0;

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/credentials/a')) {
        firstCredCall += 1;
        if (firstCredCall === 1) {
          return makeJsonResponse(
            { error: { code: 'UNAUTHORIZED', message: 'Expired access token' } },
            401,
          );
        }
        return makeJsonResponse({ id: 'a' }, 200);
      }
      if (url.endsWith('/credentials/b')) {
        secondCredCall += 1;
        if (secondCredCall === 1) {
          return makeJsonResponse(
            { error: { code: 'UNAUTHORIZED', message: 'Expired access token' } },
            401,
          );
        }
        return makeJsonResponse({ id: 'b' }, 200);
      }
      if (url.endsWith('/auth/refresh')) {
        return makeJsonResponse({ ok: true }, 200);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const [resA, resB] = await Promise.all([
      apiClient.get<{ id: string }>('/credentials/a'),
      apiClient.get<{ id: string }>('/credentials/b'),
    ]);

    expect(resA).toEqual({ id: 'a' });
    expect(resB).toEqual({ id: 'b' });

    const refreshCalls = fetchSpy.mock.calls.filter(([url]) =>
      String(url).endsWith('/auth/refresh'),
    );
    expect(refreshCalls).toHaveLength(1);
    const refreshHeaders = new Headers(refreshCalls[0]![1]?.headers);
    expect(refreshHeaders.get('X-CSRF-Token')).toBe('csrf-token-1');
  });

  it('calls unauthorized handler when single-flight refresh fails', async () => {
    document.cookie = 'vault_csrf=csrf-token-1; path=/';
    const onUnauthorized = vi.fn();
    setOnUnauthorized(onUnauthorized);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/credentials')) {
        return makeJsonResponse(
          { error: { code: 'UNAUTHORIZED', message: 'Token expired' } },
          401,
        );
      }
      if (url.endsWith('/auth/refresh')) {
        return makeJsonResponse(
          { error: { code: 'UNAUTHORIZED', message: 'Refresh revoked' } },
          401,
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    await expect(apiClient.get('/credentials')).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('does not trigger refresh on auth login 401 failures', async () => {
    document.cookie = 'vault_csrf=csrf-token-1; path=/';
    const onUnauthorized = vi.fn();
    setOnUnauthorized(onUnauthorized);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeJsonResponse(
        { error: { code: 'UNAUTHORIZED', message: 'Invalid credentials' } },
        401,
      ),
    );

    await expect(
      apiClient.post('/auth/login', { email: 'user@example.com', password: 'wrong' }),
    ).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Invalid credentials',
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('refreshes expired session on GET /auth/me without triggering unauthorized redirect when suppressed', async () => {
    document.cookie = 'vault_csrf=csrf-token-1; path=/';
    const onUnauthorized = vi.fn();
    setOnUnauthorized(onUnauthorized);
    let meAttempts = 0;

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        meAttempts += 1;
        if (meAttempts === 1) {
          return makeJsonResponse(
            { error: { code: 'UNAUTHORIZED', message: 'Access expired' } },
            401,
          );
        }
        return makeJsonResponse({ user: { id: 'u1', email: 'a@b.com', mfaEnabled: false } }, 200);
      }
      if (url.endsWith('/auth/refresh')) {
        return makeJsonResponse({ ok: true }, 200);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const res = await apiClient.get<{ user: { id: string } }>('/auth/me', {
      suppressUnauthorizedHandler: true,
    });

    expect(res.user.id).toBe('u1');
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });
});
