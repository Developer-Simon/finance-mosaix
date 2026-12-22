import { useRef } from 'react';
import { t } from '../i18n';
import { DEFAULT_WIDTH, MIN_WIDTH, writeWidth, type AssistantWidth } from './width';

const STEP = 16;

interface Drag { pointer: number; x: number; width: number; wanted: number; next: number }

/** Griff an der linken Kante. Die Breite folgt dem Zeiger ohne Übergang und ab der Stelle des Anfassens. */
export function ResizeHandle({ size }: { size: AssistantWidth }) {
  const drag = useRef<Drag | null>(null);

  const store = (width: number) => {
    size.setWanted(width);
    writeWidth(width);
  };
  // Am Anschlag bleibt der gespeicherte Wunsch stehen, auch wenn das Fenster weniger zeigt.
  const step = (by: number) => {
    const next = size.clamp(size.width + by);
    if (next !== size.width) store(next);
  };

  return (
    <div
      className="as-resize"
      role="separator"
      tabIndex={0}
      aria-label={t('assistant.resize')}
      aria-orientation="vertical"
      aria-valuenow={size.width}
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={size.max}
      onPointerDown={(e) => {
        if (e.button !== 0 || drag.current) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        drag.current = { pointer: e.pointerId, x: e.clientX, width: size.width, wanted: size.wanted, next: size.wanted };
        size.setResizing(true);
      }}
      onPointerMove={(e) => {
        const from = drag.current;
        if (from?.pointer !== e.pointerId) return;
        const width = size.clamp(from.width + from.x - e.clientX);
        from.next = width === from.width ? from.wanted : width;
        size.setWanted(from.next);
      }}
      // Kommt nach Loslassen und Abbruch gleichermaßen.
      onLostPointerCapture={(e) => {
        const from = drag.current;
        if (from?.pointer !== e.pointerId) return;
        drag.current = null;
        size.setResizing(false);
        if (from.next !== from.wanted) writeWidth(from.next);
      }}
      onDoubleClick={() => store(DEFAULT_WIDTH)}
      onKeyDown={(e) => {
        // Mit Zusatztaste gehören die Pfeile den Kürzeln der Shell.
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        step(e.key === 'ArrowLeft' ? STEP : -STEP);
      }}
    />
  );
}
