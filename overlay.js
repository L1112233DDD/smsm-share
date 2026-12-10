// طبقة الرسم الشفافة. نفس الملف يشتغل عند الطرفين:
//  host   : يستقبل الرسم ويعرضه على كامل الشاشة (ما يلمس الماوس أبداً)
//  drawer : يرسم بالماوس فوق البث المفتوح بملء الشاشة، ويرسل الإحداثيات كنسب من 0 إلى 1
const ROLE = new URLSearchParams(location.search).get('role');

const HOLD_MS = 5000;      // كم يبقى الرسم ظاهر عند صاحب الشاشة
const FADE_MS = 1000;      // مدة التلاشي
const PING_MS = 2200;
const LOCAL_HOLD_MS = 350; // عند الرسام: يختفي رسمه المحلي بسرعة لأن النسخة الحقيقية تطلع في البث

const cv = document.getElementById('cv');
const ctx = cv.getContext('2d');
let W = 0, H = 0;

function resize() {
  const dpr = window.devicePixelRatio || 1;
  W = window.innerWidth; H = window.innerHeight;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);
resize();

const strokes = new Map(); // id -> { tool, c, pts:[[x,y]], done, end, start }

// ---------- الإحداثيات ----------
// نسبة عرض شاشة صديقك إلى ارتفاعها (توصل أول ما تتصل). البث بملء الشاشة يتوسط
// شاشتك بنفس النسبة، فنحسب مكان الصورة بالضبط ونتجاهل الحواف السوداء.
let hostAspect = null;

function space() {
  if (ROLE === 'host' || !hostAspect) return { x: 0, y: 0, w: W, h: H };
  const mine = W / H;
  if (Math.abs(mine - hostAspect) < 0.01) return { x: 0, y: 0, w: W, h: H };
  if (hostAspect > mine) {            // حواف سوداء فوق وتحت
    const h = W / hostAspect;
    return { x: 0, y: (H - h) / 2, w: W, h };
  }
  const w = H * hostAspect;           // حواف سوداء يمين ويسار
  return { x: (W - w) / 2, y: 0, w, h: H };
}
const toPx = (p, s) => [s.x + p[0] * s.w, s.y + p[1] * s.h];

// ---------- الرسم ----------
function drawStroke(s, alpha, sp) {
  const lw = Math.max(3, sp.w * 0.0035);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = s.c;
  ctx.fillStyle = s.c;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = 'rgba(0,0,0,.55)';
  ctx.shadowBlur = 4;

  const pts = s.pts.map((p) => toPx(p, sp));
  const a = pts[0], b = pts[pts.length - 1];

  if (s.tool === 'pen') {
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    if (pts.length === 1) ctx.lineTo(a[0] + 0.1, a[1]);
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
    }
    if (pts.length > 1) ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  } else if (s.tool === 'arrow') {
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const head = Math.min(lw * 5.5, len * 0.6);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0] - Math.cos(ang) * head * 0.6, b[1] - Math.sin(ang) * head * 0.6);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(b[0], b[1]);
    ctx.lineTo(b[0] - head * Math.cos(ang - 0.45), b[1] - head * Math.sin(ang - 0.45));
    ctx.lineTo(b[0] - head * Math.cos(ang + 0.45), b[1] - head * Math.sin(ang + 0.45));
    ctx.closePath();
    ctx.fill();
  } else if (s.tool === 'circle') {
    const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2;
    const rx = Math.abs(b[0] - a[0]) / 2, ry = Math.abs(b[1] - a[1]) / 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.max(rx, 1), Math.max(ry, 1), 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (s.tool === 'ping') {
    const t = (performance.now() - s.start) / PING_MS;
    const base = Math.max(14, sp.w * 0.012);
    for (let k = 0; k < 2; k++) {
      const ph = (t * 2 + k * 0.5) % 1;
      ctx.globalAlpha = alpha * (1 - ph);
      ctx.lineWidth = lw * 0.8;
      ctx.beginPath();
      ctx.arc(a[0], a[1], base * (0.6 + ph * 2.2), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(a[0], a[1], base * 0.45, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function frame() {
  ctx.clearRect(0, 0, W, H);
  const now = performance.now();
  const sp = space();
  const hold = ROLE === 'host' ? HOLD_MS : LOCAL_HOLD_MS;
  const fade = ROLE === 'host' ? FADE_MS : 250;

  if (ROLE === 'drawer' && mode === 'draw') drawAreaHint(sp);

  for (const [id, s] of strokes) {
    let alpha = 1;
    if (s.tool === 'ping') {
      const age = now - s.start;
      if (age > PING_MS) { strokes.delete(id); continue; }
      alpha = age > PING_MS - 400 ? (PING_MS - age) / 400 : 1;
    } else if (s.done) {
      const age = now - s.end;
      if (age > hold + fade) { strokes.delete(id); continue; }
      if (age > hold) alpha = 1 - (age - hold) / fade;
    }
    drawStroke(s, alpha, sp);
  }
  requestAnimationFrame(frame);
}

// ---------- استقبال الرسائل ----------
const num = (v) => (typeof v === 'number' && isFinite(v) ? Math.min(1, Math.max(0, v)) : null);
const COLOR_RE = /^#[0-9a-f]{6}$/i;
const TOOLS = ['pen', 'arrow', 'circle', 'ping'];

function apply(m) {
  if (!m || typeof m !== 'object') return;
  if (m.t === 'clear') { strokes.clear(); return; }
  if (m.t === 'hello') {
    if (m.w > 0 && m.h > 0) hostAspect = m.w / m.h;
    return;
  }
  const x = num(m.x), y = num(m.y);
  if (m.t === 'b') {
    if (x === null || y === null || !TOOLS.includes(m.tool) || !COLOR_RE.test(m.c)) return;
    if (strokes.size > 400) return; // حماية من الإغراق
    strokes.set(String(m.id), { tool: m.tool, c: m.c, pts: [[x, y]], done: m.tool === 'ping', start: performance.now(), end: performance.now() });
  } else if (m.t === 'p') {
    const s = strokes.get(String(m.id));
    if (!s || s.done || x === null || y === null || s.pts.length > 5000) return;
    if (s.tool === 'pen') s.pts.push([x, y]);
    else s.pts[1] = [x, y];
  } else if (m.t === 'e') {
    const s = strokes.get(String(m.id));
    if (s && !s.done) { s.done = true; s.end = performance.now(); }
  }
}

window.api.on('msg', apply);
window.addEventListener('error', (e) => window.api.log('error', 'خطأ في طبقة الرسم: ' + e.message));

// ---------- الرسام ----------
let mode = 'idle';
let tool = 'pen';
let color = '#ff3b3b';
let cur = null;      // الخط اللي ترسمه الحين
let seq = 0;

function send(m) {
  apply(m);                      // اعرضه محلياً
  window.api.send('to-peer', m); // وأرسله لصديقك
}

// إطار خفيف يوضح مكان صورة البث لما تكون فيه حواف سوداء
function drawAreaHint(sp) {
  if (sp.w === W && sp.h === H) return;
  ctx.save();
  ctx.strokeStyle = 'rgba(91,140,255,.6)';
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 8]);
  ctx.strokeRect(sp.x + 1, sp.y + 1, sp.w - 2, sp.h - 2);
  ctx.restore();
}

function toNorm(ex, ey) {
  const r = space();
  return {
    x: Math.round(Math.min(1, Math.max(0, (ex - r.x) / r.w)) * 10000) / 10000,
    y: Math.round(Math.min(1, Math.max(0, (ey - r.y) / r.h)) * 10000) / 10000,
  };
}
function inArea(ex, ey) {
  const r = space();
  return ex >= r.x && ex <= r.x + r.w && ey >= r.y && ey <= r.y + r.h;
}

function setMode(m) {
  if (cur) { send({ t: 'e', id: cur.id }); cur = null; }
  mode = m === 'draw' ? 'draw' : 'idle';
  document.body.className = mode;
}

function setTool(t) {
  tool = t;
  document.querySelectorAll('#bar [data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
}
function setColor(c) {
  color = c;
  document.querySelectorAll('#bar [data-color]').forEach((b) => b.classList.toggle('on', b.dataset.color === c));
}

if (ROLE === 'drawer') {
  window.api.on('mode', setMode);

  cv.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || mode !== 'draw' || !inArea(e.clientX, e.clientY)) return;
    const p = toNorm(e.clientX, e.clientY);
    const id = Date.now().toString(36) + '-' + (seq++);
    cur = { id, lx: e.clientX, ly: e.clientY };
    send({ t: 'b', id, tool, c: color, x: p.x, y: p.y });
    if (tool === 'ping') cur = null;
  });

  window.addEventListener('mousemove', (e) => {
    if (mode !== 'draw' || !cur) return;
    if (Math.hypot(e.clientX - cur.lx, e.clientY - cur.ly) < 2) return;
    cur.lx = e.clientX; cur.ly = e.clientY;
    const p = toNorm(e.clientX, e.clientY);
    send({ t: 'p', id: cur.id, x: p.x, y: p.y });
  });

  window.addEventListener('mouseup', () => {
    if (cur) { send({ t: 'e', id: cur.id }); cur = null; }
  });

  // كليك يمين = إيقاف الرسم ورجوع الماوس لديسكورد
  window.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    window.api.send('set-mode', 'idle');
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') window.api.send('set-mode', 'idle');
    if (mode !== 'draw') return;
    if (e.key === '1') setTool('pen');
    else if (e.key === '2') setTool('arrow');
    else if (e.key === '3') setTool('circle');
    else if (e.key === '4') setTool('ping');
    else if (e.code === 'KeyC') window.api.send('clear');
  });

  document.querySelectorAll('#bar [data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
  document.querySelectorAll('#bar [data-color]').forEach((b) => b.addEventListener('click', () => setColor(b.dataset.color)));
  document.getElementById('bClear').onclick = () => window.api.send('clear');
  document.getElementById('bStop').onclick = () => window.api.send('set-mode', 'idle');
} else {
  document.getElementById('bar').remove();
}

requestAnimationFrame(frame);
