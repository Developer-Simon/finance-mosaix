import { useState, type CSSProperties, type ReactNode } from 'react';
import type { PortfolioPosition, PortfolioReport } from '@mosaix/core';
import { getLocale, t } from '../i18n';
import { formatChange, formatEuro, formatEuroSigned, formatPercent } from '../reports/format';
import { Icon } from '../shell/icons';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import { useGlide } from '../ui/useGlide';
import { performanceOf, type Filters, type View } from './chartModel';
import { formatPrice, formatQuantity, inputDecimal } from './format';
import { changedPrice, PriceField } from './PriceField';

export interface PositionTableProps {
  /** Bericht des gezeigten Monats; `month` ist der Monat, in dem Kurse gespeichert werden. */
  report: PortfolioReport & { month: string };
  view: View;
  filters: Filters;
  selected: number | null;
  pending: ReadonlyMap<number, string>;
  errors: ReadonlyMap<number, string>;
  onSelect(id: number): void;
  /** Speichert einen geänderten Kurs im Monat `month`, auch wenn der Monat inzwischen gewechselt hat. */
  onPrice(id: number, input: string, month: string): void;
  onInvest(id: number): void;
}

interface Editing { id: number; month: string }

/** Monatsname ohne Jahr in der Sprache der Oberfläche, etwa „März“. */
function monthName(month: string): string {
  const [year, index] = month.split('-').map(Number) as [number, number];
  return new Intl.DateTimeFormat(getLocale() === 'de' ? 'de-DE' : 'en-US', { month: 'long', timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, index - 1, 1)));
}

/** Eingabe des Feldes: der gespeicherte Ausdruck, sonst der Kurs des Monats; ohne Kurs im Monat leer. */
function initialOf(p: PortfolioPosition): string {
  if (p.price?.kind !== 'actual') return '';
  return p.priceExpression ?? inputDecimal(p.price.micro, 6);
}

const euro = (cents: number) => <AnimatedNumber value={cents} format={formatEuro} />;
const signed = (cents: number) => <AnimatedNumber value={cents} format={formatEuroSigned} />;

const toneOf = (cents: number): string => (cents === 0 ? '' : cents > 0 ? 'up' : 'down');

/** Kurslinie der letzten zwölf Monate, ohne Monate ohne Kurs. Die Startlinie und die Farbe zeigen Gewinn oder Verlust seit dem ersten Kurs. */
function Spark({ points }: { points: number[] }) {
  if (points.length === 0) return null;
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  const n = points.length - 1 || 1;
  const x = (k: number) => 2 + (k / n) * 78;
  const y = (v: number) => 23 - ((v - lo) / (hi - lo || 1)) * 20;
  const last = points.length - 1;
  const change = points[last]! - points[0]!;
  const tone = change === 0 ? '' : change > 0 ? ' up' : ' down';
  return (
    <svg className={`pf-spark${tone}`} viewBox="0 0 84 26" preserveAspectRatio="none" aria-hidden="true">
      <line className="pf-spark-start" x1="2" x2="80" y1={y(points[0]!)} y2={y(points[0]!)} />
      <polyline
        points={points.map((v, k) => `${x(k)},${y(v)}`).join(' ')}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <line className="pf-spark-end" x1={x(last)} x2={x(last)} y1={y(points[last]!)} y2={y(points[last]!)} />
    </svg>
  );
}

/**
 * Positionen des Monats. Aktive nach Wert, verkaufte eingeklappt nach dem letzten Verkauf. Die Reihenfolge
 * friert ein, solange ein Kursfeld offen ist. Enter und Tab gehen eine Zeile weiter, Escape verwirft.
 */
export function PositionTable({ report, view, filters, selected, pending, errors, onSelect, onPrice, onInvest }: PositionTableProps) {
  const [editing, setEditing] = useState<Editing | null>(null);
  const [frozen, setFrozen] = useState<number[]>([]);
  const [soldOpen, setSoldOpen] = useState(false);

  const active = report.positions.filter((p) => p.quantity > 0);
  const sold = report.positions
    .filter((p) => p.quantity === 0)
    .sort((a, b) => (b.lastSale ?? '').localeCompare(a.lastSale ?? ''));
  const byId = new Map(active.map((p) => [p.security.id, p]));
  const everyPosition = new Map(report.positions.map((p) => [p.security.id, p]));
  const rows = editing === null
    ? active
    : frozen.map((id) => byId.get(id)).filter((p): p is PortfolioPosition => p !== undefined);
  const order = rows.map((p) => p.security.id);

  function open(id: number): void {
    setFrozen(active.map((p) => p.security.id));
    setEditing({ id, month: report.month });
  }

  /** Abschluss eines Feldes mit Bewegung: 1 Zeile weiter, -1 zurück, 0 nur verlassen. */
  function finish(id: number, month: string, input: string, move: 1 | -1 | 0): void {
    // Auch verkaufte Positionen speichern; die Navigation bleibt bei den aktiven Zeilen.
    const p = everyPosition.get(id);
    const changed = p ? changedPrice(initialOf(p), input) : null;
    if (changed !== null) onPrice(id, changed, month);
    const at = order.indexOf(id);
    const next = move === 0 || at < 0 ? undefined : order[at + move];
    setEditing(next === undefined ? null : { id: next, month });
  }

  const everyone = [...active, ...sold];
  const valueSum = everyone.reduce((sum, p) => sum + p.valueCents, 0);
  const withPerformance = everyone.flatMap((p) => (p.performance === null ? [] : [performanceOf(p.performance, filters)]));
  const totalSum = withPerformance.reduce((sum, x) => sum + x.totalCents, 0);
  const baseSum = withPerformance.reduce((sum, x) => sum + x.baseCents, 0);
  const dividendSum = everyone.reduce((sum, p) => sum + p.dividends12Cents, 0);
  const gainSum = everyone.reduce((sum, p) => sum + (p.performance?.gainCents ?? 0), 0);

  function lastCell(p: PortfolioPosition): ReactNode {
    const id = p.security.id;
    if (view === 'dividends') {
      if (p.dividends12Cents === 0) return <span className="pf-muted">–</span>;
      return (
        <>
          {euro(p.dividends12Cents)}
          {p.valueCents > 0 && <small>{t('portfolio.head.share', { pct: formatPercent(p.dividends12Cents / p.valueCents) })}</small>}
        </>
      );
    }
    if (p.performance === null) {
      return <button type="button" className="pf-link" onClick={() => onInvest(id)}>{t('portfolio.invest.add')}</button>;
    }
    // Ohne Bestand gibt es keinen Kursgewinn; gezeigt wird der realisierte, auch ohne den Filter „Verkäufe“.
    if (p.quantity === 0) {
      const { totalCents, baseCents } = view === 'value'
        ? { totalCents: p.performance.realisedCents, baseCents: p.performance.soldInvestCents }
        : performanceOf(p.performance, { ...filters, sales: true });
      return (
        <>
          <span className={toneOf(totalCents)}>{signed(totalCents)}</span>
          <small>{`${t('portfolio.sold.realised')} · ${formatChange(baseCents === 0 ? null : totalCents / baseCents)}`}</small>
        </>
      );
    }
    if (view === 'value') {
      const gain = p.performance.gainCents;
      const invest = p.performance.investCents;
      return (
        <>
          <span className={toneOf(gain)}>{signed(gain)}</span>
          <small>{formatChange(invest === 0 ? null : gain / invest)}</small>
        </>
      );
    }
    const { totalCents, baseCents } = performanceOf(p.performance, filters);
    return (
      <>
        <span className={toneOf(totalCents)}>{signed(totalCents)}</span>
        <small>{formatChange(baseCents === 0 ? null : totalCents / baseCents)}</small>
      </>
    );
  }

  function sumCell(): ReactNode {
    if (view === 'dividends') return euro(dividendSum);
    if (view === 'value') return signed(gainSum);
    return (
      <>
        {signed(totalSum)}
        <small>{formatChange(baseSum === 0 ? null : totalSum / baseSum)}</small>
      </>
    );
  }

  /** Stand des Kurses unter dem Betrag, wenn der Kurs nicht aus dem gezeigten Monat stammt. */
  function stateText(p: PortfolioPosition): string | null {
    const price = p.price;
    if (price === null || price.kind === 'actual') return null;
    if (price.kind === 'carried') return t('portfolio.state.carried', { month: monthName(price.month) });
    if (price.kind === 'trade') return t('portfolio.state.trade');
    return t('portfolio.state.later', { month: monthName(price.month) });
  }

  function renderRow(p: PortfolioPosition, index: number): ReactNode {
    const id = p.security.id;
    const name = p.security.name;
    const at = editing !== null && editing.id === id ? editing : null;
    const typed = pending.get(id);
    const error = errors.get(id);
    const depots = [...new Set(p.depots.map((d) => d.name ?? t('portfolio.form.noDepot')))].join(', ');
    const code = p.security.symbol ?? p.security.excelCode;
    const state = stateText(p);

    return (
      <tr
        key={id}
        data-card={id}
        aria-selected={selected === id}
        style={{ '--i': Math.min(index, 8) } as CSSProperties}
        onClick={(e) => {
          // Die ganze Zeile öffnet das Blatt; Knöpfe und Felder behalten ihre eigene Wirkung.
          if ((e.target as Element).closest('button, input')) return;
          // Fokus auf den Namen, damit er beim Schließen des Blatts dorthin zurückkommt.
          e.currentTarget.querySelector<HTMLButtonElement>('.pf-name')?.focus();
          onSelect(id);
        }}
      >
        <td>
          <button type="button" className="pf-name" onClick={() => onSelect(id)}>{name}</button>
          {p.estimated && <span className="pf-estimated">{t('portfolio.estimated')}</span>}
          <small>{code === null ? depots : `${code} · ${depots}`}</small>
        </td>
        <td className="spk"><Spark points={p.history.map((h) => h.micro)} /></td>
        <td className="num">{formatQuantity(p.quantity)}</td>
        <td>
          {at !== null ? (
            <PriceField
              key={`${id}:${at.month}`}
              initial={initialOf(p)}
              placeholder={p.price ? formatPrice(p.price.micro) : ''}
              label={t('portfolio.price.label', { name })}
              current={report.month}
              onCommit={(input, move) => finish(id, at.month, input, move)}
              onCancel={() => setEditing(null)}
            />
          ) : (
            <button
              type="button"
              className={`pf-price num${p.price?.kind === 'actual' ? '' : ' miss'}`}
              aria-label={t('portfolio.price.change', { name })}
              onClick={() => open(id)}
            >
              {typed !== undefined ? (typed === '' ? '–' : typed) : p.price ? formatPrice(p.price.micro) : '–'}
            </button>
          )}
          {at === null && state !== null && <small className="w">{state}</small>}
          {error !== undefined && <span className="portfolio-price-error" role="alert">{error}</span>}
        </td>
        <td className="num">{p.price === null ? '–' : euro(p.valueCents)}</td>
        <td className="num" key={view}>{lastCell(p)}</td>
      </tr>
    );
  }

  const body = useGlide<HTMLTableSectionElement>([...rows, ...(soldOpen ? sold : [])].map((p) => p.security.id).join('|'));

  const missing = report.missingPrices;
  const headLast = view === 'dividends'
    ? t('portfolio.col.dividends12')
    : view === 'value'
      ? t('portfolio.head.gain')
      : t('portfolio.col.performance');

  return (
    <section className="card pf-positions">
      <div className="pf-pos-wrap">
        <table className="pf-pos num">
          <colgroup>
            <col />
            <col className="spk" style={{ width: '20%' }} />
            <col style={{ width: '11%' }} />
            <col style={{ width: 176 }} />
            <col style={{ width: '13%' }} />
            <col style={{ width: '15%' }} />
          </colgroup>
          <thead>
            <tr>
              <th>
                {active.length === 1 ? t('portfolio.positions.one') : t('portfolio.positions.many', { n: active.length })}
                {missing > 0 && (
                  <span className="pf-warn">
                    <Icon name="alert" />
                    {missing === 1 ? t('portfolio.missing.one') : t('portfolio.missing.many', { n: missing })}
                  </span>
                )}
              </th>
              <th className="spk">{t('portfolio.col.months12')}</th>
              <th>{t('portfolio.col.shares')}</th>
              <th>{t('portfolio.col.price')}</th>
              <th>{t('portfolio.col.amount')}</th>
              <th>{headLast}</th>
            </tr>
          </thead>
          <tbody ref={body}>
            {rows.map((p, i) => renderRow(p, i))}
            {sold.length > 0 && (
              <tr className="pf-sold">
                <td colSpan={6}>
                  <button type="button" className="pf-link" aria-expanded={soldOpen} onClick={() => setSoldOpen(!soldOpen)}>
                    {sold.length === 1 ? t('portfolio.sold.one') : t('portfolio.sold.many', { n: sold.length })}
                  </button>
                </td>
              </tr>
            )}
            {soldOpen && sold.map((p, i) => renderRow(p, i))}
            <tr className="pf-sum">
              <td>{t('portfolio.sum')}</td>
              <td className="spk" />
              <td />
              <td />
              <td className="num">{euro(valueSum)}</td>
              <td className="num" key={view}>{sumCell()}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}
