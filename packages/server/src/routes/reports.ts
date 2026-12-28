import type { FastifyPluginAsync } from 'fastify';
import { flowReport, monthsWithData, overviewReport, trendReport, wealthReport, type BookRegistry } from '@mosaix/core';
import { localDate } from '../localDate';
import { errorResponses as errors } from '../schemas';

export interface ReportRoutesOptions {
  registry: BookRegistry;
  /** Uhr für „heute“; in Tests einspeisbar. */
  now?: () => number;
}

const MONTH = { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$' } as const;
const idSchema = { type: 'integer' } as const;

const bookParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string' } },
} as const;

const overviewQuery = {
  type: 'object',
  required: ['month'],
  additionalProperties: false,
  properties: { month: MONTH },
} as const;

const trendQuery = {
  type: 'object',
  required: ['from', 'to'],
  additionalProperties: false,
  properties: {
    from: MONTH,
    to: MONTH,
    accountId: idSchema,
    categoryId: idSchema,
  },
} as const;

const flowQuery = {
  type: 'object',
  required: ['from', 'to'],
  additionalProperties: false,
  properties: { from: MONTH, to: MONTH },
} as const;

type BookParams = { Params: { id: string } };

export const reportRoutes: FastifyPluginAsync<ReportRoutesOptions> = async (app, opts) => {
  const { registry } = opts;
  const now = opts.now ?? Date.now;

  // Buch-Zugriff: wirft BookNotOpenError (409), wenn das Buch nicht offen ist.
  const db = (id: string) => registry.get(id).db;

  app.get<BookParams>(
    '/api/books/:id/reports/months',
    {
      schema: {
        params: bookParams,
        operationId: 'getDataMonths',
        summary: 'Liefert alle Monate, in denen Buchungen liegen.',
        tags: ['reports'],
        response: {
          200: { description: 'Die Monate mit Buchungen', $ref: 'DataMonths#' },
          ...errors(400, 401, 403, 409),
        },
      },
    },
    async (request) => ({ months: monthsWithData(db(request.params.id)) }),
  );

  app.get<BookParams & { Querystring: { month: string } }>(
    '/api/books/:id/reports/overview',
    {
      schema: {
        params: bookParams,
        querystring: overviewQuery,
        operationId: 'getOverviewReport',
        summary: 'Liefert Summen, Vergleich zum Vormonat, Verlauf der letzten zwölf Monate und Ausgabenaufteilung eines Monats.',
        tags: ['reports'],
        response: {
          200: { description: 'Der Monatsbericht', $ref: 'OverviewReport#' },
          ...errors(400, 401, 403, 409),
        },
      },
    },
    async (request) => overviewReport(db(request.params.id), request.query.month),
  );

  app.get<BookParams & { Querystring: { from: string; to: string; accountId?: number; categoryId?: number } }>(
    '/api/books/:id/reports/trend',
    {
      schema: {
        params: bookParams,
        querystring: trendQuery,
        operationId: 'getTrendReport',
        summary: 'Liefert je Monat eines Bereichs Summen, Sparquote und kumulierte Ersparnis, optional gefiltert nach Konto oder Kategorie.',
        tags: ['reports'],
        response: {
          200: { description: 'Der Verlauf', $ref: 'TrendReport#' },
          ...errors(400, 401, 403, 409),
        },
      },
    },
    async (request) => {
      const { from, to, accountId, categoryId } = request.query;
      return trendReport(db(request.params.id), { from, to }, { accountId, categoryId });
    },
  );

  app.get<BookParams & { Querystring: { from: string; to: string } }>(
    '/api/books/:id/reports/flow',
    {
      schema: {
        params: bookParams,
        querystring: flowQuery,
        operationId: 'getCashFlowReport',
        summary: 'Liefert den Geldfluss eines Bereichs: Quellen, Ausgabengruppen, Investitionen und Rest.',
        tags: ['reports'],
        response: {
          200: { description: 'Der Geldfluss', $ref: 'CashFlow#' },
          ...errors(400, 401, 403, 409),
        },
      },
    },
    async (request) => flowReport(db(request.params.id), { from: request.query.from, to: request.query.to }),
  );

  app.get<BookParams & { Querystring: { from: string; to: string } }>(
    '/api/books/:id/reports/wealth',
    {
      schema: {
        params: bookParams,
        querystring: flowQuery,
        operationId: 'getWealthReport',
        summary: 'Liefert das Vermögen je Monat eines Bereichs: Bargeld, Sparen und Festgeld, dazu die Veränderung zum letzten Monat.',
        tags: ['reports'],
        response: {
          200: { description: 'Der Vermögensbericht', $ref: 'WealthReport#' },
          ...errors(400, 401, 403, 409),
        },
      },
    },
    async (request) => wealthReport(db(request.params.id), { from: request.query.from, to: request.query.to }, localDate(now())),
  );
};
