// اتصال احتياطي عن طريق سيرفر وسيط (MQTT فوق WebSocket مشفّر).
// يشتغل لما الاتصال المباشر (WebRTC) ما يقدر يعبر شبكة أحد الطرفين.
// كل الرسائل مشفّرة بـ AES-GCM بمفتاح مشتق من رمز الغرفة، فالسيرفر ما يقدر يقرأ شي،
// واسم القناة نفسه مشتق من الرمز فما يكشفه.
(function (root) {
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  // batchMs: السيرفرات العامة تحدد عدد الرسائل بالثانية، فنجمع الرسائل ونرسلها دفعة وحدة
  const BROKERS = [
    { url: 'wss://broker.hivemq.com:8884/mqtt', batchMs: 40 },
    { url: 'wss://broker.emqx.io:8084/mqtt', batchMs: 100 },
    { url: 'wss://test.mosquitto.org:8081/mqtt', batchMs: 100 },
  ];

  // ---------- عميل MQTT 3.1.1 صغير (QoS 0 فقط) ----------
  function concat(...parts) {
    const len = parts.reduce((n, p) => n + p.length, 0);
    const out = new Uint8Array(len);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
  function mqttString(s) {
    const b = enc.encode(s);
    return concat([b.length >> 8, b.length & 255], b);
  }
  function packet(first, body) {
    const len = [];
    let n = body.length;
    do {
      let d = n % 128;
      n = Math.floor(n / 128);
      if (n > 0) d |= 128;
      len.push(d);
    } while (n > 0);
    return concat([first], len, body);
  }

  class MqttLite {
    constructor(url) {
      this.url = url;
      this.buf = new Uint8Array(0);
      this.nextId = 1;
      this.pendingSubs = new Map();
      this.onmessage = null;
      this.onclose = null;
      this.ready = false;
    }

    connect(clientId, timeoutMs = 8000) {
      return new Promise((resolve, reject) => {
        let settled = false;
        const fail = (msg) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try { this.ws.close(); } catch { /* مقفول */ }
          reject(new Error(msg));
        };
        const timer = setTimeout(() => fail('انتهت المهلة'), timeoutMs);
        let ws;
        try {
          ws = new WebSocket(this.url, 'mqtt');
        } catch (e) {
          fail(String(e.message || e));
          return;
        }
        this.ws = ws;
        ws.binaryType = 'arraybuffer';
        ws.onopen = () => {
          // CONNECT: اسم البروتوكول، الإصدار 4، جلسة نظيفة، keepalive 30 ثانية
          ws.send(packet(0x10, concat(mqttString('MQTT'), [4, 0x02, 0, 30], mqttString(clientId))));
        };
        ws.onerror = () => fail('تعذّر الوصول للسيرفر');
        ws.onclose = () => {
          clearInterval(this.pingTimer);
          const wasReady = this.ready;
          this.ready = false;
          if (!settled) fail('السيرفر قفل الاتصال');
          else if (wasReady && this.onclose) this.onclose();
        };
        ws.onmessage = (ev) => this.feed(new Uint8Array(ev.data), (first, body) => {
          const type = first >> 4;
          if (type === 2) { // CONNACK
            if (body[1] === 0) {
              settled = true;
              clearTimeout(timer);
              this.ready = true;
              this.pingTimer = setInterval(() => this.raw(new Uint8Array([0xc0, 0])), 20000);
              resolve();
            } else {
              fail('رفض السيرفر الاتصال (' + body[1] + ')');
            }
          } else if (type === 9) { // SUBACK
            const id = (body[0] << 8) | body[1];
            const done = this.pendingSubs.get(id);
            if (done) { this.pendingSubs.delete(id); done(body[2] !== 0x80); }
          } else if (type === 3) { // PUBLISH
            const tl = (body[0] << 8) | body[1];
            const topic = dec.decode(body.subarray(2, 2 + tl));
            let off = 2 + tl;
            if (((first >> 1) & 3) > 0) off += 2;
            if (this.onmessage) this.onmessage(topic, body.slice(off));
          }
        });
      });
    }

    // الرسالة الواحدة ممكن توصل مقطّعة أو أكثر من رسالة في نفس الإطار
    feed(chunk, cb) {
      this.buf = this.buf.length ? concat(this.buf, chunk) : chunk;
      for (;;) {
        if (this.buf.length < 2) return;
        let mult = 1, len = 0, i = 1, d;
        do {
          if (i >= this.buf.length) return;
          d = this.buf[i++];
          len += (d & 127) * mult;
          mult *= 128;
        } while (d & 128);
        if (this.buf.length < i + len) return;
        const first = this.buf[0];
        const body = this.buf.slice(i, i + len);
        this.buf = this.buf.slice(i + len);
        cb(first, body);
      }
    }

    raw(bytes) {
      if (this.ws && this.ws.readyState === 1) this.ws.send(bytes);
    }

    subscribe(topic, timeoutMs = 8000) {
      const id = this.nextId++;
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => { this.pendingSubs.delete(id); reject(new Error('ما وصل تأكيد الاشتراك')); }, timeoutMs);
        this.pendingSubs.set(id, (ok) => { clearTimeout(t); ok ? resolve() : reject(new Error('رفض السيرفر الاشتراك')); });
        this.raw(packet(0x82, concat([id >> 8, id & 255], mqttString(topic), [0])));
      });
    }

    publish(topic, payload) {
      this.raw(packet(0x30, concat(mqttString(topic), payload)));
    }

    close() {
      this.raw(new Uint8Array([0xe0, 0]));
      try { this.ws.close(); } catch { /* مقفول */ }
    }
  }

  // ---------- التشفير ----------
  const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

  async function deriveKeys(code) {
    const base = await crypto.subtle.importKey('raw', enc.encode(String(code)), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: enc.encode('smsm-share/relay/v1'), iterations: 200000, hash: 'SHA-256' },
      base,
      384,
    ));
    const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
    return { key, channel: hex(bits.slice(32, 48)) };
  }

  // ---------- القناة ----------
  // role: 'host' أو 'drawer'. onMessage(msg, fromId)
  async function openRelay({ code, role, onMessage, onClose, log = () => {}, brokers = BROKERS }) {
    const { key, channel } = await deriveKeys(code);
    const me = hex(crypto.getRandomValues(new Uint8Array(6)));
    const base = 'smsm-share/v1/' + channel;
    const inTopic = base + (role === 'host' ? '/d2h' : '/h2d');
    const outTopic = base + (role === 'host' ? '/h2d' : '/d2h');

    let lastError = null;
    for (const broker of brokers) {
      const host = new URL(broker.url).hostname;
      const client = new MqttLite(broker.url);
      try {
        log('السيرفر الوسيط: محاولة ' + host);
        await client.connect('smsm-' + me);
        await client.subscribe(inTopic);
      } catch (e) {
        lastError = e;
        log(`السيرفر الوسيط: فشل ${host} (${e.message})`, 'warn');
        client.close();
        continue;
      }

      // نحافظ على ترتيب الرسائل لأن التشفير وفكه غير متزامن
      let recvChain = Promise.resolve();
      client.onmessage = (topic, data) => {
        if (topic !== inTopic || data.length < 13) return;
        recvChain = recvChain.then(async () => {
          try {
            const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.slice(0, 12) }, key, data.slice(12));
            const env = JSON.parse(dec.decode(plain));
            if (!env || env.f === me || !Array.isArray(env.ms)) return;
            for (const m of env.ms.slice(0, 500)) {
              if (m && typeof m === 'object') onMessage(m, String(env.f));
            }
          } catch { /* رسالة مو لنا أو تالفة */ }
        });
      };
      client.onclose = () => { if (onClose) onClose(); };

      let sendChain = Promise.resolve();
      let queue = [];
      let timer = null;
      const flush = () => {
        timer = null;
        const ms = queue;
        queue = [];
        if (!ms.length) return sendChain;
        sendChain = sendChain.then(async () => {
          const iv = crypto.getRandomValues(new Uint8Array(12));
          const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify({ f: me, ms }))));
          client.publish(outTopic, concat(iv, ct));
        }).catch(() => { /* ما يوقف السلسلة */ });
        return sendChain;
      };
      return {
        broker: host,
        id: me,
        send(m) {
          queue.push(m);
          if (queue.length >= 200) { clearTimeout(timer); return flush(); }
          if (!timer) timer = setTimeout(flush, broker.batchMs);
          return sendChain;
        },
        flush() { clearTimeout(timer); return flush(); },
        get open() { return client.ready; },
        close() { client.onclose = null; client.close(); },
      };
    }
    throw lastError || new Error('ما فيه سيرفر وسيط متاح');
  }

  const api = { openRelay, BROKERS, MqttLite };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SmsmRelay = api;
})(typeof window !== 'undefined' ? window : globalThis);
