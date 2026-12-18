/// <reference types="vite/client" />
import type { MosaixBridge } from '../../preload/index';

declare global {
  interface Window {
    mosaix: MosaixBridge;
  }
}
