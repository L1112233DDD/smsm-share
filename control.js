// نافذة التحكم: الاتصال بين الجهازين بطريقين في نفس الوقت:
//  1) مباشر عن طريق PeerJS (WebRTC) - أسرع
//  2) احتياطي عن طريق سيرفر وسيط مشفّر (relay.js) - يشتغل حتى لو الشبكة تمنع الاتصال المباشر
// اللي يفتح أول يُستخدم، ولو المباشر انفتح يصير هو الأساسي.
const PREFIX = 'smsm-share-k7q2-';
const PeerCtor = window.Peer || (window.peerjs && window.peerjs.Peer);
const { openRelay } = window.SmsmRelay;
const $ = (id) => document.getElementById(id);
const log = (msg, level = 'info') => window.api.log(level, msg);

const TOOL_NAMES = { pen: 'قلم', arrow: 'سهم', circle: 'دائرة', ping: 'تأشير' };
const CONNECT_TIMEOUT_MS = 20000;
const RELAY_ALIVE_MS = 15000;   // لو ما وصل شي من الطرف الثاني خلال هالمدة نعتبره قطع
const HEARTBEAT_MS = 5000;

function setStatus(dotId, textId, state, text) {
  $(dotId).className = 'dot ' + state;
  $(textId).textContent = text;
}

let displays = [];
async function fillDisplays(selectId, onChange) {
  displays = await window.api.displays();
  const sel = $(selectId);
  sel.replaceChildren();
  for (const d of displays) {
    const o = document.createElement('option');
    o.value = d.id;
    o.textContent = d.label;
    if (d.primary) o.selected = true;
    sel.appendChild(o);
  }
  sel.onchange = () => {
    const d = displays.find((x) => x.id === Number(sel.value));
    log('تغيير الشاشة إلى ' + (d ? d.label : sel.value));
    window.api.send('set-display', Number(sel.value));
    if (onChange) onChange(d);
  };
}

function show(id) {
  for (const s of ['pick', 'host', 'drawer']) $(s).classList.toggle('hidden', s !== id);
}

function peerErrorText(err) {
  if (err.type === 'peer-unavailable') return 'ما لقيت صديقك على سيرفر الربط المباشر';
  if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) return 'سيرفر الربط المباشر ما يرد';
  if (err.type === 'browser-incompatible' || err.type === 'webrtc') return 'مشكلة في الاتصال المباشر (WebRTC)';
  return 'خطأ في الاتصال المباشر: ' + err.type;
}

// يسجل مراحل الاتصال المباشر (ICE) عشان نعرف وين يوقف
function watchIce(conn, label) {
  const pc = conn.peerConnection;
  if (!pc) return;
  pc.addEventListener('iceconnectionstatechange', () => {
    const s = pc.iceConnectionState;
    const names = { checking: 'يفحص الطرق المتاحة', connected: 'نجح', completed: 'نجح', failed: 'فشل (الشبكة تمنعه)', disconnected: 'انقطع', closed: 'انقفل' };
    log(`${label}: ${names[s] || s}`, s === 'failed' ? 'warn' : 'info');
  });
}

function validDrawMessage(m) {
  return m && typeof m === 'object' && ['b', 'p', 'e', 'clear'].includes(m.t);
}

// ===================== صاحب الشاشة =====================
let hostCode = null;
let hostPeer = null;
let hostConn = null;        // الاتصال المباشر مع الرسام
let hostRelay = null;       // القناة الاحتياطية
let relayDrawer = null;     // معرّف الرسام على القناة الاحتياطية
let relayLastSeen = 0;
let hostScreen = null;
let hostReceived = 0;

const hostP2pOpen = () => !!(hostConn && hostConn.open);

function updateHostStatus() {
  if (hostP2pOpen()) setStatus('hostDot', 'hostStatus', 'ok', 'صديقك متصل (اتصال مباشر)');
  else if (relayDrawer) setStatus('hostDot', 'hostStatus', 'ok', 'صديقك متصل (عن طريق سيرفر وسيط)');
  else if (hostPeer?.open || hostRelay) setStatus('hostDot', 'hostStatus', 'wait', 'بانتظار صديقك…');
}

function helloMessage() {
  return hostScreen ? { t: 'hello', w: hostScreen.width, h: hostScreen.height } : null;
}

function sendHello() {
  const h = helloMessage();
  if (!h) return;
  if (hostP2pOpen()) hostConn.send(h);
  if (hostRelay && relayDrawer) hostRelay.send({ ...h, to: relayDrawer });
}

function handleDrawerMessage(m) {
  if (!validDrawMessage(m)) return;
  if (m.t === 'b') {
    hostReceived++;
    log(`استلمت رسم (${TOOL_NAMES[m.tool] || m.tool}) - المجموع ${hostReceived}`);
  } else if (m.t === 'clear') {
    log('صديقك مسح الرسم');
  }
  window.api.send('to-overlay', m);
}

async function startHost() {
  show('host');
  await fillDisplays('hostDisplay', (d) => { if (d) { hostScreen = d; sendHello(); } });
  hostScreen = displays.find((d) => d.primary) || displays[0];
  window.api.send('start-role', 'host');
  newHostCode();
}

function newHostCode() {
  if (hostPeer) hostPeer.destroy();
  if (hostRelay) hostRelay.close();
  hostPeer = null;
  hostRelay = null;
  const code = window.__testCode || String(Math.floor(100000 + Math.random() * 900000));
  hostCode = code;
  $('hostCode').textContent = code;
  setStatus('hostDot', 'hostStatus', 'wait', 'جاري التجهيز…');
  log('الرمز: ' + code);
  openHostPeer(code);
  openHostRelay(code);
}

function openHostPeer(code) {
  if (window.__forceRelay) { log('الاتصال المباشر معطّل للاختبار'); return; }
  const peer = new PeerCtor(PREFIX + code);
  hostPeer = peer;
  log('الاتصال بسيرفر الربط المباشر…');

  peer.on('open', () => {
    log('سيرفر الربط المباشر جاهز');
    updateHostStatus();
  });

  peer.on('connection', (conn) => {
    // رسام واحد فقط في نفس الوقت
    if (hostP2pOpen()) {
      log('رفضت اتصال مباشر ثاني لأن فيه رسام متصل', 'warn');
      conn.on('open', () => conn.close());
      return;
    }
    hostConn = conn;
    log('صديقك يحاول يتصل مباشرة…');
    watchIce(conn, 'الاتصال المباشر');
    conn.on('open', () => {
      log('صديقك اتصل (اتصال مباشر)');
      sendHello();
      updateHostStatus();
    });
    conn.on('data', handleDrawerMessage);
    conn.on('error', (e) => log('خطأ في الاتصال المباشر: ' + (e.message || e), 'warn'));
    conn.on('close', () => {
      if (hostConn !== conn) return;
      hostConn = null;
      log('انقفل الاتصال المباشر', 'warn');
      if (!relayDrawer) {
        window.api.send('to-overlay', { t: 'clear' });
        setStatus('hostDot', 'hostStatus', 'wait', 'صديقك قطع الاتصال، بانتظاره…');
      } else {
        updateHostStatus();
      }
    });
  });

  peer.on('disconnected', () => {
    if (peer.destroyed || hostPeer !== peer) return;
    log('انقطع الاتصال بسيرفر الربط المباشر، يعيد المحاولة', 'warn');
    peer.reconnect();
  });

  peer.on('error', (err) => {
    if (hostPeer !== peer) return;
    if (err.type === 'unavailable-id' && !window.__testCode) {
      log('الرمز مأخوذ، نجرب رمز ثاني', 'warn');
      newHostCode();
      return;
    }
    log(peerErrorText(err) + ` [${err.type}]`, 'warn');
  });
}

async function openHostRelay(code) {
  try {
    const relay = await openRelay({
      code,
      role: 'host',
      log,
      onMessage: onHostRelayMessage,
      onClose: () => {
        if (hostRelay !== relay) return;
        log('انقطع السيرفر الوسيط، يعيد المحاولة', 'warn');
        hostRelay = null;
        relayGone();
        setTimeout(() => { if (hostCode === code && !hostRelay) openHostRelay(code); }, 3000);
      },
    });
    if (hostCode !== code) { relay.close(); return; }
    hostRelay = relay;
    log('السيرفر الوسيط جاهز (' + relay.broker + ')');
    updateHostStatus();
  } catch (e) {
    log('ما قدرت أتصل بأي سيرفر وسيط: ' + e.message + '. أحاول بعد 10 ثواني', 'error');
    setTimeout(() => { if (hostCode === code && !hostRelay) openHostRelay(code); }, 10000);
  }
}

function onHostRelayMessage(m, from) {
  const now = Date.now();
  if (m.t === 'join') {
    if (relayDrawer && relayDrawer !== from && now - relayLastSeen < RELAY_ALIVE_MS) {
      log('رفضت رسام ثاني على السيرفر الوسيط لأن فيه رسام متصل', 'warn');
      return;
    }
    const isNew = relayDrawer !== from;
    relayDrawer = from;
    relayLastSeen = now;
    if (isNew) log('صديقك اتصل (عن طريق السيرفر الوسيط)');
    sendHello();
    updateHostStatus();
    return;
  }
  if (from !== relayDrawer) return;
  relayLastSeen = now;
  if (m.t === 'hb') return;
  if (m.t === 'bye') { relayGone('صديقك قطع الاتصال'); return; }
  handleDrawerMessage(m);
}

function relayGone(reason) {
  if (!relayDrawer) return;
  relayDrawer = null;
  log(reason || 'صديقك انقطع عن السيرفر الوسيط', 'warn');
  if (!hostP2pOpen()) {
    window.api.send('to-overlay', { t: 'clear' });
    setStatus('hostDot', 'hostStatus', 'wait', 'صديقك قطع الاتصال، بانتظاره…');
  } else {
    updateHostStatus();
  }
}

setInterval(() => {
  if (relayDrawer && Date.now() - relayLastSeen > RELAY_ALIVE_MS) relayGone();
}, 3000);

$('hostClear').onclick = () => window.api.send('clear');
$('hostToggle').onclick = () => window.api.send('toggle-overlay');
window.api.on('overlay-hidden', (hidden) => {
  $('hostToggle').textContent = hidden ? 'إظهار الرسم' : 'إخفاء الرسم';
});

// ===================== الرسام =====================
let drawPeer = null;
let drawConn = null;
let drawRelay = null;
let relayHostId = null;     // معرّف صاحب الشاشة على القناة الاحتياطية (بعد ما يرد بـ hello)
let attempt = 0;            // كل ضغطة «اتصال» محاولة جديدة، والقديمة تتجاهل
let timers = [];
let drawMode = 'idle';
let sent = 0;

const p2pOpen = () => !!(drawConn && drawConn.open);
const relayReady = () => !!(drawRelay && relayHostId);

function updateDrawStatus() {
  if (p2pOpen()) setStatus('drawDot', 'drawStatus', 'ok', 'متصل بصديقك (اتصال مباشر)');
  else if (relayReady()) setStatus('drawDot', 'drawStatus', 'ok', 'متصل بصديقك (عن طريق سيرفر وسيط)');
  else return;
  $('joinBtn').disabled = false;
  $('joinBtn').textContent = 'إعادة الاتصال';
}

function sendToHost(m) {
  if (p2pOpen()) drawConn.send(m);
  else if (relayReady()) drawRelay.send(m);
  else return false;
  return true;
}

function startDrawer() {
  show('drawer');
  fillDisplays('drawDisplay');
  window.api.send('start-role', 'drawer');
  $('codeIn').focus();
}

function teardownDrawer() {
  timers.forEach(clearTimeout);
  timers.forEach(clearInterval);
  timers = [];
  if (drawRelay) {
    const r = drawRelay;
    if (relayHostId) { r.send({ t: 'bye' }); r.flush(); }
    setTimeout(() => r.close(), 300);
  }
  drawRelay = null;
  relayHostId = null;
  if (drawConn) drawConn.close();
  if (drawPeer) drawPeer.destroy();
  drawConn = null;
  drawPeer = null;
}

function join() {
  const code = $('codeIn').value.replace(/\D/g, '');
  if (code.length !== 6) {
    setStatus('drawDot', 'drawStatus', 'err', 'الرمز لازم يكون 6 أرقام');
    return;
  }
  teardownDrawer();
  const my = ++attempt;
  $('joinBtn').disabled = true;
  setStatus('drawDot', 'drawStatus', 'wait', 'جاري الاتصال…');
  log('الاتصال بالرمز ' + code + '…');

  timers.push(setTimeout(() => {
    if (my !== attempt || p2pOpen() || relayReady()) return;
    $('joinBtn').disabled = false;
    setStatus('drawDot', 'drawStatus', 'err', 'ما قدرت أوصل لصديقك. تأكد من الرمز وإن صديقك فاتح البرنامج على «أنا اللي أشارك شاشتي».');
    log(`انتهت مهلة الاتصال (${CONNECT_TIMEOUT_MS / 1000} ثانية): المباشر ${drawPeer?.open ? 'وصل لسيرفر الربط' : 'ما وصل لسيرفر الربط'}، والوسيط ${drawRelay ? 'متصل لكن صديقك ما رد' : 'ما اتصل'}`, 'error');
  }, CONNECT_TIMEOUT_MS));

  startDirect(code, my);
  startRelay(code, my);
}

function startDirect(code, my) {
  if (window.__forceRelay) { log('الاتصال المباشر معطّل للاختبار'); return; }
  const peer = new PeerCtor();
  drawPeer = peer;
  peer.on('open', () => {
    if (my !== attempt) return;
    log('سيرفر الربط المباشر جاهز، أحاول أوصل لصديقك مباشرة…');
    const conn = peer.connect(PREFIX + code, { reliable: true });
    drawConn = conn;
    watchIce(conn, 'الاتصال المباشر');
    conn.on('open', () => {
      if (my !== attempt) return;
      log('اتصلت بصديقك (اتصال مباشر)');
      updateDrawStatus();
    });
    conn.on('data', onHostMessage);
    conn.on('error', (e) => log('خطأ في الاتصال المباشر: ' + (e.message || e), 'warn'));
    conn.on('close', () => {
      if (drawConn !== conn) return;
      drawConn = null;
      if (relayReady()) {
        log('انقفل الاتصال المباشر، أكمل عن طريق السيرفر الوسيط', 'warn');
        updateDrawStatus();
      } else {
        log('انقطع الاتصال بصديقك', 'warn');
        setStatus('drawDot', 'drawStatus', 'err', 'انقطع الاتصال');
        $('joinBtn').disabled = false;
      }
    });
  });
  peer.on('error', (err) => {
    if (drawPeer !== peer) return;
    log(peerErrorText(err) + ` [${err.type}]`, 'warn');
  });
  peer.on('disconnected', () => {
    if (peer.destroyed || drawPeer !== peer) return;
    log('انقطع الاتصال بسيرفر الربط المباشر، يعيد المحاولة', 'warn');
    peer.reconnect();
  });
}

async function startRelay(code, my) {
  let relay;
  try {
    relay = await openRelay({
      code,
      role: 'drawer',
      log,
      onMessage: (m, from) => {
        if (m.t !== 'hello' || m.to !== relay.id) return;
        const first = !relayHostId;
        relayHostId = from;
        if (first) {
          log('اتصلت بصديقك (عن طريق السيرفر الوسيط ' + relay.broker + ')');
          updateDrawStatus();
        }
        onHostMessage(m);
      },
      onClose: () => {
        if (drawRelay !== relay) return;
        drawRelay = null;
        relayHostId = null;
        log('انقطع السيرفر الوسيط', 'warn');
        if (!p2pOpen()) {
          setStatus('drawDot', 'drawStatus', 'err', 'انقطع الاتصال، اضغط «إعادة الاتصال»');
          $('joinBtn').disabled = false;
        }
      },
    });
  } catch (e) {
    if (my === attempt) log('ما قدرت أتصل بأي سيرفر وسيط: ' + e.message, 'error');
    return;
  }
  if (my !== attempt) { relay.close(); return; }
  drawRelay = relay;
  log('السيرفر الوسيط جاهز (' + relay.broker + ')، أطلب صديقك…');
  // نكرر الطلب لين يرد صديقك (يمكن يفتح البرنامج بعدنا بشوي)
  relay.send({ t: 'join' });
  const joinTimer = setInterval(() => {
    if (relayHostId || my !== attempt) { clearInterval(joinTimer); return; }
    relay.send({ t: 'join' });
  }, 2000);
  const hbTimer = setInterval(() => {
    if (my !== attempt) { clearInterval(hbTimer); return; }
    if (relayHostId) relay.send({ t: 'hb' });
  }, HEARTBEAT_MS);
  timers.push(joinTimer, hbTimer);
}

function onHostMessage(m) {
  if (m && m.t === 'hello' && Number.isFinite(m.w) && Number.isFinite(m.h)) {
    log(`شاشة صديقك ${m.w}×${m.h}`);
    window.api.send('to-overlay', { t: 'hello', w: m.w, h: m.h });
  }
}

// اللي ترسمه في الطبقة يوصل هنا وينرسل لصديقك
window.api.on('msg', (m) => {
  const ok = sendToHost(m);
  if (m && m.t === 'b') {
    sent++;
    log(`رسمت (${TOOL_NAMES[m.tool] || m.tool}) - المجموع ${sent}` + (ok ? '' : ' - ما انرسل لأنك غير متصل'), ok ? 'info' : 'warn');
  }
});

window.api.on('mode', (mode) => {
  drawMode = mode;
  $('startDraw').textContent = mode === 'idle' ? 'ابدأ الرسم' : 'إيقاف الرسم';
});

$('joinBtn').onclick = join;
$('codeIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
$('startDraw').onclick = () => window.api.send('set-mode', drawMode === 'idle' ? 'draw' : 'idle');
$('drawClear').onclick = () => window.api.send('clear');
window.addEventListener('beforeunload', () => { if (drawRelay) teardownDrawer(); });

$('pickHost').onclick = startHost;
$('pickDrawer').onclick = startDrawer;

// ===================== السجل =====================
const logList = $('logList');
const logLines = [];

function addLog(e) {
  logLines.push(e);
  if (logLines.length > 500) { logLines.shift(); logList.firstChild?.remove(); }
  const atBottom = logList.scrollTop + logList.clientHeight >= logList.scrollHeight - 4;
  const row = document.createElement('div');
  row.className = e.level;
  const t = document.createElement('time');
  t.textContent = new Date(e.ts).toLocaleTimeString('en-GB');
  row.append(t, document.createTextNode(e.msg));
  logList.appendChild(row);
  if (atBottom) logList.scrollTop = logList.scrollHeight;
  const errors = logLines.filter((l) => l.level === 'error').length;
  $('logCount').textContent = `(${logLines.length}${errors ? '، أخطاء: ' + errors : ''})`;
}

window.api.logs().then((all) => all.forEach(addLog));
window.api.on('log', addLog);
$('logCopy').onclick = () => {
  navigator.clipboard.writeText(logLines.map((l) => `${l.ts} [${l.level}] ${l.msg}`).join('\n'));
  $('logCopy').textContent = 'تم النسخ';
  setTimeout(() => { $('logCopy').textContent = 'نسخ السجل'; }, 1500);
};
$('logOpen').onclick = () => window.api.send('logs-open');
window.api.info().then((i) => { $('ver').textContent = 'v' + i.version; });
window.addEventListener('error', (e) => log('خطأ في نافذة التحكم: ' + e.message, 'error'));
