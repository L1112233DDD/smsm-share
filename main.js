const { app, BrowserWindow, ipcMain, screen, globalShortcut, shell } = require('electron');
const path = require('path');
const fs = require('fs');

let control = null;
let overlay = null;
let role = null;          // 'host' (يشارك شاشته ويستقبل الرسم) أو 'drawer' (يرسم)
let mode = 'idle';        // للرسام: idle | draw
let displayId = null;
let overlayHidden = false;

const prefs = { preload: path.join(__dirname, 'preload.js') };

// ===================== السجل (logs) =====================
// كل حدث ينحفظ في ملف يومي داخل مجلد البرنامج، وينعرض في نافذة التحكم
const LOG_KEEP_DAYS = 7;
const logBuffer = [];
let logFile = null;

const logDir = () => path.join(app.getPath('userData'), 'logs');

function log(level, msg) {
  const entry = { ts: new Date().toISOString(), level, msg: String(msg).slice(0, 500) };
  logBuffer.push(entry);
  if (logBuffer.length > 500) logBuffer.shift();
  try {
    if (!logFile) {
      fs.mkdirSync(logDir(), { recursive: true });
      logFile = path.join(logDir(), `smsm-share-${entry.ts.slice(0, 10)}.log`);
    }
    fs.appendFileSync(logFile, `${entry.ts} [${level}] ${entry.msg}\n`);
  } catch { /* السجل ما يوقف البرنامج أبداً */ }
  if (control && !control.isDestroyed()) control.webContents.send('log', entry);
}

function pruneOldLogs() {
  try {
    const cutoff = Date.now() - LOG_KEEP_DAYS * 864e5;
    for (const f of fs.readdirSync(logDir())) {
      const p = path.join(logDir(), f);
      if (f.endsWith('.log') && fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p);
    }
  } catch { /* المجلد ما انوجد بعد */ }
}

function watchWindow(win, name) {
  win.webContents.on('render-process-gone', (_e, d) => log('error', `${name}: توقفت الصفحة (${d.reason})`));
  win.webContents.on('console-message', (e, level, message) => {
    const lv = e.level ?? level;
    const text = e.message ?? message;
    if (lv === 'error' || lv === 3) log('error', `${name}: ${text}`);
  });
}

process.on('uncaughtException', (err) => log('error', 'خطأ غير متوقع: ' + (err.stack || err)));

// ===================== النوافذ =====================
function createControl() {
  control = new BrowserWindow({
    width: 440,
    height: 780,
    minWidth: 400,
    minHeight: 500,
    autoHideMenuBar: true,
    title: 'SMSM Share',
    webPreferences: prefs,
  });
  control.loadFile('control.html');
  watchWindow(control, 'نافذة التحكم');
  control.on('closed', () => { control = null; app.quit(); });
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
  overlay.loadFile('overlay.html', { query: { role } });
  watchWindow(overlay, 'طبقة الرسم');
  overlay.on('closed', () => { overlay = null; });
  log('info', `طبقة الرسم على شاشة ${d.size.width}×${d.size.height}`);
}

function setMode(next) {
  if (role !== 'drawer' || !overlay) return;
  if (next !== 'idle' && next !== 'draw') return;
  if (next !== mode) log('info', next === 'draw' ? 'تشغيل الرسم' : 'إيقاف الرسم');
  mode = next;
  overlay.setIgnoreMouseEvents(mode === 'idle');
  if (mode === 'draw') {
    overlay.showInactive();
    overlay.focus();
  }
  overlay.webContents.send('mode', mode);
  control?.webContents.send('mode', mode);
}

function clearAll() {
  log('info', 'مسح الرسم');
  if (role === 'drawer') control?.webContents.send('msg', { t: 'clear' });
  overlay?.webContents.send('msg', { t: 'clear' });
}

function registerShortcuts() {
  globalShortcut.unregisterAll();
  const ok = [globalShortcut.register('CommandOrControl+Shift+X', clearAll)];
  if (role === 'drawer') {
    ok.push(globalShortcut.register('CommandOrControl+Shift+D', () => setMode(mode === 'idle' ? 'draw' : 'idle')));
  } else {
    ok.push(globalShortcut.register('CommandOrControl+Shift+H', toggleOverlay));
  }
  if (ok.includes(false)) log('warn', 'بعض الاختصارات مستخدمة في برنامج ثاني وما اشتغلت');
}

function toggleOverlay() {
  if (!overlay) return;
  overlayHidden = !overlayHidden;
  if (overlayHidden) overlay.hide(); else overlay.showInactive();
  log('info', overlayHidden ? 'إخفاء الرسم' : 'إظهار الرسم');
  control?.webContents.send('overlay-hidden', overlayHidden);
}

// ===================== الرسائل بين النوافذ =====================
ipcMain.handle('displays', () => {
  const primary = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((d, i) => ({
    id: d.id,
    width: d.size.width,
    height: d.size.height,
    label: `شاشة ${i + 1} (${d.size.width}×${d.size.height})${d.id === primary ? ' - الرئيسية' : ''}`,
    primary: d.id === primary,
  }));
});
ipcMain.handle('logs-get', () => logBuffer);
ipcMain.handle('app-info', () => ({ version: app.getVersion() }));

ipcMain.on('start-role', (_e, r) => {
  if (role || (r !== 'host' && r !== 'drawer')) return;
  role = r;
  log('info', r === 'host' ? 'الدور: صاحب الشاشة' : 'الدور: الرسام');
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
ipcMain.on('log', (_e, e) => {
  if (!e || typeof e.msg !== 'string') return;
  log(['info', 'warn', 'error'].includes(e.level) ? e.level : 'info', e.msg);
});
ipcMain.on('logs-open', () => shell.openPath(logDir()));

app.whenReady().then(() => {
  pruneOldLogs();
  log('info', `تشغيل SMSM Share v${app.getVersion()} (Windows ${process.getSystemVersion()}، ${screen.getAllDisplays().length} شاشة)`);
  createControl();
  // للاختبار الآلي فقط (npm test)
  if (process.env.SD_TEST_ROLE) require('./test/hook')({ app, getControl: () => control, getOverlay: () => overlay, logFile: () => logFile });
});
app.on('will-quit', () => {
  log('info', 'إغلاق البرنامج');
  globalShortcut.unregisterAll();
});
app.on('window-all-closed', () => app.quit());
