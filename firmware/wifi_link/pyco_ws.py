# PycoBlocks Wi-Fi：中継につなぐ WebSocket（ロボット側・試作）
# MicroPython（Pico W）でも、ふつうの Python（試験用の代わりのロボット）でも動く。
# os.dupterm に渡せる形（readinto / write / ioctl）にしてあり、対話モード（REPL）の文字をそのまま運ぶ。
import socket, struct, sys

MP = sys.implementation.name == 'micropython'
try:
    import io
    _Base = io.IOBase
except Exception:
    _Base = object
try:
    from os import urandom
except Exception:
    from random import getrandbits
    def urandom(n):
        return bytes(getrandbits(8) for _ in range(n))
try:
    from binascii import b2a_base64
except Exception:
    from ubinascii import b2a_base64

_EAGAIN = (11, 115, 35)   # 待てば来る（いまは何も無い）


def _again(e):
    # ふつうの Python の TLS は「まだ来ない」を SSLWantRead/WriteError で知らせる
    return (e.args and e.args[0] in _EAGAIN) or type(e).__name__ in ('SSLWantReadError', 'SSLWantWriteError', 'BlockingIOError')


class WsStream(_Base):
    def __init__(self, sock, raw, leftover=b''):
        self.s = sock          # TLS のときは包んだ方
        self.raw = raw         # 中の生の socket（通知と待ちの切り替えに使う）
        self.rx = bytearray(leftover)
        self.inq = bytearray()
        self.closed_ = False

    # --- 受け取る ---
    def _recv(self):
        try:
            if MP:
                return self.s.read(512)
            return self.s.recv(512)
        except OSError as e:
            if _again(e):
                return None
            self.closed_ = True
            return b''

    def _pump(self):
        if self.closed_:
            return
        d = self._recv()
        if d is None:
            return
        if d == b'':
            self.closed_ = True
            return
        self.rx += d
        while True:
            rx = self.rx
            if len(rx) < 2:
                return
            op = rx[0] & 0x0F
            ln = rx[1] & 0x7F
            i = 2
            if ln == 126:
                if len(rx) < 4:
                    return
                ln = struct.unpack('>H', bytes(rx[2:4]))[0]
                i = 4
            elif ln == 127:
                if len(rx) < 10:
                    return
                ln = struct.unpack('>Q', bytes(rx[2:10]))[0]
                i = 10
            mk = None
            if rx[1] & 0x80:
                if len(rx) < i + 4:
                    return
                mk = bytes(rx[i:i + 4])
                i += 4
            if len(rx) < i + ln:
                return
            pl = bytearray(rx[i:i + ln])
            self.rx = rx[i + ln:]
            if mk:
                for k in range(ln):
                    pl[k] ^= mk[k & 3]
            if op in (0, 2):            # 文字（REPL の中身）
                self.inq += pl
            elif op == 9:               # ping → pong
                self._send(10, bytes(pl))
            elif op == 8:               # 切られた
                self.closed_ = True
                return
            # op 1（文字の合図）と 10（pong）は読み捨てる

    def readinto(self, buf):
        self._pump()
        if not self.inq:
            return None
        n = min(len(buf), len(self.inq))
        buf[:n] = self.inq[:n]
        self.inq = self.inq[n:]
        return n

    def read(self, n=-1):
        self._pump()
        if not self.inq:
            return None
        if n < 0 or n > len(self.inq):
            n = len(self.inq)
        d = bytes(self.inq[:n])
        self.inq = self.inq[n:]
        return d

    # --- 送る ---
    def _write_all(self, data):
        mv = memoryview(data)
        tries = 0
        while len(mv):
            try:
                n = self.s.write(mv) if MP else self.s.send(mv)
            except OSError as e:
                if _again(e):
                    n = None
                else:
                    self.closed_ = True
                    raise
            if not n:
                tries += 1
                if tries > 2000:
                    self.closed_ = True
                    raise OSError(110)
                _sleep_ms(2)
                continue
            mv = mv[n:]

    def _send(self, op, data):
        ln = len(data)
        # 送る側（クライアント）は必ず「目かくし」付き。かぎを 0 にすると中身はそのままでよい
        if ln < 126:
            hdr = struct.pack('>BB', 0x80 | op, 0x80 | ln)
        elif ln < 65536:
            hdr = struct.pack('>BBH', 0x80 | op, 0x80 | 126, ln)
        else:
            hdr = struct.pack('>BBQ', 0x80 | op, 0x80 | 127, ln)
        self._write_all(hdr + b'\x00\x00\x00\x00' + data)

    def write(self, buf):
        if self.closed_:
            raise OSError(104)
        self._send(2, bytes(buf))
        return len(buf)

    def ping(self):
        self._send(1, b'p')    # 中継が自動で p を返す（読み捨て）

    def ioctl(self, req, arg):
        if req == 3:            # MP_STREAM_POLL
            r = 0
            if arg & 1:
                self._pump()
                if self.inq or self.closed_:
                    r |= 1
            if arg & 4:
                r |= 4
            return r
        return 0

    def close(self):
        self.closed_ = True
        try:
            self.s.close()
        except Exception:
            pass


def _sleep_ms(ms):
    import time
    if hasattr(time, 'sleep_ms'):
        time.sleep_ms(ms)
    else:
        time.sleep(ms / 1000)


def connect(host, port, path, tls=True, timeout=10):
    ai = socket.getaddrinfo(host, port)[0][-1]
    raw = socket.socket()
    raw.settimeout(timeout)
    raw.connect(ai)
    s = raw
    if tls:
        import ssl
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        if not MP:
            ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE        # 試作：証明書の確かめは次の版で入れる
        s = ctx.wrap_socket(raw, server_hostname=host)
    key = b2a_base64(urandom(16)).strip()
    req = (b'GET ' + path.encode() + b' HTTP/1.1\r\nHost: ' + host.encode() +
           b'\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ' + key +
           b'\r\nSec-WebSocket-Version: 13\r\n\r\n')
    if MP:
        s.write(req)
    else:
        s.sendall(req)
    buf = b''
    while b'\r\n\r\n' not in buf:
        d = s.read(256) if MP else s.recv(256)
        if not d:
            raise OSError('relay closed')
        buf += d
        if len(buf) > 4096:
            raise OSError('bad reply')
    head, rest = buf.split(b'\r\n\r\n', 1)
    status = head.split(b'\r\n', 1)[0]
    if b' 101' not in status:
        raise OSError('relay: ' + status.decode())
    if tls:
        # MicroPython：包んだ方に言えば中の socket も待たなくなる。
        # ふつうの Python：包むと中の socket は使えなくなる（包んだ方が持つ）ので、包んだ方だけに言う
        s.setblocking(False)
        if not MP:
            raw = s
    else:
        raw.setblocking(False)
    return WsStream(s, raw, rest)
