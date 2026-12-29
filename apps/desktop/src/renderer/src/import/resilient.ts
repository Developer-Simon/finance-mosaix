import { ApiError } from '../api/client';
import type { ImportsApi } from '../api/imports';

/**
 * Import-Aufrufe, die eine verlorene Sitzung überstehen: Kennt der Server sie nicht mehr (abgelaufen oder neu
 * gestartet), wird dieselbe Datei neu hochgeladen und der Aufruf wiederholt.
 */
export function resilientImports(api: ImportsApi, file: () => File | null): ImportsApi {
  const renewed = new Map<string, string>();
  async function call<T>(importId: string, run: (id: string) => Promise<T>): Promise<T> {
    try {
      return await run(renewed.get(importId) ?? importId);
    } catch (err) {
      const data = file();
      if (!(err instanceof ApiError) || err.code !== 'import_not_found' || data === null) throw err;
      const next = await api.upload(data);
      renewed.set(importId, next.importId);
      return run(next.importId);
    }
  }
  return {
    upload: (data, onProgress) => api.upload(data, onProgress),
    preview: (importId, body) => call(importId, (id) => api.preview(id, body)),
    portfolio: (importId, body) => call(importId, (id) => api.portfolio(id, body)),
    commit: (importId, body) => call(importId, (id) => api.commit(id, body)),
    discard: (importId) => api.discard(renewed.get(importId) ?? importId),
  };
}
