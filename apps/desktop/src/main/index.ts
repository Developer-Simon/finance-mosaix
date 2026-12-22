import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  shell,
  utilityProcess,
  type IpcMainInvokeEvent,
} from 'electron';
import { anonymizeStatement } from '@mosaix/anonymize';
import { launchServer, ServerStartError, type ChildLike, type ForkFn, type ServerHandle } from './server-launcher';
import { checkHealth, smokeAnonymize, smokeAssistant, smokeBook, smokeStatement } from './smoke';
import { isAllowedNavigation } from './security';
import { createSaveFileHandler } from './save-file';
import { createAnonymizeHandlers } from './anonymize';
import { assistantLaunch } from './assistant-launch';
import { applyThemeChoice, assertTrustedSender, readSettings, writeSettings } from './settings';
import { TITLEBAR_HEIGHT, chromeColors } from './theme';

const smokeMode = process.argv.includes('--smoke');
const devUrl = process.env.ELECTRON_RENDERER_URL;

app.setName('Finance Mosaix');
// On Wayland the shell matches the taskbar icon through the name of the .desktop file.
app.setDesktopName('io.github.developer_simon.finance_mosaix.desktop');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  void main();
}

let mainWindow: BrowserWindow | null = null;
let server: ServerHandle | null = null;
let quitting = false;
const token = crypto.randomBytes(32).toString('hex');

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', (event) => {
  if (quitting || !server) return;
  event.preventDefault();
  quitting = true;
  const running = server;
  void running.stop().finally(() => app.exit(0));
});

function dataDir(): string {
  if (smokeMode) return fs.mkdtempSync(path.join(os.tmpdir(), 'mosaix-smoke-'));
  if (process.env.MOSAIX_DATA_DIR) return process.env.MOSAIX_DATA_DIR;
  if (app.isPackaged) return app.getPath('userData');
  return path.resolve(app.getAppPath(), '../..', '.dev-data');
}

const forkServer: ForkFn = (entry, env) => {
  const child = utilityProcess.fork(entry, [], {
    env,
    stdio: 'pipe',
    serviceName: 'Finance Mosaix Server',
  });
  return child as unknown as ChildLike;
};

async function startServer(): Promise<ServerHandle> {
  // Keep the parent environment: on Windows the server needs SystemRoot and friends for Winsock to start.
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined),
  );
  const env: Record<string, string> = {
    ...inherited,
    MOSAIX_DATA_DIR: dataDir(),
    MOSAIX_TOKEN: token,
    MOSAIX_VERSION: app.getVersion(),
    MOSAIX_ASSISTANT_LAUNCH: JSON.stringify(
      assistantLaunch({
        execPath: process.execPath,
        proxyPath: path.join(__dirname, 'mcp-proxy.js'),
        flatpakId: process.env.FLATPAK_ID,
      }),
    ),
  };
  if (app.isPackaged) env.MOSAIX_STATIC_DIR = path.join(__dirname, '../renderer');
  if (devUrl) env.MOSAIX_DEV_ORIGIN = new URL(devUrl).origin;
  return launchServer({ entry: path.join(__dirname, 'server.js'), env, fork: forkServer });
}

function createWindow(url: string, appOrigin: string): void {
  const dark = nativeTheme.shouldUseDarkColors;
  const isMac = process.platform === 'darwin';
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    show: false,
    icon: path.join(__dirname, '../../resources/icon.png'),
    backgroundColor: chromeColors(dark).color,
    titleBarStyle: 'hidden',
    ...(isMac
      ? { trafficLightPosition: { x: 14, y: 12 } }
      : { titleBarOverlay: { ...chromeColors(dark), height: TITLEBAR_HEIGHT } }),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const win = mainWindow;

  win.once('ready-to-show', () => win.show());

  nativeTheme.on('updated', () => {
    if (isMac) return;
    try {
      win.setTitleBarOverlay({ ...chromeColors(nativeTheme.shouldUseDarkColors), height: TITLEBAR_HEIGHT });
    } catch {
      // Window already closed or overlay unavailable: ignore.
    }
  });

  win.webContents.on('will-navigate', (event, navUrl) => {
    if (!isAllowedNavigation(navUrl, appOrigin)) event.preventDefault();
  });

  win.webContents.setWindowOpenHandler(({ url: openUrl }) => {
    if (openUrl.startsWith('https:')) void shell.openExternal(openUrl);
    return { action: 'deny' };
  });

  win.on('closed', () => {
    mainWindow = null;
  });

  void win.loadURL(url);
}

async function main(): Promise<void> {
  await app.whenReady();

  if (smokeMode) {
    let exitCode = 1;
    try {
      const started = await startServer();
      try {
        const base = `http://127.0.0.1:${started.port}`;
        if (await checkHealth(base, token)) {
          await smokeBook(base, token);
          await smokeStatement(base, token);
          await smokeAnonymize(anonymizeStatement);
          await smokeAssistant(base, token);
          exitCode = 0;
        } else {
          console.error('smoke: health check failed');
        }
      } finally {
        await started.stop();
      }
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      exitCode = 1;
    }
    app.exit(exitCode);
    return;
  }

  ipcMain.handle('mosaix:connection', () => ({
    apiBase: devUrl && server ? `http://127.0.0.1:${server.port}` : '',
    token,
  }));

  try {
    server = await startServer();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const stderrTail = err instanceof ServerStartError ? err.stderrTail : '';
    dialog.showErrorBox('Finance mosaix konnte nicht starten', message + '\n\n' + stderrTail);
    app.quit();
    return;
  }

  const appOrigin = devUrl ? new URL(devUrl).origin : `http://127.0.0.1:${server.port}`;
  const settingsFile = path.join(app.getPath('userData'), 'settings.json');
  ipcMain.handle('mosaix:get-settings', (event) => {
    assertTrustedSender(event.senderFrame?.url, appOrigin);
    return { theme: readSettings(settingsFile).theme, dataDir: dataDir() };
  });
  ipcMain.handle('mosaix:set-theme', (event, theme: unknown) =>
    applyThemeChoice(
      {
        senderUrl: event.senderFrame?.url,
        appOrigin,
        apply: (chosen) => {
          writeSettings(settingsFile, { theme: chosen });
          nativeTheme.themeSource = chosen;
        },
      },
      theme,
    ),
  );
  ipcMain.handle('mosaix:save-file', (event, name: unknown, data: unknown) => {
    const senderUrl = event.senderFrame?.url;
    if (!senderUrl || !isAllowedNavigation(senderUrl, appOrigin)) {
      throw new Error('mosaix:save-file rejected: untrusted sender');
    }
    const win = BrowserWindow.fromWebContents(event.sender);
    const saveFile = createSaveFileHandler({
      showSaveDialog: (opts) => (win ? dialog.showSaveDialog(win, opts) : dialog.showSaveDialog(opts)),
      writeFile: (filePath, bytes) => fs.promises.writeFile(filePath, bytes),
      documentsDir: app.getPath('documents'),
    });
    return saveFile(name, data);
  });

  const anonymizer = createAnonymizeHandlers({
    anonymize: anonymizeStatement,
    submissionsDir: path.join(app.getPath('userData'), 'submissions'),
    now: () => Date.now(),
    mkdir: async (dir) => {
      await fs.promises.mkdir(dir, { recursive: true });
    },
    writeFile: (file, data) => fs.promises.writeFile(file, data),
    rm: (dir) => fs.promises.rm(dir, { recursive: true, force: true }),
    listDir: (dir) => fs.promises.readdir(dir).catch((): string[] => []),
    openExternal: (url) => shell.openExternal(url),
    showItem: (itemPath) => shell.showItemInFolder(itemPath),
  });
  const assertAnonymizeSender = (event: IpcMainInvokeEvent): void => {
    const senderUrl = event.senderFrame?.url;
    if (!senderUrl || !isAllowedNavigation(senderUrl, appOrigin)) {
      throw new Error('mosaix:anonymize rejected: untrusted sender');
    }
  };
  ipcMain.handle('mosaix:anonymize', (event, bytes: unknown, names: unknown) => {
    assertAnonymizeSender(event);
    return anonymizer.anonymize(bytes, names);
  });
  ipcMain.handle('mosaix:anonymize-report', (event) => {
    assertAnonymizeSender(event);
    return anonymizer.leakReport();
  });
  ipcMain.handle('mosaix:anonymize-reveal', (event, folder: unknown) => {
    assertAnonymizeSender(event);
    anonymizer.reveal(folder);
  });
  ipcMain.handle('mosaix:anonymize-discard', (event, folder: unknown) => {
    assertAnonymizeSender(event);
    return anonymizer.discard(folder);
  });
  ipcMain.handle('mosaix:anonymize-open-issue', (event, folder: unknown) => {
    assertAnonymizeSender(event);
    return anonymizer.openIssue(folder);
  });
  // Old submissions are removed at startup. Failures are swallowed: their messages could carry document content.
  anonymizer.cleanup(7 * 24 * 3600 * 1000).catch(() => {
    console.error('anonymize: cleanup of old submissions failed');
  });

  nativeTheme.themeSource = readSettings(settingsFile).theme;
  createWindow(devUrl ?? `${appOrigin}/`, appOrigin);
}
