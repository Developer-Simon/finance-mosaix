import { Icon } from '../shell/icons';
import { t } from '../i18n';
import { cellText, counted, fieldLabel, FIELDS } from './fields';

interface Payload {
  transactions: Record<string, unknown>[];
  categories: { path: string }[];
  examples?: { text: string; category: string }[];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const listOf = (value: unknown, ...keys: string[]) =>
  Array.isArray(value) && value.every((item) => isObject(item) && keys.every((key) => typeof item[key] === 'string'));

function parse(payload: string): Payload | null {
  let value: unknown;
  try {
    value = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!isObject(value) || !listOf(value.transactions) || !listOf(value.categories, 'path')) return null;
  if (value.examples !== undefined && !listOf(value.examples, 'text', 'category')) return null;
  return value as unknown as Payload;
}

function title(data: Payload | null): string {
  if (!data) return t('assistant.sent.raw');
  const n = data.transactions.length;
  if (n === 0) return t('assistant.sentNone');
  return counted(data.examples?.length ? 'assistant.sentExamples' : 'assistant.sent', n);
}

/** Protokoll dessen, was hinausging. Der unveränderte Text steht immer dabei. */
export function SentEntry({ payload }: { payload: string }) {
  const data = parse(payload);
  const columns = data ? FIELDS.filter((field) => data.transactions.some((row) => row[field] !== undefined)) : [];
  return (
    <details className="as-sent">
      <summary>
        <Icon name="lock" />
        <span>{title(data)}</span>
        <Icon name="chevron" className="icon as-chev" />
      </summary>
      {!data && <pre>{payload}</pre>}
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
          <details>
            <summary><span>{t('assistant.sent.raw')}</span><Icon name="chevron" className="icon as-chev" /></summary>
            <pre>{payload}</pre>
          </details>
        </>
      )}
    </details>
  );
}
