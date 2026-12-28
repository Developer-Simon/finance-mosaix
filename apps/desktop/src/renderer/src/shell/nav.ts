import type { MessageKey } from '../i18n';

export type ScreenId = 'overview' | 'ledger' | 'balances' | 'deposits' | 'portfolio' | 'trend' | 'wealth' | 'flow' | 'import' | 'export' | 'categories';

export const NAV: readonly { id: ScreenId; labelKey: MessageKey; group: 'main' | 'analysis' | 'data' }[] = [
  { id: 'overview', labelKey: 'nav.overview', group: 'main' },
  { id: 'ledger', labelKey: 'nav.ledger', group: 'main' },
  { id: 'balances', labelKey: 'nav.balances', group: 'main' },
  { id: 'deposits', labelKey: 'nav.deposits', group: 'main' },
  { id: 'portfolio', labelKey: 'nav.portfolio', group: 'main' },
  { id: 'trend', labelKey: 'nav.trend', group: 'analysis' },
  { id: 'wealth', labelKey: 'nav.wealth', group: 'analysis' },
  { id: 'flow', labelKey: 'nav.flow', group: 'analysis' },
  { id: 'import', labelKey: 'nav.import', group: 'data' },
  { id: 'export', labelKey: 'nav.export', group: 'data' },
  { id: 'categories', labelKey: 'nav.categories', group: 'data' },
];
