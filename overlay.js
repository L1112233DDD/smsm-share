// طبقة الرسم الشفافة. نفس الملف يشتغل عند الطرفين:
//  host   : يستقبل الرسم ويعرضه على كامل الشاشة (ما يلمس الماوس أبداً)
//  drawer : يرسم فوق إطار البث ويرسل الإحداثيات كنسب من 0 إلى 1
const params = new URLSearchParams(location.search);
const ROLE = params.get('role');
const DISPLAY = params.get('display');
const REGION_KEY = 'region-' + DISPLAY;

const HOLD_MS = 5000;   // كم يبقى الرسم ظاهر عند صاحب الشاشة
const FADE_MS = 1000;   // مدة التلاشي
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
let region = loadRegion(); // {x,y,w,h} بالبكسل داخل النافذة (للرسام فقط)

function loadRegion() {
  try {
    const r = JSON.parse(localStorage.getItem(REGION_KEY));
    if (r && r.w > 20 && r.h > 20) return r;
  } catch { /* لا شي محفوظ */ }
  return null;
}

// مساحة العرض اللي تتحول لها النسب 0..1
function space() {
  if (ROLE === 'host') return { x: 0, y: 0, w: W, h: H };
  return region || { x: 0, y: 0, w: W, h: H };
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

  if (ROLE === 'drawer') drawRegionUi();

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

// ---------- الرسام ----------
let mode = 'idle';
let tool = 'pen';
let color = '#ff3b3b';
let cur = null;      // الخط اللي ترسمه الحين
let sel = null;      // مستطيل التحديد
let seq = 0;

function send(m) {
  apply(m);                    // اعرضه محلياً
  window.api.send('to-peer', m); // وأرسله لصديقك
}

function drawRegionUi() {
  if (mode === 'select') {
    ctx.fillStyle = 'rgba(0,0,0,.35)';
    ctx.fillRect(0, 0, W, H);
    if (sel) {
      const r = normRect(sel);
      ctx.clearRect(r.x, r.y, r.w, r.h);
      ctx.strokeStyle = '#5b8cff';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      ctx.setLineDash([]);
    }
  } else if (mode === 'draw' && region) {
    ctx.strokeStyle = 'rgba(91,140,255,.8)';
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 8]);
    ctx.strokeRect(region.x, region.y, region.w, region.h);
    ctx.setLineDash([]);
  }
}

function normRect(r) {
  return { x: Math.min(r.x0, r.x1), y: Math.min(r.y0, r.y1), w: Math.abs(r.x1 - r.x0), h: Math.abs(r.y1 - r.y0) };
}

function toNorm(ex, ey) {
  const r = region;
  return {
    x: Math.round(Math.min(1, Math.max(0, (ex - r.x) / r.w)) * 10000) / 10000,
    y: Math.round(Math.min(1, Math.max(0, (ey - r.y) / r.h)) * 10000) / 10000,
  };
}
const inRegion = (ex, ey) => region && ex >= region.x && ex <= region.x + region.w && ey >= region.y && ey <= region.y + region.h;

function setMode(m) {
  mode = m;
  if (mode === 'draw' && !region) mode = 'select';
  document.body.className = mode;
  sel = null;
  if (cur) { send({ t: 'e', id: cur.id }); cur = null; }
  placeBar();
}

function placeBar() {
  const bar = document.getElementById('bar');
  bar.classList.toggle('bottom', !!region && region.y < 70);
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
    if (e.button !== 0) return;
    if (mode === 'select') {
      sel = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY };
    } else if (mode === 'draw' && inRegion(e.clientX, e.clientY)) {
      const p = toNorm(e.clientX, e.clientY);
      const id = Date.now().toString(36) + '-' + (seq++);
      cur = { id, lx: e.clientX, ly: e.clientY };
      send({ t: 'b', id, tool, c: color, x: p.x, y: p.y });
      if (tool === 'ping') cur = null;
    }
  });

  window.addEventListener('mousemove', (e) => {
    if (mode === 'select' && sel) {
      sel.x1 = e.clientX; sel.y1 = e.clientY;
    } else if (mode === 'draw' && cur) {
      if (Math.hypot(e.clientX - cur.lx, e.clientY - cur.ly) < 2) return;
      cur.lx = e.clientX; cur.ly = e.clientY;
      const p = toNorm(e.clientX, e.clientY);
      send({ t: 'p', id: cur.id, x: p.x, y: p.y });
    }
  });

  window.addEventListener('mouseup', () => {
    if (mode === 'select' && sel) {
      const r = normRect(sel);
      sel = null;
      if (r.w > 40 && r.h > 40) {
        region = r;
        localStorage.setItem(REGION_KEY, JSON.stringify(r));
        window.api.send('set-mode', 'draw');
      }
    } else if (cur) {
      send({ t: 'e', id: cur.id });
      cur = null;
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') window.api.send('set-mode', 'idle');
    if (mode !== 'draw') return;
    const k = e.key.toLowerCase();
    if (k === '1') setTool('pen');
    else if (k === '2') setTool('arrow');
    else if (k === '3') setTool('circle');
    else if (k === '4') setTool('ping');
    else if (k === 'c' || e.code === 'KeyC') window.api.send('clear');
  });

  document.querySelectorAll('#bar [data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
  document.querySelectorAll('#bar [data-color]').forEach((b) => b.addEventListener('click', () => setColor(b.dataset.color)));
  document.getElementById('bClear').onclick = () => window.api.send('clear');
  document.getElementById('bRegion').onclick = () => window.api.send('set-mode', 'select');
  document.getElementById('bStop').onclick = () => window.api.send('set-mode', 'idle');
} else {
  document.getElementById('bar').remove();
  document.getElementById('hint').remove();
}

requestAnimationFrame(frame);
