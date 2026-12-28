import type { FastifyPluginAsync } from 'fastify';
import {
  bookVirtualOpening, createDeposit, depositDetail, depositToSavings, savingsToDeposit, depositReport, dueCount, enterDepositStand, linkBooking, previewSplit,
  interestCandidates, interestChoice, removeDeposit, savingsDetail, searchLinkCandidates, setInterestMark, shareBooking, splitDeposit, unlinkBooking, updateDeposit,
  type BookingShare, type BookRegistry, type DepositRole, type InterestMark, type DepositTerms, type SplitInput, type VirtualOpeningInput,
} from '@mosaix/core';
import type { BookSessions } from '../sessions';
import { depositTermsSchema, errorResponses as errors, interestMarkSchema, splitInputSchema } from '../schemas';

export interface DepositRoutesOptions {
  registry: BookRegistry;
  sessions: BookSessions;
  /** Uhr für „heute“; in Tests einspeisbar. */
  now?: () => number;
}

const MONTH = { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$' } as const;
const ISO_DATE = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } as const;
const ROLES = ['open', 'interest', 'repayment'] as const;
const idSchema = { type: 'integer' } as const;
const shareBody = { type: 'object', required: ['shares'], additionalProperties: false, properties: { shares: { type: 'array', items: { $ref: 'BookingShare#' } } } } as const;
/** Aufteilen mit optionalen Anteilen je Buchung (Buchungs-Id als Schlüssel); fehlt sie, gilt der Vorschlag. */
const splitBody = {
  ...splitInputSchema,
  properties: {
    ...splitInputSchema.properties,
    shares: { type: 'object', additionalProperties: { type: 'array', items: { type: 'integer' } } },
  },
} as const;

const bookParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string' } },
} as const;

const depositParams = {
  type: 'object',
  required: ['id', 'depositId'],
  properties: { id: { type: 'string' }, depositId: idSchema },
} as const;

const depositMonthParams = {
  type: 'object',
  required: ['id', 'depositId', 'month'],
  properties: { id: { type: 'string' }, depositId: idSchema, month: MONTH },
} as const;

const bookingParams = {
  type: 'object',
  required: ['id', 'transactionId'],
  properties: { id: { type: 'string' }, transactionId: idSchema },
} as const;

const linkParams = {
  type: 'object',
  required: ['id', 'depositId', 'transactionId'],
  properties: { id: { type: 'string' }, depositId: idSchema, transactionId: idSchema },
} as const;

const savingsParams = {
  type: 'object',
  required: ['id', 'bankAccountId'],
  properties: { id: { type: 'string' }, bankAccountId: idSchema },
} as const;

const monthQuery = {
  type: 'object',
  required: ['month'],
  additionalProperties: false,
  properties: { month: MONTH },
} as const;

const transactionParams = {
  type: 'object',
  required: ['id', 'transactionId'],
  properties: { id: { type: 'string' }, transactionId: idSchema },
} as const;

const markBody = { type: 'object', required: ['mark'], additionalProperties: false, properties: { mark: interestMarkSchema } } as const;

const candidatesQuery = {
  type: 'object',
  additionalProperties: false,
  properties: { q: { type: 'string', maxLength: 200 } },
} as const;

const createBody = {
  type: 'object',
  required: ['name', 'terms'],
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 60 },
    terms: depositTermsSchema,
  },
} as const;

const updateBody = {
  type: 'object',
  required: ['name', 'terms', 'closedOn'],
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 60 },
    terms: { anyOf: [depositTermsSchema, { type: 'null' }] },
    closedOn: { anyOf: [ISO_DATE, { type: 'null' }] },
  },
} as const;

const standBody = {
  type: 'object',
  required: ['input'],
  additionalProperties: false,
  properties: { input: { type: 'string', maxLength: 200 } },
} as const;

const linkBody = {
  type: 'object',
  required: ['role'],
  additionalProperties: false,
  properties: { role: { type: 'string', enum: ROLES } },
} as const;

const virtualBody = {
  type: 'object',
  required: ['date', 'amount', 'accountId', 'text', 'incomeCategoryId', 'investCategoryId'],
  additionalProperties: false,
  properties: {
    date: ISO_DATE,
    amount: { type: 'string', maxLength: 200 },
    accountId: idSchema,
    text: { type: 'string', maxLength: 500 },
    incomeCategoryId: idSchema,
    investCategoryId: idSchema,
  },
} as const;

type BookParams = { Params: { id: string } };
type DepositParams = { Params: { id: string; depositId: number } };

/** Lokales Datum (YYYY-MM-DD) eines Zeitpunkts, nicht UTC. */
const localDate = (ms: number): string => {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export const depositRoutes: FastifyPluginAsync<DepositRoutesOptions> = async (app, opts) => {
  const { registry, sessions } = opts;
  const now = opts.now ?? Date.now;

  // Buch-Zugriff: wirft BookNotOpenError (409), wenn das Buch nicht offen ist.
  const db = (id: string) => registry.get(id).db;
  const today = () => localDate(now());
  const withHistory = (id: string) => {
    const history = sessions.history(id);
    return { canUndo: history.canUndo, canRedo: history.canRedo };
  };

  app.get<BookParams & { Querystring: { month: string } }>(
    '/api/books/:id/deposits',
    {
      schema: {
        params: bookParams,
        querystring: monthQuery,
        operationId: 'getDepositReport',
        summary: 'Liefert die Auswertung eines Monats: Tagesgeld, Festgeld, Stände und Zinsen.',
        tags: ['deposits'],
        response: {
          200: { description: 'Die Festgeld-Auswertung', $ref: 'DepositReport#' },
          ...errors(400, 401, 403, 409),
        },
      },
    },
    async (request) => depositReport(db(request.params.id), request.query.month, today()),
  );

  app.get<BookParams>(
    '/api/books/:id/deposits/due',
    {
      schema: {
        params: bookParams,
        operationId: 'getDueDeposits',
        summary: 'Zählt die fälligen Festgelder ohne Rückzahlung.',
        tags: ['deposits'],
        response: {
          200: { description: 'Die Anzahl', $ref: 'DepositDue#' },
          ...errors(401, 403, 409),
        },
      },
    },
    async (request) => ({ count: dueCount(db(request.params.id), today()) }),
  );

  app.get<BookParams & { Querystring: { q?: string } }>(
    '/api/books/:id/deposits/candidates',
    {
      schema: {
        params: bookParams,
        querystring: candidatesQuery,
        operationId: 'searchDepositBookings',
        summary: 'Sucht unverknüpfte Buchungen nach Text, Notiz oder Betrag. Korrekturen fehlen.',
        tags: ['deposits'],
        response: {
          200: { description: 'Die Treffer, neueste zuerst', type: 'array', items: { $ref: 'LinkCandidate#' } },
          ...errors(400, 401, 403, 409),
        },
      },
    },
    async (request) => searchLinkCandidates(db(request.params.id), request.query.q ?? ''),
  );

  app.get<DepositParams & { Querystring: { month: string } }>(
    '/api/books/:id/deposits/:depositId',
    {
      schema: {
        params: depositParams,
        querystring: monthQuery,
        operationId: 'getDeposit',
        summary: 'Liefert ein Festgeld mit Stand, Buchungen und Vorschlägen für einen Monat.',
        tags: ['deposits'],
        response: {
          200: { description: 'Die Einzelheiten des Festgelds', $ref: 'DepositDetail#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => depositDetail(db(request.params.id), request.params.depositId, request.query.month, today()),
  );

  app.post<BookParams & { Body: { name: string; terms: DepositTerms } }>(
    '/api/books/:id/deposits',
    {
      schema: {
        params: bookParams,
        body: createBody,
        operationId: 'createDeposit',
        summary: 'Legt ein Festgeld mit Vertragsdaten an.',
        tags: ['deposits'],
        response: {
          201: { description: 'Das angelegte Festgeld', $ref: 'DepositCreated#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const depositId = createDeposit(db(id), sessions.history(id), request.body);
      return reply.status(201).send({ id: depositId, ...withHistory(id) });
    },
  );

  app.put<DepositParams & { Body: { name: string; terms: DepositTerms | null; closedOn: string | null } }>(
    '/api/books/:id/deposits/:depositId',
    {
      schema: {
        params: depositParams,
        body: updateBody,
        operationId: 'updateDeposit',
        summary: 'Ändert Name, Vertragsdaten oder Schlusstag eines Festgelds.',
        tags: ['deposits'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, depositId } = request.params;
      updateDeposit(db(id), sessions.history(id), depositId, request.body);
      return withHistory(id);
    },
  );

  app.delete<DepositParams>(
    '/api/books/:id/deposits/:depositId',
    {
      schema: {
        params: depositParams,
        operationId: 'deleteDeposit',
        summary: 'Löscht ein Festgeld samt Ständen und Verknüpfungen. Die Buchungen bleiben.',
        tags: ['deposits'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, depositId } = request.params;
      removeDeposit(db(id), sessions.history(id), depositId);
      return withHistory(id);
    },
  );

  app.put<{ Params: { id: string; depositId: number; month: string }; Body: { input: string } }>(
    '/api/books/:id/deposits/:depositId/stands/:month',
    {
      schema: {
        params: depositMonthParams,
        body: standBody,
        operationId: 'setDepositStand',
        summary: 'Setzt den Stand eines Festgelds im Monat. Ein leerer Betrag nimmt den Stand weg.',
        tags: ['deposits'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, depositId, month } = request.params;
      enterDepositStand(db(id), sessions.history(id), depositId, month, request.body.input);
      return withHistory(id);
    },
  );

  app.put<{ Params: { id: string; depositId: number; transactionId: number }; Body: { role: DepositRole } }>(
    '/api/books/:id/deposits/:depositId/links/:transactionId',
    {
      schema: {
        params: linkParams,
        body: linkBody,
        operationId: 'linkDepositBooking',
        summary: 'Verknüpft eine Buchung mit einem Festgeld.',
        tags: ['deposits'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, depositId, transactionId } = request.params;
      linkBooking(db(id), sessions.history(id), depositId, transactionId, request.body.role);
      return withHistory(id);
    },
  );

  app.post<DepositParams & { Body: VirtualOpeningInput }>(
    '/api/books/:id/deposits/:depositId/virtual-opening',
    {
      schema: {
        params: depositParams,
        body: virtualBody,
        operationId: 'bookVirtualDepositOpening',
        summary: 'Bucht eine Anlage, die nie auf einem Konto ankommt: Einnahme und Anlage, verknüpft mit dem Festgeld.',
        tags: ['deposits'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, depositId } = request.params;
      bookVirtualOpening(db(id), sessions.history(id), depositId, request.body);
      return withHistory(id);
    },
  );

  app.post<DepositParams & { Body: { month: string } }>(
    '/api/books/:id/deposits/:depositId/to-savings',
    {
      schema: {
        params: depositParams,
        body: monthQuery,
        operationId: 'convertDepositToSavings',
        summary: 'Wandelt ein Festgeld ohne Laufzeit in ein Tagesgeldkonto um. Die Id ist die des Bankkontos.',
        tags: ['deposits'],
        response: {
          200: { description: 'Das neue Tagesgeldkonto', $ref: 'DepositCreated#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, depositId } = request.params;
      const bankAccountId = depositToSavings(db(id), sessions.history(id), depositId, request.body.month);
      return { id: bankAccountId, ...withHistory(id) };
    },
  );

  app.post<DepositParams & { Body: SplitInput }>(
    '/api/books/:id/deposits/:depositId/split/preview',
    {
      schema: {
        params: depositParams,
        body: splitInputSchema,
        operationId: 'previewDepositSplit',
        summary: 'Zeigt, wie sich ein Festgeld aufteilen ließe: Stände, Abweichungen und Vorschläge je Buchung. Schreibt nichts.',
        tags: ['deposits'],
        response: {
          200: { description: 'Die Vorschau', $ref: 'SplitPreview#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => previewSplit(db(request.params.id), request.params.depositId, request.body),
  );

  app.post<DepositParams & { Body: SplitInput & { shares?: Record<string, number[]> } }>(
    '/api/books/:id/deposits/:depositId/split',
    {
      schema: {
        params: depositParams,
        body: splitBody,
        operationId: 'splitDeposit',
        summary: 'Teilt ein Festgeld in mehrere Festgelder, optional mit dem Rest. Ein Undo-Schritt.',
        tags: ['deposits'],
        response: {
          200: { description: 'Die Ids der Teile, zuletzt die des Rests', $ref: 'DepositSplit#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, depositId } = request.params;
      const ids = splitDeposit(db(id), sessions.history(id), depositId, request.body);
      return { ids, ...withHistory(id) };
    },
  );

  app.put<{ Params: { id: string; transactionId: number }; Body: { shares: BookingShare[] } }>(
    '/api/books/:id/deposits/bookings/:transactionId/shares',
    {
      schema: {
        params: bookingParams,
        body: shareBody,
        operationId: 'shareDepositBooking',
        summary: 'Verteilt eine Buchung auf mehrere Festgelder. Eine leere Liste löst alle Anteile.',
        tags: ['deposits'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, transactionId } = request.params;
      shareBooking(db(id), sessions.history(id), transactionId, request.body.shares);
      return withHistory(id);
    },
  );

  app.post<{ Params: { id: string; bankAccountId: number } }>(
    '/api/books/:id/savings/:bankAccountId/to-deposit',
    {
      schema: {
        params: savingsParams,
        operationId: 'convertSavingsToDeposit',
        summary: 'Wandelt ein Tagesgeldkonto ohne Kontoauszüge in ein Festgeld ohne Laufzeit um.',
        tags: ['deposits'],
        response: {
          200: { description: 'Das neue Festgeld', $ref: 'DepositCreated#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, bankAccountId } = request.params;
      const depositId = savingsToDeposit(db(id), sessions.history(id), bankAccountId);
      return { id: depositId, ...withHistory(id) };
    },
  );

  app.delete<{ Params: { id: string; depositId: number; transactionId: number } }>(
    '/api/books/:id/deposits/:depositId/links/:transactionId',
    {
      schema: {
        params: linkParams,
        operationId: 'unlinkDepositBooking',
        summary: 'Löst eine Buchung von einem Festgeld. Die Buchung selbst bleibt.',
        tags: ['deposits'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, depositId, transactionId } = request.params;
      unlinkBooking(db(id), sessions.history(id), depositId, transactionId);
      return withHistory(id);
    },
  );

  app.get<{ Params: { id: string; bankAccountId: number }; Querystring: { month: string } }>(
    '/api/books/:id/savings/:bankAccountId',
    {
      schema: {
        params: savingsParams,
        querystring: monthQuery,
        operationId: 'getSavingsDetail',
        summary: 'Liefert ein Tagesgeldkonto mit Stand und Zinsen von Januar bis zum Monat.',
        tags: ['deposits'],
        response: {
          200: { description: 'Die Einzelheiten des Tagesgeldkontos', $ref: 'SavingsDetail#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => savingsDetail(db(request.params.id), request.params.bankAccountId, request.query.month),
  );

  app.get<{ Params: { id: string; bankAccountId: number }; Querystring: { q?: string } }>(
    '/api/books/:id/savings/:bankAccountId/candidates',
    {
      schema: {
        params: savingsParams,
        querystring: candidatesQuery,
        operationId: 'listInterestCandidates',
        summary: 'Sucht Buchungen, die sich als Zins des Kontos zuordnen lassen.',
        tags: ['deposits'],
        response: {
          200: { description: 'Die Buchungen, neueste zuerst', type: 'array', items: { $ref: 'InterestBooking#' } },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => interestCandidates(db(request.params.id), request.params.bankAccountId, request.query.q ?? ''),
  );

  app.get<{ Params: { id: string; transactionId: number } }>(
    '/api/books/:id/transactions/:transactionId/interest',
    {
      schema: {
        params: transactionParams,
        operationId: 'getInterestChoice',
        summary: 'Liefert, als wessen Zins sich eine Buchung zuordnen lässt und was gewählt ist.',
        tags: ['deposits'],
        response: {
          200: { description: 'Die Auswahl', $ref: 'InterestChoice#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => interestChoice(db(request.params.id), request.params.transactionId),
  );

  app.put<{ Params: { id: string; transactionId: number }; Body: { mark: InterestMark } }>(
    '/api/books/:id/transactions/:transactionId/interest',
    {
      schema: {
        params: transactionParams,
        body: markBody,
        operationId: 'setInterestMark',
        summary: 'Ordnet eine Buchung als Zins eines Kontos zu, schließt sie aus oder stellt die Automatik her.',
        tags: ['deposits'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, transactionId } = request.params;
      setInterestMark(sessions.history(id), transactionId, request.body.mark);
      return withHistory(id);
    },
  );
};
