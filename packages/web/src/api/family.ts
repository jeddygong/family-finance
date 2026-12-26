import type { MemberRole, MemberStatus } from '@family-finance/shared';
import type { FamilyInfo, UserPreferences } from './auth';
import { apiRequest } from './client';

export interface FamilyMember {
  id: string;
  email: string;
  nickname: string;
  role: MemberRole;
  status: MemberStatus;
  createdAt: string;
  removedAt: string | null;
}

export interface FamilyOverviewResponse {
  family: FamilyInfo;
  members: FamilyMember[];
  preferences: UserPreferences;
}

export interface ActiveInviteItem {
  id: string;
  expiresAt: string;
  createdBy: string;
  createdAt: string;
}

export function fetchFamilyOverview(): Promise<FamilyOverviewResponse> {
  return apiRequest<FamilyOverviewResponse>('/api/family');
}

export function updateFamilyInfo(payload: {
  name?: string;
  timezone?: string;
}): Promise<{ family: FamilyInfo; today: string }> {
  return apiRequest('/api/family', {
    method: 'PATCH',
    body: payload,
    suppressUnauthorizedHandler: true,
  });
}

export function fetchActiveInvites(): Promise<{ items: ActiveInviteItem[] }> {
  return apiRequest('/api/family/invites');
}

export function createInviteLink(): Promise<{
  id: string;
  token: string;
  expiresAt: string;
  createdAt: string;
}> {
  return apiRequest('/api/family/invites', {
    method: 'POST',
  });
}

export function revokeInviteLink(inviteId: string): Promise<{ ok: boolean }> {
  return apiRequest(`/api/family/invites/${encodeURIComponent(inviteId)}`, {
    method: 'DELETE',
  });
}

export function createResetPasswordLink(memberId: string): Promise<{
  id: string;
  targetUserId: string;
  token: string;
  expiresAt: string;
  createdAt: string;
}> {
  return apiRequest(
    `/api/family/members/${encodeURIComponent(memberId)}/reset-password-link`,
    {
      method: 'POST',
    },
  );
}

export function updateMemberRole(
  memberId: string,
  role: MemberRole,
): Promise<{ member: FamilyMember }> {
  return apiRequest(`/api/family/members/${encodeURIComponent(memberId)}/role`, {
    method: 'PATCH',
    body: { role },
  });
}

export function removeFamilyMember(memberId: string): Promise<{ member: FamilyMember }> {
  return apiRequest(`/api/family/members/${encodeURIComponent(memberId)}`, {
    method: 'DELETE',
  });
}
