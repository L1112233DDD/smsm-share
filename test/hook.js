// يشتغل فقط وقت الاختبار الآلي. يمثّل المستخدم: يختار الدور، يتصل، ويرسم.
const fs = require('fs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = (o) => process.stdout.write('SDTEST ' + JSON.stringify(o) + '\n');

module.exports = ({ app, getControl, getOverlay }) => {
  const role = process.env.SD_TEST_ROLE;
  const code = process.env.SD_TEST_CODE;
  const control = getControl();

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
      if (role === 'host') {
        await control.webContents.executeJavaScript(`window.__testCode='${code}'; document.getElementById('pickHost').click(); 1`);
        await waitFor(() => control.webContents.executeJavaScript(`document.getElementById('hostCode').textContent==='${code}'`), 20000, 'host code');
        out({ role, step: 'ready' });
        await waitFor(() => getOverlay().webContents.executeJavaScript('strokes.size>=3'), 60000, 'strokes received');
        const status = await control.webContents.executeJavaScript(`document.getElementById('hostStatus').textContent`);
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
        const tools = await getOverlay().webContents.executeJavaScript('[...strokes.values()].map(s=>s.tool+":"+s.pts.length)');
        out({ role, step: 'done', status, tools, redPixels: red, yellowPixels: yellow });
      } else {
        await control.webContents.executeJavaScript(`document.getElementById('pickDrawer').click(); 1`);
        await sleep(300);
        await control.webContents.executeJavaScript(`document.getElementById('codeIn').value='${code}'; document.getElementById('joinBtn').click(); 1`);
        await waitFor(() => control.webContents.executeJavaScript(`document.getElementById('drawDot').className.includes('ok')`), 40000, 'drawer connected');
        out({ role, step: 'connected' });
        fs.writeFileSync(process.env.SD_TEST_PNG.replace('host-overlay', 'drawer-control'), (await control.webContents.capturePage()).toPNG());
        // نرسم مثل المستخدم: نحدد الإطار ثم نرسم بالماوس
        const ov = getOverlay();
        await ov.webContents.executeJavaScript(`
          region = { x: 0, y: 0, w: W, h: H }; setMode('draw');
          const ev = (type, x, y) => (type === 'mousedown' ? cv : window).dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true }));
          // قلم أحمر
          setTool('pen'); setColor('#ff3b3b');
          ev('mousedown', W*0.2, H*0.3); for (let i = 1; i <= 30; i++) ev('mousemove', W*0.2 + i*8, H*0.3 + Math.sin(i/4)*30); ev('mouseup', 0, 0);
          // سهم أصفر
          setTool('arrow'); setColor('#ffd400');
          ev('mousedown', W*0.5, H*0.6); ev('mousemove', W*0.7, H*0.45); ev('mouseup', 0, 0);
          // دائرة حمراء
          setTool('circle'); setColor('#ff3b3b');
          ev('mousedown', W*0.6, H*0.2); ev('mousemove', W*0.75, H*0.35); ev('mouseup', 0, 0);
          1`);
        out({ role, step: 'drew' });
        await sleep(6000);
      }
    } catch (e) {
      out({ role, step: 'error', error: String(e.message || e) });
    }
    app.quit();
  });
};
