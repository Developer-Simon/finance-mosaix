import type { BankAccountKind } from '../balances/bankAccounts.ts';
import type { Line } from '@mosaix/anonymize/types';
import type { BrokerDocument } from '../documents/types.ts';

// Eine Buchung aus einem Kontoauszug, Beträge in ganzen Cent.
export interface StatementLine {
  bookingDate: string;
  valueDate: string;
  cents: number;
  counterparty: string | null;
  counterpartyIban: string | null;
  operation: string;
  purpose: string;
  rawText: string;
}

export interface StatementAccount {
  iban: string;
  institution: string;
  kind: BankAccountKind | null; // null = im Dokument nicht erkennbar
  name: string; // Bezeichnung im Dokument
  from: string;
  to: string;
  openingCents: number;
  closingCents: number;
  lines: StatementLine[];
}

export interface ParsedStatement {
  parser: string;
  accounts: StatementAccount[];
  omitted: string[];
}

// Einlagebestätigung eines Festgelds, Beträge in Cent, Zinssatz in Tausendstel Prozent (3,1 % = 3100).
export interface DepositConfirmation {
  bank: string;
  contractRef: string;
  principalCents: number;
  rateMilli: number;
  months: number;
  start: string;
  maturity: string; // wie gedruckt
}

export type RejectionReason =
  | 'not_pdf'
  | 'damaged'
  | 'encrypted'
  | 'no_text'
  | 'unsupported'
  | 'truncated'
  | 'balance_mismatch'
  | 'unreadable_line'
  | 'term_mismatch'
  | 'document_mismatch';

// Ablehnung trägt nur Grund, Seite und Zeile (1-based innerhalb der Seite), nie Inhalte.
export interface Rejection {
  reason: RejectionReason;
  page: number | null;
  line: number | null;
}

export class StatementRejectedError extends Error {
  constructor(readonly rejection: Rejection) {
    super(rejection.reason);
    this.name = 'StatementRejectedError';
  }
}

export interface StatementParser {
  id: string;
  detect(lines: Line[]): boolean;
  // Wirft StatementRejectedError bei Ablehnung.
  parse(lines: Line[]): ParsedStatement;
}

export type ReadResult =
  | { ok: true; kind: 'statement'; sha256: string; statement: ParsedStatement }
  | { ok: true; kind: 'confirmation'; sha256: string; confirmation: DepositConfirmation }
  | { ok: true; kind: 'document'; sha256: string; document: BrokerDocument }
  // draft: nur bei balance_mismatch aus der Summenprüfung; der Nutzer kann die Salden korrigieren.
  | { ok: false; rejection: Rejection; draft?: { sha256: string; statement: ParsedStatement } };
