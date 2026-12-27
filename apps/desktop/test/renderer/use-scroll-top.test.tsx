import { render } from '@testing-library/react';
import { expect, test } from 'vitest';
import { useScrollTop } from '../../src/renderer/src/ui/useScrollTop';

function Step({ step }: { step: string }) {
  const ref = useScrollTop<HTMLDivElement>(step);
  return <div ref={ref}>{step}</div>;
}

test('jeder neue Schritt beginnt oben, derselbe Schritt lässt die Position', () => {
  const area = document.body.appendChild(document.createElement('div'));
  area.className = 'content';
  const view = render(<Step step="a" />, { container: area });
  area.scrollTop = 120;
  view.rerender(<Step step="a" />);
  expect(area.scrollTop).toBe(120);
  view.rerender(<Step step="b" />);
  expect(area.scrollTop).toBe(0);
});
