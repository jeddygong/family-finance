import { apiRequest } from './client';
import type { Locale } from '../i18n';

export function csvExportUrl(locale: Locale): string {
  const url = '/api/transactions/export.csv';
  return locale === 'en' ? url + '?locale=en' : url;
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
