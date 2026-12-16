// ===== 直結スタイル 実体配線図レンダラ（縦置きPico＋経路探索） =====
//
// window.generateCircuitSVG(workspace, {overrides, wireOverrides})
//   → { svg, compCount, wireCount }   （circuit_viewer.js と同一契約）
//
// ?cv=direct を付けたときだけ使う。切替:
//   既定       = ブレッドボード型（circuit_viewer_bb.js）
//   ?cv=direct = 直結スタイル（本ファイル・ブレッドボードなし）
//   ?cv=legacy = 旧レンダラ（circuit_viewer.js）
// 読み込み順は app.html で legacy → bb → direct。本ファイルは ?cv=direct のときだけ上書きする。
//
// 描き方（2026-12 に作り直し）:
//   1. ブロックから「部品」と「つなぐ相手の表」を作る（parseBlocks → wiresOf）
//   2. 部品を置く場所（基板の左・右・下・上）と向きの組み合わせを、線の見積もりで選ぶ（arrange）
//   3. 部品・基板・文字を通れない場所として、格子の上で経路を探す（js/circuit_router.js）
//   4. 基板 → 部品 → 線 → ピン名の札 → 部品名 の順に重ねて描く
//   色：GND=黒（暗い画面では灰）、3V3=赤、VBUS(5V)=赤紫、外部電源=橙、信号は「つながっている線」ごとに1色。
//   部品アートは js/circuit_parts_data.js（wokwi MIT + Fritzing の Pico W・CC BY-SA 3.0、図に帰属表示）。
//
(function () {
  'use strict';

  try {
    var _p = (typeof location !== 'undefined') ? new URLSearchParams(location.search) : null;
    var _cv = _p && _p.get('cv');
    if (_cv !== 'direct') return;   // 既定のブレッドボード型／旧レンダラを温存
  } catch (e) { return; }

  var PARTS = (typeof window !== 'undefined' && window.PYCO_CIRCUIT_PARTS) || {};

  // ============================================================
  //  幾何定数
  // ============================================================
  var PITCH = 18;                 // Picoピン間隔（縦）
  var SCL = PITCH / 9.6;          // Pico自作アートの格子整合スケール ≒1.875
  // ── 配色 ──────────────────────────────────────────
  // アプリのテーマ（黒／白）に合わせて図の地色を替える。用紙色のまま
  // 黒い画面に置くと、白い板だけが浮いて見えるため。
  // 部品アート（基板の緑・抵抗の色帯など）は実物の色なので切り替えない。
  var PAL_LIGHT = {
    paper: '#fbfaf7',                    // 図の用紙
    lbl: '#3a3f47', halo: '#fbfaf7',     // 文字と、その縁取り
    box: '#fbfaf7', boxLine: '#c9c3b4', boxLine2: '#d8d2c4', chip: '#4a4f57',
    ghost: '#eceae3', ghostLine: '#b9b3a6',   // 未対応部品の破線ボックス
    ok: '#2e7d32', ng: '#c0392b', hint: '#b7b1a3',
    v: '#d24a4a', vext: '#e07b2f', vbus: '#a3195b', gnd: '#33363c',
    sig: ['#2f7de0', '#159a72', '#8e44ad', '#c9a400', '#0e9bb0', '#d6409f', '#8a5a2b', '#5c6bc0', '#6b8e23', '#a3559d']
  };
  var PAL_DARK = {
    paper: '#0d1117',
    lbl: '#e6edf3', halo: '#0d1117',
    box: '#161b22', boxLine: '#3d444d', boxLine2: '#3d444d', chip: '#c9d1d9',
    ghost: '#21262d', ghostLine: '#4d545d',
    ok: '#5fd67a', ng: '#ff7b72', hint: '#6e7681',
    // GND の黒は暗い地では見えないのでグレーに上げる。信号色も明度を上げる。
    v: '#ef6b5e', vext: '#f0932b', vbus: '#e0559a', gnd: '#9198a1',
    sig: ['#58a6ff', '#3fb950', '#bc8cff', '#e3c341', '#39c5cf', '#f778ba', '#c69763', '#8c9eff', '#a5c261', '#d2a8ff']
  };
  var PAL = PAL_LIGHT;
  var LBL = PAL.lbl;
  function setPalette(dark) { PAL = dark ? PAL_DARK : PAL_LIGHT; LBL = PAL.lbl; }

  function r2(v) { return Math.round(v * 100) / 100; }
  function r4(v) { return Math.round(v * 10000) / 10000; }
  var _uid = 0;
  function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function nsIds(inner, prefix) {
    var ids = {};
    inner.replace(/\bid="([^"]+)"/g, function (m, id) { ids[id] = prefix + id; return m; });
    var out = inner;
    Object.keys(ids).forEach(function (id) {
      var nid = ids[id];
      out = out.replace(new RegExp('id="' + escRe(id) + '"', 'g'), 'id="' + nid + '"');
      out = out.replace(new RegExp('url\\(#' + escRe(id) + '\\)', 'g'), 'url(#' + nid + ')');
      out = out.replace(new RegExp('(href|xlink:href)="#' + escRe(id) + '"', 'g'), '$1="#' + nid + '"');
    });
    return out;
  }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  // ラベル（白ハローで可読性確保）
  function label(x, y, text, opts) {
    opts = opts || {};
    var fs = opts.fs || 9, anchor = opts.anchor || 'middle', fill = opts.fill || LBL;
    var weight = opts.weight ? ' font-weight="' + opts.weight + '"' : '';
    return '<text x="' + r2(x) + '" y="' + r2(y) + '" text-anchor="' + anchor + '" font-size="' + fs +
      '"' + weight + ' fill="' + fill + '" stroke="' + PAL.halo + '" stroke-width="2.6" paint-order="stroke" stroke-linejoin="round">' +
      esc(text) + '</text>';
  }
  // ============================================================
  //  Pico ピン配列の正（実機準拠・機械照合用）縦置き 上→下
  // ============================================================
  var PICO_LEFT = ['GP0', 'GP1', 'GND', 'GP2', 'GP3', 'GP4', 'GP5', 'GND', 'GP6', 'GP7',
    'GP8', 'GP9', 'GND', 'GP10', 'GP11', 'GP12', 'GP13', 'GND', 'GP14', 'GP15'];
  var PICO_RIGHT = ['VBUS', 'VSYS', 'GND', '3V3_EN', '3V3', 'ADC_VREF', 'GP28', 'AGND',
    'GP27', 'GP26', 'RUN', 'GP22', 'GND', 'GP21', 'GP20', 'GP19', 'GP18', 'GND', 'GP17', 'GP16'];
  function wokwiPinName(n) {
    if (n === 'GND.7') return 'AGND';
    if (/^GND\.\d+$/.test(n)) return 'GND';
    return n;
  }

  // ============================================================
  //  ブロック解析（circuit_viewer_bb.js と同一意味論）
  // ============================================================
  var INTERNAL_PINS = new Set([23, 24, 25, 29]);
  function parseBlocks(workspace) {
    var comps = [], seen = new Set(), onboardLedOn = false, badPins = [];
    function add(key, type, pins, opts) {
      if (seen.has(key)) return;
      seen.add(key);
      var c = { compId: key, type: type, pins: pins };
      if (opts) for (var k in opts) c[k] = opts[k];
      comps.push(c);
    }
    workspace.getAllBlocks(false).filter(function (b) { return !b.isInsertionMarker(); })
      .forEach(function (b) {
        var t = b.type, gf = function (n) { return b.getFieldValue(n); };
        if (['pico_led_on', 'pico_led_off', 'pico_digital_write', 'pico_pwm_write', 'pico_pwm_write_val'].indexOf(t) >= 0) {
          var p = gf('PIN');
          if (parseInt(p) === 25) onboardLedOn = true;
          else if (INTERNAL_PINS.has(parseInt(p))) badPins.push({ gp: p });
          else add('led' + p, 'LED', { A: { gp: p }, C: { gnd: true } });
        } else if (['pico_digital_read', 'pico_digital_read_val'].indexOf(t) >= 0) {
          var p2 = gf('PIN'), pull = gf('PULL') || 'PULLUP_EXT';
          if (pull === 'PULLDOWN_EXT') {
            add('btn' + p2, 'BTN', { SIG: { gp: p2 }, VCC: { v3v3: true } }, { pull: 'PULLDOWN_EXT' });
            add('respd' + p2, 'RES', { A: { gp: p2 }, B: { gnd: true } }, { pull: 'PULLDOWN_EXT' });
          } else if (pull === 'PULLUP_INT') {
            add('btn' + p2, 'BTN', { SIG: { gp: p2 }, VCC: { gnd: true } }, { pull: 'PULLUP_INT' });
          } else {
            add('respu' + p2, 'RES', { A: { v3v3: true }, B: { gp: p2 } }, { pull: 'PULLUP_EXT' });
            add('btn' + p2, 'BTN', { SIG: { gp: p2 }, VCC: { gnd: true } }, { pull: 'PULLUP_EXT' });
          }
        } else if (['pico_analog_read', 'pico_analog_read_val'].indexOf(t) >= 0) {
          var p3 = gf('PIN');
          var sensor = (typeof location !== 'undefined' ? new URLSearchParams(location.search).get('sensor') : '') || '';
          if (sensor === 'cds') add('cds' + p3, 'CDS', { SIG: { gp: p3 }, VCC: { v3v3: true }, GND: { gnd: true } });
          else add('pot' + p3, 'POT', { SIG: { gp: p3 }, VCC: { v3v3: true }, GND: { gnd: true } });
        } else if (['pico_buzzer_tone', 'pico_buzzer_stop'].indexOf(t) >= 0) {
          add('buzz' + gf('PIN'), 'BUZZ', { SIG: { gp: gf('PIN') }, GND: { gnd: true } });
        } else if (['pico_servo_angle', 'pico_servo_angle_val'].indexOf(t) >= 0) {
          add('servo' + gf('PIN'), 'SERVO', { PWM: { gp: gf('PIN') }, VCC: { vext: true }, GND: { gnd: true } });
        } else if (['pico_ultrasonic_cm', 'pico_ultrasonic_cm_val'].indexOf(t) >= 0) {
          var tr = gf('TRIG'), ec = gf('ECHO');
          add('hcsr04_' + tr + '_' + ec, 'HCSR04', { VCC: { v3v3: true }, TRIG: { gp: tr }, ECHO: { gp: ec }, GND: { gnd: true } });
        } else if (t === 'pico_dht_read') {
          // ブロックは DHT11（コードも from dht import DHT11）。図の部品は形の同じ DHT22 の絵を借り、名前だけ DHT11 にする
          add('dht' + gf('PIN'), 'DHT22', { VCC: { v3v3: true }, SIG: { gp: gf('PIN') }, GND: { gnd: true } }, { model: 'DHT11' });
        } else if (t === 'pico_lcd_init') {
          add('lcd_' + gf('SDA') + '_' + gf('SCL'), 'LCD', { GND: { gnd: true }, VCC: { v3v3: true }, SDA: { gp: gf('SDA') }, SCL: { gp: gf('SCL') } });
        } else if (t === 'pico_7seg_show') {
          var pins7 = { COM: { gnd: true } };
          ['A', 'B', 'C', 'D', 'E', 'F', 'G'].forEach(function (s) { var pp = gf('PIN_' + s); if (pp) pins7[s] = { gp: pp }; });
          add('seg7', 'SEG7', pins7);
        } else if (['pico_dcmotor_run', 'pico_dcmotor_run_val', 'pico_dcmotor_stop'].indexOf(t) >= 0) {
          var en = gf('EN');
          add('l293d_' + gf('IN1') + '_' + gf('IN2'), 'L293D',
            { VSS: { vbus: true }, EN: en ? { gp: en } : null, IN1: { gp: gf('IN1') }, IN2: { gp: gf('IN2') }, GND: { gnd: true }, VS: { vext: true } });
          // 「止める」ブロックには EN 欄がない。先に出てきても、あとの「回す」ブロックの EN を使う
          comps.forEach(function (c) { if (en && c.compId === 'l293d_' + gf('IN1') + '_' + gf('IN2') && !c.pins.EN) c.pins.EN = { gp: en }; });
        } else if (['pico_stepper_step', 'pico_stepper_angle'].indexOf(t) >= 0) {
          add('step_' + [gf('IN1'), gf('IN2'), gf('IN3'), gf('IN4')].join('_'), 'STEPPER',
            { VCC: { vext: true }, IN1: { gp: gf('IN1') }, IN2: { gp: gf('IN2') }, IN3: { gp: gf('IN3') }, IN4: { gp: gf('IN4') }, GND: { gnd: true } });
        }
      });
    var hasVext = comps.some(function (c) {
      return Object.keys(c.pins).some(function (k) { return c.pins[k] && c.pins[k].vext; });
    });
    if (hasVext) add('extpwr', 'EXTPWR', { GND: { gnd: true } });
    return { comps: comps, onboardLedOn: onboardLedOn, badPins: badPins };
  }

  // ============================================================
  //  ネットグラフ（union-find・電気検証）
  // ============================================================
  function NetGraph() {
    var parent = {};
    function find(k) {
      if (!(k in parent)) { parent[k] = k; return k; }
      var r = k;
      while (parent[r] !== r) r = parent[r];
      while (parent[k] !== r) { var nx = parent[k]; parent[k] = r; k = nx; }
      return r;
    }
    return {
      union: function (a, b) { var ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; },
      conn: function (a, b) { return find(a) === find(b); }
    };
  }

  // ============================================================
  //  Pico 縦置き配置（自作SVG・USB上向き・左列/右列）
  // ============================================================
  function placePico(cx, cy) {
    var art = PARTS['pi-pico'];
    if (!art) return null;
    var s = SCL;
    var W = art.w * s, H = art.h * s;
    var ox = cx - W / 2, oy = cy - H / 2, p0 = oy + s * art.pins.GP0.y;
    oy += Math.round(p0 / G) * G - p0;   // ピンの高さを格子に乗せる（線が斜めにならない）
    var prefix = 'pico' + (_uid++) + '_';
    var tf = 'translate(' + r2(ox) + ',' + r2(oy) + ') scale(' + r4(s) + ')';
    var svg = '<g class="cv-comp" data-comp-id="__pico__"><g transform="' + tf + '">' + nsIds(art.inner, prefix) + '</g></g>';

    var leftX = ox, rightX = ox + W;
    var pinPos = {}, gndLeft = [], gndRight = [], table = { left: [], right: [] };
    Object.keys(art.pins).forEach(function (nm) {
      var q = art.pins[nm];
      var X = ox + s * q.x, Y = oy + s * q.y;
      var side = (X < cx) ? 'left' : 'right';
      var edgeX = side === 'left' ? leftX : rightX;
      var canon = wokwiPinName(nm);
      if (canon === 'GND') (side === 'left' ? gndLeft : gndRight).push({ x: edgeX, y: Y, side: side });
      else pinPos[canon] = { x: edgeX, y: Y, side: side };
      table[side].push({ y: Y, name: canon });
    });
    table.left.sort(function (a, b) { return a.y - b.y; });
    table.right.sort(function (a, b) { return a.y - b.y; });
    var leftOk = table.left.map(function (e) { return e.name; }).join(',') === PICO_LEFT.join(',');
    var rightOk = table.right.map(function (e) { return e.name; }).join(',') === PICO_RIGHT.join(',');
    gndLeft.sort(function (a, b) { return a.y - b.y; });
    gndRight.sort(function (a, b) { return a.y - b.y; });

    var box = { x0: ox, y0: oy, x1: ox + W, y1: oy + H };
    return {
      svg: svg, pinPos: pinPos, gndLeft: gndLeft, gndRight: gndRight, box: box,
      leftX: leftX, rightX: rightX, topY: oy, botY: oy + H, cx: cx, cy: cy,
      table: table, pinTableOk: leftOk && rightOk
    };
  }

  // ============================================================
  //  文字（幅の見積もり・札）
  // ============================================================
  function textWidth(text, fs) {   // 全角=fs / 半角=0.6fs
    var w = 0;
    for (var i = 0; i < text.length; i++) {
      var cc = text.charCodeAt(i);
      w += ((cc >= 0x2E80 && cc <= 0xA4CF) || (cc >= 0xFF00 && cc <= 0xFF60) || cc === 0x2212) ? fs : fs * 0.6;
    }
    return w;
  }
  // 線の上に置く小さな札（ピン名）。地が不透明なので、自分の線はこの下から出てくるように見える
  function chipSvg(c) {
    return '<g class="cv-pinlbl"><rect x="' + r2(c.x0) + '" y="' + r2(c.y0) + '" width="' + r2(c.x1 - c.x0) + '" height="' + r2(c.y1 - c.y0) +
      '" rx="2.5" fill="' + PAL.box + '" stroke="' + PAL.boxLine + '" stroke-width="0.8"/><text x="' + r2((c.x0 + c.x1) / 2) + '" y="' +
      r2((c.y0 + c.y1) / 2 + c.fs * 0.35) + '" text-anchor="middle" font-size="' + c.fs + '" font-weight="bold" fill="' + PAL.chip + '">' + esc(c.text) + '</text></g>';
  }
  function chipFor(t, text, fs, h, off) {   // 端子 t の外側に置く札の長方形
    var w = textWidth(text, fs) + 5;
    if (t.dx) return { text: text, fs: fs, x0: t.dx > 0 ? t.x + off : t.x - off - w, x1: t.dx > 0 ? t.x + off + w : t.x - off, y0: t.y - h / 2, y1: t.y + h / 2 };
    return { text: text, fs: fs, x0: t.x - w / 2, x1: t.x + w / 2, y0: t.dy > 0 ? t.y + off : t.y - off - h, y1: t.dy > 0 ? t.y + off + h : t.y - off };
  }

  // ============================================================
  //  部品のまとまり（グループ）
  //
  //  1つの部品（LED＋抵抗、ボタン＋抵抗、ドライバ＋モーターなど）を、置く場所と向きごとに
  //  「自分の座標」で組み立てる。基板の左(L)に置く形は x<=0、右(R)に置く形は x>=0、
  //  下(B)は y>=0、上(T)は y<=0 に広がり、端子は配線の格子（G）に乗せる。
  //    units : [{ id, svg(), body }]   ドラッグできる1部品
  //    terms : { key: {x,y,dx,dy,unit,label} }   dx,dy は線が出ていく向き
  //    texts : [{ x, y, text, fs }]  部品名（中央ぞろえ・y はベースライン）
  // ============================================================
  // 絵の枠のうち、実際に描かれている範囲（下の余白や脚の先を本体に数えないため）
  var SOLID = { 'wokwi-led': [6, 3, 34, 42], 'wokwi-servo': [0, 0, 170, 82], 'wokwi-7segment': [0, 0, 47.4, 78] };
  function Group(zone) {
    var g = { zone: zone, units: [], terms: {}, texts: [] };
    var Q = [[1, 0, 0, 1], [0, -1, 1, 0], [-1, 0, 0, -1], [0, 1, -1, 0]];   // 0/90/180/270 度
    // 部品の絵を、ピン pin が at に来るように置く。o={rot,mir,s,pin,at,dirs}
    g.art = function (tag, id, o) {
      var data = PARTS[tag], p0 = data.pins[o.pin], q = Q[o.rot || 0], m = o.mir ? -1 : 1, s = o.s, ax = o.at[0], ay = o.at[1];
      function T(x, y) { var u = (x - p0.x) * s * m, v = (y - p0.y) * s; return [ax + q[0] * u + q[1] * v, ay + q[2] * u + q[3] * v]; }
      var sb = SOLID[tag] || [0, 0, data.w, data.h], a = T(sb[0], sb[1]), b = T(sb[2], sb[3]);
      var unit = { id: id, body: { x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1]) },
        svg: function (tx, ty) {
          var inner = nsIds(data.inner, 'p' + (_uid++) + '_');
          if (o.fix) inner = o.fix(inner);
          return '<g class="cv-comp" data-comp-id="' + id + '"><g transform="translate(' + r2(ax + tx) + ',' + r2(ay + ty) + ') rotate(' + (o.rot || 0) * 90 + ') scale(' + r4(s * m) + ',' + r4(s) + ') translate(' + r2(-p0.x) + ',' + r2(-p0.y) + ')">' + inner + '</g></g>';
        } };
      g.units.push(unit);
      Object.keys(o.dirs).forEach(function (nm) {
        var d = o.dirs[nm], p = T(data.pins[nm].x, data.pins[nm].y), u = d[0] * m;
        g.terms[id + '.' + nm] = { x: p[0], y: p[1], dx: q[0] * u + q[1] * d[1] || 0, dy: q[2] * u + q[3] * d[1] || 0, unit: unit };
      });
      return unit;
    };
    // 自作の絵。draw() は左上 (0,0) 基準の SVG
    g.own = function (id, x, y, w, h, draw, terms, ext) {   // ext=本体からはみ出す軸やリード線の分 [左,上,右,下]
      ext = ext || [0, 0, 0, 0];
      var unit = { id: id, body: { x0: x - ext[0], y0: y - ext[1], x1: x + w + ext[2], y1: y + h + ext[3] }, svg: function (tx, ty) {
        return '<g class="cv-comp" data-comp-id="' + id + '"><g transform="translate(' + r2(x + tx) + ',' + r2(y + ty) + ')">' + draw() + '</g></g>'; } };
      g.units.push(unit);
      Object.keys(terms).forEach(function (k) { var t = terms[k]; g.terms[id + '.' + k] = { x: x + t[0], y: y + t[1], dx: t[2], dy: t[3], unit: unit }; });
      return unit;
    };
    g.label = function (key, text) { g.terms[key].label = text; };
    g.name = function (unit, text, o) {   // 部品名。ふつうは本体の真下
      o = o || {};
      var fs = o.fs || 11, b = unit.body;
      g.texts.push({ text: text, fs: fs, x: o.x != null ? o.x : (b.x0 + b.x1) / 2, y: o.y != null ? o.y : b.y1 + 4 + fs, unit: unit });
    };
    return g;
  }
  function textBox(t) { var w = textWidth(t.text, t.fs) / 2; return { x0: t.x - w, x1: t.x + w, y0: t.y - t.fs * 0.88, y1: t.y + t.fs * 0.2 }; }

  var DOWN = [0, 1], LEFT = [-1, 0], RIGHT = [1, 0], UP = [0, -1];
  function dirs(names, d) { var o = {}; names.forEach(function (n) { o[n] = d; }); return o; }
  // 下向きの脚を基板へ向ける回転（左に置くなら右向き、右に置くなら左向き）
  function rotDown(z) { return z === 'L' ? 3 : 1; }

  // 種類ごとの組み立て。f=true は上下（または左右）を入れ替えた形
  var BUILD = {
    LED: { zones: 'LR', flip: true, make: function (c, z, f) {
      // 抵抗は −の脚の延長線上。＋の線は抵抗と平行にまっすぐ基板へ向かう
      var g = Group(z), k = z === 'L' ? -1 : 1, id = c.compId, yC = f ? 18 : -18;
      if (z === 'R') yC = -yC;
      g.art('wokwi-resistor', 'res_' + id, { s: 66 / 58.8, pin: '1', at: [k * 66, yC], rot: z === 'L' ? 0 : 2, dirs: { '1': LEFT, '2': RIGHT } });
      var u = g.art('wokwi-led', id, { s: 1.8, pin: 'A', at: [k * 84, 0], rot: rotDown(z), mir: f, dirs: dirs(['A', 'C'], DOWN) });
      g.label(id + '.A', '＋'); g.terms[id + '.C'].stub = g.terms['res_' + id + '.1'].stub = 6;
      g.name(u, 'LED（＋が長い足）+ 抵抗 330Ω', { x: k * 66, y: Math.max(u.body.y1 - 14, 18) + 15 });
      return g;
    } },
    BTN: { zones: 'LR', flip: true, make: function (c, z, f) {
      var g = Group(z), k = z === 'L' ? -1 : 1, id = c.compId, s = 36 / 18.8;
      var inPin = (z === 'L') !== !!f ? '1.r' : '1.l';
      var u = g.art('wokwi-pushbutton-6mm', id, { s: s, pin: inPin, at: [0, 0], rot: f ? 2 : 0, dirs: { '1.l': LEFT, '2.l': LEFT, '1.r': RIGHT, '2.r': RIGHT } });
      g.name(u, 'ボタン' + (c.pull === 'PULLUP_INT' ? '（内部プルアップ）' : ''));
      if (c.res) {   // 外付けの抵抗は、ボタンの外側（基板と反対の脚）からまっすぐ延ばす
        var y = f ? -36 : 36, r = g.art('wokwi-resistor-10k', c.res.compId, { s: 66 / 58.8, pin: '1', at: [k * 78, y], rot: z === 'L' ? 2 : 0, dirs: { '1': LEFT, '2': RIGHT } });
        g.terms[c.res.compId + '.1'].stub = 6;
        g.name(r, c.res.pull === 'PULLDOWN_EXT' ? '抵抗（プルダウン）' : '抵抗（プルアップ）', { x: k * 114 });
      }
      return g;
    } },
    POT: { zones: 'LR', make: function (c, z) {
      var g = Group(z), id = c.compId;
      var u = g.art('wokwi-potentiometer', id, { s: 1.2, pin: 'SIG', at: [0, 0], rot: rotDown(z), dirs: dirs(['GND', 'SIG', 'VCC'], DOWN) });
      g.label(id + '.SIG', 'OUT'); g.label(id + '.VCC', '3V3'); g.label(id + '.GND', 'GND'); g.name(u, '可変抵抗');
      return g;
    } },
    BUZZ: { zones: 'LR', flip: true, make: function (c, z, f) {
      var g = Group(z), id = c.compId;
      var u = g.art('wokwi-buzzer', id, { s: 1.2, pin: '2', at: [0, 0], rot: rotDown(z), mir: f, dirs: dirs(['1', '2'], DOWN) });
      g.label(id + '.1', '−'); g.label(id + '.2', '＋'); g.name(u, 'ブザー');
      return g;
    } },
    HCSR04: { zones: 'LR', make: function (c, z) {
      var g = Group(z), id = c.compId, P = ['VCC', 'TRIG', 'ECHO', 'GND'];
      var u = g.art('wokwi-hc-sr04', id, { s: 1.2, pin: 'TRIG', at: [0, 0], rot: rotDown(z), dirs: dirs(P, DOWN) });
      P.forEach(function (p) { g.label(id + '.' + p, p); }); g.name(u, '超音波センサ HC-SR04');
      return g;
    } },
    DHT22: { zones: 'LR', make: function (c, z) {
      var g = Group(z), id = c.compId, model = c.model || 'DHT22';
      // 本体に印字された型番も合わせる（DHT11 の絵は無いので、ピン配置が同じ DHT22 の絵を使う）
      var u = g.art('wokwi-dht22', id, { s: 1.25, pin: 'SDA', at: [0, 0], rot: rotDown(z), dirs: dirs(['VCC', 'SDA', 'GND'], DOWN), fix: function (s) { return s.replace(/DHT22/g, model); } });
      g.label(id + '.VCC', 'VCC'); g.label(id + '.SDA', 'DATA'); g.label(id + '.GND', 'GND'); g.name(u, '温湿度センサ ' + model);
      return g;
    } },
    SEG7: { zones: 'LR', make: function (c, z) {
      var g = Group(z), id = c.compId, dd = {};
      ['G', 'F', 'COM.2', 'A', 'B'].forEach(function (p) { dd[p] = UP; }); ['E', 'D', 'COM.1', 'C'].forEach(function (p) { dd[p] = DOWN; });
      var u = g.art('wokwi-7segment', id, { s: 1.875, pin: z === 'L' ? 'B' : 'G', at: [z === 'L' ? -12 : 12, 0], rot: 0, dirs: dd });
      Object.keys(dd).forEach(function (p) { if (!/COM/.test(p)) g.label(id + '.' + p, p); });
      g.label(id + '.COM.1', 'COM'); g.label(id + '.COM.2', 'COM');
      g.name(u, '7セグメントLED', { x: z === 'L' ? u.body.x0 - 46 : u.body.x1 + 46, y: (u.body.y0 + u.body.y1) / 2 + 4 });
      return g;
    } },
    LCD: { zones: 'RTB', make: function (c, z) {
      var g = Group(z), id = c.compId, P = ['GND', 'VCC', 'SDA', 'SCL'], s = 12 / 9.5;
      var u = g.art('wokwi-lcd1602', id, { s: s, pin: 'GND', at: [0, z === 'T' ? -138 : z === 'B' ? 42 : 0], rot: 0, dirs: dirs(P, LEFT) });
      P.forEach(function (p) { g.label(id + '.' + p, p); }); g.name(u, 'LCD1602 (I2C)');
      return g;
    } },
    CDS: { zones: 'LR', make: function (c, z) {
      var g = Group(z), id = c.compId, P = ['VCC', 'GND', 'AO'];
      var u = g.art('wokwi-photoresistor-sensor', id, { s: 1.2, pin: 'AO', at: [0, 0], rot: z === 'L' ? 0 : 2, dirs: dirs(P, RIGHT) });
      P.forEach(function (p) { g.label(id + '.' + p, p); }); g.name(u, '光センサ (CdS)');
      return g;
    } },
    SERVO: { zones: 'RL', flip: true, make: function (c, z, f) {
      var g = Group(z), id = c.compId, P = ['GND', 'V+', 'PWM'];
      // f=上下を返した形。左に置くときは左右も返して、端子を基板へ向ける
      var rot = f ? 2 : 0, mir = z === 'L' ? !f : !!f;
      var u = g.art('wokwi-servo', id, { s: 12 / 9.5, pin: 'PWM', at: [0, 0], rot: rot, mir: mir, dirs: dirs(P, LEFT) });
      P.forEach(function (p) { g.label(id + '.' + p, p); }); g.name(u, 'サーボモーター');
      return g;
    } },
    L293D: { zones: 'BLR', make: function (c, z) {
      var g = Group(z), id = c.compId, w = 144, h = 72, ox = z === 'L' ? -w - 12 : z === 'R' ? 12 : 0, oy = z === 'B' ? 12 : 0;
      var top = ['VSS', null, null, 'GNDt1', 'GNDt2', null, null, 'EN2'], bot = ['EN1', 'IN1', 'OUT1', 'GNDb1', 'GNDb2', 'OUT2', 'IN2', 'VS'], T = {};
      top.forEach(function (k, i) { if (k) T[k] = [9 + i * 18, -4, 0, -1]; });
      bot.forEach(function (k, i) { T[k] = [9 + i * 18, h + 4, 0, 1]; });
      ox -= ((ox + 9) % 6 + 6) % 6;   // 端子の x を格子に乗せる
      g.own(id, ox, oy, w, h, function () { return l293dArt(w, h); }, T);
      var NAME = { VSS: 'VCC1', GNDt1: 'GND', GNDt2: 'GND', EN1: 'EN', IN1: 'IN1', OUT1: 'OUT1', GNDb1: 'GND', GNDb2: 'GND', OUT2: 'OUT2', IN2: 'IN2', VS: 'VCC2' };
      Object.keys(NAME).forEach(function (k) { g.terms[id + '.' + k].label = NAME[k]; g.terms[id + '.' + k].small = true; });
      delete g.terms[id + '.EN2'];
      // モーターは後ろのふたを上にして、出力ピンの真下に置く。OUT1・OUT2 がまっすぐ届く
      var M = window.PYCO_ART.motor(27), mx = ox + w / 2 - M.w / 2, my = oy + h + 4 + 60;
      var m = g.own('motor_' + id, mx, my, M.w, M.h, function () { return M.svg; }, { a: [M.a, M.y, 0, -1], b: [M.b, M.y, 0, -1] }, [0, 8, 0, M.shaft]);   // 端子の金具の上も、ほかの線は通さない
      g.name(m, 'DCモーター');
      return g;
    } },
    STEPPER: { zones: 'LRB', flip: true, make: function (c, z, f) {
      var g = Group(z), id = c.compId, L = z === 'L', w = 120, h = 126, k = L ? -1 : 1;
      var ins = ['IN1', 'IN2', 'IN3', 'IN4'], mot = ['A-', 'A+', 'B+', 'B-'];
      if (f) ins.reverse();
      if (f) mot.reverse();   // 出力は入力と同じ並び（IN1 の側が OUT1＝A-）。逆にすると回る向きが変わる
      var rows = ins.concat(['VCC', 'GND']), T = {}, oy = z === 'B' ? 12 : 0, ox = L ? -w - 4 : 4;
      rows.forEach(function (n, i) { T[n] = [L ? w + 4 : -4, 18 + i * 18, L ? 1 : -1, 0]; });
      mot.forEach(function (n, i) { T['M' + n] = [L ? -4 : w + 4, 49.5 + i * 9, L ? -1 : 1, 0]; });
      var u = g.own('uln_' + id, ox, oy, w, h, function () { return ulnArt(w, h, rows, L); }, T);
      var s = 9 / 9.6, t0 = g.terms['uln_' + id + '.M' + mot[0]];
      var m = g.art('wokwi-stepper-motor', 'stp_' + id, { s: s, pin: mot[0], at: [t0.x + k * 36, t0.y], rot: L ? 3 : 1, mir: L ? !f : !!f, dirs: dirs(mot, DOWN) });
      g.name(u, 'ドライバ ULN2003'); g.name(m, 'ステッピングモーター 28BYJ-48');
      return g;
    } },
    EXTPWR: { zones: 'LRB', flip: false, make: function (c, z) {
      // 卓上の安定化電源。線は前面の端子から下へ抜けるので、部品名は箱の上に書く
      var g = Group(z), S = window.PYCO_ART.psu(window.PYCO_ART.PSU_VOLT);
      var u = g.own(c.compId, z === 'L' ? -S.w : 0, 22, S.w, S.h, function () { return S.svg; }, { '+': [S.a, S.y, 0, 1], '-': [S.b, S.y, 0, 1] });
      u.front = S.h - S.y + 10;   // 端子から下＝自分の線が箱の前を通ってよい帯
      g.terms[c.compId + '.+'].stub = g.terms[c.compId + '.-'].stub = 30;
      g.name(u, S.name, { y: 16 });
      return g;
    } }
  };
  BUILD.GHOST = { zones: 'LR', make: function (c, z) {
    var g = Group(z);
    var u = g.own(c.compId, z === 'L' ? -80 : 0, -20, 80, 40, function () {
      return '<rect width="80" height="40" rx="6" fill="' + PAL.ghost + '" stroke="' + PAL.ghostLine + '" stroke-width="1.5" stroke-dasharray="4 3"/>'; }, {});
    g.name(u, c.type);
    return g;
  } };

  // ---- 自作の絵 ----
  function ulnArt(w, h, rows, L) {
    var s = '<rect width="' + w + '" height="' + h + '" rx="6" fill="#1f5fbf" stroke="#143f80" stroke-width="2"/>' +
      '<rect x="' + (w / 2 - 17) + '" y="30" width="34" height="66" rx="2" fill="#17171c"/><text x="' + (w / 2) + '" y="66" transform="rotate(-90 ' + (w / 2) + ' 63)" fill="#c9cdd3" font-size="9" font-weight="bold" text-anchor="middle">ULN2003</text>';
    rows.forEach(function (n, i) {
      var y = 18 + i * 18;
      s += '<rect x="' + (L ? w - 1 : -9) + '" y="' + (y - 4) + '" width="10" height="8" rx="1.5" fill="#e6c14e" stroke="#a6841f"/>' +
        '<text x="' + (L ? w - 9 : 9) + '" y="' + (y + 3) + '" fill="#e8f0ff" font-size="8.5" font-weight="bold" text-anchor="' + (L ? 'end' : 'start') + '">' + (n === 'VCC' ? '＋' : n === 'GND' ? '−' : n) + '</text>';
    });
    s += '<rect x="' + (L ? -2 : w - 14) + '" y="43" width="16" height="40" rx="2" fill="#f3f0ea" stroke="#b6b0a4"/>';
    for (var i = 0; i < 4; i++) s += '<rect x="' + (L ? -8 : w) + '" y="' + (47 + i * 9) + '" width="8" height="5" rx="1" fill="#d9b24a" stroke="#a6841f" stroke-width="0.8"/>';   // モーター側の4本
    return s;
  }
  function l293dArt(w, h) {
    var s = '', i;
    for (i = 0; i < 8; i++) [-8, h].forEach(function (y) { s += '<rect x="' + (9 + i * 18 - 3) + '" y="' + y + '" width="6" height="8" rx="1" fill="#c9cdd3" stroke="#8b9098" stroke-width="0.6"/>'; });
    return s + '<rect width="' + w + '" height="' + h + '" rx="4" fill="#2b2e34" stroke="#17191d" stroke-width="1.5"/><path d="M0 ' + (h / 2 - 8) + ' a8 8 0 0 1 0 16" fill="#454a52"/><circle cx="12" cy="' + (h - 10) + '" r="2.5" fill="#d7dadf"/>' +
      '<text x="' + (w / 2) + '" y="' + (h / 2) + '" fill="#e6e8eb" font-size="14" font-weight="bold" text-anchor="middle">L293D</text><text x="' + (w / 2) + '" y="' + (h / 2 + 15) + '" fill="#b4bac2" font-size="9.5" text-anchor="middle">モータードライバ</text>';
  }

  // ============================================================
  //  つなぐ相手（配線表）。端子の候補が複数あるのは、部品の中でつながっている脚どうし
  //    a/b : 端子キー・'gp:15'・'gnd'・'3v3'・'vbus'・'vext' の配列。net は同じ電位の線の名前
  // ============================================================
  function netOf(pin) { return pin.gp != null ? 'gp:' + parseInt(pin.gp) : pin.gnd ? 'gnd' : pin.v3v3 ? '3v3' : pin.vbus ? 'vbus' : 'vext'; }
  function wiresOf(c, hasBat) {
    var id = c.compId, P = c.pins, W = [];
    function w(suf, a, net, b) { W.push({ id: id + ':' + suf, a: [].concat(a), b: b ? [].concat(b) : [net], net: net }); }
    function k(p) { return id + '.' + p; }
    switch (c.type) {
      case 'LED':
        w('A', k('A'), netOf(P.A)); w('C', k('C'), 'gnd:' + id, 'res_' + id + '.1'); w('GND', 'res_' + id + '.2', 'gnd'); break;
      case 'BTN':
        w('SIG', [k('2.r'), k('2.l')], netOf(P.SIG)); w(P.VCC.gnd ? 'GND' : 'VCC', [k('1.r'), k('1.l')], netOf(P.VCC));
        if (c.res) {
          var r = c.res.compId, R = c.res.pins, g = R.A.gp != null ? R.A : R.B, o = R.A.gp != null ? R.B : R.A;
          W.push({ id: r + ':GP', a: [r + '.1'], b: [k('2.r'), k('2.l'), netOf(g)], net: netOf(g), near: true });
          W.push({ id: r + (o.v3v3 ? ':V' : ':G'), a: [r + '.2'], b: [netOf(o)], net: netOf(o) });
        }
        break;
      case 'POT': w('VCC', k('VCC'), '3v3'); w('GND', k('GND'), 'gnd'); w('SIG', k('SIG'), netOf(P.SIG)); break;
      case 'BUZZ': w('GND', k('1'), 'gnd'); w('SIG', k('2'), netOf(P.SIG)); break;
      case 'HCSR04': w('VCC', k('VCC'), '3v3'); w('GND', k('GND'), 'gnd'); w('TRIG', k('TRIG'), netOf(P.TRIG)); w('ECHO', k('ECHO'), netOf(P.ECHO)); break;
      case 'DHT22': w('VCC', k('VCC'), '3v3'); w('GND', k('GND'), 'gnd'); w('SIG', k('SDA'), netOf(P.SIG)); break;
      case 'SEG7':
        w('COM', [k('COM.1'), k('COM.2')], 'gnd');
        ['A', 'B', 'C', 'D', 'E', 'F', 'G'].forEach(function (s) { if (P[s]) w(s, k(s), netOf(P[s])); }); break;
      case 'LCD': w('GND', k('GND'), 'gnd'); w('VCC', k('VCC'), '3v3'); w('SDA', k('SDA'), netOf(P.SDA)); w('SCL', k('SCL'), netOf(P.SCL)); break;
      case 'CDS': w('VCC', k('VCC'), '3v3'); w('GND', k('GND'), 'gnd'); w('SIG', k('AO'), netOf(P.SIG)); break;
      case 'SERVO': w('PWM', k('PWM'), netOf(P.PWM)); if (hasBat) w('V+', k('V+'), 'vext'); w('GND', k('GND'), 'gnd'); break;
      case 'L293D':
        w('IN1', k('IN1'), netOf(P.IN1)); w('IN2', k('IN2'), netOf(P.IN2)); w('GND', [k('GNDt1'), k('GNDt2'), k('GNDb1'), k('GNDb2')], 'gnd');
        w('EN', k('EN1'), P.EN && P.EN.gp != null ? netOf(P.EN) : 'vbus'); w('VS', k('VS'), 'vext'); w('VSS', k('VSS'), 'vbus');   // VCC2=モーター用の外部電源、VCC1=Pico の VBUS（5V）
        w('OUT1', k('OUT1'), id + ':o1', 'motor_' + id + '.a'); w('OUT2', k('OUT2'), id + ':o2', 'motor_' + id + '.b'); break;
      case 'STEPPER':
        ['IN1', 'IN2', 'IN3', 'IN4'].forEach(function (s) { w(s, 'uln_' + k(s), netOf(P[s])); });
        w('VCC', 'uln_' + k('VCC'), 'vext'); w('GND', 'uln_' + k('GND'), 'gnd');
        ['A-', 'A+', 'B+', 'B-'].forEach(function (m) { w('M' + m, 'uln_' + k('M' + m), id + ':m' + m, 'stp_' + k(m)); }); break;
      case 'EXTPWR': w('-', k('-'), 'gnd'); break;
    }
    return W;
  }

  // ============================================================
  //  置き方を決める
  //
  //  部品ごとに「置く場所（左・右・下・上）×向き」の形を用意し、1つずつ変えてみて、
  //  線の長さ・曲がり・交差の見積もりがいちばん小さくなる組み合わせを選ぶ。
  //  縦の位置は、信号の線がピンからまっすぐ届く高さを希望として、重ならないように詰める。
  // ============================================================
  var G = 6, CHIP_FS = 8.6, PIN_FS = 7.4;
  function snap(v) { return Math.round(v / G) * G; }
  function unite(a, b) { return a ? { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) } : { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 }; }
  function shift(b, x, y) { return { x0: b.x0 + x, y0: b.y0 + y, x1: b.x1 + x, y1: b.y1 + y }; }
  function hit(a, b, m) { return a.x0 < b.x1 + m && b.x0 < a.x1 + m && a.y0 < b.y1 + m && b.y0 < a.y1 + m; }

  function makeForms(c, hasBat) {
    var B = BUILD[c.type] || BUILD.GHOST, ws = wiresOf(c, hasBat), out = [];
    B.zones.split('').forEach(function (z) {
      (B.flip ? [false, true] : [false]).forEach(function (f) {
        var g;
        try { g = B.make(c, z, f); } catch (e) { g = BUILD.GHOST.make(c, 'L'); ws = []; }
        g.box = null;
        g.units.forEach(function (u) { g.box = unite(g.box, u.body); });
        g.texts.forEach(function (t) { g.box = unite(g.box, textBox(t)); });
        // 上下に出る端子は、名札とその先で線が曲がる場所も部品の高さに入れる（となりの部品で出口がふさがらないように）
        ws.forEach(function (w) { w.a.forEach(function (k) {
          var t = g.terms[k]; if (!t || !t.dy || !t.label) return;
          var q = chipFor(t, t.label, t.small ? 5.6 : PIN_FS, t.small ? 8.5 : 10, 4); g.box = unite(g.box, { x0: q.x0, y0: q.y0 - (t.dy < 0 ? 6 : 0), x1: q.x1, y1: q.y1 + (t.dy > 0 ? 6 : 0) });
        }); });
        out.push({ c: c, zone: g.zone, g: g, wires: ws });
      });
    });
    return out;
  }
  // 信号のピンと反対の側に置いた部品の線の数（基板を回りこむ線は追いにくいので、置き方を比べるときに減点する）
  function farPins(pico, forms) {
    var n = 0;
    forms.forEach(function (f) {
      if (f.zone !== 'L' && f.zone !== 'R') return;
      f.wires.forEach(function (w) { if (w.net.indexOf('gp:') === 0 && !w.near && pinsOf(pico, w.net).every(function (p) { return (p.side === 'left') !== (f.zone === 'L'); })) n++; });
    });
    return n;
  }
  function pinsOf(pico, name) {   // 配線表の相手 → Pico のピン
    if (name === 'gnd') return pico.gndLeft.concat(pico.gndRight);
    var p = pico.pinPos[name === '3v3' ? '3V3' : name === 'vbus' ? 'VBUS' : name.replace('gp:', 'GP')];
    return p ? [p] : [];
  }

  // 形の組 → 置き場所。上から順に詰め、希望の高さからのずれの中央値で寄せる
  function place(pico, forms) {
    var pos = [], lanes = { L: 2, R: 2 };
    function isMod(n) { return n !== 'gnd' && n !== '3v3' && n !== 'vbus' && n !== 'vext'; }
    ['L', 'R'].forEach(function (z) {
      var side = z === 'L' ? 'left' : 'right', items = [];
      forms.forEach(function (f, i) {
        if (f.zone !== z) return;
        var want = [], any = [];
        f.wires.forEach(function (w) {
          var t = f.g.terms[w.a[0]]; if (!t) return;
          pinsOf(pico, w.b[w.b.length - 1]).forEach(function (p) {
            if (w.net !== 'gnd') lanes[z]++;
            if (!isMod(w.net)) return;
            if (p.side === side) want.push(p.y - t.y);
            else any.push((p.y < pico.cy ? pico.topY - 10 : pico.botY - 60) - t.y);
          });
        });
        if (!want.length) want = any.length ? any : [(f.c.type === 'EXTPWR' ? pico.botY - 40 : pico.cy) - (f.g.box.y0 + f.g.box.y1) / 2];
        want.sort(function (a, b) { return a - b; });
        items.push({ i: i, f: f, y: want[(want.length - 1) >> 1], key: want[(want.length - 1) >> 1] + (f.g.box.y0 + f.g.box.y1) / 2 });
      });
      items.sort(function (a, b) { return a.key - b.key || a.i - b.i; });
      var blocks = [];
      items.forEach(function (it) {
        var b = { list: [it], off: [0], w: [it.y] };
        blocks.push(b);
        for (;;) {
          var n = blocks.length; if (n < 2) break;
          var p = blocks[n - 2], q = blocks[n - 1];
          var pl = p.list[p.list.length - 1], po = p.off[p.off.length - 1], need = pl.f.g.box.y1 - q.list[0].f.g.box.y0 + 24;
          if (med(p.w) + po + need <= med(q.w) + 0.01) break;
          q.list.forEach(function (x, k) { p.list.push(x); p.off.push(po + need + q.off[k]); p.w.push(q.w[k] - po - need); });
          blocks.pop();
        }
      });
      blocks.forEach(function (b) { var y0 = med(b.w); b.list.forEach(function (it, k) { pos[it.i] = { y: snap(y0 + b.off[k]) }; }); });
    });
    function med(a) { a = a.slice().sort(function (x, y) { return x - y; }); return a[(a.length - 1) >> 1]; }
    function cin(n) { return snap(66 + 12 * Math.min(8, Math.max(2, Math.ceil(n * 0.6)))); }
    forms.forEach(function (f, i) {
      if (f.zone === 'L') pos[i].x = snap(pico.leftX) - cin(lanes.L); else if (f.zone === 'R') pos[i].x = snap(pico.rightX) + cin(lanes.R);
    });
    // 下と上は、左右の列にぶつからない高さまで離す
    var boxes = []; forms.forEach(function (f, i) { if (pos[i]) boxes.push(shift(f.g.box, pos[i].x, pos[i].y)); });
    var row = []; forms.forEach(function (f, i) { if (f.zone === 'B') row.push(i); });
    row.sort(function (a, b) { return (forms[a].c.type === 'EXTPWR' ? 0 : 1) - (forms[b].c.type === 'EXTPWR' ? 0 : 1) || a - b; });
    var tw = row.reduce(function (s, i) { return s + forms[i].g.box.x1 - forms[i].g.box.x0 + 54; }, -54), x = pico.cx - tw / 2;
    row.forEach(function (i) {
      var b = forms[i].g.box, p = { x: snap(x - b.x0), y: snap(pico.botY + 48) };
      while (boxes.some(function (q) { return hit(shift(b, p.x, p.y), q, 30); })) p.y += G;
      pos[i] = p; boxes.push(shift(b, p.x, p.y)); x += b.x1 - b.x0 + 54;
    });
    forms.forEach(function (f, i) {
      if (f.zone !== 'T') return;
      var p = { x: snap(pico.leftX - 6), y: snap(pico.topY - 36) };
      while (boxes.some(function (q) { return hit(shift(f.g.box, p.x, p.y), q, 30); })) p.y -= G;
      pos[i] = p; boxes.push(shift(f.g.box, p.x, p.y));
    });
    return { pos: pos, boxes: boxes };
  }

  // 線を引く前の見積もり（置き方どうしを比べるためのもの）
  function estimate(pico, forms) {
    var P = place(pico, forms), sum = 0, rows = { left: [], right: [] }, far3 = 0, bat = null, all = unite(pico.box, pico.box);
    P.boxes.forEach(function (b) { all = unite(all, b); });
    forms.forEach(function (f, i) { var t = f.g.terms['extpwr.+']; if (t) bat = { x: t.x + P.pos[i].x, y: t.y + P.pos[i].y }; });
    forms.forEach(function (f, i) {
      f.wires.forEach(function (w) {
        if (w.near || f.g.terms[w.b[0]]) return;
        var best = Infinity, row = null;
        w.a.forEach(function (k) {
          var t = f.g.terms[k], x = t.x + P.pos[i].x, y = t.y + P.pos[i].y;
          if (w.net === 'vext') { if (bat) best = Math.min(best, (Math.abs(x - bat.x) + Math.abs(y - bat.y)) / G * 10 + 100); return; }
          pinsOf(pico, w.net).forEach(function (p) {
            var s = p.side === 'left' ? -1 : 1, px = p.x + s * 36, c, r = null;
            if ((x - pico.cx) * s > 70 && f.zone !== 'B' && f.zone !== 'T') {          // 同じ側
              c = (Math.abs(x - px) + Math.abs(y - p.y)) / G * 10 + (Math.abs(y - p.y) > 3 ? 84 : 0) + (t.dx === -s ? 0 : 84);
              r = { y: y, p: p.y, net: w.net, side: p.side };
            } else if (f.zone === 'B' || f.zone === 'T') {
              c = (Math.abs(x - px) + Math.abs(y - p.y)) / G * 10 + 100;
            } else {                                                                     // 反対側へ回りこむ
              var up = Math.max(0, y - pico.topY) + Math.max(0, p.y - pico.topY), dn = Math.max(0, pico.botY - y) + Math.max(0, pico.botY - p.y);
              c = (Math.min(up, dn) + 40 + Math.abs(x - px)) / G * 10 + 480;
            }
            if (c < best) { best = c; row = r; }
          });
        });
        if (w.net === '3v3' && !row) { best *= far3 ? 0.35 : 1; far3 = 1; }
        if (best < Infinity) sum += best;
        if (row) rows[row.side].push(row);
      });
    });
    ['left', 'right'].forEach(function (s) {
      var r = rows[s];
      for (var i = 0; i < r.length; i++) for (var j = i + 1; j < r.length; j++)
        if (r[i].net !== r[j].net && (r[i].y - r[j].y) * (r[i].p - r[j].p) < 0) sum += 240;
    });
    return sum + (all.y1 - all.y0) * 1.7 + (all.x1 - all.x0) * 1.4;
  }

  // 見積もりのよい順に最大 keep 通りの置き方を返す
  function arrange(pico, comps, keep) {
    var hasBat = comps.some(function (c) { return c.type === 'EXTPWR'; });
    var all = comps.map(function (c) { return makeForms(c, hasBat); }), found = {}, n = comps.length;
    function cost(sel) {
      var k = sel.join(','); if (k in found) return found[k];
      return (found[k] = estimate(pico, sel.map(function (s, i) { return all[i][s]; })));
    }
    function sidePins(c, z) {   // その側にある信号ピンの数
      var m = 0; Object.keys(c.pins).forEach(function (k) { var p = c.pins[k] && c.pins[k].gp != null && pico.pinPos['GP' + parseInt(c.pins[k].gp)]; if (p && (p.side === 'left') === (z === 'L')) m++; });
      return m;
    }
    var start = all.map(function (fs, i) {
      var b = 0, bs = -1;
      fs.forEach(function (f, k) { var s = sidePins(comps[i], f.zone); if ((f.zone === 'L' || f.zone === 'R') && s > bs) { bs = s; b = k; } });
      return b;
    });
    var cur = cost(start), sel = start.slice();
    for (var r = 0; r < 4; r++) {
      var moved = false;
      for (var i = 0; i < n; i++) {
        var b0 = sel[i], b = b0;
        for (var k = 0; k < all[i].length; k++) { sel[i] = k; var c = cost(sel); if (c < cur - 1e-6) { cur = c; b = k; } }
        sel[i] = b; if (b !== b0) moved = true;
      }
      // 2つ同時に変えて初めて良くなる組（電源とモーターなど）
      if (n <= 7) for (i = 0; i < n; i++) for (var j = i + 1; j < n; j++) {
        var bi = sel[i], bj = sel[j], pi = bi, pj = bj;
        for (var a = 0; a < all[i].length; a++) for (var d = 0; d < all[j].length; d++) { sel[i] = a; sel[j] = d; c = cost(sel); if (c < cur - 1e-6) { cur = c; pi = a; pj = d; moved = true; } }
        sel[i] = pi; sel[j] = pj;
      }
      if (!moved) break;
    }
    return Object.keys(found).sort(function (a, b) { return found[a] - found[b] || (a < b ? -1 : 1); }).slice(0, keep).map(function (k) {
      var f = k === '' ? [] : k.split(',').map(function (s, i) { return all[i][+s]; });
      return { forms: f, pos: place(pico, f).pos, est: found[k], key: k };
    });
  }

  // ============================================================
  //  置いた部品を配線問題にして解く
  // ============================================================
  function solve(pico, lay, overrides, effort) {
    var obs = [], terms = {}, units = [], texts = [], chips = [], wires = [], fixed = [];
    function ov(id) { var o = overrides[id]; return { x: snap((o && o.dx) || 0), y: snap((o && o.dy) || 0) }; }
    lay.forms.forEach(function (f, i) {
      var base = lay.pos[i], main = ov(f.c.compId);
      f.g.units.forEach(function (u) {
        var o = ov(u.id), x = base.x + o.x, y = base.y + o.y;
        if (u.id !== f.c.compId) { x += main.x; y += main.y; }   // 組の片方をつかんでも、主役を動かせば一緒に動く
        units.push({ id: u.id, u: u, x: x, y: y, body: shift(u.body, x, y) }); u._at = { x: x, y: y };
        obs.push(Object.assign(shift(u.body, x, y), { pad: 5 }));
      });
      f.g.texts.forEach(function (t) { var q = { text: t.text, fs: t.fs, x: t.x + t.unit._at.x, y: t.y + t.unit._at.y }; texts.push(q); obs.push(Object.assign(textBox(q), { pad: 3 })); });
      var used = {};
      f.wires.forEach(function (w) { w.a.concat(w.b).forEach(function (k) { used[k] = 1; }); });
      if (f.g.terms['extpwr.+']) used['extpwr.+'] = 1;
      Object.keys(f.g.terms).forEach(function (k) {
        var t = f.g.terms[k], q = terms[k] = { x: t.x + t.unit._at.x, y: t.y + t.unit._at.y, dx: t.dx, dy: t.dy, stub: t.stub || 12, key: k };
        if (t.label && used[k]) { var c = chipFor(q, t.label, t.small ? 5.6 : PIN_FS, t.small ? 8.5 : 10, 4); c.key = k; q.stub = Math.ceil(((t.dx ? c.x1 - c.x0 : c.y1 - c.y0) + 8) / G) * G; chips.push(c); obs.push(Object.assign({ pad: 1 }, { x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1 })); }
      });
    });
    obs.push(Object.assign({ pad: 5 }, { x0: pico.box.x0, y0: pico.box.y0, x1: pico.box.x1, y1: pico.box.y1 }));
    function pinTerm(p, name, cost) { return { x: p.x, y: p.y, dx: p.side === 'left' ? -1 : 1, dy: 0, stub: Math.ceil((textWidth(name, CHIP_FS) + 11) / G) * G, cost: cost || 0, key: 'pico', name: name, pin: p }; }
    function ends(list) {
      var out = [];
      list.forEach(function (k) {
        if (terms[k]) out.push(terms[k]);
        else if (k === 'vext') { if (terms['extpwr.+']) out.push(terms['extpwr.+']); }
        else pinsOf(pico, k).forEach(function (p) { out.push(pinTerm(p, k === 'gnd' ? 'GND' : k === '3v3' ? '3V3' : k === 'vbus' ? 'VBUS' : k.replace('gp:', 'GP'))); });
      });
      return out;
    }
    var netUse = {}, seenPin = {};
    lay.forms.forEach(function (f) {
      f.wires.forEach(function (w) {
        var a = ends(w.a), b = ends(w.b); if (!a.length || !b.length) return;
        netUse[w.net] = (netUse[w.net] || 0) + 1;
        b.forEach(function (t) { if (t.pin) { var key = t.name + '@' + t.pin.side + t.pin.y; if (!seenPin[key]) { seenPin[key] = 1; var c = chipFor(t, t.name, CHIP_FS, 13, 2); obs.push({ x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1, pad: 1 }); } } });
        // 1本ずつまっすぐ向かい合う線（ドライバ→モーターの4本など）は探すまでもない
        if (a.length === 1 && b.length === 1 && b[0].key !== 'pico' && a[0].dx && a[0].dx === -b[0].dx && Math.abs(a[0].y - b[0].y) < 0.6 && (b[0].x - a[0].x) * a[0].dx > 0 && Math.abs(b[0].x - a[0].x) < 40) {
          fixed.push({ w: w, a: a[0], b: b[0] });
          obs.push({ x0: Math.min(a[0].x, b[0].x), x1: Math.max(a[0].x, b[0].x), y0: a[0].y - 3, y1: a[0].y + 3, pad: 3 });
          return;
        }
        wires.push({ id: w.id, net: w.net, from: a, to: b, leaf: !!w.near });
      });
    });
    wires.forEach(function (w) { if (netUse[w.net] > 1) w.join = w.net === 'gnd' ? 30 : 0; });
    var bd = null;
    obs.forEach(function (o) { bd = unite(bd, o); });
    var m = 48 + Math.min(60, wires.length * 4);
    var sol = window.PYCO_ROUTER.route({ step: G, obstacles: obs, bounds: { x0: bd.x0 - m, y0: bd.y0 - m, x1: bd.x1 + m, y1: bd.y1 + m }, wires: wires, effort: effort });
    sol.units = units; sol.texts = texts; sol.chips = chips; sol.wires = wires; sol.fixed = fixed; sol.box = bd;
    return sol;
  }

  // ============================================================
  //  組み立て（置き方 → 配線 → 描画用データ）
  // ============================================================
  var _cache = {}, _cacheKeys = [];   // ブロックを動かしただけで回路が同じなら、前の答えを使う
  function memo(key, off, make) {
    if (!off && _cache[key]) return _cache[key];
    var v = make();
    _cache[key] = v; _cacheKeys.push(key);
    if (_cacheKeys.length > 24) delete _cache[_cacheKeys.shift()];
    return v;
  }
  function pairUp(comps) {   // ボタンと、そのプルアップ／プルダウン抵抗を1組にする
    var res = {}; comps.forEach(function (c) { if (c.type === 'RES') res[c.compId.replace(/^resp[ud]/, '')] = c; });
    return comps.filter(function (c) { return c.type !== 'RES'; }).map(function (c) {
      var r = c.type === 'BTN' && res[c.compId.replace(/^btn/, '')]; if (!r) return c;
      var o = {}; for (var k in c) o[k] = c[k]; o.res = r; return o;
    });
  }

  function buildCircuit(pico0, pico, comps, overrides, wireOverrides, noCache) {
    var groups = pairUp(comps), sig = JSON.stringify(groups);
    // 置き方は部品の組だけで決める（部品をドラッグしても、ほかの部品は動かない）
    var lay = memo('L' + sig, noCache, function () {
      var c = arrange(pico0, groups, groups.length > 8 ? 2 : groups.length > 4 ? 3 : 4), best = null;
      if (c.length < 2) return c[0];
      c.forEach(function (l) { var s = solve(pico0, l, {}, 0); l.cost = s.cost + (s.box.y1 - s.box.y0) * 1.7 + (s.box.x1 - s.box.x0) * 1.4 + farPins(pico0, l.forms) * 400; if (!best || l.cost < best.cost) best = l; });
      return best;
    });
    var sol = memo('R' + sig + JSON.stringify(overrides), noCache, function () { return solve(pico, lay, overrides, 1); });

    // ---- 線の形 ----
    var lines = [], usedPins = {};
    sol.wires.forEach(function (w) {
      var p = sol.paths[w.id]; if (!p) return;
      var t = p.to;
      if (t && t.pin) usedPins[t.name + '@' + t.pin.side + t.pin.y] = t;
      lines.push({ id: w.id, net: w.net, pts: p.pts.map(function (q) { return { x: q.x, y: q.y }; }), joins: p.joins, a: p.from.key, b: t ? (t.pin ? t.name : t.key) : p.joins });
    });
    sol.fixed.forEach(function (f) { lines.push({ id: f.w.id, net: f.w.net, pts: [{ x: f.a.x, y: f.a.y }, { x: f.b.x, y: f.a.y }], joins: null, a: f.a.key, b: f.b.key }); });
    // 線のドラッグ：いちばん長い縦の区間（両端が横の線）を左右へずらす
    lines.forEach(function (L) {
      var best = -1, bl = 0;
      for (var i = 1; i < L.pts.length - 2; i++) { var d = Math.abs(L.pts[i + 1].y - L.pts[i].y); if (Math.abs(L.pts[i].x - L.pts[i + 1].x) < 0.1 && d > bl) { bl = d; best = i; } }
      if (best < 0) return;
      var o = wireOverrides[L.id], dx = o && typeof o.chDx === 'number' ? o.chDx : 0;
      L.pts[best].x += dx; L.pts[best + 1].x += dx; L.ch = L.pts[best].x;
    });

    // ---- 電気の点検（配線の結果から組み立てたつながりで確かめる）----
    var net = NetGraph(), checks = [];
    lines.forEach(function (L) { net.union('n:' + L.net, 't:' + L.a); if (L.b && !L.joins) net.union('n:' + L.net, 't:' + L.b); });
    groups.forEach(function (c) {
      var ws = wiresOf(c, comps.some(function (q) { return q.type === 'EXTPWR'; }));
      ws.forEach(function (w) {
        var L = lines.filter(function (l) { return l.id === w.id; })[0];
        var goal = w.b.length === 1 && /^(gp:|gnd$|3v3$|vbus$|vext$)/.test(w.b[0]) ? { gnd: 'GND', '3v3': '3V3', vbus: 'VBUS', vext: 'extpwr.+' }[w.b[0]] || w.b[0].replace('gp:', 'GP') : null;
        checks.push({ comp: c.compId, rule: w.id + ' → ' + w.b.join('/'), ok: !!L && w.a.indexOf(L.a) >= 0 && (goal ? net.conn('t:' + L.a, 't:' + goal) : true), detail: '' });
      });
      if (!BUILD[c.type]) checks.push({ comp: c.compId, rule: 'プレースホルダ（アート未取得）', ok: false, detail: '' });
    });
    ['GND|3V3', 'GND|extpwr.+', '3V3|extpwr.+', 'VBUS|GND', 'VBUS|3V3', 'VBUS|extpwr.+'].forEach(function (p) { p = p.split('|'); checks.push({ comp: '電源', rule: p.join('と') + 'は短絡しない', ok: !net.conn('t:' + p[0], 't:' + p[1]), detail: '' }); });

    return { lay: lay, sol: sol, lines: lines, usedPins: usedPins, checks: checks, groups: groups };
  }

  // ---- 色：ネットごとに1色 ----
  function netColors(lines) {
    var map = {}, n = 0;
    lines.forEach(function (L) {
      var k = L.net; if (map[k]) return;
      map[k] = k === 'gnd' || k.indexOf('gnd:') === 0 ? PAL.gnd : k === '3v3' ? PAL.v : k === 'vbus' ? PAL.vbus : k === 'vext' ? PAL.vext : PAL.sig[n++ % PAL.sig.length];
    });
    return map;
  }
  function roundPath(pts, r, joints) {   // joints=枝が合わさる点。そこの角は丸めない（丸めると枝の端が線から離れる）
    var d = 'M' + r2(pts[0].x) + ',' + r2(pts[0].y);
    for (var i = 1; i < pts.length - 1; i++) {
      var a = pts[i - 1], b = pts[i], c = pts[i + 1];
      var l1 = Math.hypot(b.x - a.x, b.y - a.y) || 1, l2 = Math.hypot(c.x - b.x, c.y - b.y) || 1, q = Math.min(r, l1 / 2, l2 / 2);
      if (joints.some(function (p) { return Math.hypot(p.x - b.x, p.y - b.y) < r + 1; })) q = 0;
      d += ' L' + r2(b.x - (b.x - a.x) / l1 * q) + ',' + r2(b.y - (b.y - a.y) / l1 * q) + ' Q' + r2(b.x) + ',' + r2(b.y) + ' ' + r2(b.x + (c.x - b.x) / l2 * q) + ',' + r2(b.y + (c.y - b.y) / l2 * q);
    }
    var e = pts[pts.length - 1];
    return d + ' L' + r2(e.x) + ',' + r2(e.y);
  }
  function drawWires(lines) {
    var col = netColors(lines), nets = [], out = [], done = [], crosses = [];
    lines.forEach(function (L) { if (nets.indexOf(L.net) < 0) nets.push(L.net); });
    // 電源・GND を下に、信号を上に
    nets.sort(function (a, b) { function z(n) { return n === 'gnd' ? 0 : n === '3v3' ? 1 : n === 'vbus' ? 2 : n === 'vext' ? 3 : 4; } return z(a) - z(b) || nets.indexOf(a) - nets.indexOf(b); });
    function segs(L) { var s = []; for (var i = 1; i < L.pts.length; i++) s.push([L.pts[i - 1], L.pts[i]]); return s; }
    nets.forEach(function (n) {
      var mine = lines.filter(function (L) { return L.net === n; });
      // 交わる所は下の線を少し切って、つながっていないことを見せる
      mine.forEach(function (L) { segs(L).forEach(function (s) { done.forEach(function (D) { segs(D).forEach(function (t) {
        var sh = Math.abs(s[0].y - s[1].y) < 0.1, th = Math.abs(t[0].y - t[1].y) < 0.1; if (sh === th) return;
        var h = sh ? s : t, v = sh ? t : s, x = v[0].x, y = h[0].y;
        if (x <= Math.min(h[0].x, h[1].x) + 1 || x >= Math.max(h[0].x, h[1].x) - 1 || y <= Math.min(v[0].y, v[1].y) + 1 || y >= Math.max(v[0].y, v[1].y) - 1) return;
        crosses.push(L.id + '×' + D.id);
        out.push('<path d="M' + r2(x - (sh ? 6 : 0)) + ',' + r2(y - (sh ? 0 : 6)) + (sh ? ' h12' : ' v12') + '" stroke="' + PAL.paper + '" stroke-width="8.5" fill="none"/>');
      }); }); }); });
      var joints = mine.filter(function (L) { return L.joins; }).map(function (L) { return L.pts[L.pts.length - 1]; });
      mine.forEach(function (L) {
        var d = roundPath(L.pts, 6, joints), c = col[n], a = L.pts[0], b = L.pts[L.pts.length - 1];
        var da = L.ch == null ? '' : ' data-x1="' + r2(a.x) + '" data-y1="' + r2(a.y) + '" data-x2="' + r2(b.x) + '" data-y2="' + r2(b.y) + '" data-wrap="0" data-ch="' + r2(L.ch) + '"';
        out.push('<g class="cv-wire" data-wire-id="' + L.id + '" data-net="' + esc(n) + '"' + da + '>' +
          '<path class="cv-wire-hit" d="' + d + '" fill="none" stroke="transparent" stroke-width="13" pointer-events="stroke"/>' +
          '<path class="cv-wire-line" d="' + d + '" fill="none" stroke="' + c + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
          '<circle cx="' + r2(a.x) + '" cy="' + r2(a.y) + '" r="3" fill="' + c + '"/><circle cx="' + r2(b.x) + '" cy="' + r2(b.y) + '" r="' + (L.joins ? 4.2 : 3) + '" fill="' + c + '"/></g>');
        done.push(L);
      });
    });
    return { svg: out.join('\n'), crosses: crosses };
  }

  // ============================================================
  //  メイン: generateCircuitSVG
  // ============================================================
  function message(t) {
    return { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="420" height="120" viewBox="0 0 420 120"><text x="20" y="60" fill="#c0392b" font-size="14">' + t + '</text></svg>', compCount: 0, wireCount: 0 };
  }
  window.generateCircuitSVG = function (workspace, options) {
    options = options || {};
    setPalette(!!options.dark);   // 画面のテーマに合わせる
    var overrides = options.overrides || {}, wireOverrides = options.wireOverrides || {};
    var parsed = parseBlocks(workspace), comps = parsed.comps;
    if (!window.PYCO_ROUTER) return message('circuit_router.js が読み込まれていません');
    var po = overrides['__pico__'] || {};
    var pico0 = placePico(0, 0), pico = placePico(snap(po.dx || 0), snap(po.dy || 0));
    if (!pico) return message('circuit_parts_data.js が読み込まれていません');

    var C = buildCircuit(pico0, pico, comps, overrides, wireOverrides, options.noCache);
    var wiresOut = drawWires(C.lines), labels = [], labelBoxes = [], b = unite(pico.box, pico.box);
    Object.keys(C.usedPins).forEach(function (k) { var c = chipFor(C.usedPins[k], C.usedPins[k].name, CHIP_FS, 13, 2); labels.push(chipSvg(c)); b = unite(b, c); labelBoxes.push({ bbox: c, bg: true, chip: true, kind: 'chip' }); });
    var usedTerm = {}; C.lines.forEach(function (L) { usedTerm[L.a] = 1; usedTerm[L.b] = 1; });
    C.sol.chips.forEach(function (c) { if (!usedTerm[c.key]) return; labels.push(chipSvg(c)); labelBoxes.push({ bbox: c, bg: true, chip: true, kind: 'pinlbl' }); });
    C.sol.texts.forEach(function (t) { var q = textBox(t); labels.push(label(t.x, t.y, t.text, { fs: t.fs, weight: 'bold' })); b = unite(b, q); labelBoxes.push({ bbox: q, bg: false, chip: false, kind: 'name' }); });
    C.sol.units.forEach(function (u) { b = unite(b, u.body); });
    C.lines.forEach(function (L) { L.pts.forEach(function (p) { b = unite(b, { x0: p.x, y0: p.y, x1: p.x, y1: p.y }); }); });
    var partsSvg = C.sol.units.map(function (u) { return u.u.svg(u.x, u.y); }).join('\n');

    var pad = 30, vx = b.x0 - pad, vy = b.y0 - pad, vx1 = b.x1 + pad, vy1 = b.y1 + pad;

    var overlay = [];
    if (parsed.onboardLedOn) {
      vy -= 26;
      overlay.push('<text x="' + pico.cx + '" y="' + (vy + 20) + '" text-anchor="middle" font-size="13" fill="' + PAL.ok + '" font-weight="bold">GP25 = オンボードLED（外部配線なし）</text>');
    }
    (parsed.badPins || []).forEach(function (bp, i) {
      if (i === 0) vy -= 20;
      overlay.push('<text x="' + pico.cx + '" y="' + (vy + 40 + i * 16) + '" text-anchor="middle" font-size="12" fill="' + PAL.ng + '">GP' + bp.gp + ' は内部専用ピンです</text>');
    });
    // 案内文はブロックが1つも無いときだけ（待つ・くり返すだけのプログラムで「追加して」と出さない）
    var wsEmpty = !(workspace && workspace.getAllBlocks && workspace.getAllBlocks(false).length > 0);
    if (wsEmpty && comps.length === 0 && !parsed.onboardLedOn && (parsed.badPins || []).length === 0) {
      // 案内文は図の横幅の真ん中に置き、図が文より細いときは左右に同じだけ広げる。
      // 以前は Pico の中心（図の真ん中とは限らない）に置いていて、文の左端が図の外に出て
      // 「›Python ブロックを追加す」のように切れて見えた
      var need = 340;   // 18px の文「MicroPython ブロックを追加すると」が収まる幅
      if (vx1 - vx < need) { var grow = (need - (vx1 - vx)) / 2; vx -= grow; vx1 += grow; }
      var mid = (vx + vx1) / 2;
      overlay.push('<text x="' + r2(mid) + '" y="' + (vy1 + 26) + '" text-anchor="middle" font-size="18" fill="' + PAL.hint + '">MicroPython ブロックを追加すると</text>');
      overlay.push('<text x="' + r2(mid) + '" y="' + (vy1 + 52) + '" text-anchor="middle" font-size="18" fill="' + PAL.hint + '">配線図が表示されます</text>');
      vy1 += 66;
    }

    // 部品画像の帰属（Fritzing の Pico は CC BY-SA 3.0。図の中に必ず出す）。右下の余白（pad）の中に置くので図の大きさは変えない
    var _cr = PARTS['pi-pico'] && PARTS['pi-pico'].credit;
    if (_cr) {
      if (vx1 - vx < 190) { var _g = (190 - (vx1 - vx)) / 2; vx -= _g; vx1 += _g; }
      overlay.push('<text class="cv-credit" x="' + r2(vx1 - 8) + '" y="' + r2(vy1 - 7) + '" text-anchor="end" font-size="9.5" fill="' + PAL.hint + '">' + _cr + '</text>');
    }

    var vw = vx1 - vx, vh = vy1 - vy;
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' + r2(vw) + '" height="' + r2(vh) +
      '" viewBox="' + r2(vx) + ' ' + r2(vy) + ' ' + r2(vw) + ' ' + r2(vh) + '" font-family="sans-serif">\n' +
      '<rect x="' + r2(vx) + '" y="' + r2(vy) + '" width="' + r2(vw) + '" height="' + r2(vh) + '" fill="' + PAL.paper + '"/>\n' +
      pico.svg + '\n' + partsSvg + '\n' + wiresOut.svg + '\n' + labels.join('\n') + '\n' + overlay.join('\n') + '\n</svg>';

    // 自己点検：部品や基板の上を通った線を数える（端子のぶん 2px だけ内側で見る）
    var bodies = C.sol.units.map(function (u) { return { id: u.id, b: u.u.front ? { x0: u.body.x0, y0: u.body.y0, x1: u.body.x1, y1: u.body.y1 - u.u.front } : u.body }; }), bodyIds = [], picoCross = 0;
    function through(L, q) {
      return L.pts.some(function (p, k) {
        var o = L.pts[k - 1]; if (!o) return false;
        return Math.max(o.x, p.x) > q.x0 + 2 && Math.min(o.x, p.x) < q.x1 - 2 && Math.max(o.y, p.y) > q.y0 + 2 && Math.min(o.y, p.y) < q.y1 - 2;
      });
    }
    C.lines.forEach(function (L) {
      if (through(L, pico.box)) picoCross++;
      bodies.forEach(function (q) { if (through(L, q.b)) bodyIds.push(L.id + '×' + q.id); });
    });
    window.__PYCO_DIRECT_DEBUG = {
      picoLeft: PICO_LEFT, picoRight: PICO_RIGHT, picoTable: pico.table, picoPinTableOk: pico.pinTableOk,
      checks: C.checks, boxes: C.sol.units.map(function (u) { return { id: u.id, bb: u.body, body: u.body }; }),
      picoCross: picoCross, crossIds: wiresOut.crosses, bodyCross: bodyIds.length, bodyCrossIds: bodyIds,
      wireSegs: C.lines.map(function (L) { return { id: L.id, trunk: L.net, pts: L.pts }; }),
      labelBoxes: labelBoxes, labelBgCount: 0, labelBgList: [], staticLabelBoxes: [],
      routeInfo: { cost: C.sol.cost, cross: C.sol.cross, over: C.sol.over, calls: C.sol.calls, cells: C.sol.cells, pops: C.sol.pops, key: C.lay.key }
    };
    return { svg: svg, compCount: comps.length, wireCount: C.lines.length };
  };

  window.__PYCO_DIRECT_ACTIVE = true;
})();
