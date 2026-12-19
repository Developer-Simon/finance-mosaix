import { Fragment, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { ExportPreview, PreviewCell, PreviewSheet } from '@mosaix/core/export';
import { t } from '../i18n';

const MAX_TEXT = 40;

/** Lange Zelltexte werden gekürzt; der volle Text steht im Tooltip. */
function clip(text: string): string {
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text;
}

/**
 * Füllt eine Zeile auf die Spaltenzahl: Spans werden auf den freien Platz gekürzt,
 * fehlende Zellen am Ende ergänzt (bei abgeschnittenen Spalten mit '…').
 */
export function fitCells(cells: PreviewCell[], width: number, fill: string): PreviewCell[] {
  const out: PreviewCell[] = [];
  let used = 0;
  for (const cell of cells) {
    if (used >= width) break;
    const span = Math.min(Math.max(cell.span ?? 1, 1), width - used);
    out.push({ ...cell, span });
    used += span;
  }
  if (used < width) out.push({ text: fill, span: width - used });
  return out;
}

/** Zuerst das erste Monatsblatt mit Buchungen, sonst das erste Monatsblatt. */
export function defaultSheet(sheets: PreviewSheet[]): number {
  const booked = sheets.findIndex((sheet) => sheet.month !== null && sheet.bookings > 0);
  if (booked >= 0) return booked;
  const month = sheets.findIndex((sheet) => sheet.month !== null);
  return month >= 0 ? month : 0;
}

function cellClass(cell: PreviewCell): string {
  return [
    'xc',
    cell.bold && 'b',
    cell.formula && 'f',
    cell.align === 'center' && 'ctr',
    cell.align === 'right' && 'r',
  ]
    .filter(Boolean)
    .join(' ');
}

export function ExcelPreview({ preview }: { preview: ExportPreview }) {
  const id = useId();
  const sheets = preview.sheets;
  const [picked, setPicked] = useState<number | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const active = picked !== null && picked < sheets.length ? picked : defaultSheet(sheets);
  const sheet = sheets[active];
  if (!sheet) return null;

  const width = sheet.columns.length;
  const fill = sheet.columns[width - 1] === '…' ? '…' : '';
  const template = ['30px', ...sheet.columns.map((column) => (column === '…' ? '24px' : 'minmax(0, 1fr)'))].join(' ');

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const step = event.key === 'ArrowRight' ? 1 : -1;
    const next = (active + step + sheets.length) % sheets.length;
    setPicked(next);
    tabRefs.current[next]?.focus();
  }

  return (
    <div className="xl">
      <div
        role="tabpanel"
        id={`${id}-panel`}
        aria-labelledby={`${id}-tab-${active}`}
        className="xl-scroll"
      >
        <div className="xlgrid" style={{ gridTemplateColumns: template }}>
          <div className="xh" />
          {sheet.columns.map((column, index) => (
            <div key={index} className="xh">{column}</div>
          ))}
          {sheet.rows.map((row, r) => (
            <Fragment key={r}>
              <div className="xr">{row.label}</div>
              {fitCells(row.cells, width, fill).map((cell, c) => (
                <div
                  key={c}
                  className={cellClass(cell)}
                  style={{ gridColumn: `span ${cell.span}` }}
                  title={cell.text.length > MAX_TEXT ? cell.text : undefined}
                >
                  {clip(cell.text)}
                </div>
              ))}
            </Fragment>
          ))}
        </div>
      </div>
      <div role="tablist" aria-label={t('export.sheets.label')} className="xtabs" onKeyDown={onKeyDown}>
        {sheets.map((item, index) => {
          const selected = index === active;
          return (
            <button
              key={index}
              ref={(node) => {
                tabRefs.current[index] = node;
              }}
              type="button"
              role="tab"
              id={`${id}-tab-${index}`}
              aria-selected={selected}
              aria-controls={`${id}-panel`}
              tabIndex={selected ? 0 : -1}
              title={t('export.sheet.count', { count: item.bookings })}
              onClick={() => setPicked(index)}
              className="xtab"
            >
              {item.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}
