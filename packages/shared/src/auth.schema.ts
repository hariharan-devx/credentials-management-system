import { z } from 'zod';

export const PasswordSchema = z
  .string()
  .min(12, 'Password must be at least 12 characters')
  .max(128, 'Password must be at most 128 characters')
  .regex(/[a-z]/, 'Password must include a lowercase letter')
  .regex(/[A-Z]/, 'Password must include an uppercase letter')
  .regex(/\d/, 'Password must include a digit')
  .regex(/[^A-Za-z0-9]/, 'Password must include a special character');

export const EmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('Invalid email address')
  .max(255, 'Email must be at most 255 characters');

export const RegisterRequestSchema = z
  .object({
    email: EmailSchema,
    password: PasswordSchema,
  })
  .strict();

export const LoginRequestSchema = z
  .object({
    email: EmailSchema,
    password: z.string().min(1, 'Password is required').max(128),
  })
  .strict();

export const MfaCodeSchema = z
  .string()
  .trim()
  .regex(/^(\d{6}|[A-Z0-9]{4}-[A-Z0-9]{4})$/i, 'Enter a 6-digit TOTP code or XXXX-XXXX recovery code');

export const TotpOnlyCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Enter a 6-digit authenticator code');

export const MfaLoginVerifyRequestSchema = z
  .object({
    code: MfaCodeSchema,
  })
  .strict();

export const MfaEnrollRequestSchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
  })
  .strict();

export const MfaActivateRequestSchema = z
  .object({
    totpCode: TotpOnlyCodeSchema,
  })
  .strict();

export const MfaDisableRequestSchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    code: MfaCodeSchema,
  })
  .strict();

export const PasswordResetRequestSchema = z
  .object({
    email: EmailSchema,
  })
  .strict();

export const PasswordResetConfirmSchema = z
  .object({
    token: z.string().trim().min(32, 'Invalid reset token').max(256),
    newPassword: PasswordSchema,
  })
  .strict();

export const UserDtoSchema = z
  .object({
    id: z.string().uuid(),
    email: z.string().email(),
    mfaEnabled: z.boolean(),
    createdAt: z.string(),
  })
  .strict();

export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;
export type LoginRequest = z.infer<typeof LoginRequestSchema>;
export type MfaLoginVerifyRequest = z.infer<typeof MfaLoginVerifyRequestSchema>;
export type MfaEnrollRequest = z.infer<typeof MfaEnrollRequestSchema>;
export type MfaActivateRequest = z.infer<typeof MfaActivateRequestSchema>;
export type MfaDisableRequest = z.infer<typeof MfaDisableRequestSchema>;
export type PasswordResetRequest = z.infer<typeof PasswordResetRequestSchema>;
export type PasswordResetConfirm = z.infer<typeof PasswordResetConfirmSchema>;
export type UserDto = z.infer<typeof UserDtoSchema>;
