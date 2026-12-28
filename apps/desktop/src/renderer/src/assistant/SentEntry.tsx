import { Icon } from '../shell/icons';
import { t } from '../i18n';
import { cellText, counted, fieldLabel, FIELDS } from './fields';

interface Payload {
  transactions: Record<string, unknown>[];
  categories: { path: string }[];
  examples?: { text: string; category: string }[];
  memory?: { text: string }[];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const listOf = (value: unknown, ...keys: string[]) =>
  Array.isArray(value) && value.every((item) => isObject(item) && keys.every((key) => typeof item[key] === 'string'));

function parseJson(payload: string): unknown {
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}

function asTransactions(value: unknown): Payload | null {
  if (!isObject(value) || !listOf(value.transactions) || !listOf(value.categories, 'path')) return null;
  if (value.examples !== undefined && !listOf(value.examples, 'text', 'category')) return null;
  if (value.memory !== undefined && !listOf(value.memory, 'text')) return null;
  return value as unknown as Payload;
}

/** Titel für die Antworten der Gedächtnis-Werkzeuge; null bei allem anderen. */
function memoryTitle(value: unknown): string | null {
  if (!isObject(value)) return null;
  const { notes, removed, id, text, created } = value;
  if (Array.isArray(notes) && listOf(notes, 'text')) {
    return notes.length === 0 ? t('assistant.sent.notesNone') : counted('assistant.sent.notes', notes.length);
  }
  if (typeof removed === 'boolean') return t(removed ? 'assistant.sent.noteRemoved' : 'assistant.sent.noteNotRemoved');
  if (typeof id === 'number' && typeof text === 'string' && typeof created === 'string') return t('assistant.sent.noteSaved');
  return null;
}

function title(data: Payload): string {
  const n = data.transactions.length;
  const sent = n === 0
    ? t('assistant.sentNone')
    : counted(data.examples?.length ? 'assistant.sentExamples' : 'assistant.sent', n);
  return data.memory?.length ? `${sent} · ${counted('assistant.sent.withNotes', data.memory.length)}` : sent;
}

/** Anzahl der Buchungen im Differenzfall; null bei allem anderen. */
function balanceCount(value: unknown): number | null {
  if (!isObject(value) || !Array.isArray(value.bookings)) return null;
  return value.bookings.length;
}

/** Protokoll dessen, was hinausging. Der unveränderte Text steht immer dabei. */
export function SentEntry({ payload, tool }: { payload: string; tool?: string }) {
  const value = parseJson(payload);
  const data = asTransactions(value);
  const balance = tool === 'get_balance_case' ? balanceCount(value) : null;
  const note = data || balance !== null ? null : memoryTitle(value);
  const raw = (
    <details>
      <summary><span>{t('assistant.sent.raw')}</span><Icon name="chevron" className="icon as-chev" /></summary>
      <pre>{payload}</pre>
    </details>
  );
  const columns = data ? FIELDS.filter((field) => data.transactions.some((row) => row[field] !== undefined)) : [];
  return (
    <details className="as-sent">
      <summary>
        <Icon name="lock" />
        <span>{data ? title(data) : balance !== null ? counted('assistant.balance.sent', balance) : note ?? t('assistant.sent.raw')}</span>
        <Icon name="chevron" className="icon as-chev" />
      </summary>
      {!data && balance !== null && raw}
      {!data && balance === null && (note ? raw : <pre>{payload}</pre>)}
      {data && (
        <>
          {columns.length > 0 && (
            <div className="as-scroll">
              <table>
                <thead>
                  <tr>{columns.map((field) => <th key={field}>{fieldLabel(field)}</th>)}</tr>
                </thead>
                <tbody>
                  {data.transactions.map((row, i) => (
                    <tr key={i}>{columns.map((field) => <td key={field}>{cellText(field, row[field])}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data.categories.length > 0 && (
            <>
              <h4>{t('assistant.sent.categories')}</h4>
              <ul>{data.categories.map((c, i) => <li key={i}>{c.path}</li>)}</ul>
            </>
          )}
          {data.examples && data.examples.length > 0 && (
            <>
              <h4>{t('assistant.field.examples')}</h4>
              <div className="as-scroll">
                <table>
                  <tbody>
                    {data.examples.map((e, i) => <tr key={i}><td>{e.text}</td><td>{e.category}</td></tr>)}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {data.memory && data.memory.length > 0 && (
            <>
              <h4>{t('assistant.memory.title')}</h4>
              <ul>{data.memory.map((m, i) => <li key={i}>{m.text}</li>)}</ul>
            </>
          )}
          {raw}
        </>
      )}
    </details>
  );
}
