// اختبار من الطرفين: يشغّل نسخة "صاحب الشاشة" ونسخة "الرسام" ويتأكد إن الرسم يوصل عبر الإنترنت.
// يجرب مرتين: الاتصال العادي، ثم مع تعطيل الاتصال المباشر عشان يمر كل شي عن طريق السيرفر الوسيط.
const { spawn } = require('child_process');
const path = require('path');
const electron = require('electron');

const root = path.join(__dirname, '..');
const png = path.join(root, 'test', 'host-overlay.png');

function run(role, code, relay, results) {
  return new Promise((resolve) => {
    const p = spawn(electron, [root, `--user-data-dir=${path.join(root, 'test', '.profile-' + role)}`], {
      env: { ...process.env, SD_TEST_ROLE: role, SD_TEST_CODE: code, SD_TEST_PNG: png, SD_TEST_RELAY: relay ? '1' : '0' },
    });
    p.stdout.on('data', (d) => {
      for (const line of String(d).split('\n')) {
        if (!line.startsWith('SDTEST ')) continue;
        const o = JSON.parse(line.slice(7));
        console.log((relay ? '[وسيط]  ' : '[عادي]  ') + role.padEnd(6), JSON.stringify(o));
        results[role] = { ...results[role], ...o };
      }
    });
    p.on('exit', resolve);
  });
}

async function scenario(relay) {
  const code = String(Math.floor(100000 + Math.random() * 900000));
  const results = {};
  const host = run('host', code, relay, results);
  await new Promise((r) => setTimeout(r, 4000));
  const drawer = run('drawer', code, relay, results);
  await Promise.all([host, drawer]);
  const h = results.host || {};
  const d = results.drawer || {};
  const ok = h.step === 'done' && h.redPixels > 200 && h.yellowPixels > 50 && h.logHasReceived && d.hostAspect > 0;
  const viaRelay = String(h.status || '').includes('وسيط');
  const pass = ok && (!relay || viaRelay);
  console.log(pass ? 'PASS' : 'FAIL', relay ? 'عن طريق السيرفر الوسيط' : 'الاتصال العادي', '-', h.status || '');
  return pass;
}

(async () => {
  const direct = await scenario(false);
  const relay = await scenario(true);
  console.log('screenshot:', png);
  process.exit(direct && relay ? 0 : 1);
})();
