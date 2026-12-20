# Wi-Fi でつなぐ（Pico W・試作）

まずは PoliviaBot UME（Pico W カード）で作る。TAKE も同じ Pico W カードなので、`pyco_link.py` の `ROBOT` を変えるだけで使える。

iPhone・iPad など USB でつなげない端末から、PycoBlocks で Pico W を動かすためのしくみ。

```
iPad の PycoBlocks ──wss──▶ 中継（relay/worker.js・Cloudflare）◀──wss── Pico W（家の Wi-Fi）
```

- 中継は「つなぎ番号」でロボットと画面を組にし、対話モード（REPL）の文字をそのまま受け渡すだけ。
- Pico W 側は `os.dupterm` で対話モードを中継へ流す。PycoBlocks の実行・停止・書き込みは USB と同じ手順で動く。
- Safari は https のページから家の中の機器へは通信できないので、ロボットに直接つなぐのは初期設定のときだけ。

## Pico W に入れる（ワンボタン）

PycoBlocks の［MicroPython導入］で「PoliviaBot UME（Pico W・Wi-Fi つき）」を選び、UF2 を1回ドラッグ＆ドロップする。
MicroPython と下の3つのファイルが一度に入る（`tools/build_wifi_uf2.py` が作る `firmware/UME_WIFI_PICO_W-*.uf2`）。
ファイルを直したら `python3 tools/build_wifi_uf2.py`（TAKE 用は `--robot TAKE`）で作り直す。
注意：Pico の中のファイル（main.py など）は、これを入れると消える。

## Pico W に入れるファイル（手で入れるとき）

`boot.py`・`pyco_link.py`・`pyco_ws.py` の3つを Pico W に入れる（例：`mpremote cp boot.py pyco_link.py pyco_ws.py :`）。
`pyco_link.py` の `RELAY_HOST` を、中継を置いた場所に合わせる。

## 使い方

1. 電池を入れて電源を入れる（USB だけでは動かない）。はじめてのときは、ロボットが Wi-Fi「UME-SETUP-xxxx」を出す（Pico W の LED が点滅）。
2. iPhone・iPad の Wi-Fi 設定でそれを選ぶと、設定画面が自動で開く（どの名前を聞かれても 192.168.4.1 と答える DNS を入れてある）。ロボットの名前（12文字まで・日本語可）とあいことば（なくてもよい）を決め、家の Wi-Fi を選んでパスワードを入れ［つなぐ］。
   あいことばは中継へそのまま送らず、番号とまぜた sha256 の指紋だけ送る。中継は同じ指紋を持ってきた画面だけ通す（まちがえた画面は、いまつないでいる画面を追い出さずに断る）。PycoBlocks は一度通ったあいことばをその端末に覚える。ロボットはその場でつながるか確かめ、まちがっていれば同じ画面で直せる。
3. つながると「✓ つながりました」を出して設定用の Wi-Fi を消す。iPad は家の Wi-Fi に戻る。
4. PycoBlocks の［メニュー］→［Wi-Fi］を押すだけでつながる。中継が「同じ家（同じ IP。IPv6 は前半 64 ビット）からつないでいるロボット」を返す（`/near`）。何台もあるときだけ選ぶ。見つからないときは前につないだロボット、それも無ければ番号を聞く（家の外からつなぐとき用。完了画面に小さく出る）。
5. Wi-Fi を変えたいときは、電源を入れて 2 秒以内に BOOTSEL を押す（設定モードに入る）。

## 試験

- `tools/wifi_sim_robot.py`：実機の代わりに中継へつなぎ、Raw REPL のふりをする（pyco_ws.py をそのまま使う）。
- 手元の中継：`cd relay && npx wrangler dev --port 8792`、画面は `app.html?mode=micropython&relay=ws://127.0.0.1:8792`。

## 試作で残していること

- 実機（Pico W）と本物の iPhone・iPad では、まだ確かめていない。
- 「同じ家」の見分けは IP で行う。iPad が IPv6、ロボットが IPv4 で中継に来る家（日本の IPv6 回線で多い）では見つからず、番号を聞く画面になる。実際の家の回線で確かめる。
- 同じ学校のネットワークでは、ほかの人のロボットも一覧に出る。あいことばを決めたロボットは、知らない人はつなげない（決めていないロボットはつなげる）。
- 証明書の確かめ（`CERT_NONE`）・設定用 Wi-Fi のパスワード・つなぎ番号の見せ方（カードのシールなど）は次の版で決める。
- PycoBlocks の「中身を空にする」は boot.py も消すので、Wi-Fi のファイルも消える。
