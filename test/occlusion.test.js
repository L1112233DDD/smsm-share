// اختبار: طبقة الرسم ما توقف تحديث النوافذ اللي تحتها (مثل بث ديسكورد).
// Chromium يوقف رسم أي نافذة تغطيها نافذة ثانية بالكامل، فنتأكد إن طبقتنا ما تنحسب غطاء
// في وضع الانتظار ولا في وضع الرسم. يشتغل بـ: npm run test:occlusion
const { app, BrowserWindow, screen } = require('electron');
const { overlayWindowOptions } = require('../overlay-options');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const d = screen.getPrimaryDisplay();
  // نافذة تمثل ديسكورد: تعد الإطارات المرسومة
  const victim = new BrowserWindow({ ...d.workArea, show: true });
  await victim.loadURL('data:text/html,<body style="background:%23224"><script>window.frames_=0;const t=()=>{frames_++;requestAnimationFrame(t)};requestAnimationFrame(t)</script></body>');
  await sleep(1000);

  const fps = async () => {
    const a = await victim.webContents.executeJavaScript('frames_');
    await sleep(2000);
    const b = await victim.webContents.executeJavaScript('frames_');
    return Math.round((b - a) / 2);
  };

  const baseline = await fps();
  const ov = new BrowserWindow(overlayWindowOptions(d.bounds, { focusable: true }));
  ov.setAlwaysOnTop(true, 'screen-saver');
  await ov.loadURL('data:text/html,<body style="background:transparent"></body>');
  ov.showInactive();

  const results = { baseline };
  for (const [mode, ignore] of [['idle', true], ['draw', false]]) {
    ov.setIgnoreMouseEvents(ignore);
    if (!ignore) ov.focus();
    await sleep(1000);
    results[mode] = await fps();
    results[mode + 'Visibility'] = await victim.webContents.executeJavaScript('document.visibilityState');
  }

  // لازم النافذة اللي تحت تكمل بنص سرعتها على الأقل في الوضعين
  const pass = ['idle', 'draw'].every((m) => results[m] >= baseline / 2 && results[m + 'Visibility'] === 'visible');
  console.log(pass ? 'PASS' : 'FAIL', 'طبقة الرسم ما توقف النوافذ اللي تحتها', JSON.stringify(results));
  app.exit(pass ? 0 : 1);
});
