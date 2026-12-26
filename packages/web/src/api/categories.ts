import type { CategoryRecord, TransactionType } from '@family-finance/shared';
import { apiRequest } from './client';

export interface CategoryItem extends CategoryRecord {
  isUsed: boolean;
}

export function fetchCategories(): Promise<{ items: CategoryItem[] }> {
  return apiRequest('/api/categories');
}

export function createCustomCategory(payload: {
  type: TransactionType;
  name: string;
}): Promise<{ category: CategoryItem }> {
  return apiRequest('/api/categories', {
    method: 'POST',
    body: payload,
    suppressUnauthorizedHandler: true,
  });
}

export function setCategoryDisabled(
  categoryId: string,
  disabled: boolean,
): Promise<{ category: CategoryItem }> {
  return apiRequest(`/api/categories/${encodeURIComponent(categoryId)}`, {
    method: 'PATCH',
    body: { disabled },
  });
}

export function deleteCustomCategory(categoryId: string): Promise<{ ok: boolean }> {
  return apiRequest(`/api/categories/${encodeURIComponent(categoryId)}`, {
    method: 'DELETE',
  });
}
