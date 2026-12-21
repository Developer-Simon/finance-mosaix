import { useMemo, useState } from 'react';
import type { Api } from '../api/client';
import type { LedgerApi } from '../api/ledger';
import { t, useLocale } from '../i18n';
import { Segmented } from '../ui/Segmented';
import type { ScreenId } from '../shell/nav';
import type { AnonymizeBridge } from '../anonymize/AnonymizeDialog';
import { ImportScreen } from './ImportScreen';
import { StatementImport } from '../statements/StatementImport';

type Tab = 'excel' | 'statements';

/** Zwei Reiter: Excel-Import und Kontoauszüge. Beide bleiben eingehängt, der inaktive ist nur versteckt. */
export function ImportTabs({ api, ledger, bookId, onNavigate, anonymizeBridge }: {
  api: Api;
  ledger: LedgerApi;
  bookId: string;
  onNavigate(screen: ScreenId, month: string): void;
  anonymizeBridge?: AnonymizeBridge;
}) {
  useLocale();
  const [tab, setTab] = useState<Tab>('excel');
  const [visited, setVisited] = useState(false);
  const importsApi = useMemo(() => api.imports(bookId), [api, bookId]);
  // Die Kontoauszug-API entsteht erst beim ersten Öffnen des Reiters, damit Shells ohne sie lauffähig bleiben.
  const statementsApi = useMemo(() => (visited ? api.statements(bookId) : null), [api, bookId, visited]);

  function onTab(next: Tab) {
    if (next === 'statements') setVisited(true);
    setTab(next);
  }

  return (
    <div className="import-tabs">
      <Segmented<Tab>
        label={t('import.tabs.label')}
        value={tab}
        choices={[
          { value: 'excel', label: t('import.tab.excel') },
          { value: 'statements', label: t('import.tab.statements') },
        ]}
        onChange={onTab}
      />
      <div hidden={tab !== 'excel'}>
        <ImportScreen api={importsApi} ledger={ledger} bookId={bookId} onNavigate={onNavigate} />
      </div>
      {statementsApi && (
        <div hidden={tab !== 'statements'}>
          <StatementImport
            api={statementsApi}
            ledger={ledger}
            onNavigate={onNavigate}
            anonymizeBridge={anonymizeBridge}
          />
        </div>
      )}
    </div>
  );
}
