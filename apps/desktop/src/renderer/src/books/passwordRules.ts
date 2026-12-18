import type { MessageKey } from '../i18n';

export const MIN_PASSWORD_LENGTH = 8;

/** Returns the first validation message for a new password pair, or null when valid. */
export function passwordError(password: string, repeat: string): MessageKey | null {
  if (password.length > 0 && password.length < MIN_PASSWORD_LENGTH) return 'books.error.tooShort';
  if (repeat.length > 0 && password !== repeat) return 'books.error.mismatch';
  return null;
}

export function isValidPassword(password: string, repeat: string): boolean {
  return password.length >= MIN_PASSWORD_LENGTH && password === repeat;
}
