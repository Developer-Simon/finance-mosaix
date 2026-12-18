import { createRoot } from 'react-dom/client';
import { createApi } from './api/client';
import { BookGate } from './books/BookGate';
import './styles/tokens.css';
import './styles/app.css';
import './styles/books.css';

async function start() {
  const conn = await window.mosaix.connection();
  const api = createApi(conn);
  createRoot(document.getElementById('root')!).render(<BookGate api={api} />);
}

void start();
