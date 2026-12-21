import { describe, expect, test } from 'vitest';
import { kindOfFile, routeFiles } from '../../src/renderer/src/import/importKind';

const f = (name: string, type = '') => new File(['x'], name, { type });

describe('Importart nach Dateityp', () => {
  test('Endung entscheidet, Groß-/Kleinschreibung egal', () => {
    expect(kindOfFile(f('Haushalt.XLSX'))).toBe('excel');
    expect(kindOfFile(f('Auszug.pdf'))).toBe('statements');
    expect(kindOfFile(f('notizen.txt'))).toBeNull();
  });

  test('mehrere PDFs sind ein Import, mehrere Excel-Dateien nicht, Mischungen nicht', () => {
    expect(routeFiles([f('a.pdf'), f('b.pdf')])).toMatchObject({ ok: true, kind: 'statements' });
    expect(routeFiles([f('a.xlsx')])).toMatchObject({ ok: true, kind: 'excel' });
    expect(routeFiles([f('a.xlsx'), f('b.xlsx')])).toEqual({ ok: false, reason: 'multiExcel' });
    expect(routeFiles([f('a.xlsx'), f('b.pdf')])).toEqual({ ok: false, reason: 'mixed' });
    expect(routeFiles([f('a.csv')])).toEqual({ ok: false, reason: 'unsupported' });
  });
});
