import type {
  CurrencyCode,
  GainColor,
  InstitutionPreset,
  MemberRole,
  MemberStatus,
} from '@family-finance/shared';
import { apiRequest } from './client';

export interface UserProfile {
  id: string;
  email: string;
  nickname: string;
  role: MemberRole;
  status: MemberStatus;
}

export interface FamilyInfo {
  id: string;
  name: string;
  timezone: string;
  currency: CurrencyCode;
}

export interface UserPreferences {
  gainColor: GainColor;
  lastExpenseCategoryId: string | null;
  lastIncomeCategoryId: string | null;
  lastInstitutionId: string | null;
}

export interface BootstrapResponse {
  initialized: boolean;
  user: UserProfile | null;
  family: FamilyInfo | null;
  preferences: UserPreferences | null;
  today: string;
}

export interface AuthSessionResponse {
  user: UserProfile;
  family: FamilyInfo;
  preferences: UserPreferences;
  today: string;
}

export function fetchBootstrap(): Promise<BootstrapResponse> {
  return apiRequest<BootstrapResponse>('/api/bootstrap', {
    suppressUnauthorizedHandler: true,
  });
}

export interface FamilySetupInput {
  gainColor?: GainColor;
  familyName: string;
  timezone: string;
  currency: CurrencyCode;
  institutionPreset: InstitutionPreset;
  nickname: string;
  email: string;
  password: string;
}

export function setupFamily(payload: FamilySetupInput): Promise<AuthSessionResponse> {
  return apiRequest<AuthSessionResponse>('/api/setup', {
    method: 'POST',
    body: payload,
    suppressUnauthorizedHandler: true,
  });
}

export function loginWithPassword(payload: {
  email: string;
  password: string;
}): Promise<AuthSessionResponse> {
  return apiRequest<AuthSessionResponse>('/api/auth/login', {
    method: 'POST',
    body: payload,
    suppressUnauthorizedHandler: true,
  });
}

export function logoutSession(): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>('/api/auth/logout', {
    method: 'POST',
    suppressUnauthorizedHandler: true,
  });
}

export function inspectInviteToken(
  token: string,
): Promise<{ valid: boolean; familyName: string; expiresAt: string }> {
  return apiRequest(`/api/auth/invites/${encodeURIComponent(token)}`, {
    suppressUnauthorizedHandler: true,
  });
}

export function acceptInviteToken(
  token: string,
  payload: { nickname: string; email: string; password: string },
): Promise<AuthSessionResponse> {
  return apiRequest<AuthSessionResponse>(
    `/api/auth/invites/${encodeURIComponent(token)}/accept`,
    {
      method: 'POST',
      body: payload,
      suppressUnauthorizedHandler: true,
    },
  );
}

export function inspectPasswordResetToken(
  token: string,
): Promise<{ valid: boolean; nickname: string; email: string; expiresAt: string }> {
  return apiRequest(`/api/auth/password-resets/${encodeURIComponent(token)}`, {
    suppressUnauthorizedHandler: true,
  });
}

export function confirmPasswordReset(
  token: string,
  payload: { password: string },
): Promise<{ ok: boolean; message: string }> {
  return apiRequest(`/api/auth/password-resets/${encodeURIComponent(token)}/confirm`, {
    method: 'POST',
    body: payload,
    suppressUnauthorizedHandler: true,
  });
}

export function updateMyProfile(payload: {
  nickname: string;
}): Promise<{ user: UserProfile }> {
  return apiRequest('/api/me/profile', {
    method: 'PATCH',
    body: payload,
    suppressUnauthorizedHandler: true,
  });
}

export function updateMyPreferences(payload: {
  gainColor: GainColor;
}): Promise<{ preferences: UserPreferences }> {
  return apiRequest('/api/me/preferences', {
    method: 'PATCH',
    body: payload,
  });
}

export function changeMyPassword(payload: {
  currentPassword: string;
  newPassword: string;
}): Promise<{ ok: boolean; message: string }> {
  return apiRequest('/api/me/password', {
    method: 'POST',
    body: payload,
    suppressUnauthorizedHandler: true,
  });
}
