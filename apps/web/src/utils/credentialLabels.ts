import type { CredentialType } from '@vault/shared';
import type { RevealCredentialResponse } from '../api/credentials';

export const CREDENTIAL_TYPE_META: Record<
  CredentialType,
  { label: string; shortLabel: string; secretSummary: string }
> = {
  API_KEY: {
    label: 'API Key',
    shortLabel: 'API Key',
    secretSummary: 'API Key & Prefix',
  },
  LOGIN: {
    label: 'Login',
    shortLabel: 'Login',
    secretSummary: 'Username, Password & URL',
  },
  OAUTH2_CLIENT: {
    label: 'OAuth2 Client',
    shortLabel: 'OAuth2',
    secretSummary: 'Client ID, Secret & Token URL',
  },
  KV_BUNDLE: {
    label: 'KV Bundle',
    shortLabel: 'KV Bundle',
    secretSummary: 'Key-Value Secret Pairs',
  },
};

export const CREDENTIAL_TYPES: CredentialType[] = [
  'API_KEY',
  'LOGIN',
  'OAUTH2_CLIENT',
  'KV_BUNDLE',
];

export function extractPrimarySecret(revealed: RevealCredentialResponse): string {
  switch (revealed.type) {
    case 'API_KEY':
      return revealed.payload.apiKey;
    case 'LOGIN':
      return revealed.payload.password;
    case 'OAUTH2_CLIENT':
      return revealed.payload.clientSecret;
    case 'KV_BUNDLE':
      return revealed.payload.entries
        .map((entry) => `${entry.key}=${entry.value}`)
        .join('\n');
  }
}

export function formatIsoTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}
