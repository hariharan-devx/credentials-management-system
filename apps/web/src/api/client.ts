import { ApiErrorEnvelopeSchema, type ApiErrorCode } from '@vault/shared';
import { API_BASE_URL } from '../config/env';

export interface ApiErrorDetail {
  path: string;
  message: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details?: ApiErrorDetail[];
  readonly requestId?: string;

  constructor(params: {
    status: number;
    code: ApiErrorCode;
    message: string;
    details?: ApiErrorDetail[];
    requestId?: string;
  }) {
    super(params.message);
    this.name = 'ApiError';
    this.status = params.status;
    this.code = params.code;
    this.details = params.details;
    this.requestId = params.requestId;
  }
}

const CSRF_COOKIE_NAME = 'vault_csrf';
const CSRF_HEADER_NAME = 'X-CSRF-Token';
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const NON_REFRESHABLE_AUTH_PATHS = new Set([
  '/auth/login',
  '/auth/register',
  '/auth/mfa/login-verify',
  '/auth/refresh',
  '/auth/logout',
  '/auth/csrf',
  '/auth/password-reset/request',
  '/auth/password-reset/confirm',
]);

type UnauthorizedHandler = () => void;

let onUnauthorizedHandler: UnauthorizedHandler | null = null;
let inFlightRefreshPromise: Promise<boolean> | null = null;
let inFlightCsrfPromise: Promise<string | null> | null = null;

export function setOnUnauthorized(handler: UnauthorizedHandler | null): void {
  onUnauthorizedHandler = handler;
}

export function resetApiClientState(): void {
  onUnauthorizedHandler = null;
  inFlightRefreshPromise = null;
  inFlightCsrfPromise = null;
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined' || !document.cookie) {
    return null;
  }
  const cookies = document.cookie.split(';');
  for (const entry of cookies) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex === -1) continue;
    const cookieName = trimmed.slice(0, eqIndex).trim();
    if (cookieName === name) {
      const rawValue = trimmed.slice(eqIndex + 1);
      try {
        return decodeURIComponent(rawValue);
      } catch {
        return rawValue;
      }
    }
  }
  return null;
}

function normalizePath(path: string): string {
  const withoutQuery = path.split('?')[0] ?? path;
  return withoutQuery.startsWith('/') ? withoutQuery : `/${withoutQuery}`;
}

function buildUrl(path: string): string {
  const base = API_BASE_URL.replace(/\/+$/, '');
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalized}`;
}

async function ensureCsrfToken(): Promise<string | null> {
  const existing = readCookie(CSRF_COOKIE_NAME);
  if (existing) {
    return existing;
  }

  if (!inFlightCsrfPromise) {
    inFlightCsrfPromise = (async () => {
      try {
        const res = await fetch(buildUrl('/auth/csrf'), {
          method: 'GET',
          credentials: 'include',
        });
        if (!res.ok) {
          return readCookie(CSRF_COOKIE_NAME);
        }
        const fromCookie = readCookie(CSRF_COOKIE_NAME);
        if (fromCookie) {
          return fromCookie;
        }
        try {
          const body = (await res.json()) as { csrfToken?: unknown };
          return typeof body.csrfToken === 'string' ? body.csrfToken : null;
        } catch {
          return null;
        }
      } catch {
        return null;
      } finally {
        inFlightCsrfPromise = null;
      }
    })();
  }

  return inFlightCsrfPromise;
}

async function performSingleFlightRefresh(): Promise<boolean> {
  if (!inFlightRefreshPromise) {
    inFlightRefreshPromise = (async () => {
      try {
        const csrfToken = await ensureCsrfToken();
        const headers = new Headers();
        if (csrfToken) {
          headers.set(CSRF_HEADER_NAME, csrfToken);
        }
        const res = await fetch(buildUrl('/auth/refresh'), {
          method: 'POST',
          credentials: 'include',
          headers,
        });
        return res.ok;
      } catch {
        return false;
      } finally {
        inFlightRefreshPromise = null;
      }
    })();
  }

  return inFlightRefreshPromise;
}

async function parseErrorResponse(response: Response): Promise<ApiError> {
  let rawBody: unknown = null;
  try {
    const text = await response.text();
    if (text) {
      rawBody = JSON.parse(text) as unknown;
    }
  } catch {
    rawBody = null;
  }

  const parsed = ApiErrorEnvelopeSchema.safeParse(rawBody);
  if (parsed.success) {
    return new ApiError({
      status: response.status,
      code: parsed.data.error.code,
      message: parsed.data.error.message,
      details: parsed.data.error.details,
      requestId: parsed.data.error.requestId,
    });
  }

  const fallbackCode: ApiErrorCode =
    response.status === 401
      ? 'UNAUTHORIZED'
      : response.status === 403
        ? 'FORBIDDEN'
        : response.status === 404
          ? 'NOT_FOUND'
          : response.status === 409
            ? 'CONFLICT'
            : response.status === 429
              ? 'RATE_LIMITED'
              : response.status === 400
                ? 'VALIDATION_ERROR'
                : 'INTERNAL_ERROR';

  return new ApiError({
    status: response.status,
    code: fallbackCode,
    message:
      response.status >= 500
        ? 'An unexpected server error occurred. Please try again.'
        : 'Request could not be completed.',
  });
}

async function parseSuccessResponse<T>(response: Response): Promise<T> {
  if (response.status === 204) {
    return undefined as T;
  }
  const text = await response.text();
  if (!text) {
    return undefined as T;
  }
  return JSON.parse(text) as T;
}

export interface RequestOptions {
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  suppressUnauthorizedHandler?: boolean;
}

async function executeRequest<T>(
  method: string,
  path: string,
  options: RequestOptions = {},
  hasRetried = false,
): Promise<T> {
  const upperMethod = method.toUpperCase();
  const headers = new Headers(options.headers);

  if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }

  if (MUTATING_METHODS.has(upperMethod)) {
    const csrfToken = await ensureCsrfToken();
    if (csrfToken) {
      headers.set(CSRF_HEADER_NAME, csrfToken);
    }
  }

  const response = await fetch(buildUrl(path), {
    method: upperMethod,
    credentials: 'include',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });

  if (response.ok) {
    return parseSuccessResponse<T>(response);
  }

  const normalizedPath = normalizePath(path);
  const canAttemptRefresh =
    response.status === 401 &&
    !hasRetried &&
    !NON_REFRESHABLE_AUTH_PATHS.has(normalizedPath);

  if (canAttemptRefresh) {
    const refreshed = await performSingleFlightRefresh();
    if (refreshed) {
      return executeRequest<T>(method, path, options, true);
    }
    if (!options.suppressUnauthorizedHandler) {
      onUnauthorizedHandler?.();
    }
  }

  throw await parseErrorResponse(response);
}

export const apiClient = {
  get<T>(path: string, options?: Omit<RequestOptions, 'body'>): Promise<T> {
    return executeRequest<T>('GET', path, options);
  },
  post<T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'body'>): Promise<T> {
    return executeRequest<T>('POST', path, { ...options, body });
  },
  put<T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'body'>): Promise<T> {
    return executeRequest<T>('PUT', path, { ...options, body });
  },
  patch<T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'body'>): Promise<T> {
    return executeRequest<T>('PATCH', path, { ...options, body });
  },
  delete<T>(path: string, options?: Omit<RequestOptions, 'body'>): Promise<T> {
    return executeRequest<T>('DELETE', path, options);
  },
};
