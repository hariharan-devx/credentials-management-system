import type {
  LoginRequest,
  MfaActivateRequest,
  MfaDisableRequest,
  MfaEnrollRequest,
  MfaLoginVerifyRequest,
  PasswordResetConfirm,
  PasswordResetRequest,
  RegisterRequest,
  UserDto,
} from '@vault/shared';
import { apiClient } from './client';

export interface AuthUserResponse {
  user: UserDto;
}

export type LoginResponse =
  | { mfaRequired: false; user: UserDto }
  | { mfaRequired: true };

export interface MfaEnrollResponse {
  otpauthUri: string;
  manualEntryKey: string;
}

export interface MfaActivateResponse {
  recoveryCodes: string[];
}

export interface MfaDisableResponse {
  mfaEnabled: boolean;
}

export interface PasswordResetRequestResponse {
  message: string;
}

export const authApi = {
  me(
    signal?: AbortSignal,
    options?: { suppressUnauthorizedHandler?: boolean },
  ): Promise<AuthUserResponse> {
    return apiClient.get<AuthUserResponse>('/auth/me', {
      signal,
      suppressUnauthorizedHandler: options?.suppressUnauthorizedHandler,
    });
  },

  register(payload: RegisterRequest): Promise<AuthUserResponse> {
    return apiClient.post<AuthUserResponse>('/auth/register', payload);
  },

  login(payload: LoginRequest): Promise<LoginResponse> {
    return apiClient.post<LoginResponse>('/auth/login', payload);
  },

  verifyMfaLogin(payload: MfaLoginVerifyRequest): Promise<AuthUserResponse> {
    return apiClient.post<AuthUserResponse>('/auth/mfa/login-verify', payload);
  },

  logout(): Promise<{ ok: boolean }> {
    return apiClient.post<{ ok: boolean }>('/auth/logout');
  },

  requestPasswordReset(
    payload: PasswordResetRequest,
  ): Promise<PasswordResetRequestResponse> {
    return apiClient.post<PasswordResetRequestResponse>(
      '/auth/password-reset/request',
      payload,
    );
  },

  confirmPasswordReset(payload: PasswordResetConfirm): Promise<{ ok: boolean }> {
    return apiClient.post<{ ok: boolean }>('/auth/password-reset/confirm', payload);
  },

  enrollMfa(payload: MfaEnrollRequest): Promise<MfaEnrollResponse> {
    return apiClient.post<MfaEnrollResponse>('/auth/mfa/enroll', payload);
  },

  activateMfa(payload: MfaActivateRequest): Promise<MfaActivateResponse> {
    return apiClient.post<MfaActivateResponse>('/auth/mfa/activate', payload);
  },

  disableMfa(payload: MfaDisableRequest): Promise<MfaDisableResponse> {
    return apiClient.post<MfaDisableResponse>('/auth/mfa/disable', payload);
  },
};
