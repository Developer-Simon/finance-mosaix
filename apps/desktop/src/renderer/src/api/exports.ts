import type { ExportPreview, ExportSummary } from '@mosaix/core/export';
import type { BinaryRequest } from './client';
import type { Request } from './ledger';

export interface ExportsApi {
  years(): Promise<number[]>;
  summary(year: number, withBookings: boolean, lang: 'de' | 'en'): Promise<ExportSummary>;
  preview(year: number, withBookings: boolean, lang: 'de' | 'en'): Promise<ExportPreview>;
  file(year: number, withBookings: boolean, lang: 'de' | 'en'): Promise<Uint8Array>;
}

export function createExportsApi(request: Request, binary: BinaryRequest, bookId: string): ExportsApi {
  const base = `/api/books/${encodeURIComponent(bookId)}/exports`;
  const query = (withBookings: boolean, lang: 'de' | 'en') =>
    `bookings=${withBookings ? 'true' : 'false'}&lang=${lang}`;

  return {
    years: async () => {
      const res = await request<{ years: number[] }>('GET', `${base}/years`);
      return res.years;
    },
    summary: (year, withBookings, lang) =>
      request('GET', `${base}/${year}/summary?${query(withBookings, lang)}`),
    preview: (year, withBookings, lang) =>
      request('GET', `${base}/${year}/preview?${query(withBookings, lang)}`),
    file: (year, withBookings, lang) => binary(`${base}/${year}/file?${query(withBookings, lang)}`),
  };
}
