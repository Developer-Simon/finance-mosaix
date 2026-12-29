import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { DuplicateNameError, MosaixError, OversoldError, type MosaixErrorCode } from '@mosaix/core';

const STATUS_BY_CODE: Record<MosaixErrorCode, number> = {
  wrong_password: 401,
  password_required: 423,
  invalid_password: 400,
  invalid_book_name: 400,
  book_not_found: 404,
  book_not_open: 409,
  duplicate_book: 409,
  book_too_new: 409,
  corrupt_index: 500,
  not_found: 404,
  duplicate_name: 409,
  invalid_transaction: 400,
  invalid_amount: 400,
  invalid_category: 400,
  invalid_name: 400,
  invalid_link: 400,
  category_in_use: 409,
  account_in_use: 409,
  nothing_to_undo: 409,
  invalid_file: 400,
  unresolved_conflicts: 409,
  import_not_found: 404,
  invalid_period: 400,
  bank_account_in_use: 409,
  bank_accounts_differ: 409,
  invalid_iban: 400,
  balances_incomplete: 409,
  nothing_to_correct: 409,
  invalid_rule: 400,
  assistant_unavailable: 409,
  cannot_combine: 409,
  cannot_merge: 409,
  invalid_deposit: 400,
  booking_linked: 409,
  invalid_trade: 400,
  oversold: 409,
  no_balance_difference: 409,
  balance_case_too_large: 409,
};

export function statusForCode(code: MosaixErrorCode): number {
  return STATUS_BY_CODE[code];
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error: FastifyError | Error, _request: FastifyRequest, reply: FastifyReply) => {
    if (error instanceof OversoldError) {
      return reply.status(statusForCode(error.code)).send({ error: error.code, message: error.message, date: error.date });
    }
    if (error instanceof DuplicateNameError) {
      return reply.status(statusForCode(error.code)).send({ error: error.code, message: error.message, subject: error.subject });
    }
    if (error instanceof MosaixError) {
      return reply.status(statusForCode(error.code)).send({ error: error.code, message: error.message });
    }
    if ('validation' in error && error.validation) {
      return reply.status(400).send({ error: 'invalid_request', message: error.message });
    }
    console.error(error);
    return reply.status(500).send({ error: 'internal', message: 'Internal error' });
  });
}
