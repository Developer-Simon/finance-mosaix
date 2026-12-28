import type { FastifyPluginAsync } from 'fastify';
import {
  combineCheck, combineTransactions, createCategory, createCombinedAccount, deleteCategory, deleteCombinedAccount, duplicateCandidates,
  duplicateCheck, listAccounts, listCategories, listTransactions, mergeAccount, mergeCategory, mergeDuplicate, rememberedCategoryId,
  separateTransaction, setTransferCategory, TRANSFER_CATEGORY, updateCategory, updateCombinedAccount,
  type BookRegistry, type DuplicateChoice, type LedgerOp, type NewAccountInput,
} from '@mosaix/core';
import type { BookSessions } from '../sessions';
import { duplicateChoice, errorResponses as errors } from '../schemas';

export interface LedgerRoutesOptions {
  registry: BookRegistry;
  sessions: BookSessions;
}

const KINDS = ['income', 'expense', 'saving', 'transfer'] as const;
const idSchema = { type: 'integer' } as const;

const bookParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string' } },
} as const;

const accountParams = {
  type: 'object',
  required: ['id', 'accountId'],
  properties: { id: { type: 'string' }, accountId: idSchema },
} as const;

const categoryParams = {
  type: 'object',
  required: ['id', 'categoryId'],
  properties: { id: { type: 'string' }, categoryId: idSchema },
} as const;

const BANK_KINDS = ['giro', 'savings', 'broker_cash'] as const;

const accountCreateBody = {
  type: 'object',
  required: ['name'],
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 80 },
    // Legt ein Bankkonto mit demselben Namen an.
    bank: {
      type: 'object',
      additionalProperties: false,
      properties: {
        iban: { type: ['string', 'null'] },
        institution: { type: ['string', 'null'] },
        kind: { type: 'string', enum: BANK_KINDS },
      },
    },
    // Ordnet ein vorhandenes, nicht zugeordnetes Bankkonto zu; sein Name bleibt.
    bankAccountId: idSchema,
  },
} as const;

const accountPatchBody = {
  type: 'object',
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 80 },
    archived: { type: 'boolean' },
  },
} as const;

const categoryCreateBody = {
  type: 'object',
  required: ['name', 'parentId'],
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 80 },
    parentId: { type: ['integer', 'null'] },
    kind: { type: 'string', enum: KINDS },
  },
} as const;

const categoryPatchBody = {
  type: 'object',
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 80 },
    kind: { type: 'string', enum: KINDS },
    sortOrder: { type: 'integer' },
  },
} as const;

const mergeBody = {
  type: 'object',
  required: ['targetId'],
  additionalProperties: false,
  properties: { targetId: idSchema },
} as const;

const transferCategoryBody = {
  type: 'object',
  required: ['categoryId'],
  additionalProperties: false,
  properties: { categoryId: idSchema },
} as const;

const transactionsQuery = {
  type: 'object',
  properties: {
    month: { type: 'string', pattern: '^\\d{4}-\\d{2}$' },
    q: { type: 'string' },
  },
  anyOf: [{ required: ['month'] }, { required: ['q'] }],
} as const;

const lineSchema = {
  type: 'object',
  required: ['categoryId'],
  additionalProperties: false,
  properties: {
    id: idSchema,
    categoryId: { type: ['integer', 'null'] },
    amountCents: { type: 'integer' },
    expression: { type: ['string', 'null'] },
    linkedLineId: { type: ['integer', 'null'] },
  },
} as const;

const transactionInputSchema = {
  type: 'object',
  required: ['date', 'accountId', 'text', 'lines'],
  additionalProperties: false,
  properties: {
    date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    dateIsEstimated: { type: 'boolean' },
    accountId: idSchema,
    text: { type: 'string' },
    note: { type: 'string' },
    totalCents: { type: ['integer', 'null'] },
    lines: { type: 'array', items: lineSchema },
  },
} as const;

const opSchema = {
  oneOf: [
    {
      type: 'object',
      required: ['type', 'input'],
      additionalProperties: false,
      properties: { type: { const: 'create' }, input: transactionInputSchema },
    },
    {
      type: 'object',
      required: ['type', 'id', 'input'],
      additionalProperties: false,
      properties: { type: { const: 'update' }, id: idSchema, input: transactionInputSchema },
    },
    {
      type: 'object',
      required: ['type', 'id'],
      additionalProperties: false,
      properties: { type: { const: 'delete' }, id: idSchema },
    },
  ],
} as const;

const transactionParams = {
  type: 'object',
  required: ['id', 'transactionId'],
  properties: { id: { type: 'string' }, transactionId: idSchema },
} as const;

const idsBody = {
  type: 'object',
  required: ['ids'],
  additionalProperties: false,
  properties: {
    ids: { type: 'array', minItems: 1, maxItems: 5000, items: idSchema },
  },
} as const;

const pairIds = { type: 'array', minItems: 2, maxItems: 2, items: idSchema } as const;
const pairBody = { type: 'object', required: ['ids'], additionalProperties: false, properties: { ids: pairIds } } as const;
const duplicateMergeBody = {
  type: 'object', required: ['ids', 'choice'], additionalProperties: false, properties: { ids: pairIds, choice: duplicateChoice },
} as const;

const batchBody = {
  type: 'object',
  required: ['ops'],
  additionalProperties: false,
  properties: {
    ops: { type: 'array', minItems: 1, maxItems: 5000, items: opSchema },
  },
} as const;

type BookParams = { Params: { id: string } };

export const ledgerRoutes: FastifyPluginAsync<LedgerRoutesOptions> = async (app, opts) => {
  const { registry, sessions } = opts;

  // Buch-Zugriff: wirft BookNotOpenError (409), wenn das Buch nicht offen ist.
  const db = (id: string) => registry.get(id).db;
  const withHistory = (id: string) => {
    const history = sessions.history(id);
    return { canUndo: history.canUndo, canRedo: history.canRedo };
  };

  app.get<BookParams>(
    '/api/books/:id/accounts',
    {
      schema: {
        params: bookParams,
        operationId: 'listAccounts',
        summary: 'Listet alle Konten des Buches.',
        tags: ['accounts'],
        response: {
          200: { description: 'Alle Konten', type: 'array', items: { $ref: 'Account#' } },
          ...errors(401, 403, 409),
        },
      },
    },
    async (request) => listAccounts(db(request.params.id)),
  );

  app.post<BookParams & { Body: NewAccountInput }>(
    '/api/books/:id/accounts',
    {
      schema: {
        params: bookParams,
        body: accountCreateBody,
        operationId: 'createAccount',
        summary: 'Legt ein neues Konto an. Mit bank zugleich ein Bankkonto mit demselben Namen, mit bankAccountId ordnet es ein vorhandenes zu.',
        tags: ['accounts'],
        response: {
          201: { description: 'Das angelegte Konto', $ref: 'Account#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request, reply) => reply.status(201).send(createCombinedAccount(db(request.params.id), request.body)),
  );

  app.patch<{ Params: { id: string; accountId: number }; Body: { name?: string; archived?: boolean } }>(
    '/api/books/:id/accounts/:accountId',
    {
      schema: {
        params: accountParams,
        body: accountPatchBody,
        operationId: 'updateAccount',
        summary: 'Benennt ein Konto um oder archiviert es. Ist genau ein Bankkonto zugeordnet, gilt das auch für dieses.',
        tags: ['accounts'],
        response: {
          200: { description: 'Das geänderte Konto', $ref: 'Account#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => updateCombinedAccount(db(request.params.id), request.params.accountId, request.body),
  );

  app.delete<{ Params: { id: string; accountId: number } }>(
    '/api/books/:id/accounts/:accountId',
    {
      schema: {
        params: accountParams,
        operationId: 'deleteAccount',
        summary: 'Löscht ein Konto ohne Buchungen. Ist genau ein Bankkonto zugeordnet, wird es mit gelöscht, sofern es keine Kontostände hat.',
        tags: ['accounts'],
        response: {
          204: { description: 'Gelöscht' },
          ...errors(401, 403, 404, 409),
        },
      },
    },
    async (request, reply) => {
      deleteCombinedAccount(db(request.params.id), request.params.accountId);
      sessions.drop(request.params.id);
      return reply.status(204).send();
    },
  );

  app.post<{ Params: { id: string; accountId: number }; Body: { targetId: number } }>(
    '/api/books/:id/accounts/:accountId/merge',
    {
      schema: {
        params: accountParams,
        body: mergeBody,
        operationId: 'mergeAccount',
        summary: 'Führt ein Konto in ein anderes zusammen.',
        tags: ['accounts'],
        response: {
          204: { description: 'Zusammengeführt' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request, reply) => {
      mergeAccount(db(request.params.id), request.params.accountId, request.body.targetId);
      // Snapshots der Historie können das alte Konto noch referenzieren; Undo würde dann scheitern.
      sessions.drop(request.params.id);
      return reply.status(204).send();
    },
  );

  app.get<BookParams>(
    '/api/books/:id/transfer-category',
    {
      schema: {
        params: bookParams,
        operationId: 'getTransferCategory',
        summary: 'Liefert die gemerkte Kategorie für Umbuchungen, sofern es sie noch gibt.',
        tags: ['accounts'],
        response: {
          200: { description: 'Die gemerkte Kategorie', $ref: 'TransferCategory#' },
          ...errors(401, 403, 404, 409),
        },
      },
    },
    async (request) => ({ categoryId: rememberedCategoryId(db(request.params.id), TRANSFER_CATEGORY.key) }),
  );

  app.put<{ Params: { id: string }; Body: { categoryId: number } }>(
    '/api/books/:id/transfer-category',
    {
      schema: {
        params: bookParams,
        body: transferCategoryBody,
        operationId: 'setTransferCategory',
        summary: 'Merkt die Kategorie für Umbuchungen zwischen eigenen Konten. Nur Kategorien der Art „transfer“.',
        tags: ['accounts'],
        response: {
          200: { description: 'Die gemerkte Kategorie', $ref: 'TransferCategory#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      setTransferCategory(db(request.params.id), request.body.categoryId);
      return { categoryId: request.body.categoryId };
    },
  );

  app.get<BookParams>(
    '/api/books/:id/categories',
    {
      schema: {
        params: bookParams,
        operationId: 'listCategories',
        summary: 'Listet alle Kategorien als Baum mit ihren Unterkategorien.',
        tags: ['categories'],
        response: {
          200: { description: 'Alle Kategorien', type: 'array', items: { $ref: 'CategoryNode#' } },
          ...errors(401, 403, 409),
        },
      },
    },
    async (request) => listCategories(db(request.params.id)),
  );

  app.post<BookParams & { Body: { name: string; parentId: number | null; kind?: (typeof KINDS)[number] } }>(
    '/api/books/:id/categories',
    {
      schema: {
        params: bookParams,
        body: categoryCreateBody,
        operationId: 'createCategory',
        summary: 'Legt eine Kategorie oder Unterkategorie an.',
        tags: ['categories'],
        response: {
          201: { description: 'Die angelegte Kategorie', $ref: 'Category#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request, reply) => reply.status(201).send(createCategory(db(request.params.id), request.body)),
  );

  app.patch<{ Params: { id: string; categoryId: number }; Body: { name?: string; kind?: (typeof KINDS)[number]; sortOrder?: number } }>(
    '/api/books/:id/categories/:categoryId',
    {
      schema: {
        params: categoryParams,
        body: categoryPatchBody,
        operationId: 'updateCategory',
        summary: 'Ändert Name, Art oder Reihenfolge einer Kategorie.',
        tags: ['categories'],
        response: {
          200: { description: 'Die geänderte Kategorie', $ref: 'Category#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => updateCategory(db(request.params.id), request.params.categoryId, request.body),
  );

  app.post<{ Params: { id: string; categoryId: number }; Body: { targetId: number } }>(
    '/api/books/:id/categories/:categoryId/merge',
    {
      schema: {
        params: categoryParams,
        body: mergeBody,
        operationId: 'mergeCategory',
        summary: 'Führt eine Kategorie in eine andere zusammen.',
        tags: ['categories'],
        response: {
          204: { description: 'Zusammengeführt' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request, reply) => {
      mergeCategory(db(request.params.id), request.params.categoryId, request.body.targetId);
      // Snapshots der Historie können die alte Kategorie noch referenzieren; Undo würde dann scheitern.
      sessions.drop(request.params.id);
      return reply.status(204).send();
    },
  );

  app.delete<{ Params: { id: string; categoryId: number } }>(
    '/api/books/:id/categories/:categoryId',
    {
      schema: {
        params: categoryParams,
        operationId: 'deleteCategory',
        summary: 'Löscht eine Kategorie, die nicht mehr benutzt wird.',
        tags: ['categories'],
        response: {
          204: { description: 'Gelöscht' },
          ...errors(401, 403, 404, 409),
        },
      },
    },
    async (request, reply) => {
      deleteCategory(db(request.params.id), request.params.categoryId);
      sessions.drop(request.params.id);
      return reply.status(204).send();
    },
  );

  app.get<BookParams & { Querystring: { month?: string; q?: string } }>(
    '/api/books/:id/transactions',
    {
      schema: {
        params: bookParams,
        querystring: transactionsQuery,
        operationId: 'listTransactions',
        summary: 'Listet die Buchungen eines Monats oder die Treffer einer Suche.',
        tags: ['transactions'],
        response: {
          200: { description: 'Die passenden Buchungen', type: 'array', items: { $ref: 'Transaction#' } },
          ...errors(400, 401, 403, 409),
        },
      },
    },
    async (request) => listTransactions(db(request.params.id), request.query),
  );

  app.post<BookParams & { Body: { ops: LedgerOp[] } }>(
    '/api/books/:id/transactions/batch',
    {
      schema: {
        params: bookParams,
        body: batchBody,
        operationId: 'applyLedgerBatch',
        summary: 'Wendet mehrere Buchungsänderungen atomar an und legt sie in die Undo-Historie.',
        tags: ['transactions'],
        response: {
          200: { description: 'Ergebnis der Änderungen', $ref: 'BatchResult#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const history = sessions.history(request.params.id);
      const result = history.apply(request.body.ops);
      return { ...result, ...withHistory(request.params.id) };
    },
  );

  app.post<BookParams & { Body: { ids: number[] } }>(
    '/api/books/:id/transactions/combine-check',
    {
      schema: {
        params: bookParams,
        body: idsBody,
        operationId: 'checkCombineTransactions',
        summary: 'Prüft, ob die Buchungen zusammengerechnet und getrennt werden können. Schreibt nichts.',
        tags: ['transactions'],
        response: {
          200: { description: 'Ergebnis der Prüfung', $ref: 'CombineCheck#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => combineCheck(db(request.params.id), request.body.ids),
  );

  app.post<BookParams & { Body: { ids: number[] } }>(
    '/api/books/:id/transactions/combine',
    {
      schema: {
        params: bookParams,
        body: idsBody,
        operationId: 'combineTransactions',
        summary: 'Rechnet mehrere Buchungen zu einer zusammen und legt die Änderung in die Undo-Historie.',
        tags: ['transactions'],
        response: {
          200: { description: 'Ergebnis der Änderungen', $ref: 'BatchResult#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const result = combineTransactions(db(request.params.id), sessions.history(request.params.id), request.body.ids);
      return { ...result, ...withHistory(request.params.id) };
    },
  );

  app.post<{ Params: { id: string; transactionId: number } }>(
    '/api/books/:id/transactions/:transactionId/separate',
    {
      schema: {
        params: transactionParams,
        operationId: 'separateTransaction',
        summary: 'Trennt eine zusammengerechnete Buchung wieder in ihre Umsätze und legt die Änderung in die Undo-Historie.',
        tags: ['transactions'],
        response: {
          200: { description: 'Ergebnis der Trennung', $ref: 'BatchResult#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const result = separateTransaction(db(request.params.id), sessions.history(request.params.id), request.params.transactionId);
      return { ...result, ...withHistory(request.params.id) };
    },
  );

  app.post<BookParams & { Body: { ids: [number, number] } }>(
    '/api/books/:id/transactions/duplicate-check',
    {
      schema: {
        params: bookParams,
        body: pairBody,
        operationId: 'checkDuplicateTransactions',
        summary: 'Vergleicht zwei Buchungen, die denselben Vorgang meinen, und schlägt die bleibenden Angaben vor. Schreibt nichts.',
        tags: ['transactions'],
        response: {
          200: { description: 'Ergebnis des Vergleichs', $ref: 'DuplicatePreview#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => duplicateCheck(db(request.params.id), request.body.ids),
  );

  app.get<{ Params: { id: string; transactionId: number } }>(
    '/api/books/:id/transactions/:transactionId/duplicate-candidates',
    {
      schema: {
        params: transactionParams,
        operationId: 'listDuplicateCandidates',
        summary: 'Listet Buchungen mit gleichem Betrag in zeitlicher Nähe, die nächsten zuerst.',
        tags: ['transactions'],
        response: {
          200: {
            description: 'Mögliche doppelte Buchungen',
            type: 'array',
            items: { $ref: 'Transaction#' },
          },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => duplicateCandidates(db(request.params.id), request.params.transactionId),
  );

  app.post<BookParams & { Body: { ids: [number, number]; choice: DuplicateChoice } }>(
    '/api/books/:id/transactions/merge-duplicate',
    {
      schema: {
        params: bookParams,
        body: duplicateMergeBody,
        operationId: 'mergeDuplicateTransactions',
        summary: 'Führt zwei Buchungen für denselben Vorgang zu einer zusammen und legt die Änderung in die Undo-Historie.',
        tags: ['transactions'],
        response: {
          200: { description: 'Ergebnis der Änderungen', $ref: 'BatchResult#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const result = mergeDuplicate(db(request.params.id), sessions.history(request.params.id), request.body.ids, request.body.choice);
      return { ...result, ...withHistory(request.params.id) };
    },
  );

  app.post<BookParams>(
    '/api/books/:id/undo',
    {
      schema: {
        params: bookParams,
        operationId: 'undo',
        summary: 'Macht die letzte Buchungsänderung rückgängig.',
        tags: ['history'],
        response: {
          200: { description: 'Ergebnis des Rückgängigmachens', $ref: 'BatchResult#' },
          ...errors(401, 403, 409),
        },
      },
    },
    async (request) => {
      const result = sessions.history(request.params.id).undo();
      return { ...result, ...withHistory(request.params.id) };
    },
  );

  app.post<BookParams>(
    '/api/books/:id/redo',
    {
      schema: {
        params: bookParams,
        operationId: 'redo',
        summary: 'Stellt die zuletzt rückgängig gemachte Änderung wieder her.',
        tags: ['history'],
        response: {
          200: { description: 'Ergebnis des Wiederherstellens', $ref: 'BatchResult#' },
          ...errors(401, 403, 409),
        },
      },
    },
    async (request) => {
      const result = sessions.history(request.params.id).redo();
      return { ...result, ...withHistory(request.params.id) };
    },
  );

  app.get<BookParams>(
    '/api/books/:id/history',
    {
      schema: {
        params: bookParams,
        operationId: 'getHistory',
        summary: 'Liefert, ob Undo und Redo gerade möglich sind.',
        tags: ['history'],
        response: {
          200: { description: 'Der Historienzustand', $ref: 'HistoryState#' },
          ...errors(401, 403, 409),
        },
      },
    },
    async (request) => withHistory(request.params.id),
  );
};
