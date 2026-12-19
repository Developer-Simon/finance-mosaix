import { useEffect, useState } from 'react';
import type { ExportPreview, ExportSummary, ExportWarning } from '@mosaix/core/export';
import type { ExportsApi } from '../api/exports';
import { errorText, t, useLocale, type MessageKey } from '../i18n';
import { Segmented } from '../ui/Segmented';
import { ExcelPreview } from './ExcelPreview';
import { YearStepper } from './YearStepper';

export type SaveFile = (name: string, data: Uint8Array) => Promise<'saved' | 'canceled'>;

/** Vergangene Jahre sind Buchungsjahre; ab dem laufenden Jahr ist die leere Vorlage der Standard. */
const currentYear = (): number => new Date().getFullYear();

/** Kennt Jahr, Inhalt und Sprache; eine Vorschau gilt nur für genau diese Kombination. */
const previewKey = (year: number, withBookings: boolean, lang: 'de' | 'en'): string =>
  `${year}|${withBookings}|${lang}`;

function warningText(warning: ExportWarning, sheets: ExportSummary['sheets']): string {
  const month = warning.month === null ? '' : (sheets.find((s) => s.month === warning.month)?.name ?? warning.month);
  return t(`export.warning.${warning.code}` as MessageKey, { month, count: warning.count });
}

export function ExportScreen({ api, save }: { api: ExportsApi; save: SaveFile }) {
  const lang = useLocale();
  const [years, setYears] = useState<number[]>([]);
  const [year, setYear] = useState(currentYear);
  const [withBookings, setWithBookings] = useState(true);
  const [summary, setSummary] = useState<ExportSummary | null>(null);
  const [preview, setPreview] = useState<{ key: string; data: ExportPreview } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api.years().then(
      (list) => {
        if (alive) setYears(list);
      },
      (err: unknown) => {
        if (alive) setPreviewError(errorText(err));
      },
    );
    return () => {
      alive = false;
    };
  }, [api]);

  // Jede Änderung startet eine neue Anfrage; eine veraltete Antwort wird verworfen.
  useEffect(() => {
    let alive = true;
    setPreviewError(null);
    api.summary(year, withBookings, lang).then(
      (next) => {
        if (alive) setSummary(next);
      },
      (err: unknown) => {
        if (alive) setPreviewError(errorText(err));
      },
    );
    return () => {
      alive = false;
    };
  }, [api, year, withBookings, lang]);

  useEffect(() => {
    let alive = true;
    const key = previewKey(year, withBookings, lang);
    api.preview(year, withBookings, lang).then(
      (data) => {
        if (alive) setPreview({ key, data });
      },
      (err: unknown) => {
        if (alive) setPreviewError(errorText(err));
      },
    );
    return () => {
      alive = false;
    };
  }, [api, year, withBookings, lang]);

  const yearOptions = [...new Set([...years, year])].sort((a, b) => a - b);
  const current = summary && summary.year === year && summary.withBookings === withBookings ? summary : null;
  const key = previewKey(year, withBookings, lang);
  const currentPreview = preview && preview.key === key ? preview.data : null;

  function changeYear(next: number) {
    setYear(next);
    setWithBookings(next <= currentYear());
    setStatus(null);
  }

  function changeMode(next: boolean) {
    setWithBookings(next);
    setStatus(null);
  }

  async function onCreate() {
    if (!current) return;
    setBusy(true);
    setStatus(null);
    try {
      const data = await api.file(year, withBookings, lang);
      const result = await save(current.fileName, data);
      if (result === 'saved') setStatus(t('export.saved', { name: current.fileName }));
    } catch (err) {
      setStatus(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="export">
      <section className="card export-form">
        <h2>{t('export.card.title')}</h2>
        <div className="export-field">
          <span className="export-label" aria-hidden="true">{t('export.year')}</span>
          <YearStepper years={yearOptions} value={year} onChange={changeYear} />
        </div>
        <div className="export-field">
          <Segmented
            label={t('export.mode')}
            value={withBookings ? 'bookings' : 'empty'}
            choices={[
              { value: 'bookings', label: t('export.mode.bookings') },
              { value: 'empty', label: t('export.mode.empty') },
            ]}
            onChange={(mode) => changeMode(mode === 'bookings')}
          />
        </div>
        <div className="export-actions">
          <button type="button" className="btn primary" disabled={!current || busy} onClick={() => void onCreate()}>
            {t('export.create')}
          </button>
        </div>
        {status && <p className="hint" role="status">{status}</p>}
      </section>

      <section className="card export-preview">
        <h2>{summary ? t('export.preview.title', { fileName: summary.fileName }) : t('export.preview.loading')}</h2>
        {previewError && <p className="hint">{previewError}</p>}
        {summary && (
          <>
            {currentPreview && <ExcelPreview key={key} preview={currentPreview} />}
            {summary.warnings.length > 0 && (
              <ul className="export-warnings">
                {summary.warnings.map((warning, index) => (
                  <li key={index}>{warningText(warning, summary.sheets)}</li>
                ))}
              </ul>
            )}
            <p className="hint">{t('export.note')}</p>
          </>
        )}
      </section>
    </div>
  );
}
