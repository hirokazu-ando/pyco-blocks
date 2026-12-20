// PycoBlocks — Wi-Fi でロボット（Pico W）につなぐ（試作）
//
// iPhone・iPad のブラウザは USB でマイコンとやりとりできない（Web Serial が無い）。
// そこで、ロボットと画面の両方がインターネットの中継（relay/worker.js）につなぎ、
// 「つなぎ番号」で組になって、対話モード（REPL）の文字をそのまま受け渡す。
//
// serial.js は Web Serial の port（readable / writable / close）だけを使って Raw REPL を話す。
// ここでは WebSocket を同じ形の port に見せかけるので、serial.js の実行・停止・書き込みは
// USB のときと同じ手順のまま動く。
const PycoWifi = (() => {
  // 中継の場所。?relay=ws://127.0.0.1:8787 で手元の試験用に切り替えられる
  const DEFAULT_RELAY = 'wss://pyco-relay.h-ando-taich.workers.dev';
  function relayBase() {
    try {
      const q = new URLSearchParams(location.search).get('relay');
      if (q && /^wss?:\/\/[^\s]+$/.test(q)) return q.replace(/\/$/, '');
    } catch (_) {}
    return DEFAULT_RELAY;
  }

  // つなぎ番号：見まちがえやすい 0 O 1 I L を使わない 8 文字。「ABCD-EFGH」や小文字でも受ける
  function normalizeCode(s) {
    return String(s || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  }
  function isValidCode(c) { return /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/.test(c); }

  // WebSocket を Web Serial の port と同じ形にする。
  // Web Serial の port.readable は、前の読み手が cancel() すると新しいストリームに替わる。
  // serial.js はこれを前提に、実行のたびに getReader() → cancel() を繰り返すので、ここでも同じにする。
  // 読み手がいない間に届いた文字は、次の読み手に渡す（落とさない）。
  function makePort(ws, onRobot) {
    const pending = [];
    let ctrl = null, stream = null, closed = false;

    function newStream() {
      stream = new ReadableStream({
        start(c) { ctrl = c; while (pending.length) c.enqueue(pending.shift()); if (closed) c.close(); },
        cancel() { ctrl = null; stream = null; },
      });
      return stream;
    }

    ws.addEventListener('message', e => {
      if (typeof e.data === 'string') {
        try { const m = JSON.parse(e.data); if (m && m.t === 'robot') onRobot(!!m.on); } catch (_) {}
        return;
      }
      const chunk = new Uint8Array(e.data);
      if (ctrl) { try { ctrl.enqueue(chunk); return; } catch (_) { ctrl = null; } }
      pending.push(chunk);
    });
    ws.addEventListener('close', () => {
      closed = true;
      if (ctrl) { try { ctrl.close(); } catch (_) {} ctrl = null; }
    });

    const writable = new WritableStream({
      write(chunk) {
        if (ws.readyState !== WebSocket.OPEN) throw new Error('Wi-Fi の接続が切れました');
        ws.send(chunk);
      },
    });

    // 30 秒ごとに「生きてるよ」を送る（何もしない時間が続いても中継に切られないように）
    const keep = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send('p'); }, 30000);

    return {
      get readable() { return stream || newStream(); },
      writable,
      wifi: true,
      async open() {},
      getInfo() { return {}; },
      async close() { clearInterval(keep); try { ws.close(); } catch (_) {} },
    };
  }

  // あいことば：番号とまぜた指紋（sha256）だけを中継へ送る。覚えておくのはこの端末の中だけ
  async function passHash(code, pass) {
    if (!pass) return '';
    const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code + ':' + pass));
    return Array.from(new Uint8Array(d)).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  let passes = {};
  try { passes = JSON.parse(localStorage.getItem('pyco-wifi-pass') || '{}') || {}; } catch (_) {}
  function savedPass(code) { return passes[normalizeCode(code)] || ''; }
  function rememberPass(code, pass) {
    passes[normalizeCode(code)] = pass;
    try { localStorage.setItem('pyco-wifi-pass', JSON.stringify(passes)); } catch (_) {}
  }

  // 中継につなぎ、ロボットがいることを確かめてから port を返す。
  // あいことばがちがう（または要る）ときは err.aikotoba = true で失敗する
  async function open(code, onLost, pass) {
    code = normalizeCode(code);
    if (pass === undefined) pass = savedPass(code);
    const a = isValidCode(code) ? await passHash(code, pass) : '';
    const port = await openRaw(code, onLost, a);
    if (pass) rememberPass(code, pass);
    return port;
  }

  function openRaw(code, onLost, a) {
    code = normalizeCode(code);
    if (!isValidCode(code)) {
      return Promise.reject(new Error('つなぎ番号は 8 文字です（ロボットの設定画面に出ている番号を入れてください）'));
    }
    return new Promise((resolve, reject) => {
      let ws;
      try { ws = new WebSocket(relayBase() + '/editor/' + code + (a ? '?a=' + a : '')); } catch (e) { reject(e); return; }
      ws.binaryType = 'arraybuffer';
      let settled = false, live = false, port = null;
      const fail = (msg, extra) => {
        if (settled) return;
        settled = true; clearTimeout(timer);
        try { ws.close(); } catch (_) {}
        reject(Object.assign(new Error(msg), extra || {}));
      };
      ws.addEventListener('message', e => {
        if (typeof e.data !== 'string') return;
        try {
          const m = JSON.parse(e.data);
          if (m && m.t === 'auth' && !m.ok) {
            fail(m.had ? 'あいことばがちがいます。' : 'このロボットには、あいことばがあります。', { aikotoba: true, had: m.had });
          }
        } catch (_) {}
      });
      const timer = setTimeout(() => fail('中継につながりません。インターネットにつながっているか確かめてください。'), 8000);
      port = makePort(ws, on => {
        if (settled) { if (live && !on && onLost) onLost('ロボットとの Wi-Fi 接続が切れました'); return; }
        clearTimeout(timer);
        if (!on) { fail('ロボットが見つかりません。ロボットの電源が入っていて、家の Wi-Fi につながっているか確かめてください。'); return; }
        settled = true; live = true;
        try { localStorage.setItem('pyco-wifi-code', code); } catch (_) {}
        resolve(port);
      });
      ws.addEventListener('error', () => { clearTimeout(timer); fail('中継につながりません。インターネットにつながっているか確かめてください。'); });
      ws.addEventListener('close', () => { if (live && onLost) onLost('Wi-Fi の接続が切れました'); });
    });
  }

  function lastCode() { try { return localStorage.getItem('pyco-wifi-code') || ''; } catch (_) { return ''; } }

  // ロボットの名前（ロボットの設定画面でつけたもの）。最後に見た一覧と、前につないだときの記録から引く
  let names = {};
  try { names = JSON.parse(localStorage.getItem('pyco-wifi-names') || '{}') || {}; } catch (_) {}
  function remember(list) {
    for (const r of list) if (r.name) names[r.code] = r.name;
    try { localStorage.setItem('pyco-wifi-names', JSON.stringify(names)); } catch (_) {}
  }
  function nameOf(code) { return names[normalizeCode(code)] || ''; }

  // 同じ家（同じ Wi-Fi）からつないでいるロボットの一覧 [{code, name}]。見つからなければ []
  async function near() {
    try {
      const url = relayBase().replace(/^ws/, 'http') + '/near';
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 6000);
      const res = await fetch(url, { cache: 'no-store', signal: ctl.signal });
      clearTimeout(t);
      if (!res.ok) return [];
      const list = ((await res.json()).robots || []).filter(r => isValidCode(r.code));
      remember(list);
      return list;
    } catch (_) { return []; }
  }

  function showCode(c) { return c.slice(0, 4) + '-' + c.slice(4); }

  // つなぐロボットを決める。番号を打つのは、見つからないときと、何台もあって選ぶときだけ
  //   同じ Wi-Fi に1台 → それ ／ 何台か → 前につないだロボットがいればそれ、いなければ選ぶ
  //   0 台 → 前につないだロボット ／ それも無い → 番号を入れてもらう
  // 戻り値：番号（やめたときは null）
  async function pick() {
    const list = await near();
    const last = lastCode();
    if (list.length === 1) return list[0].code;
    if (list.length > 1) {
      if (list.some(r => r.code === last)) return last;
      const lines = list.map((r, i) => (i + 1) + '）' + (r.name || 'ロボット') + (r.lock ? '（あいことば）' : '') + '  ' + showCode(r.code)).join('\n');
      const a = window.prompt('同じ Wi-Fi にロボットが ' + list.length + ' 台あります。つなぐロボットの数字を入れてください。\n' + lines, '1');
      // 例：1）たろう号  K7QM-4XTB
      if (a === null) return null;
      const n = parseInt(a, 10);
      return (n >= 1 && n <= list.length) ? list[n - 1].code : normalizeCode(a);
    }
    if (last) return last;
    const a = window.prompt('同じ Wi-Fi にロボットが見つかりません。ロボットの電源が入っているか確かめてください。\n家の外からつなぐときは、つなぎ番号（8文字）を入れてください。', '');
    return a === null ? null : a;
  }

  return { open, normalizeCode, isValidCode, lastCode, relayBase, near, pick, nameOf };
})();
