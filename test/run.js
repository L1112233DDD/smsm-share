// اختبار من الطرفين: يشغّل نسخة "صاحب الشاشة" ونسخة "الرسام" ويتأكد إن الرسم يوصل عبر الإنترنت
const { spawn } = require('child_process');
const path = require('path');
const electron = require('electron');

const root = path.join(__dirname, '..');
const code = String(Math.floor(100000 + Math.random() * 900000));
const png = path.join(root, 'test', 'host-overlay.png');
const results = {};

function run(role) {
  return new Promise((resolve) => {
    const p = spawn(electron, [root, `--user-data-dir=${path.join(root, 'test', '.profile-' + role)}`], {
      env: { ...process.env, SD_TEST_ROLE: role, SD_TEST_CODE: code, SD_TEST_PNG: png },
    });
    p.stdout.on('data', (d) => {
      for (const line of String(d).split('\n')) {
        if (!line.startsWith('SDTEST ')) continue;
        const o = JSON.parse(line.slice(7));
        console.log(role.padEnd(6), JSON.stringify(o));
        results[role] = o;
      }
    });
    p.on('exit', resolve);
  });
}

(async () => {
  const host = run('host');
  await new Promise((r) => setTimeout(r, 4000));
  const drawer = run('drawer');
  await Promise.all([host, drawer]);
  const h = results.host || {};
  const ok = h.step === 'done' && h.redPixels > 200 && h.yellowPixels > 50;
  console.log(ok ? 'PASS: الرسم وصل وانرسم عند صاحب الشاشة' : 'FAIL');
  console.log('screenshot:', png);
  process.exit(ok ? 0 : 1);
})();
