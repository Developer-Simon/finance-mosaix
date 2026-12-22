import { expect, test } from 'vitest';
import { addMemory, MEMORY_LIMIT, readMemory, removeMemory } from '../src/assistant/memory';
import { freshDb } from './statement-helpers';

const TODAY = new Date('2031-05-06T10:00:00Z');

const setMeta = (db: ReturnType<typeof freshDb>, value: string) => {
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run('assistant.memory', value);
};

test('a note is saved with its day, read back and removed', () => {
  const db = freshDb();
  const note = addMemory(db, 'Sportverein immer unter Freizeit > Sport', TODAY);
  expect(note).toEqual({ id: 1, text: 'Sportverein immer unter Freizeit > Sport', created: '2031-05-06' });
  if (typeof note === 'string') throw new Error('Notiz nicht gespeichert');
  expect(readMemory(db)).toEqual([note]);
  expect(removeMemory(db, note.id)).toBe(true);
  expect(readMemory(db)).toEqual([]);
  expect(removeMemory(db, note.id)).toBe(false);
  db.close();
});

test('the 51st note is refused as full', () => {
  const db = freshDb();
  for (let i = 0; i < MEMORY_LIMIT; i += 1) expect(addMemory(db, `Notiz ${i}`, TODAY)).not.toBe('full');
  expect(readMemory(db)).toHaveLength(MEMORY_LIMIT);
  expect(addMemory(db, 'Zu viel', TODAY)).toBe('full');
  expect(readMemory(db)).toHaveLength(MEMORY_LIMIT);
  db.close();
});

test('text becomes one trimmed line without control characters; empty or over 200 characters is invalid', () => {
  const db = freshDb();
  expect(addMemory(db, '  Zeile eins\nZeile zwei\u0007  ', TODAY)).toMatchObject({ text: 'Zeile eins Zeile zwei' });
  expect(addMemory(db, ' \n\t ', TODAY)).toBe('invalid');
  expect(addMemory(db, 'x'.repeat(201), TODAY)).toBe('invalid');
  expect(addMemory(db, 'x'.repeat(200), TODAY)).toMatchObject({ text: 'x'.repeat(200) });
  db.close();
});

test('broken content reads as no notes', () => {
  const db = freshDb();
  setMeta(db, '{kaputt');
  expect(readMemory(db)).toEqual([]);
  setMeta(db, '[{"id":"eins","text":"x","created":"2031-01-01"}]');
  expect(readMemory(db)).toEqual([]);
  setMeta(db, '{"id":1}');
  expect(readMemory(db)).toEqual([]);
  db.close();
});

test('a removed note id is never given out again', () => {
  const db = freshDb();
  const first = addMemory(db, 'Erste', TODAY);
  if (typeof first === 'string') throw new Error('Notiz nicht gespeichert');
  expect(removeMemory(db, first.id)).toBe(true);
  const second = addMemory(db, 'Zweite', TODAY);
  expect(second).toMatchObject({ id: 2, text: 'Zweite' });
  db.close();
});

test('a broken last id counts as zero and the highest existing id still wins', () => {
  const db = freshDb();
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run('assistant.memory.lastId', 'kaputt');
  setMeta(db, '[{"id":7,"text":"Alt","created":"2031-01-01"}]');
  expect(addMemory(db, 'Neu', TODAY)).toMatchObject({ id: 8 });
  db.close();
});
