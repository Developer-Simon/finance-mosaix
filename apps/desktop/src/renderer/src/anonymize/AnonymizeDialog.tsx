import { useEffect, useRef, useState, type DragEvent } from 'react';
import type { AnonymizeReply, MosaixBridge } from '../../../preload/index';
import { t, type MessageKey } from '../i18n';
import { Modal } from '../ui/Modal';

type Step = 'pick' | 'run' | 'ok' | 'leak' | 'sent';
export type AnonymizeBridge = Pick<
  MosaixBridge,
  'anonymizeStatement' | 'anonymizeLeakReport' | 'anonymizeReveal' | 'anonymizeDiscard' | 'anonymizeOpenIssue'
>;
type Result = { folder: string; layout: string; replacements: number };

const REASON_KEYS = {
  'no-text': 'anonymize.error.noText',
  unreadable: 'anonymize.error.unreadable',
  'too-large': 'anonymize.error.tooLarge',
  'not-pdf': 'anonymize.error.notPdf',
  'bad-input': 'anonymize.error.badInput',
} as const satisfies Record<string, MessageKey>;

function isPdf(file: File): boolean {
  return file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
}

function parseNames(text: string): string[] {
  return text
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
}

// Ordnername ist die Id der Einsendung; ohne Bezug zum Originalnamen.
function folderName(folder: string): string {
  return folder.split(/[\\/]/).pop() ?? '';
}

/**
 * Dialog zum Einsenden eines Kontoauszugs: PDF wählen, lokal anonymisieren, Vorschau prüfen,
 * dann Ordner zeigen oder als Issue einsenden. Ein Ergebnis, das nach dem Schließen eintrifft,
 * wird verworfen (Zähler pro Durchlauf).
 */
export function AnonymizeDialog({ open, onClose, bridge }: { open: boolean; onClose(): void; bridge: AnonymizeBridge }) {
  const [step, setStep] = useState<Step>('pick');
  const [file, setFile] = useState<File | null>(null);
  const [names, setNames] = useState('');
  const [pickError, setPickError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [leaks, setLeaks] = useState(0);
  const [report, setReport] = useState<{ text: string | null } | null>(null);
  const [actionError, setActionError] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const runRef = useRef(0);

  // Beim Öffnen von vorn beginnen; beim Schließen gilt ein laufender Durchlauf nicht mehr.
  useEffect(() => {
    if (!open) {
      runRef.current += 1;
      return;
    }
    setStep('pick');
    setFile(null);
    setNames('');
    setPickError(null);
    setResult(null);
    setLeaks(0);
    setReport(null);
    setActionError(false);
  }, [open]);

  // Fokus auf das erste Bedienelement jedes Schritts.
  useEffect(() => {
    stageRef.current?.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled)')?.focus();
  }, [step]);

  function chooseFile(next: File | undefined) {
    if (!next) return;
    if (!isPdf(next)) {
      setFile(null);
      setPickError(t('anonymize.error.notPdf'));
      return;
    }
    setFile(next);
    setPickError(null);
  }

  async function anonymize() {
    if (!file) return;
    const run = ++runRef.current;
    setStep('run');
    let reply: AnonymizeReply | null = null;
    try {
      reply = await bridge.anonymizeStatement(new Uint8Array(await file.arrayBuffer()), parseNames(names));
    } catch {
      reply = null;
    }
    if (run !== runRef.current) {
      // Dialog wurde geschlossen: ein fertiger Ordner wird wieder verworfen, nichts angezeigt.
      if (reply?.ok) void bridge.anonymizeDiscard(reply.folder).catch(() => {});
      return;
    }
    if (reply === null) {
      setPickError(t('anonymize.error.generic'));
      setStep('pick');
    } else if (reply.ok) {
      setResult({ folder: reply.folder, layout: reply.layout, replacements: reply.replacements });
      setStep('ok');
    } else if (reply.reason === 'leak') {
      setLeaks(reply.leaks);
      setStep('leak');
    } else {
      setPickError(t(REASON_KEYS[reply.reason]));
      setStep('pick');
    }
  }

  function discardAndClose() {
    if (result) void bridge.anonymizeDiscard(result.folder).catch(() => {});
    onClose();
  }

  function reveal() {
    if (!result) return;
    setActionError(false);
    bridge.anonymizeReveal(result.folder).catch(() => setActionError(true));
  }

  function submit() {
    if (!result) return;
    setActionError(false);
    bridge.anonymizeOpenIssue(result.folder).then(
      () => setStep('sent'),
      () => setActionError(true),
    );
  }

  async function showReport() {
    try {
      setReport({ text: await bridge.anonymizeLeakReport() });
    } catch {
      setReport({ text: null });
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    chooseFile(event.dataTransfer.files[0]);
  }

  const tick = (
    <span className="mark">
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path className="tick" d="M3.5 8.5l3 3 6-7" />
      </svg>
    </span>
  );

  return (
    <Modal open={open} onClose={onClose} label={t('anonymize.title')} className="anon-dialog">
      <div className="anon-stage" ref={stageRef}>
        {step === 'pick' && (
          <section key="pick" className="anon-step on" data-step="pick">
            <div>
              <h2>{t('anonymize.title')}</h2>
              <p className="lead">{t('anonymize.lead')}</p>
            </div>
            <div
              className={dragging ? 'anon-drop dragging' : file ? 'anon-drop has-file' : 'anon-drop'}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
                <path d="M14 3v5h5" />
              </svg>
              <span>
                <strong>{file ? file.name : t('anonymize.drop')}</strong>{' '}
                <button type="button" className="btn" onClick={() => inputRef.current?.click()}>
                  {t('anonymize.choose')}
                </button>
              </span>
              <span className="hint">{file ? t('anonymize.readyHint') : t('anonymize.dropHint')}</span>
              <input
                ref={inputRef}
                type="file"
                accept="application/pdf,.pdf"
                hidden
                onChange={(event) => chooseFile(event.target.files?.[0])}
              />
            </div>
            {pickError && <p role="alert" className="anon-warn">{pickError}</p>}
            <label className="field">
              <span>{t('anonymize.names')}</span>
              <input
                type="text"
                value={names}
                onChange={(event) => setNames(event.target.value)}
                placeholder={t('anonymize.namesPlaceholder')}
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <span className="hint">{t('anonymize.namesHint')}</span>
            <div className="anon-actions">
              <button type="button" className="btn" onClick={onClose}>
                {t('anonymize.cancel')}
              </button>
              <button type="button" className="btn primary" disabled={!file} onClick={() => void anonymize()}>
                {t('anonymize.start')}
              </button>
            </div>
          </section>
        )}

        {step === 'run' && (
          <section key="run" className="anon-step on" data-step="run" aria-live="polite">
            <div className="anon-run">
              <div className="anon-bar" role="progressbar" aria-label={t('anonymize.run.progress')}>
                <i />
              </div>
              <div style={{ textAlign: 'center' }}>
                <strong>{t('anonymize.run.title')}</strong>
                <div className="hint">{t('anonymize.run.local')}</div>
              </div>
            </div>
          </section>
        )}

        {step === 'ok' && result && (
          <section key="ok" className="anon-step on" data-step="ok">
            <div className="anon-status ok">
              {tick}
              <div>
                <h2>{t('anonymize.ok.title')}</h2>
                <div className="hint">{t('anonymize.ok.count', { count: result.replacements })}</div>
              </div>
            </div>
            <div>
              <h3>{t('anonymize.ok.previewTitle')}</h3>
              <pre className="anon-preview" tabIndex={0} aria-label={t('anonymize.ok.previewLabel')}>
                {result.layout}
              </pre>
            </div>
            {actionError && <p role="alert" className="anon-warn">{t('anonymize.error.generic')}</p>}
            <div className="anon-actions">
              <button type="button" className="btn spacer" onClick={reveal}>
                {t('anonymize.ok.reveal')}
              </button>
              <button type="button" className="btn" onClick={discardAndClose}>
                {t('anonymize.ok.discard')}
              </button>
              <button type="button" className="btn primary" onClick={submit}>
                {t('anonymize.ok.submit')}
              </button>
            </div>
          </section>
        )}

        {step === 'leak' && (
          <section key="leak" className="anon-step on" data-step="leak">
            <div className="anon-status bad">
              <span className="mark">
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M8 4v5M8 12v.01" />
                </svg>
              </span>
              <div>
                <h2>{t('anonymize.leak.title')}</h2>
                <div className="hint">{t('anonymize.leak.note')}</div>
              </div>
            </div>
            <div className="anon-warn">
              <p>{t('anonymize.leak.text', { count: leaks })}</p>
            </div>
            <p className="hint" style={{ margin: 0 }}>{t('anonymize.leak.hint')}</p>
            {report &&
              (report.text === null ? (
                <p className="hint">{t('anonymize.leak.noReport')}</p>
              ) : (
                <pre className="anon-preview" tabIndex={0}>{report.text}</pre>
              ))}
            <div className="anon-actions">
              <button type="button" className="btn spacer" onClick={() => void showReport()}>
                {t('anonymize.leak.report')}
              </button>
              <button type="button" className="btn" onClick={onClose}>
                {t('anonymize.leak.close')}
              </button>
              <button type="button" className="btn primary" onClick={() => setStep('pick')}>
                {t('anonymize.leak.addNames')}
              </button>
            </div>
          </section>
        )}

        {step === 'sent' && result && (
          <section key="sent" className="anon-step on" data-step="sent">
            <div className="anon-status ok">
              {tick}
              <div>
                <h2>{t('anonymize.sent.title')}</h2>
                <div className="hint">{t('anonymize.sent.note')}</div>
              </div>
            </div>
            <ol className="anon-steps">
              <li>
                <span className="n">1</span>
                <span>{t('anonymize.sent.step1', { file: `statement-${folderName(result.folder)}.anon.pdf` })}</span>
              </li>
              <li>
                <span className="n">2</span>
                <span>{t('anonymize.sent.step2')}</span>
              </li>
            </ol>
            <p className="hint" style={{ margin: 0 }}>{t('anonymize.sent.keep')}</p>
            <div className="anon-actions">
              <button type="button" className="btn spacer" onClick={reveal}>
                {t('anonymize.sent.again')}
              </button>
              <button type="button" className="btn primary" onClick={onClose}>
                {t('anonymize.done')}
              </button>
            </div>
          </section>
        )}
      </div>
    </Modal>
  );
}
