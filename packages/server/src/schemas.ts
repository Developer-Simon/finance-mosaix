import type { FastifyInstance } from 'fastify';
import { MAX_ABS_CENTS } from '@mosaix/core/money';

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
    // Nur bei OversoldError: der Tag des ersten nicht gedeckten Verkaufs.
    date: { type: 'string' },
    // Nur bei DuplicateNameError: wovon der Name doppelt ist.
    subject: { type: 'string' },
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

const combineCheck = {
  $id: 'CombineCheck',
  type: 'object',
  required: ['combine', 'separate'],
  additionalProperties: false,
  properties: {
    // Grund, warum sich die Buchungen nicht zusammenrechnen lassen; null, wenn sie es können.
    combine: { type: ['string', 'null'], enum: ['too_few', 'account', 'month', 'transfer', 'correction', 'linked', 'deposit', null] },
    separate: { type: 'string', enum: ['hidden', 'blocked', 'ready'] },
  },
} as const;

const sideIndex = { type: 'integer', enum: [0, 1] } as const;
export const duplicateChoice = {
  type: 'object',
  required: ['date', 'account', 'amount', 'text', 'category'],
  additionalProperties: false,
  properties: { date: sideIndex, account: sideIndex, amount: sideIndex, text: sideIndex, category: sideIndex },
} as const;

const duplicatePreview = {
  $id: 'DuplicatePreview',
  type: 'object',
  required: ['block', 'grouped', 'fixed', 'preset', 'sides'],
  additionalProperties: false,
  properties: {
    // Grund, warum sich die Buchungen nicht zusammenführen lassen; null, wenn sie es können.
    block: { type: ['string', 'null'], enum: ['correction', 'transfer_pair', 'linked', 'linked_deposit', 'deposit', null] },
    grouped: { type: 'boolean' },
    fixed: {
      type: ['object', 'null'],
      required: ['side', 'reason'],
      additionalProperties: false,
      properties: { side: sideIndex, reason: { type: 'string', enum: ['linked', 'deposit'] } },
    },
    preset: duplicateChoice,
    sides: {
      type: 'array',
      items: {
        type: 'object',
        required: ['transaction', 'statement'],
        additionalProperties: false,
        properties: { transaction: { $ref: 'Transaction#' }, statement: { type: 'boolean' } },
      },
    },
  },
} as const;

const categoryKeySchema = {
  $id: 'CategoryKey',
  oneOf: [{ type: 'integer' }, { type: 'string', pattern: '^new:' }, { type: 'null' }],
} as const;

const accountKeySchema = {
  $id: 'AccountKey',
  oneOf: [{ type: 'integer' }, { type: 'string', pattern: '^new:' }],
} as const;

const importWarningCodes = [
  'text_number', 'formula_flattened', 'formula_cached', 'link_chain',
  'missing_nr', 'duplicate_nr', 'no_end_marker', 'split_ambiguous',
  'formula_no_value', 'not_a_number',
] as const;

const sheetIssue = {
  $id: 'SheetIssue',
  type: 'object',
  required: ['code', 'sheetRow', 'col'],
  additionalProperties: false,
  properties: {
    code: { type: 'string', enum: importWarningCodes },
    sheetRow: nullableInt,
    col: nullableInt,
    detail: { type: 'string' },
  },
} as const;

const categoryTarget = {
  $id: 'CategoryTarget',
  oneOf: [
    {
      type: 'object',
      required: ['categoryId'],
      additionalProperties: false,
      properties: { categoryId: { type: 'integer' } },
    },
    {
      type: 'object',
      required: ['create'],
      additionalProperties: false,
      properties: {
        create: {
          type: 'object',
          required: ['main', 'sub', 'kind'],
          additionalProperties: false,
          properties: { main: { type: 'string' }, sub: { type: 'string' }, kind: categoryKind },
        },
      },
    },
    {
      type: 'object',
      required: ['skip'],
      additionalProperties: false,
      properties: { skip: { const: true } },
    },
  ],
} as const;

const accountTarget = {
  $id: 'AccountTarget',
  oneOf: [
    {
      type: 'object',
      required: ['accountId'],
      additionalProperties: false,
      properties: { accountId: { type: 'integer' } },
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
          properties: { name: { type: 'string' } },
        },
      },
    },
  ],
} as const;

const columnProposal = {
  $id: 'ColumnProposal',
  type: 'object',
  required: ['label', 'main', 'sub', 'letters', 'target', 'source'],
  additionalProperties: false,
  properties: {
    label: { type: 'string' },
    main: { type: 'string' },
    sub: { type: 'string' },
    letters: { type: 'array', items: { type: 'string' } },
    target: { $ref: 'CategoryTarget#' },
    source: { type: 'string', enum: ['saved', 'name', 'new'] },
  },
} as const;

const accountProposal = {
  $id: 'AccountProposal',
  type: 'object',
  required: ['name', 'target', 'source'],
  additionalProperties: false,
  properties: {
    name: nullableString,
    target: { $ref: 'AccountTarget#' },
    source: { type: 'string', enum: ['name', 'saved', 'new', 'default'] },
  },
} as const;

const bankTarget = {
  $id: 'BankTarget',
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
          required: ['name', 'account'],
          additionalProperties: false,
          properties: {
            name: { type: 'string' },
            // null steht im Typ selbst: Ajv würde null sonst in einem anderen Zweig umwandeln.
            account: { anyOf: [{ type: ['integer', 'null'] }, { type: 'string', pattern: '^new:' }] },
          },
        },
      },
    },
    {
      type: 'object',
      required: ['skip'],
      additionalProperties: false,
      properties: { skip: { const: true } },
    },
  ],
} as const;

const bankProposal = {
  $id: 'BankProposal',
  type: 'object',
  required: ['name', 'target', 'source'],
  additionalProperties: false,
  properties: {
    name: { type: 'string' },
    target: { $ref: 'BankTarget#' },
    source: { type: 'string', enum: ['saved', 'name', 'new'] },
  },
} as const;

const depositTarget = {
  $id: 'DepositTarget',
  oneOf: [
    {
      type: 'object',
      required: ['depositId'],
      additionalProperties: false,
      properties: { depositId: { type: 'integer' } },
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
          properties: {
            name: { type: 'string' },
            terms: {
              type: 'object',
              required: ['principalCents', 'rateMilli', 'start', 'months', 'mode'],
              additionalProperties: false,
              properties: {
                principalCents: { type: 'integer' },
                rateMilli: { type: 'integer' },
                start: { type: 'string' },
                months: { type: 'integer' },
                mode: { type: 'string', enum: ['end', 'compound', 'payout'] },
              },
            },
          },
        },
      },
    },
    {
      type: 'object',
      required: ['skip'],
      additionalProperties: false,
      properties: { skip: { const: true } },
    },
    {
      type: 'object',
      required: ['savingsAccountId'],
      additionalProperties: false,
      properties: { savingsAccountId: { type: 'integer' } },
    },
    {
      type: 'object',
      required: ['depositIds'],
      additionalProperties: false,
      properties: { depositIds: { type: 'array', minItems: 2, items: { type: 'integer' } } },
    },
    {
      type: 'object',
      required: ['createSavings'],
      additionalProperties: false,
      properties: { createSavings: { const: true } },
    },
  ],
} as const;

const depositProposal = {
  $id: 'DepositProposal',
  type: 'object',
  required: ['name', 'target', 'source', 'sheet', 'cents'],
  additionalProperties: false,
  properties: {
    name: { type: 'string' },
    sheet: { type: 'string' },
    cents: { type: 'integer' },
    target: { $ref: 'DepositTarget#' },
    source: { type: 'string', enum: ['saved', 'name', 'savings', 'new'] },
  },
} as const;

const balanceValue = {
  $id: 'BalanceValue',
  type: 'object',
  required: ['cents', 'expression'],
  additionalProperties: false,
  properties: { cents: { type: 'integer' }, expression: nullableString },
} as const;

const importSheet = {
  $id: 'ImportSheet',
  type: 'object',
  required: ['name', 'month', 'hidden', 'rows', 'issues'],
  additionalProperties: false,
  properties: {
    name: { type: 'string' },
    month: nullableString,
    hidden: { type: 'boolean' },
    rows: { type: 'integer' },
    issues: { type: 'array', items: { $ref: 'SheetIssue#' } },
  },
} as const;

const importSession = {
  $id: 'ImportSession',
  type: 'object',
  required: [
    'importId', 'fileName', 'sheets', 'skipped', 'columns', 'accounts', 'bankAccounts', 'deposits', 'depositOptions', 'savingsOptions',
    'positions', 'securityOptions', 'depotOptions',
  ],
  additionalProperties: false,
  properties: {
    importId: { type: 'string' },
    fileName: { type: 'string' },
    sheets: { type: 'array', items: { $ref: 'ImportSheet#' } },
    skipped: {
      type: 'array',
      items: {
        type: 'object',
        required: ['name', 'reason'],
        additionalProperties: false,
        properties: { name: { type: 'string' }, reason: { type: 'string', enum: ['no_ledger', 'empty'] } },
      },
    },
    columns: { type: 'array', items: { $ref: 'ColumnProposal#' } },
    accounts: { type: 'array', items: { $ref: 'AccountProposal#' } },
    bankAccounts: { type: 'array', items: { $ref: 'BankProposal#' } },
    deposits: { type: 'array', items: { $ref: 'DepositProposal#' } },
    depositOptions: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'name'],
        additionalProperties: false,
        properties: { id: { type: 'integer' }, name: { type: 'string' } },
      },
    },
    savingsOptions: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'name'],
        additionalProperties: false,
        properties: { id: { type: 'integer' }, name: { type: 'string' } },
      },
    },
    positions: { type: 'array', items: { $ref: 'PositionProposal#' } },
    securityOptions: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'name'],
        additionalProperties: false,
        properties: { id: { type: 'integer' }, name: { type: 'string' } },
      },
    },
    depotOptions: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'name'],
        additionalProperties: false,
        properties: { id: { type: 'integer' }, name: { type: 'string' }, archived: { type: 'boolean' } },
      },
    },
  },
} as const;

const canonLine = {
  $id: 'CanonLine',
  type: 'object',
  required: ['category', 'cents', 'expression', 'link'],
  additionalProperties: false,
  properties: {
    category: { $ref: 'CategoryKey#' },
    cents: { type: 'integer' },
    expression: nullableString,
    link: nullableString,
  },
} as const;

const canonRow = {
  $id: 'CanonRow',
  type: 'object',
  required: ['text', 'account', 'totalCents', 'lines'],
  additionalProperties: false,
  properties: {
    text: { type: 'string' },
    account: { $ref: 'AccountKey#' },
    totalCents: nullableInt,
    lines: { type: 'array', items: { $ref: 'CanonLine#' } },
  },
} as const;

const diffActions = ['add', 'skip', 'ignore', 'take_excel', 'keep_app', 'keep', 'delete', 'end'] as const;
// Verknüpfung mit einer Buchung aus einem Auszug oder einer Korrektur: `link:<id>`.
const LINK_PATTERN = '^link:\\d+$';
const diffStatuses = ['new', 'unchanged', 'excel_changed', 'app_changed', 'conflict', 'missing_in_excel'] as const;

const diffRow = {
  $id: 'DiffRow',
  type: 'object',
  required: [
    'key', 'sheet', 'month', 'excelNr', 'transactionId', 'status', 'renumbered', 'previouslyDeleted', 'adopted',
    'excel', 'app', 'base', 'defaultAction', 'allowed',
  ],
  additionalProperties: false,
  properties: {
    key: { type: 'string' },
    sheet: { type: 'string' },
    month: { type: 'string' },
    excelNr: nullableInt,
    transactionId: nullableInt,
    status: { type: 'string', enum: diffStatuses },
    renumbered: { type: 'boolean' },
    previouslyDeleted: { type: 'boolean' },
    adopted: { type: 'boolean' },
    correction: { const: true },
    split: { const: true },
    links: {
      type: 'array',
      items: {
        type: 'object',
        required: ['transactionId', 'date', 'text', 'correction'],
        additionalProperties: false,
        properties: {
          transactionId: { type: 'integer' },
          date: { type: 'string' },
          text: { type: 'string' },
          correction: { type: 'boolean' },
        },
      },
    },
    excel: { anyOf: [{ $ref: 'CanonRow#' }, { type: 'null' }] },
    app: { anyOf: [{ $ref: 'CanonRow#' }, { type: 'null' }] },
    base: { anyOf: [{ $ref: 'CanonRow#' }, { type: 'null' }] },
    defaultAction: { anyOf: [{ type: 'string', enum: diffActions }, { type: 'string', pattern: LINK_PATTERN }, { type: 'null' }] },
    allowed: { type: 'array', items: { type: 'string', enum: diffActions } },
  },
} as const;

const balanceDiffRow = {
  $id: 'BalanceDiffRow',
  type: 'object',
  required: ['key', 'name', 'bankAccountId', 'status', 'excel', 'app', 'base', 'defaultAction', 'allowed'],
  additionalProperties: false,
  properties: {
    key: { type: 'string' },
    name: { type: 'string' },
    bankAccountId: nullableInt,
    status: { type: 'string', enum: diffStatuses },
    excel: { anyOf: [{ $ref: 'BalanceValue#' }, { type: 'null' }] },
    app: { anyOf: [{ $ref: 'BalanceValue#' }, { type: 'null' }] },
    base: { anyOf: [{ $ref: 'BalanceValue#' }, { type: 'null' }] },
    defaultAction: { type: ['string', 'null'], enum: [...diffActions, null] },
    allowed: { type: 'array', items: { type: 'string', enum: diffActions } },
  },
} as const;

const depositDiffRow = {
  $id: 'DepositDiffRow',
  type: 'object',
  required: ['key', 'name', 'depositId', 'status', 'excel', 'app', 'base', 'defaultAction', 'allowed'],
  additionalProperties: false,
  properties: {
    key: { type: 'string' },
    name: { type: 'string' },
    depositId: nullableInt,
    status: { type: 'string', enum: diffStatuses },
    excel: { anyOf: [{ $ref: 'BalanceValue#' }, { type: 'null' }] },
    app: { anyOf: [{ $ref: 'BalanceValue#' }, { type: 'null' }] },
    base: { anyOf: [{ $ref: 'BalanceValue#' }, { type: 'null' }] },
    defaultAction: { type: ['string', 'null'], enum: [...diffActions, null] },
    allowed: { type: 'array', items: { type: 'string', enum: diffActions } },
    outside: { const: true },
    diffCents: { type: 'integer' },
    suggested: { type: 'string', enum: ['interest', 'flow'] },
    parts: { type: 'array', items: { $ref: 'SumPart#' } },
    assign: nullableInt,
  },
} as const;

const sumPart = {
  $id: 'SumPart',
  type: 'object',
  required: ['depositId', 'name', 'cents', 'eligible'],
  additionalProperties: false,
  properties: {
    depositId: { type: 'integer' },
    name: { type: 'string' },
    cents: { type: 'integer' },
    eligible: { type: 'boolean' },
  },
} as const;

const sheetDiff = {
  $id: 'SheetDiff',
  type: 'object',
  required: ['sheet', 'month', 'rows', 'counts', 'balances', 'deposits'],
  additionalProperties: false,
  properties: {
    sheet: { type: 'string' },
    month: { type: 'string' },
    rows: { type: 'array', items: { $ref: 'DiffRow#' } },
    balances: { type: 'array', items: { $ref: 'BalanceDiffRow#' } },
    deposits: { type: 'array', items: { $ref: 'DepositDiffRow#' } },
    counts: {
      type: 'object',
      required: [...diffStatuses, 'ignored'],
      additionalProperties: false,
      properties: Object.fromEntries([...diffStatuses, 'ignored'].map((key) => [key, { type: 'integer' }])),
    },
  },
} as const;

// Aktionen des Depot-Abgleichs: estimate, leave, reset, keep, take_excel, keep_app oder booking:<Id | row:Schlüssel>.
export const PORTFOLIO_ACTION_PATTERN = '^(estimate|gift|leave|reset|keep|take_excel|keep_app|booking:(\\d+|row:.+))$';
const portfolioAction = { type: 'string', pattern: PORTFOLIO_ACTION_PATTERN } as const;

const positionTarget = {
  $id: 'PositionTarget',
  oneOf: [
    {
      type: 'object',
      required: ['securityId'],
      additionalProperties: false,
      properties: { securityId: { type: 'integer' } },
    },
    {
      type: 'object',
      required: ['create'],
      additionalProperties: false,
      properties: {
        create: {
          type: 'object',
          required: ['name', 'depot'],
          additionalProperties: false,
          properties: {
            name: { type: 'string' },
            // null zuerst: sonst macht die Typumwandlung aus null die Depot-Id 0.
            depot: { anyOf: [{ type: 'null' }, { type: 'integer' }, { type: 'string', pattern: '^new:.+$' }] },
          },
        },
      },
    },
    {
      type: 'object',
      required: ['skip'],
      additionalProperties: false,
      properties: { skip: { const: true } },
    },
  ],
} as const;

const positionProposal = {
  $id: 'PositionProposal',
  type: 'object',
  required: ['key', 'name', 'code', 'sheets', 'target', 'source'],
  additionalProperties: false,
  properties: {
    key: { type: 'string' },
    name: { type: 'string' },
    code: nullableString,
    sheets: { type: 'array', items: { type: 'string' } },
    target: { $ref: 'PositionTarget#' },
    source: { type: 'string', enum: ['saved', 'name', 'new'] },
  },
} as const;

const quantityRow = {
  $id: 'QuantityRow',
  type: 'object',
  required: ['key', 'month', 'side', 'from', 'to', 'rest', 'priceMicro', 'amountCents', 'evidence', 'note', 'defaultAction', 'allowed'],
  additionalProperties: false,
  properties: {
    key: { type: 'string' },
    month: { type: 'string' },
    side: { type: 'string', enum: ['buy', 'sell'] },
    from: { type: 'integer' },
    to: { type: 'integer' },
    rest: { type: 'integer' },
    priceMicro: nullableInt,
    amountCents: nullableInt,
    evidence: {
      type: 'array',
      items: {
        type: 'object',
        required: ['ref', 'date', 'text', 'cents'],
        additionalProperties: false,
        properties: {
          ref: { anyOf: [{ type: 'integer' }, { type: 'string', pattern: '^row:.+$' }] },
          date: { type: 'string' },
          text: { type: 'string' },
          cents: { type: 'integer' },
        },
      },
    },
    note: { type: ['string', 'null'], enum: ['bridge', 'maybe_sold', 'left', null] },
    defaultAction: { anyOf: [portfolioAction, { type: 'null' }] },
    allowed: { type: 'array', items: portfolioAction },
  },
} as const;

const priceRow = {
  $id: 'PriceRow',
  type: 'object',
  required: ['key', 'month', 'status', 'excelMicro', 'appMicro', 'defaultAction', 'allowed'],
  additionalProperties: false,
  properties: {
    key: { type: 'string' },
    month: { type: 'string' },
    status: { type: 'string', enum: diffStatuses },
    excelMicro: { type: 'integer' },
    appMicro: nullableInt,
    defaultAction: { type: ['string', 'null'], enum: ['take_excel', 'keep_app', null] },
    allowed: { type: 'array', items: { type: 'string', enum: ['take_excel', 'keep_app'] } },
  },
} as const;

const positionReview = {
  $id: 'PositionReview',
  type: 'object',
  required: ['id', 'name', 'opening', 'openingMove', 'quantities', 'prices', 'problem'],
  additionalProperties: false,
  properties: {
    id: { type: 'string' },
    name: { type: 'string' },
    opening: {
      anyOf: [
        {
          type: 'object',
          required: ['month', 'quantity'],
          additionalProperties: false,
          properties: { month: { type: 'string' }, quantity: { type: 'integer' } },
        },
        { type: 'null' },
      ],
    },
    openingMove: {
      anyOf: [
        {
          type: 'object',
          required: ['key', 'from', 'to', 'allowed'],
          additionalProperties: false,
          properties: {
            key: { type: 'string' },
            from: { type: 'string' },
            to: { type: 'string' },
            allowed: { type: 'array', items: { type: 'string', enum: ['reset', 'keep'] } },
          },
        },
        { type: 'null' },
      ],
    },
    quantities: { type: 'array', items: { $ref: 'QuantityRow#' } },
    prices: { type: 'array', items: { $ref: 'PriceRow#' } },
    problem: {
      anyOf: [
        {
          type: 'object',
          required: ['code', 'date'],
          additionalProperties: false,
          properties: { code: { const: 'oversold' }, date: { type: 'string' } },
        },
        { type: 'null' },
      ],
    },
  },
} as const;

const portfolioReview = {
  $id: 'PortfolioReview',
  type: 'object',
  required: ['positions', 'trades', 'prices'],
  additionalProperties: false,
  properties: {
    positions: { type: 'array', items: { $ref: 'PositionReview#' } },
    trades: { type: 'integer' },
    prices: { type: 'integer' },
  },
} as const;

const commitResult = {
  $id: 'CommitResult',
  type: 'object',
  required: ['created', 'updated', 'deleted', 'ignored', 'skipped', 'balances', 'deposits', 'trades', 'prices', 'backupFile', 'canUndo', 'canRedo'],
  additionalProperties: false,
  properties: {
    created: { type: 'integer' },
    updated: { type: 'integer' },
    deleted: { type: 'integer' },
    ignored: { type: 'integer' },
    skipped: { type: 'integer' },
    balances: { type: 'integer' },
    deposits: { type: 'integer' },
    trades: { type: 'integer' },
    prices: { type: 'integer' },
    backupFile: { type: 'string' },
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

const cents = { type: 'integer' } as const;
const monthPattern = { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$' } as const;

const totals = {
  $id: 'Totals',
  type: 'object',
  required: ['incomeCents', 'expenseCents', 'investedCents'],
  additionalProperties: false,
  properties: { incomeCents: cents, expenseCents: cents, investedCents: cents },
} as const;

const monthTotals = {
  $id: 'MonthTotals',
  type: 'object',
  required: ['month', 'incomeCents', 'expenseCents', 'investedCents'],
  additionalProperties: false,
  properties: { month: monthPattern, incomeCents: cents, expenseCents: cents, investedCents: cents },
} as const;

const breakdownGroup = {
  $id: 'BreakdownGroup',
  type: 'object',
  required: ['categoryId', 'name', 'cents', 'children'],
  additionalProperties: false,
  properties: {
    categoryId: nullableInt,
    name: { type: 'string' },
    cents,
    children: {
      type: 'array',
      items: {
        type: 'object',
        required: ['categoryId', 'name', 'cents'],
        additionalProperties: false,
        properties: { categoryId: nullableInt, name: { type: 'string' }, cents },
      },
    },
  },
} as const;

// Flach statt allOf, wie bei CategoryNode.
const overviewReport = {
  $id: 'OverviewReport',
  type: 'object',
  required: ['month', 'current', 'previous', 'months', 'breakdown', 'balance'],
  additionalProperties: false,
  properties: {
    month: monthPattern,
    current: { $ref: 'Totals#' },
    previous: { $ref: 'Totals#' },
    months: { type: 'array', items: { $ref: 'MonthTotals#' } },
    breakdown: { type: 'array', items: { $ref: 'BreakdownGroup#' } },
    balance: { anyOf: [{ $ref: 'BalanceSummary#' }, { type: 'null' }] },
  },
} as const;

const trendPoint = {
  $id: 'TrendPoint',
  type: 'object',
  required: ['month', 'incomeCents', 'expenseCents', 'investedCents', 'savedCents', 'savingsRate', 'cumulativeSavedCents'],
  additionalProperties: false,
  properties: {
    month: monthPattern,
    incomeCents: cents,
    expenseCents: cents,
    investedCents: cents,
    savedCents: cents,
    savingsRate: { type: ['number', 'null'] },
    cumulativeSavedCents: cents,
  },
} as const;

const dataMonths = {
  $id: 'DataMonths',
  type: 'object',
  required: ['months'],
  additionalProperties: false,
  properties: { months: { type: 'array', items: { type: 'string' } } },
} as const;

const trendReport = {
  $id: 'TrendReport',
  type: 'object',
  required: ['points'],
  additionalProperties: false,
  properties: { points: { type: 'array', items: { $ref: 'TrendPoint#' } } },
} as const;

const wealthItem = {
  $id: 'WealthItem',
  type: 'object',
  required: ['layer', 'id', 'name', 'cents', 'carried', 'dueSince'],
  additionalProperties: false,
  properties: {
    layer: { type: 'string', enum: ['cash', 'savings', 'deposit'] },
    id: { type: 'integer' },
    name: { type: 'string' },
    cents,
    carried: nullableString,
    dueSince: nullableString,
  },
} as const;

const wealthPoint = {
  $id: 'WealthPoint',
  type: 'object',
  required: ['month', 'cashCents', 'savingsCents', 'depositCents', 'portfolioCents', 'portfolio', 'cashCarried', 'savingsCarried', 'deltaCents', 'averageExpenseCents', 'items'],
  additionalProperties: false,
  properties: {
    month: monthPattern,
    cashCents: cents,
    savingsCents: cents,
    depositCents: cents,
    portfolioCents: cents,
    portfolio: {
      type: 'object',
      required: ['positions', 'carriedPrices', 'unpriced'],
      additionalProperties: false,
      properties: { positions: { type: 'integer' }, carriedPrices: { type: 'integer' }, unpriced: { type: 'integer' } },
    },
    cashCarried: { type: 'boolean' },
    savingsCarried: { type: 'boolean' },
    deltaCents: nullableInt,
    averageExpenseCents: nullableInt,
    items: { type: 'array', items: { $ref: 'WealthItem#' } },
  },
} as const;

const wealthChange = {
  $id: 'WealthChange',
  type: 'object',
  required: ['from', 'to', 'savedCents', 'interestCents', 'investedCents', 'transferCents', 'priceCents', 'newCents', 'newNames', 'unexplainedCents', 'totalCents'],
  additionalProperties: false,
  properties: {
    from: monthPattern,
    to: monthPattern,
    savedCents: cents,
    interestCents: cents,
    investedCents: cents,
    transferCents: cents,
    priceCents: cents,
    newCents: cents,
    newNames: { type: 'array', items: { type: 'string' } },
    unexplainedCents: cents,
    totalCents: cents,
  },
} as const;

const wealthReport = {
  $id: 'WealthReport',
  type: 'object',
  required: ['points', 'change', 'recorded', 'hasDeposits', 'hasPortfolio'],
  additionalProperties: false,
  properties: {
    recorded: { type: 'boolean' },
    hasDeposits: { type: 'boolean' },
    hasPortfolio: { type: 'boolean' },
    points: { type: 'array', items: { $ref: 'WealthPoint#' } },
    change: { anyOf: [{ $ref: 'WealthChange#' }, { type: 'null' }] },
  },
} as const;

const cashFlow = {
  $id: 'CashFlow',
  type: 'object',
  required: ['incomeCents', 'reservesCents', 'groups', 'investedCents', 'keptCents'],
  additionalProperties: false,
  properties: {
    incomeCents: cents,
    reservesCents: cents,
    groups: { type: 'array', items: { $ref: 'BreakdownGroup#' } },
    investedCents: cents,
    keptCents: cents,
  },
} as const;

const exportWarning = {
  $id: 'ExportWarning',
  type: 'object',
  required: ['code', 'month', 'count'],
  additionalProperties: false,
  properties: {
    code: {
      type: 'string',
      enum: ['uncategorized', 'extra_column', 'lines_merged', 'link_flattened', 'no_opening_balance'],
    },
    month: nullableString,
    count: { type: 'integer' },
  },
} as const;

const exportSummarySchema = {
  $id: 'ExportSummary',
  type: 'object',
  required: ['fileName', 'year', 'withBookings', 'sheets', 'bookings', 'warnings'],
  additionalProperties: false,
  properties: {
    fileName: { type: 'string' },
    year: { type: 'integer' },
    withBookings: { type: 'boolean' },
    sheets: {
      type: 'array',
      items: {
        type: 'object',
        required: ['name', 'month', 'bookings'],
        additionalProperties: false,
        properties: { name: { type: 'string' }, month: monthPattern, bookings: cents },
      },
    },
    bookings: cents,
    warnings: { type: 'array', items: { $ref: 'ExportWarning#' } },
  },
} as const;

const bankKind = { type: 'string', enum: ['giro', 'savings', 'broker_cash'] } as const;

export const rateChangeSchema = {
  type: 'object',
  required: ['from', 'rateMilli'],
  additionalProperties: false,
  properties: {
    from: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    rateMilli: { type: 'integer', minimum: 0, maximum: 100000 },
  },
} as const;

/** Bankkonto-Id, 'none' = kein Zins, null = automatisch. */
// null steht im ersten Typ selbst: sonst macht die Typumwandlung aus null die Bankkonto-Id 0 (und aus 0 null).
export const interestMarkSchema = { anyOf: [{ type: ['integer', 'null'] }, { type: 'string', enum: ['none'] }] } as const;

const interestBooking = {
  $id: 'InterestBooking',
  type: 'object',
  required: ['transactionId', 'date', 'text', 'cents'],
  additionalProperties: false,
  properties: {
    transactionId: { type: 'integer' }, date: { type: 'string' }, text: { type: 'string' }, cents: { type: 'integer' },
  },
} as const;

const interestChoice = {
  $id: 'InterestChoice',
  type: 'object',
  required: ['allowed', 'mark', 'accounts'],
  additionalProperties: false,
  properties: {
    allowed: { type: 'boolean' },
    mark: interestMarkSchema,
    accounts: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'name'],
        additionalProperties: false,
        properties: { id: { type: 'integer' }, name: { type: 'string' } },
      },
    },
  },
} as const;

const bankAccount = {
  $id: 'BankAccount',
  type: 'object',
  required: ['id', 'name', 'iban', 'institution', 'kind', 'accountId', 'sortOrder', 'archived', 'rateMilli', 'rateChanges'],
  additionalProperties: false,
  properties: {
    id: { type: 'integer' },
    name: { type: 'string' },
    iban: nullableString,
    institution: nullableString,
    kind: bankKind,
    accountId: nullableInt,
    sortOrder: { type: 'integer' },
    archived: { type: 'boolean' },
    rateMilli: nullableInt,
    rateChanges: { type: 'array', items: rateChangeSchema },
  },
} as const;

const transferCategory = {
  $id: 'TransferCategory',
  type: 'object',
  required: ['categoryId'],
  additionalProperties: false,
  properties: { categoryId: nullableInt },
} as const;

const mergePreview = {
  $id: 'MergePreview',
  type: 'object',
  required: ['differing'],
  additionalProperties: false,
  properties: {
    differing: {
      type: 'array',
      items: {
        type: 'object',
        required: ['month', 'sourceCents', 'targetCents'],
        additionalProperties: false,
        properties: { month: monthPattern, sourceCents: cents, targetCents: cents },
      },
    },
  },
} as const;

const balanceSummary = {
  $id: 'BalanceSummary',
  type: 'object',
  required: ['recorded', 'expected', 'diffCents'],
  additionalProperties: false,
  properties: { recorded: { type: 'integer' }, expected: { type: 'integer' }, diffCents: nullableInt },
} as const;

const bankRow = {
  $id: 'BankRow',
  type: 'object',
  required: ['bankAccountId', 'name', 'kind', 'cents', 'expression', 'source', 'statementCents'],
  additionalProperties: false,
  properties: {
    bankAccountId: { type: 'integer' },
    name: { type: 'string' },
    kind: bankKind,
    cents: nullableInt,
    expression: nullableString,
    source: { type: ['string', 'null'], enum: ['manual', 'excel', 'statement', null] },
    statementCents: nullableInt,
  },
} as const;

const balanceCorrection = {
  $id: 'BalanceCorrection',
  type: 'object',
  required: ['transactionId', 'cents', 'text', 'categoryId'],
  additionalProperties: false,
  properties: { transactionId: { type: 'integer' }, cents: { type: 'integer' }, text: { type: 'string' }, categoryId: nullableInt },
} as const;

const balanceGroup = {
  $id: 'BalanceGroup',
  type: 'object',
  required: ['accountId', 'name', 'recorded', 'expected', 'rows', 'bankCents', 'bookedCents', 'diffCents', 'correction'],
  additionalProperties: false,
  properties: {
    accountId: { type: 'integer' },
    name: { type: 'string' },
    recorded: { type: 'integer' },
    expected: { type: 'integer' },
    rows: { type: 'array', items: { $ref: 'BankRow#' } },
    bankCents: cents,
    bookedCents: nullableInt,
    diffCents: nullableInt,
    correction: { anyOf: [{ $ref: 'BalanceCorrection#' }, { type: 'null' }] },
  },
} as const;

const pendingCorrection = {
  $id: 'PendingCorrection',
  type: 'object',
  required: ['transactionId', 'date', 'accountId', 'cents'],
  additionalProperties: false,
  properties: { transactionId: { type: 'integer' }, date: { type: 'string' }, accountId: { type: 'integer' }, cents: cents },
} as const;

const balanceReport = {
  $id: 'BalanceReport',
  type: 'object',
  required: [
    'month', 'groups', 'unassigned', 'total', 'splitMonth', 'perAccount', 'canSplit', 'jump', 'pending', 'correctionCategoryId',
    'needsSplit',
  ],
  additionalProperties: false,
  properties: {
    month: monthPattern,
    groups: { type: 'array', items: { $ref: 'BalanceGroup#' } },
    unassigned: { type: 'array', items: { $ref: 'BankRow#' } },
    total: {
      type: 'object',
      required: ['recorded', 'expected', 'bankCents', 'bookedCents', 'diffCents'],
      additionalProperties: false,
      properties: {
        recorded: { type: 'integer' },
        expected: { type: 'integer' },
        bankCents: cents,
        bookedCents: cents,
        diffCents: nullableInt,
      },
    },
    splitMonth: nullableString,
    perAccount: { type: 'boolean' },
    canSplit: { type: 'boolean' },
    jump: {
      anyOf: [
        {
          type: 'object',
          required: ['cents', 'accountName'],
          additionalProperties: false,
          properties: { cents: cents, accountName: { type: 'string' } },
        },
        { type: 'null' },
      ],
    },
    pending: { type: 'array', items: { $ref: 'PendingCorrection#' } },
    correctionCategoryId: nullableInt,
    needsSplit: { type: 'boolean' },
  },
} as const;

const splitProposal = {
  $id: 'SplitProposal',
  type: 'object',
  required: ['month', 'amounts', 'remainderAccountId'],
  additionalProperties: false,
  properties: {
    month: monthPattern,
    amounts: {
      type: 'array',
      items: {
        type: 'object',
        required: ['accountId', 'name', 'cents'],
        additionalProperties: false,
        properties: { accountId: { type: 'integer' }, name: { type: 'string' }, cents: cents },
      },
    },
    remainderAccountId: nullableInt,
  },
} as const;

const statementRejection = {
  $id: 'StatementRejection',
  type: 'object',
  required: ['reason', 'page', 'line'],
  additionalProperties: false,
  properties: {
    reason: {
      type: 'string',
      enum: ['not_pdf', 'damaged', 'encrypted', 'no_text', 'unsupported', 'truncated', 'balance_mismatch', 'unreadable_line', 'term_mismatch', 'document_mismatch'],
    },
    page: nullableInt,
    line: nullableInt,
  },
} as const;

const statementFileResult = {
  $id: 'StatementFileResult',
  type: 'object',
  required: ['fileName', 'accepted', 'accounts', 'rejection', 'draft', 'confirmation', 'document'],
  additionalProperties: false,
  properties: {
    fileName: { type: 'string' },
    accepted: { type: 'boolean' },
    // Nur bei einem Broker-Beleg: die Eckdaten; die Datei selbst wird nicht gespeichert.
    document: { anyOf: [{ $ref: 'DocumentSummary#' }, { type: 'null' }] },
    accounts: {
      type: 'array',
      items: {
        type: 'object',
        required: ['iban', 'name', 'from', 'to', 'lines'],
        additionalProperties: false,
        properties: {
          iban: { type: 'string' },
          name: { type: 'string' },
          from: { type: 'string' },
          to: { type: 'string' },
          lines: { type: 'integer' },
        },
      },
    },
    rejection: { anyOf: [{ $ref: 'StatementRejection#' }, { type: 'null' }] },
    // Nur bei Summenfehler: der Auszug mit Salden, die der Nutzer korrigieren und annehmen kann.
    draft: {
      anyOf: [
        {
          type: 'object',
          required: ['sha256', 'accounts'],
          additionalProperties: false,
          properties: {
            sha256: { type: 'string' },
            accounts: {
              type: 'array',
              items: {
                type: 'object',
                required: ['iban', 'name', 'from', 'to', 'lines', 'openingCents', 'closingCents', 'sumCents'],
                additionalProperties: false,
                properties: {
                  iban: { type: 'string' },
                  name: { type: 'string' },
                  from: { type: 'string' },
                  to: { type: 'string' },
                  lines: { type: 'integer' },
                  openingCents: { type: 'integer' },
                  closingCents: { type: 'integer' },
                  sumCents: { type: 'integer' },
                },
              },
            },
          },
        },
        { type: 'null' },
      ],
    },
    // Nur bei einer Einlagebestätigung: Kennung der Sitzung und die Eckdaten; die Datei selbst wird nicht gespeichert.
    confirmation: {
      anyOf: [
        {
          type: 'object',
          required: ['key', 'bank', 'principalCents', 'maturity'],
          additionalProperties: false,
          properties: {
            key: { type: 'string' },
            bank: { type: 'string' },
            principalCents: { type: 'integer' },
            maturity: { type: 'string' },
          },
        },
        { type: 'null' },
      ],
    },
  },
} as const;

const statementAccountProposal = {
  $id: 'StatementAccountProposal',
  type: 'object',
  required: ['iban', 'name', 'institution', 'kind', 'accountByKind', 'bankAccountId', 'bank', 'account', 'withoutIban', 'banks', 'settled'],
  additionalProperties: false,
  properties: {
    iban: { type: 'string' },
    name: { type: 'string' },
    institution: { type: 'string' },
    kind: { type: ['string', 'null'], enum: ['giro', 'savings', 'broker_cash', null] },
    // Vorschlag je Art: Buchungskonto, `new:<Name>` oder null.
    accountByKind: {
      type: 'object',
      required: ['giro', 'savings', 'broker_cash'],
      additionalProperties: false,
      properties: {
        giro: { anyOf: [{ type: 'integer' }, { type: 'string' }, { type: 'null' }] },
        savings: { anyOf: [{ type: 'integer' }, { type: 'string' }, { type: 'null' }] },
        broker_cash: { anyOf: [{ type: 'integer' }, { type: 'string' }, { type: 'null' }] },
      },
    },
    bankAccountId: nullableInt,
    bank: {
      type: 'object',
      additionalProperties: false,
      properties: {
        bankAccountId: { type: 'integer' },
        create: {
          type: 'object',
          required: ['name', 'kind'],
          additionalProperties: false,
          properties: {
            name: { type: 'string' },
            kind: { type: ['string', 'null'], enum: ['giro', 'savings', 'broker_cash', null] },
          },
        },
      },
    },
    // Ganze Zahl = Buchungskonto, `new:<Name>` = neu anlegen, null = Auswahl nötig.
    account: { anyOf: [{ type: 'integer' }, { type: 'string' }, { type: 'null' }] },
    withoutIban: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'name', 'accountId'],
        additionalProperties: false,
        properties: { id: { type: 'integer' }, name: { type: 'string' }, accountId: nullableInt },
      },
    },
    banks: {
      type: 'array',
      items: {
        type: 'object',
        required: ['name', 'accountId'],
        additionalProperties: false,
        properties: { name: { type: 'string' }, accountId: nullableInt },
      },
    },
    settled: { type: 'boolean' },
  },
} as const;

const statementCandidate = {
  type: 'object',
  required: ['transactionId', 'date', 'text', 'excelNr'],
  additionalProperties: false,
  properties: {
    transactionId: { type: 'integer' },
    date: { type: 'string' },
    text: { type: 'string' },
    excelNr: nullableInt,
  },
} as const;

// Herkunft eines Vorschlags; count, text und word nur bei den Stufen, die sie liefern.
const suggestionSource = {
  $id: 'SuggestionSource',
  type: 'object',
  required: ['kind'],
  additionalProperties: false,
  properties: {
    kind: { type: 'string', enum: ['rule', 'learned', 'excel', 'booking', 'keyword', 'assistant'] },
    count: { type: 'integer' },
    text: { type: 'string' },
    word: { type: 'string' },
  },
} as const;

const suggestion = {
  $id: 'Suggestion',
  type: 'object',
  required: ['text', 'textSource', 'categoryId', 'categorySource'],
  additionalProperties: false,
  properties: {
    text: { type: 'string' },
    textSource: { anyOf: [{ $ref: 'SuggestionSource#' }, { type: 'null' }] },
    categoryId: nullableInt,
    categorySource: { anyOf: [{ $ref: 'SuggestionSource#' }, { type: 'null' }] },
  },
} as const;

const statementRow = {
  $id: 'StatementRow',
  type: 'object',
  required: [
    'key', 'previous', 'sourceId', 'bookingDate', 'valueDate', 'cents', 'counterparty', 'counterpartyIban',
    'operation', 'purpose', 'rawText', 'text', 'party', 'suggestionsOff', 'suggestion', 'ownTransfer', 'candidates', 'containedIn', 'partners', 'booking', 'partner', 'open',
  ],
  additionalProperties: false,
  properties: {
    key: { type: 'string' },
    previous: { anyOf: [{ type: 'string', enum: ['deleted', 'skipped'] }, { type: 'null' }] },
    sourceId: nullableInt,
    bookingDate: { type: 'string' },
    valueDate: { type: 'string' },
    cents: { type: 'integer' },
    counterparty: nullableString,
    counterpartyIban: nullableString,
    operation: { type: 'string' },
    purpose: { type: 'string' },
    rawText: { type: 'string' },
    text: { type: 'string' },
    party: { type: 'string' },
    suggestionsOff: { type: 'boolean' },
    suggestion: { $ref: 'Suggestion#' },
    ownTransfer: { type: 'boolean' },
    candidates: { type: 'array', items: statementCandidate },
    containedIn: { anyOf: [statementCandidate, { type: 'null' }] },
    partners: {
      type: 'array',
      items: {
        type: 'object',
        required: ['key', 'iban', 'date', 'text'],
        additionalProperties: false,
        properties: { key: { type: 'string' }, iban: { type: 'string' }, date: { type: 'string' }, text: { type: 'string' } },
      },
    },
    booking: {
      anyOf: [
        { type: 'string', enum: ['new', 'skip'] },
        {
          type: 'object',
          required: ['link'],
          additionalProperties: false,
          properties: { link: { type: 'integer' } },
        },
        { type: 'null' },
      ],
    },
    partner: nullableString,
    open: { type: 'array', items: { type: 'string', enum: ['booking', 'partner'] } },
  },
} as const;

const statementPlan = {
  $id: 'StatementPlan',
  type: 'object',
  required: ['statements', 'omitted', 'transferCategoryId'],
  additionalProperties: false,
  properties: {
    statements: {
      type: 'array',
      items: {
        type: 'object',
        required: ['iban', 'name', 'fileName', 'from', 'to', 'account', 'rows', 'duplicates', 'gaps', 'stands'],
        additionalProperties: false,
        properties: {
          iban: { type: 'string' },
          name: { type: 'string' },
          fileName: { type: 'string' },
          from: { type: 'string' },
          to: { type: 'string' },
          account: { anyOf: [{ type: 'integer' }, { type: 'string' }] },
          rows: { type: 'array', items: { $ref: 'StatementRow#' } },
          duplicates: { type: 'integer' },
          gaps: {
            type: 'array',
            items: {
              type: 'object',
              required: ['side', 'date', 'expectedCents', 'actualCents'],
              additionalProperties: false,
              properties: {
                side: { type: 'string', enum: ['before', 'after'] },
                date: { type: 'string' },
                expectedCents: { type: 'integer' },
                actualCents: { type: 'integer' },
              },
            },
          },
          stands: {
            type: 'array',
            items: {
              type: 'object',
              required: ['month', 'cents', 'conflict'],
              additionalProperties: false,
              properties: { month: { type: 'string' }, cents: { type: 'integer' }, conflict: { type: 'boolean' } },
            },
          },
        },
      },
    },
    omitted: { type: 'array', items: { type: 'string' } },
    transferCategoryId: nullableInt,
    // Vorschläge, Buchungen früherer Monate zusammenzurechnen.
    groups: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'keys', 'month', 'sourceMonth', 'text', 'sumCents', 'categories'],
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          keys: { type: 'array', items: { type: 'string' } },
          month: { type: 'string' },
          sourceMonth: { type: 'string' },
          text: { type: 'string' },
          sumCents: { type: 'integer' },
          categories: { type: 'object', additionalProperties: { type: ['integer', 'null'] } },
        },
      },
    },
  },
} as const;

const statementCommitResult = {
  $id: 'StatementCommitResult',
  type: 'object',
  required: [
    'created', 'linked', 'skipped', 'pairs', 'balances', 'conflicts', 'deposits', 'trades', 'prices', 'rates', 'needsSplit', 'month',
    'backupFile', 'canUndo', 'canRedo',
  ],
  additionalProperties: false,
  properties: {
    created: { type: 'integer' },
    linked: { type: 'integer' },
    skipped: { type: 'integer' },
    pairs: { type: 'integer' },
    balances: { type: 'integer' },
    conflicts: { type: 'integer' },
    // Übernommene Einlagebestätigungen: neu angelegt, ergänzt oder aufgeteilt.
    deposits: { type: 'integer' },
    // Übernommene Broker-Belege: Vorgänge, Kurse und Zinssätze.
    trades: { type: 'integer' },
    prices: { type: 'integer' },
    rates: { type: 'integer' },
    needsSplit: { type: 'boolean' },
    month: nullableString,
    backupFile: { type: 'string' },
    canUndo: { type: 'boolean' },
    canRedo: { type: 'boolean' },
  },
} as const;

// Ergebnis der Gruppenprüfung: Grund je Blockierung (null, wenn zusammenrechenbar) und passende Buchungen.
const statementGroupCheck = {
  $id: 'StatementGroupCheck',
  type: 'object',
  required: ['block', 'candidates'],
  additionalProperties: false,
  properties: {
    block: { type: ['string', 'null'], enum: ['too_few', 'account', 'month', 'transfer', 'correction', 'linked', 'deposit', null] },
    candidates: { type: 'array', items: statementCandidate },
  },
} as const;

// Eine feste Regel oder eine abgeschaltete Gegenpartei; die Prüfung der Werte macht der Kern (400 invalid_rule).
const ruleInput = {
  $id: 'RuleInput',
  type: 'object',
  required: ['kind', 'pattern', 'text', 'categoryId'],
  additionalProperties: false,
  properties: {
    kind: { type: 'string', enum: ['exact', 'contains'] },
    pattern: { type: 'string' },
    text: nullableString,
    categoryId: nullableInt,
  },
} as const;

const suggestionRule = {
  $id: 'SuggestionRule',
  type: 'object',
  required: ['id', 'kind', 'pattern', 'text', 'categoryId'],
  additionalProperties: false,
  properties: {
    id: { type: 'integer' },
    kind: { type: 'string', enum: ['exact', 'contains'] },
    pattern: { type: 'string' },
    text: nullableString,
    categoryId: nullableInt,
  },
} as const;

// Aus den Buchungen gelernte Gegenpartei; key ist der Gegenparteischlüssel.
const learnedEntry = {
  $id: 'LearnedEntry',
  type: 'object',
  required: ['key', 'text', 'categoryId', 'mixed', 'count'],
  additionalProperties: false,
  properties: {
    key: { type: 'string' },
    text: nullableString,
    categoryId: nullableInt,
    mixed: { type: 'boolean' },
    count: { type: 'integer' },
  },
} as const;

const ruleOverview = {
  $id: 'RuleOverview',
  type: 'object',
  required: ['rules', 'learned', 'disabled'],
  additionalProperties: false,
  properties: {
    rules: { type: 'array', items: { $ref: 'SuggestionRule#' } },
    learned: { type: 'array', items: { $ref: 'LearnedEntry#' } },
    disabled: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'key'],
        additionalProperties: false,
        properties: { id: { type: 'integer' }, key: { type: 'string' } },
      },
    },
  },
} as const;

const assistantStatus = {
  $id: 'AssistantStatus',
  type: 'object',
  required: ['available', 'enabled', 'connection', 'startCommand', 'desktop', 'model', 'cacheExpiresAt', 'keepCacheWarm'],
  additionalProperties: false,
  properties: {
    available: { type: 'boolean' },
    enabled: { type: 'boolean' },
    connection: {
      type: 'object',
      required: ['state', 'name'],
      additionalProperties: false,
      properties: {
        state: { type: 'string', enum: ['disconnected', 'ready'] },
        name: { type: ['string', 'null'] },
        stale: { type: 'boolean' },
      },
    },
    startCommand: { type: ['string', 'null'] },
    desktop: {
      anyOf: [
        {
          type: 'object',
          required: ['config', 'prompt'],
          additionalProperties: false,
          properties: { config: { type: 'string' }, prompt: { type: 'string' } },
        },
        { type: 'null' },
      ],
    },
    model: { type: ['string', 'null'], enum: ['haiku', 'sonnet', 'opus', null] },
    cacheExpiresAt: { type: ['string', 'null'] },
    keepCacheWarm: { type: 'boolean' },
  },
} as const;

const entry = (type: string, properties: Record<string, object>) => ({
  type: 'object',
  required: ['type', ...Object.keys(properties)],
  additionalProperties: false,
  properties: { type: { type: 'string', const: type }, ...properties },
});
const text = { type: 'string' } as const;
const flag = { type: 'boolean' } as const;

// Freigaben je Umsatzfeld, Beispiele mit Zeitraum, Umsatzauswahl und Regeln ersetzen; für Ansicht, Speichern und Probe.
export const dataScope = {
  type: 'object',
  required: ['fields', 'examples', 'examplesMonths', 'rows', 'replaceRules', 'memory'],
  additionalProperties: false,
  properties: {
    fields: {
      type: 'object',
      required: ['counterparty', 'purpose', 'direction', 'amount', 'date', 'account'],
      additionalProperties: false,
      properties: { counterparty: flag, purpose: flag, direction: flag, amount: flag, date: flag, account: flag },
    },
    examples: flag,
    examplesMonths: { anyOf: [{ type: 'integer', enum: [3, 12] }, { type: 'null' }] },
    rows: { type: 'string', enum: ['uncategorised', 'all'] },
    replaceRules: flag,
    memory: flag,
  },
} as const;

const scopeSample = {
  $id: 'ScopeSample',
  type: 'object',
  required: ['count', 'withheld', 'sample'],
  additionalProperties: false,
  properties: {
    count: { type: 'integer' },
    withheld: { type: 'integer' },
    sample: {
      anyOf: [
        {
          type: 'object',
          required: ['ref'],
          additionalProperties: false,
          properties: {
            ref: { type: 'string' },
            counterparty: { type: 'string' },
            purpose: { type: 'string' },
            direction: { type: 'string', enum: ['in', 'out'] },
            amount: { type: 'string' },
            date: { type: 'string' },
            account: { type: 'string' },
          },
        },
        { type: 'null' },
      ],
    },
  },
} as const;

const assistantView = {
  $id: 'AssistantView',
  type: 'object',
  required: ['revision', 'status', 'busy', 'entries', 'discardable', 'suggestions', 'scope', 'consent', 'memory', 'balance'],
  additionalProperties: false,
  properties: {
    revision: { type: 'integer' },
    status: { $ref: 'AssistantStatus#' },
    busy: flag,
    entries: {
      type: 'array',
      items: {
        anyOf: [
          {
            type: 'object',
            required: ['type', 'id', 'text'],
            additionalProperties: false,
            // Der gesendete Text steht nur dort, wo Kürzel ersetzt wurden.
            properties: { type: { type: 'string', const: 'user' }, id: text, text, sentText: text },
          },
          entry('sent', { messageId: text, tool: text, payload: text }),
          {
            type: 'object',
            required: ['type', 'messageId', 'text', 'suggestionCount', 'discarded'],
            additionalProperties: false,
            properties: {
              type: { type: 'string', const: 'reply' },
              messageId: text,
              text,
              suggestionCount: { type: 'integer' },
              discarded: flag,
              values: { type: 'object', additionalProperties: true },
            },
          },
          entry('cancelled', { messageId: text }),
          entry('remembered', { noteId: { type: 'integer' }, text }),
          {
            type: 'object',
            required: ['type', 'messageId', 'id', 'fix', 'stale'],
            additionalProperties: false,
            properties: {
              type: { type: 'string', const: 'fix' },
              messageId: text,
              id: text,
              fix: { type: 'object', additionalProperties: true },
              stale: flag,
            },
          },
        ],
      },
    },
    discardable: { type: 'array', items: text },
    suggestions: {
      type: 'array',
      items: {
        type: 'object',
        required: ['key'],
        additionalProperties: false,
        properties: { key: text, categoryId: { type: 'integer' }, text },
      },
    },
    scope: dataScope,
    consent: {
      type: 'object',
      required: ['message', 'rows', 'balances'],
      additionalProperties: false,
      properties: { message: flag, rows: flag, balances: flag },
    },
    memory: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'text', 'created'],
        additionalProperties: false,
        properties: { id: { type: 'integer' }, text, created: text },
      },
    },
    balance: {
      type: 'object',
      required: ['obscure', 'active', 'namesSent'],
      additionalProperties: false,
      properties: { obscure: flag, active: { type: ['boolean', 'null'] }, namesSent: flag },
    },
  },
} as const;

// Ziel eines Differenzfalls: Monat, Konto (null: alle Bankkonten) und Beginn (null: automatisch).
export const balanceTargetSchema = {
  type: 'object',
  required: ['month', 'accountId', 'from'],
  additionalProperties: false,
  properties: {
    month: monthPattern,
    accountId: nullableInt,
    from: { anyOf: [monthPattern, { type: 'null' }] },
  },
} as const;

const balancePreview = {
  $id: 'BalancePreview',
  type: 'object',
  required: ['from', 'count', 'limit', 'tooLarge', 'starts', 'payload', 'outgoingText'],
  additionalProperties: false,
  properties: {
    from: monthPattern,
    count: { type: 'integer' },
    limit: { type: 'integer' },
    tooLarge: flag,
    starts: {
      type: 'array',
      items: {
        type: 'object',
        required: ['month', 'count'],
        additionalProperties: false,
        properties: { month: monthPattern, count: { type: 'integer' } },
      },
    },
    payload: { type: ['string', 'null'] },
    outgoingText: text,
  },
} as const;

// Festgeld: Eingabe- und Antwortschemas. Grenzen wie im Kern (assertTerms, MAX_ABS_CENTS).
const isoDate = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } as const;

/** Vertragsdaten eines Festgelds. Ohne $id, damit Routen es als Body-Schema einbinden können. */
export const depositTermsSchema = {
  type: 'object',
  required: ['principalCents', 'rateMilli', 'start', 'months', 'mode'],
  additionalProperties: false,
  properties: {
    // 0 nur beim Sparplan; das prüft der Core zusammen mit der Laufzeit.
    principalCents: { type: 'integer', minimum: 0, maximum: MAX_ABS_CENTS },
    rateMilli: { type: 'integer', minimum: 0, maximum: 100000 },
    start: isoDate,
    months: { type: 'integer', minimum: 0, maximum: 360 },
    mode: { type: 'string', enum: ['end', 'compound', 'payout'] },
    saving: {
      type: 'object',
      required: ['cents', 'everyMonths'],
      additionalProperties: false,
      properties: {
        cents: { type: 'integer', minimum: 1, maximum: MAX_ABS_CENTS },
        everyMonths: { type: 'integer', enum: [1, 3, 12] },
      },
    },
  },
} as const;

const depositTerms = { $id: 'DepositTerms', ...depositTermsSchema } as const;

const deposit = {
  $id: 'Deposit',
  type: 'object',
  required: ['id', 'name', 'terms', 'closedOn', 'sortOrder'],
  additionalProperties: false,
  properties: {
    id: { type: 'integer' },
    name: { type: 'string' },
    terms: { anyOf: [{ $ref: 'DepositTerms#' }, { type: 'null' }] },
    closedOn: nullableString,
    sortOrder: { type: 'integer' },
  },
} as const;

const standAt = {
  $id: 'StandAt',
  type: 'object',
  required: ['cents', 'expression', 'kind'],
  additionalProperties: false,
  properties: {
    cents: cents,
    expression: nullableString,
    kind: { type: 'string', enum: ['computed', 'manual', 'excel'] },
  },
} as const;

/** Anteil eines Festgelds an einer Buchung; name nur in Kandidaten. */
const bookingShare = {
  $id: 'BookingShare',
  type: 'object',
  required: ['depositId', 'role', 'cents'],
  additionalProperties: false,
  properties: {
    depositId: { type: 'integer' },
    role: { type: 'string', enum: ['open', 'interest', 'repayment'] },
    cents: cents,
    name: { type: 'string' },
  },
} as const;

const linkCandidate = {
  $id: 'LinkCandidate',
  type: 'object',
  required: ['transactionId', 'date', 'text', 'accountId', 'cents', 'openCents', 'shares'],
  additionalProperties: false,
  properties: {
    transactionId: { type: 'integer' },
    date: { type: 'string' },
    text: { type: 'string' },
    accountId: { type: 'integer' },
    cents: cents,
    openCents: cents,
    shares: { type: 'array', items: { $ref: 'BookingShare#' } },
  },
} as const;

const depositReport = {
  $id: 'DepositReport',
  type: 'object',
  required: [
    'month', 'today', 'availableCents', 'availableComplete', 'boundCents', 'dueCents', 'receivedCents', 'expectedCents',
    'savings', 'names', 'deposits', 'stands', 'interest',
  ],
  additionalProperties: false,
  properties: {
    month: monthPattern,
    today: isoDate,
    availableCents: cents,
    availableComplete: { type: 'boolean' },
    boundCents: cents,
    dueCents: cents,
    receivedCents: cents,
    expectedCents: cents,
    names: { type: 'array', items: { type: 'string' } },
    savings: {
      type: 'array',
      items: {
        type: 'object',
        required: ['bankAccountId', 'name', 'rateMilli', 'standCents', 'receivedCents'],
        additionalProperties: false,
        properties: {
          bankAccountId: { type: 'integer' },
          name: { type: 'string' },
          rateMilli: nullableInt,
          standCents: nullableInt,
          receivedCents: nullableInt,
        },
      },
    },
    deposits: {
      type: 'array',
      items: {
        type: 'object',
        required: ['deposit', 'maturity', 'closeDate', 'due', 'stand', 'suggestedCents', 'since'],
        additionalProperties: false,
        properties: {
          deposit: { $ref: 'Deposit#' },
          maturity: nullableString,
          closeDate: nullableString,
          due: { type: 'boolean' },
          stand: { $ref: 'StandAt#' },
          suggestedCents: nullableInt,
          since: nullableString,
        },
      },
    },
    stands: {
      type: 'array',
      items: {
        type: 'object',
        required: ['month', 'savingsCents', 'depositCents'],
        additionalProperties: false,
        properties: { month: monthPattern, savingsCents: cents, depositCents: cents },
      },
    },
    interest: {
      type: 'array',
      items: {
        type: 'object',
        required: ['month', 'savingsCents', 'depositCents', 'expectedCents'],
        additionalProperties: false,
        properties: { month: monthPattern, savingsCents: cents, depositCents: cents, expectedCents: cents },
      },
    },
  },
} as const;

const depositDetail = {
  $id: 'DepositDetail',
  type: 'object',
  required: ['deposit', 'month', 'maturity', 'closeDate', 'due', 'totalInterestCents', 'stand', 'months', 'bookings', 'suggestions'],
  additionalProperties: false,
  properties: {
    deposit: { $ref: 'Deposit#' },
    month: monthPattern,
    maturity: nullableString,
    closeDate: nullableString,
    due: { type: 'boolean' },
    totalInterestCents: nullableInt,
    stand: { $ref: 'StandAt#' },
    months: {
      type: 'array',
      items: {
        type: 'object',
        required: ['month', 'stand', 'editable'],
        additionalProperties: false,
        properties: { month: monthPattern, stand: { $ref: 'StandAt#' }, editable: { type: 'boolean' } },
      },
    },
    bookings: {
      type: 'array',
      items: {
        type: 'object',
        required: ['transactionId', 'role', 'date', 'text', 'accountId', 'cents', 'totalCents', 'check'],
        additionalProperties: false,
        properties: {
          transactionId: { type: 'integer' },
          role: { type: 'string', enum: ['open', 'interest', 'repayment'] },
          date: { type: 'string' },
          text: { type: 'string' },
          accountId: { type: 'integer' },
          cents: cents,
          totalCents: cents,
          check: { type: 'boolean' },
        },
      },
    },
    suggestions: {
      type: 'array',
      items: {
        type: 'object',
        required: ['role', 'date', 'candidates'],
        additionalProperties: false,
        properties: {
          role: { type: 'string', enum: ['open', 'interest', 'repayment'] },
          date: { type: 'string' },
          candidates: { type: 'array', items: { $ref: 'LinkCandidate#' } },
          shares: { type: 'array', items: { $ref: 'BookingShare#' } },
        },
      },
    },
  },
} as const;

const savingsDetail = {
  $id: 'SavingsDetail',
  type: 'object',
  required: ['bankAccountId', 'name', 'kind', 'month', 'rateMilli', 'baseRateMilli', 'rateChanges', 'rateSuggestion', 'standCents', 'receivedCents', 'interest', 'excluded', 'interestGap'],
  additionalProperties: false,
  properties: {
    bankAccountId: { type: 'integer' },
    name: { type: 'string' },
    kind: bankKind,
    month: monthPattern,
    rateMilli: nullableInt,
    baseRateMilli: nullableInt,
    rateChanges: { type: 'array', items: rateChangeSchema },
    rateSuggestion: {
      anyOf: [
        {
          type: 'object',
          required: ['from', 'rateMilli', 'payments'],
          additionalProperties: false,
          properties: { from: { type: 'string' }, rateMilli: { type: 'integer' }, payments: { type: 'integer' } },
        },
        { type: 'null' },
      ],
    },
    standCents: nullableInt,
    receivedCents: nullableInt,
    interest: {
      type: 'array',
      items: {
        type: 'object',
        required: ['month', 'cents', 'bookings'],
        additionalProperties: false,
        properties: { month: monthPattern, cents: cents, bookings: { type: 'array', items: { $ref: 'InterestBooking#' } } },
      },
    },
    excluded: { type: 'array', items: { $ref: 'InterestBooking#' } },
    interestGap: { type: ['string', 'null'], enum: ['no_account', 'shared', null] },
  },
} as const;

/** Eingabe für Vorschau und Aufteilen: Teile mit Vertragsdaten, optional der Rest. */
export const splitInputSchema = {
  type: 'object',
  required: ['month', 'parts', 'keepRest'],
  additionalProperties: false,
  properties: {
    month: { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$' },
    keepRest: { type: 'boolean' },
    parts: {
      type: 'array',
      maxItems: 50,
      items: {
        type: 'object',
        required: ['name', 'terms'],
        additionalProperties: false,
        properties: { name: { type: 'string', minLength: 1, maxLength: 60 }, terms: depositTermsSchema },
      },
    },
  },
} as const;

const splitPreview = {
  $id: 'SplitPreview',
  type: 'object',
  required: ['standCents', 'partsCents', 'restCents', 'deviations', 'bookings'],
  additionalProperties: false,
  properties: {
    standCents: cents,
    partsCents: cents,
    restCents: cents,
    deviations: {
      type: 'array',
      items: {
        type: 'object',
        required: ['month', 'oldCents', 'newCents'],
        additionalProperties: false,
        properties: { month: monthPattern, oldCents: cents, newCents: cents },
      },
    },
    bookings: {
      type: 'array',
      items: {
        type: 'object',
        required: ['transactionId', 'role', 'date', 'text', 'cents', 'shares'],
        additionalProperties: false,
        properties: {
          transactionId: { type: 'integer' },
          role: { type: 'string', enum: ['open', 'interest', 'repayment'] },
          date: { type: 'string' },
          text: { type: 'string' },
          cents: cents,
          shares: { type: 'array', items: cents },
        },
      },
    },
  },
} as const;

const depositSplit = {
  $id: 'DepositSplit',
  type: 'object',
  required: ['ids', 'canUndo', 'canRedo'],
  additionalProperties: false,
  properties: { ids: { type: 'array', items: { type: 'integer' } }, canUndo: { type: 'boolean' }, canRedo: { type: 'boolean' } },
} as const;

const depositCreated = {
  $id: 'DepositCreated',
  type: 'object',
  required: ['id', 'canUndo', 'canRedo'],
  additionalProperties: false,
  properties: { id: { type: 'integer' }, canUndo: { type: 'boolean' }, canRedo: { type: 'boolean' } },
} as const;

const depositDue = {
  $id: 'DepositDue',
  type: 'object',
  required: ['count'],
  additionalProperties: false,
  properties: { count: { type: 'integer' } },
} as const;

// Einlagebestätigungen: Vorschlag je Datei und mögliche Ziele; ohne Dateiinhalt.
const confirmationPlan = {
  $id: 'ConfirmationPlan',
  type: 'object',
  required: ['items', 'targets'],
  additionalProperties: false,
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        required: ['key', 'bank', 'principalCents', 'rateMilli', 'months', 'start', 'maturity', 'printedMaturity', 'known', 'name', 'mode', 'preset'],
        additionalProperties: false,
        properties: {
          key: { type: 'string' },
          bank: { type: 'string' },
          principalCents: cents,
          rateMilli: { type: 'integer' },
          months: { type: 'integer' },
          start: isoDate,
          maturity: isoDate,
          printedMaturity: { type: ['string', 'null'] },
          known: { type: ['string', 'null'] },
          name: { type: 'string' },
          mode: { type: ['string', 'null'], enum: ['end', 'compound', 'payout', null] },
          preset: {
            anyOf: [
              { type: 'object', required: ['as'], additionalProperties: false, properties: { as: { type: 'string', enum: ['new'] } } },
              { type: 'object', required: ['as'], additionalProperties: false, properties: { as: { type: 'string', enum: ['skip'] } } },
              {
                type: 'object',
                required: ['as', 'depositId'],
                additionalProperties: false,
                properties: { as: { type: 'string', enum: ['fill'] }, depositId: { type: 'integer' } },
              },
            ],
          },
        },
      },
    },
    targets: {
      type: 'array',
      items: {
        type: 'object',
        required: ['depositId', 'name', 'terms', 'canSplit'],
        additionalProperties: false,
        properties: {
          depositId: { type: 'integer' },
          name: { type: 'string' },
          terms: { anyOf: [depositTermsSchema, { type: 'null' }] },
          canSplit: { type: 'boolean' },
        },
      },
    },
  },
} as const;

// Prüfung der Entscheidungen: Grund je Datei und die Aufteilungen mit ihren Zahlen.
const confirmationCheck = {
  $id: 'ConfirmationCheck',
  type: 'object',
  required: ['problems', 'splits'],
  additionalProperties: false,
  properties: {
    problems: {
      type: 'array',
      items: {
        type: 'object',
        required: ['key', 'reason'],
        additionalProperties: false,
        properties: {
          key: { type: 'string' },
          reason: {
            type: 'string',
            enum: ['known', 'name', 'name_taken', 'target_gone', 'target_twice', 'differs', 'whole', 'too_much'],
          },
        },
      },
    },
    splits: {
      type: 'array',
      items: {
        type: 'object',
        required: ['depositId', 'name', 'standCents', 'partsCents', 'restCents', 'deviations', 'bookings'],
        additionalProperties: false,
        properties: {
          depositId: { type: 'integer' },
          name: { type: 'string' },
          standCents: cents,
          partsCents: cents,
          restCents: cents,
          deviations: {
            type: 'array',
            items: {
              type: 'object',
              required: ['month', 'oldCents', 'newCents'],
              additionalProperties: false,
              properties: { month: monthPattern, oldCents: cents, newCents: cents },
            },
          },
          bookings: { type: 'integer' },
        },
      },
    },
  },
} as const;


// Depot-Bereich: Lesemodelle des Kerns (packages/core/src/portfolio). Die Felder entsprechen den Kerntypen.
const portfolioNullableInt = { type: ['integer', 'null'] } as const;
const portfolioNullableString = { type: ['string', 'null'] } as const;
const portfolioInt = { type: 'integer' } as const;
const portfolioMonth = { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$' } as const;
const portfolioDay = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } as const;

const security = {
  $id: 'Security',
  type: 'object',
  required: ['id', 'name', 'isin', 'symbol', 'excelCode', 'sortOrder'],
  additionalProperties: false,
  properties: {
    id: portfolioInt,
    name: { type: 'string' },
    isin: portfolioNullableString,
    symbol: portfolioNullableString,
    excelCode: portfolioNullableString,
    sortOrder: portfolioInt,
  },
} as const;

const portfolioDepot = {
  $id: 'Depot',
  type: 'object',
  required: ['id', 'name', 'bankAccountId', 'archived'],
  additionalProperties: false,
  properties: { id: portfolioInt, name: { type: 'string' }, bankAccountId: portfolioNullableInt, archived: { type: 'boolean' } },
} as const;

const priceAt = {
  $id: 'PriceAt',
  type: 'object',
  required: ['micro', 'month', 'kind'],
  additionalProperties: false,
  properties: {
    micro: portfolioInt,
    month: { type: 'string' },
    kind: { type: 'string', enum: ['actual', 'carried', 'trade', 'later'] },
  },
} as const;

const performanceParts = {
  $id: 'PerformanceParts',
  type: 'object',
  required: ['gainCents', 'realisedCents', 'dividendCents', 'investCents', 'soldInvestCents'],
  additionalProperties: false,
  properties: {
    gainCents: portfolioInt,
    realisedCents: portfolioInt,
    dividendCents: portfolioInt,
    investCents: portfolioInt,
    soldInvestCents: portfolioInt,
  },
} as const;

const positionDepot = {
  $id: 'PositionDepot',
  type: 'object',
  required: ['depotId', 'name', 'quantity', 'investCents'],
  additionalProperties: false,
  properties: {
    depotId: portfolioNullableInt,
    name: portfolioNullableString,
    quantity: portfolioInt,
    investCents: portfolioInt,
  },
} as const;

const portfolioMonthEntry = {
  $id: 'PortfolioMonth',
  type: 'object',
  required: ['month', 'valueCents', 'investCents', 'flowCents', 'priceChangeCents', 'dividendCents', 'performance', 'unpriced', 'withoutInvest', 'incomplete'],
  additionalProperties: false,
  properties: {
    month: { type: 'string' },
    valueCents: portfolioInt,
    investCents: portfolioInt,
    flowCents: portfolioInt,
    priceChangeCents: portfolioNullableInt,
    dividendCents: portfolioInt,
    performance: { $ref: 'PerformanceParts#' },
    unpriced: portfolioInt,
    withoutInvest: portfolioInt,
    incomplete: portfolioInt,
  },
} as const;

const portfolioPosition = {
  $id: 'PortfolioPosition',
  type: 'object',
  required: ['security', 'quantity', 'price', 'valueCents', 'investCents', 'performance', 'dividends12Cents', 'estimated', 'depots', 'history', 'lastSale', 'priceExpression'],
  additionalProperties: false,
  properties: {
    security: { $ref: 'Security#' },
    quantity: portfolioInt,
    price: { anyOf: [{ $ref: 'PriceAt#' }, { type: 'null' }] },
    valueCents: portfolioInt,
    investCents: portfolioInt,
    performance: { anyOf: [{ $ref: 'PerformanceParts#' }, { type: 'null' }] },
    dividends12Cents: portfolioInt,
    estimated: { type: 'boolean' },
    depots: { type: 'array', items: { $ref: 'PositionDepot#' } },
    history: { type: 'array', items: { type: 'object', required: ['month', 'micro'], additionalProperties: false, properties: { month: { type: 'string' }, micro: portfolioInt } } },
    lastSale: portfolioNullableString,
    priceExpression: portfolioNullableString,
  },
} as const;

const portfolioReport = {
  $id: 'PortfolioReport',
  type: 'object',
  required: ['months', 'positions', 'missingPrices', 'withoutInvest', 'today'],
  additionalProperties: false,
  properties: {
    months: { type: 'array', items: { $ref: 'PortfolioMonth#' } },
    positions: { type: 'array', items: { $ref: 'PortfolioPosition#' } },
    missingPrices: portfolioInt,
    withoutInvest: { type: 'array', items: portfolioInt },
    /** Heute nach der Uhr des Servers; kommt nur in dieser Antwort vor. */
    today: portfolioDay,
  },
} as const;

const portfolioOptions = {
  $id: 'PortfolioOptions',
  type: 'object',
  required: ['securities', 'depots'],
  additionalProperties: false,
  properties: {
    securities: { type: 'array', items: { $ref: 'Security#' } },
    depots: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'name', 'bankAccountId', 'archived', 'used'],
        additionalProperties: false,
        properties: {
          id: portfolioInt, name: { type: 'string' }, bankAccountId: portfolioNullableInt, archived: { type: 'boolean' }, used: { type: 'boolean' },
        },
      },
    },
  },
} as const;

const priceValue = {
  $id: 'PriceValue',
  type: 'object',
  required: ['micro', 'expression'],
  additionalProperties: false,
  properties: { micro: portfolioInt, expression: portfolioNullableString },
} as const;

const monthPrice = {
  $id: 'MonthPrice',
  type: 'object',
  required: ['month', 'value', 'date', 'source', 'provider', 'excel'],
  additionalProperties: false,
  properties: {
    month: { type: 'string' },
    value: { anyOf: [{ $ref: 'PriceValue#' }, { type: 'null' }] },
    date: portfolioNullableString,
    source: { type: 'string', enum: ['manual', 'excel', 'online', 'statement'] },
    provider: portfolioNullableString,
    excel: { anyOf: [{ $ref: 'PriceValue#' }, { type: 'null' }] },
  },
} as const;

const tradeLinkCandidate = {
  $id: 'TradeLinkCandidate',
  type: 'object',
  required: ['transactionId', 'date', 'text', 'accountId', 'cents'],
  additionalProperties: false,
  properties: {
    transactionId: portfolioInt,
    date: { type: 'string' },
    text: { type: 'string' },
    accountId: portfolioInt,
    cents: portfolioInt,
    securityName: { type: 'string' },
  },
} as const;

/** Felder eines Vorgangs ohne Id, wie in der Datenbank. */
const tradeProperties = {
  securityId: portfolioInt,
  depotId: portfolioNullableInt,
  kind: { type: 'string', enum: ['open', 'buy', 'sell', 'dividend', 'split', 'transfer'] },
  date: { type: 'string' },
  quantity: portfolioInt,
  amountCents: portfolioNullableInt,
  feeCents: portfolioInt,
  priceMicro: portfolioNullableInt,
  split: { anyOf: [{ type: 'object', required: ['new', 'old'], additionalProperties: false, properties: { new: portfolioInt, old: portfolioInt } }, { type: 'null' }] },
  source: { type: 'string', enum: ['manual', 'excel', 'statement', 'note'] },
  estimated: { type: 'boolean' },
  transactionId: portfolioNullableInt,
} as const;

const tradeRow = {
  $id: 'TradeRow',
  type: 'object',
  required: ['id', ...Object.keys(tradeProperties), 'booking'],
  additionalProperties: false,
  properties: {
    id: portfolioInt,
    ...tradeProperties,
    // Nur bei Übertragen; die übrigen Vorgänge haben kein Zieldepot.
    toDepotId: portfolioNullableInt,
    booking: { anyOf: [{ $ref: 'TradeLinkCandidate#' }, { type: 'null' }] },
  },
} as const;

const securityDetail = {
  $id: 'SecurityDetail',
  type: 'object',
  required: ['security', 'month', 'quantity', 'price', 'valueCents', 'investCents', 'performance', 'dividendsByYear', 'depots', 'depotNames', 'trades', 'prices', 'chart'],
  additionalProperties: false,
  properties: {
    security: { $ref: 'Security#' },
    month: { type: 'string' },
    quantity: portfolioInt,
    price: { anyOf: [{ $ref: 'PriceAt#' }, { type: 'null' }] },
    valueCents: portfolioInt,
    investCents: portfolioInt,
    performance: { anyOf: [{ $ref: 'PerformanceParts#' }, { type: 'null' }] },
    dividendsByYear: { type: 'array', items: { type: 'object', required: ['year', 'cents'], additionalProperties: false, properties: { year: portfolioInt, cents: portfolioInt } } },
    depots: { type: 'array', items: { $ref: 'PositionDepot#' } },
    depotNames: { type: 'array', items: { type: 'object', required: ['id', 'name'], additionalProperties: false, properties: { id: portfolioInt, name: { type: 'string' } } } },
    trades: { type: 'array', items: { $ref: 'TradeRow#' } },
    prices: { type: 'array', items: { $ref: 'MonthPrice#' } },
    chart: { type: 'array', items: { type: 'object', required: ['month', 'micro'], additionalProperties: false, properties: { month: { type: 'string' }, micro: portfolioInt } } },
  },
} as const;

/** Antwort der Anlage eines Vorgangs: Id und Wertpapier samt Historienzustand. */
const tradeCreated = {
  $id: 'TradeCreated',
  type: 'object',
  required: ['id', 'securityId', 'canUndo', 'canRedo'],
  additionalProperties: false,
  properties: { id: portfolioInt, securityId: portfolioInt, canUndo: { type: 'boolean' }, canRedo: { type: 'boolean' } },
} as const;

// Broker-Beleg einer Datei: Art, Datum und Positionen; ohne Dateiinhalt.
const documentSummary = {
  $id: 'DocumentSummary',
  type: 'object',
  required: ['key', 'form', 'label', 'kind', 'date', 'positions'],
  additionalProperties: false,
  properties: {
    key: { type: 'string' },
    form: { type: 'string', enum: ['trade', 'storno', 'transfer', 'exchange', 'holdings', 'interest'] },
    label: { type: ['string', 'null'], enum: ['order', 'savings_plan', 'round_up', 'saveback', 'dividend', null] },
    kind: { type: ['string', 'null'], enum: ['buy', 'sell', 'dividend', null] },
    date: { type: ['string', 'null'] },
    positions: {
      type: 'array',
      items: {
        type: 'object',
        required: ['name', 'quantity'],
        additionalProperties: false,
        properties: { name: { type: 'string' }, quantity: { type: 'number' } },
      },
    },
  },
} as const;

// Depotvorschläge und Bankkonten der Zinsabrechnungen einer Sitzung.
const documentAccounts = {
  $id: 'DocumentAccounts',
  type: 'object',
  required: ['depots', 'interest'],
  additionalProperties: false,
  properties: {
    depots: {
      type: 'array',
      items: {
        type: 'object',
        required: ['key', 'broker', 'number', 'depotId', 'suggestion', 'bankAccountId', 'settled'],
        additionalProperties: false,
        properties: {
          key: { type: 'string' },
          broker: { type: 'string', enum: ['trade_republic', 'scalable'] },
          number: { type: 'string' },
          depotId: { type: ['integer', 'null'] },
          suggestion: {
            anyOf: [
              { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'integer' } } },
              { type: 'object', required: ['create'], additionalProperties: false, properties: { create: { type: 'object', required: ['name'], additionalProperties: false, properties: { name: { type: 'string' } } } } },
            ],
          },
          bankAccountId: { type: ['integer', 'null'] },
          settled: { type: 'boolean' },
        },
      },
    },
    interest: {
      type: 'array',
      items: {
        type: 'object',
        required: ['iban', 'bankAccountId', 'settled'],
        additionalProperties: false,
        properties: { iban: { type: 'string' }, bankAccountId: { type: ['integer', 'null'] }, settled: { type: 'boolean' } },
      },
    },
  },
} as const;

const documentPickSchema = {
  anyOf: [
    { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'integer' } } },
    { type: 'object', required: ['row'], additionalProperties: false, properties: { row: { type: 'string' } } },
  ],
} as const;

const documentChoiceSchema = {
  anyOf: [
    { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'integer' } } },
    { type: 'object', required: ['create'], additionalProperties: false, properties: { create: { type: 'object', required: ['name'], additionalProperties: false, properties: { name: { type: 'string' } } } } },
  ],
} as const;

const documentEntryChoice = {
  anyOf: [
    { type: 'object', required: ['as'], additionalProperties: false, properties: { as: { type: 'string', enum: ['new', 'skip', 'keep'] } } },
    { type: 'object', required: ['as', 'tradeId'], additionalProperties: false, properties: { as: { type: 'string', enum: ['fill', 'remove'] }, tradeId: { type: 'integer' } } },
  ],
} as const;

const documentPlanFields = {
  securities: {
    type: 'array',
    items: {
      type: 'object',
      required: ['key', 'ref', 'target', 'known'],
      additionalProperties: false,
      properties: {
        key: { type: 'string' },
        ref: {
          type: 'object',
          required: ['name', 'isin', 'symbol'],
          additionalProperties: false,
          properties: { name: { type: 'string' }, isin: { type: ['string', 'null'] }, symbol: { type: ['string', 'null'] } },
        },
        target: documentChoiceSchema,
        known: { type: 'boolean' },
      },
    },
  },
  depots: {
    type: 'array',
    items: {
      type: 'object',
      required: ['id', 'name'],
      additionalProperties: false,
      properties: { id: { type: 'integer' }, name: { type: 'string' }, archived: { type: 'boolean' } },
    },
  },
  entries: {
    type: 'array',
    items: {
      type: 'object',
      required: [
        'key', 'form', 'label', 'securityKey', 'toSecurityKey', 'depotId', 'otherDepot', 'date', 'valueDate', 'quantity',
        'amountCents', 'feeCents', 'choice', 'options', 'reason', 'estimate', 'missing', 'booking',
      ],
      additionalProperties: false,
      properties: {
        key: { type: 'string' },
        form: { type: 'string', enum: ['trade', 'storno', 'transfer', 'exchange'] },
        label: { type: 'string', enum: ['order', 'savings_plan', 'round_up', 'saveback', 'dividend', 'storno', 'in', 'out', 'exchange'] },
        securityKey: { type: 'string' },
        toSecurityKey: { type: ['string', 'null'] },
        depotId: { type: ['integer', 'null'] },
        otherDepot: { anyOf: [{ type: 'integer' }, { type: 'string', enum: ['foreign'] }, { type: 'null' }] },
        date: { type: 'string' },
        valueDate: { type: 'string' },
        quantity: { type: 'number' },
        amountCents: { type: ['integer', 'null'] },
        feeCents: { type: 'integer' },
        choice: { anyOf: [documentEntryChoice, { type: 'null' }] },
        options: {
          type: 'array',
          items: {
            type: 'object',
            required: ['tradeId', 'date', 'quantity', 'amountCents'],
            additionalProperties: false,
            properties: { tradeId: { type: 'integer' }, date: { type: 'string' }, quantity: { type: 'number' }, amountCents: { type: ['integer', 'null'] } },
          },
        },
        reason: { type: ['string', 'null'], enum: ['estimated', 'manual', 'before_opening', 'skipped', 'stornoed', 'cancelled', 'no_match', 'same_depot', null] },
        estimates: {
          type: 'array',
          items: {
            type: 'object',
            required: ['tradeId', 'date', 'quantity'],
            additionalProperties: false,
            properties: { tradeId: { type: 'integer' }, date: { type: 'string' }, quantity: { type: 'number' } },
          },
        },
        estimateId: { anyOf: [{ type: 'null' }, { type: 'integer' }] },
        estimate: {
          anyOf: [
            { type: 'object', required: ['from', 'to'], additionalProperties: false, properties: { from: { type: 'number' }, to: { type: 'number' } } },
            { type: 'null' },
          ],
        },
        missing: { type: 'number' },
        depotFixed: { type: 'boolean' },
        booking: {
          anyOf: [
            {
              type: 'object',
              required: ['candidates', 'picked'],
              additionalProperties: false,
              properties: {
                candidates: {
                  type: 'array',
                  items: {
                    type: 'object',
                    required: ['pick', 'date', 'text'],
                    additionalProperties: false,
                    properties: { pick: documentPickSchema, date: { type: 'string' }, text: { type: 'string' } },
                  },
                },
                picked: { anyOf: [documentPickSchema, { type: 'null' }] },
              },
            },
            { type: 'null' },
          ],
        },
      },
    },
  },
  known: { type: 'integer' },
  tradePrices: { type: 'integer' },
  holdings: {
    type: 'array',
    items: {
      type: 'object',
      required: ['key', 'broker', 'depotId', 'date', 'omitted', 'prices', 'equalPrices', 'quantities'],
      additionalProperties: false,
      properties: {
        key: { type: 'string' },
        broker: { type: 'string', enum: ['trade_republic', 'scalable'] },
        depotId: { type: ['integer', 'null'] },
        date: { type: 'string' },
        omitted: { type: 'array', items: { type: 'string' } },
        prices: {
          type: 'array',
          items: {
            type: 'object',
            required: ['key', 'securityKey', 'month', 'micro', 'appMicro', 'state', 'choice'],
            additionalProperties: false,
            properties: {
              key: { type: 'string' },
              securityKey: { type: 'string' },
              month: { type: 'string' },
              micro: { type: 'integer' },
              appMicro: { type: ['integer', 'null'] },
              state: { type: 'string', enum: ['new', 'conflict'] },
              choice: { type: ['string', 'null'], enum: ['take', 'keep', null] },
            },
          },
        },
        equalPrices: { type: 'integer' },
        quantities: {
          type: 'array',
          items: {
            type: 'object',
            required: ['key', 'securityKey', 'statement', 'app', 'loose', 'options', 'addAs', 'noPrice', 'choice'],
            additionalProperties: false,
            properties: {
              key: { type: 'string' },
              securityKey: { type: 'string' },
              statement: { type: 'number' },
              app: { type: 'number' },
              loose: { type: 'number' },
              options: { type: 'array', items: { type: 'string', enum: ['add', 'leave', 'assign'] } },
              addAs: { type: 'string', enum: ['open', 'buy', 'sell'] },
              noPrice: { type: 'boolean' },
              choice: { type: ['string', 'null'], enum: ['add', 'leave', 'assign', null] },
            },
          },
        },
      },
    },
  },
  interest: {
    type: 'array',
    items: {
      type: 'object',
      required: ['key', 'bankAccountId', 'bankName', 'date', 'netCents', 'bookedOn', 'rates', 'state', 'booking', 'mark', 'firstRate'],
      additionalProperties: false,
      properties: {
        key: { type: 'string' },
        bankAccountId: { type: ['integer', 'null'] },
        bankName: { type: ['string', 'null'] },
        date: { type: 'string' },
        netCents: { type: 'integer' },
        bookedOn: { type: 'string' },
        rates: {
          type: 'array',
          items: {
            type: 'object',
            required: ['key', 'from', 'rateMilli', 'appMilli', 'state', 'choice'],
            additionalProperties: false,
            properties: {
              key: { type: 'string' },
              from: { type: 'string' },
              rateMilli: { type: 'integer' },
              appMilli: { type: ['integer', 'null'] },
              state: { type: 'string', enum: ['new', 'conflict'] },
              choice: { type: ['string', 'null'], enum: ['take', 'keep', null] },
              // Satz ab dem Tag nach dem Zeitraum, nur wenn er wiederhergestellt werden muss.
              restore: {
                anyOf: [
                  {
                    type: 'object',
                    required: ['from', 'rateMilli'],
                    additionalProperties: false,
                    properties: { from: { type: 'string' }, rateMilli: { type: 'integer' } },
                  },
                  { type: 'null' },
                ],
              },
            },
          },
        },
        state: { type: 'string', enum: ['done', 'mark', 'no_category', 'other_amount', 'missing', 'with_statement'] },
        booking: {
          anyOf: [
            {
              type: 'object',
              required: ['id', 'date', 'cents'],
              additionalProperties: false,
              properties: { id: { type: 'integer' }, date: { type: 'string' }, cents: { type: 'integer' } },
            },
            { type: 'null' },
          ],
        },
        mark: { type: 'boolean' },
        firstRate: { type: 'boolean' },
      },
    },
  },
  rowLinks: {
    type: 'array',
    items: {
      type: 'object',
      required: ['row', 'tradeId', 'kind', 'securityName', 'linked'],
      additionalProperties: false,
      properties: {
        row: { type: 'string' },
        tradeId: { type: 'integer' },
        kind: { type: 'string', enum: ['buy', 'sell', 'dividend'] },
        securityName: { type: 'string' },
        linked: { type: 'boolean' },
      },
    },
  },
  open: { type: 'array', items: { type: 'string' } },
  counts: {
    type: 'object',
    required: ['trades', 'prices', 'rates'],
    additionalProperties: false,
    properties: { trades: { type: 'integer' }, prices: { type: 'integer' }, rates: { type: 'integer' } },
  },
} as const;

// Plan der Broker-Belege; Antwort von `POST /documents/plan`, tief gleich `planDocuments` im Kern.
const documentPlan = {
  $id: 'DocumentPlan',
  type: 'object',
  required: ['securities', 'depots', 'entries', 'known', 'tradePrices', 'holdings', 'interest', 'rowLinks', 'open', 'counts'],
  additionalProperties: false,
  properties: documentPlanFields,
} as const;

export const SCHEMAS = [
  error, bookInfo, account, category, categoryNode, line, transaction, ledgerOp, batchResult, historyState,
  categoryKeySchema, accountKeySchema, sheetIssue, categoryTarget, accountTarget, columnProposal, accountProposal,
  bankTarget, bankProposal, depositTarget, depositProposal, balanceValue, balanceDiffRow, depositDiffRow,
  importSheet, importSession, canonLine, canonRow, diffRow, sheetDiff, positionTarget, positionProposal, quantityRow, priceRow,
  positionReview, portfolioReview, commitResult,
  totals, monthTotals, breakdownGroup, overviewReport, trendPoint, trendReport, wealthItem, wealthPoint, wealthChange, wealthReport, cashFlow, dataMonths,
  exportWarning, exportSummarySchema,
  bankAccount, balanceSummary, bankRow, balanceCorrection, balanceGroup, pendingCorrection, balanceReport, splitProposal, mergePreview, transferCategory,
  statementRejection, statementFileResult, statementAccountProposal, suggestionSource, suggestion, statementRow, statementPlan, statementCommitResult, statementGroupCheck,
  confirmationPlan, confirmationCheck,
  documentSummary, documentAccounts, documentPlan,
  combineCheck, duplicatePreview,
  ruleInput, suggestionRule, learnedEntry, ruleOverview,
  assistantStatus, assistantView, scopeSample, balancePreview,
  depositTerms, deposit, standAt, bookingShare, linkCandidate, depositReport, depositDetail, interestBooking, interestChoice, savingsDetail, depositCreated, depositDue, splitPreview, depositSplit, sumPart,
  security, portfolioDepot, priceAt, performanceParts, positionDepot, portfolioMonthEntry, portfolioPosition, portfolioReport, portfolioOptions,
  priceValue, monthPrice, tradeLinkCandidate, tradeRow, securityDetail, tradeCreated,
] as const;

export function registerSchemas(app: FastifyInstance): void {
  for (const schema of SCHEMAS) app.addSchema(schema);
}
