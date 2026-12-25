import type {
  ApiKeyPayload,
  CreateCredentialRequest,
  CredentialMetadata,
  CredentialType,
  KvBundlePayload,
  LoginPayload,
  OAuth2ClientPayload,
  RevealCredentialRequest,
  UpdateCredentialMetadataRequest,
} from '@vault/shared';
import { apiClient } from './client';

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ListCredentialsResponse {
  items: CredentialMetadata[];
  pagination: PaginationMeta;
}

export interface ListCredentialsParams {
  page?: number;
  limit?: number;
  type?: CredentialType;
  q?: string;
  tag?: string;
}

export interface CredentialDetailResponse {
  credential: CredentialMetadata;
}

export type UpdateCredentialPayload = UpdateCredentialMetadataRequest & {
  payload?: ApiKeyPayload | LoginPayload | OAuth2ClientPayload | KvBundlePayload;
};

export type RevealCredentialResponse =
  | { id: string; type: 'API_KEY'; payload: ApiKeyPayload }
  | { id: string; type: 'LOGIN'; payload: LoginPayload }
  | { id: string; type: 'OAUTH2_CLIENT'; payload: OAuth2ClientPayload }
  | { id: string; type: 'KV_BUNDLE'; payload: KvBundlePayload };

export const credentialsApi = {
  list(
    params: ListCredentialsParams = {},
    signal?: AbortSignal,
  ): Promise<ListCredentialsResponse> {
    const searchParams = new URLSearchParams();
    if (params.page !== undefined) searchParams.set('page', String(params.page));
    if (params.limit !== undefined) searchParams.set('limit', String(params.limit));
    if (params.type) searchParams.set('type', params.type);
    if (params.q && params.q.trim()) searchParams.set('q', params.q.trim());
    if (params.tag && params.tag.trim()) searchParams.set('tag', params.tag.trim());

    const queryString = searchParams.toString();
    const path = queryString ? `/credentials?${queryString}` : '/credentials';
    return apiClient.get<ListCredentialsResponse>(path, { signal });
  },

  create(payload: CreateCredentialRequest): Promise<CredentialDetailResponse> {
    return apiClient.post<CredentialDetailResponse>('/credentials', payload);
  },

  getById(id: string, signal?: AbortSignal): Promise<CredentialDetailResponse> {
    return apiClient.get<CredentialDetailResponse>(`/credentials/${id}`, { signal });
  },

  update(
    id: string,
    payload: UpdateCredentialPayload,
  ): Promise<CredentialDetailResponse> {
    return apiClient.patch<CredentialDetailResponse>(`/credentials/${id}`, payload);
  },

  remove(id: string): Promise<{ deleted: boolean; id: string }> {
    return apiClient.delete<{ deleted: boolean; id: string }>(`/credentials/${id}`);
  },

  reveal(
    id: string,
    request: RevealCredentialRequest = { intent: 'reveal' },
    signal?: AbortSignal,
  ): Promise<RevealCredentialResponse> {
    return apiClient.post<RevealCredentialResponse>(`/credentials/${id}/reveal`, request, {
      signal,
    });
  },
};
