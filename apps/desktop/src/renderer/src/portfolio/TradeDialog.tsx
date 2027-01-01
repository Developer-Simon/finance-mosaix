import { useEffect, useRef, useState } from 'react';
import type { TradeEntry } from '@mosaix/core';
import { holdingAt, previewTrade, type Trade, type TradeInput, type TradeKind, type TradePreview } from '@mosaix/core/portfolio';
import type { PortfolioApi } from '../api/portfolio';
import { DialogHead } from '../balances/DialogHead';
import { formatDate } from '../deposits/format';
import { errorText, t, useLocale } from '../i18n';
import { formatEuro } from '../reports/format';
import { DateField } from '../ui/DateField';
import { Modal } from '../ui/Modal';
import { Segmented } from '../ui/Segmented';
import { type MenuChoice, SelectMenu } from '../ui/SelectMenu';
import { Icon } from '../shell/icons';
import { formatQuantity, inputDecimal } from './format';
import { computedAmount, emptyTrade, formOfTrade, parseTrade, withKindOf, type TradeForm } from './tradeForm';

type Options = Awaited<ReturnType<PortfolioApi['options']>>;
type Detail = Awaited<ReturnType<PortfolioApi['detail']>>;

export interface TradeDialogProps {
  api: PortfolioApi;
  mode: 'create' | 'edit';
  /** Nur beim Bearbeiten: der Vorgang, dessen Felder vorbelegt werden. */
  trade?: Trade;
  /** Vorbelegtes Wertpapier beim Anlegen. */
  securityId?: number;
  /** Der gezeigte Monat; beim Anfangsbestand ist der Erste dieses Monats der Stichtag. */
  month: string;
  today: string;
  /** Wirft bei Ablehnung; der Dialog bleibt dann offen und zeigt die Meldung. */
  onSubmit(entry: TradeEntry): Promise<void>;
  onClose(): void;
}

const dash = '–';
/** Invest in Millionstel Euro je Stück, als Betrag in Cent für die Anzeige. */
const centsOfMicro = (micro: number): number => Math.round(micro / 10_000);
/** Depot-Auswahl: Zahl für ein Depot, „none“ ohne Depot, „new“ für ein neues Depot. */
type DepotChoice = number | 'none' | 'new';
/** Zieldepot eines Übertrags: Zahl für ein Depot, „new“ für ein neues, „foreign“ für ein fremdes, „none“ solange nichts gewählt ist. */
type TargetChoice = number | 'new' | 'foreign' | 'none';

/** Wert und Kursgewinn eines Anfangsbestands im gezeigten Monat, mit dem neuen Vorgang. Null, wenn nicht rechenbar. */
function openingFigures(trades: Trade[], prices: Detail['prices'], month: string): { value: number; gain: number } | null {
  try {
    const holding = holdingAt(trades, prices, month);
    return { value: holding.valueCents, gain: holding.valueCents - holding.investCents };
  } catch {
    return null;
  }
}

/** Dialog „Vorgang eintragen“ und „Vorgang bearbeiten“: Felder je Art, Vorschau und Eintragen. */
export function TradeDialog({ api, mode, trade, securityId, month, today, onSubmit, onClose }: TradeDialogProps) {
  useLocale();
  const [form, setForm] = useState<TradeForm>(() =>
    mode === 'edit' && trade !== undefined
      ? formOfTrade(trade)
      : emptyTrade({ today, month, securityId: securityId ?? null, lastDepotId: null }));
  const [options, setOptions] = useState<Options | null>(null);
  const [detail, setDetail] = useState<{ id: number; data: Detail } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Sperre gegen Doppelklick: das Zustandsfeld allein wirkt erst nach dem nächsten Rendern.
  const pending = useRef(false);
  // Ein vom Nutzer gewähltes Depot bleibt stehen; sonst übernimmt die Vorbelegung das Depot des letzten Vorgangs.
  const depotTouched = useRef(false);

  useEffect(() => {
    let live = true;
    api.options().then((o) => { if (live) setOptions(o); }, (err: unknown) => { if (live) setError(errorText(err)); });
    return () => { live = false; };
  }, [api]);

  const sid = form.securityId;
  useEffect(() => {
    if (typeof sid !== 'number') return;
    let live = true;
    api.detail(sid, month).then((data) => {
      if (!live) return;
      setDetail({ id: sid, data });
      if (mode === 'create' && !depotTouched.current) {
        setForm((f) => ({ ...f, depotId: data.trades[0]?.depotId ?? null }));
      }
    }, (err: unknown) => { if (live) setError(errorText(err)); });
    return () => { live = false; };
  }, [api, sid, month, mode]);

  const entry = parseTrade(form, today);
  const shown = typeof sid === 'number' && detail !== null && detail.id === sid ? detail.data : null;
  const data = sid === 'new' ? { trades: [] as Trade[], prices: [] as Detail['prices'] } : shown;
  const editId = mode === 'edit' && trade !== undefined ? trade.id : null;

  let preview: TradePreview | null = null;
  let opening: { value: number; gain: number } | null = null;
  if (entry !== null && data !== null) {
    const depotId = entry.depot === null ? null : 'id' in entry.depot ? entry.depot.id : -1;
    const input: TradeInput = {
      securityId: typeof sid === 'number' ? sid : 0, depotId, kind: entry.kind, date: entry.date,
      quantity: entry.quantity, amountCents: entry.amountCents, feeCents: entry.feeCents, priceMicro: entry.priceMicro,
      split: entry.split, source: 'manual', estimated: false, transactionId: null,
      // Ein neues Zieldepot hat noch keine Id; -1 hält es in der Vorschau vom fremden Depot (null) getrennt.
      ...(entry.kind === 'transfer' ? { toDepotId: entry.toDepot == null ? null : 'id' in entry.toDepot ? entry.toDepot.id : -1 } : {}),
    };
    preview = previewTrade(data, input, editId);
    if (entry.kind === 'open') {
      const others = data.trades.filter((x) => x.id !== editId);
      opening = openingFigures([...others, { ...input, id: editId ?? 0 }], data.prices, month);
    }
  }

  // Beim Verkauf gehört eine Vorschau zum Wertpapier; fehlt sie (lädt oder ist fehlgeschlagen), ist Eintragen gesperrt.
  // Ein neues Wertpapier rechnet ohne Vorgänge und braucht keine Detailangaben.
  const previewMissing = form.kind === 'sell' && data === null;
  const blocked = entry === null || preview?.oversold != null || previewMissing;
  const kindName = (kind: TradeKind) => t(`portfolio.kind.${kind}`);

  // Meldung zur Unterdeckung: mit Depot und Stück, wenn der Vorgang selbst nicht gedeckt ist, sonst mit dem Datum.
  const depotName = (id: number | null): string | null => (id === null ? null : options?.depots.find((d) => d.id === id)?.name ?? null);
  let shortage: string | null = null;
  if (preview?.oversold) {
    const ownDepot = entry?.depot && 'id' in entry.depot ? entry.depot.id : null;
    const name = preview.oversold.own ? depotName(ownDepot) : null;
    const n = formatQuantity(preview.availableQuantity);
    if (preview.oversold.own) shortage = name !== null ? t('portfolio.form.shortAt', { depot: name, n }) : t('portfolio.form.short', { n });
    else shortage = t('error.oversold', { date: formatDate(preview.oversold.date) });
  }

  const set = <K extends keyof TradeForm>(key: K) => (value: TradeForm[K]) => setForm((f) => ({ ...f, [key]: value }));
  // Ohne von Hand gesetzten Betrag folgt er Stück, Kurs und Gebühr.
  const withAmount = (f: TradeForm): TradeForm => {
    if (f.amountFixed || (f.kind !== 'buy' && f.kind !== 'sell')) return f;
    const cents = computedAmount(f);
    return { ...f, amount: cents === null ? '' : inputDecimal(cents, 2) };
  };
  const edit = (patch: Partial<TradeForm>) => setForm((f) => withAmount({ ...f, ...patch }));

  const submit = async () => {
    if (entry === null || blocked || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(entry);
    } catch (err) {
      setError(errorText(err));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  // Auswahl Art: in der Funktion, damit ein Sprachwechsel greift.
  const kinds: MenuChoice<TradeKind>[] = (['buy', 'sell', 'dividend', 'split', 'open', 'transfer'] as const).map((k) => ({ value: k, label: kindName(k) }));
  const securityChoices: MenuChoice<number | 'new'>[] = [
    ...(options?.securities ?? []).map((s) => ({ value: s.id, label: s.name })),
    { value: 'new', label: t('portfolio.form.newSecurity') },
  ];
  // Archivierte Depots stehen nur da, wenn der Vorgang sie schon nutzt.
  const offered = (selected: number | 'new' | 'foreign' | null) => (options?.depots ?? []).filter((d) => !d.archived || d.id === selected);
  const depotChoices: MenuChoice<DepotChoice>[] = [
    { value: 'none', label: t('portfolio.form.noDepot') },
    ...offered(form.depotId).map((d) => ({ value: d.id, label: d.name, icon: 'depot' as const })),
    { value: 'new', label: t('portfolio.form.newDepot'), icon: 'plus' },
  ];
  // Ein Übertrag braucht ein Quelldepot: „Ohne Depot“ und ein neues Depot gibt es dafür nicht.
  // Ohne gewähltes Quelldepot steht der Platzhalter in der Auswahl, sonst zeigte sie einen Wert, den sie nicht anbietet.
  const sourceChoices: MenuChoice<DepotChoice>[] = form.kind === 'transfer'
    ? [
      ...(form.depotId === null ? [{ value: 'none' as const, label: t('portfolio.form.chooseDepot') }] : []),
      ...offered(form.depotId).map((d) => ({ value: d.id, label: d.name, icon: 'depot' as const })),
    ]
    : depotChoices;
  const targetChoices: MenuChoice<TargetChoice>[] = [
    ...(form.toDepotId === null ? [{ value: 'none' as const, label: t('portfolio.form.chooseDepot') }] : []),
    ...offered(form.toDepotId).filter((d) => d.id !== form.depotId).map((d) => ({ value: d.id, label: d.name, icon: 'depot' as const })),
    { value: 'new', label: t('portfolio.form.newDepot'), icon: 'plus' },
    { value: 'foreign', label: t('portfolio.trade.foreign'), icon: 'bank' },
  ];
  const targetValue: TargetChoice = form.toDepotId ?? 'none';
  const depotValue: DepotChoice = form.depotId === null ? 'none' : form.depotId;
  const chosenDepot = typeof form.depotId === 'number' ? options?.depots.find((d) => d.id === form.depotId) : undefined;
  const securityName = (id: number | 'new') => (id === 'new' ? t('portfolio.form.newSecurity') : options?.securities.find((s) => s.id === id)?.name ?? (detail?.data.security.id === id ? detail.data.security.name : ''));

  const title = mode === 'create' ? t('portfolio.add') : t('portfolio.dlg.edit');
  const euro = (cents: number | null | undefined) => (cents == null ? dash : formatEuro(cents));
  const calc: [string, string][] = [];
  if (entry !== null && preview !== null) {
    switch (entry.kind) {
      case 'buy':
        calc.push([t('portfolio.dlg.preview.cost'), euro(entry.amountCents)]);
        calc.push([t('portfolio.dlg.preview.after'), formatQuantity(preview.quantityAfter)]);
        calc.push([t('portfolio.dlg.preview.investAfter'), preview.investPerShareMicro === null ? dash : euro(centsOfMicro(preview.investPerShareMicro))]);
        break;
      case 'sell':
        calc.push([t('portfolio.dlg.preview.proceeds'), euro(entry.amountCents)]);
        calc.push([t('portfolio.dlg.preview.after'), formatQuantity(preview.quantityAfter)]);
        calc.push([t('portfolio.dlg.preview.gain'), euro(preview.gainCents)]);
        break;
      case 'dividend': {
        const year = Number(entry.date.slice(0, 4));
        const before = shown?.dividendsByYear.find((y) => y.year === year)?.cents ?? 0;
        // Gezählt wird nur bis zum gezeigten Monat; ein Vorgang danach fließt nicht ein.
        const inMonth = entry.date.slice(0, 7) <= month;
        calc.push([t('portfolio.dlg.preview.dividendsYear'), euro(before + (inMonth ? entry.amountCents ?? 0 : 0))]);
        break;
      }
      case 'split':
        calc.push([t('portfolio.dlg.preview.before'), formatQuantity(preview.quantityBefore)]);
        calc.push([t('portfolio.dlg.preview.after'), formatQuantity(preview.quantityAfter)]);
        break;
      case 'open':
        calc.push([t('portfolio.dlg.preview.value'), opening === null ? dash : euro(opening.value)]);
        calc.push([t('portfolio.dlg.preview.priceGain'), opening === null ? dash : euro(opening.gain)]);
        break;
      case 'transfer':
        calc.push([t('portfolio.dlg.preview.after'), formatQuantity(preview.quantityAfter)]);
        break;
    }
  }

  return (
    <Modal open onClose={onClose} label={title} className="dep-dialog trade-dialog">
      <DialogHead icon="portfolio" title={title} />
      <form
        className="dep-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {mode === 'create' ? (
          <div className="wide dep-kind">
            <SelectMenu<TradeKind>
              label={t('portfolio.dlg.kind')}
              className="stacked fill"
              value={form.kind}
              choices={kinds}
              onChange={(kind) => setForm((f) => {
                const next = withAmount(withKindOf(f, kind, { today, month }));
                // Ein Übertrag braucht ein Quelldepot: ohne oder mit neuem Depot nimmt er das erste vorhandene, das nicht Ziel ist.
                if (kind !== 'transfer' || (next.depotId !== null && next.depotId !== 'new')) return next;
                const target = typeof next.toDepotId === 'number' ? next.toDepotId : null;
                return { ...next, depotId: options?.depots.find((d) => d.id !== target && !d.archived)?.id ?? null };
              })}
            />
          </div>
        ) : (
          <div className="wide">
            <span className="pf-trade-fixed">{t('portfolio.dlg.kind')}: {kindName(form.kind)}</span>
          </div>
        )}

        {mode === 'create' && (
          <div className="wide">
            <SelectMenu<number | 'new'>
              label={t('portfolio.dlg.security')}
              className="stacked fill"
              value={form.securityId}
              choices={securityChoices}
              onChange={(id) => {
                depotTouched.current = false;
                set('securityId')(id);
              }}
            />
          </div>
        )}
        {mode === 'edit' && (
          <div className="wide">
            <span className="pf-trade-fixed">{t('portfolio.dlg.security')}: {securityName(form.securityId)}</span>
          </div>
        )}

        {form.securityId === 'new' && mode === 'create' && (
          <>
            <label className="wide">
              {t('portfolio.dlg.name')}
              <input value={form.newSecurity.name} onChange={(e) => set('newSecurity')({ ...form.newSecurity, name: e.target.value })} />
            </label>
            <label>
              {t('portfolio.dlg.isin')}
              <input value={form.newSecurity.isin} onChange={(e) => set('newSecurity')({ ...form.newSecurity, isin: e.target.value })} />
            </label>
            <label>
              {t('portfolio.dlg.symbol')}
              <input value={form.newSecurity.symbol} onChange={(e) => set('newSecurity')({ ...form.newSecurity, symbol: e.target.value })} />
            </label>
          </>
        )}

        {form.kind !== 'split' && (
          <div className="pf-trade-depot wide">
            <SelectMenu<DepotChoice>
              label={form.kind === 'transfer' ? t('portfolio.trade.fromDepot') : t('portfolio.dlg.depot')}
              className="stacked fill"
              value={depotValue}
              choices={sourceChoices}
              onChange={(value) => {
                depotTouched.current = true;
                const depotId = value === 'none' ? null : value;
                // Wird das bisherige Ziel zum Quelldepot, gibt es kein Ziel mehr.
                setForm((f) => ({ ...f, depotId, toDepotId: f.kind === 'transfer' && depotId === f.toDepotId ? null : f.toDepotId }));
              }}
            />
            {mode === 'create' && chosenDepot !== undefined && !chosenDepot.used && (
              <button
                type="button"
                className="btn icon-only"
                aria-label={t('portfolio.dlg.deleteDepot')}
                title={t('portfolio.dlg.deleteDepot')}
                onClick={() => {
                  const id = chosenDepot.id;
                  api.removeDepot(id)
                    .then(() => api.options())
                    .then((o) => {
                      setOptions(o);
                      setForm((f) => (f.depotId === id ? { ...f, depotId: null } : f));
                    })
                    .catch((err: unknown) => setError(errorText(err)));
                }}
              >
                <Icon name="trash" />
              </button>
            )}
          </div>
        )}
        {form.kind === 'transfer' && (
          <div className="wide">
            <SelectMenu<TargetChoice>
              label={t('portfolio.trade.toDepot')}
              className="stacked fill"
              value={targetValue}
              choices={targetChoices}
              onChange={(value) => set('toDepotId')(value === 'none' ? null : value)}
            />
          </div>
        )}
        {form.kind === 'transfer' && form.toDepotId === 'new' && (
          <label className="wide">
            {t('portfolio.dlg.name')}
            <input value={form.newToDepot} onChange={(e) => set('newToDepot')(e.target.value)} />
          </label>
        )}
        {form.depotId === 'new' && (
          <label className="wide">
            {t('portfolio.dlg.name')}
            <input value={form.newDepot} onChange={(e) => set('newDepot')(e.target.value)} />
          </label>
        )}

        {form.kind === 'buy' && (
          <div className="pf-trade-paid wide">
            <Segmented<'paid' | 'free'>
              label={t('portfolio.form.payment')}
              value={form.free ? 'free' : 'paid'}
              choices={[
                { value: 'paid', label: t('portfolio.form.paid') },
                { value: 'free', label: <><Icon name="gift" />{t('portfolio.form.free')}</> },
              ]}
              onChange={(value) => set('free')(value === 'free')}
            />
          </div>
        )}

        <DateField
          label={form.kind === 'open' ? t('portfolio.form.cutoff') : t('portfolio.dlg.date')}
          value={form.date}
          onChange={set('date')}
        />

        {form.kind === 'split' ? (
          <>
            <label>
              {t('portfolio.form.splitOld')}
              <input inputMode="numeric" value={form.splitOld} onChange={(e) => set('splitOld')(e.target.value)} />
            </label>
            <label>
              {t('portfolio.form.splitNew')}
              <input inputMode="numeric" value={form.splitNew} onChange={(e) => set('splitNew')(e.target.value)} />
            </label>
          </>
        ) : form.kind === 'dividend' ? (
          <label className="wide">
            {t('portfolio.dlg.dividend')}
            <input inputMode="decimal" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value, amountFixed: true }))} />
          </label>
        ) : form.kind === 'open' ? (
          <>
            <label>
              {t('portfolio.dlg.quantity')}
              <input inputMode="decimal" value={form.quantity} onChange={(e) => set('quantity')(e.target.value)} />
            </label>
            <label>
              {t('portfolio.form.invest')}
              <input inputMode="decimal" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value, amountFixed: true }))} />
            </label>
          </>
        ) : form.kind === 'buy' && form.free ? (
          <>
            <label className="wide">
              {t('portfolio.dlg.quantity')}
              <input inputMode="decimal" value={form.quantity} onChange={(e) => edit({ quantity: e.target.value })} />
            </label>
            <p className="dep-sub wide">{t('portfolio.form.freeHint')}</p>
          </>
        ) : form.kind === 'transfer' ? (
          // Übertrag: nur Stück, kein Kurs, keine Gebühr, kein Betrag.
          <label className="wide">
            {t('portfolio.dlg.quantity')}
            <input inputMode="decimal" value={form.quantity} onChange={(e) => set('quantity')(e.target.value)} />
          </label>
        ) : (
          <>
            <label>
              {t('portfolio.dlg.quantity')}
              <input inputMode="decimal" value={form.quantity} onChange={(e) => edit({ quantity: e.target.value })} />
            </label>
            <label>
              {t('portfolio.dlg.price')}
              <input inputMode="decimal" value={form.price} onChange={(e) => edit({ price: e.target.value })} />
            </label>
            <label>
              {t('portfolio.dlg.fee')}
              <input inputMode="decimal" value={form.fee} onChange={(e) => edit({ fee: e.target.value })} />
            </label>
            <label>
              {form.kind === 'sell' ? t('portfolio.form.amount.sell') : t('portfolio.form.amount.buy')}
              <input inputMode="decimal" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value, amountFixed: true }))} />
            </label>
            {form.amountFixed && (
              <div className="wide">
                <button type="button" className="btn" onClick={() => setForm((f) => withAmount({ ...f, amountFixed: false }))}>
                  {t('portfolio.form.recalc')}
                </button>
              </div>
            )}
            {form.kind === 'sell' && <p className="dep-sub wide">{t('portfolio.form.amount.sellHint')}</p>}
          </>
        )}

        {calc.length > 0 && (
          <div className="dep-calc wide">
            {calc.map(([label, value]) => (
              <div key={label}>
                <span>{label}</span>
                <b className="num">{value}</b>
              </div>
            ))}
          </div>
        )}

        {(shortage !== null || error !== null) && (
          <p className="dep-alert wide" role="alert">{error ?? shortage}</p>
        )}

        <div className="dep-foot wide">
          <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className="btn primary" disabled={blocked || busy}>
            {mode === 'create' ? t('portfolio.dlg.submit') : t('common.save')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
