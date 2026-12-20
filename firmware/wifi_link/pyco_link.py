# PycoBlocks Wi-Fi：ロボット（Pico W）側のつなぎ役（試作）
#
# boot.py から start() を呼ぶ。
#  1. 家の Wi-Fi がまだ登録されていない（または電源を入れて 2 秒以内に BOOTSEL を押した）とき：
#     ロボットが自分で Wi-Fi「UME-SETUP-xxxx」（ROBOT の名前）を出す。iPhone・iPad でそれを選ぶと、
#     設定画面が自動で開く（ホテルの Wi-Fi と同じしくみ：どの名前を聞かれても自分の住所を答える）。
#     家の Wi-Fi を選んでパスワードを入れると、その場でつながるか確かめてから保存する。
#  2. 登録してあるとき：家の Wi-Fi につなぎ、インターネットの中継へつなぐ。
#     中継は「同じ家からつないでいる」ことで、PycoBlocks の画面にこのロボットを見せる（番号を打たなくてよい）。
#     対話モード（REPL）を中継へ流す（os.dupterm）。PycoBlocks の画面からは USB と同じに見える。
# USB の対話モードはそのまま使える（Wi-Fi は2つ目の出入り口として足すだけ）。
import network, time, json, os, machine, socket

CFG = 'pyco_wifi.json'
ROBOT = 'UME'          # 画面と Wi-Fi の名前に出すロボットの名前（TAKE に載せるときは 'TAKE'）
RELAY_HOST = 'pyco-relay.h-ando-taich.workers.dev'
RELAY_PORT = 443
RELAY_TLS = True
ALPHA = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'   # 見まちがえやすい 0 O 1 I L を使わない

_stream = None
_timer = None
_cfg = None


def _load():
    try:
        with open(CFG) as f:
            return json.load(f)
    except Exception:
        return {}


def _save(c):
    with open(CFG, 'w') as f:
        json.dump(c, f)


def _ensure_ids(c):
    if not c.get('code') or not c.get('key'):
        c['code'] = ''.join(ALPHA[b % len(ALPHA)] for b in os.urandom(8))
        c['key'] = ''.join('%02x' % b for b in os.urandom(16))
        _save(c)
    return c


def show_code(c=None):
    c = c or _load()
    code = c.get('code', '')
    return code[:4] + '-' + code[4:]


# ---------- 1. 設定ページ（ロボットが自分で Wi-Fi を出す） ----------

def _unquote(s):
    s = s.replace('+', ' ')
    out = bytearray()
    i = 0
    b = s.encode()
    while i < len(b):
        if b[i] == 37 and i + 2 < len(b):   # %
            out.append(int(b[i + 1:i + 3], 16))
            i += 3
        else:
            out.append(b[i])
            i += 1
    return out.decode()


def _quote(s):
    # 名前を中継へ送るとき用（日本語も通す）
    return ''.join(chr(b) if (48 <= b <= 57 or 65 <= b <= 90 or 97 <= b <= 122 or b in (45, 95)) else '%%%02X' % b
                   for b in s.encode())


def _pass_hash(c):
    # あいことばは中継へそのまま送らず、番号とまぜた指紋（sha256）だけ送る。なければ空
    p = c.get('pass', '')
    if not p:
        return ''
    import hashlib, binascii
    return binascii.hexlify(hashlib.sha256((c['code'] + ':' + p).encode()).digest()).decode()


def robot_name(c=None):
    c = c or _cfg or _load()
    return c.get('name') or ROBOT


def _esc(s):
    return s.replace('&', '&amp;').replace('<', '&lt;').replace('"', '&quot;')


_PAGE = """<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>{{ROBOT}} の設定</title>
<style>body{font:17px/1.7 sans-serif;margin:0;padding:24px;background:#f6f6f3;color:#161718}
h1{font-size:1.4rem;margin:0 0 12px}label{display:block;margin-top:16px;font-weight:700}
select,input{width:100%;font-size:17px;padding:10px;border:1px solid #999;border-radius:6px;box-sizing:border-box}
button{margin-top:22px;width:100%;font-size:18px;font-weight:700;padding:14px;border:0;border-radius:6px;background:#c9231c;color:#fff}
.err{background:#fde8e6;border-left:4px solid #c9231c;padding:8px 12px}.ok{font-size:3rem;line-height:1;color:#1a7f37}
.small{font-size:.85rem;color:#555}details{margin-top:28px}</style></head><body>{{BODY}}</body></html>"""


def _form(c, nets, err=''):
    opts = ''.join('<option>%s</option>' % _esc(n) for n in nets)
    if err:
        err = '<p class="err">%s</p>' % err
    return _PAGE.replace('{{BODY}}', """<h1>{{ROBOT}} を家の Wi-Fi につなぐ</h1>%s
<form method="post" action="/save">
<label>ロボットの名前</label><input name="name" value="%s" maxlength="12" autocomplete="off">
<p class="small">PycoBlocks でつなぐときに、この名前が出ます（あとから変えられます）。</p>
<label>あいことば（なくてもよい）</label><input name="pass" value="%s" maxlength="20" autocomplete="off" autocapitalize="off">
<p class="small">決めておくと、あいことばを知っている人だけがつなげます。学校など、人が多い所で使うときは決めてください。</p>
<label>家の Wi-Fi</label><select name="ssid">%s</select>
<label>パスワード</label><input name="pw" type="password" autocomplete="off">
<button>つなぐ</button>
<details><summary class="small">一覧にないとき</summary>
<label>Wi-Fi の名前</label><input name="ssid2" autocomplete="off" autocapitalize="off"></details></form>
<p class="small">2.4GHz の Wi-Fi だけにつなげます（5GHz は不可）。</p>""" % (err, _esc(robot_name(c)), _esc(c.get('pass', '')), opts)).replace('{{ROBOT}}', ROBOT)


def _done(c):
    return _PAGE.replace('{{BODY}}', """<p class="ok">✓</p><h1>「%s」が家の Wi-Fi につながりました</h1>
<p>この画面は自動で閉じ、iPhone・iPad は家の Wi-Fi に戻ります。</p>
<p>あとは PycoBlocks を開いて［Wi-Fi］を押すだけです。</p>
<p class="small">家の外の端末からつなぐときの番号：%s</p>""" % (_esc(robot_name(c)), show_code(c))).replace('{{ROBOT}}', ROBOT)


def _dns_answer(q, ip=b'\xc0\xa8\x04\x01'):
    # どの名前を聞かれても 192.168.4.1 と答える（設定画面を自動で開かせるため）
    try:
        i = 12
        while q[i]:
            i += q[i] + 1
        qend = i + 5
        return (q[:2] + b'\x81\x80' + q[4:6] + q[4:6] + b'\x00\x00\x00\x00' + q[12:qend]
                + b'\xc0\x0c\x00\x01\x00\x01\x00\x00\x00\x3c\x00\x04' + ip)
    except Exception:
        return None


def _http(cl):
    cl.settimeout(5)
    req = cl.recv(2048)
    head, _, body = req.partition(b'\r\n\r\n')
    line = head.split(b'\r\n', 1)[0].decode()
    f = None
    if line.startswith('POST /save'):
        m = [h for h in head.split(b'\r\n') if h.lower().startswith(b'content-length:')]
        need = int(m[0].split(b':')[1]) if m else len(body)
        while len(body) < need:
            more = cl.recv(1024)
            if not more:
                break
            body += more
        f = {}
        for kv in body.decode().split('&'):
            k, _, v = kv.partition('=')
            f[k] = _unquote(v)
    return f


def _send(cl, page):
    data = page.encode()
    cl.send(b'HTTP/1.0 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: %d\r\nConnection: close\r\n\r\n' % len(data))
    mv = memoryview(data)
    while mv:
        n = cl.send(mv)
        mv = mv[n:]


def setup_mode(c, minutes=10):
    """ロボットが自分の Wi-Fi を出して設定画面を出す。つながったら保存して再起動。時間切れなら戻る。"""
    import select
    sta = network.WLAN(network.STA_IF)
    sta.active(True)
    nets = []
    try:
        seen = set()
        for n in sorted(sta.scan(), key=lambda x: -x[3]):
            name = n[0].decode('utf-8', 'ignore')
            if name and name not in seen:
                seen.add(name)
                nets.append(name)
    except Exception:
        pass
    ap = network.WLAN(network.AP_IF)
    ap.config(essid=ROBOT + '-SETUP-' + c['code'][:4], security=0)
    ap.active(True)
    print('[pyco] 設定モード：iPhone・iPad で Wi-Fi「%s-SETUP-%s」を選ぶと設定画面が開く' % (ROBOT, c['code'][:4]))
    srv = socket.socket()
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(('0.0.0.0', 80))
    srv.listen(4)
    dns = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    dns.bind(('0.0.0.0', 53))
    pl = select.poll()
    pl.register(srv, select.POLLIN)
    pl.register(dns, select.POLLIN)
    led = machine.Pin('LED', machine.Pin.OUT)
    end = time.ticks_add(time.ticks_ms(), minutes * 60000)
    joined = False
    try:
        while not joined and time.ticks_diff(end, time.ticks_ms()) > 0:
            led.toggle()
            for obj, ev in pl.poll(500):
                if obj is dns:
                    try:
                        q, addr = dns.recvfrom(512)
                        a = _dns_answer(q)
                        if a:
                            dns.sendto(a, addr)
                    except Exception:
                        pass
                    continue
                try:
                    cl, _ = srv.accept()
                except OSError:
                    continue
                try:
                    f = _http(cl)
                    if f is None:
                        _send(cl, _form(c, nets))
                    else:
                        ssid = f.get('ssid2', '').strip() or f.get('ssid', '').strip()
                        pw = f.get('pw', '')
                        # その場でつながるか確かめる（まちがいはこの画面で直せる）
                        if ssid and _join({'ssid': ssid, 'pw': pw}, 15):
                            c['ssid'] = ssid
                            c['pw'] = pw
                            c['name'] = f.get('name', '').strip()[:12] or ROBOT
                            c['pass'] = f.get('pass', '').strip()[:20]
                            _save(c)
                            _send(cl, _done(c))
                            joined = True
                        else:
                            if f.get('name', '').strip():
                                c['name'] = f['name'].strip()[:12]   # 入れた名前とあいことばは消さずに残す
                            c['pass'] = f.get('pass', '').strip()[:20]
                            _send(cl, _form(c, nets, '「%s」につながりませんでした。パスワードを確かめて、もう一度入れてください。' % _esc(ssid)))
                except Exception as e:
                    print('[pyco] 設定画面:', e)
                try:
                    cl.close()
                except Exception:
                    pass
    finally:
        if joined:
            time.sleep(3)          # 「つながりました」を見せてから閉じる
        srv.close()
        dns.close()
        ap.active(False)
        led.off()
    if joined:
        machine.reset()
    print('[pyco] 設定モードを終えました（Wi-Fi なしで続けます）')


# ---------- 2. 家の Wi-Fi → 中継 ----------

def _join(c, secs=15):
    sta = network.WLAN(network.STA_IF)
    sta.active(True)
    if sta.isconnected() and sta.config('ssid') == c['ssid']:
        return True
    try:
        sta.disconnect()
    except Exception:
        pass
    sta.connect(c['ssid'], c.get('pw', ''))
    end = time.ticks_add(time.ticks_ms(), secs * 1000)
    while time.ticks_diff(end, time.ticks_ms()) > 0:
        if sta.isconnected():
            return True
        time.sleep_ms(200)
    return False


def _link():
    """中継につなぎ、対話モードをそこへ流す"""
    global _stream
    import pyco_ws
    try:
        os.dupterm(None)
    except Exception:
        pass
    if _stream:
        _stream.close()
        _stream = None
    s = pyco_ws.connect(RELAY_HOST, RELAY_PORT, '/robot/%s?k=%s&n=%s&a=%s' % (_cfg['code'], _cfg['key'], _quote(robot_name(_cfg)), _pass_hash(_cfg)), RELAY_TLS)
    _stream = s
    # 文字が届いたら知らせてもらう（プログラムの実行中でも「止める」が効く）
    try:
        s.raw.setsockopt(socket.SOL_SOCKET, 20, os.dupterm_notify)
    except Exception:
        pass
    os.dupterm(s)
    print('[pyco] Wi-Fi でつながりました。名前', robot_name(_cfg), '番号', show_code(_cfg))


def _tick(_):
    # 25 秒ごと：つながっていれば「生きてるよ」、切れていればつなぎ直す
    try:
        if _stream and not _stream.closed_:
            _stream.ping()
            return
    except Exception:
        pass
    try:
        if _join(_cfg, 8):
            _link()
    except Exception as e:
        print('[pyco] つなぎ直し失敗:', e)


def _on_timer(t):
    import micropython
    try:
        micropython.schedule(_tick, 0)
    except Exception:
        pass


def start():
    global _cfg, _timer
    c = _ensure_ids(_load())
    _cfg = c
    led = machine.Pin('LED', machine.Pin.OUT)
    want = not c.get('ssid')
    # 電源を入れて 2 秒以内に BOOTSEL を押すと設定モード（Wi-Fi を変えたいとき）
    try:
        import rp2
        end = time.ticks_add(time.ticks_ms(), 2000)
        while time.ticks_diff(end, time.ticks_ms()) > 0:
            led.toggle()
            if rp2.bootsel_button():
                want = True
                break
            time.sleep_ms(100)
    except Exception:
        pass
    led.off()
    if want:
        setup_mode(c)
        if not c.get('ssid'):
            return
    if not _join(c):
        print('[pyco] 家の Wi-Fi「%s」につながりません。設定を変えるときは、電源を入れて 2 秒以内に BOOTSEL を押す' % c['ssid'])
        return
    try:
        _link()
    except Exception as e:
        print('[pyco] 中継につながりません:', e)
    _timer = machine.Timer(period=25000, mode=machine.Timer.PERIODIC, callback=_on_timer)
