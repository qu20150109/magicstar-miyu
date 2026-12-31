'use strict';

const { app, BrowserWindow, Menu, dialog, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { pathToFileURL } = require('node:url');

const APP_NAME = '魔星密屿';
// 固定本机端口，确保 localStorage 的源（端口）每次启动一致，下次自动登录才能生效。
const PREFERRED_PORT = 17890;
let mainWindow = null;
let localOrigin = '';

const userDataDir = path.join(app.getPath('appData'), 'MoxingMiyu');
fs.mkdirSync(userDataDir, { recursive: true });
app.setPath('userData', userDataDir);

function getFreePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function canUsePort(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => {
      probe.close(() => resolve(true));
    });
  });
}

async function waitForHealth(origin, timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return true;
    } catch {
      /* backend is still starting */
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return false;
}

async function startBackend() {
  const port = (await canUsePort(PREFERRED_PORT)) ? PREFERRED_PORT : await getFreePort();
  const packagedServer = path.join(process.resourcesPath, 'server.mjs');
  const devRoot = path.join(__dirname, '..');
  const hasPackagedBackend = fs.existsSync(packagedServer);
  const serverFile = hasPackagedBackend ? packagedServer : path.join(devRoot, 'server.js');
  process.env.HOST = '127.0.0.1';
  process.env.PORT = String(port);
  await import(pathToFileURL(serverFile).href);
  localOrigin = `http://127.0.0.1:${port}`;
  const healthy = await waitForHealth(localOrigin);
  if (!healthy) throw new Error('本地服务启动超时');
}

process.on('uncaughtException', (error) => {
  console.error('[main] uncaughtException', error && error.stack ? error.stack : error);
});
process.on('unhandledRejection', (error) => {
  console.error('[main] unhandledRejection', error && error.stack ? error.stack : error);
});

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 960,
    minHeight: 640,
    title: APP_NAME,
    icon: path.join(__dirname, 'icon.ico'),
    backgroundColor: '#f4eee0',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(localOrigin)) return { action: 'allow' };
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith(localOrigin)) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
  });

  mainWindow.loadURL(`${localOrigin}/`);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    app.setAppUserModelId('com.moxingmiyu.vault');
    const menu = Menu.buildFromTemplate([
      {
        label: '编辑',
        submenu: [
          { role: 'undo', label: '撤销' },
          { role: 'redo', label: '重做' },
          { type: 'separator' },
          { role: 'cut', label: '剪切' },
          { role: 'copy', label: '复制' },
          { role: 'paste', label: '粘贴' },
          { role: 'selectAll', label: '全选' },
        ],
      },
      {
        label: '视图',
        submenu: [
          { role: 'reload', label: '刷新' },
          { role: 'resetZoom', label: '实际大小' },
          { role: 'zoomIn', label: '放大' },
          { role: 'zoomOut', label: '缩小' },
          { type: 'separator' },
          { role: 'togglefullscreen', label: '全屏' },
        ],
      },
    ]);
    Menu.setApplicationMenu(menu);

    try {
      await startBackend();
      createWindow();
    } catch (error) {
      console.error('[main] startup failed', error && error.stack ? error.stack : error);
      dialog.showErrorBox(APP_NAME, `启动失败：${error && error.message ? error.message : error}`);
      app.quit();
    }
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
