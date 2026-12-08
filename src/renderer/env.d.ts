/// <reference types="vite/client" />
import type { kansoApi } from '../preload/shell-preload';

declare global {
  interface Window {
    kanso: typeof kansoApi;
  }
}
