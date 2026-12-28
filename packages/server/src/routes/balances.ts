import type { FastifyPluginAsync } from 'fastify';
import {
  applyCorrection, applySplit, balanceReport, bankMergePreview, createBankAccount, decideStatementBalance, deleteBankAccount,
  listBankAccounts, mergeBankAccounts, orderBankAccounts, proposeSplit, setBalance, updateBankAccount, type BankAccountInput, type RateChange, type BookRegistry,
} from '@mosaix/core';
import type { BookSessions } from '../sessions';
import { errorResponses as errors, rateChangeSchema } from '../schemas';

export interface BalanceRoutesOptions {
  registry: BookRegistry;
  sessions: BookSessions;
}

const KINDS = ['giro', 'savings', 'broker_cash'] as const;
const MONTH = { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$' } as const;
const idSchema = { type: 'integer' } as const;

const bookParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string' } },
} as const;

const bankAccountParams = {
  type: 'object',
  required: ['id', 'bankAccountId'],
  properties: { id: { type: 'string' }, bankAccountId: idSchema },
} as const;

const monthParams = {
  type: 'object',
  required: ['id', 'month'],
  properties: { id: { type: 'string' }, month: MONTH },
} as const;

const balanceParams = {
  type: 'object',
  required: ['id', 'month', 'bankAccountId'],
  properties: { id: { type: 'string' }, month: MONTH, bankAccountId: idSchema },
} as const;

const mergeParams = {
  type: 'object',
  required: ['id', 'bankAccountId', 'targetId'],
  properties: { id: { type: 'string' }, bankAccountId: idSchema, targetId: idSchema },
} as const;

const statementBody = {
  type: 'object',
  required: ['take'],
  additionalProperties: false,
  properties: { take: { type: 'boolean' } },
} as const;

const mergeBody = {
  type: 'object',
  required: ['targetId'],
  additionalProperties: false,
  properties: { targetId: idSchema },
} as const;

const balanceQuery = {
  type: 'object',
  required: ['month'],
  additionalProperties: false,
  properties: { month: MONTH },
} as const;

const bankAccountCreateBody = {
  type: 'object',
  required: ['name'],
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 80 },
    iban: { type: ['string', 'null'] },
    institution: { type: ['string', 'null'] },
    kind: { type: 'string', enum: KINDS },
    accountId: { type: ['integer', 'null'] },
    rateMilli: { type: ['integer', 'null'], minimum: 0, maximum: 100000 },
  },
} as const;

const bankAccountPatchBody = {
  type: 'object',
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 80 },
    iban: { type: ['string', 'null'] },
    institution: { type: ['string', 'null'] },
    kind: { type: 'string', enum: KINDS },
    accountId: { type: ['integer', 'null'] },
    rateMilli: { type: ['integer', 'null'], minimum: 0, maximum: 100000 },
    rateChanges: { type: 'array', maxItems: 200, items: rateChangeSchema },
    sortOrder: { type: 'integer' },
    archived: { type: 'boolean' },
  },
} as const;

const orderBody = {
  type: 'object',
  required: ['ids'],
  additionalProperties: false,
  properties: { ids: { type: 'array', items: idSchema } },
} as const;

const balanceBody = {
  type: 'object',
  required: ['input'],
  additionalProperties: false,
  properties: { input: { type: 'string', maxLength: 200 } },
} as const;

const correctionBody = {
  type: 'object',
  required: ['accountId', 'text', 'categoryId'],
  additionalProperties: false,
  properties: {
    accountId: idSchema,
    text: { type: 'string' },
    categoryId: { type: ['integer', 'null'] },
  },
} as const;

type BookParams = { Params: { id: string } };

export const balanceRoutes: FastifyPluginAsync<BalanceRoutesOptions> = async (app, opts) => {
  const { registry, sessions } = opts;

  // Buch-Zugriff: wirft BookNotOpenError (409), wenn das Buch nicht offen ist.
  const db = (id: string) => registry.get(id).db;
  const withHistory = (id: string) => {
    const history = sessions.history(id);
    return { canUndo: history.canUndo, canRedo: history.canRedo };
  };

  app.get<BookParams>(
    '/api/books/:id/bank-accounts',
    {
      schema: {
        params: bookParams,
        operationId: 'listBankAccounts',
        summary: 'Listet alle Bankkonten des Buches.',
        tags: ['balances'],
        response: {
          200: { description: 'Alle Bankkonten', type: 'array', items: { $ref: 'BankAccount#' } },
          ...errors(401, 403, 409),
        },
      },
    },
    async (request) => listBankAccounts(db(request.params.id)),
  );

  app.put<BookParams & { Body: { ids: number[] } }>(
    '/api/books/:id/bank-accounts/order',
    {
      schema: {
        params: bookParams,
        body: orderBody,
        operationId: 'orderBankAccounts',
        summary: 'Setzt die Reihenfolge aller Bankkonten. ids enthält jedes Bankkonto genau einmal.',
        tags: ['balances'],
        response: {
          200: { description: 'Alle Bankkonten in neuer Reihenfolge', type: 'array', items: { $ref: 'BankAccount#' } },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => orderBankAccounts(db(request.params.id), request.body.ids),
  );

  app.post<BookParams & { Body: BankAccountInput }>(
    '/api/books/:id/bank-accounts',
    {
      schema: {
        params: bookParams,
        body: bankAccountCreateBody,
        operationId: 'createBankAccount',
        summary: 'Legt ein neues Bankkonto an.',
        tags: ['balances'],
        response: {
          201: { description: 'Das angelegte Bankkonto', $ref: 'BankAccount#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request, reply) => reply.status(201).send(createBankAccount(db(request.params.id), request.body)),
  );

  app.patch<{
    Params: { id: string; bankAccountId: number };
    Body: Partial<BankAccountInput> & { sortOrder?: number; archived?: boolean; rateChanges?: RateChange[] };
  }>(
    '/api/books/:id/bank-accounts/:bankAccountId',
    {
      schema: {
        params: bankAccountParams,
        body: bankAccountPatchBody,
        operationId: 'updateBankAccount',
        summary: 'Ändert ein Bankkonto oder archiviert es.',
        tags: ['balances'],
        response: {
          200: { description: 'Das geänderte Bankkonto', $ref: 'BankAccount#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => updateBankAccount(db(request.params.id), request.params.bankAccountId, request.body),
  );

  app.delete<{ Params: { id: string; bankAccountId: number } }>(
    '/api/books/:id/bank-accounts/:bankAccountId',
    {
      schema: {
        params: bankAccountParams,
        operationId: 'deleteBankAccount',
        summary: 'Löscht ein Bankkonto ohne Kontostände.',
        tags: ['balances'],
        response: {
          204: { description: 'Gelöscht' },
          ...errors(401, 403, 404, 409),
        },
      },
    },
    async (request, reply) => {
      deleteBankAccount(db(request.params.id), request.params.bankAccountId);
      // Snapshots der Historie können das Bankkonto noch referenzieren; Undo würde dann scheitern.
      sessions.drop(request.params.id);
      return reply.status(204).send();
    },
  );

  app.get<BookParams & { Querystring: { month: string } }>(
    '/api/books/:id/balances',
    {
      schema: {
        params: bookParams,
        querystring: balanceQuery,
        operationId: 'getBalanceReport',
        summary: 'Liefert die Kontostände eines Monats mit Abgleich gegen die Buchungen.',
        tags: ['balances'],
        response: {
          200: { description: 'Der Kontostandsbericht', $ref: 'BalanceReport#' },
          ...errors(400, 401, 403, 409),
        },
      },
    },
    async (request) => balanceReport(db(request.params.id), request.query.month),
  );

  app.put<{ Params: { id: string; month: string; bankAccountId: number }; Body: { input: string } }>(
    '/api/books/:id/balances/:month/:bankAccountId',
    {
      schema: {
        params: balanceParams,
        body: balanceBody,
        operationId: 'setBalance',
        summary: 'Setzt den Kontostand eines Bankkontos im Monat. Ein leerer Betrag löscht ihn.',
        tags: ['balances'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, month, bankAccountId } = request.params;
      setBalance(db(id), sessions.history(id), bankAccountId, month, request.body.input);
      return withHistory(id);
    },
  );

  app.put<{ Params: { id: string; month: string; bankAccountId: number }; Body: { take: boolean } }>(
    '/api/books/:id/balances/:month/:bankAccountId/statement',
    {
      schema: {
        params: balanceParams,
        body: statementBody,
        operationId: 'decideStatementBalance',
        summary: 'Entscheidet eine offene Abweichung zum Auszugswert: übernehmen oder den Stand der App behalten.',
        tags: ['balances'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, month, bankAccountId } = request.params;
      decideStatementBalance(db(id), sessions.history(id), bankAccountId, month, request.body.take);
      return withHistory(id);
    },
  );

  app.get<{ Params: { id: string; bankAccountId: number; targetId: number } }>(
    '/api/books/:id/bank-accounts/:bankAccountId/merge/:targetId',
    {
      schema: {
        params: mergeParams,
        operationId: 'getBankMergePreview',
        summary: 'Zeigt die Monate, in denen zwei Bankkonten abweichende Stände haben. Schreibt nichts.',
        tags: ['balances'],
        response: {
          200: { description: 'Die abweichenden Monate', $ref: 'MergePreview#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => bankMergePreview(db(request.params.id), request.params.bankAccountId, request.params.targetId),
  );

  app.post<{ Params: { id: string; bankAccountId: number }; Body: { targetId: number } }>(
    '/api/books/:id/bank-accounts/:bankAccountId/merge',
    {
      schema: {
        params: bankAccountParams,
        body: mergeBody,
        operationId: 'mergeBankAccount',
        summary: 'Führt ein Bankkonto in ein anderes zusammen. Vorher wird ein Backup angelegt; die Historie wird geleert.',
        tags: ['balances'],
        response: {
          200: { description: 'Das Zielkonto', $ref: 'BankAccount#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, bankAccountId } = request.params;
      registry.backup(id);
      const merged = mergeBankAccounts(db(id), bankAccountId, request.body.targetId);
      // Alte Schritte zeigen auf das entfallene Konto; Undo würde dann scheitern.
      sessions.history(id).clear();
      return merged;
    },
  );

  app.get<{ Params: { id: string; month: string } }>(
    '/api/books/:id/balances/:month/split',
    {
      schema: {
        params: monthParams,
        operationId: 'getSplitProposal',
        summary: 'Schlägt die Aufteilung der Summe auf die Konten für einen Monat vor.',
        tags: ['balances'],
        response: {
          200: { description: 'Der Aufteilungsvorschlag', $ref: 'SplitProposal#' },
          ...errors(400, 401, 403, 409),
        },
      },
    },
    async (request) => proposeSplit(db(request.params.id), request.params.month),
  );

  app.put<{ Params: { id: string; month: string } }>(
    '/api/books/:id/balances/:month/split',
    {
      schema: {
        params: monthParams,
        operationId: 'applySplit',
        summary: 'Übernimmt den Aufteilungsvorschlag für einen Monat.',
        tags: ['balances'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(400, 401, 403, 409),
        },
      },
    },
    async (request) => {
      const { id, month } = request.params;
      applySplit(db(id), sessions.history(id), month);
      return withHistory(id);
    },
  );

  app.post<{
    Params: { id: string; month: string };
    Body: { accountId: number; text: string; categoryId: number | null };
  }>(
    '/api/books/:id/balances/:month/correction',
    {
      schema: {
        params: monthParams,
        body: correctionBody,
        operationId: 'applyCorrection',
        summary: 'Schließt die Differenz eines Kontos im Monat mit einer Korrektur am Monatsletzten.',
        tags: ['balances'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, month } = request.params;
      applyCorrection(db(id), sessions.history(id), { month, ...request.body });
      return withHistory(id);
    },
  );
};
