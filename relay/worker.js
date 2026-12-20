// PycoBlocks Wi-Fi 中継（試作）
// ロボット（Pico W）と PycoBlocks の画面を「つなぎ番号」で組にし、文字をそのまま受け渡す。
//   ロボット： wss://<host>/robot/<番号>?k=<合いかぎ>
//   画面　　： wss://<host>/editor/<番号>
// 中身はロボットの対話モード（REPL）の文字そのもの。中継は読まない・残さない。
// 合いかぎは、その番号に最初につないだロボットのものを覚え、ちがうロボットは入れない。
//
// 近くのロボット： GET /near
//   同じ家（同じインターネットの出口＝同じ IP。IPv6 は前半 64 ビット）からつないでいるロボットの番号を返す。
//   これで、家の Wi-Fi につないだ iPad は番号を打たずにロボットを見つけられる。
const CODE_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/near') return near(req, env);
    const m = url.pathname.match(/^\/(robot|editor)\/([0-9A-Za-z]{8})$/);
    if (!m) return new Response('PycoBlocks Wi-Fi relay', { status: 200 });
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
    const code = m[2].toUpperCase();
    if (!CODE_RE.test(code)) return new Response('bad code', { status: 400 });
    const id = env.ROOM.idFromName(code);
    const res = await env.ROOM.get(id).fetch(req);
    if (m[1] === 'robot' && res.status === 101) {
      // この家のロボットとして覚える（名前は表示用。子どもがつけた名前＝日本語も可。記号と制御文字は落とす）
      const name = Array.from((url.searchParams.get('n') || '').replace(/[\u0000-\u001f\u007f<>&"'`\\]/g, '').trim()).slice(0, 12).join('');
      try { await nearStub(req, env).fetch('https://near/add', { method: 'POST', body: JSON.stringify({ code, name }) }); } catch (_) {}
    }
    return res;
  },
};

// 同じ家かどうかの目印：IPv4 はそのまま、IPv6 は前半 64 ビット（家ごとに配られる部分）
function homeKey(ip) {
  ip = String(ip || '');
  if (ip.indexOf(':') < 0) return 'v4:' + ip;
  const [a, b] = ip.split('::');
  const head = a ? a.split(':') : [];
  const tail = b !== undefined && b ? b.split(':') : [];
  const full = b === undefined ? head : head.concat(Array(8 - head.length - tail.length).fill('0'), tail);
  return 'v6:' + full.slice(0, 4).map(x => parseInt(x || '0', 16).toString(16)).join(':');
}
function nearStub(req, env) {
  return env.NEAR.get(env.NEAR.idFromName(homeKey(req.headers.get('CF-Connecting-IP'))));
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };

async function near(req, env) {
  const list = await (await nearStub(req, env).fetch('https://near/list')).json();
  // いまつながっているロボットだけ返す
  const out = [];
  for (const r of list.slice(0, 10)) {
    const st = await (await env.ROOM.get(env.ROOM.idFromName(r.code)).fetch('https://room/status')).json();
    if (st.on) out.push(Object.assign({}, r, { lock: st.lock }));
  }
  return new Response(JSON.stringify({ robots: out }), { headers: Object.assign({ 'Content-Type': 'application/json' }, CORS) });
}

// 家ごとの「最近つないだロボット」（番号・名前・時刻。新しい順に 20 台まで、7 日で忘れる）
export class Near {
  constructor(state) { this.state = state; }
  async fetch(req) {
    const url = new URL(req.url);
    let list = (await this.state.storage.get('list')) || [];
    const now = Date.now();
    list = list.filter(r => now - r.t < 7 * 864e5);
    if (url.pathname === '/add') {
      const { code, name } = await req.json();
      list = [{ code, name, t: now }].concat(list.filter(r => r.code !== code)).slice(0, 20);
      await this.state.storage.put('list', list);
      return new Response('ok');
    }
    return new Response(JSON.stringify(list.map(r => ({ code: r.code, name: r.name }))));
  }
}

export class Room {
  constructor(state) {
    this.state = state;
    // 30 秒ごとの「生きてるよ」（文字 p）はサーバーが自動で返す（DO を起こさない）
    this.state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('p', 'p'));
  }

  peers(tag) { return this.state.getWebSockets(tag); }

  notifyEditors() {
    const on = this.peers('robot').length > 0;
    for (const ws of this.peers('editor')) { try { ws.send(JSON.stringify({ t: 'robot', on })); } catch (_) {} }
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/status') {
      return new Response(JSON.stringify({ on: this.peers('robot').length > 0, lock: !!(await this.state.storage.get('a')) }));
    }
    const role = url.pathname.split('/')[1];
    if (role === 'robot') {
      const k = url.searchParams.get('k') || '';
      if (k.length < 16) return new Response('no key', { status: 403 });
      const saved = await this.state.storage.get('k');
      if (saved && saved !== k) return new Response('wrong key', { status: 403 });
      if (!saved) await this.state.storage.put('k', k);
      // あいことばの指紋（ロボットが決める。空ならあいことばなし）
      const a = (url.searchParams.get('a') || '').toLowerCase();
      await this.state.storage.put('a', /^[0-9a-f]{64}$/.test(a) ? a : '');
    } else {
      // あいことばがあるロボットには、同じ指紋を持ってきた画面だけ入れる。
      // まちがえた画面は、いまつないでいる画面を追い出さずに断る
      const want = (await this.state.storage.get('a')) || '';
      const got = (url.searchParams.get('a') || '').toLowerCase();
      if (want && got !== want) {
        const p = new WebSocketPair();
        p[1].accept();
        p[1].send(JSON.stringify({ t: 'auth', ok: false, had: !!got }));
        p[1].close(4001, 'aikotoba');
        return new Response(null, { status: 101, webSocket: p[0] });
      }
    }
    const pair = new WebSocketPair();
    // 同じ役は1つだけ（あとから来た方を残す）。画面を2つ開いて文字が混ざるのを防ぐ
    for (const old of this.peers(role)) { try { old.close(4000, 'replaced'); } catch (_) {} }
    this.state.acceptWebSocket(pair[1], [role]);
    if (role === 'editor') {
      pair[1].send(JSON.stringify({ t: 'robot', on: this.peers('robot').length > 0 }));
    } else {
      this.notifyEditors();
    }
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  webSocketMessage(ws, msg) {
    if (typeof msg === 'string') return;               // 文字の枠は合図だけ（中身は送らない）
    const role = this.state.getTags(ws)[0];
    const to = role === 'robot' ? 'editor' : 'robot';
    for (const peer of this.peers(to)) { try { peer.send(msg); } catch (_) {} }
  }

  webSocketClose(ws) {
    if (this.state.getTags(ws)[0] === 'robot') this.notifyEditors();
  }
  webSocketError(ws) { this.webSocketClose(ws); }
}
