import type { FastifyPluginAsync } from 'fastify';
import { isInterestBearing, listBankAccounts, listDeposits, listDepots, listSecurities, MosaixError, type BookRegistry } from '@mosaix/core';
import {
  commitImport, previewImport, previewPortfolio, proposeAccounts, proposeBankAccounts, proposeColumns, proposeDeposits, proposePositions,
  parseWorkbook, type CommitRequest,
} from '@mosaix/core/import';
import type { BookSessions } from '../sessions';
import { errorResponses as errors, PORTFOLIO_ACTION_PATTERN } from '../schemas';

export interface ImportRoutesOptions {
  registry: BookRegistry;
  sessions: BookSessions;
}

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const DIFF_ACTIONS = ['add', 'skip', 'ignore', 'take_excel', 'keep_app', 'keep', 'delete', 'end'] as const;

const bookParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string' } },
} as const;

const importParams = {
  type: 'object',
  required: ['id', 'importId'],
  properties: { id: { type: 'string' }, importId: { type: 'string' } },
} as const;

const uploadHeaders = {
  type: 'object',
  required: ['x-file-name'],
  properties: { 'x-file-name': { type: 'string', minLength: 1 } },
} as const;

const sheetSelection = {
  type: 'object',
  required: ['name', 'month'],
  additionalProperties: false,
  properties: {
    name: { type: 'string' },
    month: { type: 'string', pattern: '^\\d{4}-\\d{2}$' },
  },
} as const;

const selectionProperties = {
  sheets: { type: 'array', items: sheetSelection },
  columns: { type: 'object', additionalProperties: { $ref: 'CategoryTarget#' } },
  accounts: { type: 'object', additionalProperties: { $ref: 'AccountTarget#' } },
  bankAccounts: { type: 'object', additionalProperties: { $ref: 'BankTarget#' } },
  deposits: { type: 'object', additionalProperties: { $ref: 'DepositTarget#' } },
} as const;

const previewBody = {
  type: 'object',
  required: ['sheets', 'columns', 'accounts'],
  additionalProperties: false,
  properties: selectionProperties,
} as const;

const commitBody = {
  type: 'object',
  required: ['sheets', 'columns', 'accounts', 'decisions'],
  additionalProperties: false,
  properties: {
    ...selectionProperties,
    depositKinds: { type: 'object', additionalProperties: { type: 'string', enum: ['interest', 'flow'] } },
    depositAssignments: { type: 'object', additionalProperties: { type: 'integer' } },
    decisions: {
      type: 'object',
      additionalProperties: { anyOf: [{ type: 'string', enum: DIFF_ACTIONS }, { type: 'string', pattern: '^link:\\d+$' }] },
    },
    positions: { type: 'object', additionalProperties: { $ref: 'PositionTarget#' } },
    portfolioDecisions: { type: 'object', additionalProperties: { type: 'string', pattern: PORTFOLIO_ACTION_PATTERN } },
    splits: {
      type: 'object',
      additionalProperties: {
        type: 'array', minItems: 2,
        items: {
          type: 'object', required: ['cents', 'text'], additionalProperties: false,
          properties: { cents: { type: 'integer' }, text: { type: 'string' }, categoryId: { anyOf: [{ type: 'null' }, { type: 'integer' }] } },
        },
      },
    },
  },
} as const;

type ImportParams = { Params: { id: string; importId: string } };

export const importRoutes: FastifyPluginAsync<ImportRoutesOptions> = async (app, opts) => {
  const { registry, sessions } = opts;

  const db = (id: string) => registry.get(id).db;

  app.post<{ Params: { id: string }; Body: Buffer; Headers: { 'x-file-name': string } }>(
    '/api/books/:id/imports',
    {
      bodyLimit: MAX_UPLOAD_BYTES,
      schema: {
        params: bookParams,
        headers: uploadHeaders,
        operationId: 'uploadImport',
        summary: 'Lädt eine Excel-Datei hoch und legt eine Import-Sitzung an (höchstens 25 MB, nur .xlsx).',
        tags: ['imports'],
        response: {
          201: { description: 'Die Import-Sitzung mit dem Inhalt der Datei', $ref: 'ImportSession#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request, reply) => {
      const bookId = request.params.id;
      let fileName: string;
      try {
        fileName = decodeURIComponent(request.headers['x-file-name']);
      } catch {
        throw new MosaixError('invalid_file', 'Der Dateiname ist ungültig.');
      }
      const data = request.body;
      const workbook = await parseWorkbook(data);
      const importId = sessions.imports.create(bookId, { fileName, data, workbook });
      return reply.status(201).send({
        importId,
        fileName,
        sheets: workbook.sheets.map((sheet) => ({
          name: sheet.name,
          month: sheet.month,
          hidden: sheet.hidden,
          rows: sheet.rows.length,
          issues: sheet.issues,
        })),
        skipped: workbook.skipped,
        columns: proposeColumns(db(bookId), workbook.sheets),
        accounts: proposeAccounts(db(bookId), workbook.sheets),
        bankAccounts: proposeBankAccounts(db(bookId), workbook.sheets),
        deposits: proposeDeposits(db(bookId), workbook.sheets),
        depositOptions: listDeposits(db(bookId)).map((d) => ({ id: d.deposit.id, name: d.deposit.name })),
        savingsOptions: listBankAccounts(db(bookId))
          .filter((a) => isInterestBearing(a) && !a.archived)
          .map((a) => ({ id: a.id, name: a.name })),
        positions: proposePositions(db(bookId), workbook.sheets),
        securityOptions: listSecurities(db(bookId)).map((s) => ({ id: s.security.id, name: s.security.name })),
        depotOptions: listDepots(db(bookId)).map((d) => ({ id: d.id, name: d.name, ...(d.archived ? { archived: true } : {}) })),
      });
    },
  );

  app.post<ImportParams & { Body: Omit<CommitRequest, 'fileName' | 'data' | 'workbook' | 'decisions'> }>(
    '/api/books/:id/imports/:importId/preview',
    {
      schema: {
        params: importParams,
        body: previewBody,
        operationId: 'previewImport',
        summary: 'Vergleicht die gewählten Blätter mit den Buchungen des Buches, ohne etwas zu schreiben.',
        tags: ['imports'],
        response: {
          200: {
            description: 'Abgleich je gewähltem Blatt',
            type: 'object',
            required: ['sheets'],
            additionalProperties: false,
            properties: { sheets: { type: 'array', items: { $ref: 'SheetDiff#' } } },
          },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const session = sessions.imports.get(request.params.id, request.params.importId);
      const sheets = previewImport(db(request.params.id), { ...request.body, workbook: session.workbook });
      return { sheets };
    },
  );

  app.post<ImportParams & { Body: Omit<CommitRequest, 'fileName' | 'data' | 'workbook'> }>(
    '/api/books/:id/imports/:importId/portfolio',
    {
      schema: {
        params: importParams,
        body: commitBody,
        operationId: 'previewImportPortfolio',
        summary: 'Rechnet den Depot-Abgleich des Excel-Imports ohne Schreiben: Zeilen je Wertpapier, Vorgänge und Kurse.',
        tags: ['imports'],
        response: {
          200: { description: 'Depot-Vorschau je Wertpapier', $ref: 'PortfolioReview#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const session = sessions.imports.get(request.params.id, request.params.importId);
      return previewPortfolio(db(request.params.id), { ...request.body, workbook: session.workbook });
    },
  );

  app.post<ImportParams & { Body: Omit<CommitRequest, 'fileName' | 'data' | 'workbook'> }>(
    '/api/books/:id/imports/:importId/commit',
    {
      schema: {
        params: importParams,
        body: commitBody,
        operationId: 'commitImport',
        summary: 'Übernimmt den Excel-Import als einen Undo-Schritt. Die Sitzung wird danach verworfen.',
        tags: ['imports'],
        response: {
          200: { description: 'Ergebnis der Übernahme', $ref: 'CommitResult#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, importId } = request.params;
      const session = sessions.imports.get(id, importId);
      const result = commitImport(db(id), sessions.history(id), () => registry.backup(id), {
        ...request.body,
        fileName: session.fileName,
        data: session.data,
        workbook: session.workbook,
      });
      sessions.imports.drop(id, importId);
      return result;
    },
  );

  app.delete<ImportParams>(
    '/api/books/:id/imports/:importId',
    {
      schema: {
        params: importParams,
        operationId: 'deleteImport',
        summary: 'Verwirft eine Import-Sitzung ohne Übernahme.',
        tags: ['imports'],
        response: { 204: { description: 'Sitzung verworfen' }, ...errors(401, 403) },
      },
    },
    async (request, reply) => {
      sessions.imports.drop(request.params.id, request.params.importId);
      return reply.status(204).send();
    },
  );
};
