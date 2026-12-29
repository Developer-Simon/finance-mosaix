export type MosaixErrorCode =
  | 'wrong_password' | 'password_required' | 'invalid_password'
  | 'book_not_found' | 'book_not_open' | 'duplicate_book' | 'invalid_book_name'
  | 'book_too_new' | 'corrupt_index'
  | 'not_found' | 'duplicate_name' | 'invalid_transaction' | 'invalid_amount'
  | 'invalid_category' | 'invalid_name' | 'invalid_link' | 'category_in_use' | 'account_in_use' | 'nothing_to_undo'
  | 'invalid_file' | 'unresolved_conflicts' | 'import_not_found' | 'invalid_period'
  | 'bank_account_in_use' | 'bank_accounts_differ' | 'invalid_iban' | 'balances_incomplete' | 'nothing_to_correct'
  | 'invalid_rule' | 'assistant_unavailable' | 'cannot_combine' | 'cannot_merge' | 'invalid_deposit' | 'booking_linked'
  | 'invalid_trade' | 'oversold' | 'no_balance_difference' | 'balance_case_too_large';

export class MosaixError extends Error {
  constructor(readonly code: MosaixErrorCode, message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class WrongPasswordError extends MosaixError {
  constructor(message = 'The password is wrong.') { super('wrong_password', message); }
}

export class PasswordRequiredError extends MosaixError {
  constructor(message = 'This book is encrypted. Please enter the password.') { super('password_required', message); }
}

export class InvalidPasswordError extends MosaixError {
  constructor(message = 'The password must be at least 8 characters long.') { super('invalid_password', message); }
}

export class BookNotFoundError extends MosaixError {
  constructor(message = 'The book was not found.') { super('book_not_found', message); }
}

export class BookNotOpenError extends MosaixError {
  constructor(message = 'The book is not open.') { super('book_not_open', message); }
}

export class DuplicateBookError extends MosaixError {
  constructor(message = 'A book with this name already exists.') { super('duplicate_book', message); }
}

export class InvalidBookNameError extends MosaixError {
  constructor(message = 'The book name is invalid.') { super('invalid_book_name', message); }
}

export class BookTooNewError extends MosaixError {
  constructor(message = 'The book was created by a newer version of the app.') { super('book_too_new', message); }
}

export class CorruptIndexError extends MosaixError {
  constructor(message = 'The book index is corrupted.') { super('corrupt_index', message); }
}

export class NotFoundError extends MosaixError {
  constructor(message = 'The item was not found.') { super('not_found', message); }
}

export type DuplicateSubject = 'account' | 'bank_account' | 'security' | 'depot' | 'deposit';

export class DuplicateNameError extends MosaixError {
  constructor(message = 'An item with this name already exists.', readonly subject?: DuplicateSubject) { super('duplicate_name', message); }
}

export class InvalidTransactionError extends MosaixError {
  constructor(message = 'The transaction is invalid.') { super('invalid_transaction', message); }
}

export class InvalidAmountError extends MosaixError {
  constructor(message = 'The amount is invalid.') { super('invalid_amount', message); }
}

export class InvalidCategoryError extends MosaixError {
  constructor(message = 'The category is invalid.') { super('invalid_category', message); }
}

export class InvalidNameError extends MosaixError {
  constructor(message = 'Der Name muss 1 bis 60 Zeichen lang sein.') { super('invalid_name', message); }
}

export class InvalidLinkError extends MosaixError {
  constructor(message = 'The link is invalid.') { super('invalid_link', message); }
}

export class CategoryInUseError extends MosaixError {
  constructor(message = 'The category is still in use.') { super('category_in_use', message); }
}

export class AccountInUseError extends MosaixError {
  constructor(message = 'The account is still in use.') { super('account_in_use', message); }
}

export class BankAccountInUseError extends MosaixError {
  constructor(message = 'The bank account still has balances.') { super('bank_account_in_use', message); }
}

export class BankAccountsDifferError extends MosaixError {
  constructor(message = 'The bank accounts cannot be merged.') { super('bank_accounts_differ', message); }
}

export class InvalidIbanError extends MosaixError {
  constructor(message = 'The IBAN is invalid.') { super('invalid_iban', message); }
}

export class BalancesIncompleteError extends MosaixError {
  constructor(message = 'All bank balances of the month are needed before splitting.') { super('balances_incomplete', message); }
}

export class NothingToCorrectError extends MosaixError {
  constructor(message = 'There is no difference to correct.') { super('nothing_to_correct', message); }
}

export class InvalidRuleError extends MosaixError {
  constructor(message = 'The suggestion rule is invalid.') { super('invalid_rule', message); }
}

export class NothingToUndoError extends MosaixError {
  constructor(message = 'There is nothing to undo.') { super('nothing_to_undo', message); }
}

export class InvalidPeriodError extends MosaixError {
  constructor(message = 'The period is invalid.') { super('invalid_period', message); }
}

export class AssistantUnavailableError extends MosaixError {
  constructor(message = 'The assistant cannot accept the message right now.') { super('assistant_unavailable', message); }
}

export class UnresolvedConflictsError extends MosaixError {
  constructor(message = 'Some rows still need a decision.') { super('unresolved_conflicts', message); }
}

export class CannotCombineError extends MosaixError {
  constructor(message = 'The bookings cannot be combined or separated.') { super('cannot_combine', message); }
}

export class CannotMergeError extends MosaixError {
  constructor(message = 'The bookings cannot be merged.') { super('cannot_merge', message); }
}

export class InvalidDepositError extends MosaixError {
  constructor(message = 'The deposit is invalid.') { super('invalid_deposit', message); }
}

export class BookingLinkedError extends MosaixError {
  constructor(message = 'The booking already belongs to another deposit.') { super('booking_linked', message); }
}

export class InvalidTradeError extends MosaixError {
  constructor(message = 'The trade is invalid.') { super('invalid_trade', message); }
}

export class NoBalanceDifferenceError extends MosaixError {
  constructor(message = 'There is no balance difference in this month.') { super('no_balance_difference', message); }
}

export class BalanceCaseTooLargeError extends MosaixError {
  constructor(message = 'The period contains too many bookings.') { super('balance_case_too_large', message); }
}

/** date: Datum des Verkaufs, für den die Stücke fehlen. */
export class OversoldError extends MosaixError {
  constructor(readonly date: string) { super('oversold', `The sale on ${date} exceeds the holdings.`); }
}
