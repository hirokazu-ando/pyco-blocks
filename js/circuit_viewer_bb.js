// ===== ブレッドボード型 実体配線図レンダラ（既定） =====
//
// window.generateCircuitSVG(workspace, {overrides, wireOverrides})
//   → { svg, compCount, wireCount }   （旧 circuit_viewer.js と同一契約）
//
// 既定でこのレンダラを使う（2026-12-16 先生判断：ふだんはブレッドボード型）。切替:
//   既定       = ブレッドボード型（本ファイル）
//   ?cv=direct = 直結スタイル（circuit_viewer_direct.js・ブレッドボードなし）
//   ?cv=legacy = 旧レンダラ（circuit_viewer.js。本ファイルは何もしない）
// 読み込み順は app.html で legacy → bb → direct。direct は ?cv=direct のときだけ上書きする。
//
// 品質基準: 電子工作のきほん #05 実体配線図（bb_render.js + wokwi 部品）。
//   - LED は点灯表現（value=1 のグロー）・脚を開いて別列に挿す
//   - 抵抗は盤面に寝かせて両脚を穴へ
//   - 配線は水平・垂直にそろえ、部品と文字をよけて穴の中心に着地。赤=3V3/赤紫=VBUS(5V)/橙=外部電源/黒=−/信号はネットごとに1色
//     （経路は js/circuit_router.js が探す。先に読み込んでおくこと）
//   - モジュール（LCD/サーボ/モーター/電源等）はボード外の、信号ピンに近い側に置く
//
// 部品アート: js/circuit_parts_data.js（tools/extract_wokwi_parts.py 生成）。
//   Pico は Fritzing の Pico W 部品画像（CC BY-SA 3.0・図に帰属表示・ピン名照合済み）。
//
(function () {
  'use strict';

  // ---- ?cv=legacy なら旧レンダラを温存して撤退 ----
  try {
    var _p = (typeof location !== 'undefined')
      ? new URLSearchParams(location.search) : null;
    if (_p && _p.get('cv') === 'legacy') return;
  } catch (e) { /* location 不在環境は新レンダラを使う */ }

  var PARTS = (typeof window !== 'undefined' && window.PYCO_CIRCUIT_PARTS) || {};

  // ============================================================
  //  幾何定数
  //  PITCH=16px = 実機の 0.1inch(2.54mm)。wokwi 部品は 9.6px/0.1in で
  //  作画されているため、格子整合スケール SCL=PITCH/9.6 を基準にする。
  // ============================================================
  var PITCH = 16;
  var SCL = PITCH / 9.6;                // ≒1.667（2.54mmピッチ整合の基準スケール）
  var HOLE = Math.max(5, Math.round(PITCH * 0.4));
  var BX = 40, BY = 40;
  var TRENCH = 3 * PITCH;               // 中央溝 = 0.3inch（実機・DIP整合）

  function rowYs() {
    // すべて配線の格子（PITCH/2）に乗せる。電源レールと穴の列は2マスあける
    var ys = {}, y = PITCH;
    ys['t-'] = y; y += PITCH;
    ys['t+'] = y; y += 2 * PITCH;
    'abcde'.split('').forEach(function (r) { ys[r] = y; y += PITCH; });
    y += TRENCH - PITCH;                 // e→f の合計が TRENCH になるように
    'fghij'.split('').forEach(function (r) { ys[r] = y; y += PITCH; });
    y += PITCH;
    ys['b+'] = y; y += PITCH;
    ys['b-'] = y; y += PITCH;
    return { ys: ys, h: y };
  }

  // 電源レールは、5穴ごとに1つ分のすき間をあけて、盤の左端の列から右端の列まで続く。
  // 端がきりよく終わるよう、盤の列数は 6の倍数−1 にそろえる
  function railCols(cols) { return Math.ceil((cols + 1) / 6) * 6 - 1; }

  function hole(x, y) {
    return '<rect x="' + (x - HOLE / 2) + '" y="' + (y - HOLE / 2) + '" width="' + HOLE +
      '" height="' + HOLE + '" rx="1.5" fill="#40454d"/>';
  }

  function makeBoard(cols) {
    var lay = rowYs();
    var ys = lay.ys;
    var boardW = 48 + (cols - 1) * PITCH;
    var boardH = lay.h;
    var POINTS = {};
    var svg = [];
    var rails = [], colX = function (c) { return BX + 24 + (c - 1) * PITCH; };
    for (var rc = 1; rc <= cols; rc++) if (rc % 6) rails.push(rc);

    svg.push('<rect x="' + BX + '" y="' + BY + '" width="' + boardW +
      '" height="' + boardH + '" rx="8" fill="#f6f4ee" stroke="#cbc6bb" stroke-width="1.5"/>');
    var gapTop = BY + ys['e'] + HOLE / 2, gapBot = BY + ys['f'] - HOLE / 2;
    var chH = Math.max(10, Math.round((gapBot - gapTop) * 0.6));
    svg.push('<rect x="' + BX + '" y="' + ((gapTop + gapBot) / 2 - chH / 2) +
      '" width="' + boardW + '" height="' + chH + '" fill="#e5e1d7"/>');

    [['t-', '#3a86e0', '−'], ['t+', '#d24a4a', '+'],
     ['b+', '#d24a4a', '+'], ['b-', '#3a86e0', '−']].forEach(function (row) {
      var rk = row[0], color = row[1], sign = row[2];
      var y = BY + ys[rk];
      var x1 = colX(1) - 8, x2 = colX(cols) + 8;
      var outer = (rk === 't-' || rk === 'b+') ? -7 : 7;
      svg.push('<line x1="' + x1 + '" y1="' + (y + outer) + '" x2="' + x2 +
        '" y2="' + (y + outer) + '" stroke="' + color + '" stroke-width="2"/>');
      svg.push('<text x="' + (x1 - 8) + '" y="' + (y + 5) + '" fill="' + color +
        '" font-size="14" font-weight="bold" text-anchor="middle">' + sign + '</text>');
      rails.forEach(function (k) {
        var hx = colX(k);
        svg.push(hole(hx, y));
        POINTS[rk + '.' + k] = { x: hx, y: y };
      });
    });

    'abcdefghij'.split('').forEach(function (r) {
      var y = BY + ys[r];
      for (var c = 1; c <= cols; c++) {
        var hx = colX(c);
        svg.push(hole(hx, y));
        POINTS[r + c] = { x: hx, y: y };
      }
    });
    return { POINTS: POINTS, svg: svg.join('\n'), w: boardW, h: boardH, ys: ys, railCols: rails, cols: cols };
  }

  // ============================================================
  //  ユーティリティ
  // ============================================================
  function r2(v) { return Math.round(v * 100) / 100; }
  function r4(v) { return Math.round(v * 10000) / 10000; }

  var _uid = 0;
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
  function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  // ============================================================
  //  Pico ピン配列の正（実機準拠・機械照合用）
  // ============================================================
  var PICO_TOP = ['VBUS', 'VSYS', 'GND', '3V3_EN', '3V3', 'ADC_VREF', 'GP28', 'AGND',
    'GP27', 'GP26', 'RUN', 'GP22', 'GND', 'GP21', 'GP20', 'GP19', 'GP18', 'GND', 'GP17', 'GP16'];
  var PICO_BOT = ['GP0', 'GP1', 'GND', 'GP2', 'GP3', 'GP4', 'GP5', 'GND', 'GP6', 'GP7',
    'GP8', 'GP9', 'GND', 'GP10', 'GP11', 'GP12', 'GP13', 'GND', 'GP14', 'GP15'];

  // ピンデータ名 → 正名（GND.n→GND、GND.7=AGND位置）
  function wokwiPinName(n) {
    if (n === 'GND.7') return 'AGND';
    if (/^GND\.\d+$/.test(n)) return 'GND';
    return n;
  }

  // ============================================================
  //  Pico 配置（自作Pico縦置きSVGを USB左向き横置きに回転）
  //  上辺ピン→行c・下辺ピン→行h（中央溝0.3inをまたぐ・実機準拠）
  // ============================================================
  function placePico(board, col0) {
    var art = PARTS['pi-pico'];
    if (!art) return null;
    var P = board.POINTS;
    var holeXof = function (c) { return P['a' + c].x; };
    var rowYof = function (r) { return BY + board.ys[r]; };

    var gp0 = art.pins['GP0'], vbus = art.pins['VBUS'];
    var W = art.w;
    var sx = SCL;                                  // 長手方向（ピン列ピッチ→PITCH）
    var pinSpan = vbus.x - gp0.x;                  // ≒66.9px（実0.7inch相当）
    var sy = (rowYof('h') - rowYof('c')) / pinSpan;// ≒1.674（c↔h=7ピッチに整合）
    var ox = holeXof(col0) - sx * gp0.y;
    var oy = rowYof('h') - sy * (W - gp0.x);

    // 変換: (x,y)→(ox + sx*y, oy + sy*(W - x))  … 反時計回り90°＋非等方スケール
    var prefix = 'pico' + (_uid++) + '_';
    var tf = 'translate(' + r2(ox) + ',' + r2(oy) + ') matrix(0,' + r4(-sy) + ',' + r4(sx) + ',0,0,' + r4(sy * W) + ')';
    var svg = '<g class="cv-comp" data-comp-id="__pico__"><g transform="' + tf + '">' +
      nsIds(art.inner, prefix) + '</g></g>';

    // ピン→穴の対応表を構築＆検証
    var pinHole = {};      // 正名: GPn / 3V3 / VBUS / ...（GNDは配列）
    var gndTop = [], gndBot = [];
    var table = { top: [], bot: [] };
    Object.keys(art.pins).forEach(function (nm) {
      var q = art.pins[nm];
      var X = ox + sx * q.y, Y = oy + sy * (W - q.x);
      var col = Math.round((X - holeXof(1)) / PITCH) + 1;
      var row = (Y < (rowYof('c') + rowYof('h')) / 2) ? 'c' : 'h';
      var ref = row + col;
      var canon = wokwiPinName(nm);
      if (canon === 'GND') (row === 'c' ? gndTop : gndBot).push(col);
      else pinHole[canon] = ref;
      table[row === 'c' ? 'top' : 'bot'].push({ col: col, name: canon });
    });
    table.top.sort(function (a, b) { return a.col - b.col; });
    table.bot.sort(function (a, b) { return a.col - b.col; });
    var topOk = table.top.map(function (e) { return e.name; }).join(',') === PICO_TOP.join(',');
    var botOk = table.bot.map(function (e) { return e.name; }).join(',') === PICO_BOT.join(',');
    gndTop.sort(function (a, b) { return a - b; });
    gndBot.sort(function (a, b) { return a - b; });

    return {
      svg: svg, col0: col0, colN: col0 + 19,
      pinHole: pinHole, gndTop: gndTop, gndBot: gndBot,
      table: table, pinTableOk: topOk && botOk,
      cx: ox + sx * art.h / 2,
      box: { x0: ox, y0: oy, x1: ox + sx * art.h, y1: oy + sy * W }
    };
  }

  // ============================================================
  //  ブロック解析（circuit_viewer.js parseBlocks 移植・意味論同一）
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
          add('dht' + gf('PIN'), 'DHT22', { VCC: { v3v3: true }, SIG: { gp: gf('PIN') }, GND: { gnd: true } });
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
  //  ネットグラフ（電気的検証用 union-find）
  //  net key: 'T{col}'(a-e列) / 'B{col}'(f-j列) / 't+','t-','b+','b-' / 'pt:{ref}'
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
  function netKeyOf(ref) {
    if (/^[tb][+\-]\./.test(ref)) return ref.split('.')[0];   // レール
    var m = /^([a-j])(\d+)$/.exec(ref);
    if (m) return ('abcde'.indexOf(m[1]) >= 0 ? 'T' : 'B') + m[2];
    return 'pt:' + ref;    // ボード外部品ピン等
  }

  // ============================================================
  //  部品配置（wokwi アート）
  // ============================================================
  function bboxOf(data, hole0, pin, s, ang) {
    var cs = Math.cos(ang), sn = Math.sin(ang);
    var pts = [[0, 0], [data.w, 0], [0, data.h], [data.w, data.h]].map(function (p) {
      var dx = (p[0] - pin.x) * s, dy = (p[1] - pin.y) * s;
      return [hole0.x + dx * cs - dy * sn, hole0.y + dx * sn + dy * cs];
    });
    var xs = pts.map(function (p) { return p[0]; }), ysv = pts.map(function (p) { return p[1]; });
    return { x0: Math.min.apply(0, xs), y0: Math.min.apply(0, ysv), x1: Math.max.apply(0, xs), y1: Math.max.apply(0, ysv) };
  }
  // 2点アライメント（回転＋均一スケール）
  function placePart2(tag, id, align, POINTS) {
    var data = PARTS[tag];
    if (!data) return { ok: false };
    var pin = data.pins[align[0][0]], hole0 = POINTS[align[0][1]];
    if (!pin || !hole0) return { ok: false };
    var s = 1, ang = 0;
    if (align.length > 1) {
      var pin2 = data.pins[align[1][0]], h2 = POINTS[align[1][1]];
      if (pin2 && h2) {
        var pd = Math.hypot(pin2.x - pin.x, pin2.y - pin.y);
        var hd = Math.hypot(h2.x - hole0.x, h2.y - hole0.y);
        if (pd > 0.01) s = hd / pd;
        ang = Math.atan2(h2.y - hole0.y, h2.x - hole0.x) -
          Math.atan2(pin2.y - pin.y, pin2.x - pin.x);
      }
    }
    var cos = Math.cos(ang), sin = Math.sin(ang);
    Object.keys(data.pins).forEach(function (nm) {
      var q = data.pins[nm];
      var dx = (q.x - pin.x) * s, dy = (q.y - pin.y) * s;
      POINTS[id + '.' + nm] = { x: hole0.x + dx * cos - dy * sin, y: hole0.y + dx * sin + dy * cos };
    });
    var prefix = 'p' + (_uid++) + '_';
    var tf = 'translate(' + r2(hole0.x) + ',' + r2(hole0.y) + ') rotate(' +
      r4(ang * 180 / Math.PI) + ') scale(' + r4(s) + ') translate(' +
      r2(-pin.x) + ',' + r2(-pin.y) + ')';
    return {
      draw: function () { return '<g class="cv-comp" data-comp-id="' + id + '"><g transform="' + tf + '">' + nsIds(data.inner, prefix) + '</g></g>'; },
      ok: true, scale: s,
      bbox: bboxOf(data, hole0, pin, s, ang)
    };
  }
  // 1点配置（左上基準・任意スケール）
  function placePartAt(tag, id, tx, ty, s, POINTS) {
    var data = PARTS[tag];
    if (!data) return { ok: false };
    Object.keys(data.pins).forEach(function (nm) {
      var q = data.pins[nm];
      POINTS[id + '.' + nm] = { x: tx + s * q.x, y: ty + s * q.y };
    });
    var prefix = 'p' + (_uid++) + '_';
    return {
      draw: function () { return '<g class="cv-comp" data-comp-id="' + id + '"><g transform="translate(' + r2(tx) + ',' + r2(ty) + ') scale(' + r4(s) + ')">' + nsIds(data.inner, prefix) + '</g></g>'; },
      ok: true,
      bbox: { x0: tx, y0: ty, x1: tx + s * data.w, y1: ty + s * data.h }
    };
  }
  // 曲がった脚（ピン実座標→穴）
  function stub(a, b) {
    var mx = (a.x + b.x) / 2, my = Math.max(a.y, b.y) - 2;
    return '<path d="M' + r2(a.x) + ',' + r2(a.y) + ' Q' + r2(mx) + ',' + r2(my) + ' ' + r2(b.x) + ',' + r2(b.y) +
      '" fill="none" stroke="#9aa0a8" stroke-width="3" stroke-linecap="round"/>';
  }

  // ============================================================
  //  自作SVG（ボード外モジュール: bb_render.js から移植）
  // ============================================================
  // 安定化電源。絵は直結型と同じ。部品名は上に書く（線が端子から下へ出るため）
  function drawPsu(x, y, id, POINTS, ink, S) {   // (x,y)=箱の左上
    POINTS[id + '.+'] = { x: x + S.a, y: y + S.y };
    POINTS[id + '.-'] = { x: x + S.b, y: y + S.y };
    var c = x + S.w / 2;
    return { svg: '<g class="cv-comp" data-comp-id="' + id + '"><g transform="translate(' + x + ',' + y + ')">' + S.svg + '</g><text x="' + c + '" y="' + (y - 7) + '" fill="' + ink + '" font-size="13" font-weight="bold" text-anchor="middle">' + S.name + '</text></g>',
      bbox: { x0: x, y0: y, x1: x + S.w, y1: y + S.h }, label: { x0: c - 80, y0: y - 21, x1: c + 80, y1: y - 2 } };
  }

  // DCモーター。絵は直結型と同じ。後ろのふたを上に向け、ICから下りてくる線が端子にまっすぐ入るようにする
  function drawMotor(x, y, id, label, POINTS, ink, M) {   // (x,y)=本体（ふた）の左上
    POINTS[id + '.a'] = { x: x + M.a, y: y + M.y };
    POINTS[id + '.b'] = { x: x + M.b, y: y + M.y };
    var cx = x + M.w / 2, y1 = y + M.h + M.shaft;
    return { svg: '<g class="cv-comp" data-comp-id="' + id + '"><g transform="translate(' + r2(x) + ',' + r2(y) + ')">' + M.svg +
        '<text x="' + M.w / 2 + '" y="' + (M.h + M.shaft + 17) + '" fill="' + ink + '" font-size="13" font-weight="bold" text-anchor="middle">' + label + '</text></g></g>',
      bbox: { x0: x, y0: y - 8, x1: x + M.w, y1: y1 }, label: { x0: cx - 46, y0: y1 + 2, x1: cx + 46, y1: y1 + 22 } };
  }

  // ULN2003 ドライバ基板（28BYJ-48用・自作）。端子の間隔は配線の格子2マス
  function drawUln(x, y, id, POINTS, flip) {      // flip=入力を下から IN1…とし、ピンの並びと交差しないようにする
    var w = 184, h = 128, svg = [];
    svg.push('<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="6" fill="#1f5fbf" stroke="#143f80" stroke-width="2"/>');
    svg.push('<text x="' + (x + w / 2) + '" y="' + (y + 22) + '" fill="#fff" font-size="12" font-weight="bold" text-anchor="middle">ULN2003 ドライバ</text>');
    svg.push('<rect x="' + (x + 62) + '" y="' + (y + 50) + '" width="60" height="24" rx="2" fill="#17171c" stroke="#000"/>');
    var names = (flip ? ['IN4', 'IN3', 'IN2', 'IN1'] : ['IN1', 'IN2', 'IN3', 'IN4']).concat(['+', '−']);
    for (var i = 0; i < 6; i++) {
      var py = y + 24 + i * 16;
      svg.push('<rect x="' + (x - 6) + '" y="' + (py - 4) + '" width="12" height="8" rx="1.5" fill="#e6c14e" stroke="#a6841f"/>');
      svg.push('<text x="' + (x + 11) + '" y="' + (py + 3.8) + '" fill="#dce7ff" font-size="10.5" font-weight="bold">' + names[i] + '</text>');
      var key = names[i] === '+' ? 'VCC' : (names[i] === '−' ? 'GND' : names[i]);
      POINTS[id + '.' + key] = { x: x, y: py };
    }
    svg.push('<rect x="' + (x + w - 14) + '" y="' + (y + 42) + '" width="14" height="44" rx="2" fill="#f3f0ea" stroke="#b6b0a4"/>');
    var motNames = flip ? ['B-', 'B+', 'A+', 'A-'] : ['A-', 'A+', 'B+', 'B-'];   // 出力は入力と同じ並び。逆にすると回る向きが変わる
    for (var j = 0; j < 4; j++) {
      var my = y + 48 + j * 8 + (Math.round(y / 8) * 8 - y);
      svg.push('<rect x="' + (x + w - 4) + '" y="' + (my - 2.5) + '" width="8" height="5" rx="1" fill="#d9b24a" stroke="#a6841f" stroke-width="0.8"/>');
      POINTS[id + '.M' + motNames[j]] = { x: x + w, y: my };
    }
    svg.push('<text x="' + (x + w / 2) + '" y="' + (y + h - 12) + '" fill="#dce7ff" font-size="11" text-anchor="middle">28BYJ-48 用</text>');
    return { svg: '<g class="cv-comp" data-comp-id="' + id + '">' + svg.join('') + '</g>', bbox: { x0: x - 5, y0: y, x1: x + w, y1: y + h } };
  }

  // L293D DIP-16（溝またぎ・自作）。colL..colL+7 の8列・上=行e/下=行f。
  function drawL293D(board, colL, id, POINTS) {
    var P = board.POINTS, svg = [];
    var xL = P['e' + colL].x - 10, xR = P['e' + (colL + 7)].x + 10;
    var yT = P['e' + colL].y + 5, yB = P['f' + colL].y - 5;
    for (var i = 0; i < 8; i++) {
      var hx = P['e' + (colL + i)].x;
      svg.push('<rect x="' + (hx - 3) + '" y="' + (P['e' + colL].y - 2) + '" width="6" height="' + (yT - P['e' + colL].y + 2) + '" fill="#b9bec7"/>');
      svg.push('<rect x="' + (hx - 3) + '" y="' + yB + '" width="6" height="' + (P['f' + colL].y - yB + 2) + '" fill="#b9bec7"/>');
    }
    svg.push('<rect x="' + xL + '" y="' + yT + '" width="' + (xR - xL) + '" height="' + (yB - yT) + '" rx="3" fill="#2b2e34" stroke="#17191d" stroke-width="1.5"/>');
    svg.push('<path d="M' + xL + ' ' + ((yT + yB) / 2 - 7) + ' a7 7 0 0 0 0 14" fill="#454a52"/>');
    svg.push('<text x="' + ((xL + xR) / 2) + '" y="' + ((yT + yB) / 2 + 4) + '" fill="#d7dadf" font-size="12" font-weight="bold" text-anchor="middle">L293D</text>');
    svg.push('<circle cx="' + (xL + 12) + '" cy="' + (yB - 8) + '" r="2.5" fill="#d7dadf"/>');
    var topNames = ['VSS', '4A', '4Y', 'GND', 'GND', '3Y', '3A', 'EN2'];
    var botNames = ['EN1', '1A', '1Y', 'GND', 'GND', '2Y', '2A', 'VS'];
    for (var k = 0; k < 8; k++) {
      var px = P['e' + (colL + k)].x;
      svg.push('<text x="' + px + '" y="' + (yT + 10) + '" fill="#9aa3ad" font-size="5.5" text-anchor="middle">' + topNames[k] + '</text>');
      svg.push('<text x="' + px + '" y="' + (yB - 5) + '" fill="#9aa3ad" font-size="5.5" text-anchor="middle">' + botNames[k] + '</text>');
    }
    var holes = {
      EN1: 'f' + colL, IN1: 'f' + (colL + 1), OUT1: 'f' + (colL + 2),
      GNDb1: 'f' + (colL + 3), GNDb2: 'f' + (colL + 4),
      OUT2: 'f' + (colL + 5), IN2: 'f' + (colL + 6), VS: 'f' + (colL + 7),
      VSS: 'e' + colL, EN2: 'e' + (colL + 7),
      GNDt1: 'e' + (colL + 3), GNDt2: 'e' + (colL + 4)
    };
    return { svg: '<g class="cv-comp" data-comp-id="' + id + '">' + svg.join('') + '</g>', holes: holes, bbox: { x0: xL, y0: yT, x1: xR, y1: yB } };
  }

  // ============================================================
  //  配置と配線
  //  1. plan      部品を「上半分・下半分・溝またぎ」の帯に分け、信号ピンが近い順に列を割り当てる
  //  2. place     部品の絵・差し込む穴・線の通れない場所を決める（絵の文字列はまだ作らない）
  //  3. connect   線ごとに「使ってよい穴」の候補を並べる（同じ列の空き穴・レールの空き穴）
  //  4. route     PYCO_ROUTER が、部品と文字をよけながら近い穴どうしを結ぶ
  //  並べ方の候補を何通りか下見して、配線コストが最も低いものを仕上げる。
  // ============================================================
  var PAL_LIGHT = {
    paper: '#fbfaf7', lbl: '#28303f', hint: '#b7b1a3', credit: '#8a8578', ok: '#2e7d32', ng: '#c0392b',
    v: '#d24a4a', vext: '#e07b2f', vbus: '#a3195b', gnd: '#33363c'
  };
  var PAL_DARK = {        // 用紙だけ暗くする。盤と部品は実物の色のまま
    paper: '#0d1117', lbl: '#e6edf3', hint: '#6e7681', credit: '#8b949e', ok: '#5fd67a', ng: '#ff7b72',
    v: '#d24a4a', vext: '#e07b2f', vbus: '#c2307a', gnd: '#7d848d'
  };
  var SIG = ['#2f7de0', '#159a72', '#8e44ad', '#c9a400', '#0e9bb0', '#d6409f', '#8a5a2b', '#5c6bc0', '#6b8e23', '#a3559d'];
  var G = PITCH / 2;                    // 配線の格子。穴の列と、穴と穴の間の両方を通れる
  var MOD = G / 9.5;                    // 盤外モジュール：端子の間隔 9.5 → 格子1マス
  var TYPE_ORDER = ['EXTPWR', 'BTN', 'RES', 'LED', 'BUZZ', 'POT', 'HCSR04', 'DHT22', 'SEG7', 'L293D', 'STEPPER', 'LCD', 'SERVO', 'CDS'];
  function snap(v) { return Math.round(v / G) * G; }
  function ceilG(v) { return Math.ceil(v / G) * G; }

  // ---- 1. 列の割り当て ----
  // lane: T=上半分 B=下半分 F=両方。w=差し込みに使う列数。L/R=本体が左右へ張り出す列数
  // 溝の反対側へ渡す線の数。その分だけ Pico との間をあける
  function crossing(c, lane, sig) {
    if (c.type === 'SEG7') return ['A', 'B', 'F', 'G'].filter(function (k) { return c.pins[k]; }).length;
    return lane === 'F' ? 0 : sig.filter(function (p) { return p.band !== lane; }).length;
  }
  function unitsOf(comps, pinOf) {
    var units = [], btnOf = {};
    comps.forEach(function (c, i) {
      var sig = [];
      Object.keys(c.pins).forEach(function (k) { if (c.pins[k] && c.pins[k].gp != null) { var p = pinOf(c.pins[k].gp); if (p) sig.push(p); } });
      var T = sig.filter(function (p) { return p.band === 'T'; }).length, band = T * 2 > sig.length ? 'T' : 'B';
      var key = sig.length ? sig.reduce(function (a, p) { return a + p.col; }, 0) / sig.length : 0;
      var S = {
        LED: [band, 6, 0, 0], BTN: ['F', 3, 0, 0], RES: [band, 5, 0, 0], POT: ['T', 3, 3, 3], BUZZ: [band, 2, 3, 3],
        HCSR04: ['T', 4, 7, 7], DHT22: ['T', 4, 1, 1], SEG7: ['F', 5, 1, 1], L293D: ['F', 8, 1, 0]
      }[c.type];
      if (c.type === 'RES' && btnOf[c.pins.A.gp != null ? c.pins.A.gp : c.pins.B.gp]) {     // 抵抗はボタンのすぐ右に置く
        var u = btnOf[c.pins.A.gp != null ? c.pins.A.gp : c.pins.B.gp];
        u.comps.push(c); u.off.push(u.w + 1); u.w += 6; return;
      }
      if (!S) { if (PARTS && /^(LCD|SERVO|CDS|STEPPER|EXTPWR)$/.test(c.type)) return; S = ['F', 4, 0, 0]; }
      var un = { comps: [c], off: [0], lane: S[0], w: S[1], L: S[2], R: S[3], key: key, band: band, n: i,
        hard: c.type === 'POT' || c.type === 'SEG7', cross: crossing(c, S[0], sig) };
      units.push(un);
      if (c.type === 'BTN') btnOf[c.pins.SIG.gp] = un;
    });
    return units;
  }
  function plan(units, order, colN, overrides) {
    var list = units.slice().sort(order), cross = 0, col = {}, spans = [];
    units.forEach(function (u) { cross += u.cross; });
    var start = colN + 3 + Math.min(5, cross), end = { T: start - 1, B: start - 1 }, ext = { T: -99, B: -99 };
    list.forEach(function (u) {
      var ls = u.lane === 'F' ? ['T', 'B'] : [u.lane], c = start + (u.hard ? u.L : 0);
      ls.forEach(function (l) { c = Math.max(c, end[l] + 2, ext[l] + u.L + 2, end[l] + u.L + 1); });
      if (!spans.length || ls.every(function (l) { return end[l] < start; })) c = start + (u.hard ? u.L : 0);
      ls.forEach(function (l) { end[l] = c + u.w - 1; ext[l] = c + u.w - 1 + u.R; });
      u.c = c; spans.push(u);
    });
    // ドラッグで動かした部品だけ、ねらった列に最も近い空きへ移す
    list.forEach(function (u) {
      var dx = 0; u.comps.forEach(function (c) { var o = overrides[c.compId]; if (o && o.dx) dx = dx || Math.round(o.dx / PITCH); });
      if (!dx) return;
      var want = Math.max(colN + 2, u.c + dx);
      function free(c) {
        return c >= colN + 2 && list.every(function (o) {
          return o === u || (o.lane !== 'F' && u.lane !== 'F' && o.lane !== u.lane) ||
            c > o.c + o.w + Math.max(o.R, u.L) || o.c > c + u.w + Math.max(u.R, o.L);
        });
      }
      for (var d = 0; d < 400; d++) { if (free(want - d)) { u.c = want - d; return; } if (free(want + d)) { u.c = want + d; return; } }
    });
    var last = 0;
    list.forEach(function (u) { last = Math.max(last, u.c + u.w - 1 + (u.lane === 'F' ? 0 : Math.min(u.R, 3))); u.comps.forEach(function (c, i) { col[c.compId] = u.c + u.off[i]; }); });
    return { col: col, cols: railCols(Math.max(35, last + 1)) };
  }

  // ---- 2〜3. 部品を置き、線の候補を並べる ----
  function layout(comps, pl, pico, overrides, opt, pal) {
    var board = makeBoard(pl.cols), P = board.POINTS;
    var pre = [], parts = [], checks = [], obs = [], wires = [], used = {}, boxes = [], labels = [];
    var bounds = { x0: BX, y0: BY, x1: BX + board.w, y1: BY + board.h };
    function grow(b) { bounds.x0 = Math.min(bounds.x0, b.x0); bounds.y0 = Math.min(bounds.y0, b.y0); bounds.x1 = Math.max(bounds.x1, b.x1); bounds.y1 = Math.max(bounds.y1, b.y1); }
    function body(b, pad, sol) { grow(b); boxes.push(b); var o = sol || b; obs.push({ x0: o.x0, y0: o.y0, x1: o.x1, y1: o.y1, pad: pad == null ? 4 : pad }); }
    function put(a) { parts.push(a.draw); return a; }
    function use() { for (var i = 0; i < arguments.length; i++) { var r = arguments[i]; used[r] = 1; if (P[r]) obs.push({ x0: P[r].x, y0: P[r].y, x1: P[r].x, y1: P[r].y, pad: 0, pin: 1 }); } }
    function label(q) { grow(q); labels.push(q); }
    ['t-', 't+', 'b+', 'b-'].forEach(function (r) { labels.push({ x0: BX + 3, x1: BX + 13, y0: BY + board.ys[r] - 5, y1: BY + board.ys[r] + 5 }); });
    obs.push({ x0: pico.box.x0, y0: pico.box.y0, x1: pico.box.x1, y1: pico.box.y1, pad: 3 });

    // 使ってよい穴の集まり
    function column(col, band) { return (band === 'T' ? 'abcde' : 'fghij').split('').map(function (r) { return { ref: r + col }; }); }
    function gpHoles(gp) { var g = pico.pin(gp); return g ? column(g.col, g.band) : []; }
    // 足の先（a行）の前を、ほかの線が横切らないようにする
    function legs(col) { var q = P['a' + col]; obs.push({ x0: q.x, y0: q.y - 16, x1: P['a' + (col + 3)].x, y1: q.y + 9, pad: 0, pin: 1 }); }
    function gnds(band) { var o = []; (band === 'T' ? pico.gndTop : pico.gndBot).forEach(function (c) { o = o.concat(column(c, band)); }); return o; }
    var vbusCols = [];
    function vbusHoles() {              // Pico の VBUS の列と、そこからもう 5V をもらっている列
      var r = pico.pinHole.VBUS, o = r ? column(parseInt(r.slice(1)), 'T') : [];
      vbusCols.forEach(function (l) { o = o.concat(column(l, 'T')); });
      return o;
    }
    function rail(name, cost) { return board.railCols.map(function (c) { return { ref: name + '.' + c, cost: cost || 0 }; }); }
    var hasExt = comps.some(function (c) { return c.type === 'EXTPWR'; });
    function supply(kind, band) {       // 部品に近い側のレールを優先し、遠い側も候補に残す
      var s = band === 'T' ? ['t', 'b'] : ['b', 't'];
      if (kind === 'gnd') return rail(s[0] + '-').concat(rail(s[1] + '-', 200));
      if (kind === 'vext') return rail('b+');
      return hasExt ? rail('t+') : rail('t+').concat(rail('b+', band === 'T' ? 400 : 150));
    }
    function pin(ref, dx, dy, stub) { return [{ ref: ref, dx: dx, dy: dy, stub: stub || G }]; }
    function wire(id, color, from, to) { if (from.length && to.length) wires.push({ id: id, color: color, from: from, to: to }); }
    var sigCol = {}, sigN = 0;
    function sig(gp) { gp = parseInt(gp); if (!(gp in sigCol)) sigCol[gp] = SIG[sigN++ % SIG.length]; return sigCol[gp]; }
    var extra = {};                     // GP → その信号がもう来ている列（そこから分けてよい）
    function chk(c, rule, f) { checks.push({ comp: c.compId, rule: rule, f: f }); }
    function gpRef(gp) { return pico.pinHole['GP' + parseInt(gp)]; }
    function toGp(gp, ref) { return function (n) { return !!gpRef(gp) && n.same(gpRef(gp), ref); }; }
    function isGnd(ref) { return function (n) { return n.gnd(ref); }; }
    function is3(ref) { return function (n) { return n.v3(ref); }; }
    function isExt(ref) { return function (n) { return n.ext(ref); }; }
    function isBus(ref) { return function (n) { return n.vbus(ref); }; }
    function and(a, b) { return function (n) { return a(n) && b(n); }; }
    function not(a) { return function (n) { return !a(n); }; }
    function same(a, b) { return function (n) { return n.same(a, b); }; }

    // 盤の外に置くモジュール。下側は左から順に詰め、上側はほかの部品とぶつかれば上へずらす
    var mods = comps.filter(function (c) { return /^(LCD|SERVO|STEPPER|L293D)$/.test(c.type); }).length;
    var BOT = BY + board.h + 48 + 16 * Math.max(0, mods - 1), TOP = BY - 40, botX = BX;
    function ovOf(c) { return overrides[c.compId] || {}; }
    function modAt(c, gap, wantX, w, h, ax, ay, top) {  // gap=左に通す線の分のあき。(ax,ay)=先頭端子（格子に合わせる）
      var ov = ovOf(c), x = top ? wantX : Math.max(wantX, botX + gap), y = top ? TOP - h : BOT;
      if (!top) botX = x + w + 16;
      x = snap(x + (ov.dx || 0) + ax) - ax; y = snap(y + (ov.dy || 0) + ay) - ay;
      if (top) for (var k = 0; k < 80; k++) {
        if (!boxes.some(function (b) { return x < b.x1 + 24 && x + w + 24 > b.x0 && y < b.y1 + 16 && y + h + 16 > b.y0; })) break;
        y -= 2 * G;
      } else for (var q = 0; q < 80 && boxes.some(function (b) { return x < b.x1 + 16 && x + w + 16 > b.x0 && y < b.y1 + 24 && y + h > b.y0; }); q++) y += 2 * G;
      return { x: x, y: y };
    }
    function colX(c) { return BX + 24 + (c - 1) * PITCH; }

    var H = {
      LED: function (c) {               // 信号が左から来る → アノード → カソード → 抵抗 → GND が左から右へ並ぶ
        var col = pl.col[c.compId], T = pico.pin(c.pins.A.gp) && pico.pin(c.pins.A.gp).band === 'T', band = T ? 'T' : 'B';
        var leg = T ? 'c' : 'g', rr = T ? 'd' : 'h', end = col + 5;
        var r = placePart2('wokwi-resistor', 'res_' + c.compId, [['1', rr + (col + 1)], ['2', rr + end]], P);
        var p = placePart2('wokwi-led', c.compId, [['A', leg + col], ['C', leg + (col + 1)]], P);
        if (!p.ok) return ghost(c);
        if (r.ok) { put(r); body(r.bbox, 1); }
        put(p); body(p.bbox, 2, { x0: p.bbox.x0 + 14, x1: p.bbox.x1 - 14, y0: p.bbox.y0 + 14, y1: p.bbox.y1 - 14 });
        use(leg + col, leg + (col + 1), rr + (col + 1), rr + end);
        wire(c.compId + ':GND', pal.gnd, column(end, band), supply('gnd', band));
        wire(c.compId + ':A', sig(c.pins.A.gp), gpHoles(c.pins.A.gp), column(col, band));
        chk(c, 'LED: GP→アノード', toGp(c.pins.A.gp, leg + col));
        chk(c, 'LED: カソード→抵抗→GND', and(same(leg + (col + 1), rr + (col + 1)), isGnd(rr + end)));
        chk(c, 'LED: アノードとカソードは非短絡', not(same(leg + col, leg + (col + 1))));
      },

      BTN: function (c) {               // 溝またぎ。溝をはさんで向かい合う2本は中でつながっている。左の列＝信号、右の列＝電源側
        var col = pl.col[c.compId], art = PARTS['wokwi-pushbutton-6mm'], g = pico.pin(c.pins.SIG.gp);
        if (!art) return ghost(c);
        var s = 1.35, sb = g && g.band === 'T' ? 'T' : 'B', ob = sb === 'T' ? 'B' : 'T', sr = sb === 'T' ? 'e' : 'f', or = sb === 'T' ? 'f' : 'e';
        var mx = (art.pins['1.l'].x + art.pins['1.r'].x) / 2, my = (art.pins['1.l'].y + art.pins['2.l'].y) / 2;
        var cx = (P['e' + col].x + P['e' + (col + 2)].x) / 2, cy = (P['e' + col].y + P['f' + col].y) / 2, prefix = 'p' + (_uid++) + '_';
        put({ draw: function () {        // 足が上下に出るよう 90度まわす
          return '<g class="cv-comp" data-comp-id="' + c.compId + '"><g transform="translate(' + r2(cx) + ',' + r2(cy) + ') rotate(90) scale(' + s + ') translate(' + r2(-mx) + ',' + r2(-my) + ')">' + nsIds(art.inner, prefix) + '</g></g>';
        } });
        body({ x0: cx - s * art.h / 2, y0: cy - s * art.w / 2, x1: cx + s * art.h / 2, y1: cy + s * art.w / 2 }, 4);
        var ph = { '1.l': 'e' + (col + 2), '1.r': 'f' + (col + 2), '2.l': 'e' + col, '2.r': 'f' + col };
        Object.keys(ph).forEach(function (k) {
          var q = art.pins[k], a = { x: cx - s * (q.y - my), y: cy + s * (q.x - mx) };
          P[c.compId + '.' + k] = a; pre.push(function () { return stub(a, P[ph[k]]); }); use(ph[k]);
        });
        links.push(['e' + col, 'f' + col], ['e' + (col + 2), 'f' + (col + 2)]);          // いつもつながっている足どうし
        var both = column(col, sb), other = column(col + 2, ob);
        extra[parseInt(c.pins.SIG.gp)] = both;
        wire(c.compId + ':SIG', sig(c.pins.SIG.gp), gpHoles(c.pins.SIG.gp), both);
        if (c.pins.VCC.gnd) wire(c.compId + ':GND', pal.gnd, other, supply('gnd', ob));
        else wire(c.compId + ':VCC', pal.v, other, supply('3v3', ob));
        chk(c, 'タクトSW: 左右の列は押すまで離れている（非短絡）', not(same('e' + col, 'e' + (col + 2))));
        chk(c, 'タクトSW: GP→押下側端子', toGp(c.pins.SIG.gp, sr + col));
        if (c.pins.VCC.gnd) chk(c, 'タクトSW: 対端子→GND', isGnd(or + (col + 2)));
        else chk(c, 'タクトSW: 対端子→3V3', is3(or + (col + 2)));
      },

      RES: function (c) {               // プルアップ／プルダウン。左端が信号、右端が電源
        var g = c.pins.A.gp != null ? c.pins.A : c.pins.B, o = g === c.pins.A ? c.pins.B : c.pins.A;
        var col = pl.col[c.compId], T = pico.pin(g.gp) && pico.pin(g.gp).band === 'T', band = T ? 'T' : 'B', row = T ? 'd' : 'g';
        var a = placePart2('wokwi-resistor-10k', c.compId, [['1', row + col], ['2', row + (col + 4)]], P);
        if (!a.ok) return ghost(c);
        put(a); body(a.bbox, 1); use(row + col, row + (col + 4));
        wire(c.compId + ':GP', sig(g.gp), gpHoles(g.gp).concat(extra[parseInt(g.gp)] || []), column(col, band));
        wire(c.compId + (o.v3v3 ? ':V' : ':G'), o.v3v3 ? pal.v : pal.gnd, column(col + 4, band), supply(o.v3v3 ? '3v3' : 'gnd', band));
        chk(c, '抵抗(' + (c.pull || '') + '): GP側接続', toGp(g.gp, row + col));
        chk(c, '抵抗(' + (c.pull || '') + '): ' + (o.v3v3 ? '3V3' : 'GND') + '側接続', (o.v3v3 ? is3 : isGnd)(row + (col + 4)));
      },

      POT: function (c) {
        var col = pl.col[c.compId], a = placePart2('wokwi-potentiometer', c.compId, [['GND', 'a' + col], ['VCC', 'a' + (col + 2)]], P);
        if (!a.ok) return ghost(c);
        put(a); body(a.bbox, 3); use('a' + col, 'a' + (col + 1), 'a' + (col + 2));
        wire(c.compId + ':VCC', pal.v, column(col + 2, 'T'), supply('3v3', 'T'));
        wire(c.compId + ':GND', pal.gnd, column(col, 'T'), supply('gnd', 'T'));
        wire(c.compId + ':SIG', sig(c.pins.SIG.gp), gpHoles(c.pins.SIG.gp), column(col + 1, 'T'));
        chk(c, 'POT: SIG→ADCピン', toGp(c.pins.SIG.gp, 'a' + (col + 1)));
        chk(c, 'POT: VCC→3V3', is3('a' + (col + 2)));
        chk(c, 'POT: GND→GND', isGnd('a' + col));
      },

      BUZZ: function (c) {              // 下側では上下を返し、本体を盤の外へ逃がす（＋が信号側に来る）
        var col = pl.col[c.compId], T = pico.pin(c.pins.SIG.gp) && pico.pin(c.pins.SIG.gp).band === 'T', band = T ? 'T' : 'B', row = T ? 'a' : 'j';
        var m = T ? col : col + 1, q = T ? col + 1 : col;
        var a = placePart2('wokwi-buzzer', c.compId, [['1', row + m], ['2', row + q]], P);
        if (!a.ok) return ghost(c);
        put(a); body(a.bbox, 3); use(row + m, row + q);
        wire(c.compId + ':GND', pal.gnd, column(m, band), supply('gnd', band));
        wire(c.compId + ':SIG', sig(c.pins.SIG.gp), gpHoles(c.pins.SIG.gp), column(q, band));
        chk(c, 'ブザー: GP→＋端子', toGp(c.pins.SIG.gp, row + q));
        chk(c, 'ブザー: −端子→GND', isGnd(row + m));
      },

      HCSR04: function (c) {
        var col = pl.col[c.compId], a = placePart2('wokwi-hc-sr04', c.compId, [['VCC', 'a' + col], ['GND', 'a' + (col + 3)]], P);
        if (!a.ok) return ghost(c);
        put(a); body(a.bbox, 0, { x0: a.bbox.x0, y0: a.bbox.y0, x1: a.bbox.x1, y1: a.bbox.y1 - 2 });
        for (var i = 0; i < 4; i++) use('a' + (col + i));
        legs(col);
        wire(c.compId + ':VCC', pal.v, column(col, 'T'), supply('3v3', 'T'));
        wire(c.compId + ':GND', pal.gnd, column(col + 3, 'T'), supply('gnd', 'T'));
        wire(c.compId + ':TRIG', sig(c.pins.TRIG.gp), gpHoles(c.pins.TRIG.gp), column(col + 1, 'T'));
        wire(c.compId + ':ECHO', sig(c.pins.ECHO.gp), gpHoles(c.pins.ECHO.gp), column(col + 2, 'T'));
        chk(c, 'HC-SR04: TRIG→GP' + c.pins.TRIG.gp, toGp(c.pins.TRIG.gp, 'a' + (col + 1)));
        chk(c, 'HC-SR04: ECHO→GP' + c.pins.ECHO.gp, toGp(c.pins.ECHO.gp, 'a' + (col + 2)));
        chk(c, 'HC-SR04: VCC→3V3/GND→GND', and(is3('a' + col), isGnd('a' + (col + 3))));
      },

      DHT22: function (c) {
        var col = pl.col[c.compId], a = placePart2('wokwi-dht22', c.compId, [['VCC', 'a' + col], ['GND', 'a' + (col + 3)]], P);
        if (!a.ok) return ghost(c);
        put(a); body(a.bbox, 0, { x0: a.bbox.x0, y0: a.bbox.y0, x1: a.bbox.x1, y1: a.bbox.y1 - 12 });
        for (var i = 0; i < 4; i++) use('a' + (col + i));
        legs(col);
        wire(c.compId + ':VCC', pal.v, column(col, 'T'), supply('3v3', 'T'));
        wire(c.compId + ':GND', pal.gnd, column(col + 3, 'T'), supply('gnd', 'T'));
        wire(c.compId + ':SIG', sig(c.pins.SIG.gp), gpHoles(c.pins.SIG.gp), column(col + 1, 'T'));
        chk(c, 'DHT22: SDA→GP' + c.pins.SIG.gp, toGp(c.pins.SIG.gp, 'a' + (col + 1)));
        chk(c, 'DHT22: VCC→3V3/GND→GND', and(is3('a' + col), isGnd('a' + (col + 3))));
        chk(c, 'DHT22: NC未接続', function (n) { return !n.gnd('a' + (col + 2)) && !n.v3('a' + (col + 2)); });
      },

      SEG7: function (c) {              // 溝またぎ（c/h 行に直挿し）
        var col = pl.col[c.compId], art = PARTS['wokwi-7segment'];
        if (!art) return ghost(c);
        var sy = (P['h' + col].y - P['c' + col].y) / (art.pins['COM.1'].y - art.pins['COM.2'].y);
        var tx = P['c' + col].x - SCL * art.pins['G'].x, ty = P['c' + col].y - sy * art.pins['G'].y, px = 'p' + (_uid++) + '_';
        parts.push(function () {
          return '<g class="cv-comp" data-comp-id="' + c.compId + '"><g transform="translate(' + r2(tx) + ',' + r2(ty) + ') scale(' + r4(SCL) + ',' + r4(sy) + ')">' + nsIds(art.inner, px) + '</g></g>';
        });
        body({ x0: tx, y0: ty, x1: tx + SCL * art.w, y1: ty + sy * 78 }, 3);
        var ph = { G: 'c' + col, F: 'c' + (col + 1), 'COM.2': 'c' + (col + 2), A: 'c' + (col + 3), B: 'c' + (col + 4), E: 'h' + col, D: 'h' + (col + 1), 'COM.1': 'h' + (col + 2), C: 'h' + (col + 3), DP: 'h' + (col + 4) };
        Object.keys(ph).forEach(function (k) { use(ph[k]); });
        links.push([ph['COM.1'], ph['COM.2']]);
        wire(c.compId + ':COM', pal.gnd, column(col + 2, 'B').concat(column(col + 2, 'T')), supply('gnd', 'B'));
        ['A', 'B', 'C', 'D', 'E', 'F', 'G'].forEach(function (s) {
          if (!c.pins[s]) return;
          wire(c.compId + ':' + s, sig(c.pins[s].gp), gpHoles(c.pins[s].gp), column(parseInt(ph[s].slice(1)), ph[s][0] === 'c' ? 'T' : 'B'));
          chk(c, '7セグ: ' + s + '→GP' + c.pins[s].gp, toGp(c.pins[s].gp, ph[s]));
        });
        chk(c, '7セグ: COM→GND', isGnd(ph['COM.1']));
      },

      L293D: function (c) {
        var L = pl.col[c.compId], d = drawL293D(board, L, c.compId, P), h = d.holes, ov = ovOf({ compId: 'motor_' + c.compId }), mid = 'motor_' + c.compId;
        pre.push(function () { return d.svg; });
        body(d.bbox, 2);
        Object.keys(h).forEach(function (k) { use(h[k]); });
        use('e' + (L + 1), 'e' + (L + 2), 'e' + (L + 5), 'e' + (L + 6));                  // 使わない足も穴はふさぐ
        var M = window.PYCO_ART.motor(1.5 * PITCH), at = modAt({ compId: mid }, 24, colX(L + 2) - M.a, M.w, M.h + M.shaft + 22, M.a, M.y, false);   // OUT1・OUT2 の列の真下
        var m = drawMotor(at.x, at.y, mid, 'DCモーター', P, pal.lbl, M);
        parts.push(function () { return m.svg; }); body(m.bbox, 4); label(m.label);
        wire(c.compId + ':VS', pal.vext, column(L + 7, 'B'), supply('vext', 'B'));
        // IC を動かす電源 VCC1 は Pico の VBUS（5V）。レールは 3V3 と外部電源が使っているので、列から列へ直接つなぐ
        wire(c.compId + ':VSS', pal.vbus, column(L, 'T'), vbusHoles());
        wire(c.compId + ':GND', pal.gnd, column(L + 3, 'B').concat(column(L + 4, 'B')), supply('gnd', 'B'));
        if (c.pins.EN && c.pins.EN.gp != null) wire(c.compId + ':EN', sig(c.pins.EN.gp), gpHoles(c.pins.EN.gp), column(L, 'B'));
        else wire(c.compId + ':EN', pal.vbus, column(L, 'B'), column(L, 'T').concat(vbusHoles()));   // 速度制御なし＝いつも HIGH
        vbusCols.push(L);                                                                 // 2個目の IC は、ここから分けてもよい
        wire(c.compId + ':IN1', sig(c.pins.IN1.gp), gpHoles(c.pins.IN1.gp), column(L + 1, 'B'));
        wire(c.compId + ':IN2', sig(c.pins.IN2.gp), gpHoles(c.pins.IN2.gp), column(L + 6, 'B'));
        wire(c.compId + ':OUT1', SIG[sigN++ % SIG.length], column(L + 2, 'B'), pin(mid + '.a', 0, -1, G));
        wire(c.compId + ':OUT2', SIG[sigN++ % SIG.length], column(L + 5, 'B'), pin(mid + '.b', 0, -1, G));
        links.push([h.GNDb1, h.GNDb2], [h.GNDb1, h.GNDt1], [h.GNDb1, h.GNDt2]);          // 4本の GND は IC の中でつながっている
        chk(c, 'L293D: IN1→GP' + c.pins.IN1.gp, toGp(c.pins.IN1.gp, h.IN1));
        chk(c, 'L293D: IN2→GP' + c.pins.IN2.gp, toGp(c.pins.IN2.gp, h.IN2));
        chk(c, 'L293D: OUT1/OUT2→モーター', and(same(h.OUT1, mid + '.a'), same(h.OUT2, mid + '.b')));
        chk(c, 'L293D: GND→GND', isGnd(h.GNDb1));
        chk(c, 'L293D: VCC2→外部電源', isExt(h.VS));
        chk(c, 'L293D: VCC1→VBUS', isBus(h.VSS));
        if (c.pins.EN && c.pins.EN.gp != null) chk(c, 'L293D: EN→GP' + c.pins.EN.gp, toGp(c.pins.EN.gp, h.EN1));
        else chk(c, 'L293D: EN→VBUS(常時有効)', isBus(h.EN1));
      },

      STEPPER: function (c) {           // ドライバ基板は盤の下、モーターはその右
        var ks = ['IN1', 'IN2', 'IN3', 'IN4'], un = 'uln_' + c.compId, sn = 'stp_' + c.compId, art = PARTS['wokwi-stepper-motor'];
        var at = modAt({ compId: un }, 120, sigX(c, 48), 184, 128, 0, 24, false);
        var flip = !!(pico.pin(c.pins.IN1.gp) && pico.pin(c.pins.IN4.gp) && pico.pin(c.pins.IN1.gp).col < pico.pin(c.pins.IN4.gp).col);
        var u = drawUln(at.x, at.y, un, P, flip);
        parts.push(function () { return u.svg; }); body(u.bbox, 4);
        ks.forEach(function (k) { wire(c.compId + ':' + k, sig(c.pins[k].gp), gpHoles(c.pins[k].gp), pin(un + '.' + k, -1, 0, 2 * G)); });
        wire(c.compId + ':VCC', pal.vext, supply('vext', 'B'), pin(un + '.VCC', -1, 0, 2 * G));
        wire(c.compId + ':GND', pal.gnd, supply('gnd', 'B'), pin(un + '.GND', -1, 0, 2 * G));
        if (art) {                       // 横に倒して端子を左へ向け、ドライバの出力とまっすぐつなぐ
          var ms = G / 9.6, ov = ovOf({ compId: sn }), w = art.h * ms, h = art.w * ms, px = 'p' + (_uid++) + '_';
          var sx = snap(at.x + 184 + 48 + (ov.dx || 0)), ax = function (m) { return (flip ? art.w - art.pins[m].x : art.pins[m].x) * ms; }, sy = P[un + '.MA-'].y + snap(ov.dy || 0) - ax('A-');
          ['A-', 'A+', 'B+', 'B-'].forEach(function (m) { P[sn + '.' + m] = { x: sx, y: snap(sy + ax(m)) }; });
          parts.push(function () {
            return '<g class="cv-comp" data-comp-id="' + sn + '"><g transform="translate(' + r2(sx + w) + ',' + r2(flip ? sy + h : sy) + ') rotate(90) scale(' + r4(flip ? -ms : ms) + ',' + r4(ms) + ')">' + nsIds(art.inner, px) + '</g></g>';
          });
          body({ x0: sx, y0: sy, x1: sx + w, y1: sy + h }, 3); botX = Math.max(botX, sx + w + 16);
          ['A-', 'A+', 'B+', 'B-'].forEach(function (m, i) {
            wire(c.compId + ':M' + m, ['#2f7de0', '#e0a52f', '#8e44ad', '#159a72'][i], pin(un + '.M' + m, 1, 0), pin(sn + '.' + m, -1, 0));
            var p = P[un + '.M' + m], q = P[sn + '.' + m];
            if (p.y === q.y && q.x > p.x) {        // 向かい合っていれば、まっすぐで決まり
              wires[wires.length - 1].fixed = { pts: [{ x: p.x, y: p.y }, { x: q.x, y: q.y }], from: { ref: un + '.M' + m }, to: { ref: sn + '.' + m } };
              obs.push({ x0: p.x, y0: p.y, x1: q.x, y1: q.y, pad: 4 });
            }
          });
        }
        ks.forEach(function (k) { chk(c, 'ステッピング: ' + k + '→GP' + c.pins[k].gp, toGp(c.pins[k].gp, un + '.' + k)); });
        chk(c, 'ステッピング: 電源→外部電源/GND', and(isExt(un + '.VCC'), isGnd(un + '.GND')));
        if (art) chk(c, 'ステッピング: モーター4線', and(same(un + '.MA-', sn + '.A-'), same(un + '.MB-', sn + '.B-')));
      },

      LCD: function (c) {
        var top = opt.top && sideOf(c) === 'T', w = 302.4 * MOD, h = 136.1 * MOD, at = modAt(c, 72, sigX(c, 48), w, h, 4 * MOD, 32 * MOD, top);
        var a = placePartAt('wokwi-lcd1602', c.compId, at.x, at.y, MOD, P);
        if (!a.ok) return ghost(c);
        put(a); body(a.bbox, 3);
        wire(c.compId + ':GND', pal.gnd, supply('gnd', top ? 'T' : 'B'), pin(c.compId + '.GND', -1, 0, 2 * G));
        wire(c.compId + ':VCC', pal.v, supply('3v3', top ? 'T' : 'B'), pin(c.compId + '.VCC', -1, 0, 2 * G));
        ['SDA', 'SCL'].forEach(function (k) {
          wire(c.compId + ':' + k, sig(c.pins[k].gp), gpHoles(c.pins[k].gp), pin(c.compId + '.' + k, -1, 0, 2 * G));
          chk(c, 'LCD: ' + k + '→GP' + c.pins[k].gp, toGp(c.pins[k].gp, c.compId + '.' + k));
        });
        chk(c, 'LCD: VCC→3V3/GND→GND', and(is3(c.compId + '.VCC'), isGnd(c.compId + '.GND')));
      },

      SERVO: function (c) {
        var w = 170 * MOD, at = modAt(c, 56, sigX(c, 40), w, 82 * MOD, 0, 50 * MOD, false), a = placePartAt('wokwi-servo', c.compId, at.x, at.y, MOD, P);
        if (!a.ok) return ghost(c);
        put(a); a.bbox.y1 = at.y + 84 * MOD; body(a.bbox, 3);
        wire(c.compId + ':PWM', sig(c.pins.PWM.gp), gpHoles(c.pins.PWM.gp), pin(c.compId + '.PWM', -1, 0, 2 * G));
        wire(c.compId + ':V+', pal.vext, supply('vext', 'B'), pin(c.compId + '.V+', -1, 0, 2 * G));
        wire(c.compId + ':GND', pal.gnd, supply('gnd', 'B'), pin(c.compId + '.GND', -1, 0, 2 * G));
        chk(c, 'サーボ: PWM→GP' + c.pins.PWM.gp, toGp(c.pins.PWM.gp, c.compId + '.PWM'));
        chk(c, 'サーボ: V+→外部電源', isExt(c.compId + '.V+'));
        chk(c, 'サーボ: GND→GND', isGnd(c.compId + '.GND'));
      },

      CDS: function (c) {               // 端子が右向きなので、信号ピンの左上に置く
        var g = pico.pin(c.pins.SIG.gp), w = 173.7 * MOD, at = modAt(c, 0, (g ? colX(g.col) : BX) - 40 - w, w, 61.5 * MOD, 172 * MOD, 16 * MOD, true);
        var a = placePartAt('wokwi-photoresistor-sensor', c.compId, at.x, at.y, MOD, P);
        if (!a.ok) return ghost(c);
        put(a); body(a.bbox, 3); P[c.compId + '.AO'].y = P[c.compId + '.VCC'].y + 3 * G;
        wire(c.compId + ':VCC', pal.v, supply('3v3', 'T'), pin(c.compId + '.VCC', 1, 0, 2 * G));
        wire(c.compId + ':GND', pal.gnd, supply('gnd', 'T'), pin(c.compId + '.GND', 1, 0, 2 * G));
        wire(c.compId + ':SIG', sig(c.pins.SIG.gp), gpHoles(c.pins.SIG.gp), pin(c.compId + '.AO', 1, 0, 2 * G));
        chk(c, 'CDS: AO→ADCピン', toGp(c.pins.SIG.gp, c.compId + '.AO'));
        chk(c, 'CDS: VCC→3V3', is3(c.compId + '.VCC'));
        chk(c, 'CDS: GND→GND', isGnd(c.compId + '.GND'));
      },

      EXTPWR: function (c) {
        // 箱の上に部品名の分（NAME_H）をあける。端子の線は箱の前を下へ抜ける（3マス）
        var S = window.PYCO_ART.psu(window.PYCO_ART.PSU_VOLT), NAME_H = 24, ov = ovOf(c), at;
        if (opt.right) { at = modAt(c, 56, BX, S.w, S.h + NAME_H, S.a, NAME_H + S.y, false); at.y += NAME_H; }
        else { at = { x: snap(BX + S.a + (ov.dx || 0)) - S.a, y: snap(BOT + NAME_H + S.y + (ov.dy || 0)) - S.y }; botX = BX + S.w + 24; }
        var b = drawPsu(at.x, at.y, c.compId, P, pal.lbl, S);
        parts.push(function () { return b.svg; }); body(b.bbox, 4); label(b.label);
        wire(c.compId + ':+', pal.vext, pin(c.compId + '.+', 0, 1, 3 * G), rail('b+'));
        wire(c.compId + ':-', pal.gnd, pin(c.compId + '.-', 0, 1, 3 * G), rail('b-'));
        chk(c, '安定化電源: −→GND共通（Picoと共通GND）', isGnd(c.compId + '.-'));
        chk(c, '安定化電源: +→＋レール', same(c.compId + '.+', 'b+.1'));
      }
    };
    function sigCols(c) { return Object.keys(c.pins).map(function (k) { var p = c.pins[k]; return p && p.gp != null ? pico.pin(p.gp) : null; }).filter(Boolean); }
    function sideOf(c) { var s = sigCols(c); return s.filter(function (p) { return p.band === 'T'; }).length * 2 > s.length ? 'T' : 'B'; }
    function sigX(c, off) { var s = sigCols(c); return s.length ? colX(Math.max.apply(0, s.map(function (p) { return p.col; }))) + off : BX; }
    function ghost(c) {
      var col = Math.min(pl.col[c.compId] || 24, board.cols - 3), h = P['c' + (col + 1)];
      body({ x0: h.x - 34, y0: h.y - 20, x1: h.x + 34, y1: h.y + 20 }, 3);
      parts.push(function () {
        return '<g class="cv-comp" data-comp-id="' + c.compId + '"><rect x="' + (h.x - 34) + '" y="' + (h.y - 20) + '" width="68" height="40" rx="6" fill="#eceae3" stroke="#b9b3a6" stroke-width="1.5" stroke-dasharray="4 3"/>' +
          '<text x="' + h.x + '" y="' + (h.y + 4) + '" text-anchor="middle" font-size="11" fill="#7a7566">' + c.type + '</text></g>';
      });
      chk(c, 'プレースホルダ（アート未取得）', function () { return false; });
    }

    var links = [];
    // 盤外モジュールは、信号ピンが左にあるものから左へ置く
    comps.slice().sort(function (a, b) {
      var ma = /^(LCD|SERVO|STEPPER|L293D)$/.test(a.type), mb = /^(LCD|SERVO|STEPPER|L293D)$/.test(b.type);
      if (ma && mb) return (a.type === 'L293D') - (b.type === 'L293D') || (a.type === 'L293D' ? pl.col[a.compId] - pl.col[b.compId] : sigX(a, 0) - sigX(b, 0)) || (a.compId < b.compId ? -1 : 1);
      if (opt.right && a.type !== b.type && (a.type === 'EXTPWR' || b.type === 'EXTPWR')) return a.type === 'EXTPWR' ? 1 : -1;   // 右端に置くなら最後
      return TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) || comps.indexOf(a) - comps.indexOf(b);
    }).forEach(function (c) { (H[c.type] || ghost)(c); });

    // レールへの給電（どの GND ピン・どの穴から取ってもよい）。使われなかったレールの分は後で外す
    wire('feed_b-', pal.gnd, gnds('B'), rail('b-'));
    wire('feed_t-', pal.gnd, gnds('T'), rail('t-'));
    var v3 = pico.pinHole['3V3'];
    if (v3) {
      wire('feed_t+', pal.v, column(parseInt(v3.slice(1)), 'T'), rail('t+'));
      if (!hasExt) wire('bridge_v', pal.v, rail('t+'), rail('b+'));
    }
    return { board: board, pre: pre, parts: parts, checks: checks, obs: obs, wires: wires, used: used, bounds: bounds, links: links, labels: labels };
  }

  // ---- 4. 配線 ----
  function routeAll(L, effort, rails) {
    var P = L.board.POINTS, b = L.bounds, m = 40;
    function feedOf(id) { return id === 'bridge_v' ? 'b+' : (/^feed_/.test(id) ? id.slice(5) : null); }
    function open(ref) {                  // 空いていて、部品の下に隠れていない穴か
      if (L.used[ref]) return false;
      var q = P[ref]; if (!q) return false;
      return !L.obs.some(function (o) { return !o.pin && q.x > o.x0 - o.pad - 2 && q.x < o.x1 + o.pad + 2 && q.y > o.y0 - o.pad - 2 && q.y < o.y1 + o.pad + 2; });
    }
    function terms(list, self) {
      var out = [];
      list.forEach(function (t) {
        if (t.dx != null) { var q = P[t.ref]; if (q) out.push({ x: q.x, y: q.y, dx: t.dx, dy: t.dy, stub: t.stub, ref: t.ref, hole: t.ref }); return; }
        var rl = /^([tb][+-])\./.exec(t.ref);
        if (rl && rl[1] !== self && rails && !rails[rl[1]]) return;
        if (open(t.ref)) out.push({ x: P[t.ref].x, y: P[t.ref].y, dx: 0, dy: 1, stub: 0, dot: true, cost: t.cost || 0, ref: t.ref, hole: t.ref });
      });
      return out;
    }
    var ws = L.wires.filter(function (w) { var f = feedOf(w.id); if (w.fixed) return false; return !f || !rails || rails[f]; }).map(function (w) {
      var f = feedOf(w.id);
      return { id: w.id, net: w.id, from: terms(w.from, f), to: terms(w.to, f) };   // 合流できないので、線ごとに別のネットとして扱う
    }).filter(function (w) { return w.from.length && w.to.length; });
    var ys = L.board.ys, zones = [];
    ['t-', 't+', 'b+', 'b-'].forEach(function (r) { zones.push({ x0: BX, x1: BX + L.board.w, y0: BY + ys[r], y1: BY + ys[r], h: 14, v: 0 }); });
    'abcdefghij'.split('').forEach(function (r) { zones.push({ x0: BX, x1: BX + L.board.w, y0: BY + ys[r], y1: BY + ys[r], h: 1, v: 0 }); });
    zones.push({ x0: BX - G, x1: BX + G, y0: BY, y1: BY + L.board.h, h: 0, v: 8 }, { x0: BX + L.board.w - G, x1: BX + L.board.w + G, y0: BY, y1: BY + L.board.h, h: 0, v: 8 });
    var obs = L.obs.concat(L.labels.map(function (q) { return { x0: q.x0, y0: q.y0, x1: q.x1, y1: q.y1, pad: 4 }; }));
    var sol = window.PYCO_ROUTER.route({ step: G, obstacles: obs, zones: zones, bounds: { x0: b.x0 - m, y0: b.y0 - m, x1: b.x1 + m, y1: b.y1 + m }, wires: ws, effort: effort });
    L.wires.forEach(function (w) { if (w.fixed) sol.paths[w.id] = w.fixed; });
    return sol;
  }
  function usedRails(L, sol) {            // 部品が実際に使ったレールだけ残す
    var r = {};
    Object.keys(sol.paths).forEach(function (id) {
      if (/^(feed_|bridge_)/.test(id)) return;
      [sol.paths[id].from, sol.paths[id].to].forEach(function (t) { var m = t && /^([tb][+-])\./.exec(t.ref); if (m) r[m[1]] = 1; });
    });
    if (r['b+'] && L.wires.some(function (w) { return w.id === 'bridge_v'; })) r['t+'] = 1;
    return r;
  }

  function pathD(pts) {                   // 角を丸めた折れ線
    var d = 'M' + r2(pts[0].x) + ',' + r2(pts[0].y);
    for (var i = 1; i < pts.length - 1; i++) {
      var a = pts[i - 1], p = pts[i], c = pts[i + 1], la = Math.hypot(p.x - a.x, p.y - a.y), lc = Math.hypot(c.x - p.x, c.y - p.y), q = Math.min(6, la / 2, lc / 2);
      d += ' L' + r2(p.x - (p.x - a.x) / la * q) + ',' + r2(p.y - (p.y - a.y) / la * q) + ' Q' + r2(p.x) + ',' + r2(p.y) + ' ' + r2(p.x + (c.x - p.x) / lc * q) + ',' + r2(p.y + (c.y - p.y) / lc * q);
    }
    var e = pts[pts.length - 1];
    return d + ' L' + r2(e.x) + ',' + r2(e.y);
  }

  function solve(comps, overrides, pal) {
    var probe = makeBoard(35), pico = placePico(probe, 2);
    if (!pico) return null;
    pico.pin = function (gp) { var r = pico.pinHole['GP' + parseInt(gp)]; return r ? { ref: r, col: parseInt(r.slice(1)), band: r[0] === 'c' ? 'T' : 'B' } : null; };
    var units = unitsOf(comps, pico.pin), best = null, seen = {};
    function rank(u) { return TYPE_ORDER.indexOf(u.comps[0].type); }
    var orders = [
      function (a, b) { return b.key - a.key || a.n - b.n; },                    // 信号ピンが右にあるものから
      function (a, b) { return rank(a) - rank(b) || b.key - a.key || a.n - b.n; },   // 種類ごと
      function (a, b) { return a.key - b.key || a.n - b.n; },
      function (a, b) { return a.n - b.n; }
    ];
    orders.forEach(function (o) {
      var pl = plan(units, o, pico.colN, overrides), topAble = comps.some(function (c) { return c.type === 'LCD' && pico.pin(c.pins.SDA.gp) && pico.pin(c.pins.SDA.gp).band === 'T'; });
      var opts = [{}]; if (topAble) opts.push({ top: true });
      if (comps.some(function (c) { return c.type === 'EXTPWR'; })) opts = opts.concat(opts.map(function (q) { return { top: q.top, right: true }; }));
      opts.forEach(function (opt) {
        var key = JSON.stringify([opt, pl.col]); if (seen[key]) return; seen[key] = 1;
        var L = layout(comps, pl, pico, overrides, opt, pal), s = routeAll(L, 0, null);
        var cost = s.cost + (L.board.cols - 35) * 30 + (L.bounds.y1 - L.bounds.y0 + L.bounds.x1 - L.bounds.x0) * 2;
        if (!best || cost < best.cost) best = { cost: cost, L: L, s: s };
      });
    });
    var L = best.L, rails = usedRails(L, best.s), sol = routeAll(L, 1, rails), again = usedRails(L, sol);
    if (Object.keys(again).length < Object.keys(rails).length) sol = routeAll(L, 1, again);
    return { pico: pico, L: L, sol: sol };
  }

  // 描いた線の両端だけを見て導通をたどり、接続を照合する
  function verify(L, pico, paths) {
    var net = NetGraph(), k = netKeyOf;
    net.union(k('j' + pico.gndBot[0]), k('a' + pico.gndTop[0]));
    pico.gndBot.forEach(function (c) { net.union(k('j' + c), k('j' + pico.gndBot[0])); });
    pico.gndTop.forEach(function (c) { net.union(k('a' + c), k('a' + pico.gndTop[0])); });
    L.links.forEach(function (q) { net.union(k(q[0]), k(q[1])); });
    Object.keys(paths).forEach(function (id) { var p = paths[id]; if (p.from && p.to) net.union(k(p.from.ref), k(p.to.ref)); });
    var V3 = pico.pinHole['3V3'], VB = pico.pinHole.VBUS, n = {
      same: function (a, b) { return net.conn(k(a), k(b)); },
      gnd: function (a) { return net.conn(k(a), k('j' + pico.gndBot[0])); },
      v3: function (a) { return !!V3 && net.conn(k(a), k(V3)); },
      ext: function (a) { return net.conn(k(a), 'pt:extpwr.+'); },
      vbus: function (a) { return !!VB && net.conn(k(a), k(VB)); }
    };
    var out = L.checks.map(function (c) { var ok = false; try { ok = !!c.f(n); } catch (e) { /* 穴が無い */ } return { comp: c.comp, rule: c.rule, ok: ok, detail: '' }; });
    var short = (V3 && n.gnd(V3)) || n.gnd('extpwr.+') || (V3 && n.ext(V3)) || (VB && (n.gnd(VB) || n.v3(VB) || n.ext(VB)));
    if (short) out.push({ comp: '電源', rule: '電源どうしが短絡していない', ok: false, detail: '' });
    return out;
  }

  // ============================================================
  //  メイン: generateCircuitSVG
  // ============================================================
  var memo = { key: null, val: null };
  function message(t) {
    return { svg: '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="420" height="120" viewBox="0 0 420 120"><text x="20" y="60" fill="#c0392b" font-size="14">' + t + '</text></svg>', compCount: 0, wireCount: 0 };
  }
  window.generateCircuitSVG = function (workspace, options) {
    options = options || {};
    var overrides = options.overrides || {}, pal = options.dark ? PAL_DARK : PAL_LIGHT;
    var parsed = parseBlocks(workspace), comps = parsed.comps;
    if (!window.PYCO_ROUTER) return message('circuit_router.js が読み込まれていません');
    if (!PARTS['pi-pico']) return message('circuit_parts_data.js が読み込まれていません');

    // 部品とドラッグ量が同じなら、前の結果をそのまま使う（ブロックを動かすたびに解き直さない）
    var key = JSON.stringify([comps, overrides, !!options.dark]);
    if (options.noCache || memo.key !== key) { memo.val = solve(comps, overrides, pal); memo.key = key; }
    var R = memo.val, L = R.L, pico = R.pico, board = L.board, P = board.POINTS, paths = R.sol.paths;

    // 図の範囲は線も含めて決める
    var b = { x0: L.bounds.x0, y0: L.bounds.y0, x1: L.bounds.x1, y1: L.bounds.y1 }, segs = [];
    var list = L.wires.filter(function (w) { return paths[w.id]; });
    list.forEach(function (w) {
      var p = paths[w.id].pts;
      p.forEach(function (q, i) {
        b.x0 = Math.min(b.x0, q.x - 4); b.x1 = Math.max(b.x1, q.x + 4); b.y0 = Math.min(b.y0, q.y - 4); b.y1 = Math.max(b.y1, q.y + 4);
        if (i) segs.push({ x0: Math.min(q.x, p[i - 1].x) - 3, x1: Math.max(q.x, p[i - 1].x) + 3, y0: Math.min(q.y, p[i - 1].y) - 3, y1: Math.max(q.y, p[i - 1].y) + 3 });
      });
    });
    // 列番号は盤の上下に印刷されている。線や部品に隠れるものは描かない
    function clear(r) { function hit(o) { return r.x0 < o.x1 && r.x1 > o.x0 && r.y0 < o.y1 && r.y1 > o.y0; } return !segs.some(hit) && !L.obs.some(hit); }
    var nums = '';
    for (var c = 5; c <= board.cols; c += 5) [BY + board.ys.a - 8, BY + board.ys.j + 16].forEach(function (y) {
      var x = P['a' + c].x;
      if (clear({ x0: x - 7, x1: x + 7, y0: y - 9, y1: y + 2 })) nums += '<text x="' + x + '" y="' + y + '" fill="#9a9484" font-size="10" text-anchor="middle">' + c + '</text>';
    });
    ['a', 'j'].forEach(function (r) {
      var y = BY + board.ys[r] + 3.5;
      if (clear({ x0: BX + 5, x1: BX + 13, y0: y - 8, y1: y + 3 })) nums += '<text x="' + (BX + 9) + '" y="' + y + '" fill="#9a9484" font-size="10" text-anchor="middle">' + r + '</text>';
    });
    var wiresSvg = list.map(function (w) {
      var p = paths[w.id].pts, a = p[0], z = p[p.length - 1];
      function dot(q) { return '<circle cx="' + r2(q.x) + '" cy="' + r2(q.y) + '" r="3.8" fill="' + w.color + '"/>'; }
      return '<g class="bb-wire" data-wire-id="' + w.id + '"><path d="' + pathD(p) + '" fill="none" stroke="' + w.color + '" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>' + dot(a) + dot(z) + '</g>';
    }).join('\n');

    var pad = 24, vx = b.x0 - pad, vy = b.y0 - pad, vx1 = b.x1 + pad, vy1 = b.y1 + pad;
    var overlay = [], bad = parsed.badPins || [];
    function say(x, y, size, color, text, bold) {
      overlay.push('<text x="' + r2(x) + '" y="' + r2(y) + '" text-anchor="middle" font-size="' + size + '" fill="' + color + '"' + (bold ? ' font-weight="bold"' : '') + '>' + text + '</text>');
    }
    if (parsed.onboardLedOn) { vy -= 20; say(pico.cx, vy + 22, 13, pal.ok, 'GP25 = オンボードLED（外部配線なし）', true); }
    if (bad.length) { vy -= 16 * bad.length + 4; bad.forEach(function (bp, i) { say(pico.cx, vy + 18 + i * 16, 12, pal.ng, 'GP' + bp.gp + ' は内部専用ピンです'); }); }
    // 案内文はブロックが1つも無いときだけ（待つ・くり返すだけのプログラムで「追加して」と出さない）
    var wsEmpty = !(workspace && workspace.getAllBlocks && workspace.getAllBlocks(false).length > 0);
    if (wsEmpty && !comps.length && !parsed.onboardLedOn && !bad.length) {
      say(pico.cx, vy1 + 20, 20, pal.hint, 'MicroPython ブロックを追加すると');
      say(pico.cx, vy1 + 48, 20, pal.hint, 'ブレッドボード配線図が表示されます');
      vy1 += 72;
    }
    // 部品画像の帰属（Fritzing の Pico は CC BY-SA 3.0。図の中に必ず出す）
    var cr = PARTS['pi-pico'].credit;
    if (cr) overlay.push('<text class="cv-credit" x="' + r2(vx1 - 8) + '" y="' + r2(vy1 - 6) + '" text-anchor="end" font-size="9.5" fill="' + pal.credit + '">' + cr + '</text>');

    var vw = vx1 - vx, vh = vy1 - vy, run = function (f) { return f(); };
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' + r2(vw) + '" height="' + r2(vh) +
      '" viewBox="' + r2(vx) + ' ' + r2(vy) + ' ' + r2(vw) + ' ' + r2(vh) + '" font-family="sans-serif">\n' +
      '<rect x="' + r2(vx) + '" y="' + r2(vy) + '" width="' + r2(vw) + '" height="' + r2(vh) + '" fill="' + pal.paper + '"/>\n' +
      '<g class="bb-static">' + board.svg + '\n' + nums + '</g>\n' + L.pre.map(run).join('\n') + '\n' + pico.svg + '\n' +
      L.parts.map(run).join('\n') + '\n' + wiresSvg + '\n' + overlay.join('\n') + '\n</svg>';

    window.__PYCO_BB_CHECKS = {
      picoTop: PICO_TOP, picoBot: PICO_BOT,
      picoTable: pico.table, picoPinTableOk: pico.pinTableOk,
      checks: verify(L, pico, paths), routeInfo: { cross: R.sol.cross, over: R.sol.over, calls: R.sol.calls, pops: R.sol.pops, cells: R.sol.cells, cols: board.cols }
    };
    // 点検用：線を着地させてよい点（盤の穴と、盤外モジュールの端子）
    window.__PYCO_BB_HOLES = Object.keys(P).map(function (r) { return { ref: r, x: P[r].x, y: P[r].y }; });
    return { svg: svg, compCount: comps.length, wireCount: list.length };
  };

  window.__PYCO_BB_ACTIVE = true;
})();
