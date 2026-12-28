import type { FastifyPluginAsync } from 'fastify';
import { MosaixError, NotFoundError, type BookRegistry } from '@mosaix/core';
import {
  attachSuggestions, checkConfirmations, commitStatements, groupCheck, planConfirmations, planStatements, proposeStatementAccounts, readStatement,
  type AccountChoices, type ConfirmationDecisions, type ConfirmationFile, type ReadResult, type RejectionReason, type RowDecision,
  type StatementFile, type StatementGroup,
} from '@mosaix/core/statements';
import type { BookSessions } from '../sessions';
import { errorResponses as errors } from '../schemas';

export interface StatementRoutesOptions {
  registry: BookRegistry;
  sessions: BookSessions;
  /** Der Abgleich der Zeilen ist überholt: Sitzung angelegt, Vorschau, Übernahme oder gelöscht. */
  onRowsReset: (bookId: string) => void;
}

const MAX_PDF_BYTES = 20 * 1024 * 1024;
const MAX_FILES = 24;
const FILE_LIMIT_MESSAGE = `Es sind höchstens ${MAX_FILES} Dateien je Import erlaubt.`;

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

const fileParams = {
  type: 'object',
  required: ['id', 'importId', 'index'],
  properties: { id: { type: 'string' }, importId: { type: 'string' }, index: { type: 'integer', minimum: 0 } },
} as const;

const uploadHeaders = {
  type: 'object',
  required: ['x-file-name'],
  properties: { 'x-file-name': { type: 'string', minLength: 1 } },
} as const;

// Buchungskonto je IBAN: Bankkonto per ID oder Neuanlage, Buchungskonto per ID oder `new:<Name>`.
export const accountChoices = {
  type: 'object',
  additionalProperties: {
    anyOf: [
      { type: 'object', required: ['ignore'], additionalProperties: false, properties: { ignore: { type: 'boolean', enum: [true] } } },
      {
    type: 'object',
    required: ['bank', 'account'],
    additionalProperties: false,
    properties: {
      bank: {
        oneOf: [
          {
            type: 'object',
            required: ['bankAccountId'],
            additionalProperties: false,
            properties: { bankAccountId: { type: 'integer' } },
          },
          {
            type: 'object',
            required: ['create'],
            additionalProperties: false,
            properties: {
              create: {
                type: 'object',
                required: ['name'],
                additionalProperties: false,
                // Ohne Art antwortet die Vorschau mit 409, nicht mit 400.
                properties: {
                  name: { type: 'string', minLength: 1 },
                  kind: { type: ['string', 'null'], enum: ['giro', 'savings', 'broker_cash', null] },
                },
              },
            },
          },
        ],
      },
      // anyOf statt oneOf: Fastify koerziert Typen, oneOf würde eine Zahl als Text übernehmen.
      account: { anyOf: [{ type: 'integer' }, { type: 'string', pattern: '^new:' }] },
    },
      },
    ],
  },
} as const;

const decisions = {
  type: 'object',
  additionalProperties: {
    type: 'object',
    additionalProperties: false,
    properties: {
      booking: {
        oneOf: [
          { type: 'string', enum: ['new', 'skip'] },
          {
            type: 'object',
            required: ['link'],
            additionalProperties: false,
            properties: { link: { type: 'integer' } },
          },
        ],
      },
      partner: { type: ['string', 'null'] },
      text: { type: 'string' },
      categoryId: { type: ['integer', 'null'] },
    },
  },
} as const;

const draftParams = {
  type: 'object',
  required: ['id', 'importId', 'sha256'],
  properties: { id: { type: 'string' }, importId: { type: 'string' }, sha256: { type: 'string' } },
} as const;

// Korrigierte Salden je IBAN des Entwurfs; alle IBANs des Entwurfs müssen dabei sein.
const acceptDraftBody = {
  type: 'object',
  required: ['balances'],
  additionalProperties: false,
  properties: {
    balances: {
      type: 'object',
      additionalProperties: {
        type: 'object',
        required: ['openingCents', 'closingCents'],
        additionalProperties: false,
        properties: { openingCents: { type: 'integer' }, closingCents: { type: 'integer' } },
      },
    },
  },
} as const;

const previewBody = {
  type: 'object',
  required: ['accounts'],
  additionalProperties: false,
  properties: { accounts: accountChoices },
} as const;

// Entscheidung je Einlagebestätigung (Schlüssel: sha256). „new“ und „part“ brauchen einen Namen, „fill“ und „part“ ein Ziel.
const confirmationMode = { type: 'string', enum: ['end', 'compound', 'payout'] } as const;
const confirmationName = { type: 'string', minLength: 1, maxLength: 60 } as const;
const confirmationDecisions = {
  type: 'object',
  additionalProperties: {
    anyOf: [
      {
        type: 'object', required: ['as'], additionalProperties: false,
        properties: { as: { type: 'string', enum: ['skip'] } },
      },
      {
        type: 'object', required: ['as', 'name', 'mode'], additionalProperties: false,
        properties: { as: { type: 'string', enum: ['new'] }, name: confirmationName, mode: confirmationMode },
      },
      {
        type: 'object', required: ['as', 'depositId', 'name', 'mode'], additionalProperties: false,
        properties: { as: { type: 'string', enum: ['part'] }, depositId: { type: 'integer' }, name: confirmationName, mode: confirmationMode },
      },
      {
        type: 'object', required: ['as', 'depositId', 'mode'], additionalProperties: false,
        properties: {
          as: { type: 'string', enum: ['fill'] }, depositId: { type: 'integer' }, mode: confirmationMode, overwrite: { type: 'boolean' },
        },
      },
    ],
  },
} as const;

const confirmationCheckBody = {
  type: 'object',
  required: ['decisions'],
  additionalProperties: false,
  properties: { decisions: confirmationDecisions },
} as const;

const commitBody = {
  type: 'object',
  required: ['accounts', 'decisions'],
  additionalProperties: false,
  properties: {
    accounts: accountChoices,
    decisions,
    // Entscheidungen zu den Einlagebestätigungen; liegen Bestätigungen in der Sitzung, fehlen aber diese Entscheidungen, antwortet der Kern mit 409.
    confirmations: confirmationDecisions,
    // Zusammengerechnete Zeilen; der Kern prüft, ob sie zusammenpassen.
    groups: {
      type: 'array',
      items: {
        type: 'object',
        required: ['keys', 'text', 'booking'],
        additionalProperties: false,
        properties: {
          keys: { type: 'array', minItems: 2, items: { type: 'string' } },
          text: { type: 'string', maxLength: 200 },
          booking: {
            oneOf: [
              { type: 'string', enum: ['new'] },
              {
                type: 'object',
                required: ['link'],
                additionalProperties: false,
                properties: { link: { type: 'integer' } },
              },
            ],
          },
        },
      },
    },
  },
} as const;

// Prüfung einer Gruppe; ohne Schreibzugriff. Mit weniger als zwei Zeilen antwortet der Kern mit „too_few“.
const groupBody = {
  type: 'object',
  required: ['accounts', 'decisions', 'keys'],
  additionalProperties: false,
  properties: {
    accounts: accountChoices,
    decisions,
    keys: { type: 'array', items: { type: 'string' } },
  },
} as const;

type ImportParams = { Params: { id: string; importId: string } };
type FileParams = { Params: { id: string; importId: string; index: number } };
type DraftParams = { Params: { id: string; importId: string; sha256: string } };
type ConfirmationBody = { Body: { decisions: ConfirmationDecisions } };
type Balances = Record<string, { openingCents: number; closingCents: number }>;

// Dateiname aus dem Header; ungültige Kodierung ist ein Fehler der Anfrage.
function decodeFileName(header: string): string {
  try {
    return decodeURIComponent(header);
  } catch {
    throw new MosaixError('invalid_file', 'Der Dateiname ist ungültig.');
  }
}

// Auszüge und Einlagebestätigungen zählen zusammen zum Limit.
const fileCount = (session: { files: StatementFile[]; confirmations: ConfirmationFile[] }) => session.files.length + session.confirmations.length;

// Rückgabe für eine angenommene Datei: Konten und Zeitraum, nie Buchungen.
function acceptedResult(file: StatementFile) {
  return {
    fileName: file.fileName,
    accepted: true,
    accounts: file.statement.accounts.map((a) => ({ iban: a.iban, name: a.name, from: a.from, to: a.to, lines: a.lines.length })),
    rejection: null,
    draft: null,
    confirmation: null,
  };
}

// Entwurf mit Salden je Konto, damit der Nutzer sie korrigieren kann; ohne Buchungen.
function draftResult(file: StatementFile) {
  return {
    sha256: file.sha256,
    accounts: file.statement.accounts.map((a) => ({
      iban: a.iban,
      name: a.name,
      from: a.from,
      to: a.to,
      lines: a.lines.length,
      openingCents: a.openingCents,
      closingCents: a.closingCents,
      sumCents: a.lines.reduce((acc, l) => acc + l.cents, 0),
    })),
  };
}

export const statementRoutes: FastifyPluginAsync<StatementRoutesOptions> = async (app, opts) => {
  const { registry, sessions, onRowsReset } = opts;

  const db = (id: string) => registry.get(id).db;

  app.post<{ Params: { id: string } }>(
    '/api/books/:id/statement-imports',
    {
      schema: {
        params: bookParams,
        operationId: 'startStatementImport',
        summary: 'Legt eine Kontoauszug-Sitzung an. Eine offene Sitzung je Buch; eine ältere wird verworfen.',
        tags: ['statements'],
        response: {
          201: {
            description: 'Die neue Sitzung',
            type: 'object',
            required: ['importId'],
            additionalProperties: false,
            properties: { importId: { type: 'string' } },
          },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request, reply) => {
      const bookId = request.params.id;
      db(bookId); // wirft, wenn das Buch nicht offen ist
      const importId = sessions.statements.create(bookId, { files: [], drafts: new Map(), confirmations: [] });
      onRowsReset(bookId);
      return reply.status(201).send({ importId });
    },
  );

  app.post<{ Params: { id: string; importId: string }; Body: Buffer; Headers: { 'x-file-name': string } }>(
    '/api/books/:id/statement-imports/:importId/files',
    {
      bodyLimit: MAX_PDF_BYTES,
      schema: {
        params: importParams,
        headers: uploadHeaders,
        operationId: 'uploadStatementFile',
        summary: 'Prüft einen Kontoauszug oder eine Einlagebestätigung (PDF, höchstens 20 MB) und nimmt sie in die Sitzung auf, wenn sie gelesen werden kann.',
        tags: ['statements'],
        response: {
          200: { description: 'Ergebnis der Prüfung dieser Datei', $ref: 'StatementFileResult#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, importId } = request.params;
      const session = sessions.statements.get(id, importId);
      const fileName = decodeFileName(request.headers['x-file-name']);
      let result: ReadResult;
      try {
        result = await readStatement(request.body);
      } catch {
        // Unerwartete Fehler im Parser gelten als beschädigte Datei; Inhalte bleiben ungeloggt.
        result = { ok: false, rejection: { reason: 'damaged' as RejectionReason, page: null, line: null } };
      }
      if (!result.ok) {
        if (result.draft === undefined) {
          return { fileName, accepted: false, accounts: [], rejection: result.rejection, draft: null, confirmation: null };
        }
        const draft: StatementFile = { fileName, data: request.body, sha256: result.draft.sha256, statement: result.draft.statement };
        // Höchstens MAX_FILES Entwürfe; ein neuer Entwurf ersetzt den ältesten.
        if (!session.drafts.has(draft.sha256) && session.drafts.size >= MAX_FILES) {
          session.drafts.delete(session.drafts.keys().next().value!);
        }
        session.drafts.set(draft.sha256, draft);
        return { fileName, accepted: false, accounts: [], rejection: result.rejection, draft: draftResult(draft), confirmation: null };
      }
      // Einlagebestätigung: nur die Eckdaten je Datei; die Datei selbst wird nicht gespeichert. Dieselbe zweimal ist eine.
      if (result.kind === 'confirmation') {
        let entry = session.confirmations.find((c) => c.sha256 === result.sha256);
        if (!entry) {
          if (fileCount(session) >= MAX_FILES) throw new MosaixError('invalid_file', FILE_LIMIT_MESSAGE);
          entry = { sha256: result.sha256, confirmation: result.confirmation };
          session.confirmations.push(entry);
        }
        const [item] = planConfirmations(db(id), [entry]).items;
        return {
          fileName, accepted: true, accounts: [], rejection: null, draft: null,
          confirmation: { key: item!.key, bank: item!.bank, principalCents: item!.principalCents, maturity: item!.maturity },
        };
      }
      // Dieselbe Datei zweimal ist eine Datei: gleiche Antwort wie beim ersten Mal.
      const known = session.files.find((f) => f.sha256 === result.sha256);
      if (known) return acceptedResult(known);
      if (fileCount(session) >= MAX_FILES) throw new MosaixError('invalid_file', FILE_LIMIT_MESSAGE);
      const file: StatementFile = { fileName, data: request.body, sha256: result.sha256, statement: result.statement };
      session.files.push(file);
      return acceptedResult(file);
    },
  );

  app.post<DraftParams & { Body: { balances: Balances } }>(
    '/api/books/:id/statement-imports/:importId/drafts/:sha256/accept',
    {
      schema: {
        params: draftParams,
        body: acceptDraftBody,
        operationId: 'acceptStatementDraft',
        summary: 'Nimmt einen Auszug mit Summenfehler an, nachdem Anfangs- und Endsaldo je Konto korrigiert wurden.',
        tags: ['statements'],
        response: {
          200: { description: 'Ergebnis der Annahme', $ref: 'StatementFileResult#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, importId, sha256 } = request.params;
      const session = sessions.statements.get(id, importId);
      const draft = session.drafts.get(sha256);
      if (draft === undefined) throw new NotFoundError('Der Entwurf wurde nicht gefunden.');

      // Genau die IBANs des Entwurfs, keine fehlenden und keine fremden.
      const { balances } = request.body;
      const wanted = new Set(draft.statement.accounts.map((a) => a.iban));
      const given = Object.keys(balances);
      if (wanted.size !== given.length || !given.every((iban) => wanted.has(iban))) {
        throw new MosaixError('invalid_file', 'Die Salden passen nicht zu den Konten des Auszugs.');
      }

      const known = session.files.find((f) => f.sha256 === sha256);
      if (known) {
        session.drafts.delete(sha256);
        return acceptedResult(known);
      }
      if (fileCount(session) >= MAX_FILES) throw new MosaixError('invalid_file', FILE_LIMIT_MESSAGE);

      for (const account of draft.statement.accounts) {
        const value = balances[account.iban]!;
        account.openingCents = value.openingCents;
        account.closingCents = value.closingCents;
      }
      session.drafts.delete(sha256);
      session.files.push(draft);
      return acceptedResult(draft);
    },
  );

  app.delete<FileParams>(
    '/api/books/:id/statement-imports/:importId/files/:index',
    {
      schema: {
        params: fileParams,
        operationId: 'deleteStatementFile',
        summary: 'Entfernt eine angenommene Datei aus der Sitzung. Der Index zählt nur angenommene Dateien.',
        tags: ['statements'],
        response: { 204: { description: 'Datei entfernt' }, ...errors(401, 403, 404, 409) },
      },
    },
    async (request, reply) => {
      const { id, importId, index } = request.params;
      const session = sessions.statements.get(id, importId);
      if (index >= session.files.length) throw new NotFoundError('Der Kontoauszug wurde nicht gefunden.');
      session.files.splice(index, 1);
      return reply.status(204).send();
    },
  );

  app.get<ImportParams>(
    '/api/books/:id/statement-imports/:importId/accounts',
    {
      schema: {
        params: importParams,
        operationId: 'getStatementAccounts',
        summary: 'Schlägt zu jeder IBAN der angenommenen Auszüge ein Bank- und ein Buchungskonto vor.',
        tags: ['statements'],
        response: {
          200: {
            description: 'Vorschläge je IBAN',
            type: 'array',
            items: { $ref: 'StatementAccountProposal#' },
          },
          ...errors(401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, importId } = request.params;
      const session = sessions.statements.get(id, importId);
      return proposeStatementAccounts(db(id), session.files);
    },
  );

  app.post<ImportParams & { Body: { accounts: AccountChoices } }>(
    '/api/books/:id/statement-imports/:importId/preview',
    {
      schema: {
        params: importParams,
        body: previewBody,
        operationId: 'previewStatementImport',
        summary: 'Gleicht die Auszüge mit den Buchungen des Buches ab, ohne etwas zu schreiben.',
        tags: ['statements'],
        response: {
          200: { description: 'Abgleich je Auszug', $ref: 'StatementPlan#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, importId } = request.params;
      const session = sessions.statements.get(id, importId);
      const plan = attachSuggestions(db(id), planStatements(db(id), session.files, request.body.accounts));
      onRowsReset(id);
      return plan;
    },
  );

  app.post<ImportParams & { Body: { accounts: AccountChoices; decisions: Record<string, RowDecision>; keys: string[] } }>(
    '/api/books/:id/statement-imports/:importId/group',
    {
      schema: {
        params: importParams,
        body: groupBody,
        operationId: 'checkStatementGroup',
        summary: 'Prüft, ob die Zeilen als eine Buchung zusammengerechnet werden können, und nennt passende Buchungen. Schreibt nichts.',
        tags: ['statements'],
        response: {
          200: { description: 'Ergebnis der Prüfung', $ref: 'StatementGroupCheck#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, importId } = request.params;
      const session = sessions.statements.get(id, importId);
      const plan = planStatements(db(id), session.files, request.body.accounts);
      return groupCheck(db(id), plan, request.body.keys, request.body.decisions);
    },
  );

  app.get<ImportParams>(
    '/api/books/:id/statement-imports/:importId/confirmations',
    {
      schema: {
        params: importParams,
        operationId: 'listStatementConfirmations',
        summary: 'Nennt je Einlagebestätigung der Sitzung den Vorschlag und die Festgelder, die als Ziel infrage kommen. Schreibt nichts.',
        tags: ['statements'],
        response: {
          200: { description: 'Vorschläge und Ziele', $ref: 'ConfirmationPlan#' },
          ...errors(401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, importId } = request.params;
      const session = sessions.statements.get(id, importId);
      return planConfirmations(db(id), session.confirmations);
    },
  );

  app.post<ImportParams & ConfirmationBody>(
    '/api/books/:id/statement-imports/:importId/confirmations/check',
    {
      schema: {
        params: importParams,
        body: confirmationCheckBody,
        operationId: 'checkStatementConfirmations',
        summary: 'Prüft die Entscheidungen zu den Einlagebestätigungen und rechnet Aufteilungen. Schreibt nichts.',
        tags: ['statements'],
        response: {
          200: { description: 'Probleme je Datei und Aufteilungen', $ref: 'ConfirmationCheck#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, importId } = request.params;
      const session = sessions.statements.get(id, importId);
      return checkConfirmations(db(id), session.confirmations, request.body.decisions);
    },
  );

  app.delete<DraftParams>(
    '/api/books/:id/statement-imports/:importId/confirmations/:sha256',
    {
      schema: {
        params: draftParams,
        operationId: 'deleteStatementConfirmation',
        summary: 'Entfernt eine Einlagebestätigung aus der Sitzung. Die Kennung ist die sha256 der Datei.',
        tags: ['statements'],
        response: { 204: { description: 'Bestätigung entfernt' }, ...errors(401, 403, 404, 409) },
      },
    },
    async (request, reply) => {
      const { id, importId, sha256 } = request.params;
      const session = sessions.statements.get(id, importId);
      const index = session.confirmations.findIndex((c) => c.sha256 === sha256);
      if (index < 0) throw new NotFoundError('Die Einlagebestätigung wurde nicht gefunden.');
      session.confirmations.splice(index, 1);
      return reply.status(204).send();
    },
  );

  app.post<ImportParams & { Body: { accounts: AccountChoices; decisions: Record<string, RowDecision>; groups?: StatementGroup[]; confirmations?: ConfirmationDecisions } }>(
    '/api/books/:id/statement-imports/:importId/commit',
    {
      schema: {
        params: importParams,
        body: commitBody,
        operationId: 'commitStatementImport',
        summary: 'Übernimmt Auszüge und Einlagebestätigungen als einen Undo-Schritt. Die Sitzung wird danach verworfen.',
        tags: ['statements'],
        response: {
          200: { description: 'Ergebnis der Übernahme', $ref: 'StatementCommitResult#' },
          ...errors(400, 401, 403, 404, 409),
        },
      },
    },
    async (request) => {
      const { id, importId } = request.params;
      const session = sessions.statements.get(id, importId);
      const { confirmations } = request.body;
      const result = commitStatements(db(id), sessions.history(id), () => registry.backup(id), {
        files: session.files,
        accounts: request.body.accounts,
        decisions: request.body.decisions,
        groups: request.body.groups,
        // Ohne Bestätigungen in der Sitzung und ohne Entscheidungen bleibt es beim Auszug allein.
        confirmations: session.confirmations.length > 0 || confirmations !== undefined
          ? { files: session.confirmations, decisions: confirmations ?? {} }
          : undefined,
      });
      sessions.statements.drop(id, importId);
      onRowsReset(id);
      return result;
    },
  );

  app.delete<ImportParams>(
    '/api/books/:id/statement-imports/:importId',
    {
      schema: {
        params: importParams,
        operationId: 'deleteStatementImport',
        summary: 'Verwirft eine Kontoauszug-Sitzung ohne Übernahme.',
        tags: ['statements'],
        response: { 204: { description: 'Sitzung verworfen' }, ...errors(401, 403) },
      },
    },
    async (request, reply) => {
      sessions.statements.drop(request.params.id, request.params.importId);
      onRowsReset(request.params.id);
      return reply.status(204).send();
    },
  );
};
