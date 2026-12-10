const { app, BrowserWindow, ipcMain, screen, globalShortcut } = require('electron');
const path = require('path');

let control = null;
let overlay = null;
let role = null;          // 'host' (يشارك شاشته ويستقبل الرسم) أو 'drawer' (يرسم)
let mode = 'idle';        // للرسام: idle | select | draw
let displayId = null;
let overlayHidden = false;

const prefs = { preload: path.join(__dirname, 'preload.js') };

function createControl() {
  control = new BrowserWindow({
    width: 440,
    height: 740,
    resizable: false,
    autoHideMenuBar: true,
    title: 'SMSM Share',
    webPreferences: prefs,
  });
  control.loadFile('control.html');
  control.on('closed', () => app.quit());
}

function targetDisplay() {
  const all = screen.getAllDisplays();
  return all.find((d) => d.id === displayId) || screen.getPrimaryDisplay();
}

function createOverlay() {
  const d = targetDisplay();
  overlay = new BrowserWindow({
    ...d.bounds,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    hasShadow: false,
    fullscreenable: false,
    alwaysOnTop: true,
    focusable: role === 'drawer', // طبقة المستقبل ما تاخذ التركيز أبداً
    webPreferences: prefs,
  });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setIgnoreMouseEvents(true);
  overlay.setVisibleOnAllWorkspaces(true);
  overlay.loadFile('overlay.html', { query: { role, display: String(d.id) } });
  overlay.on('closed', () => { overlay = null; });
}

function setMode(next) {
  if (role !== 'drawer' || !overlay) return;
  mode = next;
  overlay.setIgnoreMouseEvents(mode === 'idle');
  if (mode !== 'idle') {
    overlay.showInactive();
    overlay.focus();
  }
  overlay.webContents.send('mode', mode);
  control?.webContents.send('mode', mode);
}

function clearAll() {
  if (role === 'drawer') {
    control?.webContents.send('msg', { t: 'clear' });
  }
  overlay?.webContents.send('msg', { t: 'clear' });
}

function registerShortcuts() {
  globalShortcut.unregisterAll();
  globalShortcut.register('CommandOrControl+Shift+X', clearAll);
  if (role === 'drawer') {
    globalShortcut.register('CommandOrControl+Shift+D', () => setMode(mode === 'idle' ? 'draw' : 'idle'));
  } else {
    globalShortcut.register('CommandOrControl+Shift+H', toggleOverlay);
  }
}

function toggleOverlay() {
  if (!overlay) return;
  overlayHidden = !overlayHidden;
  if (overlayHidden) overlay.hide(); else overlay.showInactive();
  control?.webContents.send('overlay-hidden', overlayHidden);
}

ipcMain.handle('displays', () => {
  const primary = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((d, i) => ({
    id: d.id,
    label: `شاشة ${i + 1} (${d.size.width}×${d.size.height})${d.id === primary ? ' - الرئيسية' : ''}`,
    primary: d.id === primary,
  }));
});

ipcMain.on('start-role', (_e, r) => {
  if (role) return;
  role = r;
  createOverlay();
  registerShortcuts();
});

ipcMain.on('set-display', (_e, id) => {
  displayId = id;
  if (overlay) {
    overlay.destroy();
    overlay = null;
    createOverlay();
    if (role === 'drawer') overlay.webContents.once('did-finish-load', () => setMode(mode));
  }
});

// من نافذة التحكم (اللي جاي من صديقك) إلى طبقة الرسم
ipcMain.on('to-overlay', (_e, msg) => overlay?.webContents.send('msg', msg));
// من طبقة الرسم (اللي ترسمه أنت) إلى نافذة التحكم عشان ينرسل لصديقك
ipcMain.on('to-peer', (_e, msg) => control?.webContents.send('msg', msg));
ipcMain.on('set-mode', (_e, m) => setMode(m));
ipcMain.on('clear', clearAll);
ipcMain.on('toggle-overlay', toggleOverlay);

app.whenReady().then(() => {
  createControl();
  // للاختبار الآلي فقط (npm test)
  if (process.env.SD_TEST_ROLE) require('./test/hook')({ app, getControl: () => control, getOverlay: () => overlay });
});
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());
