import type { Account, Category, CategoryNode, Line, Transaction } from '@mosaix/core';
import type { Lookups } from '../../src/renderer/src/ledger/listModel';

/** Standardbaum wie beim Anlegen eines Buchs: 7 Hauptkategorien, 23 Unterkategorien. */
const TREE: [string, string[]][] = [
  ['Einnahmen', ['Gehalt', 'Einnahmen', 'Bargeld']],
  ['Sicherheit und Bildung', ['Versicherung', 'Behörden', 'Gesundheit', 'Bildung/Beruf']],
  ['Investment', ['Costs', 'Long-Pos', 'Sell/+Profit']],
  ['Hobby und Freizeit', ['Hobby', 'Gastro/Event', 'Abos', 'Lifestyle']],
  ['Wohnen & Leben', ['Kosten', 'Einrichtung', 'Lebensmittel']],
  ['Mobilität', ['KFZ Betrieb', 'KFZ Laden', 'ÖPNV/Taxi']],
  ['Sonstiges', ['Geschenke', 'Darlehn', 'Sonstiges']],
];

let nextId = 1;
export const cats: CategoryNode[] = TREE.map(([name, children], index) => {
  const top: Category = { id: nextId++, parentId: null, name, kind: 'expense', sortOrder: index };
  const kids: Category[] = children.map((child, childIndex) => ({
    id: nextId++, parentId: top.id, name: child, kind: 'expense', sortOrder: childIndex,
  }));
  return { ...top, children: kids };
});

const childId = (parent: string, child: string): number =>
  cats.find((c) => c.name === parent)!.children.find((c) => c.name === child)!.id;

export const GEHALT = childId('Einnahmen', 'Gehalt');
export const LEBENSMITTEL = childId('Wohnen & Leben', 'Lebensmittel');
export const SONSTIGES_CHILD = childId('Sonstiges', 'Sonstiges');
export const KFZ_BETRIEB = childId('Mobilität', 'KFZ Betrieb');

export const accounts: Account[] = [
  { id: 1, name: 'Haushalt', archived: false },
  { id: 2, name: 'Giro', archived: false },
];

export const lk: Lookups = { accounts, categories: cats, month: '2026-06' };

type TxOver = Partial<Omit<Transaction, 'lines'>> & { lines?: Partial<Line>[] };

/** Vollständige Transaction mit Standardwerten; Teilzeilen bekommen position, expression und linkedLineId. */
export function mkTx({ lines = [{}], ...rest }: TxOver = {}): Transaction {
  return {
    id: 1, date: '2026-06-01', dateIsEstimated: false, accountId: 1, text: '', note: '',
    totalCents: null, excelNr: null,
    ...rest,
    lines: lines.map((line, index) => ({
      id: index + 1, position: index, categoryId: null, amountCents: 0, expression: null, linkedLineId: null,
      ...line,
    })),
  };
}
