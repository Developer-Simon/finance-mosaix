import { contextBridge, ipcRenderer } from 'electron';

export type Theme = 'system' | 'light' | 'dark';

export interface MosaixBridge {
  connection(): Promise<{ apiBase: string; token: string }>;
  saveFile(name: string, data: Uint8Array): Promise<'saved' | 'canceled'>;
  getSettings(): Promise<{ theme: Theme; dataDir: string }>;
  setTheme(theme: Theme): Promise<void>;
}

const bridge: MosaixBridge = {
  connection: () => ipcRenderer.invoke('mosaix:connection'),
  saveFile: (name, data) => ipcRenderer.invoke('mosaix:save-file', name, data),
  getSettings: () => ipcRenderer.invoke('mosaix:get-settings'),
  setTheme: (theme) => ipcRenderer.invoke('mosaix:set-theme', theme),
};

contextBridge.exposeInMainWorld('mosaix', bridge);
