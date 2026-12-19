import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import type { CategoryNode } from '@mosaix/core';
import { CategoryPill } from '../../src/renderer/src/ui/CategoryPill';

const tree: CategoryNode[] = [
  { id: 1, parentId: null, name: 'Essen', kind: 'expense', sortOrder: 1, children: [] },
  { id: 2, parentId: null, name: 'Wohnen', kind: 'expense', sortOrder: 2, children: [] },
];

test('CategoryPill ist ein chip mit der Farbe der Hauptkategorie', () => {
  const { container } = render(<CategoryPill categoryId={2} label="Wohnen" tree={tree} />);
  const pill = container.querySelector('span.chip');
  expect(pill).not.toBeNull();
  expect(pill?.classList.contains('none')).toBe(false);
  expect(pill?.textContent).toBe('Wohnen');
  expect(pill?.getAttribute('style')).toContain('var(--c2)');
});

test('CategoryPill mit missing ist .chip.none und ohne Farbe', () => {
  const { container } = render(<CategoryPill categoryId={null} label="Neu" tree={tree} missing />);
  const pill = container.querySelector('span.chip');
  expect(pill?.classList.contains('none')).toBe(true);
  expect(pill?.getAttribute('style')).toBeNull();
  expect(screen.getByText('Neu')).toBeTruthy();
});
