import { expect, test } from 'vitest';
import { EXCEL_SESSION, ImportSessions } from '../src/imports';

const HOUR = 60 * 60 * 1000;

test('an Excel import stays alive for hours while it is used', () => {
  let now = 0;
  const sessions = new ImportSessions<string>(() => now, EXCEL_SESSION);
  const id = sessions.create('privat', 'x');
  for (let i = 0; i < 5; i++) {
    now += 2 * HOUR;
    expect(sessions.get('privat', id)).toBe('x');
  }
});
