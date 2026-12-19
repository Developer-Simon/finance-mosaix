import type { FastifyPluginAsync } from 'fastify';
import type { BookRegistry } from '@mosaix/core';
import { exportSummary, exportYear, exportYears, type ExportLanguage } from '@mosaix/core/export';
import { errorResponses as errors } from '../schemas';

export interface ExportRoutesOptions {
  registry: BookRegistry;
}

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const bookParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string' } },
} as const;

const yearParams = {
  type: 'object',
  required: ['id', 'year'],
  properties: { id: { type: 'string' }, year: { type: 'integer', minimum: 1900, maximum: 9999 } },
} as const;

const exportQuery = {
  type: 'object',
  properties: {
    bookings: { type: 'boolean', default: true },
    lang: { type: 'string', enum: ['de', 'en'], default: 'de' },
  },
} as const;

type BookParams = { Params: { id: string } };
type YearParams = { Params: { id: string; year: number } };
type ExportQuery = { Querystring: { bookings: boolean; lang: ExportLanguage } };

export const exportRoutes: FastifyPluginAsync<ExportRoutesOptions> = async (app, opts) => {
  const { registry } = opts;

  const db = (id: string) => registry.get(id).db;

  app.get<BookParams>(
    '/api/books/:id/exports/years',
    {
      schema: {
        params: bookParams,
        operationId: 'listExportYears',
        summary: 'Jahre, für die eine Excel-Datei angeboten werden kann.',
        tags: ['exports'],
        response: {
          200: {
            description: 'Jahreszahlen aufsteigend sortiert',
            type: 'object',
            required: ['years'],
            additionalProperties: false,
            properties: { years: { type: 'array', items: { type: 'integer' } } },
          },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const today = new Date().toISOString().slice(0, 10);
      return { years: exportYears(db(request.params.id), today) };
    },
  );

  app.get<YearParams & ExportQuery>(
    '/api/books/:id/exports/:year/summary',
    {
      schema: {
        params: yearParams,
        querystring: exportQuery,
        operationId: 'previewExport',
        summary: 'Vorschau der Excel-Datei: Blätter, Buchungen und Hinweise, ohne Datei.',
        tags: ['exports'],
        response: {
          200: { description: 'Zusammenfassung des Exports', $ref: 'ExportSummary#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, year } = request.params;
      const { bookings, lang } = request.query;
      return exportSummary(db(id), { year, withBookings: bookings, language: lang });
    },
  );

  app.get<YearParams & ExportQuery>(
    '/api/books/:id/exports/:year/file',
    {
      schema: {
        params: yearParams,
        querystring: exportQuery,
        operationId: 'downloadExport',
        summary: 'Lädt die Haushaltsbuch-Arbeitsmappe eines Jahres als .xlsx herunter.',
        tags: ['exports'],
        response: {
          200: {
            description: 'Die Excel-Datei',
            content: { [XLSX_TYPE]: { schema: { type: 'string', format: 'binary' } } },
          },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request, reply) => {
      const { id, year } = request.params;
      const { bookings, lang } = request.query;
      const { fileName, data } = await exportYear(db(id), { year, withBookings: bookings, language: lang });
      return reply
        .header('content-type', XLSX_TYPE)
        .header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`)
        .send(Buffer.from(data));
    },
  );
};
