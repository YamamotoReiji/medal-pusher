/* ============================================================
   メダルプッシャー エンジン（DOM 非依存・純粋ロジック）
   座標系: x = 左右（半幅 1.0）, y = 奥行き（0 = 奥, CFG.D = 手前エッジ）
           高さ h = テーブル面からの高さ

   1段プッシャー構成:
     テーブルは1段のみ（奥 BACK_Y 〜 手前 D）。
     奥の壁の手前でプッシャー（1段の可動板）が前後に動き、その前端は lip。
     プレイヤーが投入したメダルはプッシャーの手前側（IN_LAND_Y）に落ちる。
     投入着弾位置は常にプッシャー最大前進位置（EDGE_BASE+PUSH_AMP）より手前なので、
     メダルがプッシャーの背後へ潜り込むことはない（y >= lip + 半径 を常に維持）。
     プッシャーの前進と、後から投入されるメダルに押されて手前へ進み、
     先端のエッジプレート（手前 D の手前 LEDGE_LEN が上り坂）で床の層（z=0）はせき止められ、
     せり上がった上層（z>=1）と払い出しメダルは、エッジ手前 LEDGE_TIP_BACK の帯で
     床の層の上を乗り越えながら転がり落ちる（手前向きの加速度 EDGE_TIP_ACC のみ：
     重力で転がり落ちる挙動）。
     重心が手前エッジ D を越えた瞬間に落ちて、中央のシュート口（|x| <= CHUCK_W）から
     輪っかチャッカー（RING_Y）へ滑り落ちて WIN へ落ちる。
     左右の横穴（OUT）は |x| > SIDE_X かつ OUT_START_Y < y < OUT_END_Y の区間。
     横穴は奥（OUT_START_Y）から手前（OUT_END_Y）へシャッター（st.shutter 0〜1）で塞げる：
     シャッターで閉じた区間 y <= shutterEndY では |x| > SIDE_X のメダルは内側の壁（x = ±SIDE_X）で
     押し留められ、開いている手前側の区間だけ OUT に落ちる（OUT_START_Y より奥・OUT_END_Y より手前も壁）。

   ボール（スロットのボール揃い・内部のボール強制供給でテーブル奥に出現）:
     ・青ボール（通常）    : WIN へ落ちたら +50枚
     ・赤ボール（レア）    : WIN へ落ちたら +200枚（高確・確変で確率アップ）
     ・金ボール（超レア）  : WIN へ落ちたら +500枚（常に赤より低確率）
     当選した色のボール図柄（青/赤/金）がリールに3つ揃って止まり、その色のボールが出る。
     数字役は 1〜6 すべてゾロ目（3つ揃い）で、揃っていない出目で当たりになることはない。
     払い出しはスロットの数字揃い（777等）と同じく payoutLeft の払出しキューに積み、
     フィールド手前に落ちた払い出しメダルが WIN へ届いた分だけ held / 累計獲得 /
     mfOut（P/O 計算）へ +1 ずつ計上される（collectBall では直接加算しない）。
     ボールはメダルと同じ物理（プッシャーと周囲のメダルに押された分だけ進む）で、
     勝手に転がる項（BALL_ROLL）は 0。
     左右の OUT の内側にはボールガイドのレールがあり、ボールだけが内側へ弾かれて
     OUT に落ちない（メダルはガイドを越えて OUT へ落ちる）。
     横穴（OUT）に落ちたボールは失われる（通常はガイドで防がれる）。
     持ちメダルが0になると自動補充（AUTO_REFILL）。AUTO は初期 1秒10枚（AUTO_INTERVAL=0.1、
     設定メニューで 1〜40枚/秒に変更可）。画面長押しの連射は 1秒20枚（HOLD_REPEAT_MS=50）。
   ============================================================ */
(function (root) {
  'use strict';

  var CFG = {
    D: 2.10,            // テーブルの奥行き（手前エッジの y）
    R: 0.066,           // メダル半径
    // ---- 1段プッシャー（奥の壁 〜 lip まで前後する可動板） ----
    BACK_Y: 0.02,       // 奥の壁（バックボード）の内側
    WALL_H: 0.12,       // 奥の壁の高さ（描画用）
    PUSHER_H: 0.045,    // プッシャー天面の高さ（描画用。メダルは天面に乗らない）
    EDGE_BASE: 0.44,    // プッシャー前縁の後退位置
    PUSH_AMP: 0.10,     // プッシャー前後のストローク
    PUSH_PERIOD: 2.4,   // プッシャー1往復の秒数
    // ---- 手前のエッジプレート（WIN 落ち口手前の上り坂） ----
    LEDGE_LEN: 0.095,   // 先端のエッジプレート長（WIN 落ち口 D の手前から）
    LEDGE_H: 0.030,     // エッジの盛り上がり高さ
    // 上層メダル(z>=1)が床の層(z=0)の上を乗り越えて進める帯の奥行き（エッジ手前この距離まで）。
    //   帯に入った上層メダル（と払い出しメダル）は、手前向きに重力で転がるように加速度だけがかかり、
    //   重心が y > D を越えた瞬間に落ちる（摩擦 FRICTION_TAU で終端速度 ≈ ACC*TAU）。
    LEDGE_TIP_BACK: 0.10,
    EDGE_TIP_ACC: 5.5,   // エッジ直前ギリギリ帯で上層メダルが手前へ転がる加速度（スカスカ防止）
    // ---- 手前→輪っかチャッカーへ伸ばすスロープ（シュート） ----
    CHUTE_END_K: 0.62,  // シュート終端（輪っかの上）の半幅 = CHUCK_W * この係数
    CHUTE_SPEED: 0.42,  // シュート上を滑り落ちる奥行き方向の速さ（世界単位/s）
    CHUTE_GUIDE: 10,    // シュートの中央へ寄せる強さ（1/s）
    FIELD_EMERGENCY_MIN: 36, // フィールドのメダルがこれ未満に減ったときだけ奥から補充
    EMERGENCY_FEED_INTERVAL: 1.5, // 非常時補充の最短間隔（秒）
    SIDE_X: 0.66,       // これより外は横穴（OUT）
    OUT_START_Y: 0.42,  // 横穴（OUT）の奥側の端。ここから手前に向かって横穴が空いている
    OUT_END_Y: 1.84,    // 横穴の手前側の終わり。これより手前（エッジの手前）はサイドの壁になる
    SHUTTER_DEFAULT: 0.40, // 横穴シャッターの初期位置（0.40=40%閉じ, 0=全開, 1=全閉）。保存値 st.shutter が優先
    FIELD_X: 0.80,      // 台の外観上の縁（描画のみ）
    CABINET_X: 1.10,    // 描画のみ：筐体側面パネルの外側（縦長テーブルの左右の余白を埋める）
    // ---- ボールガイド（左右の OUT の内側の縁に沿うガードレール） ----
    //   ボール半径 BALL_R(0.086) はメダル R(0.066) より大きいので、
    //   レールの位置（BALL_GUIDE_X）より外へボールの中心が出られない。
    //   メダルは従来どおり |x| > SIDE_X で OUT に落ちる（ガイドはメダルを通す）。
    BALL_GUIDE_X: 0.652,      // ガードレールの中心線 x（SIDE_X - 0.008）
    BALL_GUIDE_Y0: 0.42,      // ガードの奥側の端（OUT 横穴と同じ範囲 = OUT_START_Y）
    BALL_GUIDE_BOUNCE: 0.45,  // ガイドに当たったボールの跳ね返り
    MAX_HOLD: 9,        // 保留の最大数
    MIN_SPIN: 0.36,     // 1回転の最短秒数
    MAX_SPIN: 0.42,     // 1回転の最長秒数
    RESULT_GAP: 0.05,   // 出目確定から次の回転までの間隔（ハズレ）
    WIN_WAIT: 1.0,      // 揃った（当たり）とき、次の回転まで出目と当選メッセージを見せる1秒の余韻
    // ---- 内部制御（払出率・P/O 補正） ----
    MF_RATIO: 1.00,              // 目標払出率（1.00 = 100%）。目標OUT = 累計IN × 1.00
    // ---- P/O 下振れ補正（吸い込みすぎ対策） ----
    //   目標 P/O（MF_RATIO）に対する差枚がマイナスに乖離するほど当たり確率をブーストする。
    //   下振れ -MF_PO_BOOST_FREE までは補正なし、そこから MF_PO_BOOST_STEP 枚ごとに +1 倍、
    //   上限 MF_PO_BOOST_MAX 倍。差枚が 0 付近に戻れば通常確率（1倍）に戻る。
    MF_PO_BOOST_FREE: 300,
    MF_PO_BOOST_STEP: 1000,
    MF_PO_BOOST_MAX: 4.0,
    MF_INIT_IN: 200,             // IN初期値（P/O計算の基準）
    MF_EVAL_SPINS: [10, 30, 50, 100, 200], // 差枚の再計算間隔（この中からランダムに選ぶ）
    MF_HIT_LOW: 300,             // Low 1/300
    MF_HIT_NORMAL: 20,           // Normal 1/20
    MF_HIT_HIGH: 5,              // High 初期値 1/5（差枚で 1/10→1/6→1/2 に上書き）
    MF_HIT_KAKUHEN: 4,           // 確変 初期値 1/4（差枚で 1/5→1/1 に上書き）
    MF_BET_KAKUHEN: 2,           // 確変中のベット倍率（2倍）
    MF_SEVEN_INIT: 100,          // SevenBonus 初期値（払出後 100 にリセット）
    MF_SEVEN_CAP: 7777,
    // JP プール（BRONZE/SILVER/GOLD）— 現在は払い出しには使わないが、保存値の互換のため蓄積と保存は残す
    MF_JP_BRONZE_INIT: 100, MF_JP_BRONZE_CAP: 100, MF_JP_BRONZE_RESET: 50,
    MF_JP_SILVER_INIT: 300, MF_JP_SILVER_CAP: 1000, MF_JP_SILVER_RESET: 150,
    MF_JP_GOLD_INIT: 500, MF_JP_GOLD_CAP: 5000, MF_JP_GOLD_RESET: 300,
    MF_JITAN_HOLD: 7,            // 時短: 保留がこの数以上なら高速回転
    DROP_X_MAX: 0.52,   // 投入の狙い X の上限（横穴の内側まで）
    IN_LAND_Y: 0.640,   // 投入メダルが落ちる奥行き（プッシャー最大前進の前端の少し手前）
    IN_LAND_JITTER: 0.018,
    IN_LAND_SPAN: 0.046, // 着弾 y の許容幅（[PUSH_MAX+R+0.004] 〜 +この幅）
    IN_DROP_H: 0.55,    // 投入メダルを落とし始める高さ（着地面から）
    RING_Y: 2.185,      // WIN 回収エリア中央の輪っかチャッカーを通過する奥行き（D + 0.085）
    RING_H: 0.32,       // 描画用：輪っか通過時の落下高さ（見た目と判定を合わせる）
    CHUCK_W: 0.26,      // 輪っかの通過判定 半幅（全幅 2*FIELD_X の約33%）
    G: 16,              // 高さ方向の重力
    FRICTION_TAU: 0.20, // 面内摩擦（速度の減衰時定数 秒）
    START_HELD: 500,    // 初回の持ちメダル
    COIN_CAP: 650,      // 念のための上限
    AUTO_REFILL: 100,   // 持ちメダルが0になったときの自動補充枚数
    AUTO_INTERVAL: 0.1, // AUTO投入の間隔（秒）＝10枚/秒（ページ側で 1/autoRate に上書き）
    // メニューの「オート投入速度（枚/秒）」手打ち入力の範囲と初期値（ページ側で AUTO_INTERVAL = 1/autoRate にする）
    AUTO_RATE_DEFAULT: 10,  // オート投入速度の初期値（枚/秒）
    AUTO_RATE_MIN: 1,
    AUTO_RATE_MAX: 40,      // オート投入速度の上限（1〜40枚/秒）
    HOLD_REPEAT_MS: 50,     // 画面長押しの連射間隔（50ms = 1秒20枚）
    AUTO_AIM_X: 0.44,   // AUTO投入の狙いXの振れ幅（テーブルの幅いっぱいに均等に落とす）
    // ---- フィールドのボール（スロットのボール揃いでテーブル奥に出現する物理ボール） ----
    BALL_R: 0.086,          // ボール半径（メダルの約1.3倍）
    BALL_SPAWN_Y: 0.700,    // 出現する奥行き（テーブル奥・プッシャーのすぐ手前）
    BALL_SPAWN_JITTER: 0.030,
    BALL_SPAWN_X: 0.52,     // 出現する左右の振れ幅
    BALL_DROP_H: 0.46,      // 落とし始める高さ
    BALL_STOCK_MAX: 10,     // 盤面に同時に出るボールの上限（最大10球）
    BALL_PAY_BLUE: 50,      // 青ボールを WIN へ落としたときの払い出し枚数
    BALL_PAY_RED: 200,      // 赤ボールを WIN へ落としたときの払い出し枚数
    BALL_PAY_GOLD: 500,     // 金ボールを WIN へ落としたときの払い出し枚数（赤よりレア）
    // ボールの色確率（Low / Normal / High / 確変）。
    //   高確・確変の赤率アップ（Low 15% / Normal 20% / High 40% / 確変 60%）
    BALL_RED_RATE: [0.15, 0.20, 0.40, 0.60],
    // 金ボール確率（Low / Normal / High / 確変）。常に同じモードの赤率より低い
    BALL_GOLD_RATE: [0.005, 0.01, 0.02, 0.03],
    BALL_SP_MAX: 3,         // SPゲージ満タン（3）で次のボールは赤確定
    BALL_ROLL: 0,           // ボールだけ勝手に転がる項（0。メダルと同じく押された分だけ進む）
    SLOP: 0.0264,       // メダル同士の重なり許容（＝R*0.40）。同層の最小中心距離は 2R - SLOP = 1.6R
    LAYER_MIN_K: 0.62,  // 層が違う（z が違う）同士の最小中心距離の係数（同層の 62% ≒ 0.99R）
    STACK_H: 0.024,     // 1層乗り上げたときの高さ（世界単位 ≒ R*0.36）
    MAX_Z: 2,           // 乗り上げられる最大層（0 = 床, 1, 2）
    RIDE_OVER: 0.012,   // 同層でこの重なり（世界単位 ≒ R*0.18）を超えたら上の層へ乗り上げる
    RIDE_PROB: 0.70     // 乗り上げ判定の確率
  };

  // 下段手前（落ち口 D の中央 = 半幅 CHUCK_W）から輪っかチャッカー（RING_Y）へ伸びるシュート
  // 入口は CHUCK_W、終端は CHUCK_W*CHUTE_END_K へ絞られ、高さは LEDGE_H から -RING_H へ下る。
  // 入口（|x| <= CHUCK_W）から入ったメダルは全部このシュートに乗り、輪っか（|x| <= CHUCK_W）を通過する。
  function chuteHalf(y) {
    var k = (y - CFG.D) / (CFG.RING_Y - CFG.D);
    if (k < 0) k = 0; else if (k > 1) k = 1;
    return CFG.CHUCK_W * (1 + (CFG.CHUTE_END_K - 1) * k);
  }
  function chuteHeight(y) {
    var k = (y - CFG.D) / (CFG.RING_Y - CFG.D);
    if (k < 0) k = 0; else if (k > 1) k = 1;
    return CFG.LEDGE_H + (-CFG.RING_H - CFG.LEDGE_H) * k;
  }

  // 先端のエッジプレート：WIN 落ち口 D の手前 LEDGE_LEN が上り坂（D で LEDGE_H）
  function lowerEdgeLift(y) {
    var foot = CFG.D - CFG.LEDGE_LEN;
    if (y <= foot) return 0;
    var k = (y - foot) / CFG.LEDGE_LEN;
    if (k > 1) k = 1;
    return CFG.LEDGE_H * k;
  }

  // テーブル面の表面高さ（エッジを含む）
  function lowerSurface(y) { return lowerEdgeLift(y); }

  // リールの図柄（faces 配列のインデックス）
  //   0 = '7'（777 セブンボーナス専用）
  //   1..6 = 数字役 1..6 のゾロ目（3, 5, 8, 2, 4, 6）：役 0..5 は face = 1 + role
  //   7 = 'BAR'（ハズレ・リーチ用）
  //   8 = 青ボール / 9 = 赤ボール / 10 = 金ボール（当選した色のボール図柄が3つ揃う）
  var FACES = ['7', '3', '5', '8', '2', '4', '6', 'BAR', 'BLUE', 'RED', 'GOLD'];
  var BALL_FACES = { blue: 8, red: 9, gold: 10 };

  // ------------------------------------------------------------
  // 内部抽選テーブル
  //   成立役の並びは [1,2,3,4,5,6,7,ボール,予備]（インデックス 0..8）
  // ------------------------------------------------------------
  // 成立役の重み [数字1, 数字2, 数字3, 数字4, 数字5, 数字6, 役7(777), ボール, 予備]
  //   index 8 は未使用（重みは全モード 0）。
  //   ボール役(index 7)は全モードで重みを持ち、盤面が BALL_STOCK_MAX=10 球のときは抽選しない。
  //   数字役は 1〜6 すべてゾロ目（3つ揃い）。奇数番号(1,3,5 → index 0,2,4)で確変突入・継続、
  //   偶数番号(2,4,6 → index 1,3,5)で確変終了。Low は確変に入らないよう偶数番号だけに割り当てる。
  var MF = {
    ROLE_W: {
      low:      [0, 100, 0, 200, 0, 200, 30, 30, 0],     // Low（1/300の低配当のみ・確変突入なし）
      normal:   [18, 300, 5, 300, 3, 300, 1, 60, 0],    // Normal（偶数役支配＝確変に入りにくい）
      highA:    [0, 100, 100, 200, 0, 200, 1, 80, 0],   // High: 差枚 >= -500 / <= -5001（else 上書き）
      highB:    [20, 60, 20, 300, 20, 300, 1, 80, 0],   // High: 差枚 -501〜-5000
      kakuhen0: [150, 250, 0, 0, 0, 0, 1, 60, 0],       // 確変: 差枚 >= 0
      kakuhen1: [50, 50, 0, 0, 0, 0, 1, 20, 0],         // 確変: 差枚 -1〜-5000
      kakuhen2: [80, 20, 0, 0, 0, 0, 1, 20, 0]          // 確変: 差枚 <= -5001
    },
    REACH_W: {
      low:    [10, 5, 5, 5, 5, 70],
      normal: [10, 7, 13, 5, 5, 60],
      high:   [20, 10, 10, 10, 10, 40]
    },
    REACH_NAMES: ['tenpai', 'bar', 'renban', 'gyakuren', 'ballhasami', 'normal'],
    SP_RATE: [0.10, 0.15, 0.30, 1.00],   // mode 0..3 (Low/Normal/High/確変) の SPゲージ蓄積率
    MODE_NAMES: ['low', 'normal', 'high', 'kakuhen']
  };

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function num(v, def) { return (typeof v === 'number' && isFinite(v)) ? v : def; }
  function int0(v, def) { return Math.max(0, Math.floor(num(v, def))); }

  // ------------------------------------------------------------
  // 初期化
  // ------------------------------------------------------------
  function createState(saved) {
    saved = saved || {};
    var mfIn0 = int0(saved.mfIn, int0(saved.totalIn, 0) + CFG.MF_INIT_IN);
    var mfOut0 = int0(saved.mfOut, int0(saved.totalWin, 0));
    var st = {
      time: 0,
      phase: 0,
      lip: CFG.EDGE_BASE,
      prevLip: CFG.EDGE_BASE,
      coins: [],
      nextId: 1,

      held: int0(saved.held, CFG.START_HELD),
      totalWin: int0(saved.totalWin, 0),
      totalIn: int0(saved.totalIn, 0),
      outCount: int0(saved.outCount, 0),
      totalSpins: int0(saved.totalSpins, 0),
      jackpots: int0(saved.jackpots, 0),
      rescues: int0(saved.rescues, 0),

      // ---- 内部状態（保存される累計値） ----
      //   mfIn / mfOut が無い保存データでは、既存の totalIn / totalWin から引き継ぐ
      mfIn: mfIn0,
      mfOut: mfOut0,
      mfSeven: num(saved.mfSeven, CFG.MF_SEVEN_INIT),
      mfBronze: num(saved.mfBronze, CFG.MF_JP_BRONZE_INIT),
      mfSilver: num(saved.mfSilver, CFG.MF_JP_SILVER_INIT),
      mfGold: num(saved.mfGold, CFG.MF_JP_GOLD_INIT),
      mfLowRecover: num(saved.mfLowRecover, 0),

      // ---- 内部状態（起動時は Normal から。保存しない） ----
      mfDiff: 0,            // 差枚（キャッシュ。一定回転間隔で再計算）
      mfMode: 1,            // 0 Low / 1 Normal / 2 High / 3 確変（SP率・ボール強制）
      mfSlot: 1,            // 0 Low / 1 Normal / 2 High / 3 確変（当たり確率・成立役重み）
      mfEvalCnt: 0,
      mfEvalIn: 10,
      mfMiss: 0,            // 連続ハズレ（天井9）
      mfSpBall: 0,          // SPゲージ 0..3（満タンで次のボールが赤確定）
      mfJitan: false,       // 時短（高速回転）フラグ
      lastBallWin: null,    // 直近のボールWIN（{red, gold, color, amount, at}）
      ballWins: 0,          // フィールドのボールをWINへ落とした数
      ballOuts: 0,          // フィールドのボールを横穴（OUT）で失った数
      jpcFlash: 0,          // ボールWIN演出用フラッシュ

      // 横穴シャッター（0=全開, 1=全閉）。UIの設定値を保存値から復元する
      shutter: clamp(num(saved.shutter, CFG.SHUTTER_DEFAULT), 0, 1),

      // スロット
      hold: 0,
      spinning: false,
      spinT: 0,
      spinDur: 0.40,
      gapT: 0,
      kakuhen: 0,
      reels: [0, 0, 0],
      lastResult: null,
      resultAge: 99,

      // 払い出しの行列
      payoutLeft: 0,
      payoutTimer: 0,
      payoutInterval: 0.03,

      // 演出用フラッシュ
      chuckFlash: 0,
      winFlash: 0,
      outFlash: 0,

      // AUTO 投入
      auto: false,
      autoTimer: 0,

      // 奥からの非常時補充
      feedTimer: 0,
      backPush: 0,

      events: [],
      rng: Math.random
    };
    st.mfEvalIn = mfPickEvalIn(st);
    st.mfDiff = mfOut0 - CFG.MF_RATIO * mfIn0;   // 起動時点の差枚（以降は一定回転間隔で再計算）
    seedField(st);
    return st;
  }

  function makeCoin(st, o) {
    return {
      id: st.nextId++,
      x: o.x, y: o.y,
      vx: o.vx || 0, vy: o.vy || 0,
      state: 'live',
      air: !!o.air,
      h: o.h || 0,
      hv: o.hv || 0,
      targetH: o.targetH || 0,
      pend: o.pend || null,
      chuck: !!o.chuck,
      payout: !!o.payout,
      feed: !!o.feed,
      glint: o.glint || 0,
      prevY: o.y,
      fallT: 0,
      kind: null,
      dead: false,
      z: o.z || 0,        // 積み重なり層（0=床、1,2=上に乗っている）
      raiseCd: 0,         // 層が変わった直後のクールダウン
      supportT: 0,        // 支えが無い状態の継続時間
      chute: false,       // シュートに乗って落ちている最中か（輪っか判定は chute のみ）
      ball: !!o.ball,     // フィールドの物理ボール
      red: !!o.red,       // 赤ボール（+200枚）
      gold: !!o.gold      // 金ボール（+500枚・赤よりレア）。どちらも false なら青ボール（+50枚）
    };
  }

  // 物の半径（メダル = R / ボール = BALL_R）
  function radOf(c) { return c.ball ? CFG.BALL_R : CFG.R; }

  // プッシャーが最も前へ出たときの前端 y
  function pushMaxY() { return CFG.EDGE_BASE + CFG.PUSH_AMP; }

  // 横穴シャッター：閉じている区間 [OUT_START_Y, shutterEndY(shutter)] の手前端 y
  //   shutter = 0 → OUT_START_Y（全開・横穴はどこも塞がない）
  //   shutter = 1 → OUT_END_Y（全閉・横穴を全部塞ぐ）
  function shutterEndY(shutter) {
    var s = clamp(num(shutter, 0), 0, 1);
    return CFG.OUT_START_Y + s * (CFG.OUT_END_Y - CFG.OUT_START_Y);
  }
  // 横穴の開いている区間の奥端 y（これより手前〜OUT_END_Y が開いた横穴）
  function outOpenBackY(st) {
    var e = shutterEndY(st && st.shutter);
    return e > CFG.OUT_START_Y ? e : CFG.OUT_START_Y;
  }

  // 最初からフィールドにメダルが積まれている状態をつくる（縦長1段テーブル全体に 190〜230枚）
  //   1層目（六角配置）＋2層目（ランダムに重ねる）＋3層目（小さな山）
  //   ※ 初期配置のメダル同士の重なりは RIDE_OVER 未満に抑える（置いた瞬間に「乗り上げ」判定が
  //      走って勝手に積み上がったり玉が滑り落ちたりしないように。放置で静止を保つ）
  function seedField(st) {
    var R = CFG.R;
    var minD = 2 * R - CFG.SLOP;         // 同層どうしの中心距離（SLOP ぶん重なる）
    var seedStep = 2 * R - Math.min(CFG.SLOP, CFG.RIDE_OVER * 0.5); // 初期配置用：重なり < RIDE_OVER
    var rowStep = seedStep * 0.8660254;  // 六角配置の行間
    var xMax = CFG.SIDE_X - R - 0.022;   // 横穴に入らない余白（ボールガイドの内側）
    var jitter = 0.004;
    var row = 0, y, x, off, i, p;

    // ---- 1層目 ----
    //   プッシャーが最も進んだとき（EDGE_BASE + PUSH_AMP）にも収まる行数だけ置く
    var yMin = pushMaxY() + R + 0.001;
    var yMax = CFG.D - CFG.LEDGE_LEN - 0.010;
    var base = [];
    for (y = yMin; y <= yMax + 1e-6; y += rowStep, row++) {
      off = (row % 2) * seedStep * 0.5;
      for (x = -xMax + off; x <= xMax + 1e-6; x += seedStep) base.push({ x: x, y: y });
    }
    for (i = 0; i < base.length; i++) {
      p = base[i];
      st.coins.push(makeCoin(st, {
        x: clamp(p.x + (st.rng() * 2 - 1) * jitter, -xMax, xMax),
        y: clamp(p.y + (st.rng() * 2 - 1) * jitter, yMin, yMax),
        h: 0, z: 0
      }));
    }

    // ---- 2層目（z=1）: 1層目の上にランダムに重ねる ----
    var z1n = 56, placed = 0, guard = 0;
    var z1 = [], sep = seedStep;
    var zyMax = CFG.D - CFG.LEDGE_LEN - CFG.LEDGE_TIP_BACK - 0.085;   // エッジ帯（うろこ帯）の手前までは置かない
    while (placed < z1n && guard++ < 6000) {
      var px = (st.rng() * 2 - 1) * xMax;
      var py = yMin + st.rng() * (zyMax - yMin);
      var ok = true;
      for (var j = 0; j < z1.length; j++) {
        var ddx = z1[j].x - px, ddy = z1[j].y - py;
        if (ddx * ddx + ddy * ddy < sep * sep) { ok = false; break; }
      }
      if (!ok) continue;
      z1.push({ x: px, y: py });
      st.coins.push(makeCoin(st, { x: px, y: py, h: CFG.STACK_H, z: 1 }));
      placed++;
    }

    // ---- 3層目（z=2）: 2層目の上に小さな山 ----
    var z2n = 14; placed = 0; guard = 0;
    while (placed < z2n && guard++ < 4000 && z1.length) {
      var b0 = z1[Math.floor(st.rng() * z1.length)];
      var ang = st.rng() * Math.PI * 2, rr = st.rng() * R * 0.9;
      var qx = b0.x + Math.cos(ang) * rr, qy = b0.y + Math.sin(ang) * rr;
      if (Math.abs(qx) > xMax || qy < yMin || qy > zyMax) continue;
      st.coins.push(makeCoin(st, { x: qx, y: qy, h: CFG.STACK_H * 2, z: 2 }));
      placed++;
    }

    // ---- 初期ボーナスボール：青・赤・金を1球ずつ盤面に置く ----
    //   盤面中央寄りの見やすい位置に置き、周囲のメダルは取り除いて重なりを防ぐ。
    //   手前エッジ（WIN）から遠く、ボールガイドの内側に収まる位置に限る。
    var seedBalls = [
      { x: -0.32, y: 1.26, red: false, gold: false },   // 青（+50枚）
      { x: 0.00, y: 1.56, red: true, gold: false },     // 赤（+200枚）
      { x: 0.32, y: 1.26, red: false, gold: true }      // 金（+500枚）
    ];
    var ballClear = CFG.BALL_R + R + 0.03;   // ボールとメダルが重ならない間隔
    for (var bi = 0; bi < seedBalls.length; bi++) {
      var sb = seedBalls[bi];
      for (var ci = st.coins.length - 1; ci >= 0; ci--) {
        var bx = st.coins[ci].x - sb.x, by = st.coins[ci].y - sb.y;
        if (bx * bx + by * by < ballClear * ballClear) st.coins.splice(ci, 1);
      }
      st.coins.push(makeCoin(st, {
        x: sb.x, y: sb.y, ball: true, red: sb.red, gold: sb.gold,
        h: lowerSurface(sb.y), glint: 0.3, z: 0
      }));
    }
  }

  // ------------------------------------------------------------
  // メダル投入 / 救済
  // ------------------------------------------------------------
  function insertCoin(st, aimX) {
    if (st.held <= 0) { st.events.push('empty'); return false; }
    if (st.coins.length >= CFG.COIN_CAP) { st.events.push('empty'); return false; }
    st.held -= 1;
    st.totalIn += 1;
    // MF: P/O計算用の累計IN。投入ごとに SevenBonus / JPプールが少しずつ育つ
    st.mfIn += 1;
    if (st.mfIn % 10 === 0) st.mfGold = Math.min(CFG.MF_JP_GOLD_CAP, st.mfGold + 1);
    if (st.mfIn % 50 === 0) st.mfSilver = Math.min(CFG.MF_JP_SILVER_CAP, st.mfSilver + 1);
    if (st.mfIn % 200 === 0) st.mfBronze = Math.min(CFG.MF_JP_BRONZE_CAP, st.mfBronze + 1);
    // 役7（SevenBonus）の蓄積: +1/投入（払出後100にリセット）
    st.mfSeven = Math.min(CFG.MF_SEVEN_CAP, st.mfSeven + 1);
    var aim = (typeof aimX === 'number' && isFinite(aimX)) ? aimX : 0;
    var x = clamp(aim + (st.rng() * 2 - 1) * 0.02, -CFG.DROP_X_MAX, CFG.DROP_X_MAX);
    // 1段テーブルの奥（プッシャー最大前進の前端のすぐ手前）に落とす。
    //   着弾位置は常に pusher の最大前端 + R より手前なので、背後に潜り込まない。
    var yLo = pushMaxY() + CFG.R + 0.004;
    var y = clamp(CFG.IN_LAND_Y + (st.rng() * 2 - 1) * CFG.IN_LAND_JITTER, yLo, yLo + CFG.IN_LAND_SPAN);
    var landH = lowerSurface(y);
    st.coins.push(makeCoin(st, {
      x: x, y: y,
      air: true,
      h: landH + CFG.IN_DROP_H,
      hv: -0.4,
      targetH: landH,
      glint: 0.25
    }));
    st.events.push('insert');
    return true;
  }

  function rescue(st) {
    if (st.held > 0) return false;
    st.held += 100;
    st.rescues += 1;
    st.events.push('rescue');
    return true;
  }

  // ------------------------------------------------------------
  // 払い出しメダル（当たり演出）
  //   中央〜手前エッジ寄りにまとまって落ち、落ちた勢いで
  //   ほぼダイレクトに手前から落ちる（横穴・奥には散らさない）
  // ------------------------------------------------------------
  function spawnPayoutCoin(st) {
    var r1 = st.rng(), r2 = st.rng(), r3 = st.rng(), r4 = st.rng();
    var x = (r1 + r2 - 1) * 0.44;              // 中央寄りの三角分布（±0.44）
    var y = CFG.D - 0.14 + r3 * 0.13;          // 手前エッジ直前（D-0.14 〜 D-0.01）
    var vy = 0.75 + r4 * 0.55;                 // 手前へ転がる勢い 0.75〜1.30（密集していてもダイレクトに落ちる）
    var vx = (st.rng() * 2 - 1) * 0.06;
    var startH = 0.95 + st.rng() * 0.20;
    st.coins.push(makeCoin(st, {
      x: x, y: y,
      air: true,
      h: startH,
      hv: -0.2,
      targetH: 0,
      pend: { vx: vx, vy: vy },
      chuck: true,           // 払い出しメダルはチャッカーを無効化
      payout: true,
      glint: 0.35
    }));
  }

  // ------------------------------------------------------------
  // 奥からの非常時補充（フィールドのメダルが極端に減ったときだけ）
  // ------------------------------------------------------------
  function spawnEmergencyFeedCoin(st) {
    var xLim = CFG.SIDE_X - CFG.R - 0.05;
    var x = (st.rng() * 2 - 1) * xLim;
    var yLo = pushMaxY() + CFG.R + 0.004;
    var y = yLo + st.rng() * CFG.IN_LAND_SPAN;
    st.coins.push(makeCoin(st, {
      x: x, y: y,
      air: true,
      h: 0.30,
      hv: -0.2,
      targetH: 0,
      glint: 0.2,
      feed: true,
      pend: { vx: 0, vy: 0.10 }
    }));
    st.backPush = 0.4;
  }

  // ------------------------------------------------------------
  // フィールドのボール
  //   スロットのボール揃い（または内部のボール強制供給）でテーブル奥に出現。
  //   青ボール = 通常（WIN で +50枚） / 赤ボール = レア（WIN で +200枚） /
  //   金ボール = 超レア（WIN で +500枚・常に赤より低確率）。
  //   赤の確率はモード別 BALL_RED_RATE（Low 15% / Normal 20% / High 40% / 確変 60%）。
  //   金の確率はモード別 BALL_GOLD_RATE（Low 0.5% / Normal 1% / High 2% / 確変 3%）。
  //   青ボールが外れると SPゲージが確率的に溜まり（MF.SP_RATE）、満タン（3）で次のボールは赤確定。
  //   777（SevenBonus）でも SPゲージが満タンになる。
  // ------------------------------------------------------------
  function pickBallColor(st) {
    if ((st.mfSpBall | 0) >= CFG.BALL_SP_MAX) { st.mfSpBall = 0; return 'red'; }
    var mode = clamp(st.mfMode | 0, 0, 3);
    if (st.rng() < CFG.BALL_GOLD_RATE[mode]) return 'gold';
    if (st.rng() < CFG.BALL_RED_RATE[mode]) return 'red';
    if (st.rng() < MF.SP_RATE[mode]) st.mfSpBall = Math.min(CFG.BALL_SP_MAX, (st.mfSpBall | 0) + 1);
    return 'blue';
  }

  // 赤かどうかだけを見る API: 金ボールは赤ではないので false
  function pickBallRed(st) { return pickBallColor(st) === 'red'; }

  function spawnFieldBall(st) {
    var BR = CFG.BALL_R;
    var color = pickBallColor(st);
    var xLim = Math.min(CFG.BALL_SPAWN_X, CFG.BALL_GUIDE_X - BR - 0.03);
    var x = (st.rng() * 2 - 1) * xLim;
    var yLo = pushMaxY() + BR + 0.02;
    var yHi = Math.min(CFG.D - CFG.LEDGE_LEN - 0.20, yLo + 0.10);
    var y = clamp(CFG.BALL_SPAWN_Y + (st.rng() * 2 - 1) * CFG.BALL_SPAWN_JITTER, yLo, yHi);
    var landH = lowerSurface(y);
    st.coins.push(makeCoin(st, {
      x: x, y: y, ball: true, red: color === 'red', gold: color === 'gold',
      air: true,
      h: landH + CFG.BALL_DROP_H,
      hv: -0.2,
      targetH: landH,
      glint: 0.3
    }));
    st.events.push('ballSpawn');
    if (color === 'red') st.events.push('ballSpawnRed');
    else if (color === 'gold') st.events.push('ballSpawnGold');
    return color;
  }

  // フィールド上にいる（まだ WIN / OUT へ落ちていない）ボールの数
  function fieldBallCount(st) {
    var n = 0;
    for (var i = 0; i < st.coins.length; i++) {
      var c = st.coins[i];
      if (c.ball && !c.dead && c.state === 'live') n++;
    }
    return n;
  }

  // フィールドのボールが手前落ち口（WIN）へ落ちたとき：払い出しを行う
  //   スロットの数字揃い（777等）と同じく、払い出しメダルを payoutLeft の行列に積み、
  //   手前から順にフィールドへ落とす（少しフィールドに当たって既存メダルを押し、
  //   WIN へ届いた1枚ごとに held / totalWin / mfOut を +1 する）。
  //   ここで held / totalWin / mfOut を直接加算すれば二重計上になるので加算しない。
  function collectBall(st, red, gold) {
    var color = gold ? 'gold' : (red ? 'red' : 'blue');
    var amt = gold ? CFG.BALL_PAY_GOLD : (red ? CFG.BALL_PAY_RED : CFG.BALL_PAY_BLUE);
    st.ballWins += 1;
    st.payoutLeft += amt;
    // 降ってくる間隔（finishSpin と同じ規則：大量のシャワーは密に）
    st.payoutInterval = st.payoutLeft >= 50 ? 0.021 : (st.payoutLeft >= 15 ? 0.034 : 0.05);
    if (st.payoutTimer < 0) st.payoutTimer = 0;
    st.lastBallWin = { red: color === 'red', gold: color === 'gold', color: color, amount: amt, at: st.time };
    st.jpcFlash = 1.0;
    st.winFlash = gold ? 1.0 : (red ? 0.9 : 0.45);
    st.events.push(gold ? 'ballWinGold' : (red ? 'ballWinRed' : 'ballWinBlue'));
    return amt;
  }

  // ------------------------------------------------------------
  // スロット: 内部抽選
  // ------------------------------------------------------------
  function mfPickEvalIn(st) {
    var arr = CFG.MF_EVAL_SPINS;
    return arr[Math.min(arr.length - 1, Math.floor(st.rng() * arr.length))];
  }

  // 差枚 = 累計OUT − 目標OUT（目標OUT = 累計IN × 1.00）
  function mfDiffNow(st) { return st.mfOut - CFG.MF_RATIO * st.mfIn; }

  // P/O 下振れ補正（POから乖離して吸い込みすぎているときはもっと揃いやすく）
  //   差枚が 0 付近（−MF_PO_BOOST_FREE より上）なら 1 倍（補正なし）。
  //   下振れが深いほど大きくなり、MF_PO_BOOST_STEP 枚ごとに +1 倍、上限 MF_PO_BOOST_MAX 倍。
  function mfPoBoost(diff) {
    var under = -diff;
    if (under <= CFG.MF_PO_BOOST_FREE) return 1;
    return Math.min(CFG.MF_PO_BOOST_MAX, 1 + (under - CFG.MF_PO_BOOST_FREE) / CFG.MF_PO_BOOST_STEP);
  }

  // 当たり確率の分母（slotState と差枚コピーから）
  function mfHitDenom(slot, diff) {
    if (slot === 0) return CFG.MF_HIT_LOW;       // 1/300
    if (slot === 1) return CFG.MF_HIT_NORMAL;    // 1/20
    if (slot === 2) {                             // High: 差枚で上書き 1/10→1/6→1/2
      if (diff >= -500) return 10;
      if (diff >= -5001) return 6;
      return 2;
    }
    // 確変: 差枚 >= 0 → 1/5、差枚 < 0 → 1/1
    return (diff >= 0) ? 5 : 1;
  }

  // 成立役の重み [1,2,3,4,5,6,7,ボール,極]
  function mfRoleWeights(slot, diff) {
    if (slot === 0) return MF.ROLE_W.low;
    if (slot === 1) return MF.ROLE_W.normal;
    if (slot === 2) {
      if (diff >= -500) return MF.ROLE_W.highA;
      if (diff >= -5001) return MF.ROLE_W.highB;
      return MF.ROLE_W.highA;
    }
    if (diff >= 0) return MF.ROLE_W.kakuhen0;
    if (diff >= -5001) return MF.ROLE_W.kakuhen1;
    return MF.ROLE_W.kakuhen2;
  }

  // ハズレ時の出目重み（確変中は常にテンパイ）
  function mfReachWeights(slot) {
    if (slot === 0) return MF.REACH_W.low;
    if (slot === 1) return MF.REACH_W.normal;
    if (slot === 2) return MF.REACH_W.high;
    return null;
  }

  function mfPickWeighted(st, weights) {
    var total = 0, i;
    for (i = 0; i < weights.length; i++) total += weights[i];
    var r = st.rng() * total;
    for (i = 0; i < weights.length; i++) { r -= weights[i]; if (r < 0) return i; }
    return weights.length - 1;
  }

  // ボール維持数 N: 盤面（フィールド上）のボール数が N 未満ならボール役（強制供給）
  function mfBallKeepN(st) {
    // 盤面に保つボール数の目標（最大10球）
    if (st.mfMode === 0) return 2;     // Low（出し過ぎ）: 控えめ
    if (st.mfMode === 3) return 5;     // 確変
    var d = st.mfDiff;
    if (d <= -5000) return 10;         // 最も深い回収帯: 最大10球
    if (d <= -3000) return 8;          // 深い回収帯
    if (d <= -1000) return 6;          // 回収帯
    if (d <= -500) return 4;           // 回収帯（High）
    return 3;                          // Normal / 0付近
  }

  // ボール強制供給（実質の調整弁）
  //   盤面ボール数 = フィールド上にいるボールの数
  //   ※盤面が上限 BALL_STOCK_MAX（10球）に達しているときは、keepN が 10 でも超過しない
  function mfForceBall(st) {
    var total = fieldBallCount(st);
    if (total >= CFG.BALL_STOCK_MAX) return false;   // 上限10球に達したら追加しない
    if (total <= 0) return true;                     // 盤面ボール0個 → 無条件でボール役
    if (st.mfMiss >= 9 && st.kakuhen <= 0 && total < CFG.BALL_STOCK_MAX) return true; // 天井: ハズレ9連続（倍率1時のみ）
    return total < mfBallKeepN(st);
  }

  // ModeChusen(): ①確変中→3 ②mode0ならヒステリシス ③それ以外は差枚で Low/Normal/High
  function modeChusen(st) {
    if (st.kakuhen > 0) { st.mfMode = 3; return; }
    if (st.mfMode === 0) {
      // Low 滞在中: 差枚 <= LowKaifukuSamai（実質0）で Normal へ退出。Low→High は一度では行かない
      if (st.mfDiff <= st.mfLowRecover) st.mfMode = 1;
      return;
    }
    if (st.mfDiff >= 0) {
      st.mfMode = 0;            // 出し過ぎ → Low
      st.mfLowRecover = 0;      // 突入時に LowKaifukuSamai をリセット
    } else if (st.mfDiff >= -500) {
      st.mfMode = 1;            // Normal
    } else {
      st.mfMode = 2;            // 回収し過ぎ → High
    }
  }

  // ハズレ時の出目（リーチ演出）
  //   ハズレの図柄は 0..7（7,3,5,8,2,4,6,BAR）だけを使う（ボール図柄 8..10 は当選時のみ）
  function mfReachFaces(st, reach) {
    var a, b, c, s;
    var NF = 8;                       // 0..7 のハズレ用図柄数
    if (reach === 'tenpai') {
      // テンパイ: 2つ揃い + 3つ目が違う
      a = Math.floor(st.rng() * NF);
      b = (a + 1 + Math.floor(st.rng() * (NF - 1))) % NF;
      return [a, a, b];
    }
    if (reach === 'bar') {
      // BAR絵柄（7）が1つ
      a = Math.floor(st.rng() * 7);
      b = (a + 1 + Math.floor(st.rng() * 6)) % 7;
      return st.rng() < 0.5 ? [7, a, b] : [a, 7, b];
    }
    if (reach === 'renban') {
      s = Math.floor(st.rng() * 6);
      return [s, s + 1, s + 2];
    }
    if (reach === 'gyakuren') {
      s = Math.floor(st.rng() * 6);
      return [s + 2, s + 1, s];
    }
    if (reach === 'ballhasami') {
      // 7 と 7 の間に別の図柄
      a = 1 + Math.floor(st.rng() * 6);
      return [0, a, 0];
    }
    // 通常: 3つとも違う
    var pool = [0, 1, 2, 3, 4, 5, 6, 7];
    for (var k = 0; k < 3; k++) {
      var jj = k + Math.floor(st.rng() * (NF - k));
      var tt = pool[k]; pool[k] = pool[jj]; pool[jj] = tt;
    }
    return [pool[0], pool[1], pool[2]];
  }

  function updateSlot(st, dt) {
    st.resultAge += dt;
    if (st.spinning) {
      st.spinT += dt;
      if (st.spinT >= st.spinDur) finishSpin(st);
    } else if (st.gapT > 0) {
      st.gapT -= dt;
      if (st.gapT < 0) st.gapT = 0;
    }
    if (!st.spinning && st.gapT <= 0 && st.hold > 0) {
      // 時短: 保留7個以上、または確変中のボール役のあとは高速回転
      var fast = (st.hold >= CFG.MF_JITAN_HOLD) || st.mfJitan;
      st.mfJitan = false;
      st.hold -= 1;
      st.spinning = true;
      st.spinT = 0;
      var base = CFG.MIN_SPIN + st.rng() * (CFG.MAX_SPIN - CFG.MIN_SPIN);
      st.spinDur = fast ? base * 0.55 : base;
      st.events.push('spinStart');
    }
  }

  function finishSpin(st) {
    st.spinning = false;
    st.spinT = 0;
    st.totalSpins += 1;

    var inKakuhen = st.kakuhen > 0;                 // 前回転の停止処理で決まった値
    var betMul = inKakuhen ? CFG.MF_BET_KAKUHEN : 1;
    var diff = st.mfDiff;                           // 差枚コピー（差枚の取り込みは ModeChusen 実行時のみ）
    var slot = st.mfSlot;                           // slotState（前回の停止処理で決まった値）
    var mode = st.mfMode;

    // 1) 成立役の抽選（ボール強制供給が優先。そのご当たり確率 → 役の重み）
    var role = -1;                                  // 0..5=数字1..6 / 6=役7 / 7=ボール / 8=極
    if (mfForceBall(st)) {
      role = 7;
    } else {
      var denom = mfHitDenom(slot, diff);
      // 目標P/Oへの下振れ（吸い込みすぎ）補正。差枚マイナスが大きいほど当たりやすい。
      var hitP = Math.min(1, mfPoBoost(diff) / denom);
      if (st.rng() < hitP) {
        var w = mfRoleWeights(slot, diff);
        if (fieldBallCount(st) >= CFG.BALL_STOCK_MAX) { w = w.slice(); w[7] = 0; }  // 上限10球に達したらボール役は引かない
        role = mfPickWeighted(st, w);
      }
    }

    var type = 'none';
    var payout = 0;
    var faces = [0, 0, 0];
    var reach = null;
    var ballColor = null;

    if (role >= 0 && role <= 5) {
      // 数字役 1..6 はすべてゾロ目（3つ揃い）。揃っていない出目で当たりにはならない。
      //   役 0..5 → face = 1 + role（3,5,8,2,4,6 のどれかが3つ揃う）
      //   奇数番号（役 0,2,4）→ 確変突入・継続 / 偶数番号（役 1,3,5）→ 確変終了
      payout = 30 * betMul;                         // 数字役配当 = 30 × 倍率
      type = 'triple';
      var fi = 1 + role;
      faces = [fi, fi, fi];
    } else if (role === 6) {
      // 役7 = SevenBonus: 蓄積全額を払い出し、100 にリセット。おまけで SPゲージ満タン（次のボール赤確定）
      type = 'seven';
      payout = Math.round(st.mfSeven);
      st.mfSeven = CFG.MF_SEVEN_INIT;
      st.mfSpBall = CFG.BALL_SP_MAX;
      faces = [0, 0, 0];
    } else if (role === 7) {
      // ボール揃い: 色（青/赤/金）を先に決めてから、その色のボール図柄（3つ揃い）を出す。
      //   フィールド（テーブル奥）に物理ボールを1個出す（青 +50 / 赤 +200 / 金 +500）。
      //   ここでは払い出さず、ボールが手前落ち口（WIN）へ落ちたときに collectBall で即払い出し。
      type = 'ball';
      ballColor = spawnFieldBall(st);
      var bf = BALL_FACES[ballColor] || BALL_FACES.blue;
      faces = [bf, bf, bf];
      if (inKakuhen) st.mfJitan = true;             // 確変中のボール役 → 時短（高速回転）
    }

    // 2) ハズレ時の出目（リーチ演出）
    if (type === 'none') {
      var rw = mfReachWeights(slot);
      var reachIdx = rw ? mfPickWeighted(st, rw) : 0;   // 確変中は常にテンパイ
      reach = MF.REACH_NAMES[reachIdx] || 'normal';
      faces = mfReachFaces(st, reach);
    }

    // 3) 当たり時の状態更新（当たりでは slotState を mode に同期しない）
    if (role >= 0) {
      st.mfMiss = 0;
      if (role <= 5) {
        if (role % 2 === 0) {            // 奇数役 1,3,5 → 確変突入・継続
          st.kakuhen = 1;
          st.mfSlot = 3;
        } else {                          // 偶数役 2,4,6 → 確変終了
          st.kakuhen = 0;
          if (st.mfMode === 3) st.mfSlot = 1;
        }
      } else if (role === 6) {           // 役7（奇数役）→ 確変突入・継続
        st.kakuhen = 1;
        st.mfSlot = 3;
      }
      // ボールは kakuhen / slotState を変えない
    } else {
      st.mfMiss += 1;
    }

    // 4) 差枚の再計算（10/30/50/100/200 回転のランダム間隔）
    st.mfEvalCnt += 1;
    if (st.mfEvalCnt >= st.mfEvalIn) {
      st.mfDiff = mfDiffNow(st);
      st.mfEvalCnt = 0;
      st.mfEvalIn = mfPickEvalIn(st);
    }

    // 5) ModeChusen（mode の更新）
    modeChusen(st);

    // 6) ハズレ停止時だけ slotState を mode に同期（当たり時は同期しない）
    if (role < 0) st.mfSlot = st.mfMode;

    st.reels = faces;
    if (type === 'seven') st.jackpots += 1;

    st.lastResult = {
      type: type,
      role: role,
      payout: payout,
      faces: faces.slice(),
      reach: reach,
      ball: fieldBallCount(st),
      ballRed: ballColor === 'red',
      ballGold: ballColor === 'gold',
      ballColor: ballColor,
      kakuhen: st.kakuhen,
      inKakuhen: inKakuhen,
      mode: st.mfMode,
      slot: st.mfSlot,
      diff: st.mfDiff,
      at: st.time
    };
    st.resultAge = 0;
    // 揃った（当たり）ときは約1秒、出目と当選メッセージを読む余韻を置いてから次の回転へ。
    // ハズレは従来どおり RESULT_GAP でテンポよく回す。
    st.gapT = (type === 'none') ? CFG.RESULT_GAP : CFG.WIN_WAIT;

    if (payout > 0) {
      st.payoutLeft += payout;
      // 降ってくる間隔（大量のシャワーは密に）
      st.payoutInterval = payout >= 50 ? 0.021 : (payout >= 15 ? 0.034 : 0.05);
      if (st.payoutTimer < 0) st.payoutTimer = 0;
    }

    var ev = 'spinNone';
    if (type === 'seven') ev = 'spinSeven';
    else if (type === 'triple') ev = 'spinTriple';
    else if (type === 'ball') ev = 'spinBall';
    st.events.push(ev);
  }

  // ------------------------------------------------------------
  // 物理
  // ------------------------------------------------------------
  function collide(st) {
    var coins = st.coins;
    var R = CFG.R;
    var minSame = 2 * R - CFG.SLOP;             // 同層の最小中心距離 1.6R
    var minDiff = minSame * CFG.LAYER_MIN_K;    // 層違いの最小中心距離 ≒ 0.99R
    var broad = 2 * CFG.BALL_R * 1.25;          // これより x が離れたら当たりなし（sweep 用）
    var live = [];
    for (var i = 0; i < coins.length; i++) {
      var c = coins[i];
      if (c.air || c.state !== 'live') continue;
      live.push(c);
    }
    live.sort(byX);
    for (var it = 0; it < 3; it++) resolveSweep(live, st, minSame, minDiff, broad);
  }

  function byX(a, b) { return a.x - b.x; }

  // エッジ帯では、上に乗った層（z>=1）のメダルが前にある床の層（z=0）の上を乗り越えて進める
  function edgeRideOver(a, b) {
    var az = a.z | 0, bz = b.z | 0;
    if (az === bz) return false;
    var hi = az > bz ? a : b;
    var lo = az > bz ? b : a;
    if (lo.y < hi.y - 0.005) return false;
    return hi.y > CFG.D - CFG.LEDGE_LEN - CFG.LEDGE_TIP_BACK;
  }

  function resolveSweep(arr, st, minSame, minDiff, broad) {
    var n = arr.length;
    var maxZ = CFG.MAX_Z;
    var rideOver = CFG.RIDE_OVER;
    var R = CFG.R;
    for (var i = 0; i < n; i++) {
      var a = arr[i];
      for (var j = i + 1; j < n; j++) {
        var b = arr[j];
        var dx = b.x - a.x;
        if (dx > broad) break;
        var dy = b.y - a.y;
        if (dy > broad || dy < -broad) continue;
        var same = (a.z | 0) === (b.z | 0);
        if (!same && edgeRideOver(a, b)) continue;
        var minD;
        if (a.ball || b.ball) {
          var rr = (a.ball ? CFG.BALL_R : R) + (b.ball ? CFG.BALL_R : R) - CFG.SLOP;
          minD = same ? rr : rr * CFG.LAYER_MIN_K;
        } else {
          minD = same ? minSame : minDiff;
        }
        var d2 = dx * dx + dy * dy;
        if (d2 >= minD * minD) continue;
        var d = Math.sqrt(d2);
        if (d < 1e-6) { dx = 1e-3; dy = 1e-3; d = Math.sqrt(dx * dx + dy * dy); }
        var nx = dx / d, ny = dy / d;
        var overlap = minD - d;
        var p = overlap * 0.45;
        a.x -= nx * p; a.y -= ny * p;
        b.x += nx * p; b.y += ny * p;
        var vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (vn < 0) {
          var imp = -0.525 * vn;
          a.vx -= imp * nx; a.vy -= imp * ny;
          b.vx += imp * nx; b.vy += imp * ny;
        }
        // 同層で深く重なった（密集して押し込まれた）ら、上の層へ乗り上げる
        if (same && overlap > rideOver) {
          var ca = (a.z | 0) < maxZ && a.raiseCd <= 0;
          var cb = (b.z | 0) < maxZ && b.raiseCd <= 0;
          if (ca || cb) {
            var pick = (ca && cb) ? (st.rng() < 0.5 ? a : b) : (ca ? a : b);
            if (st.rng() < CFG.RIDE_PROB) {
              pick.z = (pick.z | 0) + 1;
              pick.raiseCd = 0.7;
              pick.supportT = 0;
            }
          }
        }
      }
    }
  }

  function physics(st, dt, dLip, lipVel) {
    var R = CFG.R, D = CFG.D, lip = st.lip;
    var coins = st.coins;
    var i, c;

    // 1) 積分・落下・テーブル移動
    for (i = 0; i < coins.length; i++) {
      c = coins[i];
      if (c.glint > 0) c.glint = Math.max(0, c.glint - dt);

      if (c.state === 'fall') {
        c.fallT += dt;
        if (c.kind === 'win' || c.kind === 'ballwin') {
          c.prevY = c.y;
          if (c.chute && c.y < CFG.RING_Y) {
            // 下段手前から伸びるシュートの上：中央へ寄せられながら斜面に沿って輪っかへ滑り落ちる
            c.y += CFG.CHUTE_SPEED * dt;
            c.x -= c.x * Math.min(1, CFG.CHUTE_GUIDE * dt);
            var chw = chuteHalf(c.y);
            if (c.x > chw) c.x = chw; else if (c.x < -chw) c.x = -chw;
            c.h = chuteHeight(c.y);
            c.hv = 0;
          } else {
            c.y += (c.vy + 0.30) * dt;
            c.x += c.vx * dt;
            c.hv -= CFG.G * dt;
            c.h += c.hv * dt;
          }
          // WIN 回収エリア中央の輪っか（チャッカー）を通過したら保留＋1 → スロットが回る
          // シュート（入口 |x|<=CHUCK_W）に乗ったメダルだけが輪っかに届き、必ず |x|<=CHUCK_W で通過する
          // （払い出しメダル・ボールは chuck=true で数えない＝当たりの連鎖で増え続けないように）
          if (!c.chuck && !c.ball && c.chute && c.prevY < CFG.RING_Y && c.y >= CFG.RING_Y && Math.abs(c.x) <= CFG.CHUCK_W) {
            c.chuck = true;
            st.chuckFlash = 0.4;
            if (st.hold < CFG.MAX_HOLD) {
              st.hold += 1;
              st.events.push('chuck');
            } else {
              st.events.push('chuckFull');
            }
          }
        } else {
          c.x += c.vx * dt;
          c.y += c.vy * dt;
          c.hv -= CFG.G * dt;
          c.h += c.hv * dt;
        }
        if (c.h < -0.55 || c.fallT > 1.5) c.dead = true;
        continue;
      }

      if (c.air) {
        c.hv -= CFG.G * dt;
        c.h += c.hv * dt;
        if (c.h <= c.targetH) {
          c.h = c.targetH;
          c.hv = 0;
          c.air = false;
          if (c.pend) { c.vx = c.pend.vx; c.vy = c.pend.vy; c.pend = null; }
          c.glint = 0.22;
          // 着地地点に下の層のメダルが近くにあれば、その上に乗る
          var landZ = 0;
          var landD = (radOf(c) + R) * 0.95, landD2 = landD * landD;
          for (var lk = 0; lk < coins.length; lk++) {
            var lo = coins[lk];
            if (lo === c || lo.air || lo.state !== 'live') continue;
            var ldx = lo.x - c.x, ldy = lo.y - c.y;
            if (ldx * ldx + ldy * ldy < landD2) {
              var nz = (lo.z | 0) + 1;
              if (nz > landZ) landZ = nz;
            }
          }
          if (landZ > CFG.MAX_Z) landZ = CFG.MAX_Z;
          c.z = landZ;
          c.raiseCd = 0.5;
          c.supportT = 0;
          st.events.push('land');
        }
        continue;
      }

      // live
      if (c.raiseCd > 0) c.raiseCd = Math.max(0, c.raiseCd - dt);
      // 積み重なり高さへなめらかに寄せる（床＋エッジの表面に沿う）
      var restH = lowerSurface(c.y) + (c.z | 0) * CFG.STACK_H;
      if (c.h !== restH) {
        c.h += (restH - c.h) * Math.min(1, dt * 14);
        if (Math.abs(restH - c.h) < 0.0004) c.h = restH;
      }
      var damp = Math.exp(-dt / CFG.FRICTION_TAU);
      c.vx *= damp;
      c.vy *= damp;
      c.prevY = c.y;

      // エッジの上に乗った層（z>=1、うろこ状）と払い出しメダルは、帯の中で手前へ転がり落ちる。
      //   一定速度の自動滑落ではなく、加速度（転がり）で手前へ落ちる。
      //   床の層（z=0）はエッジプレートの裾で止まる（下のブロック）。
      if (((c.z | 0) >= 1 || c.payout) && c.y > D - CFG.LEDGE_LEN - CFG.LEDGE_TIP_BACK) {
        c.vy += CFG.EDGE_TIP_ACC * dt;
      }
      c.x += c.vx * dt;
      c.y += c.vy * dt;

      // プッシャー前縁に押される（ボールもメダルも同じ：押された分だけ進む）
      var cr1 = radOf(c);
      var minY = lip + cr1;
      if (c.y < minY) {
        c.y = minY;
        if (c.vy < lipVel) c.vy = lipVel;
      }
      // ボールだけの転がり項は 0（BALL_ROLL=0）。メダルと同じく押された分だけ進む
      if (c.ball && CFG.BALL_ROLL > 0 && dLip > 0 && c.y < D) {
        c.y += CFG.BALL_ROLL * dLip;
      }
    }

    // 2) 衝突
    collide(st);

    // 3) 境界・穴・チャッカー・WIN 落下
    for (i = 0; i < coins.length; i++) {
      c = coins[i];
      if (c.air || c.state !== 'live') continue;

      var cr2 = radOf(c);

      // プッシャー前縁の押し戻し（衝突解決のあとで再度そろえる）
      var minY2 = lip + cr2;
      if (c.y < minY2) {
        c.y = minY2;
        if (c.vy < lipVel) c.vy = lipVel;
      }

      // ボールガイド：左右の OUT の内側のレール。ボールだけ内側に弾かれて OUT に落ちない
      //   （メダルは従来どおり |x| > SIDE_X で OUT へ落ちる）
      if (c.ball && c.y < CFG.OUT_END_Y) {
        var gx = CFG.BALL_GUIDE_X - CFG.BALL_R;
        if (c.x > gx) {
          c.x = gx;
          if (c.vx > 0) c.vx = -c.vx * CFG.BALL_GUIDE_BOUNCE;
        } else if (c.x < -gx) {
          c.x = -gx;
          if (c.vx < 0) c.vx = -c.vx * CFG.BALL_GUIDE_BOUNCE;
        }
      }

      // 先端のエッジ：床に接する層（z=0）のメダルはエッジプレートの裾で止まり、
      // うろこ状にせり上がった層（z>=1）や払い出しメダル・ボールだけがエッジを越えて WIN へ落ちる
      if ((c.z | 0) === 0 && !c.payout && !c.ball) {
        var lFoot = D - CFG.LEDGE_LEN;
        if (c.y > lFoot) {
          c.y = lFoot;
          if (c.vy > 0) c.vy = 0;
        }
      }

      // 横穴（OUT）：開いている区間（shutterEndY 〜 OUT_END_Y）だけ落下する。
      //   シャッターで塞がれた区間・OUT_START_Y より奥・OUT_END_Y より手前は
      //   内側の壁（x = ±SIDE_X）で受け止める
      var inOpenOut = c.y > shutterEndY(st.shutter) && c.y < CFG.OUT_END_Y;
      if (c.y > D) {
        c.state = 'fall';
        c.fallT = 0;
        if (c.vy < 0.12) c.vy = 0.12;
        c.h = 0;
        c.hv = -0.05;
        c.chute = Math.abs(c.x) <= CFG.CHUCK_W;   // 落ち口中央のシュート口（|x|<=CHUCK_W）から入る
        if (c.ball) {
          // ボールが WIN へ落下 → 払い出しキューへ（青 +50 / 赤 +200 / 金 +500）。メダル扱いではない
          c.kind = 'ballwin';
          c.chuck = true;
          collectBall(st, c.red, c.gold);
        } else {
          c.kind = 'win';
          st.held += 1;
          st.totalWin += 1;
          st.mfOut += 1;            // MF: 累計OUT（P/O計算）
          st.winFlash = 0.35;
          st.events.push('win');
        }
      } else if (inOpenOut && Math.abs(c.x) > CFG.SIDE_X) {
        // 左右の横穴（開いている区間）→ OUT（持ちメダルには入らない）
        c.state = 'fall';
        c.fallT = 0;
        c.vx = (c.x > 0 ? 1 : -1) * (0.35 + Math.abs(c.vx) * 0.3);
        c.vy = Math.min(c.vy, 0.1);
        c.hv = -0.02;
        st.outFlash = 0.35;
        if (c.ball) {
          // ボールは横穴で失う（通常はボールガイドで防がれる）
          c.kind = 'ballout';
          c.chuck = true;
          st.ballOuts += 1;
          st.events.push('ballOut');
        } else {
          c.kind = 'out';
          st.outCount += 1;
          st.events.push('out');
        }
      } else if (!inOpenOut) {
        // 横穴の手前側・奥側・シャッターで塞がれた区間はサイドの壁（x = ±SIDE_X）で受け止める
        var sw = CFG.SIDE_X;
        var wx = sw - (cr2 - R);
        if (c.x > wx) { c.x = wx; if (c.vx > 0) c.vx = 0; }
        else if (c.x < -wx) { c.x = -wx; if (c.vx < 0) c.vx = 0; }
      }

      // 積み重なったメダル（z>0）は、下の層の支えが無くなったら落ちる
      if (c.state === 'live' && !c.air && (c.z | 0) > 0) {
        var supported = false;
        var supD = (radOf(c) + R) * 1.05, supD2 = supD * supD;
        for (var sk = 0; sk < coins.length; sk++) {
          var so = coins[sk];
          if (so === c || so.air || so.state !== 'live') continue;
          if ((so.z | 0) >= (c.z | 0)) continue;
          var sdx = so.x - c.x, sdy = so.y - c.y;
          if (sdx * sdx + sdy * sdy < supD2) { supported = true; break; }
        }
        if (supported) {
          c.supportT = 0;
        } else if (c.y > D - CFG.LEDGE_LEN - CFG.LEDGE_TIP_BACK) {
          // エッジの上（せり上がってエッジを越えていく途中）は支えが無くても落とさない
          c.supportT = 0;
        } else {
          c.supportT += dt;
          if (c.supportT > 0.35) {
            c.z = (c.z | 0) - 1;
            c.supportT = 0;
            c.raiseCd = 0.5;
          }
        }
      }
    }

    // 4) 消えたメダルを掃除
    for (i = coins.length - 1; i >= 0; i--) {
      if (coins[i].dead) coins.splice(i, 1);
    }
  }

  // ------------------------------------------------------------
  // 毎フレームの更新
  // ------------------------------------------------------------
  function update(st, dt) {
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.05);
    st.time += dt;

    // 持ちメダルが0になったら自動補充（そのまま遊び続けられる）
    if (st.held <= 0) {
      st.held += CFG.AUTO_REFILL;
      st.rescues += 1;
      st.events.push('rescue');
    }

    // プッシャー
    st.phase = (st.phase + dt / CFG.PUSH_PERIOD) % 1;
    st.prevLip = st.lip;
    st.lip = CFG.EDGE_BASE + CFG.PUSH_AMP * (0.5 - 0.5 * Math.cos(st.phase * Math.PI * 2));
    var dLip = st.lip - st.prevLip;
    var lipVel = dLip / dt;

    // スロット
    updateSlot(st, dt);

    // 払い出しの行列
    if (st.payoutLeft > 0) {
      st.payoutTimer -= dt;
      var guard = 0;
      while (st.payoutLeft > 0 && st.payoutTimer <= 0 && guard++ < 8) {
        spawnPayoutCoin(st);
        st.payoutLeft -= 1;
        st.payoutTimer += st.payoutInterval;
      }
    }

    // フィールドのメダルが極端に減ったときだけ、台が空にならないよう少量ずつ補充する
    st.backPush = Math.max(0, st.backPush - dt);
    if (st.coins.length < CFG.FIELD_EMERGENCY_MIN) {
      st.feedTimer -= dt;
      if (st.feedTimer <= 0) {
        spawnEmergencyFeedCoin(st);
        st.feedTimer = CFG.EMERGENCY_FEED_INTERVAL;
      }
    } else {
      st.feedTimer = 0;
    }

    // AUTO 投入（テーブルの幅いっぱいにランダム・既定10枚/秒＝AUTO_INTERVAL 0.1秒、メニューで1〜40枚/秒）
    if (st.auto) {
      st.autoTimer -= dt;
      if (st.autoTimer <= 0) {
        insertCoin(st, (st.rng() * 2 - 1) * CFG.AUTO_AIM_X);
        st.autoTimer += CFG.AUTO_INTERVAL;
        if (st.autoTimer < 0) st.autoTimer = CFG.AUTO_INTERVAL;
      }
    }

    // 物理（2分割で安定させる）
    var sub = 2, h = dt / sub, s;
    for (s = 0; s < sub; s++) physics(st, h, dLip / sub, lipVel);

    // フラッシュの減衰
    st.chuckFlash = Math.max(0, st.chuckFlash - dt);
    st.winFlash = Math.max(0, st.winFlash - dt);
    st.outFlash = Math.max(0, st.outFlash - dt);
    st.jpcFlash = Math.max(0, st.jpcFlash - dt);
  }

  root.MedalPusherEngine = {
    CFG: CFG,
    FACES: FACES,
    MF: MF,
    pushMaxY: pushMaxY,
    shutterEndY: shutterEndY,
    outOpenBackY: outOpenBackY,
    lowerEdgeLift: lowerEdgeLift,
    lowerSurface: lowerSurface,
    chuteHalf: chuteHalf,
    chuteHeight: chuteHeight,
    createState: createState,
    update: update,
    step: update,
    insertCoin: insertCoin,
    rescue: rescue,
    spawnPayoutCoin: spawnPayoutCoin,
    spawnEmergencyFeedCoin: spawnEmergencyFeedCoin,
    finishSpin: finishSpin,
    mfDiffNow: mfDiffNow,
    mfPoBoost: mfPoBoost,
    mfHitDenom: mfHitDenom,
    mfRoleWeights: mfRoleWeights,
    mfReachWeights: mfReachWeights,
    mfForceBall: mfForceBall,
    mfBallKeepN: mfBallKeepN,
    modeChusen: modeChusen,
    collectBall: collectBall,
    spawnFieldBall: spawnFieldBall,
    pickBallColor: pickBallColor,
    pickBallRed: pickBallRed,
    BALL_FACES: BALL_FACES,
    fieldBallCount: fieldBallCount,
    radOf: radOf
  };

})(typeof window !== 'undefined' ? window : globalThis);
