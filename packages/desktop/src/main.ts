import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type GridstoneServerInstance, createGridstoneServer } from '@gridstone/server';
import {
  BrowserWindow,
  Menu,
  type MenuItemConstructorOptions,
  Notification,
  Tray,
  app,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
  session,
  shell,
} from 'electron';
import { getRuntimeLoginCommand, isAllowedExternalUrl, isLoopbackUrl } from './helpers.js';
import { hydrateLoginShellPath } from './shell-path.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_SERVER_PORT = 4370;
const GITHUB_URL = 'https://github.com/QuintinAdam/gridstone';
const WIKI_URL = 'https://github.com/QuintinAdam/gridstone/wiki';
const isSmokeHeadless = process.env.GRIDSTONE_SMOKE_HEADLESS === '1';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let serverInstance: GridstoneServerInstance | null = null;
let serverUrl = '';
let serverPort = DEFAULT_SERVER_PORT;
let isQuitting = false;
let shutdownInProgress = false;
let unsubscribeEvents: (() => void) | null = null;
let pendingPermissionCount = 0;
let initializedSeenPermissions = false;
const seenPermissionIds = new Set<string>();
let ipcRegistered = false;

function resolveStaticDir(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'web-dist')
    : path.resolve(__dirname, '../../web/dist');
}

function resolveTrayIconPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'assets/tray-iconTemplate.png')
    : path.resolve(__dirname, '../../../assets/tray-iconTemplate.png');
}

function resolveWindowIconPath(): string | undefined {
  if (process.platform === 'darwin') return undefined;
  const candidate = app.isPackaged
    ? path.join(process.resourcesPath, 'assets/app-icon-1024.png')
    : path.resolve(__dirname, '../../../assets/app-icon-1024.png');
  return fs.existsSync(candidate) ? candidate : undefined;
}

function extractSessionCookieValue(response: Response): string | null {
  const cookieHeaders: string[] = [];
  if (typeof response.headers.getSetCookie === 'function') {
    cookieHeaders.push(...response.headers.getSetCookie());
  } else {
    const raw = response.headers.get('set-cookie');
    if (raw) cookieHeaders.push(raw);
  }

  for (const header of cookieHeaders) {
    const match = /(?:^|,\s*)gs_session=([^;]+)/.exec(header);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

async function startEmbeddedServer(): Promise<{
  instance: GridstoneServerInstance;
  host: string;
  port: number;
  url: string;
  localToken: string;
}> {
  const staticDir = resolveStaticDir();
  const attempt = async (port: number, manageLockFile: boolean) => {
    const instance = createGridstoneServer({
      host: '127.0.0.1',
      port,
      staticDir,
      manageLockFile,
    });
    try {
      const started = await instance.start();
      return { instance, ...started };
    } catch (err) {
      try {
        await instance.stop();
      } catch {
        // Ignore cleanup failure after bind error.
      }
      throw err;
    }
  };

  try {
    return await attempt(DEFAULT_SERVER_PORT, true);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === 'EADDRINUSE') {
      return await attempt(0, false);
    }
    throw err;
  }
}

async function injectLocalSessionCookie(url: string, localToken: string): Promise<void> {
  const res = await fetch(`${url}/auth/local`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: localToken }),
  });

  if (!res.ok) {
    throw new Error(`Failed to exchange local session token (HTTP ${res.status})`);
  }

  const cookieValue = extractSessionCookieValue(res);
  if (!cookieValue) {
    throw new Error('Local auth response did not include gs_session cookie');
  }

  await session.defaultSession.cookies.set({
    url,
    name: 'gs_session',
    value: cookieValue,
    httpOnly: true,
    sameSite: 'strict',
    path: '/',
  });
}

function focusMainWindow(route?: string): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (!isSmokeHeadless && serverUrl) {
      createMainWindow(route);
    }
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();

  if (route && serverUrl) {
    try {
      const currentUrl = new URL(mainWindow.webContents.getURL());
      const expectedOrigin = new URL(serverUrl).origin;
      if (currentUrl.origin === expectedOrigin) {
        mainWindow.webContents.send('gridstone:navigate', route);
      } else {
        void mainWindow.loadURL(`${serverUrl}${route}`);
      }
    } catch {
      void mainWindow.loadURL(`${serverUrl}${route}`);
    }
  }
}

function updateTrayMenu(): void {
  if (!tray) return;
  const inboxLabel =
    pendingPermissionCount > 0 ? `Inbox (${pendingPermissionCount} pending)` : 'Inbox';
  const menu = Menu.buildFromTemplate([
    {
      label: 'Open Gridstone',
      click: () => focusMainWindow(),
    },
    {
      label: inboxLabel,
      click: () => focusMainWindow('/inbox'),
    },
    { type: 'separator' },
    {
      label: 'Quit Gridstone',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function updateTrayAndBadge(count: number): void {
  pendingPermissionCount = count;

  if (tray) {
    if (process.platform === 'darwin') {
      tray.setTitle(count > 0 ? ` ${count}` : '');
    }
    const tooltip =
      count > 0 ? `Gridstone — ${count} pending approval${count === 1 ? '' : 's'}` : 'Gridstone';
    tray.setToolTip(tooltip);
    updateTrayMenu();
  }

  if (process.platform === 'darwin' && app.dock) {
    app.dock.setBadge(count > 0 ? String(count) : '');
  }
}

function syncPendingPermissions(): void {
  if (!serverInstance) return;

  let pending: ReturnType<GridstoneServerInstance['orchestrator']['listPermissions']> = [];
  try {
    pending = serverInstance.orchestrator.listPermissions('pending');
  } catch {
    return;
  }

  updateTrayAndBadge(pending.length);

  if (!initializedSeenPermissions) {
    for (const perm of pending) {
      seenPermissionIds.add(perm.id);
    }
    initializedSeenPermissions = true;
    return;
  }

  for (const perm of pending) {
    if (seenPermissionIds.has(perm.id)) continue;
    seenPermissionIds.add(perm.id);

    if (Notification.isSupported()) {
      const notification = new Notification({
        title: 'Gridstone — Needs You',
        body: perm.title,
      });
      notification.on('click', () => {
        focusMainWindow('/inbox');
      });
      notification.show();
    }
  }
}

function createTray(): void {
  const iconPath = resolveTrayIconPath();
  if (!fs.existsSync(iconPath)) {
    return;
  }

  const image = nativeImage.createFromPath(iconPath);
  if (image.isEmpty()) {
    return;
  }
  if (process.platform === 'darwin') {
    image.setTemplateImage(true);
  }

  tray = new Tray(image);
  tray.setToolTip('Gridstone');
  if (process.platform === 'linux') {
    tray.setContextMenu(
      Menu.buildFromTemplate([{ label: 'Open Gridstone', click: () => focusMainWindow() }]),
    );
  }
  tray.on('click', () => {
    focusMainWindow();
  });
  updateTrayMenu();
}

async function checkForUpdates(silent: boolean): Promise<void> {
  if (!app.isPackaged) {
    if (!silent) {
      void shell.openExternal(`${GITHUB_URL}/releases`);
    }
    return;
  }

  try {
    const { autoUpdater } = await import('electron-updater');
    autoUpdater.removeAllListeners('error');
    autoUpdater.on('error', (err) => {
      if (!silent) {
        void dialog.showMessageBox({
          type: 'warning',
          title: 'Update Check Failed',
          message: 'Could not check for Gridstone updates.',
          detail:
            err instanceof Error ? err.message : 'Check your internet connection and try again.',
        });
      }
    });
    if (silent) {
      await autoUpdater.checkForUpdatesAndNotify().catch(() => {});
    } else {
      const result = await autoUpdater.checkForUpdates();
      if (!result || !result.isUpdateAvailable) {
        await dialog.showMessageBox({
          type: 'info',
          title: 'Gridstone Updates',
          message: 'You are up to date.',
          detail: `Gridstone v${app.getVersion()} is the latest available version.`,
        });
      } else {
        await dialog.showMessageBox({
          type: 'info',
          title: 'Update Available',
          message: `Gridstone v${result.updateInfo.version} is available.`,
          detail: 'The update will download in the background.',
        });
      }
    }
  } catch (err) {
    if (!silent) {
      await dialog.showMessageBox({
        type: 'warning',
        title: 'Updates Unavailable',
        message: 'Automatic update metadata is not available for this build.',
        detail: err instanceof Error ? err.message : 'Download the latest release from GitHub.',
      });
    }
  }
}

function buildAppMenu(): void {
  const isMac = process.platform === 'darwin';
  const template: MenuItemConstructorOptions[] = [];

  if (isMac) {
    template.push({
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        {
          label: 'Check for Updates...',
          click: () => {
            void checkForUpdates(false);
          },
        },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    });
  }

  template.push(
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Command Palette',
          accelerator: 'CmdOrCtrl+K',
          click: () => {
            mainWindow?.webContents.send('gridstone:open-command-palette');
          },
        },
        {
          label: 'Toggle Stealth Mode',
          accelerator: 'CmdOrCtrl+Shift+S',
          click: () => {
            mainWindow?.webContents.send('gridstone:toggle-stealth');
          },
        },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: isMac
        ? [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }]
        : [{ role: 'minimize' }, { role: 'close' }],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'Gridstone on GitHub',
          click: () => {
            void shell.openExternal(GITHUB_URL);
          },
        },
        {
          label: 'Documentation Wiki',
          click: () => {
            void shell.openExternal(WIKI_URL);
          },
        },
        { type: 'separator' },
        {
          label: 'Check for Updates...',
          click: () => {
            void checkForUpdates(false);
          },
        },
      ],
    },
  );

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function isTrustedIpcEvent(event: Electron.IpcMainInvokeEvent): boolean {
  if (!mainWindow || mainWindow.isDestroyed() || !serverUrl) return false;
  if (event.sender !== mainWindow.webContents) return false;
  if (event.senderFrame !== mainWindow.webContents.mainFrame) return false;
  try {
    const senderOrigin = new URL(event.senderFrame.url).origin;
    const expectedOrigin = new URL(serverUrl).origin;
    return senderOrigin === expectedOrigin && isLoopbackUrl(event.senderFrame.url, serverPort);
  } catch {
    return false;
  }
}

function registerIpcHandlers(): void {
  if (ipcRegistered) return;
  ipcRegistered = true;

  ipcMain.handle('gridstone:pick-directory', async (event) => {
    if (!isTrustedIpcEvent(event) || !mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return result.filePaths[0] ?? null;
  });

  ipcMain.handle('gridstone:get-app-info', (event) => {
    if (!isTrustedIpcEvent(event)) {
      throw new Error('Unauthorized IPC sender');
    }
    return {
      isDesktop: true as const,
      version: app.getVersion(),
      platform: process.platform,
      serverUrl,
      packaged: app.isPackaged,
    };
  });

  ipcMain.handle('gridstone:open-external', async (event, rawUrl: unknown) => {
    if (!isTrustedIpcEvent(event)) return { ok: false };
    if (typeof rawUrl !== 'string' || !isAllowedExternalUrl(rawUrl)) {
      return { ok: false };
    }
    await shell.openExternal(rawUrl);
    return { ok: true };
  });

  ipcMain.handle('gridstone:open-runtime-login', async (event, runtimeId: unknown) => {
    if (!isTrustedIpcEvent(event)) {
      return { launched: false, error: 'Unauthorized sender' };
    }
    if (typeof runtimeId !== 'string') {
      return { launched: false, error: 'Invalid runtime id' };
    }
    const command = getRuntimeLoginCommand(runtimeId);
    if (!command) {
      return { launched: false, error: 'Unsupported runtime login command' };
    }

    const cmdStr = command.join(' ');
    const trySpawnDetached = (bin: string, args: string[]): Promise<boolean> =>
      new Promise((resolve) => {
        try {
          const child = spawn(bin, args, {
            shell: false,
            detached: true,
            stdio: 'ignore',
          });
          let settled = false;
          const finish = (ok: boolean) => {
            if (settled) return;
            settled = true;
            resolve(ok);
          };
          child.once('error', () => finish(false));
          child.once('spawn', () => {
            child.unref();
            finish(true);
          });
        } catch {
          resolve(false);
        }
      });

    if (process.platform === 'darwin') {
      const launched = await trySpawnDetached('osascript', [
        '-e',
        'on run argv',
        '-e',
        'tell application "Terminal"',
        '-e',
        'activate',
        '-e',
        'do script (item 1 of argv)',
        '-e',
        'end tell',
        '-e',
        'end run',
        cmdStr,
      ]);
      if (launched) {
        return { launched: true, command: cmdStr };
      }
      clipboard.writeText(cmdStr);
      return {
        launched: false,
        copied: true,
        command: cmdStr,
        message: `Could not launch Terminal. Copied "${cmdStr}" to clipboard.`,
      };
    }

    if (process.platform === 'linux') {
      const linuxTerminals: Array<[string, string[]]> = [
        ['x-terminal-emulator', ['-e', ...command]],
        ['gnome-terminal', ['--', ...command]],
        ['konsole', ['-e', ...command]],
      ];
      for (const [termBin, termArgs] of linuxTerminals) {
        if (await trySpawnDetached(termBin, termArgs)) {
          return { launched: true, command: cmdStr };
        }
      }
    }

    clipboard.writeText(cmdStr);
    return {
      launched: false,
      copied: true,
      command: cmdStr,
      message: `No supported terminal launcher found. Copied "${cmdStr}" to clipboard.`,
    };
  });

  ipcMain.handle('gridstone:load-demo', (event) => {
    if (!isTrustedIpcEvent(event) || !serverInstance) {
      return { ok: false, error: 'Unauthorized or server unavailable' };
    }
    try {
      const beforeCount = serverInstance.orchestrator.listRepos(true).length;
      serverInstance.orchestrator.seedDemoData();
      const afterCount = serverInstance.orchestrator.listRepos(true).length;
      return { ok: true, seeded: afterCount > beforeCount };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to load demo data' };
    }
  });
}

function createMainWindow(initialRoute?: string): void {
  const windowIcon = resolveWindowIconPath();
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    backgroundColor: '#0D0F12',
    icon: windowIcon,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.on('focus', () => {
    syncPendingPermissions();
  });

  mainWindow.on('close', (event) => {
    if (process.platform === 'darwin' && !isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url) && !isLoopbackUrl(url, serverPort)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isLoopbackUrl(targetUrl, serverPort)) {
      event.preventDefault();
      if (isAllowedExternalUrl(targetUrl)) {
        void shell.openExternal(targetUrl);
      }
    }
  });

  const target = initialRoute ? `${serverUrl}${initialRoute}` : serverUrl;
  void mainWindow.loadURL(target);
}

async function shutdownCleanly(): Promise<void> {
  if (unsubscribeEvents) {
    unsubscribeEvents();
    unsubscribeEvents = null;
  }
  if (tray) {
    tray.destroy();
    tray = null;
  }
  if (serverInstance) {
    const srv = serverInstance;
    serverInstance = null;
    await Promise.race([
      srv.stop().catch(() => {}),
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 3000);
        timer.unref?.();
      }),
    ]);
  }
}

function handleTerminationSignal(): void {
  if (shutdownInProgress) return;
  isQuitting = true;
  shutdownInProgress = true;
  void shutdownCleanly().finally(() => {
    app.exit(0);
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    focusMainWindow();
  });

  app.on('activate', () => {
    if (isSmokeHeadless) return;
    if (mainWindow) {
      focusMainWindow();
    } else if (serverUrl) {
      createMainWindow();
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && !isSmokeHeadless) {
      app.quit();
    }
  });

  app.on('before-quit', (event) => {
    if (shutdownInProgress) return;
    isQuitting = true;
    shutdownInProgress = true;
    event.preventDefault();
    void shutdownCleanly().finally(() => {
      app.exit(0);
    });
  });

  process.once('SIGTERM', handleTerminationSignal);
  process.once('SIGINT', handleTerminationSignal);

  app.whenReady().then(
    async () => {
      await hydrateLoginShellPath();
      const started = await startEmbeddedServer();
      serverInstance = started.instance;
      serverUrl = started.url;
      serverPort = started.port;

      unsubscribeEvents = serverInstance.db.onEventsFlushed(() => {
        syncPendingPermissions();
      });

      registerIpcHandlers();

      if (isSmokeHeadless) {
        syncPendingPermissions();
        console.log(`Gridstone desktop headless server ready at ${serverUrl}`);
        return;
      }

      await injectLocalSessionCookie(serverUrl, started.localToken);
      buildAppMenu();
      createTray();
      syncPendingPermissions();
      createMainWindow();

      if (app.isPackaged) {
        void checkForUpdates(true);
      }
    },
    (err) => {
      console.error('Failed to start Gridstone desktop:', err);
      app.exit(1);
    },
  );
}
