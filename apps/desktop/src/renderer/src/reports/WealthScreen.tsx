import { useEffect, useState, type ReactNode } from 'react';
import type { WealthPoint } from '@mosaix/core';
import type { ReportsApi } from '../api/reports';
import { formatDate, monthLabel } from '../deposits/format';
import { currentMonth } from '../ledger/shortcuts';
import { t } from '../i18n';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import { Icon } from '../shell/icons';
import { Segmented } from '../ui/Segmented';
import { usePalette } from './chartTheme';
import { formatEuro } from './format';
import { trendRange, type TrendPreset } from './trendModel';
import { useReport } from './useReport';
import { WealthChart, WealthKindSwitch } from './WealthChart';
import { PriceNote, WealthChangeCard, WealthComposition, WealthDelta } from './WealthDetails';
import { centsOf, fillRange, layerColor, layersOf, reachMonths, selectedPoint, wealthTotal, type WealthKind } from './wealthModel';

const PRESETS: TrendPreset[] = ['12', '24', 'year'];
/** Dauer der Einblendung beim ersten Laden; danach entfällt die Klasse `intro`. */
const INTRO_MS = 900;

/** Der Zeitraum endet am Monat der Kopfzeile, höchstens am laufenden Monat. */
const clampToCurrent = (end: string, current: string): string => (end > current ? current : end);

/** Seite „Vermögen“: Kopf mit dem Monat unter dem Zeiger oder dem gewählten, Diagramm, Veränderung und Zusammensetzung. */
export function WealthScreen({ api, month, setMonth, kind, onKind, onOpenBalances, onOpenDeposits, onOpenPortfolio }: {
  api: ReportsApi;
  month: string;
  setMonth(month: string): void;
  kind: WealthKind;
  onKind(kind: WealthKind): void;
  onOpenBalances(): void;
  onOpenDeposits(): void;
  onOpenPortfolio(): void;
}): ReactNode {
  const palette = usePalette();
  const [preset, setPreset] = useState<TrendPreset>('12');
  // Ende des Zeitraums; anfangs der Monat der Kopfzeile.
  const [end, setEnd] = useState(month);
  const [table, setTable] = useState(false);
  const [hot, setHot] = useState<string | null>(null);
  const [intro, setIntro] = useState(true);

  const current = currentMonth();
  const inside = (m: string, e: string): boolean => {
    const range = trendRange(preset, clampToCurrent(e, current));
    return m >= range.from && m <= range.to;
  };
  // Liegt der Monat der Kopfzeile außerhalb, wird er das neue Ende; schon in diesem Render, damit nicht zuerst der alte Zeitraum angefragt wird.
  let windowEnd = end;
  if (end !== month && !inside(month, end)) {
    windowEnd = month;
    setEnd(month);
  }
  const endMonth = clampToCurrent(windowEnd, current);
  const { from, to } = trendRange(preset, endMonth);

  const { data: report, error } = useReport(() => api.wealth({ from, to }), [api, from, to]);

  // Die Frist läuft erst, wenn die Zahlen da sind, sonst bricht die Einblendung bei langsamem Laden ab.
  const loaded = report !== null;
  useEffect(() => {
    if (!loaded) return;
    const id = setTimeout(() => setIntro(false), INTRO_MS);
    return () => clearTimeout(id);
  }, [loaded]);

  if (error) return <p className="hint" role="alert">{error}</p>;

  const known = report?.points ?? [];
  // Ohne jeden Stand zeigt die Seite den Hinweis, sonst jeden Monat des Zeitraums.
  const points = report?.recorded ? fillRange(known, from, to, current) : [];
  const selected = selectedPoint(points.filter((p) => !p.future), month);
  const shown = (hot !== null ? points.find((p) => p.month === hot) : undefined) ?? selected;
  const reach = selected ? reachMonths(selected) : null;
  // Die Schichten richten sich nach dem Buch: das Depot nur, wenn es eins hat.
  const layers = layersOf(report?.hasPortfolio ?? false);
  const periodSwitch = (
    <Segmented<TrendPreset>
      label={t('trend.range')}
      value={preset}
      choices={PRESETS.map((p) => ({ value: p, label: t(`trend.preset.${p}`) }))}
      onChange={(p) => {
        setPreset(p);
        setEnd(month);
      }}
    />
  );

  const due = selected ? selected.items.filter((item) => item.dueSince !== null) : [];

  return (
    <div className={`wealth-page${intro ? ' intro' : ''}`}>
      {report && points.length === 0 ? (
        <section className="card wealth-card wealth-empty">
          <Icon name="balances" />
          <b>{t('wealth.empty')}</b>
          <p>{t('wealth.emptyHint')}</p>
          <button type="button" className="btn primary" onClick={onOpenBalances}>{t('wealth.openBalances')}</button>
        </section>
      ) : null}

      {points.length > 0 && shown && (
        <section className="card wealth-card">
          <div className="wealth-top">
            <div>
              <span className="lab">{t('wealth.title')} · {monthLabel(shown.month)}</span>
              <div className="wealth-sum num">
                <AnimatedNumber value={wealthTotal(shown)} format={formatEuro} from={intro ? 0 : undefined} instant={hot !== null} />
              </div>
              {/* Eine Zeile fester Höhe: mit und ohne Kursvermerk bleibt das Diagramm stehen. */}
              <div className="wealth-status">
                <WealthDelta point={shown} />
                <PriceNote point={shown} />
              </div>
            </div>
            <div className="wealth-reach">
              <span className="lab">{t('wealth.reach')}</span>
              <b className="num">
                {reach === null ? '–' : reach === 1 ? t('wealth.reachMonth') : t('wealth.reachMonths', { n: reach })}
              </b>
              {selected?.averageExpenseCents != null && (
                <span className="wealth-sub num">{t('wealth.reachBasis', { amount: formatEuro(selected.averageExpenseCents) })}</span>
              )}
            </div>
          </div>
          <div className="wealth-layers">
            {layers.map((id) => (
              <div key={id}>
                <span className="lab"><span className="wealth-sw" style={{ background: layerColor(palette, id) }} />{t(`wealth.layer.${id}`)}</span>
                <b className="num">
                  <AnimatedNumber value={centsOf(shown, id)} format={formatEuro} from={intro ? 0 : undefined} instant={hot !== null} />
                </b>
              </div>
            ))}
          </div>

          <div className="wealth-plot">
            <WealthChart
              points={points}
              kind={kind}
              table={table}
              selected={month}
              layers={layers}
              onHot={setHot}
              onPick={setMonth}
            />
          </div>
          <div className="wealth-bar">
            {periodSwitch}
            <span className="grow" />
            <WealthKindSwitch kind={kind} onKind={onKind} table={table} onTable={setTable} />
          </div>
        </section>
      )}

      {due.map((item) => (
        <div key={`${item.layer}-${item.id}`} className="dep-hint">
          <Icon name="alert" />
          <div className="dep-hint-text">
            <b>{t('wealth.due', { name: item.name, date: formatDate(item.dueSince!) })}</b>
            <span>{t('wealth.dueHint')}</span>
          </div>
          <button type="button" className="btn" onClick={onOpenDeposits}>{t('deposits.check')}</button>
        </div>
      ))}

      {points.length > 0 && (
        <div className="wealth-two">
          <WealthChangeCard change={report?.change ?? null} onOpenBalances={onOpenBalances} />
          {selected && (
            <WealthComposition
              point={selected}
              onOpenBalances={onOpenBalances}
              onOpenDeposits={onOpenDeposits}
              onOpenPortfolio={onOpenPortfolio}
            />
          )}
        </div>
      )}
    </div>
  );
}
