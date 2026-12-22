import { useCallback, useState } from 'react';

const STORAGE_KEY = 'mosaix.assistantButton';       // je Gerät, nicht je Buch

function readShown(): boolean {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

/** Ob Knopf und Fläche des Assistenten in der Oberfläche erscheinen. Die Verbindung bleibt davon unberührt. */
export function useAssistantShown(): [boolean, (shown: boolean) => void] {
  const [shown, setShown] = useState(readShown);
  const choose = useCallback((next: boolean) => {
    setShown(next);
    try {
      globalThis.localStorage?.setItem(STORAGE_KEY, next ? 'on' : 'off');
    } catch {
      // Ohne Speicher gilt die Wahl nur bis zum Beenden.
    }
  }, []);
  return [shown, choose];
}
