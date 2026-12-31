import { createHash } from 'node:crypto';
import { extractPages } from '@mosaix/anonymize/extract';
import { groupLines } from '@mosaix/anonymize/lines';
import { DOCUMENT_PARSERS } from '../documents/parsers/index.ts';
import { PARSERS } from './parsers/index.ts';
import { raisin } from './parsers/raisin.ts';
import { StatementRejectedError, type ParsedStatement, type ReadResult, type Rejection, type RejectionReason } from './types.ts';

function reject(reason: RejectionReason, page: number | null = null, line: number | null = null): ReadResult {
  const rejection: Rejection = { reason, page, line };
  return { ok: false, rejection };
}

function isPdf(data: Uint8Array): boolean {
  return data.byteLength >= 5 && String.fromCharCode(...data.subarray(0, 5)) === '%PDF-';
}

// Liest einen Kontoauszug als PDF. Die Eingabe bleibt unverändert.
export async function readStatement(data: Uint8Array): Promise<ReadResult> {
  const sha256 = createHash('sha256').update(data).digest('hex');
  if (!isPdf(data)) return reject('not_pdf');

  let pages;
  try {
    // pdfjs leert den übergebenen Puffer, deshalb bekommt es eine Kopie.
    pages = await extractPages(new Uint8Array(data));
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (message === 'verschlüsselt') return reject('encrypted');
    if (message === 'keine Textebene') return reject('no_text');
    return reject('damaged');
  }

  const lines = pages.flatMap((page, i) => groupLines(page, i + 1));

  // Broker-Belege zuerst; ein Beleg mit nicht aufgehenden Summen hat keinen Entwurf.
  const documentParser = DOCUMENT_PARSERS.find((p) => p.detect(lines));
  if (documentParser !== undefined) {
    try {
      return { ok: true, kind: 'document', sha256, document: documentParser.parse(lines) };
    } catch (err) {
      if (err instanceof StatementRejectedError) return { ok: false, rejection: err.rejection };
      throw err;
    }
  }

  // Einlagebestätigungen haben keine Umsätze und daher keine Summenprüfung.
  if (raisin.detect(lines)) {
    try {
      return { ok: true, kind: 'confirmation', sha256, confirmation: raisin.parse(lines) };
    } catch (err) {
      if (err instanceof StatementRejectedError) return { ok: false, rejection: err.rejection };
      throw err;
    }
  }

  const parser = PARSERS.find((p) => p.detect(lines));
  if (parser === undefined) return reject('unsupported');

  let statement;
  try {
    statement = parser.parse(lines);
  } catch (err) {
    if (err instanceof StatementRejectedError) return { ok: false, rejection: err.rejection };
    throw err;
  }

  // Der Entwurf trägt den gelesenen Auszug, damit der Nutzer Salden korrigieren kann.
  if (!checkBalances(statement)) {
    return { ok: false, rejection: { reason: 'balance_mismatch', page: null, line: null }, draft: { sha256, statement } };
  }

  return { ok: true, kind: 'statement', sha256, statement };
}

// Anfang + Summe der Umsätze = Ende, unabhängig von der Bank.
export function checkBalances(statement: ParsedStatement): boolean {
  return statement.accounts.every((account) => {
    const sum = account.lines.reduce((acc, l) => acc + l.cents, 0);
    return account.openingCents + sum === account.closingCents;
  });
}
