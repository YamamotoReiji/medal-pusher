/*!
 * jpc_blue.js — 青JPC モジュール（window.JPCBlue）
 *   第13弾: 3色JPC統一 — GOLD のルールに揃えた 2段クルーン（本物の物理演算・結果先決めなし）
 *       上段3穴: NEXT（下段へ）／100WIN／150WIN
 *       下段5穴: BLUE JP（1,000スタート+0.01UP）／300WIN／500WIN／300WIN／300WIN（第16弾: JACKPOT→300WIN）
 *   ・NEXT 突破の前に約0.8秒のカットイン「NEXT STAGE」
 *   ・OKボタンなし（結果表示から約1.3秒で自動クローズ・タップで即スキップ）
 *   ・持ちメダル・JPプールの反映は本体の window.JPCB ブリッジ経由
 */
(function (root) {
  'use strict';

  var M = { id: 'blue', active: false, phase: 'idle', t: 0, timeouts: 0, result: null, __last: null };
  var AUTO_CLOSE = 1.3;
  var NEXT_T = 0.8;   // 第13弾: 上段 NEXT → 下段 の間（カットイン NEXT STAGE）
  var BP = {
    // 第14弾: 球を粘らせる調整 — G 0.8倍・K_AIR/MU_ROLL 0.6倍・V0F 少し上げ・MAXT に余裕
    // 第15弾: 球半径は各STAGE定義の R_BALL（上段0.110＝R_HOLE 0.115／下段0.105＝R_HOLE 0.11）を優先。RB は既定値
    // 第16弾: 「JPCクルーンもSTCみたいに粘るように（穴がでかすぎる）」→ 穴と球を一回り小さく（比率≈0.95）＋空気抵抗/転がり摩擦を下げ・MAXT 28
    G: 27.2, RS: 2.0, R_WALL: 1.0, RB: 0.084, E_WALL: 0.42, K_AIR: 0.14, MU_ROLL: 0.0038,
    H: 1 / 180, FALL_DEPTH: 0.09, V0F: 1.05, V0R: 0.26, MAXT: 28,   // 第15弾: 球大化で周回半径が縮んだぶん V0F 0.78→1.05 で粘りを補償
    STALL_V: 0.10, STALL_T: 0.5, JITTER: 12.0, STALL_BURST: 1.5
  };
  var STAGE1 = {
    label: 'BLUE JPC 上段（3穴）', dist: 0.40, R_HOLE: 0.088, R_BALL: 0.084, R_PIT: 0.20, D: 0.075, lblR: 0.74,   // 第16弾: 一回り小さい穴・球
    holes: [
      { key: 'next', l1: 'NEXT',   col: '#ffe55c', ang: -90 },
      { key: 'p100', l1: '100WIN', col: '#7dffb0', ang: 150 },
      { key: 'p150', l1: '150WIN', col: '#8fd6ff', ang: 30 }
    ]
  };
  var STAGE2 = {
    label: 'BLUE JPC 下段（5穴）', dist: 0.48, R_HOLE: 0.084, R_BALL: 0.080, R_PIT: 0.17, D: 0.075, lblR: 0.80,   // 第16弾: 一回り小さい穴・球
    holes: [
      { key: 'bluejp',  l1: 'BLUE JP', col: '#6fc0ff', ang: -90 },
      { key: 'p300b',   l1: '300WIN',  col: '#ff9a5c', ang: -18 },   // 第16弾: JACKPOT（未使用）→ 300WIN へ差替え
      { key: 'p500',    l1: '500WIN',  col: '#8fd6ff', ang: 54 },
      { key: 'p300c',   l1: '300WIN',  col: '#7dffb0', ang: 126 },
      { key: 'p300d',   l1: '300WIN',  col: '#b48bff', ang: 198 }
    ]
  };

  function $(id) { return document.getElementById(id); }
  function canvasEl() { return $('jpcCanvas'); }
  function bridge() { return root.JPCB; }

  function bowlSlope(r) { var RS = BP.RS; if (r > RS * 0.999) r = RS * 0.999; return r / Math.sqrt(RS * RS - r * r); }
  function holePositions(def) {
    var arr = [];
    for (var i = 0; i < def.holes.length; i++) {
      var h = def.holes[i], a = h.ang * Math.PI / 180;
      arr.push({ idx: i, key: h.key, l1: h.l1, col: h.col, x: def.dist * Math.cos(a), y: def.dist * Math.sin(a) });
    }
    return arr;
  }
  var ST = { def: null, holes: null, ball: null, acc: 0, landT: 0, autoT: 0, transT: 0, trail: [], trailStep: 0, stage: 1, stage1: null, path: [] };

  function newBall(def) {
    var r0 = BP.R_WALL - ((def && def.R_BALL) || BP.RB) - 0.01;   // 第15弾: 球半径は STAGE 定義の R_BALL（穴半径に一致）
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

  function stepBall(p, h, def, holes) {
    if (p.done) return;
    var x = p.x, y = p.y, vx = p.vx, vy = p.vy;
    var r = Math.sqrt(x * x + y * y); if (r < 1e-6) r = 1e-6;
    var i;
    var rb = (def && def.R_BALL) || BP.RB;   // 第15弾: 球半径（壁・描画と共通）
    if (p.fallT > 0) {
      // 第15弾: 入賞した瞬間から穴中心へ吸い込む（旧: 真っ直ぐ水平に流れて穴の端で落ちていた）
      var hf0 = holes[p.hole >= 0 ? p.hole : 0];
      var ck0 = 1 - Math.exp(-90 * h), fd0 = Math.exp(-25 * h);
      vx *= fd0; vy *= fd0;
      x += (hf0.x - x) * ck0;
      y += (hf0.y - y) * ck0;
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
    r = Math.sqrt(x * x + y * y); if (r < 1e-6) r = 1e-6;
    if (r > BP.R_WALL - rb) {
      var nx = x / r, ny = y / r, lim = BP.R_WALL - rb;
      x = nx * lim; y = ny * lim;
      var vn = vx * nx + vy * ny;
      if (vn > 0) {
        var tx = -ny, ty = nx, vt = (vx * tx + vy * ty) * 0.985;
        vn = -BP.E_WALL * vn;
        vx = vn * nx + vt * tx; vy = vn * ny + vt * ty;
      }
    }
    p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.t += h; p.steps += 1;
    var dn = 1e9, di = -1;
    for (i = 0; i < holes.length; i++) {
      var qx = x - holes[i].x, qy = y - holes[i].y;
      var dd = Math.sqrt(qx * qx + qy * qy);
      if (dd < dn) { dn = dd; di = i; }
    }
    if (dn < def.R_HOLE) {
      if (p.fallT === 0) p.hole = di;   // 第15弾: 落下開始時に穴を記録
      p.fallT += h;
      p.drop = 0.5 * BP.G * p.fallT * p.fallT;
      if (p.drop > BP.FALL_DEPTH) { p.done = true; p.hole = di; }
    } else { p.fallT = 0; p.drop = 0; p.hole = -1; }
    if (!p.done && p.t >= BP.MAXT) {
      var ja2 = Math.random() * Math.PI * 2;
      p.vx += Math.cos(ja2) * 1.1; p.vy += Math.sin(ja2) * 1.1;
      p.jitter += 1;
      M.timeouts += 1;
    }
  }

  function setupStage(n) {
    ST.stage = n;
    ST.def = (n === 1) ? STAGE1 : STAGE2;
    ST.holes = holePositions(ST.def);
    ST.ball = newBall(ST.def);
    ST.acc = 0; ST.landT = 0; ST.trail = []; ST.trailStep = 0;
    if (bridge()) {
      bridge().stage('STAGE ' + n + ' / 2');
      bridge().sub(n === 1 ? 'STAGE 1 · 3-HOLE CRUHN' : 'STAGE 2 · 5-HOLE CRUHN');
    }
  }

  function stageDone() {
    var h = ST.holes[ST.ball.hole] || ST.holes[0];
    var gap = Math.sqrt((ST.ball.x - h.x) * (ST.ball.x - h.x) + (ST.ball.y - h.y) * (ST.ball.y - h.y));
    ST.path.push({ stage: ST.stage, key: h.key, label: h.l1, hole: ST.ball.hole,
                   t: Math.round(ST.ball.t * 1000) / 1000, steps: ST.ball.steps, jitter: ST.ball.jitter,
                   gap: Math.round(gap * 1e4) / 1e4 });   // 第15弾: 確定時の穴中心との距離
    if (ST.stage === 1) {
      ST.stage1 = h.key;
      if (h.key === 'next') {
        // 上段突破 → 第13弾: 約0.8秒のカットイン「NEXT STAGE」を挟んで下段5穴へ
        M.phase = 'trans';
        ST.transT = NEXT_T;
        if (bridge()) bridge().sub('STAGE 1 CLEAR!');
        if (bridge() && bridge().cutin) bridge().cutin('nextstage');
        draw();
        return;
      }
      // 上段で 100WIN / 150WIN 確定（下段へ届かず）
      var amt1 = parseInt(h.key.replace('p', ''), 10) || 0;
      M.result = { type: 'medals', amount: amt1, stage1: h.key };
      if (bridge()) bridge().showResult(amt1 + 'WIN', 'STAGE 1');
    } else if (h.key === 'bluejp') {
      var poolB = bridge() ? bridge().poolOf('blue') : 0;
      M.result = { type: 'jp', pool: poolB, stage1: 'next' };
      if (bridge()) bridge().showResult('BLUE JP WIN', poolB + 'WIN');
    } else if (h.key === 'jackpot') {
      var poolJ = bridge() ? (bridge().jackpotPool ? bridge().jackpotPool() : bridge().sevenPool()) : 0;
      M.result = { type: 'jp', jackpot: true, pool: poolJ, stage1: 'next' };
      if (bridge()) bridge().showResult('JACKPOT WIN', poolJ + 'WIN');
    } else {
      var amt = parseInt(h.key.replace('p', ''), 10) || 0;
      M.result = { type: 'medals', amount: amt, stage1: 'next' };
      if (bridge()) bridge().showResult(amt + 'WIN', 'STAGE 2');
    }
    M.phase = 'result';
    ST.autoT = 0; ST.landT = 0;
    M.__last = { id: 'blue', stage: ST.stage, stage1: ST.stage1, path: ST.path.slice(), result: M.result,
                 timeouts: M.timeouts, t: Math.round(M.t * 1000) / 1000, okShown: false };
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
    M.active = true; M.phase = 'spin'; M.t = 0; M.timeouts = 0; M.result = null; M.__last = null;
    ST.stage1 = null; ST.path = []; ST.autoT = 0; ST.transT = 0;
    ST.opts = opts || {};
    if (bridge()) {
      bridge().title('BLUE JPC', 'blue');
      bridge().badge('JACKPOT CHALLENGE');
      bridge().setPhase('spin');
    }
    setupStage(1);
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
      if (ST.ball.done) stageDone();
      draw();
    } else if (M.phase === 'trans') {
      ST.transT -= dt;
      ST.landT += dt;
      if (ST.transT <= 0) {
        M.phase = 'spin';
        setupStage(2);
      }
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
  var BLUE_THEME = { glow: 'rgba(20,70,120,0.50)', rimA: '#d7f2ff', rimB: '#4e9be0', rimC: '#1b5f9a', rimD: '#0a2c4a',
                     dishA: '#081826', dishB: '#0f314e', dishC: '#1c567e', dishD: '#0e3550' };
  function setupCanvas() {
    var cv = canvasEl();
    if (!cv) return null;
    var rect = cv.getBoundingClientRect ? cv.getBoundingClientRect() : null;
    var cssW = rect && rect.width ? Math.round(rect.width) : 300;
    cssW = Math.min(300, Math.max(200, cssW));
    var dpr = Math.min(2, root.devicePixelRatio || 1);
    cv.width = Math.round(cssW * dpr);
    cv.height = Math.round(cssW * dpr);
    cv.setAttribute('aria-label', 'BLUE JPC 2-STAGE CRUHN');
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
      P: { RS: BP.RS, R_WALL: BP.R_WALL, RB: (ST.def.R_BALL || BP.RB), R_HOLE: ST.def.R_HOLE, R_PIT: ST.def.R_PIT, D: ST.def.D,
           Z_RIM: 0.40, R_RIM: 1.07, R_BASE: 1.13 },
      theme: BLUE_THEME, holes: hl, lblR: ST.def.lblR,
      trail: ST.trail, ball: p, fallDepth: BP.FALL_DEPTH,
      ballCols: ST.stage === 1 ? null : ['#eef8ff', '#7cc4ff', '#1b5f9a', '#06203a'],
      winHole: winHole, landT: (M.phase === 'result' || M.phase === 'trans') ? ST.landT : 0
    });
  }

  root.JPCBlue = M;
})(typeof window !== 'undefined' ? window : this);
