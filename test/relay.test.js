// اختبار الاتصال الاحتياطي من Node مباشرة (بدون Electron)
// يجرب كل سيرفر وسيط لوحده: يتصل الطرفين، يتبادلون hello، ويرسل الرسام 100 نقطة ويتأكد إنها وصلت بالترتيب.
const { openRelay, BROKERS } = require('../relay.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function trial(broker) {
  const code = String(Math.floor(100000 + Math.random() * 900000));
  const got = [];
  let helloAt = 0, hello = null, stranger = 0;
  const t0 = Date.now();

  const host = await openRelay({
    code, role: 'host', brokers: [broker],
    onMessage: (m, from) => {
      if (m.t === 'join') host.send({ t: 'hello', w: 1920, h: 1080, to: from });
      else got.push(m);
    },
  });
  // غريب برمز ثاني على نفس السيرفر: لازم ما يوصله شي
  const other = await openRelay({ code: '000000', role: 'host', brokers: [broker], onMessage: () => stranger++ });

  const drawer = await openRelay({
    code, role: 'drawer', brokers: [broker],
    onMessage: (m) => { if (m.t === 'hello' && m.to === drawer.id) { hello = m; helloAt = Date.now(); } },
  });
  const connectMs = Date.now() - t0;

  const tj = Date.now();
  for (let i = 0; i < 10 && !hello; i++) { await drawer.send({ t: 'join' }); await sleep(500); }
  if (!hello) throw new Error('ما وصل hello');
  const rtt = helloAt - tj;

  // نرسل مثل حركة الماوس الحقيقية: نقطة كل 8ms تقريباً
  for (let i = 0; i < 100; i++) { drawer.send({ t: 'p', id: 'a', x: i / 100, y: 0.5 }); await sleep(8); }
  for (let i = 0; i < 40 && got.length < 100; i++) await sleep(150);
  const inOrder = got.every((m, i) => m.x === i / 100);

  host.close(); other.close(); drawer.close();
  return { received: got.length, inOrder, stranger, connectMs, joinToHelloMs: rtt, hello: `${hello.w}x${hello.h}` };
}

(async () => {
  let anyOk = false;
  for (const b of BROKERS) {
    const url = b.url;
    try {
      const r = await trial(b);
      const ok = r.received === 100 && r.inOrder && r.stranger === 0;
      anyOk ||= ok;
      console.log(ok ? 'PASS' : 'FAIL', new URL(url).hostname, JSON.stringify(r));
    } catch (e) {
      console.log('FAIL', new URL(url).hostname, e.message);
    }
  }
  process.exit(anyOk ? 0 : 1);
})();
