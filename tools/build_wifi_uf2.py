#!/usr/bin/env python3
# MicroPython（Pico W）に Wi-Fi のファイル一式を入れた .uf2 を1つ作る。
# PycoBlocks の「MicroPython導入」で、これを1回ドラッグ＆ドロップするだけで
# MicroPython と Wi-Fi のしくみ（boot.py・pyco_link.py・pyco_ws.py）が両方入る。
#
#   python3 tools/build_wifi_uf2.py            → firmware/UME_WIFI_PICO_W-<日付>-v<版>.uf2
#   python3 tools/build_wifi_uf2.py --robot TAKE
#
# しくみ：MicroPython のファイル置き場（フラッシュの最後の 848KB・littlefs2）と同じ形の
# 中身をここで作り、その番地に書く UF2 の塊を MicroPython の UF2 のうしろに足す。
# 使っている塊だけを書く（littlefs は空き領域が消去済みでなくても、使う前に自分で消す）。
#
# 番地と設定は MicroPython v1.29.0 の ports/rp2 に合わせてある（版を変えたら確かめ直す）：
#   MICROPY_HW_FLASH_STORAGE_BYTES = 868352、ファイル置き場はフラッシュ 2MB の最後
#   _boot.py：VfsLfs2(rp2.Flash(), progsize=256)、ブロック 4096
import argparse, hashlib, json, os, struct, sys
import littlefs

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
FW = os.path.join(REPO, 'firmware')
SRC = os.path.join(FW, 'wifi_link')

FLASH_SIZE = 2 * 1024 * 1024
STORAGE_BYTES = 868352
BLOCK = 4096
XIP_BASE = 0x10000000
STORAGE_ADDR = XIP_BASE + FLASH_SIZE - STORAGE_BYTES     # 0x1012C000
FAMILY_RP2040 = 0xE48BFF56
UF2_MAGIC0, UF2_MAGIC1, UF2_END = 0x0A324655, 0x9E5D5157, 0x0AB16F30
FILES = ['boot.py', 'pyco_link.py', 'pyco_ws.py']


def read_uf2(path):
    data = open(path, 'rb').read()
    blocks = []
    for i in range(0, len(data), 512):
        b = data[i:i + 512]
        m0, m1, flags, addr, size, no, total, fam = struct.unpack('<8I', b[:32])
        assert m0 == UF2_MAGIC0 and m1 == UF2_MAGIC1, 'UF2 ではない'
        blocks.append((flags, addr, size, fam, b[32:32 + size]))
    return blocks


def make_fs(robot):
    n = STORAGE_BYTES // BLOCK
    fs = littlefs.LittleFS(block_size=BLOCK, block_count=n, read_size=32, prog_size=256,
                           lookahead_size=32, cache_size=1024, disk_version=0x00020000)
    for name in FILES:
        src = open(os.path.join(SRC, name), encoding='utf-8').read()
        if name == 'pyco_link.py':
            src = src.replace("ROBOT = 'UME'", "ROBOT = %r" % robot, 1)
        with fs.open(name, 'w') as f:
            f.write(src)
    img = bytes(fs.context.buffer)
    assert len(img) == STORAGE_BYTES
    return img


def check_fs(img, robot):
    n = STORAGE_BYTES // BLOCK
    fs = littlefs.LittleFS(block_size=BLOCK, block_count=n, read_size=32, prog_size=256,
                           lookahead_size=32, cache_size=1024, mount=False)
    fs.context.buffer[:] = img
    fs.mount()
    names = sorted(fs.listdir('/'))
    assert names == sorted(FILES), names
    with fs.open('pyco_link.py', 'r') as f:
        assert ("ROBOT = %r" % robot) in f.read()
    return names


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--robot', default='UME')
    args = ap.parse_args()
    man = json.load(open(os.path.join(FW, 'manifest.json'), encoding='utf-8'))
    base = next(b for b in man['boards'] if b['id'] == 'RPI_PICO_W')
    mp_blocks = read_uf2(os.path.join(FW, base['file']))
    # MicroPython 本体がファイル置き場にはみ出していないこと
    top = max(a + s for _, a, s, _, _ in mp_blocks)
    assert top <= STORAGE_ADDR, hex(top)

    img = make_fs(args.robot)
    names = check_fs(img, args.robot)
    fs_blocks = []
    for off in range(0, STORAGE_BYTES, BLOCK):
        chunk = img[off:off + BLOCK]
        if chunk.count(0xFF) == BLOCK:
            continue                      # 使っていない塊は書かない
        for k in range(0, BLOCK, 256):
            fs_blocks.append((0x2000, STORAGE_ADDR + off + k, 256, FAMILY_RP2040, chunk[k:k + 256]))

    allb = mp_blocks + fs_blocks
    out = bytearray()
    for i, (flags, addr, size, fam, payload) in enumerate(allb):
        hdr = struct.pack('<8I', UF2_MAGIC0, UF2_MAGIC1, flags, addr, size, i, len(allb), fam)
        body = payload + b'\x00' * (476 - len(payload))
        out += hdr + body + struct.pack('<I', UF2_END)
    name = '%s_WIFI_PICO_W-%s-v%s.uf2' % (args.robot, base['date'], base['version'])
    open(os.path.join(FW, name), 'wb').write(out)
    # PycoBlocks の導入画面が読む一覧（ロボットごとに1行。同じロボットは置きかえる）
    mp = os.path.join(FW, 'wifi_manifest.json')
    try:
        wm = json.load(open(mp, encoding='utf-8'))
    except Exception:
        wm = {'_comment': 'tools/build_wifi_uf2.py が生成する。手で編集しない。', 'boards': []}
    bid = '%s_WIFI_PICO_W' % args.robot
    wm['boards'] = [b for b in wm['boards'] if b['id'] != bid] + [{
        'id': bid,
        'robot': args.robot,
        'name': 'PoliviaBot %s（Pico W・Wi-Fi つき）' % args.robot,
        'chip': 'RP2040',
        'hint': 'Pico W に MicroPython と Wi-Fi のしくみを一度に入れる。iPhone・iPad から Wi-Fi で動かすときはこれ。',
        'usbPid': base['usbPid'],
        'file': name,
        'version': base['version'],
        'date': base['date'],
        'size': len(out),
        'sha256': hashlib.sha256(out).hexdigest(),
    }]
    json.dump(wm, open(mp, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
    print('wrote firmware/%s  %d bytes  (MicroPython %d + files %d blocks)  files=%s  fs@0x%08X'
          % (name, len(out), len(mp_blocks), len(fs_blocks), names, STORAGE_ADDR))


if __name__ == '__main__':
    main()
