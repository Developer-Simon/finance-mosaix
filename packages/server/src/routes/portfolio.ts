import type { FastifyPluginAsync } from 'fastify';
import {
  createDepot,
  createTrade, enterPrice, fillInvest, mergeSecurities, missingPriceCount, portfolioOptions, portfolioReport, removeDepot, removeSecurity, removeTrade,
  searchTradeBookings, securityDetail, setTradeLink, suggestTradeBookings, updateDepot, updateSecurity, updateTrade,
  type BookRegistry, type TradeEntry, type TradeFields,
} from '@mosaix/core';
import type { BookSessions } from '../sessions';
import { localDate } from '../localDate';
import { errorResponses as errors } from '../schemas';

export interface PortfolioRoutesOptions {
  registry: BookRegistry;
  sessions: BookSessions;
  /** Uhr für „heute“; in Tests einspeisbar. */
  now?: () => number;
}

const MONTH = { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$' } as const;
const ISO_DATE = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } as const;
const idSchema = { type: 'integer' } as const;
const nullableId = { type: ['integer', 'null'] } as const;
const name = { type: 'string', minLength: 1, maxLength: 60 } as const;
const nullableText = { type: ['string', 'null'], maxLength: 200 } as const;
const TRADE_KINDS = ['open', 'buy', 'sell', 'dividend', 'split', 'transfer'] as const;

const bookParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string' } },
} as const;

const securityParams = {
  type: 'object',
  required: ['id', 'securityId'],
  properties: { id: { type: 'string' }, securityId: idSchema },
} as const;

const securityMonthParams = {
  type: 'object',
  required: ['id', 'securityId', 'month'],
  properties: { id: { type: 'string' }, securityId: idSchema, month: MONTH },
} as const;

const tradeParams = {
  type: 'object',
  required: ['id', 'tradeId'],
  properties: { id: { type: 'string' }, tradeId: idSchema },
} as const;

const depotParams = {
  type: 'object',
  required: ['id', 'depotId'],
  properties: { id: { type: 'string' }, depotId: idSchema },
} as const;

const monthQuery = {
  type: 'object',
  required: ['month'],
  additionalProperties: false,
  properties: { month: MONTH },
} as const;

const candidatesQuery = {
  type: 'object',
  additionalProperties: false,
  properties: { q: { type: 'string', maxLength: 200 }, linked: { type: 'string', enum: ['1'] } },
} as const;

const securityUpdateBody = {
  type: 'object',
  required: ['name', 'isin', 'symbol'],
  additionalProperties: false,
  properties: { name, isin: nullableText, symbol: nullableText },
} as const;

const mergeBody = {
  type: 'object',
  required: ['intoId'],
  additionalProperties: false,
  properties: { intoId: idSchema },
} as const;

const investBody = {
  type: 'object',
  required: ['amounts'],
  additionalProperties: false,
  properties: {
    amounts: {
      type: 'array',
      items: {
        type: 'object',
        required: ['tradeId', 'amountCents'],
        additionalProperties: false,
        properties: { tradeId: idSchema, amountCents: { type: 'integer' } },
      },
    },
  },
} as const;

const priceBody = {
  type: 'object',
  required: ['input'],
  additionalProperties: false,
  properties: { input: { type: 'string', maxLength: 200 } },
} as const;

/** Depot: vorhandenes per Id, neues per Name, oder keins. */
const depotRef = {
  anyOf: [
    { type: 'object', required: ['id'], additionalProperties: false, properties: { id: idSchema } },
    {
      type: 'object',
      required: ['create'],
      additionalProperties: false,
      properties: { create: { type: 'object', required: ['name'], additionalProperties: false, properties: { name } } },
    },
    { type: 'null' },
  ],
} as const;

/** Wertpapier: vorhandenes per Id oder neues mit Name, ISIN und Kürzel. */
const securityRef = {
  anyOf: [
    { type: 'object', required: ['id'], additionalProperties: false, properties: { id: idSchema } },
    {
      type: 'object',
      required: ['create'],
      additionalProperties: false,
      properties: {
        create: {
          type: 'object',
          required: ['name', 'isin', 'symbol'],
          additionalProperties: false,
          properties: { name, isin: nullableText, symbol: nullableText },
        },
      },
    },
  ],
} as const;

/** Zieldepot eines Übertrags: vorhandenes oder neues wie bei depot, null für ein fremdes Depot. Fehlt das Feld, bleibt das bisherige. */
const tradeFieldProperties = {
  depot: depotRef,
  toDepot: depotRef,
  date: ISO_DATE,
  quantity: idSchema,
  amountCents: nullableId,
  feeCents: idSchema,
  priceMicro: nullableId,
  split: {
    anyOf: [
      { type: 'object', required: ['new', 'old'], additionalProperties: false, properties: { new: idSchema, old: idSchema } },
      { type: 'null' },
    ],
  },
} as const;
// toDepot ist optional: bei allen Arten außer dem Übertrag fehlt es.
const tradeFieldNames = Object.keys(tradeFieldProperties).filter((key) => key !== 'toDepot');

const tradeFieldsBody = {
  type: 'object',
  required: tradeFieldNames,
  additionalProperties: false,
  properties: tradeFieldProperties,
} as const;

const tradeEntryBody = {
  type: 'object',
  required: ['kind', 'security', ...tradeFieldNames],
  additionalProperties: false,
  properties: {
    kind: { type: 'string', enum: TRADE_KINDS },
    security: securityRef,
    ...tradeFieldProperties,
  },
} as const;

const linkBody = {
  type: 'object',
  required: ['transactionId'],
  additionalProperties: false,
  properties: { transactionId: nullableId, align: { type: 'boolean' } },
} as const;

const depotBankAccount = { anyOf: [{ type: 'null' }, { type: 'integer', minimum: 1 }] } as const;

const depotBody = {
  type: 'object',
  minProperties: 1,
  additionalProperties: false,
  properties: { name, bankAccountId: depotBankAccount, archived: { type: 'boolean' } },
} as const;

const depotCreateBody = {
  type: 'object',
  required: ['name'],
  additionalProperties: false,
  properties: { name, bankAccountId: depotBankAccount },
} as const;

type BookParams = { Params: { id: string } };
type SecurityParams = { Params: { id: string; securityId: number } };
type TradeParams = { Params: { id: string; tradeId: number } };

export const portfolioRoutes: FastifyPluginAsync<PortfolioRoutesOptions> = async (app, opts) => {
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
    '/api/books/:id/portfolio',
    {
      schema: {
        params: bookParams,
        querystring: monthQuery,
        operationId: 'getPortfolioReport',
        summary: 'Liefert den Depot-Bericht: alle Monate bis zum laufenden Monat, Positionen für den gewählten Monat.',
        tags: ['portfolio'],
        response: {
          200: { description: 'Der Depot-Bericht mit heutigem Datum', $ref: 'PortfolioReport#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const day = today();
      return { ...portfolioReport(db(request.params.id), { month: request.query.month, through: day.slice(0, 7) }), today: day };
    },
  );

  app.get<BookParams>(
    '/api/books/:id/portfolio/missing',
    {
      schema: {
        params: bookParams,
        operationId: 'getMissingPrices',
        summary: 'Zählt die Positionen mit Bestand ohne Kurs im laufenden Monat.',
        tags: ['portfolio'],
        response: {
          200: {
            description: 'Die Anzahl',
            type: 'object',
            required: ['count'],
            additionalProperties: false,
            properties: { count: { type: 'integer' } },
          },
          ...errors(401, 403, 409),
        },
      },
    },
    async (request) => ({ count: missingPriceCount(db(request.params.id), today().slice(0, 7)) }),
  );

  app.get<BookParams>(
    '/api/books/:id/portfolio/options',
    {
      schema: {
        params: bookParams,
        operationId: 'getPortfolioOptions',
        summary: 'Liefert die Wertpapiere und Depots für die Formulare.',
        tags: ['portfolio'],
        response: {
          200: { description: 'Die Auswahl', $ref: 'PortfolioOptions#' },
          ...errors(401, 403, 409),
        },
      },
    },
    async (request) => portfolioOptions(db(request.params.id)),
  );

  app.get<SecurityParams & { Querystring: { month: string } }>(
    '/api/books/:id/portfolio/securities/:securityId',
    {
      schema: {
        params: securityParams,
        querystring: monthQuery,
        operationId: 'getSecurity',
        summary: 'Liefert ein Wertpapier mit Stand, Vorgängen, Kursen und Dividenden für einen Monat.',
        tags: ['portfolio'],
        response: {
          200: { description: 'Die Einzelheiten des Wertpapiers', $ref: 'SecurityDetail#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => securityDetail(db(request.params.id), request.params.securityId, request.query.month),
  );

  app.put<SecurityParams & { Body: { name: string; isin: string | null; symbol: string | null } }>(
    '/api/books/:id/portfolio/securities/:securityId',
    {
      schema: {
        params: securityParams,
        body: securityUpdateBody,
        operationId: 'updateSecurity',
        summary: 'Ändert Name, ISIN und Kürzel eines Wertpapiers.',
        tags: ['portfolio'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, securityId } = request.params;
      updateSecurity(db(id), sessions.history(id), securityId, request.body);
      return withHistory(id);
    },
  );

  app.delete<SecurityParams>(
    '/api/books/:id/portfolio/securities/:securityId',
    {
      schema: {
        params: securityParams,
        operationId: 'deleteSecurity',
        summary: 'Löscht ein Wertpapier samt Vorgängen und Kursen. Buchungen bleiben.',
        tags: ['portfolio'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, securityId } = request.params;
      removeSecurity(db(id), sessions.history(id), securityId);
      return withHistory(id);
    },
  );

  app.post<SecurityParams & { Body: { intoId: number } }>(
    '/api/books/:id/portfolio/securities/:securityId/merge',
    {
      schema: {
        params: securityParams,
        body: mergeBody,
        operationId: 'mergeSecurity',
        summary: 'Führt ein Wertpapier in ein anderes zusammen. Ein Undo-Schritt.',
        tags: ['portfolio'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, securityId } = request.params;
      mergeSecurities(db(id), sessions.history(id), securityId, request.body.intoId);
      return withHistory(id);
    },
  );

  app.put<SecurityParams & { Body: { amounts: { tradeId: number; amountCents: number }[] } }>(
    '/api/books/:id/portfolio/securities/:securityId/invest',
    {
      schema: {
        params: securityParams,
        body: investBody,
        operationId: 'fillInvest',
        summary: 'Trägt das Invest der Anfangsbestände eines Wertpapiers nach.',
        tags: ['portfolio'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, securityId } = request.params;
      fillInvest(db(id), sessions.history(id), securityId, request.body.amounts);
      return withHistory(id);
    },
  );

  app.put<{ Params: { id: string; securityId: number; month: string }; Body: { input: string } }>(
    '/api/books/:id/portfolio/securities/:securityId/prices/:month',
    {
      schema: {
        params: securityMonthParams,
        body: priceBody,
        operationId: 'setSecurityPrice',
        summary: 'Setzt den Kurs eines Wertpapiers im Monat. Ein leerer Betrag nimmt den Kurs weg.',
        tags: ['portfolio'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, securityId, month } = request.params;
      enterPrice(db(id), sessions.history(id), securityId, month, request.body.input, today());
      return withHistory(id);
    },
  );

  app.post<BookParams & { Body: TradeEntry }>(
    '/api/books/:id/portfolio/trades',
    {
      schema: {
        params: bookParams,
        body: tradeEntryBody,
        operationId: 'createTrade',
        summary: 'Legt einen Vorgang an, optional mit neuem Wertpapier und neuem Depot. Ein Undo-Schritt.',
        tags: ['portfolio'],
        response: {
          201: { description: 'Der angelegte Vorgang mit Wertpapier', $ref: 'TradeCreated#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const created = createTrade(db(id), sessions.history(id), request.body, today());
      return reply.status(201).send({ ...created, ...withHistory(id) });
    },
  );

  app.put<TradeParams & { Body: TradeFields }>(
    '/api/books/:id/portfolio/trades/:tradeId',
    {
      schema: {
        params: tradeParams,
        body: tradeFieldsBody,
        operationId: 'updateTrade',
        summary: 'Ändert einen Vorgang. Wertpapier, Art, Quelle und Verknüpfung bleiben.',
        tags: ['portfolio'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, tradeId } = request.params;
      updateTrade(db(id), sessions.history(id), tradeId, request.body, today());
      return withHistory(id);
    },
  );

  app.delete<TradeParams>(
    '/api/books/:id/portfolio/trades/:tradeId',
    {
      schema: {
        params: tradeParams,
        operationId: 'deleteTrade',
        summary: 'Löscht einen Vorgang. Die Buchung bleibt.',
        tags: ['portfolio'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, tradeId } = request.params;
      removeTrade(db(id), sessions.history(id), tradeId);
      return withHistory(id);
    },
  );

  app.get<TradeParams & { Querystring: { q?: string; linked?: '1' } }>(
    '/api/books/:id/portfolio/trades/:tradeId/candidates',
    {
      schema: {
        params: tradeParams,
        querystring: candidatesQuery,
        operationId: 'searchTradeBookings',
        summary: 'Schlägt Buchungen für einen Vorgang vor. Mit Suchtext: Suche nach Text, Notiz oder Betrag.',
        tags: ['portfolio'],
        response: {
          200: { description: 'Die Buchungen, neueste zuerst', type: 'array', items: { $ref: 'TradeLinkCandidate#' } },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => (request.query.q === undefined
      ? suggestTradeBookings(db(request.params.id), request.params.tradeId)
      : searchTradeBookings(db(request.params.id), request.query.q, request.query.linked === '1')),
  );

  app.put<TradeParams & { Body: { transactionId: number | null; align?: boolean } }>(
    '/api/books/:id/portfolio/trades/:tradeId/link',
    {
      schema: {
        params: tradeParams,
        body: linkBody,
        operationId: 'linkTrade',
        summary: 'Verknüpft einen Vorgang mit einer Buchung, mit align samt Betrag und Datum. Null löst die Verknüpfung.',
        tags: ['portfolio'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, tradeId } = request.params;
      setTradeLink(db(id), sessions.history(id), tradeId, request.body.transactionId, request.body.align);
      return withHistory(id);
    },
  );

  app.post<{ Params: { id: string }; Body: { name: string; bankAccountId?: number | null } }>(
    '/api/books/:id/portfolio/depots',
    {
      schema: {
        params: bookParams,
        body: depotCreateBody,
        operationId: 'createDepot',
        summary: 'Legt ein leeres Depot an.',
        tags: ['portfolio'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id } = request.params;
      createDepot(db(id), sessions.history(id), { name: request.body.name, bankAccountId: request.body.bankAccountId ?? null });
      return withHistory(id);
    },
  );

  app.put<{ Params: { id: string; depotId: number }; Body: { name?: string; bankAccountId?: number | null; archived?: boolean } }>(
    '/api/books/:id/portfolio/depots/:depotId',
    {
      schema: {
        params: depotParams,
        body: depotBody,
        operationId: 'updateDepot',
        summary: 'Ändert Name, Verrechnungskonto oder Archivstand eines Depots.',
        tags: ['portfolio'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, depotId } = request.params;
      updateDepot(db(id), sessions.history(id), depotId, request.body);
      return withHistory(id);
    },
  );

  app.delete<{ Params: { id: string; depotId: number } }>(
    '/api/books/:id/portfolio/depots/:depotId',
    {
      schema: {
        params: depotParams,
        operationId: 'deleteDepot',
        summary: 'Löscht ein Depot, das kein Vorgang benutzt.',
        tags: ['portfolio'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, depotId } = request.params;
      removeDepot(db(id), sessions.history(id), depotId);
      return withHistory(id);
    },
  );
};
