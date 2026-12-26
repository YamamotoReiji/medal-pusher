/*!
 * jpc_blue.js — 第10弾: 青JPC モジュール（window.JPCBlue）
 *   ・8ポケット高速回転サテライト（本物の物理演算・結果先決めなし）
 *   ・外れても +100〜+250 ／ 当たれば BLUE JP（mfSilver プール）獲得
 *   ・OKボタンなし（結果表示から約1.3秒で自動クローズ・タップで即スキップ）
 *   ・持ちメダル・JPプールの反映は本体の window.JPCB ブリッジ経由
 */
(function (root) {
  'use strict';

  var M = { id: 'blue', active: false, phase: 'idle', t: 0, timeouts: 0, result: null, __last: null };
  var AUTO_CLOSE = 1.3;

  // 8ポケット高速回転サテライトの物理定数（R = ポケット円盤の外半径 = 1.0）
  var SP = {
    R_OUT: 1.0, R_HUB: 0.36, R_WALL: 1.30, RB: 0.085, RS: 0.022,
    RPIN: 0.06, R_PIN: 1.02,
    G_IN: 2.8, K_TRACK: 0.80, K_POCKET: 2.8,
    E_WALL: 0.15, E_SEP: 0.55, E_PIN: 0.60, E_HUB: 0.40,
    H: 1 / 120, V_SETTLE: 0.07, T_SETTLE: 0.30, MAXT: 12.0,
    V0L: 2.2, V0H: 0.5,
    W0L: 8.5, W0H: 2.5, TL: 2.0, TH: 0.5      // 高速回転（従来 6.0〜7.2 より速い 8.5〜11.0 rad/s）
  };
  var BLUE_POCKETS = [
    { key: 'bluejp', l1: 'BLUE',  l2: 'JP',  c1: '#6fc0ff', c2: '#0e4f8f', ink: '#f0faff' },
    { key: 'p100',   l1: '+100',  l2: '',    c1: '#4ecb7e', c2: '#1c8442', ink: '#06210f' },
    { key: 'p150',   l1: '+150',  l2: '',    c1: '#ffd35c', c2: '#c98a12', ink: '#2a1400' },
    { key: 'p200',   l1: '+200',  l2: '',    c1: '#ff9a5c', c2: '#b3320a', ink: '#fff6ee' },
    { key: 'p250',   l1: '+250',  l2: '',    c1: '#b48bff', c2: '#5a2ab3', ink: '#150430' },
    { key: 'p100b',  l1: '+100',  l2: '',    c1: '#4ecb7e', c2: '#1c8442', ink: '#06210f' },
    { key: 'p150b',  l1: '+150',  l2: '',    c1: '#ffd35c', c2: '#c98a12', ink: '#2a1400' },
    { key: 'p200b',  l1: '+200',  l2: '',    c1: '#ff9a5c', c2: '#b3320a', ink: '#fff6ee' }
  ];
  var BN = BLUE_POCKETS.length;
  var SEG = Math.PI * 2 / BN;

  function $(id) { return document.getElementById(id); }
  function canvasEl() { return $('jpcCanvas'); }
  function bridge() { return root.JPCB; }

  var ST = { phys: null, acc: 0, landT: 0, autoT: 0, theta0: 0, omega0: 0, wheelT: 0, theta: 0 };

  function wheelAt(t) {
    if (t >= ST.wheelT) return { th: ST.theta0 + ST.omega0 * ST.wheelT / 2, om: 0 };
    return { th: ST.theta0 + ST.omega0 * (t - t * t / (2 * ST.wheelT)), om: ST.omega0 * (1 - t / ST.wheelT) };
  }
  function initPhysics() {
    ST.theta0 = Math.random() * Math.PI * 2;
    ST.omega0 = SP.W0L + Math.random() * SP.W0H;
    ST.wheelT = SP.TL + Math.random() * SP.TH;
    var phi0 = Math.random() * Math.PI * 2;
    var v0 = SP.V0L + Math.random() * SP.V0H;
    var r0 = SP.R_WALL - SP.RB - 0.004;
    var w = wheelAt(0);
    ST.theta = w.th;
    ST.phys = {
      x: r0 * Math.cos(phi0), y: r0 * Math.sin(phi0),
      vx: v0 * Math.sin(phi0), vy: -v0 * Math.cos(phi0),
      t: 0, settleT: 0, th: w.th, om: w.om, done: false, pocket: -1, steps: 0
    };
  }
  function physStep(h) {
    var p = ST.phys;
    p.t += h;
    var w = wheelAt(p.t);
    p.th = w.th; p.om = w.om;
    var om = p.om;
    var x = p.x, y = p.y, vx = p.vx, vy = p.vy;
    var i, a, dx, dy, s, cx, cy, ox, oy, d, nx, ny, vn, tx, ty, vt, mind, ux, uy, rvx, rvy;
    var r = Math.sqrt(x * x + y * y) || 1e-6;
    vx -= SP.G_IN * (x / r) * h;
    vy -= SP.G_IN * (y / r) * h;
    var damp = Math.exp(-(r < SP.R_OUT ? SP.K_POCKET : SP.K_TRACK) * h);
    vx *= damp; vy *= damp;
    x += vx * h; y += vy * h;
    r = Math.sqrt(x * x + y * y) || 1e-6;
    if (r > SP.R_WALL - SP.RB) {
      nx = x / r; ny = y / r;
      x = nx * (SP.R_WALL - SP.RB); y = ny * (SP.R_WALL - SP.RB);
      vn = vx * nx + vy * ny;
      if (vn > 0) {
        tx = -ny; ty = nx; vt = (vx * tx + vy * ty) * 0.995; vn = -SP.E_WALL * vn;
        vx = vn * nx + vt * tx; vy = vn * ny + vt * ty;
      }
    }
    r = Math.sqrt(x * x + y * y) || 1e-6;
    if (r < SP.R_HUB + SP.RB) {
      nx = x / r; ny = y / r;
      x = nx * (SP.R_HUB + SP.RB); y = ny * (SP.R_HUB + SP.RB);
      ux = om * (-ny * SP.R_HUB); uy = om * (nx * SP.R_HUB);
      rvx = vx - ux; rvy = vy - uy;
      vn = rvx * nx + rvy * ny;
      if (vn < 0) {
        tx = -ny; ty = nx; vt = (rvx * tx + rvy * ty) * 0.9; vn = -SP.E_HUB * vn;
        vx = ux + vn * nx + vt * tx; vy = uy + vn * ny + vt * ty;
      }
    }
    for (i = 0; i < BN; i++) {
      a = p.th + i * SEG;
      dx = Math.cos(a); dy = Math.sin(a);
      s = x * dx + y * dy;
      if (s < SP.R_HUB) s = SP.R_HUB; else if (s > SP.R_OUT) s = SP.R_OUT;
      cx = s * dx; cy = s * dy;
      ox = x - cx; oy = y - cy;
      d = Math.sqrt(ox * ox + oy * oy); mind = SP.RB + SP.RS;
      if (d < mind) {
        if (d < 1e-9) { ox = 0; oy = 1e-4; d = 1e-4; }
        nx = ox / d; ny = oy / d;
        x += nx * (mind - d); y += ny * (mind - d);
        ux = om * (-cy); uy = om * cx;
        rvx = vx - ux; rvy = vy - uy;
        vn = rvx * nx + rvy * ny;
        if (vn < 0) {
          tx = -ny; ty = nx; vt = (rvx * tx + rvy * ty) * 0.94; vn = -SP.E_SEP * vn;
          vx = ux + vn * nx + vt * tx; vy = uy + vn * ny + vt * ty;
        }
      }
    }
    for (i = 0; i < BN; i++) {
      a = p.th + i * SEG;
      cx = SP.R_PIN * Math.cos(a); cy = SP.R_PIN * Math.sin(a);
      ox = x - cx; oy = y - cy;
      d = Math.sqrt(ox * ox + oy * oy); mind = SP.RB + SP.RPIN;
      if (d < mind) {
        if (d < 1e-9) { ox = 1e-4; oy = 0; d = 1e-4; }
        nx = ox / d; ny = oy / d;
        x += nx * (mind - d); y += ny * (mind - d);
        ux = om * (-cy); uy = om * cx;
        rvx = vx - ux; rvy = vy - uy;
        vn = rvx * nx + rvy * ny;
        if (vn < 0) {
          tx = -ny; ty = nx; vt = (rvx * tx + rvy * ty) * 0.95; vn = -SP.E_PIN * vn;
          vx = ux + vn * nx + vt * tx; vy = uy + vn * ny + vt * ty;
        }
      }
    }
    p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.steps += 1;
    r = Math.sqrt(x * x + y * y);
    var sp = Math.sqrt(vx * vx + vy * vy);
    if (r < SP.R_OUT && sp < SP.V_SETTLE) p.settleT += h; else p.settleT = 0;
    if (p.settleT >= SP.T_SETTLE || p.t >= SP.MAXT) {
      var ang = Math.atan2(y, x);
      var rel = ((ang - p.th) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
      var k = Math.floor(rel / SEG) % BN;
      if (!(k >= 0 && k < BN)) k = 0;
      p.pocket = k;
      p.done = true;
      if (p.t >= SP.MAXT) { p.vx = 0; p.vy = 0; M.timeouts += 1; }
    }
  }

  function landed() {
    var k = ST.phys ? ST.phys.pocket : 0;
    if (!(k >= 0 && k < BN)) k = 0;
    var pk = BLUE_POCKETS[k];
    ST.landT = 0; ST.autoT = 0;
    if (pk.key === 'bluejp') {
      var pool = bridge() ? bridge().poolOf('blue') : 0;
      M.result = { type: 'jp', pocket: k, pool: pool };
      if (bridge()) bridge().showResult('BLUE JP WIN', pool + 'WIN');
    } else {
      var amt = parseInt(pk.key.replace('p', ''), 10) || 0;
      M.result = { type: 'medals', amount: amt, pocket: k };
      if (bridge()) bridge().showResult(amt + 'WIN', 'POCKET ' + pk.l1);
    }
    M.phase = 'result';
    M.__last = { id: 'blue', pocket: k, key: pk.key, result: M.result, timeouts: M.timeouts,
                 t: Math.round(M.t * 1000) / 1000, steps: ST.phys ? ST.phys.steps : 0,
                 omega0: Math.round(ST.omega0 * 100) / 100, okShown: false };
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
    ST.acc = 0; ST.landT = 0; ST.autoT = 0;
    ST.opts = opts || {};
    initPhysics();
    if (bridge()) {
      bridge().title('BLUE JPC', 'blue');
      bridge().badge('JACKPOT CHALLENGE');
      bridge().sub('8-POCKET SATELLITE');
      bridge().stage('');
      bridge().setPhase('spin');
    }
    draw();
  };

  M.update = function (dt) {
    if (!M.active) return;
    M.t += dt;
    if (M.phase === 'spin') {
      var p = ST.phys;
      ST.acc += Math.min(dt, 0.05);
      var guard = 0;
      while (ST.acc >= SP.H && !p.done && guard++ < 12) {
        ST.acc -= SP.H;
        physStep(SP.H);
      }
      if (ST.acc > 0.25) ST.acc = 0;
      if (p.done) landed();
      else draw();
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

  function setupCanvas() {
    var cv = canvasEl();
    if (!cv) return null;
    var rect = cv.getBoundingClientRect ? cv.getBoundingClientRect() : null;
    var cssW = rect && rect.width ? Math.round(rect.width) : 300;
    cssW = Math.min(300, Math.max(200, cssW));
    var dpr = Math.min(2, root.devicePixelRatio || 1);
    cv.width = Math.round(cssW * dpr);
    cv.height = Math.round(cssW * dpr);
    cv.setAttribute('aria-label', 'BLUE JPC 8-POCKET SATELLITE');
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
    var M3 = root.MP3D, p = ST.phys;
    if (!M3 || !p) return;
    var cam = M3.cam(w, w);
    M3.drawWheel(c, {
      w: w, h: w, cam: cam,
      P: { R_OUT: SP.R_OUT, R_HUB: SP.R_HUB, R_WALL: SP.R_WALL, R_PIN: SP.R_PIN, RPIN: SP.RPIN, RB: SP.RB, RING_R: 1.36 },
      theta: p.th,
      pockets: BLUE_POCKETS,
      glow: 'rgba(20,70,120,0.55)',
      trackCol: '#0b1c2c', trackRim: '#3a86c8', ringCol: '#3a86c8', boltCol: '#6fc0ff', sepCol: 'rgba(4,20,40,0.75)',
      wallCol: '#06243e', pin0: '#eaf8ff', pin1: '#6fc0ff', pin2: '#1b5f8c',
      hub0: '#103a5e', hub1: '#06203a', hub2: '#020a14', hubRing: '#6fc0ff', hubInk: '#bfe8ff',
      hubL1: 'BLUE', hubL2: 'JPC', hubF1: 0.040, hubF2: 0.060,
      pointerCol: '#bfe8ff', labelAlpha: 1,
      winPocket: (p.done && p.pocket >= 0) ? p.pocket : -1, landT: ST.landT || 0,
      ball: p
    });
  }

  root.JPCBlue = M;
})(typeof window !== 'undefined' ? window : this);
