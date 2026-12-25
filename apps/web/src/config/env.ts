const DEFAULT_API_BASE_URL = 'http://localhost:3001/api/v1';
const DEFAULT_REVEAL_TIMEOUT_SECONDS = 30;

export const API_BASE_URL: string =
  import.meta.env.VITE_API_BASE_URL?.trim() || DEFAULT_API_BASE_URL;

export function getRevealTimeoutSeconds(): number {
  const raw = import.meta.env.VITE_REVEAL_TIMEOUT_SECONDS;
  if (!raw) {
    return DEFAULT_REVEAL_TIMEOUT_SECONDS;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_REVEAL_TIMEOUT_SECONDS;
  }
  return parsed;
}
