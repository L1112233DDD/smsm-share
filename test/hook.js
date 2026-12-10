// يشتغل فقط وقت الاختبار الآلي. يمثّل المستخدم: يختار الدور، يتصل، ويرسم.
const fs = require('fs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = (o) => process.stdout.write('SDTEST ' + JSON.stringify(o) + '\n');

module.exports = ({ app, getControl, getOverlay, logFile }) => {
  const role = process.env.SD_TEST_ROLE;
  const code = process.env.SD_TEST_CODE;
  const forceRelay = process.env.SD_TEST_RELAY === '1';
  const control = getControl();
  const js = (wc, s) => wc.executeJavaScript(s);

  async function waitFor(fn, ms, what) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      try { if (await fn()) return true; } catch { /* ما جهز بعد */ }
      await sleep(250);
    }
    throw new Error('timeout: ' + what);
  }

  control.webContents.once('did-finish-load', async () => {
    try {
      await js(control.webContents, `window.__forceRelay = ${forceRelay}; 1`);
      if (role === 'host') {
        await js(control.webContents, `window.__testCode='${code}'; document.getElementById('pickHost').click(); 1`);
        await waitFor(() => js(control.webContents, `document.getElementById('hostStatus').textContent.includes('بانتظار')`), 30000, 'host ready');
        out({ role, step: 'ready' });
        await waitFor(() => js(getOverlay().webContents, 'strokes.size>=3'), 60000, 'strokes received');
        const status = await js(control.webContents, `document.getElementById('hostStatus').textContent`);
        await sleep(400);
        const img = await getOverlay().webContents.capturePage();
        fs.writeFileSync(process.env.SD_TEST_PNG, img.toPNG());
        const bmp = img.toBitmap(); // BGRA
        let red = 0, yellow = 0;
        for (let i = 0; i < bmp.length; i += 4) {
          const b = bmp[i], g = bmp[i + 1], r = bmp[i + 2];
          if (r > 200 && g < 90 && b < 90) red++;
          if (r > 200 && g > 180 && b < 90) yellow++;
        }
        const tools = await js(getOverlay().webContents, '[...strokes.values()].map(s=>s.tool+":"+s.pts.length)');
        const logText = fs.readFileSync(logFile(), 'utf8');
        out({ role, step: 'done', status, tools, redPixels: red, yellowPixels: yellow, logHasReceived: logText.includes('استلمت رسم'), logLines: logText.split('\n').length });
      } else {
        await js(control.webContents, `document.getElementById('pickDrawer').click(); 1`);
        await sleep(300);
        await js(control.webContents, `document.getElementById('codeIn').value='${code}'; document.getElementById('joinBtn').click(); 1`);
        await waitFor(() => js(control.webContents, `document.getElementById('drawDot').className.includes('ok')`), 40000, 'drawer connected');
        const status = await js(control.webContents, `document.getElementById('drawStatus').textContent`);
        await waitFor(() => js(getOverlay().webContents, 'hostAspect !== null'), 10000, 'host screen size');
        const aspect = await js(getOverlay().webContents, 'hostAspect');
        out({ role, step: 'connected', status, hostAspect: aspect });
        try {
          fs.writeFileSync(process.env.SD_TEST_PNG.replace('host-overlay', 'drawer-control'), (await control.webContents.capturePage()).toPNG());
        } catch (e) {
          out({ role, step: 'screenshot-skipped', error: String(e.message || e) });
        }
        // نرسم مثل المستخدم: نشغّل الرسم ونرسم بالماوس بدون تحديد أي إطار
        const ov = getOverlay();
        await js(ov.webContents, `
          (async () => {
            setMode('draw');
            const wait = (ms) => new Promise((r) => setTimeout(r, ms));
            const ev = (type, x, y) => (type === 'mousedown' ? cv : window).dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true }));
            setTool('pen'); setColor('#ff3b3b');
            ev('mousedown', W*0.2, H*0.3);
            for (let i = 1; i <= 30; i++) { ev('mousemove', W*0.2 + i*8, H*0.3 + Math.sin(i/4)*30); await wait(10); }
            ev('mouseup', 0, 0);
            setTool('arrow'); setColor('#ffd400');
            ev('mousedown', W*0.5, H*0.6); await wait(20); ev('mousemove', W*0.7, H*0.45); await wait(20); ev('mouseup', 0, 0);
            setTool('circle'); setColor('#ff3b3b');
            ev('mousedown', W*0.6, H*0.2); await wait(20); ev('mousemove', W*0.75, H*0.35); await wait(20); ev('mouseup', 0, 0);
            return 1;
          })()`);
        out({ role, step: 'drew' });
        await sleep(8000);
      }
    } catch (e) {
      out({ role, step: 'error', error: String(e.message || e) });
    }
    app.quit();
  });
};
