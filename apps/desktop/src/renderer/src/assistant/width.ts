import { useCallback, useEffect, useState } from 'react';

export const DEFAULT_WIDTH = 372;
export const MIN_WIDTH = 320;
export const MAX_WIDTH = 640;
const STORAGE_KEY = 'mosaix.assistantWidth';        // je Gerät, nicht je Buch
// Ab dieser Fensterbreite liegt die Fläche über dem Inhalt (siehe assistant.css).
const OVERLAY_BELOW = 1060;
const SIDEBAR = 220;
const MIN_CONTENT = 480;

const bounded = (width: number) => Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, width));

/** Angezeigte Breite: Neben dem Inhalt behält dieser 480 px, darüber bleiben 40 px frei. */
export function clampWidth(wanted: number, windowWidth: number): number {
  const room = windowWidth > OVERLAY_BELOW ? windowWidth - SIDEBAR - MIN_CONTENT : windowWidth - 40;
  return Math.max(MIN_WIDTH, Math.min(wanted, MAX_WIDTH, room));
}

export function readWidth(): number {
  try {
    const saved = Number.parseFloat(globalThis.localStorage?.getItem(STORAGE_KEY) ?? '');
    return Number.isFinite(saved) ? bounded(saved) : DEFAULT_WIDTH;
  } catch {
    return DEFAULT_WIDTH;
  }
}

export function writeWidth(width: number): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, String(width));
  } catch {
    // Ohne Speicher gilt die Breite nur bis zum Beenden.
  }
}

/** Gewünschte und angezeigte Breite; die Anzeige folgt der Fensterbreite, der Wunsch bleibt. */
export function useAssistantWidth() {
  const [wanted, setWanted] = useState(readWidth);
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth);
  const [resizing, setResizing] = useState(false);
  useEffect(() => {
    const onResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const clamp = useCallback((width: number) => clampWidth(width, windowWidth), [windowWidth]);
  return {
    wanted,
    width: clamp(wanted),
    max: clamp(MAX_WIDTH),
    clamp,
    setWanted,
    resizing,
    setResizing,
  };
}

export type AssistantWidth = ReturnType<typeof useAssistantWidth>;
