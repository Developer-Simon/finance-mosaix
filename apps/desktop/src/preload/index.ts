import { contextBridge, ipcRenderer } from 'electron';

export interface MosaixBridge {
  connection(): Promise<{ apiBase: string; token: string }>;
}

const bridge: MosaixBridge = {
  connection: () => ipcRenderer.invoke('mosaix:connection'),
};

contextBridge.exposeInMainWorld('mosaix', bridge);
