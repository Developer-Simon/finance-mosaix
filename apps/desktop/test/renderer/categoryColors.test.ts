import { expect, test } from 'vitest';
import type { CategoryNode } from '@mosaix/core';
import { categoryColorVar, mainCategoryOf } from '../../src/renderer/src/ui/categoryColors';

function main(id: number, name: string, children: { id: number; name: string }[] = []): CategoryNode {
  return {
    id, parentId: null, name, kind: 'expense', sortOrder: id,
    children: children.map((c, i) => ({ id: c.id, parentId: id, name: c.name, kind: 'expense', sortOrder: i })),
  };
}

const tree: CategoryNode[] = [
  main(1, 'A'),
  main(2, 'B'),
  main(3, 'C'),
  main(4, 'D', [{ id: 40, name: 'D1' }, { id: 41, name: 'D2' }]),
  main(5, 'E'),
  main(6, 'F'),
  main(7, 'G'),
];

test('Index 0 und Index 6 bekommen --c1, Index 3 bekommt --c4', () => {
  expect(categoryColorVar(1, tree)).toBe('--c1');
  expect(categoryColorVar(7, tree)).toBe('--c1');
  expect(categoryColorVar(4, tree)).toBe('--c4');
});

test('ein Kind erbt die Farbe seiner Hauptkategorie', () => {
  expect(mainCategoryOf(41, tree)?.id).toBe(4);
  expect(categoryColorVar(41, tree)).toBe('--c4');
  expect(categoryColorVar(40, tree)).toBe('--c4');
});

test('null und eine unbekannte ID ergeben null', () => {
  expect(categoryColorVar(null, tree)).toBeNull();
  expect(categoryColorVar(999, tree)).toBeNull();
  expect(mainCategoryOf(null, tree)).toBeNull();
  expect(mainCategoryOf(999, tree)).toBeNull();
});
