export type MosaixErrorCode =
  | 'wrong_password' | 'password_required' | 'invalid_password'
  | 'book_not_found' | 'book_not_open' | 'duplicate_book' | 'invalid_book_name'
  | 'book_too_new' | 'corrupt_index';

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
