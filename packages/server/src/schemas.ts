import type { FastifyInstance } from 'fastify';

/** Version der API-Beschreibung. Bewusst nicht die App-Version, damit openapi.json nur bei echten API-Änderungen wechselt. */
export const API_VERSION = '1';

const nullableInt = { type: ['integer', 'null'] } as const;
const nullableString = { type: ['string', 'null'] } as const;
const categoryKind = { type: 'string', enum: ['income', 'expense', 'saving', 'transfer'] } as const;

const error = {
  $id: 'Error',
  type: 'object',
  required: ['error'],
  additionalProperties: false,
  properties: {
    error: { type: 'string' },
    // Nicht bei allen Fehlern gesetzt (z. B. 401 und 403 der Auth-Hooks).
    message: { type: 'string' },
  },
} as const;

const bookInfo = {
  $id: 'BookInfo',
  type: 'object',
  required: ['id', 'name', 'encrypted', 'open'],
  additionalProperties: false,
  properties: {
    id: { type: 'string' },
    name: { type: 'string' },
    encrypted: { type: 'boolean' },
    open: { type: 'boolean' },
  },
} as const;

const account = {
  $id: 'Account',
  type: 'object',
  required: ['id', 'name', 'archived'],
  additionalProperties: false,
  properties: {
    id: { type: 'integer' },
    name: { type: 'string' },
    archived: { type: 'boolean' },
  },
} as const;

const categoryProperties = {
  id: { type: 'integer' },
  parentId: nullableInt,
  name: { type: 'string' },
  kind: categoryKind,
  sortOrder: { type: 'integer' },
} as const;

const category = {
  $id: 'Category',
  type: 'object',
  required: ['id', 'parentId', 'name', 'kind', 'sortOrder'],
  additionalProperties: false,
  properties: categoryProperties,
} as const;

// Flach statt allOf: Fastify serialisiert mit additionalProperties:false sonst nicht zuverlässig.
const categoryNode = {
  $id: 'CategoryNode',
  type: 'object',
  required: ['id', 'parentId', 'name', 'kind', 'sortOrder', 'children'],
  additionalProperties: false,
  properties: {
    ...categoryProperties,
    children: { type: 'array', items: { $ref: 'Category#' } },
  },
} as const;

const line = {
  $id: 'Line',
  type: 'object',
  required: ['id', 'position', 'categoryId', 'amountCents', 'expression', 'linkedLineId'],
  additionalProperties: false,
  properties: {
    id: { type: 'integer' },
    position: { type: 'integer' },
    categoryId: nullableInt,
    amountCents: { type: 'integer' },
    expression: nullableString,
    linkedLineId: nullableInt,
  },
} as const;

const transaction = {
  $id: 'Transaction',
  type: 'object',
  required: ['id', 'date', 'dateIsEstimated', 'accountId', 'text', 'note', 'totalCents', 'lines', 'excelNr'],
  additionalProperties: false,
  properties: {
    id: { type: 'integer' },
    date: { type: 'string' },
    dateIsEstimated: { type: 'boolean' },
    accountId: { type: 'integer' },
    text: { type: 'string' },
    note: { type: 'string' },
    totalCents: nullableInt,
    lines: { type: 'array', items: { $ref: 'Line#' } },
    excelNr: nullableInt,
  },
} as const;

const linkRef = {
  type: 'object',
  required: ['month', 'excelNr', 'categoryId'],
  additionalProperties: false,
  properties: {
    month: { type: 'string' },
    excelNr: { type: 'integer' },
    categoryId: { type: 'integer' },
  },
} as const;

const importSource = {
  type: 'object',
  required: ['fileName', 'sheetName', 'month', 'excelNr', 'lastImported'],
  additionalProperties: false,
  properties: {
    fileName: { type: 'string' },
    sheetName: { type: 'string' },
    month: { type: 'string' },
    excelNr: { type: 'integer' },
    lastImported: { type: 'string' },
  },
} as const;

const lineInput = {
  type: 'object',
  required: ['categoryId'],
  additionalProperties: false,
  properties: {
    id: { type: 'integer' },
    categoryId: nullableInt,
    amountCents: { type: 'integer' },
    expression: nullableString,
    linkedLineId: nullableInt,
    linkRef,
  },
} as const;

const transactionInput = {
  type: 'object',
  required: ['date', 'accountId', 'text', 'lines'],
  additionalProperties: false,
  properties: {
    date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    dateIsEstimated: { type: 'boolean' },
    accountId: { type: 'integer' },
    text: { type: 'string' },
    note: { type: 'string' },
    totalCents: nullableInt,
    lines: { type: 'array', items: lineInput },
  },
} as const;

const ledgerOp = {
  $id: 'LedgerOp',
  oneOf: [
    {
      type: 'object',
      required: ['type', 'input'],
      additionalProperties: false,
      properties: { type: { const: 'create' }, input: transactionInput, source: importSource },
    },
    {
      type: 'object',
      required: ['type', 'id', 'input'],
      additionalProperties: false,
      properties: { type: { const: 'update' }, id: { type: 'integer' }, input: transactionInput, source: importSource },
    },
    {
      type: 'object',
      required: ['type', 'id'],
      additionalProperties: false,
      properties: { type: { const: 'delete' }, id: { type: 'integer' } },
    },
    {
      type: 'object',
      required: ['type', 'month', 'excelNr', 'lastImported'],
      additionalProperties: false,
      properties: {
        type: { const: 'tombstone' },
        month: { type: 'string' },
        excelNr: { type: 'integer' },
        lastImported: { type: 'string' },
      },
    },
  ],
} as const;

const historyState = {
  $id: 'HistoryState',
  type: 'object',
  required: ['canUndo', 'canRedo'],
  additionalProperties: false,
  properties: {
    canUndo: { type: 'boolean' },
    canRedo: { type: 'boolean' },
  },
} as const;

const batchResult = {
  $id: 'BatchResult',
  type: 'object',
  required: ['created', 'updated', 'deleted', 'canUndo', 'canRedo'],
  additionalProperties: false,
  properties: {
    created: { type: 'array', items: { type: 'integer' } },
    updated: { type: 'array', items: { type: 'integer' } },
    deleted: { type: 'array', items: { type: 'integer' } },
    canUndo: { type: 'boolean' },
    canRedo: { type: 'boolean' },
  },
} as const;

const ERROR_DESCRIPTIONS: Record<number, string> = {
  400: 'Ungültige Anfrage',
  401: 'Token fehlt oder ist ungültig',
  403: 'Host nicht erlaubt',
  404: 'Nicht gefunden',
  409: 'Der Zustand des Buches verhindert die Aktion',
  423: 'Buch ist verschlüsselt, Passwort fehlt',
};

/** Verweise auf die gemeinsame Error-Beschreibung für die angegebenen Statuscodes. */
export const errorResponses = (...codes: number[]) =>
  Object.fromEntries(codes.map((code) => [code, { description: ERROR_DESCRIPTIONS[code], $ref: 'Error#' }]));

export const SCHEMAS = [
  error, bookInfo, account, category, categoryNode, line, transaction, ledgerOp, batchResult, historyState,
] as const;

export function registerSchemas(app: FastifyInstance): void {
  for (const schema of SCHEMAS) app.addSchema(schema);
}
