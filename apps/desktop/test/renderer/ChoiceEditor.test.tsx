import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { ChoiceEditor, type Choice } from '../../src/renderer/src/ledger/ChoiceEditor';
import { cats } from './fixtures';
import { categoryPath } from '../../src/renderer/src/ledger/listModel';

const choices: Choice[] = cats.flatMap((top) =>
  top.children.length === 0
    ? [{ id: top.id, label: top.name }]
    : top.children.map((child) => ({ id: child.id, label: categoryPath(child.id, cats) })),
);

describe('ChoiceEditor', () => {
  test('preselect shows all entries and marks the current one without filtering', async () => {
    const current = 'Wohnen & Leben / Lebensmittel';
    const onPick = vi.fn();
    render(<ChoiceEditor choices={choices} initial={current} preselect onPick={onPick} onCancel={vi.fn()} />);
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('');
    expect(screen.getAllByRole('option').length).toBe(choices.length);
    expect(screen.getByRole('option', { selected: true }).textContent).toBe(current);
    await userEvent.setup().keyboard('{Enter}');
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ label: current }));
  });

  test('preselect filters when the text is not an entry, for example a typed character', () => {
    render(<ChoiceEditor choices={choices} initial="x" preselect onPick={vi.fn()} onCancel={vi.fn()} />);
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('x');
  });

  test('filters by the initial text', () => {
    render(<ChoiceEditor choices={choices} initial="lebens" onPick={vi.fn()} onCancel={vi.fn()} />);
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(1);
    expect(options[0]!.textContent).toBe('Wohnen & Leben / Lebensmittel');
  });

  test('every typed word has to match', async () => {
    const user = userEvent.setup();
    render(<ChoiceEditor choices={choices} initial="" onPick={vi.fn()} onCancel={vi.fn()} />);
    await user.type(screen.getByRole('textbox'), 'wo le');
    expect(screen.getByText('Wohnen & Leben / Lebensmittel')).toBeTruthy();
  });

  test('arrow down and enter pick the second match', async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    render(<ChoiceEditor choices={choices} initial="e" onPick={onPick} onCancel={vi.fn()} />);
    const matches = screen.getAllByRole('option');
    expect(matches.length).toBeGreaterThan(1);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ label: matches[1]!.textContent }));
  });

  test('escape cancels', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<ChoiceEditor choices={choices} initial="leb" onPick={vi.fn()} onCancel={onCancel} />);
    await user.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  test('action is the last option after the filter and enter on it calls only the action', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    const onPick = vi.fn();
    render(
      <ChoiceEditor
        choices={choices}
        initial="lebens"
        onPick={onPick}
        onCancel={vi.fn()}
        action={{ label: 'Aufteilen …', onPick: onAction }}
      />,
    );
    const options = screen.getAllByRole('option');
    expect(options.at(-1)!.textContent).toBe('Aufteilen …');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onPick).not.toHaveBeenCalled();
  });

  test('action stays available when the filter has no matches', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(
      <ChoiceEditor
        choices={choices}
        initial="xyzzy"
        onPick={vi.fn()}
        onCancel={vi.fn()}
        action={{ label: 'Aufteilen …', onPick: onAction }}
      />,
    );
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(1);
    expect(options[0]!.textContent).toBe('Aufteilen …');
    await user.keyboard('{Enter}');
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  test('without matches shows the empty hint and enter picks nothing', async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    render(<ChoiceEditor choices={choices} initial="xyzzy" onPick={onPick} onCancel={vi.fn()} />);
    expect(screen.getByText('Keine Treffer')).toBeTruthy();
    await user.keyboard('{Enter}');
    expect(onPick).not.toHaveBeenCalled();
  });
});
