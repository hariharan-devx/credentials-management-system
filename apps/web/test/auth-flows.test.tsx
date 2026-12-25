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

  it('does not mount 3D background on non-login auth routes such as /register', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({ error: { code: 'UNAUTHORIZED', message: 'Not logged in' } }, 401),
    );

    renderApp(['/register']);

    expect(
      await screen.findByRole('heading', { name: /create vault account/i }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('vault-3d-canvas')).not.toBeInTheDocument();
    expect(screen.queryByTestId('vault-3d-fallback')).not.toBeInTheDocument();
  });

  it('renders lazy 3D backdrop fallback cleanly when WebGL is unavailable in jsdom', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({ error: { code: 'UNAUTHORIZED', message: 'Not logged in' } }, 401),
    );

    renderApp(['/login']);

    expect(
      await screen.findByRole('heading', { name: /sign in to vault/i }),
    ).toBeInTheDocument();

    const backdrop = await screen.findByTestId('vault-3d-fallback');
    expect(backdrop).toHaveAttribute('aria-hidden', 'true');
  });

  it('respects prefers-reduced-motion: reduce in both fallback and WebGL paths', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({ error: { code: 'UNAUTHORIZED', message: 'Not logged in' } }, 401),
    );

    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    const rafSpy = vi.spyOn(window, 'requestAnimationFrame');

    const fallbackView = renderApp(['/login']);
    const backdrop = await screen.findByTestId('vault-3d-fallback');
    expect(backdrop).toHaveAttribute('data-reduced-motion', 'true');
    expect(rafSpy).not.toHaveBeenCalled();
    fallbackView.unmount();

    const mockGl = {
      VERTEX_SHADER: 0x8b31,
      FRAGMENT_SHADER: 0x8b30,
      COMPILE_STATUS: 0x8b81,
      LINK_STATUS: 0x8b82,
      ARRAY_BUFFER: 0x8892,
      STATIC_DRAW: 0x88e4,
      FLOAT: 0x1406,
      LINES: 0x0001,
      POINTS: 0x0000,
      BLEND: 0x0be2,
      SRC_ALPHA: 0x0302,
      ONE_MINUS_SRC_ALPHA: 0x0303,
      COLOR_BUFFER_BIT: 0x4000,
      createShader: vi.fn(() => ({})),
      shaderSource: vi.fn(),
      compileShader: vi.fn(),
      getShaderParameter: vi.fn(() => true),
      deleteShader: vi.fn(),
      createProgram: vi.fn(() => ({})),
      attachShader: vi.fn(),
      linkProgram: vi.fn(),
      getProgramParameter: vi.fn(() => true),
      deleteProgram: vi.fn(),
      useProgram: vi.fn(),
      createBuffer: vi.fn(() => ({})),
      bindBuffer: vi.fn(),
      bufferData: vi.fn(),
      deleteBuffer: vi.fn(),
      getAttribLocation: vi.fn(() => 0),
      enableVertexAttribArray: vi.fn(),
      vertexAttribPointer: vi.fn(),
      getUniformLocation: vi.fn(() => ({})),
      uniformMatrix4fv: vi.fn(),
      uniform4f: vi.fn(),
      uniform1f: vi.fn(),
      viewport: vi.fn(),
      clearColor: vi.fn(),
      clear: vi.fn(),
      enable: vi.fn(),
      blendFunc: vi.fn(),
      drawArrays: vi.fn(),
      isContextLost: vi.fn(() => false),
    };

    const origGetContext = HTMLCanvasElement.prototype.getContext;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
      type: string,
    ) {
      if (type === 'webgl2' || type === 'webgl') {
        return mockGl as unknown as RenderingContext;
      }
      return origGetContext.call(this, type as '2d');
    });

    const addEventSpy = vi.spyOn(window, 'addEventListener');
    const reducedCanvasView = renderApp(['/login']);
    const canvas = await screen.findByTestId('vault-3d-canvas');
    expect(canvas).toHaveAttribute('data-reduced-motion', 'true');
    expect(mockGl.drawArrays).toHaveBeenCalled();
    expect(rafSpy).not.toHaveBeenCalled();
    expect(addEventSpy).not.toHaveBeenCalledWith(
      'pointermove',
      expect.any(Function),
      expect.anything(),
    );
    reducedCanvasView.unmount();
  });

  it('mounts WebGL 3D canvas, executes renderFrame, falls back on webglcontextlost, and cleans up resources', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({ error: { code: 'UNAUTHORIZED', message: 'Not logged in' } }, 401),
    );

    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    const mockGl = {
      VERTEX_SHADER: 0x8b31,
      FRAGMENT_SHADER: 0x8b30,
      COMPILE_STATUS: 0x8b81,
      LINK_STATUS: 0x8b82,
      ARRAY_BUFFER: 0x8892,
      STATIC_DRAW: 0x88e4,
      FLOAT: 0x1406,
      LINES: 0x0001,
      POINTS: 0x0000,
      BLEND: 0x0be2,
      SRC_ALPHA: 0x0302,
      ONE_MINUS_SRC_ALPHA: 0x0303,
      COLOR_BUFFER_BIT: 0x4000,
      createShader: vi.fn(() => ({})),
      shaderSource: vi.fn(),
      compileShader: vi.fn(),
      getShaderParameter: vi.fn(() => true),
      deleteShader: vi.fn(),
      createProgram: vi.fn(() => ({})),
      attachShader: vi.fn(),
      linkProgram: vi.fn(),
      getProgramParameter: vi.fn(() => true),
      deleteProgram: vi.fn(),
      useProgram: vi.fn(),
      createBuffer: vi.fn(() => ({})),
      bindBuffer: vi.fn(),
      bufferData: vi.fn(),
      deleteBuffer: vi.fn(),
      getAttribLocation: vi.fn(() => 0),
      enableVertexAttribArray: vi.fn(),
      vertexAttribPointer: vi.fn(),
      getUniformLocation: vi.fn(() => ({})),
      uniformMatrix4fv: vi.fn(),
      uniform4f: vi.fn(),
      uniform1f: vi.fn(),
      viewport: vi.fn(),
      clearColor: vi.fn(),
      clear: vi.fn(),
      enable: vi.fn(),
      blendFunc: vi.fn(),
      drawArrays: vi.fn(),
      isContextLost: vi.fn(() => false),
    };

    const origGetContext = HTMLCanvasElement.prototype.getContext;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
      type: string,
    ) {
      if (type === 'webgl2' || type === 'webgl') {
        return mockGl as unknown as RenderingContext;
      }
      return origGetContext.call(this, type as '2d');
    });

    let rafCallCount = 0;
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafCallCount += 1;
      if (rafCallCount === 1) {
        cb(16);
      }
      return 42;
    });
    const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    const view = renderApp(['/login']);

    const canvas = await screen.findByTestId('vault-3d-canvas');
    expect(canvas).toHaveAttribute('aria-hidden', 'true');
    expect(canvas).toHaveAttribute('data-reduced-motion', 'false');
    await waitFor(() => {
      expect(rafSpy).toHaveBeenCalled();
      expect(mockGl.drawArrays).toHaveBeenCalled();
    });

    // Unmount cleans up RAF and all WebGL buffers/program/shaders
    view.unmount();
    expect(cancelSpy).toHaveBeenCalledWith(42);
    expect(mockGl.deleteBuffer).toHaveBeenCalledTimes(3);
    expect(mockGl.deleteProgram).toHaveBeenCalledTimes(1);
    expect(mockGl.deleteShader).toHaveBeenCalledTimes(2);

    // Context loss falls back gracefully to StaticVaultBackdrop
    rafCallCount = 0;
    renderApp(['/login']);
    const canvas2 = await screen.findByTestId('vault-3d-canvas');
    canvas2.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    expect(await screen.findByTestId('vault-3d-fallback')).toBeInTheDocument();
  });
});
