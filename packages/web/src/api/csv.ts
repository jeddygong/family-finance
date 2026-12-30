import { apiRequest } from './client';
import type { Locale } from '../i18n';

export function csvExportUrl(locale: Locale, memberId?: string): string {
  const query = new URLSearchParams();
  if (locale === 'en') query.set('locale', locale);
  if (memberId) query.set('memberId', memberId);
  return '/api/transactions/export.csv' + (query.size ? '?' + query.toString() : '');
}

export const MAX_CSV_UPLOAD_BYTES = 5 * 1024 * 1024;

export interface CsvImportResult {
  importedCount: number;
  skippedDuplicateCount: number;
}

export function importCsvFile(file: File): Promise<CsvImportResult> {
  const formData = new FormData();
  formData.append('file', file);
  return apiRequest<CsvImportResult>('/api/transactions/import/csv', {
    method: 'POST',
    body: formData,
    suppressUnauthorizedHandler: true,
  });
}

export function importCsvText(csv: string): Promise<CsvImportResult> {
  return apiRequest<CsvImportResult>('/api/transactions/import/csv', {
    method: 'POST',
    body: { csv },
    suppressUnauthorizedHandler: true,
  });
}
