import { createRoot } from 'react-dom/client';
import { AppShell } from './shell/AppShell';
import './styles/tokens.css';
import './styles/app.css';

createRoot(document.getElementById('root')!).render(
  <AppShell bookName="Privat" bookSwitcher={null} />,
);
