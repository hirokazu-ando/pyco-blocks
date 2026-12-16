// ===== 配線図の自動配線ルータ =====
//
// window.PYCO_ROUTER.route(problem) → { paths, cost, cross, over, calls }
//
// 直交する格子の上で、1本ずつ最小コストの道を探す（A*）。描画のことは何も知らない純粋な関数で、
// 直結型（circuit_viewer_direct.js）とブレッドボード型（circuit_viewer_bb.js）の両方から使う。
//
//   problem = {
//     step,                         格子の間隔（px）
//     obstacles: [{x0,y0,x1,y1,pad}],   線が通れない長方形（部品・基板・文字）
//     bounds: {x0,y0,x1,y1},        探す範囲
//     wires: [{ id, net, from:[T], to:[T], join }],
//     effort: 0 | 1                 0=下見（1周だけ） 1=仕上げ（引き直しを繰り返す）
//   }
//   T = { x, y, dx, dy, stub, cost, dot, hole }   端子の位置と、そこから線が出ていく向き。
//       stub=必ずまっすぐ出る長さ。cost=その端子を選ぶときの上乗せ。
//       dot=true は「穴」。どの向きからでも着地でき、ほかの線はその上を通らない。
//       hole=穴の名前。同じ穴に2本は差さない。
//   zones: [{x0,y0,x1,y1,h,v}]  横に走ると h、縦に走ると v だけ1マスごとに上乗せする帯
//   leaf = true の線には、ほかの線は合流しない（部品の脚どうしをつなぐだけの線）
//   join = 同じネットの、もう引いてある線に合流してよいときの上乗せ（無指定なら合流しない）
//
// コスト＝長さ＋曲がり＋ほかの線との交差（重い）＋近すぎる平行線（重い）＋部品のきわ。
// 先に引いた線が後の線のじゃまをするので、外して引き直す（rip-up & reroute）を、
// 全体のコストが下がるかぎり繰り返す。乱数も時計も使わないので、同じ入力なら必ず同じ図になる。
(function () {
  'use strict';

  var C_STEP = 10;      // 1マス進む
  var C_TURN = 42;      // 1回曲がる
  var C_CROSS = 280;    // ほかのネットと直角に交わる
  var C_NEAR = 60;      // ほかのネットと1マスしか離れずに並んで走る（1マスごと）
  var C_OVER = 2600;    // ほかのネットと重なる（事実上の禁止。行き場がないときの最後の手段）
  var C_BLOCK = 5200;   // 部品・文字を突き抜ける（同上）
  var C_BUDGET = 450000;   // 引き直しに使う手数の上限（時計でなく手数で打ち切るので、結果は毎回同じ）
  var C_TRIES = 12, C_MORE = 500000;   // 順番を混ぜて解き直す回数と、その手数の上限
  var C_EDGE = 3;       // 部品のきわ1マス

  function route(pb) {
    var G = pb.step, B = pb.bounds;
    var ox = Math.floor(B.x0 / G), oy = Math.floor(B.y0 / G);
    var W = Math.ceil(B.x1 / G) - ox + 1, H = Math.ceil(B.y1 / G) - oy + 1, N = W * H;
    var calls = 0, pops = 0;

    function ci(x) { var i = Math.round(x / G) - ox; return i < 0 ? 0 : (i >= W ? W - 1 : i); }
    function cj(y) { var j = Math.round(y / G) - oy; return j < 0 ? 0 : (j >= H ? H - 1 : j); }
    function nodeXY(n) { return { x: (n % W + ox) * G, y: ((n / W | 0) + oy) * G }; }

    // ---- 通れない場所（1）と、そのきわ（soft）----
    var block = new Uint8Array(N), soft = new Uint8Array(N);
    (pb.obstacles || []).forEach(function (o) {
      var pad = o.pad == null ? 4 : o.pad;
      var i0 = Math.max(0, Math.ceil((o.x0 - pad) / G) - ox), i1 = Math.min(W - 1, Math.floor((o.x1 + pad) / G) - ox);
      var j0 = Math.max(0, Math.ceil((o.y0 - pad) / G) - oy), j1 = Math.min(H - 1, Math.floor((o.y1 + pad) / G) - oy);
      if (i1 < i0 || j1 < j0) return;
      for (var j = Math.max(0, j0 - 1); j <= Math.min(H - 1, j1 + 1); j++)
        for (var i = Math.max(0, i0 - 1); i <= Math.min(W - 1, i1 + 1); i++) {
          var n = j * W + i;
          if (i >= i0 && i <= i1 && j >= j0 && j <= j1) block[n] = 1; else soft[n] = 1;
        }
    });

    var zh = new Uint8Array(N), zv = new Uint8Array(N);
    (pb.zones || []).forEach(function (o) {
      var i0 = ci(o.x0), i1 = ci(o.x1), j0 = cj(o.y0), j1 = cj(o.y1);
      for (var j = j0; j <= j1; j++) for (var i = i0; i <= i1; i++) { zh[j * W + i] = o.h || 0; zv[j * W + i] = o.v || 0; }
    });

    // ---- 端子。決まった長さだけまっすぐ出し、障害物の外に出た最初の格子点を「出口」にする ----
    function prep(t) {
      var i = ci(t.x), j = cj(t.y), need = Math.round((t.stub == null ? G : t.stub) / G), k = 0;
      while (k < 60) {
        var n = j * W + i;
        if (k >= need && !block[n]) break;
        var i2 = i + t.dx, j2 = j + t.dy;
        if (i2 < 0 || j2 < 0 || i2 >= W || j2 >= H) break;
        i = i2; j = j2; k++;
      }
      return { t: t, node: j * W + i, axis: t.dx ? 0 : 1, out: t.dot ? 0 : t.dx + t.dy * W };   // out=端子から離れる向き
    }
    var netNo = {}, netCnt = 0;
    var ws = pb.wires.map(function (w, k) {
      if (!(w.net in netNo)) netNo[w.net] = ++netCnt;
      return { w: w, k: k, net: netNo[w.net], from: w.from.map(prep), to: w.to.map(prep), path: null };
    });

    // ---- 今ひいてある線の占有（横に走る線・縦に走る線を別々に持つ）----
    var hN = new Int16Array(N), vN = new Int16Array(N), own = new Int16Array(N);
    // 端子から出口までの区間。まだ引いていない線の分も、ほかの線に先に取られないよう常に塗る
    function paintSeg(a, b, net, ownId) {
      var i0 = a % W, j0 = a / W | 0, i1 = b % W, j1 = b / W | 0, n;
      if (j0 === j1) { var s = i0 < i1 ? 1 : -1; for (var i = i0; ; i += s) { n = j0 * W + i; hN[n] = net; if (ownId) own[n] = ownId; if (i === i1) break; } }
      else { var q = j0 < j1 ? 1 : -1; for (var j = j0; ; j += q) { n = j * W + i0; vN[n] = net; if (ownId) own[n] = ownId; if (j === j1) break; } }
    }
    function termCell(p) { return cj(p.t.y) * W + ci(p.t.x); }
    function paintTerm(p, net) {
      paintSeg(termCell(p), p.node, net, 0);
      if (p.t.dot) hN[p.node] = vN[p.node] = net;
    }
    var stubs = [];
    ws.forEach(function (w) {
      if (w.from.length === 1) stubs.push([w.from[0], w.net]);
      if (w.to.length === 1) stubs.push([w.to[0], w.net]);
    });
    // 端子から出口の手前までの引き出し線（1=横 2=縦）。ほかの線はここを横切らない（端子につながって見えるため）。
    // 同じネットの線も、すぐ隣を並んで引き返さない
    var lead = new Uint8Array(N);
    stubs.forEach(function (s) {
      if (!s[0].out) return;
      for (var n = termCell(s[0]); n !== s[0].node; n += s[0].out) lead[n] = s[0].axis ? 2 : 1;
    });
    function repaint() {
      hN.fill(0); vN.fill(0); own.fill(0);
      stubs.forEach(function (s) { paintTerm(s[0], s[1]); });
      ws.forEach(function (w) {
        if (!w.path) return;
        var c = w.path.cells;
        for (var i = 1; i < c.length; i++) paintSeg(c[i - 1], c[i], w.net, w.k + 1);
        if (c.length === 1) own[c[0]] = w.k + 1;
        paintTerm(w.path.a, w.net);
        if (w.path.b) paintTerm(w.path.b, w.net);
      });
    }

    // マス n に軸 ax（0=横 1=縦）で入るコスト
    function enter(n, ax, net) {
      var c = C_STEP + (ax ? zv[n] : zh[n]), same = ax ? vN[n] : hN[n], perp = ax ? hN[n] : vN[n];
      if (block[n]) c += C_BLOCK; else if (soft[n]) c += C_EDGE;
      if (same && same !== net) c += C_OVER;
      else if (perp && perp !== net) c += lead[n] ? C_OVER : C_CROSS;
      var a, b, d = ax ? 1 : W;
      if (ax) { a = n % W ? vN[n - 1] : 0; b = n % W < W - 1 ? vN[n + 1] : 0; }
      else { a = n >= W ? hN[n - W] : 0; b = n < N - W ? hN[n + W] : 0; }
      if (a && (a !== net || lead[n - d] === ax + 1)) c += C_NEAR;
      if (b && (b !== net || lead[n + d] === ax + 1)) c += C_NEAR;
      return c;
    }
    function turnAt(n, net) {
      return C_TURN + (((hN[n] && hN[n] !== net) || (vN[n] && vN[n] !== net)) ? C_OVER : 0);
    }

    // ---- A* ----
    var gs = new Int32Array(N * 2), prev = new Int32Array(N * 2), stamp = new Int32Array(N * 2), goal = new Int32Array(N), gStamp = new Int32Array(N), run = 0;
    var heapF = [], heapS = [];
    function push(f, s) {
      var i = heapF.length; heapF.push(f); heapS.push(s);
      while (i) { var p = (i - 1) >> 1; if (heapF[p] <= f) break; heapF[i] = heapF[p]; heapS[i] = heapS[p]; i = p; }
      heapF[i] = f; heapS[i] = s;
    }
    function pop() {
      var s = heapS[0], f = heapF.pop(), q = heapS.pop(), n = heapF.length;
      if (n) {
        var i = 0;
        for (;;) { var c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && heapF[c + 1] < heapF[c]) c++; if (heapF[c] >= f) break; heapF[i] = heapF[c]; heapS[i] = heapS[c]; i = c; }
        heapF[i] = f; heapS[i] = q;
      }
      return s;
    }
    function find(w) {
      calls++; run++;
      var net = w.net, bx0 = W, by0 = H, bx1 = -1, by1 = -1, i, n;
      function addGoal(n, c) {
        if (gStamp[n] === run && goal[n] <= c) return;
        gStamp[n] = run; goal[n] = c;
        var x = n % W, y = n / W | 0;
        if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
      }
      var pinGoal = {}, used = {};
      ws.forEach(function (o) { if (o !== w && o.path) { if (o.path.a.t.hole) used[o.path.a.t.hole] = 1; if (o.path.b && o.path.b.t.hole) used[o.path.b.t.hole] = 1; } });
      function tcost(p) { return (p.t.cost || 0) + (p.t.hole && used[p.t.hole] ? C_BLOCK : 0); }
      w.to.forEach(function (p) { var c = tcost(p); if (!(p.node in pinGoal) || pinGoal[p.node].c > c) { pinGoal[p.node] = { c: c, p: p }; addGoal(p.node, c); } });
      var join = w.w.join;
      if (join != null) ws.forEach(function (o) {
        if (o === w || o.net !== net || !o.path || o.w.leaf) return;
        var c = o.path.cells;
        for (var i = 1; i < c.length; i++) {
          var a = c[i - 1], b = c[i], d = Math.abs(a - b) >= W ? W : 1; if (a > b) d = -d;
          for (var n = a; ; n += d) { if (!(n in pinGoal) && !block[n]) addGoal(n, join); if (n === b) break; }
        }
      });
      function h(s) {   // 残りの見積もり：まっすぐの距離＋どうしても要る曲がり
        var n = s >> 1, x = n % W, y = n / W | 0, dx = x < bx0 ? bx0 - x : x > bx1 ? x - bx1 : 0, dy = y < by0 ? by0 - y : y > by1 ? y - by1 : 0;
        return C_STEP * (dx + dy) + ((s & 1 ? dx : dy) ? C_TURN : 0);
      }
      heapF.length = 0; heapS.length = 0;
      var best = Infinity, bestS = -1;
      function relax(s, g, pv) {
        if (stamp[s] === run && gs[s] <= g) return;
        stamp[s] = run; gs[s] = g; prev[s] = pv;
        n = s >> 1;
        if (gStamp[n] === run) {
          var e = g + goal[n], pg = pinGoal[n];
          if (pg) {
            if (pg.p.out && pv >= 0 && n - (pv >> 1) === pg.p.out) e = Infinity;       // 端子の側から出口へ入る＝自分の引き出し線の上を通っている
            else if (!pg.p.t.dot && pg.p.axis !== (s & 1)) e += C_TURN;
          }
          else {
            // 合流：相手の線と直角に当たるのがよい。ほかのネットが通っている点では合流しない
            if (((s & 1) ? vN[n] : hN[n]) === net) e += C_TURN;
            if ((hN[n] && hN[n] !== net) || (vN[n] && vN[n] !== net)) e += C_OVER;
          }
          if (e < best) { best = e; bestS = s; }
        }
        push(g + h(s), s);
      }
      var backOf = {};
      w.from.forEach(function (p) { if (p.out) backOf[p.node] = -p.out; });
      w.from.forEach(function (p) { relax(p.node * 2 + p.axis, tcost(p), -1 - p.node); if (p.t.dot) relax(p.node * 2 + 1 - p.axis, tcost(p), -1 - p.node); });
      while (heapF.length && heapF[0] < best) {
        var s = pop(), g = gs[s], m = s >> 1, ax = s & 1, x = m % W, y = m / W | 0, tc = 0, t;
        pops++;
        if (g + h(s) >= best) continue;
        t = -1;
        var back = prev[s] < 0 ? backOf[m] : 0;      // 出口から端子のほうへは戻らない
        for (i = 0; i < 4; i++) {
          var a2 = i >> 1, q;
          if (i === 0) { if (x === W - 1) continue; q = m + 1; } else if (i === 1) { if (!x) continue; q = m - 1; }
          else if (i === 2) { if (y === H - 1) continue; q = m + W; } else { if (!y) continue; q = m - W; }
          if (back && q - m === back) continue;
          if (a2 !== ax) { if (t < 0) t = turnAt(m, net); tc = t; } else tc = 0;
          relax(q * 2 + a2, g + tc + enter(q, a2, net), s);
        }
      }
      if (bestS < 0) return null;
      var cells = [], cur = bestS, src;
      for (;;) { var nn = cur >> 1; if (cells[cells.length - 1] !== nn) cells.push(nn); if (prev[cur] < 0) { src = -1 - prev[cur]; break; } cur = prev[cur]; }
      cells.reverse();
      var out = [cells[0]];
      for (i = 1; i < cells.length; i++) {
        if (i === cells.length - 1 || cells[i + 1] - cells[i] !== cells[i] - cells[i - 1]) out.push(cells[i]);
      }
      var A = null; w.from.forEach(function (p) { if (p.node === src && (!A || (p.t.cost || 0) < (A.t.cost || 0))) A = p; });
      var end = out[out.length - 1], pg2 = pinGoal[end];
      return { cells: out, a: A, b: pg2 ? pg2.p : null, on: pg2 ? -1 : own[end] - 1, endCost: (pg2 ? pg2.p.t.cost || 0 : goal[end]) + (A.t.cost || 0) };
    }

    // ---- 図全体のコスト（引き直しの採否に使う）----
    var stat = { cross: 0, over: 0 };
    function total() {
      repaint();
      var sum = 0, keys = {}; stat.cross = 0; stat.over = 0;
      ws.forEach(function (w) {
        if (!w.path) { sum += 50000; return; }
        [w.path.a, w.path.b].forEach(function (p) { if (p && p.t.hole) { if (keys[p.t.hole]) { sum += C_BLOCK; stat.over++; } keys[p.t.hole] = 1; } });
        var c = w.path.cells; sum += w.path.endCost;
        var ax = w.path.a.t.dot && c.length > 1 ? (Math.abs(c[1] - c[0]) >= W ? 1 : 0) : w.path.a.axis;
        for (var i = 1; i < c.length; i++) {
          var d = Math.abs(c[i] - c[i - 1]) >= W ? W : 1, a2 = d === W ? 1 : 0; if (c[i] < c[i - 1]) d = -d;
          if (a2 !== ax) { var tc = turnAt(c[i - 1], w.net); if (tc >= C_OVER) stat.over++; sum += tc; ax = a2; }
          for (var n = c[i - 1]; n !== c[i];) {
            n += d; var e = enter(n, a2, w.net); sum += e;
            if (e >= C_OVER) stat.over++; else if (e % 1000 >= C_CROSS) stat.cross++;
          }
        }
        if (w.path.b && !w.path.b.t.dot && w.path.b.axis !== ax) sum += C_TURN;
      });
      return sum;
    }
    var version = 0, tried = {};
    function tryList(list) {           // list の線を外し、その順に引き直す。良くならなければ元へ戻す
      var key = list.map(function (w) { return w.k; }).join(',');
      if (tried[key] === version || pops > budget) return false;   // 前に試してから図が変わっていない
      tried[key] = version;
      var old = list.map(function (w) { return w.path; });
      list.forEach(function (w) { w.path = null; });
      list.forEach(function (w) { repaint(); w.path = find(w); });
      var c = total();
      if (c < cur) { cur = c; version++; return true; }
      list.forEach(function (w, i) { w.path = old[i]; });
      return false;
    }
    function dependents(w) { return ws.filter(function (o) { return o.path && o.path.on === w.k; }); }
    function withDeps(list) {
      for (var i = 0; i < list.length; i++) dependents(list[i]).forEach(function (o) { if (list.indexOf(o) < 0) list.push(o); });
      return list;
    }

    // 最初の順番：近いものから（まっすぐ届く線を先に通す）。合流できる線は、ネットごとに続けて引く
    function dist(w) {
      var m = Infinity;
      w.from.forEach(function (a) { w.to.forEach(function (b) { m = Math.min(m, Math.abs(a.t.x - b.t.x) + Math.abs(a.t.y - b.t.y) * 1.5); }); });
      return m;
    }
    var cur, budget;
    function solveFrom(order) {
      ws.forEach(function (w) { w.path = null; });
      version++; budget = pops + (pb.effort ? C_BUDGET : C_BUDGET / 4);
      order.forEach(function (w) { repaint(); w.path = find(w); });
      cur = total();
      var rounds = pb.effort ? 4 : 1;
      for (var r = 0; r < rounds; r++) {
        var better = false;
        order.slice().reverse().forEach(function (w) { if (tryList(withDeps([w]))) better = true; });
        if (pb.effort && improve()) better = true;
        if (!better) break;
      }
      return { cost: cur, path: ws.map(function (w) { return w.path; }) };
    }
    function crossPairs() {
      var pairs = [], seen = {};
      repaint();
      ws.forEach(function (w) {
        var c = w.path && w.path.cells; if (!c) return;
        for (var i = 1; i < c.length; i++) {
          var d = Math.abs(c[i] - c[i - 1]) >= W ? W : 1, v = d === W; if (c[i] < c[i - 1]) d = -d;
          for (var n = c[i - 1]; ; n += d) {
            add(v ? hN[n] : vN[n]);
            if (v) { add(n % W ? vN[n - 1] : 0); add(n % W < W - 1 ? vN[n + 1] : 0); }   // 1マスしか離れていない平行線も対象にする
            else { add(n >= W ? hN[n - W] : 0); add(n < N - W ? hN[n + W] : 0); }
            if (n === c[i]) break;
          }
        }
        function add(o) {
            if (o && o !== w.net) ws.forEach(function (q) {
              if (q.net !== o || q === w || seen[w.k + ',' + q.k]) return;
              seen[w.k + ',' + q.k] = 1; pairs.push([q, w]);
            });
        }
      });
      return pairs;
    }
    function len(c) {
      var s = 0; for (var i = 1; i < c.length; i++) { var d = Math.abs(c[i] - c[i - 1]); s += d >= W ? d / W : d; }
      return s;
    }
    function improve() {
      var better = false, pairs = crossPairs();
      // 交わっている2本を、逆の順番で引き直す
      pairs.slice(0, 40).forEach(function (p) { if (tryList(withDeps([p[0], p[1]]))) better = true; });
      // よく交わる線は、その相手をまとめて外し、先に通してみる
      var by = {}; pairs.forEach(function (p) { (by[p[1].k] = by[p[1].k] || []).push(p[0]); });
      Object.keys(by).filter(function (k) { return by[k].length > 1 && by[k].length < 9; }).sort(function (a, b) { return by[b].length - by[a].length || a - b; }).slice(0, 6).forEach(function (k) {
        if (tryList(withDeps([ws[k]].concat(by[k])))) better = true;
      });
      // 遠回りしている線は、それを最初に通して残りを引き直してみる
      ws.map(function (w) { return { w: w, d: w.path ? len(w.path.cells) - dist(w) / G : 0 }; })
        .filter(function (q) { return q.d > 24; }).sort(function (a, b) { return b.d - a.d || a.w.k - b.w.k; }).slice(0, 3).forEach(function (q) {
          if (tryList([q.w].concat(near.filter(function (o) { return o !== q.w; })))) better = true;
        });
      // 合流のあるネットは、まるごと別の順番でも試す
      for (var net = 1; net <= netCnt; net++) {
        var g = ws.filter(function (w) { return w.net === net && w.w.join != null; });
        if (g.length < 2) continue;
        if (tryList(g.slice().sort(function (a, b) { return dist(a) - dist(b) || a.k - b.k; }))) better = true;
        if (tryList(g.slice().sort(function (a, b) { return dist(b) - dist(a) || a.k - b.k; }))) better = true;
      }
      return better;
    }
    var near = ws.slice().sort(function (a, b) { return dist(a) - dist(b) || a.k - b.k; });
    var ans = solveFrom(near);
    // 仕上げでは、遠いものから引いた場合も解いて、よいほうを採る
    if (pb.effort && crossPairs().length) {
      var alt = solveFrom(near.slice().reverse());
      if (alt.cost < ans.cost) ans = alt;
      // まだ交差か遠回りが残っていれば、引く順番を混ぜて何度か解き直す（決まった数列で混ぜるので結果は毎回同じ）
      var seed = 7, limit = pops + C_MORE;
      function shuffled() {
        return ws.map(function (w) { seed = (seed * 16807) % 2147483647; return { w: w, r: seed }; }).sort(function (a, b) { return a.r - b.r; }).map(function (q) { return q.w; });
      }
      for (var t = 0; t < C_TRIES && pops < limit; t++) {
        alt = solveFrom(shuffled());
        if (alt.cost < ans.cost) ans = alt;
      }
    }
    ws.forEach(function (w, i) { w.path = ans.path[i]; });
    cur = total();

    var paths = {};
    ws.forEach(function (w) {
      var p = w.path; if (!p) return;
      var pts = [{ x: p.a.t.x, y: p.a.t.y }];
      p.cells.forEach(function (n) { pts.push(nodeXY(n)); });
      if (p.b) pts.push({ x: p.b.t.x, y: p.b.t.y });
      paths[w.w.id] = { pts: tidy(pts), from: p.a.t, to: p.b ? p.b.t : null, joins: p.b ? null : (ws[p.on] ? ws[p.on].w.id : null) };
    });
    return { paths: paths, cost: cur, cross: stat.cross / 2, over: stat.over, calls: calls, pops: pops, cells: N };
  }

  // 一直線上の余分な点を消す。格子からのごく小さいずれ（1px 未満）は水平・垂直にそろえる
  function tidy(pts) {
    var i, p = pts.map(function (q) { return { x: q.x, y: q.y }; }), n = p.length;
    if (n > 2) {
      if (Math.abs(p[0].x - p[1].x) < 1.2) p[0].x = p[1].x; if (Math.abs(p[0].y - p[1].y) < 1.2) p[0].y = p[1].y;
      if (Math.abs(p[n - 1].x - p[n - 2].x) < 1.2) p[n - 1].x = p[n - 2].x; if (Math.abs(p[n - 1].y - p[n - 2].y) < 1.2) p[n - 1].y = p[n - 2].y;
    }
    var out = [p[0]];
    for (i = 1; i < n; i++) {
      var a = out[out.length - 1], b = p[i], c = p[i + 1];
      if (Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01) continue;
      if (c && ((Math.abs(a.x - b.x) < 0.01 && Math.abs(b.x - c.x) < 0.01) || (Math.abs(a.y - b.y) < 0.01 && Math.abs(b.y - c.y) < 0.01))) continue;
      out.push(b);
    }
    if (out.length === 1) out.push(p[n - 1]);
    return out;
  }

  window.PYCO_ROUTER = { route: route, tidy: tidy, COST: { step: C_STEP, turn: C_TURN, cross: C_CROSS, near: C_NEAR } };
})();

// ============================================================
//  直結型とブレッドボード型で共用する自作の絵
// ============================================================
window.PYCO_ART = {
  // DCモーター（130型）。後ろのふたが上・軸が下。端子はふたに2本立つ金具で、線は先の丸い穴の中心に着く。
  // half=端子の左右の間隔の半分。原点はふたの左上。a,b,y=端子の位置、shaft=本体の下に出る軸の長さ
  motor: function (half) {
    var w = 78, cap = 16, h = 88, shaft = 22, c = w / 2, s = '';
    [c - half, c + half].forEach(function (x) {
      s += '<path d="M' + (x - 3.5) + ' 2 V-10 H' + (x + 3.5) + ' V2 Z" fill="#c9963f" stroke="#8d6f2f"/><circle cx="' + x + '" cy="-10" r="5.5" fill="#d9a84a" stroke="#8d6f2f"/>';
    });
    s += '<rect x="' + (c - 3) + '" y="' + h + '" width="6" height="' + shaft + '" rx="1.5" fill="#e3e5e9" stroke="#8b9098" stroke-width="1.2"/>' +   // 軸
      '<rect x="' + (c - 10) + '" y="' + (h - 2) + '" width="20" height="8" rx="2" fill="#b4b9c1" stroke="#8b9098" stroke-width="1.2"/>' +              // 軸受け
      '<rect x="3" y="0" width="' + (w - 6) + '" height="' + (cap + 4) + '" rx="4" fill="#f3f0ea" stroke="#b6b0a4" stroke-width="1.5"/>' +               // 後ろのふた（樹脂）
      '<rect x="0" y="' + cap + '" width="' + w + '" height="' + (h - cap) + '" rx="7" fill="#c8ccd3" stroke="#8b9098" stroke-width="2"/>' +              // 金属のケース
      '<rect x="12" y="' + (cap + 3) + '" width="12" height="' + (h - cap - 6) + '" rx="3" fill="#e6e8ec"/><rect x="' + (w - 15) + '" y="' + (cap + 3) + '" width="10" height="' + (h - cap - 6) + '" rx="3" fill="#b1b6be"/>';
    return { svg: s, w: w, h: h, shaft: shaft, a: c - half, b: c + half, y: -10 };
  },
  // 卓上の安定化電源（モーター用の外部電源）。上に電圧・電流の表示、右につまみ2個、前面の下に ＋(赤)・−(黒) の端子。
  // 線は端子の中心から下へ出す。volt=電圧の表示。電流は使う部品で変わるので数字を出さない（測った値に見えないように）
  // 原点は箱の左上。a=＋端子の x、b=−端子の x、y=端子の高さ
  psu: function (volt) {
    var w = 120, h = 100, a = 36, b = 84, y = 80, s = '';
    s += '<rect x="10" y="94" width="14" height="6" rx="2" fill="#3a3f47"/><rect x="96" y="94" width="14" height="6" rx="2" fill="#3a3f47"/>' +      // 足
      '<rect x="0" y="0" width="' + w + '" height="96" rx="6" fill="#8f98a3" stroke="#5d6570" stroke-width="2"/>' +                                   // 箱
      '<rect x="5" y="5" width="110" height="86" rx="3" fill="#e9ecef" stroke="#b9c0c8"/>' +                                                           // 前面パネル
      '<rect x="11" y="10" width="66" height="44" rx="3" fill="#14181d" stroke="#3a3f47"/>' +                                                          // 表示の窓
      '<text x="58" y="29" fill="#5dffa0" font-size="18" font-weight="bold" font-family="monospace" text-anchor="end">' + volt + '</text>' +
      '<text x="69" y="29" fill="#5dffa0" font-size="11" font-weight="bold" text-anchor="middle">V</text>' +
      '<line x1="15" y1="33.5" x2="73" y2="33.5" stroke="#2c333b"/><text x="69" y="49" fill="#ffb454" font-size="11" font-weight="bold" text-anchor="middle">A</text>';
    [[96, 21], [96, 43]].forEach(function (k) {                                                                                                         // つまみ
      s += '<circle cx="' + k[0] + '" cy="' + k[1] + '" r="9.5" fill="#4d555f" stroke="#2c333b" stroke-width="1.5"/><circle cx="' + k[0] + '" cy="' + k[1] + '" r="6" fill="#6b7480"/>' +
        '<line x1="' + k[0] + '" y1="' + (k[1] - 1) + '" x2="' + k[0] + '" y2="' + (k[1] - 8) + '" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/>';
    });
    s += '<text x="' + a + '" y="69" fill="#c62828" font-size="14" font-weight="bold" text-anchor="middle">＋</text><text x="' + b + '" y="69" fill="#24272c" font-size="14" font-weight="bold" text-anchor="middle">−</text>' +
      '<circle class="psu-term" cx="' + a + '" cy="' + y + '" r="8" fill="#d22f2f" stroke="#8e1b1b" stroke-width="1.5"/><circle class="psu-term" cx="' + b + '" cy="' + y + '" r="8" fill="#24272c" stroke="#000000" stroke-width="1.5"/>';
    return { svg: s, w: w, h: h, a: a, b: b, y: y, name: '安定化電源（モーター用）' };
  },
  // モーター側の電源の電圧。サーボ SG90（4.8〜6V）・28BYJ-48（5V）・L293D の VCC2（4.5V 以上）のどれも 5V で動くので、1台を共用する
  PSU_VOLT: '5.0'
};
