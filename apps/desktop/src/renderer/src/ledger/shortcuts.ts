export type ShortcutAction = 'undo' | 'redo' | 'prevMonth' | 'nextMonth' | 'split';

export function shortcutFor(
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>,
  platform: 'mac' | 'other',
): ShortcutAction | null {
  const mod = platform === 'mac' ? e.metaKey : e.ctrlKey;
  const key = e.key.toLowerCase();

  if (e.altKey && !mod && !e.shiftKey && e.key === 'ArrowLeft') return 'prevMonth';
  if (e.altKey && !mod && !e.shiftKey && e.key === 'ArrowRight') return 'nextMonth';
  if (e.altKey) return null;

  if (mod && key === 'z') return e.shiftKey ? 'redo' : 'undo';
  if (platform === 'other' && e.ctrlKey && !e.shiftKey && key === 'y') return 'redo';
  if (mod && key === 'pageup') return 'prevMonth';
  if (mod && key === 'pagedown') return 'nextMonth';
  if (mod && e.shiftKey && key === 'a') return 'split';
  return null;
}

/** Shifts a `YYYY-MM` month by whole months, crossing year boundaries. */
export function shiftMonth(month: string, delta: number): string {
  const [year, mon] = month.split('-').map(Number) as [number, number];
  const d = new Date(year, mon - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function currentMonth(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/** True for targets that take text input, where undo/redo belong to the field. */
export function isTextInput(target: EventTarget | null): boolean {
  const el = target as Partial<HTMLElement> | null;
  if (!el || typeof el !== 'object' || typeof el.tagName !== 'string') return false;
  return el.isContentEditable === true || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA';
}
