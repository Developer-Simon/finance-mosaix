import { createRoot } from 'react-dom/client';
import { createApi } from './api/client';
import { BookGate } from './books/BookGate';
import './styles/tokens.css';
import './styles/app.css';
import './styles/books.css';
import './styles/ledger.css';
import './styles/duplicates.css';
import './styles/categories.css';
import './styles/controls.css';
import './styles/import.css';
import './styles/reports.css';
import './styles/balances.css';
import './styles/deposits.css';
import './styles/portfolio.css';
import './styles/wealth.css';
import './styles/statements.css';
import './styles/documents.css';
import './styles/export.css';
import './styles/modal.css';
import './styles/assistant.css';
import './styles/anonymize.css';
import '@glideapps/glide-data-grid/dist/index.css';

async function start() {
  const conn = await window.mosaix.connection();
  const api = createApi(conn);
  createRoot(document.getElementById('root')!).render(<BookGate api={api} />);
}

void start();
