declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>;
  export default component;
}

interface DesktopAppInfo {
  isDesktop: true;
  version: string;
  platform: string;
  serverUrl: string;
  packaged: boolean;
}

interface RuntimeLoginResult {
  launched: boolean;
  copied?: boolean;
  command?: string;
  message?: string;
  error?: string;
}

interface GridstoneDesktopBridge {
  readonly isDesktop: true;
  pickDirectory(): Promise<string | null>;
  getAppInfo(): Promise<DesktopAppInfo>;
  openExternal(url: string): Promise<{ ok: boolean }>;
  openRuntimeLogin(runtimeId: string): Promise<RuntimeLoginResult>;
  loadDemo(): Promise<{ ok: boolean; seeded?: boolean }>;
  onNavigate(callback: (route: string) => void): () => void;
  onToggleStealth(callback: () => void): () => void;
  onOpenCommandPalette(callback: () => void): () => void;
}

interface Window {
  gridstoneDesktop?: GridstoneDesktopBridge;
}
