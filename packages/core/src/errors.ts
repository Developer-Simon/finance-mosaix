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
  constructor(message = 'Das Passwort ist falsch.') { super('wrong_password', message); }
}

export class PasswordRequiredError extends MosaixError {
  constructor(message = 'Dieses Buch ist verschlüsselt. Bitte Passwort eingeben.') { super('password_required', message); }
}

export class InvalidPasswordError extends MosaixError {
  constructor(message = 'Das Passwort muss mindestens 8 Zeichen lang sein.') { super('invalid_password', message); }
}

export class BookNotFoundError extends MosaixError {
  constructor(message = 'Das Buch wurde nicht gefunden.') { super('book_not_found', message); }
}

export class BookNotOpenError extends MosaixError {
  constructor(message = 'Das Buch ist nicht geöffnet.') { super('book_not_open', message); }
}

export class DuplicateBookError extends MosaixError {
  constructor(message = 'Ein Buch mit diesem Namen existiert bereits.') { super('duplicate_book', message); }
}

export class InvalidBookNameError extends MosaixError {
  constructor(message = 'Der Buchname ist ungültig.') { super('invalid_book_name', message); }
}

export class BookTooNewError extends MosaixError {
  constructor(message = 'Das Buch wurde mit einer neueren Version der App erstellt.') { super('book_too_new', message); }
}

export class CorruptIndexError extends MosaixError {
  constructor(message = 'Der Bücher-Index ist beschädigt.') { super('corrupt_index', message); }
}
