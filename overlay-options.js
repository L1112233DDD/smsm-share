// إعدادات نافذة طبقة الرسم، في ملف لحالها عشان البرنامج والاختبار يستخدمون نفس الإعدادات.
//
// type: 'toolbar' مهم جداً: Chromium (ومنه ديسكورد والمتصفحات) يوقف تحديث أي نافذة
// تغطيها نافذة ثانية بالكامل. طبقة الرسم بملء الشاشة، فلما تاخذ الماوس وقت الرسم
// كان ديسكورد يعتبر نفسه مخفي ويوقف البث. نوافذ toolbar ما تنحسب كغطاء، فالبث يكمل.
// (مثبت في test/occlusion.test.js)
function overlayWindowOptions(bounds, { focusable, preload }) {
  return {
    ...bounds,
    type: 'toolbar',
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    hasShadow: false,
    fullscreenable: false,
    alwaysOnTop: true,
    focusable,
    webPreferences: preload ? { preload } : undefined,
  };
}

module.exports = { overlayWindowOptions };
