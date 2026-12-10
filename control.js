// نافذة التحكم: الاتصال بين الجهازين عن طريق PeerJS (WebRTC مباشر بين الجهازين)
const PREFIX = 'smsm-share-k7q2-';
const PeerCtor = window.Peer || (window.peerjs && window.peerjs.Peer);
const $ = (id) => document.getElementById(id);

function setStatus(dotId, textId, state, text) {
  $(dotId).className = 'dot ' + state;
  $(textId).textContent = text;
}

async function fillDisplays(selectId) {
  const list = await window.api.displays();
  const sel = $(selectId);
  sel.innerHTML = '';
  for (const d of list) {
    const o = document.createElement('option');
    o.value = d.id;
    o.textContent = d.label;
    if (d.primary) o.selected = true;
    sel.appendChild(o);
  }
  sel.onchange = () => window.api.send('set-display', Number(sel.value));
}

function show(id) {
  for (const s of ['pick', 'host', 'drawer']) $(s).classList.toggle('hidden', s !== id);
}

// ===================== صاحب الشاشة =====================
let hostPeer = null;
let hostConn = null;

function startHost() {
  show('host');
  fillDisplays('hostDisplay');
  window.api.send('start-role', 'host');
  openHostPeer();
}

function openHostPeer() {
  const code = window.__testCode || String(Math.floor(100000 + Math.random() * 900000));
  hostPeer = new PeerCtor(PREFIX + code);
  setStatus('hostDot', 'hostStatus', 'wait', 'جاري التجهيز…');

  hostPeer.on('open', () => {
    $('hostCode').textContent = code;
    setStatus('hostDot', 'hostStatus', 'wait', 'بانتظار صديقك…');
  });

  hostPeer.on('connection', (conn) => {
    // رسام واحد فقط في نفس الوقت
    if (hostConn && hostConn.open) {
      conn.on('open', () => conn.close());
      return;
    }
    hostConn = conn;
    conn.on('open', () => setStatus('hostDot', 'hostStatus', 'ok', 'صديقك متصل ويقدر يرسم'));
    conn.on('data', (m) => {
      if (m && typeof m === 'object' && typeof m.t === 'string') window.api.send('to-overlay', m);
    });
    conn.on('close', () => {
      if (hostConn === conn) hostConn = null;
      window.api.send('to-overlay', { t: 'clear' });
      setStatus('hostDot', 'hostStatus', 'wait', 'صديقك قطع الاتصال، بانتظاره…');
    });
  });

  hostPeer.on('disconnected', () => { if (!hostPeer.destroyed) hostPeer.reconnect(); });

  hostPeer.on('error', (err) => {
    if (err.type === 'unavailable-id') {
      hostPeer.destroy();
      openHostPeer(); // الرمز مأخوذ، نجرب رمز ثاني
    } else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') {
      setStatus('hostDot', 'hostStatus', 'err', 'ما فيه اتصال بالإنترنت، يعيد المحاولة…');
    } else {
      setStatus('hostDot', 'hostStatus', 'err', 'خطأ: ' + err.type);
    }
  });
}

$('hostClear').onclick = () => window.api.send('clear');
$('hostToggle').onclick = () => window.api.send('toggle-overlay');
window.api.on('overlay-hidden', (hidden) => {
  $('hostToggle').textContent = hidden ? 'إظهار الرسم' : 'إخفاء الرسم';
});

// ===================== الرسام =====================
let drawPeer = null;
let drawConn = null;

function startDrawer() {
  show('drawer');
  fillDisplays('drawDisplay');
  window.api.send('start-role', 'drawer');
  $('codeIn').focus();
}

function join() {
  const code = $('codeIn').value.replace(/\D/g, '');
  if (code.length !== 6) {
    setStatus('drawDot', 'drawStatus', 'err', 'الرمز لازم يكون 6 أرقام');
    return;
  }
  if (drawConn) drawConn.close();
  if (drawPeer) drawPeer.destroy();
  $('joinBtn').disabled = true;
  setStatus('drawDot', 'drawStatus', 'wait', 'جاري الاتصال…');

  drawPeer = new PeerCtor();
  drawPeer.on('open', () => {
    const conn = drawPeer.connect(PREFIX + code, { reliable: true });
    drawConn = conn;
    conn.on('open', () => {
      $('joinBtn').disabled = false;
      $('joinBtn').textContent = 'إعادة الاتصال';
      setStatus('drawDot', 'drawStatus', 'ok', 'متصل بصديقك، ابدأ الرسم');
    });
    conn.on('close', () => {
      if (drawConn !== conn) return;
      drawConn = null;
      setStatus('drawDot', 'drawStatus', 'err', 'انقطع الاتصال');
    });
  });
  drawPeer.on('error', (err) => {
    $('joinBtn').disabled = false;
    if (err.type === 'peer-unavailable') {
      setStatus('drawDot', 'drawStatus', 'err', 'الرمز غلط أو صديقك مو فاتح البرنامج');
    } else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') {
      setStatus('drawDot', 'drawStatus', 'err', 'ما فيه اتصال بالإنترنت');
    } else {
      setStatus('drawDot', 'drawStatus', 'err', 'خطأ: ' + err.type);
    }
  });
  drawPeer.on('disconnected', () => { if (!drawPeer.destroyed) drawPeer.reconnect(); });
}

// اللي ترسمه في الطبقة يوصل هنا وينرسل لصديقك
window.api.on('msg', (m) => {
  if (drawConn && drawConn.open) drawConn.send(m);
});

window.api.on('mode', (mode) => {
  $('startDraw').textContent = mode === 'idle' ? 'ابدأ الرسم' : 'إيقاف الرسم';
});

$('joinBtn').onclick = join;
$('codeIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
$('startDraw').onclick = () => window.api.send('set-mode', $('startDraw').textContent === 'ابدأ الرسم' ? 'draw' : 'idle');
$('pickRegion').onclick = () => window.api.send('set-mode', 'select');
$('drawClear').onclick = () => window.api.send('clear');

$('pickHost').onclick = startHost;
$('pickDrawer').onclick = startDrawer;
