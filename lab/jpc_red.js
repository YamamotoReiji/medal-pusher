/*!
 * jpc_red.js — 第10弾: 赤JPC モジュール（window.JPCRed）
 *   ・5穴クルーン × 2連チャンス（本物の物理演算・結果先決めなし）
 *   ・外れても +150〜+300（2回のうち良かった方）／当たれば RED JP（mfBronze プール）獲得
 *   ・OKボタンなし（結果表示から約1.3秒で自動クローズ・タップで即スキップ）
 *   ・持ちメダル・JPプールの反映は本体の window.JPCB ブリッジ経由（同じミニアプリ内で完全共有）
 */
(function (root) {
  'use strict';

  var M = { id: 'red', active: false, phase: 'idle', t: 0, timeouts: 0, result: null, rounds: [], __last: null };
  var AUTO_CLOSE = 1.3;
  var BP = {
    G: 34, RS: 2.0, R_WALL: 1.0, RB: 0.05, E_WALL: 0.42, K_AIR: 0.30, MU_ROLL: 0.008,
    H: 1 / 180, FALL_DEPTH: 0.09, V0F: 0.72, V0R: 0.26, MAXT: 18,
    STALL_V: 0.10, STALL_T: 0.5, JITTER: 12.0, STALL_BURST: 1.5
  };
  // 5穴クルーン（円環配置・隣接中心 2*0.48*sin36°=0.564 > 2*R_PIT=0.42 で穴同士の重なりゼロ）
  var RED_DEF = {
    label: 'RED JPC 5穴クルーン', dist: 0.48, R_HOLE: 0.11, R_PIT: 0.21, D: 0.10, lblR: 0.80,
    holes: [
      { key: 'jp',   l1: 'RED JP', col: '#ff6a5c', ang: -90 },
      { key: 'p150', l1: '+150',   col: '#ffd35c', ang: -18 },
      { key: 'p200', l1: '+200',   col: '#7dffb0', ang: 54 },
      { key: 'p300', l1: '+300',   col: '#8fd6ff', ang: 126 },
      { key: 'p150b', l1: '+150',  col: '#ffd35c', ang: 198 }
    ]
  };

  function $(id) { return document.getElementById(id); }
  function canvasEl() { return $('jpcCanvas'); }
  function bridge() { return root.JPCB; }

  function bowlZ(r) { var RS = BP.RS; if (r > RS * 0.999) r = RS * 0.999; return RS - Math.sqrt(RS * RS - r * r); }
  function bowlSlope(r) { var RS = BP.RS; if (r > RS * 0.999) r = RS * 0.999; return r / Math.sqrt(RS * RS - r * r); }
  function holePositions(def) {
    var arr = [];
    for (var i = 0; i < def.holes.length; i++) {
      var h = def.holes[i], a = h.ang * Math.PI / 180;
      arr.push({ idx: i, key: h.key, l1: h.l1, col: h.col, x: def.dist * Math.cos(a), y: def.dist * Math.sin(a) });
    }
    return arr;
  }
  var ST = { def: null, holes: null, ball: null, acc: 0, landT: 0, autoT: 0, trail: [], trailStep: 0, roundIdx: 0, rounds: [] };

  function newBall() {
    var r0 = BP.R_WALL - BP.RB - 0.01;
    var vc = Math.sqrt(BP.G * bowlSlope(r0) * r0);
    var th = Math.random() * Math.PI * 2;
    var dir = Math.random() < 0.5 ? 1 : -1;
    var v0 = vc * (BP.V0F + BP.V0R * Math.random());
    return {
      x: r0 * Math.cos(th), y: r0 * Math.sin(th),
      vx: -Math.sin(th) * v0 * dir, vy: Math.cos(th) * v0 * dir,
      t: 0, fallT: 0, drop: 0, stallT: 0, done: false, hole: -1, steps: 0, jitter: 0
    };
  }

  // 1ステップ（h 秒）: すり鉢の勾配＋穴の縁の傾斜＋停滞時のみ等方ランダム揺らぎ（結果先決めなし）
  function stepBall(p, h, def, holes) {
    if (p.done) return;
    var x = p.x, y = p.y, vx = p.vx, vy = p.vy;
    var r = Math.sqrt(x * x + y * y); if (r < 1e-6) r = 1e-6;
    var i;
    if (p.fallT > 0) {
      x += vx * h; y += vy * h;
    } else {
      var gz = bowlSlope(r);
      var ax = -BP.G * gz * (x / r), ay = -BP.G * gz * (y / r);
      var ni = -1, nd = 1e9;
      for (i = 0; i < holes.length; i++) {
        var hh = holes[i], dx = x - hh.x, dy = y - hh.y, d = Math.sqrt(dx * dx + dy * dy);
        if (d < nd) { nd = d; ni = i; }
      }
      if (ni >= 0 && nd > def.R_HOLE && nd < def.R_PIT) {
        var u = (nd - def.R_HOLE) / (def.R_PIT - def.R_HOLE);
        var f = 4 * def.D * u * (1 - u * u) / (def.R_PIT - def.R_HOLE);
        ax -= BP.G * f * (x - holes[ni].x) / nd;
        ay -= BP.G * f * (y - holes[ni].y) / nd;
      }
      var sp0 = Math.sqrt(vx * vx + vy * vy);
      if (nd >= def.R_HOLE) {
        if (sp0 < BP.STALL_V || p.stallT > BP.STALL_T) p.stallT += h; else p.stallT = 0;
        if (p.stallT > BP.STALL_T + BP.STALL_BURST) p.stallT = 0;
        if (p.stallT > BP.STALL_T) {
          var ja = Math.random() * Math.PI * 2;
          ax += Math.cos(ja) * BP.JITTER; ay += Math.sin(ja) * BP.JITTER;
          p.jitter += 1;
        }
      }
      vx += ax * h; vy += ay * h;
      var damp = Math.exp(-BP.K_AIR * h);
      vx *= damp; vy *= damp;
      var sp = Math.sqrt(vx * vx + vy * vy), dv = BP.MU_ROLL * BP.G * h;
      if (sp > 1e-9) { var kk = Math.max(0, 1 - dv / sp); vx *= kk; vy *= kk; }
      x += vx * h; y += vy * h;
    }
    // 外周リム壁
    r = Math.sqrt(x * x + y * y); if (r < 1e-6) r = 1e-6;
    if (r > BP.R_WALL - BP.RB) {
      var nx = x / r, ny = y / r, lim = BP.R_WALL - BP.RB;
      x = nx * lim; y = ny * lim;
      var vn = vx * nx + vy * ny;
      if (vn > 0) {
        var tx = -ny, ty = nx, vt = (vx * tx + vy * ty) * 0.985;
        vn = -BP.E_WALL * vn;
        vx = vn * nx + vt * tx; vy = vn * ny + vt * ty;
      }
    }
    p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.t += h; p.steps += 1;
    // 穴の開口内へ入ったら支持なし → 自重で沈み切ったら確定
    var dn = 1e9, di = -1;
    for (i = 0; i < holes.length; i++) {
      var qx = x - holes[i].x, qy = y - holes[i].y;
      var dd = Math.sqrt(qx * qx + qy * qy);
      if (dd < dn) { dn = dd; di = i; }
    }
    if (dn < def.R_HOLE) {
      p.fallT += h;
      p.drop = 0.5 * BP.G * p.fallT * p.fallT;
      if (p.drop > BP.FALL_DEPTH) { p.done = true; p.hole = di; }
    } else { p.fallT = 0; p.drop = 0; }
    if (!p.done && p.t >= BP.MAXT) {
      var ja2 = Math.random() * Math.PI * 2;
      p.vx += Math.cos(ja2) * 1.1; p.vy += Math.sin(ja2) * 1.1;
      p.jitter += 1;
      M.timeouts += 1;
    }
  }

  function roundDone() {
    var h = ST.holes[ST.ball.hole] || ST.holes[0];
    var key = h.key;
    var amt = key === 'jp' ? 0 : parseInt(key.replace('p', ''), 10) || 0;
    ST.rounds.push({ key: key, label: h.l1, hole: ST.ball.hole, amount: amt,
                     t: Math.round(ST.ball.t * 1000) / 1000, steps: ST.ball.steps, jitter: ST.ball.jitter });
    if (key === 'jp' || ST.roundIdx >= 1) { finishRound(); return; }
    ST.roundIdx = 1;
    ST.ball = newBall();
    ST.acc = 0; ST.landT = 0; ST.trail = []; ST.trailStep = 0;
    if (bridge()) bridge().stage('CHANCE 2 / 2');
    if (bridge()) bridge().sub('CHANCE 2 / 2 · 5-HOLE CRUHN');
    draw();
  }

  function finishRound() {
    var jp = false, best = 0;
    for (var i = 0; i < ST.rounds.length; i++) {
      if (ST.rounds[i].key === 'jp') jp = true;
      if (ST.rounds[i].amount > best) best = ST.rounds[i].amount;
    }
    if (jp) {
      var pool = bridge() ? bridge().poolOf('red') : 0;
      M.result = { type: 'jp', pool: pool };
      if (bridge()) bridge().showResult('RED JP WIN', pool + 'WIN');
    } else {
      M.result = { type: 'medals', amount: best };
      var r0 = ST.rounds[0] ? ST.rounds[0].label : '-';
      var r1 = ST.rounds[1] ? ST.rounds[1].label : '-';
      if (bridge()) bridge().showResult(best + 'WIN', 'R1 ' + r0 + ' / R2 ' + r1);
    }
    M.rounds = ST.rounds.slice();
    M.phase = 'result';
    ST.autoT = 0; ST.landT = 0;
    M.__last = { id: 'red', rounds: M.rounds.slice(), result: M.result, timeouts: M.timeouts,
                 t: Math.round(M.t * 1000) / 1000, okShown: false };
    draw();
  }

  function finish() {
    if (!M.active) return;
    var res = M.result;
    M.active = false;
    M.phase = 'idle';
    if (bridge()) bridge().finish(M.id, res);
  }

  M.start = function (opts) {
    M.active = true; M.phase = 'spin'; M.t = 0; M.timeouts = 0; M.result = null; M.rounds = []; M.__last = null;
    ST.def = RED_DEF;
    ST.holes = holePositions(RED_DEF);
    ST.ball = newBall();
    ST.acc = 0; ST.landT = 0; ST.autoT = 0; ST.trail = []; ST.trailStep = 0; ST.roundIdx = 0; ST.rounds = [];
    ST.opts = opts || {};
    if (bridge()) {
      bridge().title('RED JPC', 'red');
      bridge().badge('JACKPOT CHALLENGE');
      bridge().sub('5-HOLE CRUHN ×2');
      bridge().stage('CHANCE 1 / 2');
      bridge().setPhase('spin');
    }
    draw();
  };

  M.update = function (dt) {
    if (!M.active) return;
    M.t += dt;
    if (M.phase === 'spin') {
      ST.acc += Math.min(dt, 0.05);
      var guard = 0;
      while (ST.acc >= BP.H && guard++ < 24 && !ST.ball.done) {
        ST.acc -= BP.H;
        stepBall(ST.ball, BP.H, ST.def, ST.holes);
      }
      if (ST.acc > 0.25) ST.acc = 0;
      if (!ST.ball.done) {
        ST.trailStep += 1;
        if (ST.trailStep >= 8 && ST.ball.fallT === 0) {
          ST.trailStep = 0;
          ST.trail.push({ x: ST.ball.x, y: ST.ball.y });
          if (ST.trail.length > 32) ST.trail.shift();
        }
      }
      if (ST.ball.done) roundDone();
      draw();
    } else if (M.phase === 'result') {
      ST.landT += dt;
      ST.autoT += dt;
      if (ST.autoT >= AUTO_CLOSE) finish();
      else draw();
    }
  };

  M.skip = function () {
    if (M.active && M.phase === 'result') finish();
  };

  // ---- 描画（斜め3D・window.MP3D の共通ボウル描画へ） ----
  var RED_THEME = { glow: 'rgba(120,30,36,0.50)', rimA: '#ffe0c0', rimB: '#e86a4a', rimC: '#9a2c1c', rimD: '#4a1208',
                    dishA: '#2a0c10', dishB: '#5a1c20', dishC: '#8a3a2a', dishD: '#5a2414' };
  function setupCanvas() {
    var cv = canvasEl();
    if (!cv) return null;
    var rect = cv.getBoundingClientRect ? cv.getBoundingClientRect() : null;
    var cssW = rect && rect.width ? Math.round(rect.width) : 300;
    cssW = Math.min(300, Math.max(200, cssW));
    var dpr = Math.min(2, root.devicePixelRatio || 1);
    cv.width = Math.round(cssW * dpr);
    cv.height = Math.round(cssW * dpr);
    cv.setAttribute('aria-label', 'RED JPC 5-HOLE CRUHN');
    return { cv: cv, w: cssW, dpr: dpr };
  }
  function draw() {
    var cv = canvasEl();
    if (!cv) return;
    var c = cv.getContext ? cv.getContext('2d') : null;
    if (!c) return;
    var info = setupCanvas();
    var w = info.w, dpr = info.dpr;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, w);
    var M3 = root.MP3D;
    if (!M3 || !ST.holes || !ST.def) return;
    var cam = M3.cam(w, w);
    var hl = [], i, hs = ST.holes;
    for (i = 0; i < hs.length; i++) hl.push({ x: hs[i].x, y: hs[i].y, col: hs[i].col, l1: hs[i].l1, l2: '' });
    var p = ST.ball;
    var winHole = (p && p.done && p.hole >= 0) ? p.hole : -1;
    M3.drawBowl(c, {
      w: w, h: w, cam: cam,
      P: { RS: BP.RS, R_WALL: BP.R_WALL, RB: BP.RB, R_HOLE: ST.def.R_HOLE, R_PIT: ST.def.R_PIT, D: ST.def.D,
           Z_RIM: 0.40, R_RIM: 1.07, R_BASE: 1.13 },
      theme: RED_THEME, holes: hl, lblR: ST.def.lblR,
      trail: ST.trail, ball: p, fallDepth: BP.FALL_DEPTH,
      winHole: winHole, landT: (M.phase === 'result' ? ST.landT : 0)
    });
  }

  root.JPCRed = M;
})(typeof window !== 'undefined' ? window : this);
