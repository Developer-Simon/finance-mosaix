import { beforeEach, expect, test } from 'vitest';
import type { SheetColumn, SheetIssue } from '@mosaix/core/import';
import { setLocale } from '../../src/renderer/src/i18n';
import { issueText } from '../../src/renderer/src/import/labels';

beforeEach(() => setLocale('de'));

const columns: SheetColumn[] = [
  { col: 3, letter: 'C', main: 'Sonstiges', sub: 'Darlehn', label: 'Sonstiges/Darlehn' },
  { col: 17, letter: 'Q', main: 'Sonstiges', sub: 'Sonstiges', label: 'Sonstiges/Sonstiges' },
];

test('issueText renders every issue code with its German text', () => {
  const cases: [SheetIssue, string][] = [
    [{ code: 'text_number', sheetRow: 8, col: 3 }, 'C8: Zahl als Text gelesen'],
    [{ code: 'formula_flattened', sheetRow: 8, col: 3 }, 'C8: Formel als Wert übernommen'],
    [{ code: 'formula_cached', sheetRow: 8, col: 3 }, 'C8: Formel nicht auswertbar, gespeicherter Wert übernommen'],
    [{ code: 'link_chain', sheetRow: 8, col: 3 }, 'C8: Verweis auf eine Formel, als Wert übernommen'],
    [{ code: 'missing_nr', sheetRow: 12, col: null }, 'Zeile 12: keine Nr., wird über Text und Betrag zugeordnet'],
    [{ code: 'duplicate_nr', sheetRow: 12, col: null }, 'Zeile 12: Nr. doppelt, wird über Text und Betrag zugeordnet'],
    [{ code: 'no_end_marker', sheetRow: null, col: null }, '„Bilanz:“ nicht gefunden, Ende geschätzt'],
    [{ code: 'split_ambiguous', sheetRow: 12, col: null }, 'Zeile 12: Aufteilung nicht eindeutig, Werte einzeln übernommen'],
    [
      { code: 'formula_no_value', sheetRow: 8, col: 17 },
      'Q8: Formel ohne gespeicherten Wert – Zeile nicht importiert. Datei in Excel einmal speichern.',
    ],
    [{ code: 'not_a_number', sheetRow: 8, col: 3 }, 'C8: kein Betrag – Zelle nicht importiert'],
  ];
  for (const [issue, text] of cases) {
    expect(issueText(issue, columns)).toBe(text);
  }
});

test('issueText derives the column letter when no column list is given', () => {
  expect(issueText({ code: 'formula_no_value', sheetRow: 8, col: 17 }, null)).toBe(
    'Q8: Formel ohne gespeicherten Wert – Zeile nicht importiert. Datei in Excel einmal speichern.',
  );
});
