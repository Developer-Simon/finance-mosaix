import { contextBridge, ipcRenderer } from 'electron';

export interface MosaixBridge {
  connection(): Promise<{ apiBase: string; token: string }>;
  saveFile(name: string, data: Uint8Array): Promise<'saved' | 'canceled'>;
}

const bridge: MosaixBridge = {
  connection: () => ipcRenderer.invoke('mosaix:connection'),
  saveFile: (name, data) => ipcRenderer.invoke('mosaix:save-file', name, data),
};

contextBridge.exposeInMainWorld('mosaix', bridge);
