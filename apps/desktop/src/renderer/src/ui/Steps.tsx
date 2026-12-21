import { t, type MessageKey } from '../i18n';
import { Icon } from '../shell/icons';

/** Schrittleiste der Import-Assistenten: erledigte Schritte mit Haken, der aktuelle gefüllt. */
export function Steps({ steps, current }: { steps: readonly MessageKey[]; current: number }) {
  return (
    <ol className="steps">
      {steps.map((key, index) => (
        <li key={key}>
          <span
            className={index === current ? 'on' : index < current ? 'done' : undefined}
            aria-current={index === current ? 'step' : undefined}
          >
            <b aria-hidden="true">{index < current ? <Icon name="check" /> : index + 1}</b>
            {t(key)}
          </span>
        </li>
      ))}
    </ol>
  );
}
