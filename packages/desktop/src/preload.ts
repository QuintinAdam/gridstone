import { contextBridge, ipcRenderer } from 'electron';

export interface DesktopAppInfo {
  isDesktop: true;
  version: string;
  platform: NodeJS.Platform;
  serverUrl: string;
  packaged: boolean;
}

export interface RuntimeLoginResult {
  launched: boolean;
  copied?: boolean;
  command?: string;
  message?: string;
  error?: string;
}

export interface GridstoneDesktopBridge {
  readonly isDesktop: true;
  pickDirectory(): Promise<string | null>;
  getAppInfo(): Promise<DesktopAppInfo>;
  openExternal(url: string): Promise<{ ok: boolean }>;
  openRuntimeLogin(runtimeId: string): Promise<RuntimeLoginResult>;
  loadDemo(): Promise<{ ok: boolean; seeded?: boolean; error?: string }>;
  onNavigate(callback: (route: string) => void): () => void;
  onToggleStealth(callback: () => void): () => void;
  onOpenCommandPalette(callback: () => void): () => void;
}

function subscribe<T extends unknown[]>(
  channel: string,
  callback: (...args: T) => void,
): () => void {
  const listener = (_event: Electron.IpcRendererEvent, ...args: unknown[]) => {
    callback(...(args as T));
  };
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const bridge: GridstoneDesktopBridge = {
  isDesktop: true,
  pickDirectory: () => ipcRenderer.invoke('gridstone:pick-directory') as Promise<string | null>,
  getAppInfo: () => ipcRenderer.invoke('gridstone:get-app-info') as Promise<DesktopAppInfo>,
  openExternal: (url: string) =>
    ipcRenderer.invoke('gridstone:open-external', url) as Promise<{ ok: boolean }>,
  openRuntimeLogin: (runtimeId: string) =>
    ipcRenderer.invoke('gridstone:open-runtime-login', runtimeId) as Promise<RuntimeLoginResult>,
  loadDemo: () => ipcRenderer.invoke('gridstone:load-demo') as Promise<{ ok: boolean }>,
  onNavigate: (callback) => subscribe<[string]>('gridstone:navigate', callback),
  onToggleStealth: (callback) => subscribe<[]>('gridstone:toggle-stealth', callback),
  onOpenCommandPalette: (callback) => subscribe<[]>('gridstone:open-command-palette', callback),
};

contextBridge.exposeInMainWorld('gridstoneDesktop', bridge);
