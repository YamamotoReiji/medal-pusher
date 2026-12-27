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
     先端のエッジプレート（落下ライン edgeDropY = D + EDGE_OVERHANG の手前 LEDGE_LEN が上り坂）で
     床の層（z=0）は停止ライン edgeDropY - FLOOR_EDGE_GAP でせき止められ（銀縁キワキワまで乗る）、
     せり上がった上層（z>=1）と払い出しメダルは、乗り越え帯 (LEDGE_LEN + LEDGE_TIP_BACK) の奥端から床の層の上を乗り越えて進み、
     床の層の停止ラインと同じ位置（傾き始めライン edgeDropY - EDGE_TIP_GAP）まで縁ギリギリに積もってから
     手前向きの加速度 EDGE_TIP_ACC で転がり落ちる（重力で転がり落ちる挙動）。
     傾き始めも落下判定もすべて落下ライン edgeDropY を基準に揃えている。
     落下した瞬間の高さは直前の高さ（上層ぶんを含む）を引き継ぎ、シュートでは上層ぶんの差をなめらかに落とす。
     重心が落下ライン edgeDropY（D + EDGE_OVERHANG）を越えた瞬間に落ちて、
     中央のシュート口（|x| <= CHUCK_W）から輪っかチャッカー（RING_Y）へ滑り落ちて WIN へ落ちる。
     左右の横穴（OUT）は |x| > SIDE_X + OUT_OVERHANG かつ OUT_START_Y < y < OUT_END_Y の区間。
     横穴は奥（OUT_START_Y）から手前（OUT_END_Y）へシャッター（st.shutter 0〜1）で塞げる：
     シャッターで閉じた区間 y <= shutterEndY では |x| > SIDE_X のメダルは内側の壁（x = ±SIDE_X）で
     押し留められ、開いている手前側の区間だけ OUT に落ちる（OUT_START_Y より奥・OUT_END_Y より手前も壁）。

   ボール（スロットのボール揃い・内部のボール強制供給でテーブル奥に出現）:
     ・青ボール（通常）    : WIN へ落ちたら +50枚
     ・赤ボール（レア）    : WIN へ落ちたら +200枚（高確・確変で確率アップ）
     ・金ボール（超レア）  : WIN へ落ちたら +500枚（常に赤より低確率）
     当選した色のボール図柄（青/赤/金）がリールに3つ揃って止まり、その色のボールが出る。
     数字役は 1〜6 すべてゾロ目（3つ揃い）で、揃っていない出目で当たりになることはない。
     ボールが WIN へ落ちるとコインタワーに積まれ、タワーが手前エッジで崩れた瞬間に
     価値ぶん（青 +50 / 赤 +200 / 金 +500）がそのまま held / 累計獲得 /
     mfOut（P/O 計算）へ直加算される（collectBall では加算しない。
     数字揃いの払い出しは従来どおり payoutLeft の払出しキューから1枚ずつ払い出す）。
     ボールはメダルと同じ物理（プッシャーと周囲のメダルに押された分だけ進む）で、
     勝手に転がる項（BALL_ROLL）は 0。
     左右の OUT の内側にはボールガイドのレールがあり、ボールだけが内側へ弾かれて
     OUT に落ちない（メダルはガイドを越えて OUT へ落ちる）。
     横穴（OUT）に落ちたボールは失われる（通常はガイドで防がれる）。
     持ちメダルが0になると自動補充（AUTO_REFILL）。AUTO は初期 1秒50枚（AUTO_INTERVAL=0.02、
     設定メニューで 1〜100枚/秒に変更可）。画面長押しの連射は 1秒20枚（HOLD_REPEAT_MS=50）。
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
    EDGE_BASE: 0.24,    // プッシャー前縁の後退位置（旧 0.34 → 0.24 へさらに奥に拡大。コインタワーが余裕を持って立つ）
    PUSH_AMP: 0.24,     // プッシャー前後のストローク（旧 0.30。2026-12-23: 最大前進 EDGE_BASE+PUSH_AMP=0.48 に下げ、メダルインの着地帯をより奥（y≈0.55）へ）
    PUSH_PERIOD: 2.4,   // プッシャー1往復の秒数
    // ---- 手前のエッジプレート（WIN 落ち口手前の上り坂） ----
    LEDGE_LEN: 0.095,   // 先端のエッジプレート長（落下ライン edgeDropY の手前から）
    LEDGE_H: 0.030,     // エッジの盛り上がり高さ
    // 手前エッジの張り出し（overhang）：メダルの中心が D を越えても、この距離は落ちずに縁ギリギリまで
    //   張り出して残る（実機のプッシャーのような縁の積もり感）。落下判定は y > edgeDropY = D + EDGE_OVERHANG。
    //   エッジプレート（上り坂）も落下ライン基準で [edgeDropY - LEDGE_LEN, edgeDropY] に揃え、
    //   床の層(z=0)をせき止める裾も edgeDropY - LEDGE_LEN で揃う。
    EDGE_OVERHANG: 0.030,
    // 上層メダル(z>=1)が床の層(z=0)の上を乗り越えて進める帯の奥行き（落下ラインの手前この距離まで）。
    //   帯に入った上層メダル（と払い出しメダル）は、床の層と衝突せずにその上を越えて進める。
    //   重心が y > edgeDropY を越えた瞬間に落ちる（摩擦 FRICTION_TAU で終端速度 ≈ ACC*TAU）。
    //   帯の始まりも旧 D 基準ではなく edgeDropY 基準（edgeDropY - LEDGE_LEN - LEDGE_TIP_BACK）。
    //   2026-12-23: 「落ちはじめが速い」→ 帯の奥端を edgeDropY のすぐ手前まで詰める（旧 0.10 → 0.02）。
    //     床の層の停止ライン（FLOOR_EDGE_GAP）より奥で ride-over が始まるよう、
    //     帯の奥端 = edgeDropY - LEDGE_LEN - LEDGE_TIP_BACK が (床停止ライン - 層違い最小距離) より奥になる値にしている。
    //   2026-12-26: 転がり加速度のかかり始めは下の EDGE_TIP_GAP に分離（この LEDGE_TIP_BACK は乗り越え帯の奥端のみ）。
    LEDGE_TIP_BACK: 0.020,
    // 上層メダル(z>=1)が手前へ転がり始める（傾き始め）ライン：落下ライン edgeDropY の手前この距離。
    //   2026-12-26: 山本さん「落ちたとき、斜めに落ちるところが奥すぎるまま」→ 旧実装は乗り越え帯の奥端
    //   (edgeDropY - LEDGE_LEN - LEDGE_TIP_BACK = 2.015、手前エッジの 0.115 奥) から EDGE_TIP_ACC がかかっていた。
    //   乗り越え帯の奥端（床の層に塞がれず上層が乗り越えられる限界）はそのままにして、
    //   転がり加速度のかかり始めだけを床の層の停止ライン（edgeDropY - FLOOR_EDGE_GAP = 2.096）へ切り離す。
    //   → 上層も床の層と同じラインまで縁ギリギリに積もってから、初めて傾いて落ちる。
    EDGE_TIP_GAP: 0.034,
    EDGE_TIP_ACC: 4.0,   // エッジ直前ギリギリ帯で上層メダルが手前へ転がる加速度（旧 5.5 → 4.0。キワキワで粘ってから落ちる）
    // 床の層(z=0)のメダルが止まるライン（落下ライン edgeDropY からの距離）。
    //   メダルの中心がここまで来ると前端が edgeDropY(D) を少し越えて縁にかかる（キワキワ）。
    //   この層はここで止まり落ちない（上層 z>=1・払い出しメダル・ボールだけが edgeDropY を越えて落ちる）。
    FLOOR_EDGE_GAP: 0.034,
    // ---- 手前→輪っかチャッカーへ伸ばすスロープ（シュート） ----
    CHUTE_END_K: 0.62,  // シュート終端（輪っかの上）の半幅 = CHUCK_W * この係数
    CHUTE_SPEED: 0.42,  // シュート上を滑り落ちる奥行き方向の速さ（世界単位/s）
    CHUTE_GUIDE: 10,    // シュートの中央へ寄せる強さ（1/s）
    FIELD_EMERGENCY_MIN: 36, // フィールドのメダルがこれ未満に減ったときだけ奥から補充
    EMERGENCY_FEED_INTERVAL: 1.5, // 非常時補充の最短間隔（秒）
    SIDE_X: 0.66,       // これより外は横穴（OUT）
    OUT_OVERHANG: 0.022, // 横穴の落ち口の張り出し：メダルの中心が |x| > SIDE_X を越えても、この距離は落ちずにフチまで残る
    OUT_START_Y: 0.42,  // 横穴（OUT）の奥側の端。ここから手前に向かって横穴が空いている
    OUT_END_Y: 1.84,    // 横穴の手前側の終わり。これより手前（エッジの手前）はサイドの壁になる
    SHUTTER_DEFAULT: 0.7,  // 横穴シャッターの初期位置（0=全開, 1=全閉）。第20弾: 既定を 70% に変更（保存値 st.shutter が優先）
    FIELD_X: 0.80,      // 台の外観上の縁（描画のみ）
    CABINET_X: 1.10,    // 描画のみ：筐体側面パネルの外側（縦長テーブルの左右の余白を埋める）
    // ---- ボールガイド（左右の OUT の内側の縁に沿うガードレール） ----
    //   ボール半径 BALL_R(0.086) はメダル R(0.066) より一回り大きい。
    //   2026-12-23: 見た目（BALL_DRAW_R）・物理（BALL_R）・メダル衝突（BALL_MEDAL_R）・ボール同士（BALL_PAIR_R）を
    //   すべて 0.086 に統一。
    //   レールの位置（BALL_GUIDE_X）より外へボールの中心が出られない。
    //   メダルは従来どおり |x| > SIDE_X で OUT に落ちる（ガイドはメダルを通す）。
    //   奥〜中盤はまっすぐ、中盤（BALL_GUIDE_V_START_Y）から手前エッジ（= D）にかけて
    //   中央のチャッカー幅（|x| = BALL_GUIDE_V_END_X）へ斜めに絞るV字のじょうご形状。
    BALL_GUIDE_X: 0.652,      // ガードレールの中心線 x（SIDE_X - 0.008）
    BALL_GUIDE_Y0: 0.42,      // ガードの奥側の端（OUT 横穴と同じ範囲 = OUT_START_Y）
    BALL_GUIDE_V_START_Y: 1.10, // ここまでは直線（|x|=BALL_GUIDE_X）。ここから手前へV字の傾斜
    BALL_GUIDE_V_END_Y: 2.10,   // 傾斜の終端（= D。手前エッジ）
    BALL_GUIDE_V_END_X: 0.24,   // 傾斜終端のガイド線の |x|（ボール中心は 0.24-0.086=0.154 でチャッカーへ）
    BALL_GUIDE_BOUNCE: 0.45,  // ガイドに当たったボールの跳ね返り
    MAX_HOLD: 9,        // 保留の最大数
    MIN_SPIN: 0.36,     // 1回転の最短秒数
    MAX_SPIN: 0.42,     // 1回転の最長秒数
    RESULT_GAP: 0.05,   // 出目確定から次の回転までの間隔（ハズレ）
    WIN_WAIT: 1.0,      // 揃った（当たり）とき、次の回転まで出目と当選メッセージを見せる1秒の余韻
    // ---- 内部制御（払出率・P/O 補正） ----
    MF_RATIO: 1.10,              // 目標払出率（1.10 = 110%）。目標OUT = 累計IN × 1.10
    MF_DEEP_RECOVERY_DIFF: 500,  // ド回収: 目標P/O比の差枚（mfOut − MF_RATIO × mfIn）が +500枚以上で発動
    MF_DEEP_RECOVERY_BALL_SPINS: 50, // ド回収中（全ハズレ）でも青球のみこの回転数ごとに1球だけ出す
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
    MF_BET_KAKUHEN: 2,           // 確変（フィーバー）中のベット倍率（2倍）
    MF_BET_SUPER: 3,             // 超フィーバー中のベット倍率（3倍）
    MF_SUPER_GUARANTEE: 3,       // 超フィーバー突入時の内部継続保証の回数（表示しない）
    // ---- 第12弾: JP体系の再設計 ----
    //   7JP      : スロットの777揃い専用。100枚INごとに +1、上限 7,777（払出後 100 にリセット）
    //   JACKPOT  : 7JP とは別の独立枠カウンター（保存・初期化対応）。100枚INごとに +1、上限 5,000
    //   RED JP / BLUE JP / GOLD JP : 3色それぞれ保存。とりあえず 2,000枚ずつ固定（蓄積しない）
    // 第16弾: 7JP は 1,000 スタート（100枚INごとに +1・上限 7,777・777専用は維持）
    MF_SEVEN_INIT: 1000,
    MF_SEVEN_CAP: 7777,
    MF_SEVEN_STEP: 100,
    MF_JACKPOT_INIT: 0,
    MF_JACKPOT_CAP: 5000,
    MF_JACKPOT_RESET: 0,
    MF_JACKPOT_STEP: 100,
    // 第16弾: RED / BLUE / GOLD JP は 1,000 スタート＋メダル1枚INごとに +0.01（100枚INで +1）。獲得後も 1,000 へリセット
    MF_JP_STEP: 0.01,
    MF_JP_BRONZE_INIT: 1000, MF_JP_BRONZE_CAP: 5000, MF_JP_BRONZE_RESET: 1000,
    MF_JP_SILVER_INIT: 1000, MF_JP_SILVER_CAP: 5000, MF_JP_SILVER_RESET: 1000,
    MF_JP_GOLD_INIT: 1000, MF_JP_GOLD_CAP: 5000, MF_JP_GOLD_RESET: 1000,
    // 第12弾: 超フィーバー突入後の継続ループ（95%で継続・5%で終了。777は必ず継続）
    MF_SUPER_CONT_RATE: 0.95,
    // 第12弾: スロット変動時間のメリハリ（ハズレ約0.8秒／リーチ以上は約2.8秒に統一）
    // 第17弾: リーチ以上は 1.6 秒、奇数ゾロ目（111/333/555）・777 は 2.0 秒（SPIN_REACH_HOT）。
    //   ボール揃い（spinBall）はハズレと同じ短い変動（0.8秒／保留3個以上は0.6秒）。
    //   変動が SPIN_HINT_T（1.0秒）に達した瞬間に予告イベント spinHintOdd / spinHintSeven を1回だけ出す。
    SPIN_NORMAL: 0.8,
    SPIN_NORMAL_SHORT: 0.6,      // 保留3個以上はさらに少し短縮
    SPIN_HOLD_SHORT: 3,
    SPIN_REACH: 1.6,
    SPIN_REACH_HOT: 2.0,
    SPIN_HINT_T: 1.0,
    MF_JITAN_HOLD: 7,            // 時短: 保留がこの数以上なら高速回転
    DROP_X_MAX: 0.52,   // 投入の狙い X の上限（横穴の内側まで）
    // 2026-12-23: 「プレーヤーのメダルインの位置はもっと奥に」→ 物理的に許される最奥（pushMaxY+R+0.004 のすぐ手前）へ。
    //   PUSH_AMP 0.30→0.24 で pushMaxY=0.48、yLo = pushMaxY()+R+0.004 = 0.550。
    //   着地帯は [yLo, yLo+IN_LAND_SPAN] にクランプされ、jitter・span を小さくして常に最奥の帯に落とす。
    IN_LAND_Y: 0.552,   // 投入メダルが落ちる奥行き（プッシャー最大前進の前端のすぐ手前。yLo=0.550）
    IN_LAND_JITTER: 0.003,
    IN_LAND_SPAN: 0.008, // 着弾 y の許容幅（[PUSH_MAX+R+0.004] 〜 +この幅）
    IN_DROP_H: 0.55,    // 投入メダルを落とし始める高さ（着地面から）
    RING_Y: 2.185,      // WIN 回収エリア中央の輪っかチャッカーを通過する奥行き（D + 0.085）
    RING_H: 0.32,       // 描画用：輪っか通過時の落下高さ（見た目と判定を合わせる）
    CHUCK_W: 0.26,      // 輪っかの通過判定 半幅（全幅 2*FIELD_X の約33%）
    G: 16,              // 高さ方向の重力
    FRICTION_TAU: 0.20, // 面内摩擦（速度の減衰時定数 秒）
    START_HELD: 5000,   // 初回の持ちメダル
    COIN_CAP: 650,      // 念のための上限
    // ---- 払い出しメダルの出現位置（第9弾: 山本さんの赤ペン図 IMG_8862 より「もっと手前から奥に高さを出しながら、奥の『真ん中』に」） ----
    //   出現元：左右どちらかの排出口（交互）。少し手前（y 1.50〜1.60）・外レール寄り（|x| = SIDE_X - 0.00..0.03）。
    //   軌道：上向き初速 hv 3.6〜4.2 の山なりの放物線（頂点は出現高さ + hv²/(2G)、約 0.69〜0.95）。
    //   着地先：プレーヤーの投入メダルと同じ奥の帯（inLandY()、y ≈ IN_LAND_Y）の中央 ±0.14 に集める。
    PAYOUT_PORT_Y_MIN: 1.50,        // 排出口の y（最小）
    PAYOUT_PORT_Y_SPAN: 0.10,       // 排出口の y の振れ幅（1.50〜1.60）
    PAYOUT_PORT_INSET_MIN: 0.00,    // 排出口の x = SIDE_X - (この値〜+SPAN) = 0.66〜0.63（外レール寄り）
    PAYOUT_PORT_INSET_SPAN: 0.03,
    PAYOUT_ARC_H_MIN: 0.28,         // 空中に出る高さの最小（0.28〜0.40）
    PAYOUT_ARC_H_SPAN: 0.12,
    PAYOUT_HV_MIN: 3.6,             // 上向きの初速の最小（3.6〜4.2。山なりの放物線）
    PAYOUT_HV_SPAN: 0.6,
    PAYOUT_LAND_SPREAD: 0.14,       // 着地 x = (r4 * 2 - 1) * 0.14（奥の真ん中 ±0.14）
    PAYOUT_LAND_X_MIN: 0.28,        // （第8弾以前の左右ばらけ用・現在は未使用）着地 x の |x| の範囲
    PAYOUT_LAND_X_MAX: 0.45,        // （第8弾以前の左右ばらけ用・現在は未使用）
    PAYOUT_BIG_SPREAD: 0.48,   // ドデカメダルの左右ばらけ幅（大きいので少し内側）
    PAYOUT_DROP_H_MIN: 1.45,   // （旧通常払い出し用・現在は未使用）払い出し開始高さの最小
    PAYOUT_DROP_H_SPAN: 0.30,  // （旧通常払い出し用・現在は未使用）
    // ---- 第9弾: 金ボール専用・タワーOFF・ボール直加算OFF（「金ボールだけにして、タワーは一度なくそう（仕組みは残すが）」「加算も無くしておいて」「ステチャレのためだけに使う感じだね」） ----
    //   それぞれ true/false を切り替えるだけで従来の挙動と行き来できる（コードは残す）。
    GOLD_BALL_ONLY: true,       // true: pickBallColor は常に 'gold' を返す（false で従来どおり青/赤/金の確率抽選）
    TOWER_ENABLED: false,       // false: ボールが WIN へ落ちてもコインタワーを積まない（towerQueue.push もしない。true で従来のタワー復活）
    BALL_PAYOUT_ENABLED: false, // false: ボールの WIN 落下で held/totalWin/mfOut へ +500 等を直加算しない（true で加算。タワーOFF時は落下の瞬間に直加算）
    // ---- 50枚チップ（ドデカメダル・big）専用の払い出し演出：中央から手前の WIN へ放物線で発射 ----
    //   2026-12-23: 「50メダルは真ん中から発射されて手前に落ちるようにしよう！」
    //   テーブル奥の中央付近から少し浮き上がり、手前の WIN ゾーンへ向かって飛ぶ。
    //   空中時間 t は h + hv*t - 0.5*G*t² = 0（0.5*G*t² - hv*t - h = 0）の正の解。
    BIG_PAYOUT_START_X: 0.08,        // 出現 x の振れ幅（中央 ±0.08）
    BIG_PAYOUT_START_Y_MIN: 0.35,    // 出現 y（プッシャー上端付近の奥中央）0.35〜0.50
    BIG_PAYOUT_START_Y_SPAN: 0.15,
    BIG_PAYOUT_ARC_H_MIN: 0.90,      // 出現する高さ 0.90〜1.10
    BIG_PAYOUT_ARC_H_SPAN: 0.20,
    BIG_PAYOUT_HV_MIN: 2.0,          // 上向きの初速 2.0〜3.0（浮き上がってから手前へ落ちる）
    BIG_PAYOUT_HV_SPAN: 1.0,
    BIG_PAYOUT_LAND_SPREAD: 0.42,    // 着地 x の中央寄り三角分布 (r+r-1)*0.42
    BIG_PAYOUT_LAND_FROM_DROP: -0.06, // 着地 y = edgeDropY() - 0.06 〜 +0.08（手前の WIN ゾーン）
    BIG_PAYOUT_LAND_SPAN: 0.14,
    BIG_PAYOUT_PEND_VX: 0.06,        // 着地後に手前へ転がる勢い（vx ±0.06）
    BIG_PAYOUT_PEND_VY_MIN: 0.50,    // vy 0.50〜0.80（着地後にどの位置からでも WIN ラインを越える）
    BIG_PAYOUT_PEND_VY_SPAN: 0.30,
    // ---- 第12弾: 50コイン（big チップ・価値50）はフィールドのど真ん中へ払い出す ----
    //   旧: 奥中央から手前 WIN へ放物線で発射 → 中央の真ん中に上空から落として着地させる
    BIG_PAYOUT_CENTER_Y: 1.05,          // フィールドのど真ん中（D 2.10 の半分）
    BIG_PAYOUT_CENTER_Y_SPAN: 0.09,
    BIG_PAYOUT_CENTER_SPREAD: 0.10,     // 中央 ±0.10
    BIG_PAYOUT_DROP_H: 0.52,            // 落とし始める高さ
    BIG_PAYOUT_DROP_H_SPAN: 0.14,
    // ---- 第12弾: 金ボール払い出しレール（画面右上のカーブしたサイドレール1本を転がり落ちて盤面右奥へ着地） ----
    RAIL_DUR: 0.95,                     // レールを転がり落ちる秒数
    RAIL_GAP: 0.22,                     // 連続投入の間隔（5球並んでも自然にキュー）
    RAIL_END_X: 0.42,                   // 着地点（盤面の右奥）
    RAIL_END_X_SPREAD: 0.07,
    RAIL_END_Y: 0.64,
    RAIL_END_Y_SPREAD: 0.05,
    // ---- 第12弾: 物理の手触り（前後バランス・左右移動の抑制） ----
    BALL_FRONT_HEAVY: 1.2,              // ボール: フィールド真ん中より手前は約1.2倍重め（奥は軽く進みやすい）
    BALL_LAT_SHARE: 0.30,               // ボール: 左右(x)の押し割合（前後 y より大きく絞って緩やかに）
    BALL_LAT_SPEED: 0.40,               // ボール: 左右(x)の速度上限（前後より大きく絞る）
    BIG_LAT_SHARE: 0.22,                // 50コイン: 左右(x)の押し割合（重め想定で横に逃げにくい）
    BIG_MAX_VX: 0.012,                  // 50コイン: 左右速度の上限
    TOWER_FRONT_HEAVY: 1.2,             // タワー: 真ん中より手前は約1.2倍重め
    TOWER_BACK_LIGHT: 1.15,             // タワー: 真ん中より奥は軽く進みやすい
    TOWER_LAT_SHARE: 0.35,              // タワー: メダルとの左右押し割合（横へ逃げにくく）
    // ---- ドデカメダル（払い出し残りが 550 枚以上のときに出る赤チップ・価値 50 枚） ----
    BIG_MEDAL_VAL: 50,        // ドデカメダル1枚の価値（WIN で +50枚）
    BIG_MEDAL_THRESHOLD: 550, // 払い出し残り（payoutLeft）がこの枚数以上のとき、通常メダル1枚の代わりにドデカメダル1枚
    BIG_MEDAL_R: 0.132,       // ドデカメダルの半径（通常メダル R=0.066 の 2.0 倍）
    BIG_MEDAL_INTERVAL_MULT: 4, // ドデカメダル連続払い出し時の間隔倍率（重なり過ぎないよう間隔を空ける）
    BIG_MEDAL_ENABLED: false, // 2026-12-23: 50枚チップ（ドデカメダル）の払い出しを廃止（定義・データ・描画は残す。true で再開）
    AUTO_REFILL: 100,   // 持ちメダルが0になったときの自動補充枚数
    AUTO_INTERVAL: 0.02, // AUTO投入の間隔（秒）＝50枚/秒（ページ側で 1/autoRate に上書き）
    // メニューの「オート投入速度（枚/秒）」手打ち入力の範囲と初期値（ページ側で AUTO_INTERVAL = 1/autoRate にする）
    AUTO_RATE_DEFAULT: 10,  // オート投入速度の初期値（枚/秒）第20弾: 50→10
    AUTO_RATE_MIN: 1,
    AUTO_RATE_MAX: 100,     // オート投入速度の上限（1〜100枚/秒）
    HOLD_REPEAT_MS: 50,     // 画面長押しの連射間隔（50ms = 1秒20枚）
    AUTO_AIM_X: 0.44,   // AUTO投入の狙いXの振れ幅（テーブルの幅いっぱいに均等に落とす）
    // ---- フィールドのボール（スロットのボール揃いでテーブル奥に出現する物理ボール） ----
    BALL_R: 0.086,          // ボールの物理半径（2026-12-23 山本さん決定「3かな」で最初の 0.086 に戻す。衝突・ガイド・落下判定に使う）
    BALL_DRAW_R: 0.086,     // ボールの描画半径（見た目・影。BALL_R と同一の 0.086）
    // ボール×メダルの押し分けに使う半径（2026-12-23: ボール半径の統一で 0.086。
    //   式はそのまま：最小中心距離 = BALL_MEDAL_R + R - SLOP = 0.086 + 0.066 - 0.0264 = 0.1256（メダル同士と同じ SLOP ぶん食い込む））。
    BALL_MEDAL_R: 0.086,
    // ---- ボール同士の衝突：物理半径のまま、層に関係なく重ならないように引き離す ----
    //   最小中心距離 = 2 * BALL_PAIR_R + BALL_PAIR_GAP = 0.176（式はそのまま。2*0.086=0.172 + 余白0.004）。
    //   SLOP（メダル用の重なり許容）や LAYER_MIN_K（層違いの縮小係数）はボール同士には使わない。
    BALL_PAIR_R: 0.086,     // ボール同士の衝突半径（= 物理 BALL_R と同じ）
    BALL_PAIR_GAP: 0.004,   // ボール同士の最小距離に足す余白（反復の残り誤差でも 2*BALL_PAIR_R を下回らないため）
    BALL_PAIR_ITERS: 3,     // ボール同士の分離の反復回数（1サブステップ内。専用パス separateBallPairs）
    BALL_PAIR_MAX_STEP: 0.012, // 1サブステップで1球が動ける押し出し合計の上限（ワープ防止。BALL_MAX_SPEED のキャップは掛けない）
    BALL_PAIR_FWD_MAX: 0.02,   // ガイドで横を絞られて重なったとき、手前のボールを前へ逃がす1サブステップ上限
    // ---- ボールとタワーの衝突（一方通行：ボールだけが逃げる。タワーは一切動かない）----
    //   最小中心距離 = タワーの占有半径（t.footR：青0.088／赤0.108／金0.112）＋ BALL_R ＋ BALL_TOWER_GAP
    BALL_TOWER_GAP: 0.004,     // ボールとタワーの最小距離に足す余白
    BALL_TOWER_MAX_STEP: 0.008, // 1回のめり込み解消で押し出す上限（ワープ防止）
    BALL_TOWER_SLIDE: 1.4,     // タワーの後ろ半分（ボールが t.y より奥）で横へ逃がす量（めり込み pen の何倍を横へずらすか）
    BALL_TOWER_SLIDE_MAX: 0.004, // 横へ逃がす量の1回の上限
    // ボールの重さ（1.5倍進みにくい＝旧比 1/1.5）：メダルと衝突したとき、ボール側が受ける押し出し・勢いの割合。
    //   残り (1 - この値) はメダル側が受ける（押し戻される）。通常メダル同士・ボール同士は 1:1 のまま。
    //   左右（x）も前後（y）と同じ押し割合・同じ速度上限で動く（resolveBalls で両軸とも capStep 上限）。
    BALL_PUSH_SHARE: 2 / 3,
    // ボールがメダルに押されて進む速度の上限（世界単位/秒。前後 y も左右 x も同じ上限）。
    //   旧（3倍重くする前）のボールの進み（シャッター0・オート40枚/秒の20秒ベンチで約 2.29）の 2/3（1/1.5）になる速度。
    //   押され続けても「じわじわ確実に」進む（押し出しは BALL_PUSH_SHARE=2/3）。
    BALL_MAX_SPEED: 0.032,
    // 2026-12-23: ボールの奥行きスケール（手前は今のまま、奥ほど進みやすい）。
    //   最奥（pushMaxY=0.48）での押し割合・速度上限。手前（edgeDropY 付近）は上の BALL_PUSH_SHARE / BALL_MAX_SPEED のまま。
    BALL_PUSH_SHARE_BACK: 1.0,   // 最奥での押し割合（手前は BALL_PUSH_SHARE = 2/3）
    BALL_MAX_SPEED_BACK: 0.080,  // 最奥での前進・左右上限速度（手前は BALL_MAX_SPEED = 0.032、約2.5倍）
    BALL_SPAWN_Y: 0.700,    // 出現する奥行き（テーブル奥・プッシャーのすぐ手前）
    BALL_SPAWN_JITTER: 0.030,
    BALL_SPAWN_X: 0.52,     // 出現する左右の振れ幅
    BALL_DROP_H: 0.46,      // 落とし始める高さ
    BALL_STOCK_MAX: 10,     // 盤面に同時に出るボールの上限（最大10球）
    BALL_SLOT_MAX: 6,       // 第17弾: スロットから出すボールの上限（フィールド上のボール＋レール待機球を含めて6球）
    BALL_RECOVERY_MAX: 1,   // 回収挙動（P/O > 110%）中の盤面ボール上限（1球）
    BALL_PAY_BLUE: 50,      // 青ボールを WIN へ落としたときの払い出し枚数
    BALL_PAY_RED: 200,      // 赤ボールを WIN へ落としたときの払い出し枚数
    BALL_PAY_GOLD: 500,     // 金ボールを WIN へ落としたときの払い出し枚数（赤よりレア）
    // ボールの色確率（Low / Normal / High / 確変）。
    //   高確・確変の赤率アップ（Low 15% / Normal 20% / High 40% / 確変 60%）
    BALL_RED_RATE: [0.18, 0.24, 0.45, 0.65],
    // 金ボール確率（Low / Normal / High / 確変）。常に同じモードの赤率より低い
    BALL_GOLD_RATE: [0.01, 0.015, 0.03, 0.04],
    // 2026-12-23: 1万枚以上吸い込み（mfDiffNow <= -BALL_BIG_DRAIN_DIFF）の間は出る球を赤と金の5:5（青0）にする
    BALL_BIG_DRAIN_DIFF: 10000,
    BALL_PITY_MISS: 6,      // ハズレ何連続でボールを強制供給するか（天井。旧 9 → 6 へ緩和）
    // ---- コインタワー（ボールが WIN へ落ちると積まれ、上段が引っ込んだ位置に立つ） ----
    TOWER_R: 0.108,            // タワーの土台半径（旧 0.085 → ひと回り大きく。メダルR 0.066 の約1.6倍）
    // 見た目・本数構成：青＝15枚分タワー1本（1段の高さを0.5倍にして高さ 0.54→約0.27）／
    //   赤＝15枚分タワー4本（2×2）／金＝土台に赤50枚チップ×5 ＋ 15枚分タワー6本（円形配置）を3段重ね（計18本・高さ約0.99）
    TOWER_STACK_ROWS: 15,      // 各スタックの積み上げ段数（15枚分）
    TOWER_RED_N: 4,            // 赤タワーのスタック本数（2×2配置）
    TOWER_GOLD_BASE_CHIPS: 5,  // 金タワー土台の赤50枚チップ枚数
    TOWER_GOLD_PER_TIER: 6,    // 金タワーの1段あたりスタック本数（円形配置）
    TOWER_GOLD_TIERS: 3,       // 金タワーの段数（計18本。旧2段=高さ約0.70 → 3段=約0.99へ）
    TOWER_LAYER_H: 0.036,      // 描画用：1段あたりの高さ（世界単位。旧 0.032 → 0.036 → コインの段が数えられる厚みに）
    // 重さ（物理）: 後ろのメダルが押しても、タワーは侵入深さ(pen)のごく一部しか前へ動かない。
    //   残りの押し戻しはメダル側へ流し（後ろ・横へ逃がす）、1フレームの前進量も上限で抑える。
    //   上段（st.lip）に直接押されるときだけ確実に前進する。
    //   2026-12-23: メダル押しは 1/2.5 に重く（旧 0.07→0.028 / 旧 0.22→0.088）。
    //   その代わり「タワー同士の押し出し（TOWER_SEP_SPEED）」と上段プッシャー直接押し（st.lip）が主な進行源。
    TOWER_PUSH_COEF: 0.028,    // メダル1枚の押し込み pen のうちタワー側が動く割合（旧 0.07 → 1/2.5。残りはメダルを押し戻す）
    TOWER_MAX_SPEED: 0.088,    // 後ろのメダルに押されるときの前進速度上限（旧 0.22 → 1/2.5。世界単位/秒。1フレーム上限 = これ × dt）
    TOWER_SEP_SPEED: 0.22,     // タワー同士の押し出し（separateTowers）の前進速度上限（世界単位/秒）。メダル押しの上限に縛られず、前のタワーを素直に押し出す
    // タワー同士の重なり防止：色ごとの実際の占有半径（描画のコインチップ・土台を含む）＋余白
    TOWER_FOOT_BLUE: 0.088,    // 青（1本）の占有半径
    TOWER_FOOT_RED: 0.108,     // 赤（2×2）の占有半径
    TOWER_FOOT_GOLD: 0.112,    // 金（6本×2段＋赤チップ土台）の占有半径
    TOWER_SPACING_GAP: 0.04,   // タワー同士の最小余白
    // 見えない壁（タワー専用の中央レーンガイド）：タワーは中央レーンから横へズレない。
    //   通常メダルやボールの横移動・横穴OUTには影響しない（タワーの x だけをクランプ）。
    TOWER_LANE_HALF: 0.24,     // タワー専用レーンの半幅（|x| <= 0.24。旧 0.20 → 大きくなったタワーが収まる幅）
    TOWER_SPAWN_X: 0.132,      // 出現する左右の振れ幅（= TOWER_LANE_HALF - TOWER_R。レーン内に収まる）
    TOWER_SPAWN_GAP: 0.05,     // 次のタワーを立てる前に前のタワーが空けているべき余白
    TOWER_SPAWN_LIP_TOL: 0.05, // 上段が奥に引っ込んだとみなす許容（EDGE_BASE + これ以下）
    TOWER_SPAWN_CD: 0.35,      // 連続出現を防ぐクールダウン（秒）
    TOWER_FALL_Y: 2.11,        // ここまで押し出されたら手前へ倒れて崩れる（edgeDropY 2.13 のキワキワ直前。旧 1.84 = D - 0.26）
    TOWER_FALL_TIME: 1.60,     // 倒壊演出の長さ（秒。旧 0.55。0→0.95秒で真横まで倒れ切り、1.05→1.60秒でフェードアウト）
    // ---- 第16弾: GOALボーナス専用の実タワー（10穴クルーンの 100 / 500 / 7777）。
    //   TOWER_ENABLED=false（金ボールの自動タワーOFF）のまま、E.spawnGoalTower(state, color, value) で盤面に1本立てる。
    //   サイズは出現頻度が下がったぶん、通常タワー（青50・赤200・金500）より一回り大きく迫力が出る寸法にする。
    //   rows=段数 / per=本数 / tiers=段重ね / ring=円形配置の半径 / scale=コイン描画倍率 / stepK=1段の高さ倍率 / rad=衝突半径 / footR=占有半径
    GOAL_TOWER_BLUE:  { rows: 24, per: 1, tiers: 1, ring: 0,     scale: 1.45, stepK: 0.60, rad: 0.125, footR: 0.125 },
    GOAL_TOWER_RED:   { rows: 26, per: 4, tiers: 1, ring: 0.062, scale: 0.95, stepK: 0.95, rad: 0.150, footR: 0.150 },
    GOAL_TOWER_GOLD:  { rows: 18, per: 6, tiers: 4, ring: 0.110, scale: 0.80, stepK: 0.62, rad: 0.185, footR: 0.185 },
    GOAL_TOWER_VAL: { blue: 100, red: 500, gold: 7777 },
    BALL_ROLL: 0,           // ボールだけ勝手に転がる項（0。メダルと同じく押された分だけ進む）
    SLOP: 0.0264,       // メダル同士の重なり許容（＝R*0.40）。同層の最小中心距離は 2R - SLOP = 1.6R
    LAYER_MIN_K: 0.62,  // 層が違う（z が違う）同士の最小中心距離の係数（同層の 62% ≒ 0.99R）
    STACK_H: 0.024,     // 1層乗り上げたときの高さ（世界単位 ≒ R*0.36）
    MAX_Z: 2,           // 乗り上げられる最大層（0 = 床, 1, 2）
    RIDE_OVER: 0.012,   // 同層でこの重なり（世界単位 ≒ R*0.18）を超えたら上の層へ乗り上げる
    RIDE_PROB: 0.70     // 乗り上げ判定の確率
  };

  // 下段手前（落下ライン edgeDropY の中央 = 半幅 CHUCK_W）から輪っかチャッカー（RING_Y）へ伸びるシュート
  // 入口は CHUCK_W、終端は CHUCK_W*CHUTE_END_K へ絞られ、高さは LEDGE_H から -RING_H へ下る。
  // 入口（|x| <= CHUCK_W）から入ったメダルは全部このシュートに乗り、輪っか（|x| <= CHUCK_W）を通過する。
  function chuteHalf(y) {
    var dY = edgeDropY();
    var k = (y - dY) / (CFG.RING_Y - dY);
    if (k < 0) k = 0; else if (k > 1) k = 1;
    return CFG.CHUCK_W * (1 + (CFG.CHUTE_END_K - 1) * k);
  }
  function chuteHeight(y) {
    var dY = edgeDropY();
    var k = (y - dY) / (CFG.RING_Y - dY);
    if (k < 0) k = 0; else if (k > 1) k = 1;
    return CFG.LEDGE_H + (-CFG.RING_H - CFG.LEDGE_H) * k;
  }

  // 先端のエッジプレート：落下ライン edgeDropY の手前 LEDGE_LEN が上り坂（edgeDropY で LEDGE_H）
  function lowerEdgeLift(y) {
    var foot = edgeDropY() - CFG.LEDGE_LEN;
    if (y <= foot) return 0;
    var k = (y - foot) / CFG.LEDGE_LEN;
    if (k > 1) k = 1;
    return CFG.LEDGE_H * k;
  }

  // テーブル面の表面高さ（エッジを含む）
  function lowerSurface(y) { return lowerEdgeLift(y); }

  // リールの図柄（faces 配列のインデックス）
  //   0 = '7'（777 セブンボーナス専用）
  //   1..6 = 数字役 1..6 のゾロ目（1, 2, 3, 4, 5, 6）：役 0..5 は face = 1 + role
  //          role 0→'1', 1→'2', 2→'3', 3→'4', 4→'5', 5→'6'
  //          奇数番号（1,3,5 → role 0,2,4）は確変突入・継続、偶数番号（2,4,6 → role 1,3,5）は確変終了
  //   7 = 'BAR'（ハズレ・リーチ用）
  //   8 = 青ボール / 9 = 赤ボール / 10 = 金ボール（当選した色のボール図柄が3つ揃う）
  var FACES = ['7', '1', '2', '3', '4', '5', '6', 'BAR', 'BLUE', 'RED', 'GOLD'];
  var BALL_FACES = { blue: 8, red: 9, gold: 10 };

  // ------------------------------------------------------------
  // 内部抽選テーブル
  //   成立役の並びは [1,2,3,4,5,6,7,ボール,予備]（インデックス 0..8）
  // ------------------------------------------------------------
  // 成立役の重み [数字1, 数字2, 数字3, 数字4, 数字5, 数字6, 役7(777), ボール, 予備]
  //   index 8 は未使用（重みは全モード 0）。
  //   ボール役(index 7)は全モードで重みを持ち、盤面が上限（第17弾: スロットからは BALL_SLOT_MAX=6 球＝フィールド＋レール待機球／回収挙動中は BALL_RECOVERY_MAX=1 球）のときは抽選しない。
  //   数字役は 1〜6 すべてゾロ目（3つ揃い）。奇数番号(1,3,5 → index 0,2,4)で確変突入・継続、
  //   偶数番号(2,4,6 → index 1,3,5)で確変終了。Low は確変に入らないよう偶数番号だけに割り当てる。
  //   超フィーバー中は superFever の重みを使う（奇数計80 / 偶数計20、ボール20・777は1）。
  var MF = {
    ROLE_W: {
      low:      [0, 100, 0, 200, 0, 200, 30, 45, 0],     // Low（1/300の低配当のみ・確変突入なし）
      normal:   [18, 300, 5, 300, 3, 300, 1, 100, 0],   // Normal（偶数役支配＝確変に入りにくい）
      highA:    [0, 100, 100, 200, 0, 200, 1, 110, 0],  // High: 差枚 >= -500 / <= -5001（else 上書き）
      highB:    [20, 60, 20, 300, 20, 300, 1, 110, 0],  // High: 差枚 -501〜-5000
      kakuhen0: [150, 250, 0, 0, 0, 0, 1, 90, 0],       // 確変: 差枚 >= 0
      kakuhen1: [50, 50, 0, 0, 0, 0, 1, 35, 0],         // 確変: 差枚 -1〜-5000
      kakuhen2: [80, 20, 0, 0, 0, 0, 1, 35, 0],         // 確変: 差枚 <= -5001
      superFever: [30, 7, 25, 7, 25, 6, 1, 30, 0]       // 超フィーバー: 奇数(0,2,4)計80 / 偶数(1,3,5)計20
    },
    REACH_W: {
      low:    [10, 5, 5, 5, 5, 70],
      normal: [10, 7, 13, 5, 5, 60],
      high:   [20, 10, 10, 10, 10, 40]
    },
    REACH_NAMES: ['tenpai', 'bar', 'renban', 'gyakuren', 'ballhasami', 'normal'],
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
      mfSeven: Math.min(CFG.MF_SEVEN_CAP, num(saved.mfSeven, CFG.MF_SEVEN_INIT)),
      // 第12弾: JACKPOT（7JP とは別の独立枠カウンター・保存・初期化対応）
      jackpot: Math.min(CFG.MF_JACKPOT_CAP, num(saved.jackpot, CFG.MF_JACKPOT_INIT)),
      // 第16弾: RED/BLUE/GOLD JP は 1,000 スタート（1枚INごとに +0.01 ずつ育つ）
      // 第21弾: 保存値（saved.mfBronze/mfSilver/mfGold）があれば復元する（1,000〜5,000にクランプ。未保存は初期値 1,000）
      mfBronze: clamp(num(saved.mfBronze, CFG.MF_JP_BRONZE_INIT), CFG.MF_JP_BRONZE_INIT, CFG.MF_JP_BRONZE_CAP),
      mfSilver: clamp(num(saved.mfSilver, CFG.MF_JP_SILVER_INIT), CFG.MF_JP_SILVER_INIT, CFG.MF_JP_SILVER_CAP),
      mfGold: clamp(num(saved.mfGold, CFG.MF_JP_GOLD_INIT), CFG.MF_JP_GOLD_INIT, CFG.MF_JP_GOLD_CAP),
      mfLowRecover: num(saved.mfLowRecover, 0),

      // ---- 内部状態（起動時は Normal から。保存しない） ----
      mfDiff: 0,            // 差枚（キャッシュ。一定回転間隔で再計算）
      mfMode: 1,            // 0 Low / 1 Normal / 2 High / 3 確変（ボール強制）
      mfSlot: 1,            // 0 Low / 1 Normal / 2 High / 3 確変（当たり確率・成立役重み）
      mfEvalCnt: 0,
      mfEvalIn: 10,
      mfMiss: 0,            // 連続ハズレ（天井9）
      deepRecSpins: 0,      // ド回収中の回転数（50回転ごとに青球1個。保存しない・未定義時は0扱い）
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
      spinLock: false,      // 第20弾: true の間は新しいスロット変動を開始しない（STC待機中など。メモリ上のみ・保存しない）
      spinHintKind: null,  // 第17弾: 予告エフェクト種別（'odd' | 'seven' | null）
      spinHintFired: false,
      gapT: 0,
      pending: null,       // 第12弾: 変動開始時に決めた出目（spinT >= spinDur で revealSpin が確定表示）
      goldRailSeq: 0,      // 第12弾: 金ボール払い出しレールの通し番号
      kakuhen: 0,
      superFever: 0,       // 超フィーバー中フラグ（0/1。メモリ上のみ・保存しない）
      superGuarantee: 0,   // 超フィーバーの内部継続保証の残り回数（表示しない・保存しない）
      reels: [0, 0, 0],
      lastResult: null,
      resultAge: 99,

      // 払い出しの行列
      payoutLeft: 0,
      payoutTimer: 0,
      payoutInterval: 0.03,
      payoutSide: 0,       // 次の払い出しを出す側（0=左 / 1=右。1枚ごとに交互）
      jpBigLeft: int0(saved.jpBigLeft, 0), // 777 の JP 配当のうち 50枚チップ（ドデカメダル）で払い出す残り枚数（旧セーブ互換：未定義は 0）

      // 演出用フラッシュ（LOST 落下時の赤フラッシュは描画軽量化のため廃止）
      chuckFlash: 0,
      winFlash: 0,
      // AUTO 投入
      auto: false,
      autoTimer: 0,

      // 奥からの非常時補充
      feedTimer: 0,
      backPush: 0,

      // コインタワー（保存しない・メモリ上のみ）
      towers: [],
      towerQueue: [],
      towerSpawnCd: 0,
      towerId: 1,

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
      // 空中（air）の間の水平移動速度（世界単位/s）。払い出しメダルをサイドから奥へ飛ばすのに使う（省略時0＝従来どおり真下に落ちる）
      airVx: o.airVx || 0, airVy: o.airVy || 0,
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
      fallHOff: 0,        // 落下開始時に上層へ乗っていたぶんの高さ（シュート面へなめらかに降ろす）
      kind: null,
      dead: false,
      z: o.z || 0,        // 積み重なり層（0=床、1,2=上に乗っている）
      raiseCd: 0,         // 層が変わった直後のクールダウン
      supportT: 0,        // 支えが無い状態の継続時間
      chute: false,       // シュートに乗って落ちている最中か（輪っか判定は chute のみ）
      ball: !!o.ball,     // フィールドの物理ボール
      red: !!o.red,       // 赤ボール（+200枚）
      gold: !!o.gold,     // 金ボール（+500枚・赤よりレア）。どちらも false なら青ボール（+50枚）
      big: !!o.big,       // ドデカメダル（赤チップ・価値 50 枚）。通常メダルは false
      val: o.val || 1,    // WIN へ落ちたときの計上枚数（通常メダル 1 / ドデカメダル 50）
      rail: null          // 第12弾: 金ボール払い出しレールを転がっている間の { k, dur, x1, y1 }（state 'rail'）
    };
  }

  // 物の半径（メダル = R / ボール = BALL_R / 50枚チップ（ドデカメダル） = BIG_MEDAL_R）
  //   2026-12-23 山本さん「大きさと判定は同じで良い。ただ枠を通常と50と同じ扱いで」
  //   → 50枚チップの見た目と衝突半径は BIG_MEDAL_R(0.132) のまま、レイヤーは空中 'payout'・着地後 'field'。
  function radOf(c) { return c.ball ? CFG.BALL_R : (c.big ? CFG.BIG_MEDAL_R : CFG.R); }

  // ボールガイドの中心線（片側の |x|）：奥は BALL_GUIDE_X でまっすぐ、
  //   中盤（BALL_GUIDE_V_START_Y）から手前エッジ（BALL_GUIDE_V_END_Y = D）へ
  //   BALL_GUIDE_V_END_X まで斜めに絞るV字のじょうご。
  function ballGuideX(y) {
    var vs = CFG.BALL_GUIDE_V_START_Y, ve = CFG.BALL_GUIDE_V_END_Y;
    if (y <= vs) return CFG.BALL_GUIDE_X;
    var k = (y - vs) / (ve - vs);
    if (k > 1) k = 1;
    return CFG.BALL_GUIDE_X + (CFG.BALL_GUIDE_V_END_X - CFG.BALL_GUIDE_X) * k;
  }
  // ボールガイド線の傾き dgx/dy（直線部は 0、傾斜部は負）
  function ballGuideSlope(y) {
    if (y <= CFG.BALL_GUIDE_V_START_Y) return 0;
    return (CFG.BALL_GUIDE_V_END_X - CFG.BALL_GUIDE_X) / (CFG.BALL_GUIDE_V_END_Y - CFG.BALL_GUIDE_V_START_Y);
  }
  // タワーの色ごとの実際の占有半径（重なり防止・出現クリアランス用）
  function towerFoot(color) {
    if (color === 'gold') return CFG.TOWER_FOOT_GOLD;
    if (color === 'red') return CFG.TOWER_FOOT_RED;
    return CFG.TOWER_FOOT_BLUE;
  }

  // プッシャーが最も前へ出たときの前端 y
  function pushMaxY() { return CFG.EDGE_BASE + CFG.PUSH_AMP; }

  // 手前エッジで落下するライン（中心が D を越えても EDGE_OVERHANG までは縁から張り出して残る）
  function edgeDropY() { return CFG.D + CFG.EDGE_OVERHANG; }
  // 横穴（OUT）で落下する左右のライン（中心が SIDE_X を越えても OUT_OVERHANG までは残る）
  function outDropX() { return CFG.SIDE_X + CFG.OUT_OVERHANG; }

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

  // 最初からフィールドにメダルが積まれている状態をつくる（第19弾: 初期メダル増量）
  //   1層目（z=0）… 六角配置で床一面に敷き詰める（従来どおり）
  //   2層目（z=1）… 1層目の三角の隙間（Uサイト）に敷き詰める
  //   3層目（z=2）… もう一方の三角の隙間（Dサイト）に敷き詰める
  //   3つの層は層違いの最小中心距離（minDiff ≒ 0.0655）より広く離れる（約 0.073）ので、
  //   置いた瞬間に押し合わず、従来のランダム積みより静かに積もった状態になる。
  //   最前列のホロウ（z1 は y≈2.019、z2 は y≈2.056）まで置き、手前エッジのキワまで積もらせる
  //   （傾き始めライン 2.096 = edgeDropY - EDGE_TIP_GAP より奥なので、放置では落ちない）。
  function seedField(st) {
    var R = CFG.R;
    var seedStep = 2 * R - Math.min(CFG.SLOP, CFG.RIDE_OVER * 0.5); // 初期配置用：重なり < RIDE_OVER
    var rowStep = seedStep * 0.8660254;  // 六角配置の行間
    var xMax = CFG.SIDE_X - R - 0.022;   // 横穴に入らない余白（ボールガイドの内側）
    var jitter = 0.004;
    var row = 0, y, x, off, i;

    // ---- 1層目（z=0）----
    //   プッシャーが最も進んだとき（EDGE_BASE + PUSH_AMP）にも収まる行数だけ置く
    var yMin = pushMaxY() + R + 0.001;
    // 最前列は床の層(z=0)の停止ライン（edgeDropY - FLOOR_EDGE_GAP）すぐ手前まで。
    var yMax = edgeDropY() - CFG.FLOOR_EDGE_GAP - 0.003;
    var spanY = yMax - yMin;
    var nRows = Math.max(1, Math.floor(spanY / rowStep + 1e-6) + 1);
    var stepY = nRows > 1 ? spanY / (nRows - 1) : rowStep;
    var grid = [];   // 行ごとの z=0 メダル位置（2層目・3層目の隙間＝三角形の重心を求めるのに使う）
    for (row = 0; row < nRows; row++) {
      y = yMin + row * stepY;
      off = (row % 2) * seedStep * 0.5;
      var rowArr = [];
      for (x = -xMax + off; x <= xMax + 1e-6; x += seedStep) {
        var q0 = { x: clamp(x + (st.rng() * 2 - 1) * jitter, -xMax, xMax),
                   y: clamp(y + (st.rng() * 2 - 1) * jitter, yMin, yMax) };
        rowArr.push(q0);
        st.coins.push(makeCoin(st, { x: q0.x, y: q0.y, h: 0, z: 0 }));
      }
      grid.push(rowArr);
    }

    // ---- 2層目（z=1 = Uサイト）・3層目（z=2 = Dサイト）----
    //   隣り合う2行（A=奥の行 / B=手前の行）の作る三角形の重心に置く。
    //   重心は3頂点から約 0.073 離れていて、層違いの最小距離（0.0655）より広い。
    var zJit = 0.002;
    var zyMax = edgeDropY() - CFG.EDGE_TIP_GAP - 0.02;   // 傾き始めライン（2.096）より 0.02 奥まで＝手前エッジ直前のホロウまで
    var centroid3 = function (a, b, c) {
      return { x: (a.x + b.x + c.x) / 3 + (st.rng() * 2 - 1) * zJit,
               y: (a.y + b.y + c.y) / 3 + (st.rng() * 2 - 1) * zJit };
    };
    for (row = 0; row < nRows - 1; row++) {
      var A = grid[row], B = grid[row + 1];
      var na = A.length, nb = B.length;
      var even = (row % 2) === 0;   // 偶数行は offset 0、奇数行は offset seedStep/2
      // 2層目: 頂点が手前の行 B 側にある三角形（Uサイト）
      for (i = 0; i + 1 < na; i++) {
        var apexU = even ? (i < nb ? B[i] : null) : (i + 1 < nb ? B[i + 1] : null);
        if (!apexU) continue;
        var q1 = centroid3(A[i], A[i + 1], apexU);
        if (Math.abs(q1.x) <= xMax && q1.y >= yMin && q1.y <= zyMax) {
          st.coins.push(makeCoin(st, { x: q1.x, y: q1.y, h: CFG.STACK_H, z: 1 }));
        }
      }
      // 3層目: 頂点が奥の行 A 側にある三角形（Dサイト）
      for (i = 0; i + 1 < nb; i++) {
        var apexD = even ? (i + 1 < na ? A[i + 1] : null) : (i < na ? A[i] : null);
        if (!apexD) continue;
        var q2 = centroid3(B[i], B[i + 1], apexD);
        if (Math.abs(q2.x) <= xMax && q2.y >= yMin && q2.y <= zyMax) {
          st.coins.push(makeCoin(st, { x: q2.x, y: q2.y, h: CFG.STACK_H * 2, z: 2 }));
        }
      }
    }

    // ---- 初期ボーナスボール：第19弾から3球とも金ボール（旧・青/赤も金へ） ----
    //   盤面中央寄りの見やすい位置に縦並び（手前から y=1.56, 1.26, 0.96）。
    //   周囲のメダルは取り除いて重なりを防ぐ。
    var seedBalls = [
      { x: 0.00, y: 1.56, red: false, gold: true },   // 金（旧・青の位置）
      { x: 0.00, y: 1.26, red: false, gold: true },   // 金（旧・赤の位置）
      { x: 0.00, y: 0.96, red: false, gold: true }    // 金（旧・金の位置）
    ];
    // ボール周りのメダルは、ボール×メダルの物理最小距離（BALL_MEDAL_R + R - SLOP）と同じ重なり加減でピタッと寄せる
    var ballClear = CFG.BALL_MEDAL_R + R - CFG.SLOP + 0.004;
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

    // ---- ボール手前の隙間埋め ----
    //   六角グリッドの穴でボールの手前側に残る空白を、物理最小距離（BALL_MEDAL_R + R - SLOP）きわの
    //   メダル1枚ずつで埋める（1球につき最大1枚。既存メダルと重なる位置には置かない。乱数は使わない）。
    var collarR = CFG.BALL_MEDAL_R + R - CFG.SLOP + 0.0015;
    var layerLimD = (2 * R - CFG.SLOP) * CFG.LAYER_MIN_K + 0.012;
    for (bi = 0; bi < seedBalls.length; bi++) {
      var fb = seedBalls[bi];
      var placedF = false;
      for (var fdeg = 30; fdeg <= 150 && !placedF; fdeg += 10) {
        for (var fri = 0; fri < 3 && !placedF; fri++) {
          var fr = collarR + 0.001 + fri * 0.009;
          var fx0 = fb.x + Math.cos(fdeg * Math.PI / 180) * fr;
          var fy0 = fb.y + Math.sin(fdeg * Math.PI / 180) * fr;
          if (Math.abs(fx0) > xMax || fy0 < yMin || fy0 > yMax) continue;
          var ok3 = true;
          for (var oj = 0; oj < st.coins.length; oj++) {
            var oc2 = st.coins[oj];
            var ex = oc2.x - fx0, ey = oc2.y - fy0;
            var d2 = ex * ex + ey * ey;
            if (oc2.ball) {
              if (d2 < (collarR - 1e-6) * (collarR - 1e-6)) { ok3 = false; break; }
            } else if ((oc2.z | 0) === 0) {
              if (d2 < seedStep * seedStep) { ok3 = false; break; }
            } else if (d2 < layerLimD * layerLimD) { ok3 = false; break; }
          }
          if (!ok3) continue;
          st.coins.push(makeCoin(st, { x: fx0, y: fy0, h: lowerSurface(fy0), glint: 0.3, z: 0 }));
          placedF = true;
        }
      }
    }
  }

  // ------------------------------------------------------------
  // メダル投入 / 救済
  // ------------------------------------------------------------
  // プレーヤー投入メダルの着弾 y（最奥の帯 [pushMaxY+R+0.004, +IN_LAND_SPAN] にクランプ）。払い出しメダルの着地先も同じ帯。
  function inLandY(st) {
    var yLo = pushMaxY() + CFG.R + 0.004;
    return clamp(CFG.IN_LAND_Y + (st.rng() * 2 - 1) * CFG.IN_LAND_JITTER, yLo, yLo + CFG.IN_LAND_SPAN);
  }

  function insertCoin(st, aimX) {
    if (st.held <= 0) { st.events.push('empty'); return false; }
    if (st.coins.length >= CFG.COIN_CAP) { st.events.push('empty'); return false; }
    st.held -= 1;
    st.totalIn += 1;
    // MF: P/O計算用の累計IN。投入ごとに SevenBonus / JPプールが少しずつ育つ
    st.mfIn += 1;
    // 第12弾: JP体系再設計 — 100枚INごとに 7JP +1（上限 7,777）・JACKPOT +1（上限 5,000）
    //   RED/BLUE/GOLD JP は 2,000枚固定（蓄積しない）
    if (st.mfIn % CFG.MF_SEVEN_STEP === 0) st.mfSeven = Math.min(CFG.MF_SEVEN_CAP, st.mfSeven + 1);
    if (st.mfIn % CFG.MF_JACKPOT_STEP === 0) st.jackpot = Math.min(CFG.MF_JACKPOT_CAP, (st.jackpot || 0) + 1);
    // 第16弾: RED / BLUE / GOLD JP は1枚INごとに +0.01（100枚で +1）。上限 5,000
    st.mfBronze = Math.min(CFG.MF_JP_BRONZE_CAP, (st.mfBronze || 0) + CFG.MF_JP_STEP);
    st.mfSilver = Math.min(CFG.MF_JP_SILVER_CAP, (st.mfSilver || 0) + CFG.MF_JP_STEP);
    st.mfGold = Math.min(CFG.MF_JP_GOLD_CAP, (st.mfGold || 0) + CFG.MF_JP_STEP);
    var aim = (typeof aimX === 'number' && isFinite(aimX)) ? aimX : 0;
    var x = clamp(aim + (st.rng() * 2 - 1) * 0.02, -CFG.DROP_X_MAX, CFG.DROP_X_MAX);
    // 1段テーブルの奥（プッシャー最大前進の前端のすぐ手前）に落とす。
    //   着弾位置は常に pusher の最大前端 + R より手前なので、背後に潜り込まない。
    var y = inLandY(st);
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
  //   通常（big === false）: 左右のサイド真ん中（y≈1.15〜1.25、x≈±0.60〜0.64）の排出口から、
  //   奥のメダルイン帯（y≈IN_LAND_Y）の中央寄り（|x|≈0.28〜0.45）へ斜めに飛ばす。
  //   空中は airVx/airVy で水平に動き、着地後はプレーヤーの投入メダルと同じように
  //   プッシャーと周囲のメダルに押されて手前へ流れ、手前エッジから WIN で +1。
  //   50枚チップ（big === true, val:50）: 2026-12-23「50メダルは真ん中から発射されて手前に落ちるようにしよう！」
  //   → テーブル奥の中央付近から浮き上がるように発射し、手前の WIN ゾーン（edgeDropY 付近）へ
  //     放物線を描いて飛ぶ。着地後は pend の勢いで手前へ転がり、落下ラインを越えて WIN で +50。
  // ------------------------------------------------------------
  function spawnPayoutCoin(st, big) {
    if (big) {
      // 第12弾: 50コインはフィールドのど真ん中へ（上空からすとんと落ちて盤面の真ん中に着地）
      var b1 = st.rng(), b2 = st.rng(), b3 = st.rng();
      var cx = (b1 * 2 - 1) * CFG.BIG_PAYOUT_CENTER_SPREAD;
      var cyMin = pushMaxY() + CFG.BIG_MEDAL_R + 0.02;
      var cyMax = edgeDropY() - CFG.LEDGE_LEN - CFG.BIG_MEDAL_R - 0.30;
      var cy = clamp(CFG.BIG_PAYOUT_CENTER_Y + (b2 * 2 - 1) * CFG.BIG_PAYOUT_CENTER_Y_SPAN, cyMin, cyMax);
      var startH = CFG.BIG_PAYOUT_DROP_H + b3 * CFG.BIG_PAYOUT_DROP_H_SPAN;
      st.coins.push(makeCoin(st, {
        x: cx, y: cy,
        air: true,
        h: startH,
        hv: 0,
        targetH: lowerSurface(cy),
        pend: { vx: 0, vy: 0 },
        chuck: true,           // 払い出しメダルはチャッカーを無効化
        payout: true,
        glint: 0.35,
        big: true,             // 50枚チップ（ドデカメダル）
        val: CFG.BIG_MEDAL_VAL // WIN で +50
      }));
      return;
    }
    var r1 = st.rng(), r2 = st.rng(), r3 = st.rng(), r4 = st.rng(), r5 = st.rng();
    // 左右の排出口を交互に使う（1枚ごとに 左→右→左…）
    var side = st.payoutSide ? 1 : -1;
    st.payoutSide = st.payoutSide ? 0 : 1;
    var startX = side * (CFG.SIDE_X - (CFG.PAYOUT_PORT_INSET_MIN + r1 * CFG.PAYOUT_PORT_INSET_SPAN)); // |x| 0.66〜0.63（外レール寄り）
    var startY = CFG.PAYOUT_PORT_Y_MIN + r2 * CFG.PAYOUT_PORT_Y_SPAN;   // 1.50〜1.60（手前寄り）
    var startH = CFG.PAYOUT_ARC_H_MIN + r3 * CFG.PAYOUT_ARC_H_SPAN;    // 0.28〜0.40
    var hv = CFG.PAYOUT_HV_MIN + r5 * CFG.PAYOUT_HV_SPAN;             // 3.6〜4.2（上向きの初速・山なりの放物線）
    var landY = inLandY(st);                                           // 奥のメダルイン帯（IN_LAND_Y 付近）
    var landX = (r4 * 2 - 1) * CFG.PAYOUT_LAND_SPREAD;                 // 奥の真ん中 ±0.14
    // 空中時間 t: h + hv*t - 0.5*G*t² = 0 → 0.5*G*t² - hv*t - h = 0 の正の解
    var t = (hv + Math.sqrt(hv * hv + 2 * CFG.G * startH)) / CFG.G;
    var airVx = (landX - startX) / t;   // 外レール寄りから中央の真ん中へ
    var airVy = (landY - startY) / t;   // 手前から奥へ（y が減る方向）
    st.coins.push(makeCoin(st, {
      x: startX, y: startY,
      air: true,
      h: startH,
      hv: hv,
      targetH: 0,
      airVx: airVx,
      airVy: airVy,
      pend: { vx: 0, vy: 0 },   // 着地後は投入メダルと同じく押された分だけ動く
      chuck: true,           // 払い出しメダルはチャッカーを無効化
      payout: true,
      glint: 0.35,
      big: false,            // 通常メダル
      val: 1                 // WIN で +1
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
  // ------------------------------------------------------------
  function pickBallColor(st) {
    // 第9弾: 金ボール専用（ステチャレ用）。CFG.GOLD_BALL_ONLY=false で従来の抽選へ
    if (CFG.GOLD_BALL_ONLY) return 'gold';
    // ド回収中（mfDiffNow >= +MF_DEEP_RECOVERY_DIFF）は常に青球のみ
    if (mfIsDeepRecovery(st)) return 'blue';
    // 1万枚以上吸い込み（mfDiffNow <= -BALL_BIG_DRAIN_DIFF）の間は赤と金を5:5（青0）
    if (mfDiffNow(st) <= -CFG.BALL_BIG_DRAIN_DIFF) {
      return st.rng() < 0.5 ? 'red' : 'gold';
    }
    var mode = clamp(st.mfMode | 0, 0, 3);
    if (st.rng() < CFG.BALL_GOLD_RATE[mode]) return 'gold';
    if (st.rng() < CFG.BALL_RED_RATE[mode]) return 'red';
    return 'blue';
  }

  // 赤かどうかだけを見る API: 金ボールは赤ではないので false
  function pickBallRed(st) { return pickBallColor(st) === 'red'; }

  // 第12弾: 金ボール払い出しレール（A案: 画面右上のカーブしたサイドレール1本）
  //   レールの曲線（world 座標: x=左右, y=奥行き, h=高さ）— 右上から盤面右奥へ転がり落ちる3次ベジェ
  //   t=0: 右上のレール入口 → t=1: 右奥の着地点 (RAIL_END_X, RAIL_END_Y)
  function railPoint(t) {
    t = clamp(t, 0, 1);
    var u = 1 - t;
    var x = u * u * u * 0.95 + 3 * u * u * t * 0.90 + 3 * u * t * t * 0.70 + t * t * t * CFG.RAIL_END_X;
    var y = u * u * u * 0.45 + 3 * u * u * t * 0.50 + 3 * u * t * t * 0.56 + t * t * t * CFG.RAIL_END_Y;
    var h = u * u * u * 0.75 + 3 * u * u * t * 0.42 + 3 * u * t * t * 0.14;
    return { x: x, y: y, h: h };
  }
  function spawnGoldBallRail(st) {
    // キュー対応: いまレール上にいる球の後ろに RAIL_GAP 秒刻みで並べる（5球並んでも自然）
    var pending = 0;
    for (var i = 0; i < st.coins.length; i++) {
      var c = st.coins[i];
      if (c.state === 'rail') pending++;
    }
    var delay = pending * CFG.RAIL_GAP;
    var yLo = pushMaxY() + CFG.BALL_R + 0.05;
    var yHi = edgeDropY() - CFG.LEDGE_LEN - 0.25;
    var xLo = -CFG.SIDE_X + CFG.BALL_R + 0.05;
    var xHi = CFG.SIDE_X - CFG.BALL_R - 0.05;
    var yEnd = clamp(CFG.RAIL_END_Y + (st.rng() * 2 - 1) * CFG.RAIL_END_Y_SPREAD, yLo, yHi);
    var xEnd = clamp(CFG.RAIL_END_X + (st.rng() * 2 - 1) * CFG.RAIL_END_X_SPREAD, xLo, xHi);
    var rp = railPoint(0);
    var coin = makeCoin(st, { x: rp.x, y: rp.y, ball: true, red: false, gold: true, h: rp.h, z: 0 });
    coin.state = 'rail';
    coin.rail = { k: -delay, dur: CFG.RAIL_DUR, x1: xEnd, y1: yEnd };
    st.goldRailSeq = (st.goldRailSeq || 0) + 1;
    st.coins.push(coin);
    st.events.push('ballSpawn');
    st.events.push('ballSpawnGold');
    return 'gold';
  }

  // forceColor（'blue' | 'red' | 'gold'）を渡すと、その色のボールを出す（サテライト抽選の GOLD/RED BALL 枠用）
  //   第12弾: 金ボールは右上のサイドレールを転がり落ちて盤面の右奥へ着地（spawnGoldBallRail）。
  //   青・赤は従来どおり盤面奥にポンと出現（第19弾: GOLD_BALL_ONLY=true の既定では forceColor に関係なく常に金＝レール。赤・青は出ない）。
  function spawnFieldBall(st, forceColor) {
    var BR = CFG.BALL_R;
    // 第19弾: GOLD_BALL_ONLY=true のときは forceColor に関係なく必ず金ボール（赤・青は出さない）
    var color = CFG.GOLD_BALL_ONLY ? 'gold' : ((forceColor === 'blue' || forceColor === 'red' || forceColor === 'gold') ? forceColor : pickBallColor(st));
    if (color === 'gold') return spawnGoldBallRail(st);
    var xLim = Math.min(CFG.BALL_SPAWN_X, CFG.BALL_GUIDE_X - BR - 0.03);
    var x = (st.rng() * 2 - 1) * xLim;
    var yLo = pushMaxY() + BR + 0.02;
    var yHi = Math.min(edgeDropY() - CFG.LEDGE_LEN - 0.20, yLo + 0.10);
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

  // 第17弾: スロットからのボール上限（6球）用の在庫数 = フィールド上のボール（live）＋レール待機・落下中のボール（state 'rail'）
  //   ※STC 2段目の BALL×5 などサテライト由来のボールは直接 spawnFieldBall で出す（この上限では止めない）
  function ballStockCount(st) {
    var n = 0;
    for (var i = 0; i < st.coins.length; i++) {
      var c = st.coins[i];
      if (c.ball && !c.dead && (c.state === 'live' || c.state === 'rail')) n++;
    }
    return n;
  }

  // フィールドのボールが手前落ち口（WIN）へ落ちたとき：コインタワーに積む
  //   ここでは held / totalWin / mfOut を加算しない（二重計上防止。加算は collapseTower の1回だけ）。
  //   タワーが手前エッジ（TOWER_FALL_Y）まで押されて崩れた瞬間に
  //   価値ぶん（青 +50 / 赤 +200 / 金 +500）をそのまま直加算する。
  function collectBall(st, red, gold) {
    var color = gold ? 'gold' : (red ? 'red' : 'blue');
    var amt = gold ? CFG.BALL_PAY_GOLD : (red ? CFG.BALL_PAY_RED : CFG.BALL_PAY_BLUE);
    st.ballWins += 1;
    // 第9弾: TOWER_ENABLED / BALL_PAYOUT_ENABLED で切り替え
    //   TOWER_ENABLED=true: コインタワーに積む（即時払い出しはしない。タワーが崩れたときに払い出す＝従来）
    //   TOWER_ENABLED=false: タワーを積まない（towerQueue.push もスキップ）。
    //     BALL_PAYOUT_ENABLED=true のときだけ、落下の瞬間に価値ぶんを直加算する
    if (CFG.TOWER_ENABLED) {
      st.towerQueue.push({ color: color, value: CFG.BALL_PAYOUT_ENABLED ? amt : 0 });
    } else if (CFG.BALL_PAYOUT_ENABLED) {
      st.held += amt;
      st.totalWin += amt;
      st.mfOut += amt;
    }
    st.lastBallWin = { red: color === 'red', gold: color === 'gold', color: color, amount: amt, at: st.time };
    st.jpcFlash = 1.0;
    st.winFlash = gold ? 1.0 : (red ? 0.9 : 0.45);
    st.events.push(gold ? 'ballWinGold' : (red ? 'ballWinRed' : 'ballWinBlue'));
    return amt;
  }

  // ------------------------------------------------------------
  // サテライト抽選（実験用ラボ第1弾）向けの外部報酬ヘルパー
  //   通常の当たり経路（finishSpin / collapseTower）とは別に、UI 側から
  //   持ちメダル・7JP プール・フィーバー状態・指定色ボールを反映する。
  // ------------------------------------------------------------
  // 持ちメダル・累計獲得・P/O計算の累計OUTへ直接加算する（互換用に残置。第12弾のページ側は物理フィールド払出 enqueueFieldPayout を使う）
  function grantWin(st, n) {
    n = Math.max(0, Math.round(num(n, 0)));
    if (n <= 0) return 0;
    st.held += n;
    st.totalWin += n;
    st.mfOut += n;
    return n;
  }

  // 第14弾: 枚数変換ルール（第12弾の「101枚以上は100枚分1コイン＋超過分50コイン」を置き換え）
  //   49枚以下: すべて1コイン（ones = n, bigs = 0）
  //   50枚以上: 50コイン優先。50コイン = floor(n / 50) 枚、1コイン = n % 50 枚（余りだけ1コイン）
  //   例: 50 = 50コイン×1 ／ 100 = 50コイン×2 ／ 120 = 50コイン×2 + 1コイン×20 ／ 300 = 50コイン×6
  function fieldPayoutSplit(n) {
    n = Math.max(0, Math.round(num(n, 0)));
    if (n <= 49) return { ones: n, bigs: 0 };
    return { ones: n % 50, bigs: Math.floor(n / 50) };
  }

  // 第12弾: すべての配当を物理フィールド払い出しキューへ（直接加算しない）
  //   1コインは左右の払出口から奥のメダルイン帯へ山なりに、50コインはフィールドのど真ん中へ落ちる。
  //   盤面のメダルに押されて手前 WIN へ落ちた瞬間に held / totalWin / mfOut へ +1（50コインは +50）。
  function enqueueFieldPayout(st, n) {
    var amt = Math.max(0, Math.round(num(n, 0)));
    if (amt <= 0) return 0;
    var sp = fieldPayoutSplit(amt);
    st.payoutLeft += sp.ones;
    st.jpBigLeft = (st.jpBigLeft || 0) + sp.bigs;
    st.payoutInterval = amt >= 50 ? 0.021 : (amt >= 15 ? 0.034 : 0.05);
    if (st.payoutTimer < 0) st.payoutTimer = 0;
    return amt;
  }

  // 7JP プール（SevenBonus / mfSeven）を全額取り出して 100 に戻す（7JP 総取り用）
  function takeSevenPool(st) {
    var pool = Math.round(st.mfSeven);
    st.mfSeven = CFG.MF_SEVEN_INIT;
    st.jackpots += 1;
    return pool;
  }

  // 第12弾: JACKPOT カウンターを全額取り出して初期値（0）に戻す
  function takeJackpotPool(st) {
    var pool = Math.round(st.jackpot || 0);
    st.jackpot = CFG.MF_JACKPOT_RESET;
    st.jackpots += 1;
    return pool;
  }

  // フィーバー（確変）へ突入させる（奇数役当選時と同じ状態）
  function enterFever(st) {
    st.kakuhen = 1;
    st.mfMode = 3;
    st.mfSlot = 3;
    return true;
  }

  // 第10弾: 超フィーバーへ強制突入（777 ダイレクト JPC 用。777 当選時と同じ内部状態へ）
  //   superFever=1 / 内部継続保証 MF_SUPER_GUARANTEE / 確変・フィーバースロット
  function enterSuperFever(st) {
    st.superFever = 1;
    st.superGuarantee = CFG.MF_SUPER_GUARANTEE;
    st.kakuhen = 1;
    st.mfMode = 3;
    st.mfSlot = 3;
    return true;
  }

  // ------------------------------------------------------------
  // スロット: 内部抽選
  // ------------------------------------------------------------
  function mfPickEvalIn(st) {
    var arr = CFG.MF_EVAL_SPINS;
    return arr[Math.min(arr.length - 1, Math.floor(st.rng() * arr.length))];
  }

  // 差枚 = 累計OUT − 目標OUT（目標OUT = 累計IN × 1.10）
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

  // 回収挙動中かどうか（P/O = mfOut / mfIn が 110% = MF_RATIO を超えた「出し過ぎ」の状態）
  //   mfDiff は 10/30/50/100/200 回転ごとの再計算なので、累計値 mfOut / mfIn で毎回すぐ判定する。
  function mfIsRecovery(st) {
    return st.mfOut > CFG.MF_RATIO * st.mfIn;
  }

  // ド回収中かどうか（目標P/O比の差枚 mfDiffNow が +MF_DEEP_RECOVERY_DIFF=500 枚以上の「出し過ぎ」）
  //   st.mfDiff の遅延コピーではなく、累計値 mfOut / mfIn から毎回その場で計算して即時判定する。
  function mfIsDeepRecovery(st) {
    return mfDiffNow(st) >= CFG.MF_DEEP_RECOVERY_DIFF;
  }

  // 盤面に出してよいボールの上限（通常は最大10球・第17弾: スロットからは6球まで、回収挙動中は1球、ド回収中は0球）
  function mfBallCap(st) {
    if (mfIsDeepRecovery(st)) return 0;
    return mfIsRecovery(st) ? CFG.BALL_RECOVERY_MAX : Math.min(CFG.BALL_STOCK_MAX, CFG.BALL_SLOT_MAX);
  }

  // ボール維持数 N: 盤面（フィールド上）のボール数が N 未満ならボール役（強制供給）
  //   ※コインタワーで即時WINがなくなる分、ボールを出しやすく（旧値より多め）にしている
  function mfBallKeepN(st) {
    // ド回収中（差枚 +500枚以上）は新規ボールを出さない（0球。既にあるボールは消さない）
    if (mfIsDeepRecovery(st)) return 0;
    // 回収挙動中（P/O > 110%）は1球まで（既にあるボールは消さず、追加だけ止める）
    if (mfIsRecovery(st)) return CFG.BALL_RECOVERY_MAX;
    // 盤面に保つボール数の目標（最大10球・第17弾: スロットからは6球上限まで）
    var keep;
    if (st.mfMode === 0) keep = 3;     // Low（出し過ぎ）: 控えめ（旧2）
    else if (st.mfMode === 3) keep = 7; // 確変（旧5）
    else {
      var d = st.mfDiff;
      if (d <= -5000) keep = 10;       // 最も深い回収帯: 最大10球
      else if (d <= -3000) keep = 9;   // 深い回収帯（旧8）
      else if (d <= -1000) keep = 8;   // 回収帯（旧6）
      else if (d <= -500) keep = 6;    // 回収帯（High）（旧4）
      else keep = 5;                   // Normal / 0付近（旧3）
    }
    return Math.min(keep, CFG.BALL_SLOT_MAX);   // 第17弾: スロットからのボールは6球上限
  }

  // ボール強制供給（実質の調整弁）
  //   盤面ボール数 = フィールド上にいるボールの数
  //   ※上限（第17弾: スロットからは BALL_SLOT_MAX=6球。フィールド上のボール＋レール待機球で数える／回収挙動中は BALL_RECOVERY_MAX=1球）に達しているときは、
  //     keepN が 10 でも超過しない（回収挙動中は1球以上あれば新規追加しない）
  function mfForceBall(st) {
    // ド回収中（差枚 +500枚以上）は盤面0球の強制供給も9連続ハズレ天井もすべて止める
    //   （既にある盤面のボールは消さない）
    if (mfIsDeepRecovery(st)) return false;
    var total = ballStockCount(st);
    var cap = mfBallCap(st);
    if (total >= cap) return false;                  // 上限に達したら追加しない
    if (total <= 0) return true;                     // 盤面ボール0個 → 無条件でボール役
    if (st.mfMiss >= CFG.BALL_PITY_MISS && st.kakuhen <= 0) return true; // 天井: ハズレ6連続（倍率1時のみ）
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
  //   ハズレの図柄は 0..7（7,1,2,3,4,5,6,BAR）だけを使う（ボール図柄 8..10 は当選時のみ）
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
      // 第17弾: 変動1.0秒の時点で1回だけ予告イベント（奇数ゾロ目=spinHintOdd／777=spinHintSeven）
      if (!st.spinHintFired && st.spinT >= CFG.SPIN_HINT_T) {
        st.spinHintFired = true;
        if (st.spinHintKind === 'odd') st.events.push('spinHintOdd');
        else if (st.spinHintKind === 'seven') st.events.push('spinHintSeven');
      }
      if (st.spinT >= st.spinDur) {
        st.spinning = false;
        st.spinT = 0;
        st.totalSpins += 1;
        revealSpin(st);
      }
    } else if (st.gapT > 0) {
      st.gapT -= dt;
      if (st.gapT < 0) st.gapT = 0;
    }
    if (!st.spinning && st.gapT <= 0 && st.hold > 0 && !st.spinLock) {
      st.mfJitan = false;
      st.hold -= 1;
      st.spinning = true;
      st.spinT = 0;
      st.events.push('spinStart');
      // 第12弾: 変動開始時に抽選を済ませ、結果の種類で変動時間を決める
      //   ハズレ（通常）約0.8秒（保留3個以上はさらに少し短縮）／リーチ以上（通常リーチ・1〜6ゾロ目当たり・777）は約2.8秒に統一
      decideSpin(st);
    }
  }

  function decideSpin(st) {
    var prev = { mfMode: st.mfMode, kakuhen: st.kakuhen, superFever: st.superFever, mfSeven: st.mfSeven, jackpot: st.jackpot };
    var inKakuhen = st.kakuhen > 0;                 // 前回転の停止処理で決まった値
    var inSuperFever = st.superFever > 0;           // 超フィーバー中だったか
    var betMul = inSuperFever ? CFG.MF_BET_SUPER : (inKakuhen ? CFG.MF_BET_KAKUHEN : 1);
    var diff = st.mfDiff;                           // 差枚コピー（差枚の取り込みは ModeChusen 実行時のみ）
    var slot = st.mfSlot;                           // slotState（前回の停止処理で決まった値）
    var mode = st.mfMode;

    // 1) 成立役の抽選（ボール強制供給が優先。そのご当たり確率 → 役の重み）
    var role = -1;                                  // 0..5=数字1..6 / 6=役7 / 7=ボール / 8=極
    var deepRec = mfIsDeepRecovery(st);             // ド回収中（mfDiffNow >= +500）
    var deepRecBall = false;                        // ド回収中の50回転ごとに出す青球1個
    if (deepRec) {
      // ド回収中（目標P/O比で +MF_DEEP_RECOVERY_DIFF=500 枚以上の出し過ぎ）は
      // ボール強制供給・通常抽選・超フィーバーの隠し保証差し替えをすべてバイパスし、
      // 数字1〜6・777のどれも揃わないハズレにする（盤面の既存ボールは消さない）。
      // ただし青球のみ MF_DEEP_RECOVERY_BALL_SPINS=50 回転ごとに1球だけ出す。
      role = -1;
      st.deepRecSpins = (st.deepRecSpins || 0) + 1;
      if (st.deepRecSpins >= CFG.MF_DEEP_RECOVERY_BALL_SPINS) {
        // 第17弾: スロット由来のボールは6球上限。満杯なら回数は持ち越し（次に空いた回転で1球）
        if (ballStockCount(st) < CFG.BALL_SLOT_MAX) { st.deepRecSpins = 0; deepRecBall = true; }
      }
    } else {
      st.deepRecSpins = 0;                          // ド回収を抜けたらリセットして通常挙動へ復帰
      if (mfForceBall(st)) {
        role = 7;
      } else {
        var denom = mfHitDenom(slot, diff);
        // 目標P/Oへの下振れ（吸い込みすぎ）補正。差枚マイナスが大きいほど当たりやすい。
        var hitP = Math.min(1, mfPoBoost(diff) / denom);
        if (st.rng() < hitP) {
          var w = st.superFever > 0 ? MF.ROLE_W.superFever : mfRoleWeights(slot, diff);
          if (ballStockCount(st) >= mfBallCap(st)) { w = w.slice(); w[7] = 0; }  // 上限（第17弾: スロットからは6球／回収挙動中は1球）に達したらボール役は引かない
          role = mfPickWeighted(st, w);
        }
      }
    }

    // 第12弾: 超フィーバーは「95%継続ループ」（旧・隠し保証の差し替えは廃止）。
    //   継続判定は下の「3) 当たり時の状態更新」で毎回行う（777だけは必ず継続）。

    var type = 'none';
    var payout = 0;
    var faces = [0, 0, 0];
    var reach = null;
    var ballColor = null;

    if (role >= 0 && role <= 5) {
      // 数字役 1..6 はすべてゾロ目（3つ揃い）。揃っていない出目で当たりにはならない。
      //   役 0..5 → face = 1 + role（1,2,3,4,5,6 のどれかが3つ揃う）
      //   奇数番号（役 0,2,4 → 1,3,5）→ 確変突入・継続 / 偶数番号（役 1,3,5 → 2,4,6）→ 確変終了
      payout = 30 * betMul;                         // 数字役配当 = 30 × 倍率
      type = 'triple';
      var fi = 1 + role;
      faces = [fi, fi, fi];
    } else if (role === 6) {
      // 役7 = SevenBonus: 蓄積全額を払い出し、100 にリセット。
      //   2026-12-23: JP 配当は 50枚チップ（ドデカメダル・big:true, val:50）＋端数（1枚メダル）で払い出す。
      type = 'seven';
      payout = Math.round(st.mfSeven);
      st.mfSeven = CFG.MF_SEVEN_INIT;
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
    } else if (deepRecBall) {
      // ド回収中の50回転に1回だけ: 青球を1個出す（role は -1 のまま。数字役・超フィーバー保証は乗らない）
      type = 'ball';
      ballColor = spawnFieldBall(st);
      var dbf = BALL_FACES[ballColor] || BALL_FACES.blue;
      faces = [dbf, dbf, dbf];
    }

    // 2) ハズレ時の出目（リーチ演出）
    if (type === 'none') {
      var rw = mfReachWeights(slot);
      var reachIdx = rw ? mfPickWeighted(st, rw) : 0;   // 確変中は常にテンパイ
      reach = MF.REACH_NAMES[reachIdx] || 'normal';
      faces = mfReachFaces(st, reach);
    }

    // 3) 当たり時の状態更新（当たりでは slotState を mode に同期しない）
    //   第12弾: 超フィーバー中は 95% で継続・5% で終了する継続ループ（777 は必ず継続）
    if (inSuperFever) {
      var keepSuper = (role === 6) ? true : (st.rng() < CFG.MF_SUPER_CONT_RATE);
      if (role >= 0) st.mfMiss = 0; else st.mfMiss += 1;
      if (keepSuper) {
        st.superFever = 1; st.superGuarantee = CFG.MF_SUPER_GUARANTEE;
        st.kakuhen = 1; st.mfSlot = 3;
      } else {
        st.superFever = 0; st.superGuarantee = 0;
        st.kakuhen = 0;
        if (role >= 0) st.mfSlot = 1;
      }
    } else if (role >= 0) {
      st.mfMiss = 0;
      if (role <= 5) {
        if (role % 2 === 0) {            // 奇数役 1,3,5（role 0,2,4）→ 確変突入・継続（超フィーバー中は継続）
          st.kakuhen = 1;
          st.mfSlot = 3;
        } else {                          // 偶数役 2,4,6（role 1,3,5）→ 確変終了
          st.kakuhen = 0;
          if (st.mfMode === 3) st.mfSlot = 1;
        }
      } else if (role === 6) {           // 役7（777）→ 超フィーバー突入
        st.superFever = 1;
        st.superGuarantee = CFG.MF_SUPER_GUARANTEE;
        st.kakuhen = 1;
        st.mfSlot = 3;
      }
      // ボールは kakuhen / slotState / 超フィーバーを変えない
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

    // 第12弾: 変動時間 — リーチ以上（通常リーチ／1〜6ゾロ目当たり／777当たり）は約2.8秒に統一。
    //   ハズレ（通常）は約0.8秒、保留3個以上はさらに少し短縮（0.6秒）。
    // 第17弾: 通常リーチ・偶数ゾロ目（222/444/666）は 1.6秒（SPIN_REACH）、
    //   奇数ゾロ目（111/333/555）・777 は 2.0秒（SPIN_REACH_HOT）。ボール揃い（spinBall）はハズレと同じ短い変動（0.8秒／保留3個以上は0.6秒）。
    var isSeven = (type === 'seven');
    var isOddTriple = (type === 'triple' && (faces[0] === 1 || faces[0] === 3 || faces[0] === 5));
    var reachUp = !(type === 'none' && reach === 'normal');
    var fastBall = (type === 'ball');
    if (isSeven || isOddTriple) st.spinDur = CFG.SPIN_REACH_HOT;
    else if (reachUp && !fastBall) st.spinDur = CFG.SPIN_REACH;
    else st.spinDur = (st.hold >= CFG.SPIN_HOLD_SHORT) ? CFG.SPIN_NORMAL_SHORT : CFG.SPIN_NORMAL;
    // 第17弾: 変動1.0秒の予告エフェクト用（1回だけ発火）
    st.spinHintKind = isSeven ? 'seven' : (isOddTriple ? 'odd' : null);
    st.spinHintFired = false;
    var ev = 'spinNone';
    if (type === 'seven') ev = 'spinSeven';
    else if (type === 'triple') ev = 'spinTriple';
    else if (type === 'ball') ev = 'spinBall';
    var hitNum = 0;
    if (type === 'triple' && faces[0] >= 1 && faces[0] <= 6) hitNum = faces[0];
    else if (type === 'seven') hitNum = 7;
    st.pending = {
      type: type, role: role, payout: payout, faces: faces.slice(), reach: reach,
      ball: fieldBallCount(st), ballRed: ballColor === 'red', ballGold: ballColor === 'gold', ballColor: ballColor,
      kakuhen: st.kakuhen, inKakuhen: inKakuhen, superFever: st.superFever, inSuperFever: inSuperFever,
      superGuarantee: st.superGuarantee, mode: st.mfMode, slot: st.mfSlot, diff: st.mfDiff,
      ev: ev, hitNum: hitNum, prev: prev
    };
  }

  // 第12弾: 変動時間が満了したら、開始時に決めた出目を確定表示する
  function revealSpin(st) {
    var p = st.pending;
    if (!p) return;
    st.pending = null;
    st.reels = p.faces;
    if (p.type === 'seven') st.jackpots += 1;
    st.lastResult = {
      type: p.type, role: p.role, payout: p.payout, faces: p.faces.slice(), reach: p.reach,
      ball: p.ball, ballRed: p.ballRed, ballGold: p.ballGold, ballColor: p.ballColor,
      kakuhen: p.kakuhen, inKakuhen: p.inKakuhen, superFever: p.superFever, inSuperFever: p.inSuperFever,
      superGuarantee: p.superGuarantee, mode: p.mode, slot: p.slot, diff: p.diff, at: st.time
    };
    st.resultAge = 0;
    st.gapT = (p.type === 'none') ? CFG.RESULT_GAP : CFG.WIN_WAIT;
    // 第12弾→第14弾: 配当はすべて物理フィールド払い出しキューへ（49枚以下は1コイン・50枚以上は50コイン優先＋余り1コイン）
    if (p.payout > 0) enqueueFieldPayout(st, p.payout);
    st.events.push(p.ev);
    if (p.hitNum) st.events.push('hitNum' + p.hitNum);
  }

  // 互換用: 即座に抽選＋確定（テスト・外部呼び出し用）。通常の変動は updateSlot → decideSpin → revealSpin
  function finishSpin(st) {
    st.spinning = false;
    st.spinT = 0;
    st.totalSpins += 1;
    decideSpin(st);
    revealSpin(st);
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
    return hi.y > edgeDropY() - CFG.LEDGE_LEN - CFG.LEDGE_TIP_BACK;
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
        // ボールとメダルの衝突は専用パス resolveBalls（ボールは約3倍重い：押し込みの 1/3 だけ動く。
        //   距離は見た目近くの BALL_MEDAL_R で解く）で解く
        if (a.ball !== b.ball) continue;
        // ボール同士も専用パス separateBallPairs（BALL_PAIR_R の2倍＋余白・層に関係なく・反復で確実に離す）で解く。
        //   ここで解くと SLOP 分の重なりや、乗り上げ（z層）で LAYER_MIN_K まで縮んだ距離のまま重なってしまう。
        if (a.ball) continue;
        if (!same && edgeRideOver(a, b)) continue;
        var minD;
        if (a.big || b.big) {
          // ドデカメダル（50枚チップ）は通常メダルより大きい半径で解く（データ・描画は残存）
          var rr = radOf(a) + radOf(b) - CFG.SLOP;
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
        // 第12弾: 50コイン（big）は横に逃げにくい（左右の押し割合・速度上限を大きく絞る）
        var latA = a.big ? CFG.BIG_LAT_SHARE : 1;
        var latB = b.big ? CFG.BIG_LAT_SHARE : 1;
        a.x -= nx * p * latA; a.y -= ny * p;
        b.x += nx * p * latB; b.y += ny * p;
        var vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (vn < 0) {
          var imp = -0.525 * vn;
          a.vx -= imp * nx * latA; a.vy -= imp * ny;
          b.vx += imp * nx * latB; b.vy += imp * ny;
          if (a.big) { if (a.vx > CFG.BIG_MAX_VX) a.vx = CFG.BIG_MAX_VX; else if (a.vx < -CFG.BIG_MAX_VX) a.vx = -CFG.BIG_MAX_VX; }
          if (b.big) { if (b.vx > CFG.BIG_MAX_VX) b.vx = CFG.BIG_MAX_VX; else if (b.vx < -CFG.BIG_MAX_VX) b.vx = -CFG.BIG_MAX_VX; }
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

  // ボール（1.5倍進みにくい＝旧比 1/1.5）とメダルの衝突：専用パス（1サブステップに1回だけ）で解く。
  //   ボール側は押し込み pen の BALL_PUSH_SHARE(2/3) だけ動き、残り (1-SHARE) でメダルを押し戻す。
  //   前後(y)も左右(x)も同じ押し割合・同じ 1サブステップ上限（BALL_MAX_SPEED × dt）で動く。
  //   通常の反復ソルバ（resolveSweep）に入れると何度も解かれて結局メダルと同速で押されてしまうため、
  //   あえて別パスにして「重くてじわじわしか進まない」を保つ（上段プッシャーや後ろの大量のメダルには
  //   押され続ければ確実に進む）。ボール同士は専用パス separateBallPairs（BALL_PAIR_R の2倍＋余白）で重なりなく引き離す。
  function resolveBalls(st, dt) {
    var coins = st.coins;
    var dFront = edgeDropY();
    var dBack = pushMaxY();
    var stepDt = dt > 0 ? dt : 1 / 120;
    var midY = (dFront + dBack) * 0.5;   // 第12弾: フィールドの真ん中
    for (var i = 0; i < coins.length; i++) {
      var b = coins[i];
      if (!b.ball || b.air || b.state !== 'live') continue;
      // 奥行きスケール: t=0（手前 edgeDropY）→ t=1（最奥 pushMaxY）で押し割合・速度上限が大きくなる（奥ほど進みやすい）。
      var t = clamp((dFront - b.y) / (dFront - dBack), 0, 1);
      // 第12弾: 前後バランス — 真ん中より手前は約 1.2 倍重め（押し割合・速度上限を 1/1.2）。奥は軽く進みやすい。
      var heavy = (b.y > midY) ? CFG.BALL_FRONT_HEAVY : 1;
      var shareY = (CFG.BALL_PUSH_SHARE + (CFG.BALL_PUSH_SHARE_BACK - CFG.BALL_PUSH_SHARE) * t) / heavy;
      var back = 1 - shareY;
      var maxSpd = (CFG.BALL_MAX_SPEED + (CFG.BALL_MAX_SPEED_BACK - CFG.BALL_MAX_SPEED) * t) / heavy;
      // 第12弾: 左右(x)の押し割合・速度上限を前後(y)より大きく絞って緩やかに（横にジグザグ逃げない）
      var shareX = shareY * CFG.BALL_LAT_SHARE;
      var maxVx = maxSpd * CFG.BALL_LAT_SPEED;
      var capStep = maxSpd * stepDt;    // 1サブステップで進める上限（前後 y）
      var capStepX = maxVx * stepDt;    // 1サブステップで進める上限（左右 x）
      var moved = b.y - (typeof b._ys === 'number' ? b._ys : b.y);   // 速度積分などで既に進んだ分（前後 y）
      if (moved < 0) moved = 0;
      var movedX = Math.abs(b.x - (typeof b._xs === 'number' ? b._xs : b.x));   // 既に動いた分（左右 x の絶対値）
      for (var j = 0; j < coins.length; j++) {
        var c = coins[j];
        if (c === b || c.ball || c.air || c.state !== 'live') continue;
        var dx = b.x - c.x, dy = b.y - c.y;
        var rr = CFG.BALL_MEDAL_R + radOf(c) - CFG.SLOP;
        var same = (b.z | 0) === (c.z | 0);
        var minD = same ? rr : rr * CFG.LAYER_MIN_K;
        var d2 = dx * dx + dy * dy;
        if (d2 >= minD * minD) continue;
        if (!same && edgeRideOver(b, c)) continue;
        var d = Math.sqrt(d2);
        if (d < 1e-6) { dx = 0; dy = -1e-4; d = 1e-4; }
        var nx = dx / d, ny = dy / d;
        var pen = minD - d;
        var dxb = nx * pen * shareX;                // 左右成分（大きく絞る）
        var dyb = ny * pen * shareY;                // 前進成分
        // 左右 x：専用の上限（前後より小さく）で頭打ち
        var roomX = capStepX - movedX;
        if (roomX < 0) roomX = 0;
        if (dxb > roomX) dxb = roomX; else if (dxb < -roomX) dxb = -roomX;
        movedX += Math.abs(dxb);
        // 前後 y：前進のみ、上限で頭打ち
        if (dyb > 0) {
          var room = capStep - moved;
          if (room < 0) room = 0;
          if (dyb > room) dyb = room;
          moved += dyb;
        } else {
          dyb = 0;                                  // 重いボールは手前のメダルに押し戻されない（後退しない）
        }
        b.x += dxb; b.y += dyb;
        c.x -= nx * pen * back;  c.y -= ny * pen * back;
        // 勢い（速度）も同じ配分で（相対速度の変化は従来の衝突と同じ 2*0.525）。
        var vn = (b.vx - c.vx) * nx + (b.vy - c.vy) * ny;
        if (vn < 0) {
          var imp = -1.05 * vn;
          b.vx += imp * nx * shareX;  b.vy += imp * ny * shareY;
          c.vx -= imp * nx * back;   c.vy -= imp * ny * back;
          // 速度も前後・左右で別々の上限で頭打ち
          if (b.vy > maxSpd) b.vy = maxSpd;
          else if (b.vy < 0) b.vy = 0;
          if (b.vx > maxVx) b.vx = maxVx;
          else if (b.vx < -maxVx) b.vx = -maxVx;
        }
      }
    }
  }

  // ボール同士の重なり解消：専用パス（1サブステップに最大 BALL_PAIR_ITERS 回反復）。
  //   ・最小中心距離 = 2 * BALL_PAIR_R + BALL_PAIR_GAP（0.2504）。SLOP・LAYER_MIN_K は使わない
  //     （z 層が違ってもボール同士は縮めない＝見た目 0.112×2 も物理 0.1232×2 も重ならない）。
  //   ・BALL_MAX_SPEED の頭打ちは掛けない（ボール同士は 1:1 の重さ。掛けると密集時に離れきれず重なったままになる）。
  //   ・1球が1サブステップで動ける合計は BALL_PAIR_MAX_STEP まで（濃い重なりも数フレームでなじませ、ワープさせない）。
  //   ・V字ガイドの中心へ x をクランプしたあとも重なるなら、手前のボールを y 方向へ逃がす（後退はさせない）。
  function ballGuideClampX(c) {
    if (c.y < CFG.BALL_GUIDE_V_END_Y) {
      var gx = ballGuideX(c.y) - CFG.BALL_R;
      if (gx < 0) gx = 0;
      if (c.x > gx) c.x = gx; else if (c.x < -gx) c.x = -gx;
    }
  }
  // ガイドの限界 x に当たっているか（＝これ以上横へは逃げられない）
  function ballAtGuideX(c) {
    if (c.y >= CFG.BALL_GUIDE_V_END_Y) return false;
    var gx = ballGuideX(c.y) - CFG.BALL_R;
    if (gx < 0) gx = 0;
    return Math.abs(c.x) >= gx - 1e-6;
  }
  function separateBallPairs(st) {
    var coins = st.coins;
    var balls = [];
    for (var i = 0; i < coins.length; i++) {
      var c = coins[i];
      if (c.ball && !c.air && c.state === 'live') balls.push(c);
    }
    var n = balls.length;
    if (n < 2) return;
    var need = 2 * CFG.BALL_PAIR_R + CFG.BALL_PAIR_GAP;
    var maxStep = CFG.BALL_PAIR_MAX_STEP;
    var sx = [], sy = [];
    for (i = 0; i < n; i++) { sx.push(balls[i].x); sy.push(balls[i].y); }
    for (var pass = 0; pass < CFG.BALL_PAIR_ITERS; pass++) {
      for (var a = 0; a < n; a++) {
        for (var b = a + 1; b < n; b++) {
          var A = balls[a], B = balls[b];
          var dx = B.x - A.x, dy = B.y - A.y;
          var d2 = dx * dx + dy * dy;
          if (d2 >= need * need) continue;
          var d = Math.sqrt(d2);
          if (d < 1e-6) { dx = 1e-4; dy = 0; d = 1e-4; }
          var nx = dx / d, ny = dy / d;
          var push = (need - d) * 0.5;
          // 1サブステップの移動予算（これ以上動かない。片方が予算切れなら、その分をもう片方へ寄せ替える）
          var ca = maxStep - Math.sqrt((A.x - sx[a]) * (A.x - sx[a]) + (A.y - sy[a]) * (A.y - sy[a]));
          var cb = maxStep - Math.sqrt((B.x - sx[b]) * (B.x - sx[b]) + (B.y - sy[b]) * (B.y - sy[b]));
          if (ca < 0) ca = 0;
          if (cb < 0) cb = 0;
          if (ca <= 0 && cb <= 0) continue;
          var pa, pb;
          if (ca <= 0) { pa = 0; pb = Math.min(push * 2, cb); }
          else if (cb <= 0) { pa = Math.min(push * 2, ca); pb = 0; }
          else { pa = Math.min(push, ca); pb = Math.min(push, cb); }
          A.x -= nx * pa; A.y -= ny * pa;
          B.x += nx * pb; B.y += ny * pb;
          ballGuideClampX(A); ballGuideClampX(B);
          // x がガイドで止められてまだ重なるなら、手前のボールを y 方向（前）へ逃がす（後退はさせない）
          dx = B.x - A.x; dy = B.y - A.y;
          d2 = dx * dx + dy * dy;
          if (d2 < need * need && (ballAtGuideX(A) || ballAtGuideX(B))) {
            var adx = Math.abs(dx);
            if (adx < need) {
              var needDy = Math.sqrt(need * need - adx * adx);
              var rem = needDy - Math.abs(dy);
              if (rem > 1e-9) {
                var front = (dy > 1e-9) ? B : (dy < -1e-9 ? A : ((B.y > A.y || (B.y === A.y && B.id > A.id)) ? B : A));
                // ガイドで横を絞られて重なる分は、移動予算と別に前方へ逃がす（上限 BALL_PAIR_FWD_MAX）
                front.y += Math.min(rem, CFG.BALL_PAIR_FWD_MAX);
                ballGuideClampX(front);
              }
            }
          }
        }
      }
    }
  }

  // タワーとボールの衝突（一方通行）：重なったボールだけをタワーの外へ押し出す。
  //   ・タワーの座標・速度には一切触れない（ボールでタワーは進まない・横へずれない。updateTowers のメダル衝突もボール除外のまま）。
  //   ・占有半径はタワーごとの t.footR（色ごとの見た目の幅：青0.088／赤0.108／金0.112）。
  //   ・めり込み解消は BALL_TOWER_MAX_STEP で頭打ち（ワープ防止）。
  //   ・タワーの後半面（ボールがタワー中心より奥）に当たったボールは、真後ろへ押し戻すだけだと
  //     メダルに押され続けて詰まるので、横（左右の逃げ口）へもずらしてタワーの横をすり抜けさせる。
  function towerFootOf(t) {
    return (typeof t.footR === 'number' && t.footR > 0) ? t.footR : towerFoot(t.color);
  }
  function resolveBallTowers(st) {
    var towers = st.towers;
    if (!towers || !towers.length) return;
    var coins = st.coins;
    var maxStep = CFG.BALL_TOWER_MAX_STEP;
    var slideMax = CFG.BALL_TOWER_SLIDE_MAX;
    for (var ti = 0; ti < towers.length; ti++) {
      var t = towers[ti];
      if (t.state !== 'stand') continue;
      var tr = towerFootOf(t) + CFG.BALL_R + CFG.BALL_TOWER_GAP;
      for (var ci = 0; ci < coins.length; ci++) {
        var b = coins[ci];
        if (!b.ball || b.air || b.state !== 'live') continue;
        var dx = b.x - t.x, dy = b.y - t.y;
        var d2 = dx * dx + dy * dy;
        if (d2 >= tr * tr) continue;
        var d = Math.sqrt(d2);
        if (d < 1e-6) { dx = (b.id & 1) ? 1e-4 : -1e-4; dy = -1e-4; d = Math.sqrt(dx * dx + dy * dy); }
        var nx = dx / d, ny = dy / d;
        var pen = tr - d;
        var push = pen > maxStep ? maxStep : pen;
        b.x += nx * push; b.y += ny * push;
        // 外向き（タワーへ向かう）速度成分を殺す
        var vn = b.vx * nx + b.vy * ny;
        if (vn < 0) { b.vx -= vn * nx; b.vy -= vn * ny; }
        // タワーの後半面なら、左右の逃げる側へ少しずつずらす（dx≈0 はボールidの偶奇で左右を決める）
        if (dy < 0) {
          var side = dx > 1e-9 ? 1 : (dx < -1e-9 ? -1 : ((b.id & 1) ? 1 : -1));
          var slide = pen * CFG.BALL_TOWER_SLIDE;
          if (slide > slideMax) slide = slideMax;
          b.x += side * slide;
        }
        ballGuideClampX(b);
      }
    }
  }

  function physics(st, dt, dLip, lipVel) {
    var R = CFG.R, D = CFG.D, lip = st.lip;
    var dropY = edgeDropY();                 // 手前エッジで落ちるライン（D + EDGE_OVERHANG。エッジ系の基準）
    var dropX = CFG.SIDE_X + CFG.OUT_OVERHANG; // 横穴（OUT）で落ちる左右のライン（SIDE_X より OUT_OVERHANG 外まで残る）
    var rideY = dropY - CFG.LEDGE_LEN - CFG.LEDGE_TIP_BACK;  // 乗り越え帯の奥端（上層が床の層の上を越えて進める限界。床の層に塞がれない位置）
    var tipY = dropY - CFG.EDGE_TIP_GAP;                     // 傾き始め（転がり加速）ライン：床の層の停止ラインと同じ位置。上層も縁ギリギリまで積もってから転がり始める
    var coins = st.coins;
    var i, c;

    // 1) 積分・落下・テーブル移動
    for (i = 0; i < coins.length; i++) {
      c = coins[i];
      if (c.glint > 0) c.glint = Math.max(0, c.glint - dt);

      // 第12弾: 金ボール払い出しレール（画面右上のサイドレールを転がり落ちて盤面右奥へ着地）
      if (c.state === 'rail') {
        var rl = c.rail;
        if (rl) {
          rl.k += dt / rl.dur;
          if (rl.k < 0) {
            var rp0 = railPoint(0);
            c.x = rp0.x; c.y = rp0.y; c.h = rp0.h;
          } else if (rl.k >= 1) {
            // 着地: そのままフィールドの物理ボールになる
            c.state = 'live';
            c.x = rl.x1; c.y = rl.y1;
            c.h = lowerSurface(rl.y1);
            c.z = 0;
            c.vx = 0; c.vy = 0.02;
            c.glint = 0.25;
            c.rail = null;
            st.events.push('land');
          } else {
            var tR = rl.k * (0.45 + 0.55 * rl.k);     // 転がり: だんだん加速
            var rp = railPoint(tR);
            c.x = rp.x + (rl.x1 - CFG.RAIL_END_X) * tR * tR;
            c.y = rp.y + (rl.y1 - CFG.RAIL_END_Y) * tR * tR;
            c.h = rp.h;
          }
        }
        continue;
      }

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
            // 落下開始時に乗っていた上層ぶんの高さ（fallHOff）をシュート面へなめらかに落とす（ガクッと飛ばさない）
            if (c.fallHOff > 0) {
              c.fallHOff *= Math.exp(-dt * 22);
              if (c.fallHOff < 0.0005) c.fallHOff = 0;
            }
            c.h = chuteHeight(c.y) + (c.fallHOff || 0);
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
        // ドデカメダル（big）も通常メダル・ボールと同じ重力（G=16、終端制限なし）で落ちる
        c.hv -= CFG.G * dt;
        c.h += c.hv * dt;
        // 空中の水平移動（払い出しメダルのサイド→奥の斜め飛行。airVx/airVy 未設定なら 0 で従来どおり）
        if (c.airVx) c.x += c.airVx * dt;
        if (c.airVy) c.y += c.airVy * dt;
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

      // エッジの上に乗った層（z>=1、うろこ状）だけが、帯の中で手前へ転がり落ちる。
      //   一定速度の自動滑落ではなく、加速度（転がり）で手前へ落ちる。
      //   床の層（z=0）はエッジプレートの裾で止まる（下のブロック）。
      //   2026-12-23: 着地した払い出しメダルも投入メダルと同じ衝突・物理（c.payout の特例を削除）。
      if ((c.z | 0) >= 1 && c.y > tipY) {
        c.vy += CFG.EDGE_TIP_ACC * dt;
      }
      if (c.ball) { c._ys = c.y; c._xs = c.x; }   // このサブステップの開始位置（前後・左右の上限の計測用）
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
      if (c.ball && CFG.BALL_ROLL > 0 && dLip > 0 && c.y < dropY) {
        c.y += CFG.BALL_ROLL * dLip;
      }
    }

    // 2) 衝突
    collide(st);
    // 2b) ボール（約3倍重い）とメダルの衝突：専用パス（1サブステップに1回。前進は BALL_MAX_SPEED 上限）
    resolveBalls(st, dt);
    // 2c) ボール同士の重なり解消＋ボールとタワー（一方通行：ボールだけが逃げる）
    //     タワー→ボール同士→タワーの順に当てて、フレーム末にどちらの重なりも残さない
    resolveBallTowers(st);
    separateBallPairs(st);
    resolveBallTowers(st);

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

      // ボールガイド：左右の OUT の内側のレール。奥はまっすぐ、中盤（BALL_GUIDE_V_START_Y）から
      //   手前エッジ（BALL_GUIDE_V_END_Y = D）にかけて中央（|x| = BALL_GUIDE_V_END_X）へ絞るV字の傾斜。
      //   ボールだけが内側の斜めの柵に沿って中央のシュート口へ案内される（メダルは対象外＝そのまま通過）
      if (c.ball && c.y < CFG.BALL_GUIDE_V_END_Y) {
        var gLine = ballGuideX(c.y);
        var gx = gLine - CFG.BALL_R;
        if (gx < 0) gx = 0;
        if (c.x > gx || c.x < -gx) {
          var gsgn = c.x > 0 ? 1 : -1;
          var gsl = ballGuideSlope(c.y);          // dgx/dy（直線部は 0、傾斜部は負）
          var gnx = gsgn, gny = -gsl;              // 外向き法線（右側 (1, -sl) / 左側 (-1, -sl)）
          var gnl = Math.sqrt(gnx * gnx + gny * gny);
          c.x = gsgn * gx;
          var gvn = c.vx * gnx + c.vy * gny;
          if (gvn > 0) {
            // 外向き速度を除いて柵に沿って滑らせる（斜めの傾斜では中央へ自然に案内される）
            var gimp = (1 + CFG.BALL_GUIDE_BOUNCE) * gvn / (gnl * gnl);
            c.vx -= gimp * gnx;
            c.vy -= gimp * gny;
          }
        }
      }

      // 先端のエッジ：床に接する層（z=0）のメダルは停止ライン lFoot（edgeDropY - FLOOR_EDGE_GAP）で止まり、
      // うろこ状にせり上がった層（z>=1）とボールだけがエッジを越えて WIN へ落ちる
      // （2026-12-23: 着地した払い出しメダルも投入メダルと同じ扱い＝z=0 は止まる）
      // 50枚チップ（big）だけは床の層でも止めず、手前の WIN へ抜ける（中央→手前の発射で着地後に
      // pend で転がり込み、空盤面でも単独で +50 が届くように）。
      if ((c.z | 0) === 0 && !c.ball && !c.big) {
        var lFoot = dropY - CFG.FLOOR_EDGE_GAP;   // 床の層が止まるライン（銀縁キワキワ：中心が edgeDropY のすぐ奥まで来る）
        if (c.y > lFoot) {
          c.y = lFoot;
          if (c.vy > 0) c.vy = 0;
        }
      }

      // 横穴（OUT）：開いている区間（shutterEndY 〜 OUT_END_Y）だけ落下する。
      //   シャッターで塞がれた区間・OUT_START_Y より奥・OUT_END_Y より手前は
      //   内側の壁（x = ±SIDE_X）で受け止める
      var inOpenOut = c.y > shutterEndY(st.shutter) && c.y < CFG.OUT_END_Y;
      if (c.y > dropY) {
        c.state = 'fall';
        c.fallT = 0;
        if (c.vy < 0.12) c.vy = 0.12;
        // 落下開始の高さ：エッジプレート上の実際の高さ（上層に乗っていれば z*STACK_H ぶん高い）を引き継ぐ。
        //   2026-12-26: 旧実装はここで c.h = 0 にリセットしていて、落下した瞬間に真下へガクッと飛んでいた。
        //   最低でもエッジ先端の表面高さ（= LEDGE_H、シュート入口の高さ）から落ち始める。
        var edgeSurfH = lowerSurface(dropY);
        var startH = (typeof c.h === 'number' && isFinite(c.h)) ? c.h : edgeSurfH;
        if (startH < edgeSurfH) startH = edgeSurfH;
        c.fallHOff = Math.max(0, startH - chuteHeight(dropY));   // 上層ぶんの高さ（シュートに乗ったらなめらかに降ろす）
        c.h = startH;
        c.hv = -0.05;
        c.chute = Math.abs(c.x) <= CFG.CHUCK_W;   // 落ち口中央のシュート口（|x|<=CHUCK_W）から入る
        if (c.ball) {
          // ボールが WIN へ落下 → 払い出しキューへ（青 +50 / 赤 +200 / 金 +500）。メダル扱いではない
          c.kind = 'ballwin';
          c.chuck = true;
          collectBall(st, c.red, c.gold);
        } else {
          c.kind = 'win';
          var winVal = c.val || 1;  // 通常メダル +1 / ドデカメダル +50
          st.held += winVal;
          st.totalWin += winVal;
          st.mfOut += winVal;       // MF: 累計OUT（P/O計算）
          st.winFlash = 0.35;
          st.events.push('win');
        }
      } else if (inOpenOut && Math.abs(c.x) > dropX) {
        // 左右の横穴（開いている区間）→ OUT（持ちメダルには入らない）
        c.state = 'fall';
        c.fallT = 0;
        c.vx = (c.x > 0 ? 1 : -1) * (0.35 + Math.abs(c.vx) * 0.3);
        c.vy = Math.min(c.vy, 0.1);
        c.hv = -0.02;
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
        } else if (c.y > rideY) {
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
  // コインタワー
  //   ボールが手前 WIN へ落ちると towerQueue に積まれ、上段（プッシャー）が
  //   奥に引っ込んだタイミングで、引っ込み位置のすぐ手前に1本ずつ立ち上がる。
  //   タワーは上段とメダルに押されて手前へ進み、エッジのキワキワ直前（TOWER_FALL_Y = 2.11）まで
  //   垂直に立ったまま粘り、そこまで来てから手前へ倒れて崩れる。
  //   崩壊した瞬間に価値ぶん（青 +50 / 赤 +200 / 金 +500）をそのまま持ちメダルへ直加算する
  //   （held / totalWin / mfOut へ加算。payoutLeft には積まない＝二重計上なし）。
  //   BIG_MEDAL_ENABLED=false の現在はドデカメダル（50枚チップ）を出さない。
  // ------------------------------------------------------------
  function towerRows(color) {
    return CFG.TOWER_STACK_ROWS;
  }

  // 第16弾: タワーの衝突半径（通常は CFG.TOWER_R。GOALタワーは個別の rad を持つ）
  function towerRadOf(t) {
    return (t && typeof t.rad === 'number' && t.rad > 0) ? t.rad : CFG.TOWER_R;
  }

  // 第16弾: GOALボーナス専用の実タワーを盤面に1本立てる（TOWER_ENABLED=false のまま使える特別API）
  //   color: 'blue' | 'red' | 'rainbow'（'gold' も rainbow=gold 扱い） / value: 100 | 500 | 7777
  //   ・towers[] にそのまま入る本物のタワー。押し出し・崩れ・倒壊時の加算（value を held/totalWin/mfOut へ）は既存処理をそのまま使う。
  //   ・大きいタワーなので footR / rad も大きく、レーン内（|x| <= TOWER_LANE_HALF - rad）に収まる。
  function spawnGoalTower(st, color, value) {
    var col = (color === 'red') ? 'red' : ((color === 'gold' || color === 'rainbow') ? 'gold' : 'blue');
    var sp = col === 'red' ? CFG.GOAL_TOWER_RED : (col === 'gold' ? CFG.GOAL_TOWER_GOLD : CFG.GOAL_TOWER_BLUE);
    var val = Math.max(0, Math.round(num(value, CFG.GOAL_TOWER_VAL[col])));
    var rad = sp.rad;
    var xLim = Math.max(0, CFG.TOWER_LANE_HALF - rad);
    var x = 0;
    // 既に立っているタワーがあれば同じ x（中央レーン）に並べる
    for (var ti = 0; ti < st.towers.length; ti++) {
      if (st.towers[ti].state === 'stand') { x = st.towers[ti].x; break; }
    }
    if (x > xLim) x = xLim; else if (x < -xLim) x = -xLim;
    var y = st.lip + rad + 0.012;
    var t = {
      id: st.towerId++, x: x, y: y, color: col, value: val,
      footR: sp.footR, rad: rad, goal: true, rainbow: (color === 'rainbow'),
      rows: sp.rows, per: sp.per, tiers: sp.tiers, ring: sp.ring, scale: sp.scale, stepK: sp.stepK,
      state: 'stand', fallT: 0, tilt: st.rng() < 0.5 ? -1 : 1, glint: 0.4
    };
    st.towers.push(t);
    st.events.push('towerSpawn');
    st.events.push('goalTowerSpawn');
    return t;
  }

  function spawnTower(st, q) {
    var xLim = Math.max(0, Math.min(CFG.TOWER_SPAWN_X, CFG.TOWER_LANE_HALF - CFG.TOWER_R));
    // 中央レーンで奥→手前へ真っ直ぐの縦列になるよう、先に立っているタワーがあれば同じ x に立てる（無ければ中央 x=0）
    var x = 0;
    for (var ti = 0; ti < st.towers.length; ti++) {
      if (st.towers[ti].state === 'stand') { x = st.towers[ti].x; break; }
    }
    if (x > xLim) x = xLim; else if (x < -xLim) x = -xLim;
    var y = st.lip + CFG.TOWER_R + 0.012;
    st.towers.push({
      id: st.towerId++, x: x, y: y, color: q.color, value: q.value,
      footR: towerFoot(q.color),   // 見た目の占有半径（ボール・タワー同士の衝突に使う）
      state: 'stand', fallT: 0, tilt: st.rng() < 0.5 ? -1 : 1, glint: 0.4
    });
    st.towerSpawnCd = CFG.TOWER_SPAWN_CD;
    st.events.push('towerSpawn');
  }

  function collapseTower(st, t) {
    // 第16弾: GOALタワーは BALL_PAYOUT_ENABLED=false でも倒壊の瞬間に value を直加算する
    if (!CFG.BALL_PAYOUT_ENABLED && !t.goal) {   // 第9弾: 直加算OFFなら崩壊しても加算しない
      st.jpcFlash = Math.max(st.jpcFlash, 0.8);
      st.winFlash = Math.max(st.winFlash, t.color === 'gold' ? 1.0 : (t.color === 'red' ? 0.9 : 0.5));
      st.events.push(t.color === 'gold' ? 'towerBreakGold' : (t.color === 'red' ? 'towerBreakRed' : 'towerBreakBlue'));
      return;
    }
    var v = t.value || CFG.BALL_PAY_BLUE;
    // 落下した瞬間に価値ぶんをそのまま持ちメダルへ直加算する（青 +50 / 赤 +200 / 金 +500）
    //   payoutLeft には積まない（払い出しメダルを待たず即加算。二重計上なし）
    //   ※ BIG_MEDAL_ENABLED=true に戻した場合のみ、先にドデカメダル（価値50）を bigCount 枚だけ出し、
    //     残り（rest）を直加算する
    var bigCount = CFG.BIG_MEDAL_ENABLED ? (v >= 500 ? 5 : (v >= 200 ? 2 : 1)) : 0;
    var rest = v - bigCount * CFG.BIG_MEDAL_VAL;
    for (var i = 0; i < bigCount; i++) spawnPayoutCoin(st, true);
    if (rest > 0) {
      st.held += rest;
      st.totalWin += rest;
      st.mfOut += rest;         // MF: 累計OUT（P/O計算）
    }
    st.jpcFlash = Math.max(st.jpcFlash, 0.8);
    st.winFlash = Math.max(st.winFlash, t.color === 'gold' ? 1.0 : (t.color === 'red' ? 0.9 : 0.5));
    st.events.push(t.color === 'gold' ? 'towerBreakGold' : (t.color === 'red' ? 'towerBreakRed' : 'towerBreakBlue'));
  }

  function updateTowers(st, dt, dLip) {
    var i, j, c, t;
    if (st.towerSpawnCd > 0) st.towerSpawnCd = Math.max(0, st.towerSpawnCd - dt);

    // 1) 出現：キューがあり、上段が奥へ戻ってきて引っ込み位置付近にあり、スポーン帯が空いているとき
    if (st.towerQueue.length > 0 && st.towerSpawnCd <= 0 &&
        st.lip <= CFG.EDGE_BASE + CFG.TOWER_SPAWN_LIP_TOL && dLip <= 0) {
      var spawnY = st.lip + CFG.TOWER_R + 0.012;
      var qc = st.towerQueue[0].color;
      var clear = true;
      for (i = 0; i < st.towers.length; i++) {
        t = st.towers[i];
        // 色ごとの実際の占有半径＋余白より手前に前のタワーがいる間は立てない
        if (t.state === 'stand' && t.y < spawnY + towerFoot(qc) + towerFoot(t.color) + CFG.TOWER_SPACING_GAP) { clear = false; break; }
      }
      if (clear) spawnTower(st, st.towerQueue.shift());
    }

    // 2) 上段に押される・倒壊判定
    for (i = st.towers.length - 1; i >= 0; i--) {
      t = st.towers[i];
      if (t.state === 'fall') {
        t.fallT += dt;
        if (t.fallT > CFG.TOWER_FALL_TIME) st.towers.splice(i, 1);
        continue;
      }
      // 見えない壁：タワーは中央レーン内に閉じ込める（見た目上は線を描かない）
      var laneXLim = Math.max(0, CFG.TOWER_LANE_HALF - towerRadOf(t));
      if (t.x > laneXLim) t.x = laneXLim;
      else if (t.x < -laneXLim) t.x = -laneXLim;
      // 上段（プッシャー前縁）に押される：前進分だけ一緒に進み、戻っても付いてこない
      var minY = st.lip + towerRadOf(t);
      if (t.y < minY) t.y = minY;
      if (t.y > CFG.TOWER_FALL_Y) t.y = CFG.TOWER_FALL_Y;
      if (t.y >= CFG.TOWER_FALL_Y) {
        t.state = 'fall'; t.fallT = 0;
        collapseTower(st, t);
      }
    }

    // 2b) タワー同士の重なり防止：手前のタワーを押し出す（奥→手前の縦列、重なり防止。
    //     タワー同士の押し出しは TOWER_SEP_SPEED を上限にし、メダル押しの上限には縛られず素直に押し出す。
    separateTowers(st, dt, CFG.TOWER_SEP_SPEED * dt * 0.5);

    // 3) メダルとの当たり（タワーは重い障害物）
    //    ・後ろのメダルが押しても、タワーは侵入深さ pen のごく一部（TOWER_PUSH_COEF）だけ前へ動く。
    //      残りの押し戻しはメダル側へ流し（法線方向＝後ろ・横へ逃がす）、斜めに触れただけでは
    //      ほとんど動かない。1フレームの前進量にも上限（TOWER_MAX_SPEED × dt）を設け、
    //      旧実装の「c.y + minD へスナップ」による連鎖ワープ・爆速前進を防ぐ。
    //    ・前・横のメダルはタワーに押しのけられて前または左右へ逃げる（タワーは下がらない）。
    //    ・上段（st.lip）に直接押されるときだけ確実に前進する（2) の処理）。
    if (st.towers.length === 0) return;
    var coins = st.coins;
    var maxStep = CFG.TOWER_MAX_SPEED * dt;
    var k, dx, dy, d2, dist, minD, nx, ny, pen, share, back;
    for (i = 0; i < st.towers.length; i++) {
      t = st.towers[i];
      if (t.state !== 'stand') continue;
      var radT = towerRadOf(t);
      var laneXLim2 = Math.max(0, CFG.TOWER_LANE_HALF - radT);
      var moved = 0;
      // 第12弾: 前後バランス — 真ん中より手前は約1.2倍重め、奥は軽く進みやすい
      var tMidY = (edgeDropY() + pushMaxY()) * 0.5;
      var tK = (t.y > tMidY) ? (1 / CFG.TOWER_FRONT_HEAVY) : CFG.TOWER_BACK_LIGHT;
      var towerStep = maxStep * tK;
      // 3a) 後ろのメダル：タワーを少しだけ前へ進め、残りはメダルを押し戻す
      for (j = 0; j < coins.length; j++) {
        c = coins[j];
        if (c.air || c.state !== 'live' || c.ball) continue;
        if (c.y >= t.y) continue;
        dx = c.x - t.x; dy = c.y - t.y;
        minD = radT + radOf(c) - CFG.SLOP;
        d2 = dx * dx + dy * dy;
        if (d2 >= minD * minD) continue;
        dist = Math.sqrt(d2);
        if (dist < 1e-6) { dx = 1e-4; dy = -1e-4; dist = Math.sqrt(dx * dx + dy * dy); }
        nx = dx / dist; ny = dy / dist;
        pen = minD - dist;
        share = Math.min(pen * CFG.TOWER_PUSH_COEF * tK, Math.max(0, towerStep - moved));
        if (share > 0) { t.y -= ny * share; moved += share; }   // ny<0（後ろ）なので -ny*share は +y（前進）
        back = pen - share;
        c.x += nx * back * CFG.TOWER_LAT_SHARE; c.y += ny * back;   // 第12弾: 左右の押し割合を絞る
      }
      if (t.y > CFG.TOWER_FALL_Y) t.y = CFG.TOWER_FALL_Y;
      // 3b) 前・横のメダル：タワーは動かさず、メダルを法線方向（前または左右）へ押しのける
      for (k = 0; k < coins.length; k++) {
        c = coins[k];
        if (c.air || c.state !== 'live' || c.ball) continue;
        if (c.y < t.y) continue;
        dx = c.x - t.x; dy = c.y - t.y;
        minD = radT + radOf(c) - CFG.SLOP;
        d2 = dx * dx + dy * dy;
        if (d2 >= minD * minD) continue;
        dist = Math.sqrt(d2);
        if (dist < 1e-6) { dx = 0; dy = 1e-4; dist = 1e-4; }
        nx = dx / dist; ny = dy / dist;
        pen = minD - dist;
        c.x += nx * pen * CFG.TOWER_LAT_SHARE; c.y += ny * pen;   // 第12弾: 左右の押し割合を絞る
        if (ny > 0 && c.vy < 0) c.vy = 0;
      }
      // 見えない壁（横からのメダル衝突でもタワーはレーンから出ない）
      if (t.x > laneXLim2) t.x = laneXLim2;
      else if (t.x < -laneXLim2) t.x = -laneXLim2;
      if (t.y >= CFG.TOWER_FALL_Y) {
        t.state = 'fall'; t.fallT = 0;
        collapseTower(st, t);
      }
    }
    // メダルに押されたあとも重ならず手前に並べる
    separateTowers(st, dt, CFG.TOWER_SEP_SPEED * dt * 0.5);
    // タワーが動いた後にめり込んだボールだけを外へ押し出す（一方通行：タワーは動かさない）
    resolveBallTowers(st);
  }

  // 立ちタワー同士が重ならないよう、手前のタワーを押し出す。
  //   ・間隔は色ごとの実際の占有半径（towerFoot：青1本／赤2×2／金6本×2段）の和＋余白
  //   ・押し出しは 1フレームあたり TOWER_SEP_SPEED*dt まで（タワー同士の押し出しをメインの進行源にし、メダル押しの上限には縛らない）
  function separateTowers(st, dt, capOverride) {
    if (st.towers.length < 2) return;
    var stand = [];
    for (var i = 0; i < st.towers.length; i++) if (st.towers[i].state === 'stand') stand.push(st.towers[i]);
    stand.sort(function (a, b) { return a.y - b.y; });
    var cap = capOverride > 0 ? capOverride : CFG.TOWER_SEP_SPEED * (dt > 0 ? dt : 1 / 60);
    for (i = 1; i < stand.length; i++) {
      var needY = stand[i - 1].y + towerFootOf(stand[i - 1]) + towerFootOf(stand[i]) + CFG.TOWER_SPACING_GAP;
      if (stand[i].y < needY) {
        var gap = needY - stand[i].y;
        var tMidS = (edgeDropY() + pushMaxY()) * 0.5;
        var kS = (stand[i].y > tMidS) ? (1 / CFG.TOWER_FRONT_HEAVY) : CFG.TOWER_BACK_LIGHT;
        stand[i].y += Math.min(gap, cap * kS);
      }
      if (stand[i].y >= CFG.TOWER_FALL_Y) {
        stand[i].state = 'fall'; stand[i].fallT = 0;
        collapseTower(st, stand[i]);
      }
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
    //   ・st.jpBigLeft > 0: 777 の JP 配当の 50枚チップ（ドデカメダル・価値50）を間隔を空けて先に払い出す
    //   ・st.payoutLeft > 0: 通常メダルを1枚ずつ（BIG_MEDAL_ENABLED=false の間は通常役でも 1枚のまま）
    if (st.jpBigLeft > 0 || st.payoutLeft > 0) {
      st.payoutTimer -= dt;
      var guard = 0;
      while ((st.jpBigLeft > 0 || st.payoutLeft > 0) && st.payoutTimer <= 0 && guard++ < 8) {
        if (st.jpBigLeft > 0) {
          spawnPayoutCoin(st, true);
          st.jpBigLeft -= 1;
          st.payoutTimer += st.payoutInterval * CFG.BIG_MEDAL_INTERVAL_MULT;
        } else {
          // 50枚チップ（ドデカメダル）は BIG_MEDAL_ENABLED=false で廃止中。
          // 有効時は払い出し残りが BIG_MEDAL_THRESHOLD(550) 以上なら通常メダル1枚の代わりに
          // ドデカメダル1枚（価値 50）を出して 50 減らす（549 以下は通常メダル1枚ずつ）。
          // 無効時は 550 枚以上でも通常メダル1枚ずつ払い出す。
          var bigPayout = CFG.BIG_MEDAL_ENABLED && st.payoutLeft >= CFG.BIG_MEDAL_THRESHOLD;
          spawnPayoutCoin(st, bigPayout);
          st.payoutLeft -= bigPayout ? CFG.BIG_MEDAL_VAL : 1;
          st.payoutTimer += st.payoutInterval * (bigPayout ? CFG.BIG_MEDAL_INTERVAL_MULT : 1);
        }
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

    // AUTO 投入（テーブルの幅いっぱいにランダム・既定50枚/秒＝AUTO_INTERVAL 0.02秒、メニューで1〜100枚/秒）
    //   100枚/秒（0.01秒間隔）は 60fps では 1フレームに最大2枚必要になるため、
    //   タイマーの残りを while で消化して複数枚/フレームを出せるようにする（安全上限 32枚/フレーム）。
    if (st.auto) {
      st.autoTimer -= dt;
      var autoGuard = 0;
      while (st.autoTimer <= 0 && autoGuard++ < 32) {
        insertCoin(st, (st.rng() * 2 - 1) * CFG.AUTO_AIM_X);
        st.autoTimer += CFG.AUTO_INTERVAL;
      }
      if (st.autoTimer < 0) st.autoTimer = CFG.AUTO_INTERVAL;
    }

    // 物理（2分割で安定させる）
    var sub = 2, h = dt / sub, s;
    for (s = 0; s < sub; s++) physics(st, h, dLip / sub, lipVel);

    // コインタワー（出現・押し出し・倒壊）
    updateTowers(st, dt, dLip);

    // フラッシュの減衰
    st.chuckFlash = Math.max(0, st.chuckFlash - dt);
    st.winFlash = Math.max(0, st.winFlash - dt);
    st.jpcFlash = Math.max(0, st.jpcFlash - dt);
  }

  root.MedalPusherEngine = {
    CFG: CFG,
    FACES: FACES,
    MF: MF,
    pushMaxY: pushMaxY,
    edgeDropY: edgeDropY,
    outDropX: outDropX,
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
    mfIsRecovery: mfIsRecovery,
    mfIsDeepRecovery: mfIsDeepRecovery,
    mfBallCap: mfBallCap,
    modeChusen: modeChusen,
    collectBall: collectBall,
    spawnFieldBall: spawnFieldBall,
    grantWin: grantWin,
    fieldPayoutSplit: fieldPayoutSplit,
    enqueueFieldPayout: enqueueFieldPayout,
    takeSevenPool: takeSevenPool,
    takeJackpotPool: takeJackpotPool,
    railPoint: railPoint,
    enterFever: enterFever,
    enterSuperFever: enterSuperFever,
    pickBallColor: pickBallColor,
    pickBallRed: pickBallRed,
    BALL_FACES: BALL_FACES,
    fieldBallCount: fieldBallCount,
    ballStockCount: ballStockCount,
    towerRows: towerRows,
    towerRadOf: towerRadOf,
    spawnGoalTower: spawnGoalTower,
    collapseTower: collapseTower,
    updateTowers: updateTowers,
    towerFoot: towerFoot,
    ballGuideX: ballGuideX,
    ballGuideSlope: ballGuideSlope,
    radOf: radOf
  };

})(typeof window !== 'undefined' ? window : globalThis);
