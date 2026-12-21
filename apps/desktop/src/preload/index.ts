import { contextBridge, ipcRenderer } from 'electron';
import type { AnonymizeReply } from '../main/anonymize';

export type { AnonymizeReply } from '../main/anonymize';
export type Theme = 'system' | 'light' | 'dark';

export interface MosaixBridge {
  connection(): Promise<{ apiBase: string; token: string }>;
  saveFile(name: string, data: Uint8Array): Promise<'saved' | 'canceled'>;
  getSettings(): Promise<{ theme: Theme; dataDir: string }>;
  setTheme(theme: Theme): Promise<void>;
  anonymizeStatement(bytes: Uint8Array, names: string[]): Promise<AnonymizeReply>;
  anonymizeLeakReport(): Promise<string | null>;
  anonymizeReveal(folder: string): Promise<void>;
  anonymizeDiscard(folder: string): Promise<void>;
  anonymizeOpenIssue(folder: string): Promise<void>;
}

const bridge: MosaixBridge = {
  connection: () => ipcRenderer.invoke('mosaix:connection'),
  saveFile: (name, data) => ipcRenderer.invoke('mosaix:save-file', name, data),
  getSettings: () => ipcRenderer.invoke('mosaix:get-settings'),
  setTheme: (theme) => ipcRenderer.invoke('mosaix:set-theme', theme),
  anonymizeStatement: (bytes, names) => ipcRenderer.invoke('mosaix:anonymize', bytes, names),
  anonymizeLeakReport: () => ipcRenderer.invoke('mosaix:anonymize-report'),
  anonymizeReveal: (folder) => ipcRenderer.invoke('mosaix:anonymize-reveal', folder),
  anonymizeDiscard: (folder) => ipcRenderer.invoke('mosaix:anonymize-discard', folder),
  anonymizeOpenIssue: (folder) => ipcRenderer.invoke('mosaix:anonymize-open-issue', folder),
};

contextBridge.exposeInMainWorld('mosaix', bridge);
