# 公開API

Code snippets illustrate public contracts and may omit fields from complete declarations.

## 0.1 依存する共有契約

本 package は `mc-kernel` の canonical `ItemStack`、`ItemSlot`、時間 brand、座標 brand、設定・統計の
値モデルを直接利用する。inventory、crafting、drop、save の境界で空 slot は `undefined`、stack は
解決済み `components` を含む `item` / `count` / `components` の形だけを受け渡し、`count: 0` や
未解決 patch の互換 shape は公開しない。`mc-physics` は frame delta の clamp と物理計算、
`mc-save` は envelope/codec の共通基盤を所有する。

`DeltaTimeSecs` と `FixedDurationSecs`、`SimulationTick` と plain `number`、`BlockAxis` と
`ChunkAxis` は相互変換せず、それぞれの公開 API の境界で constructor または validator を通す。
`Dimension` は `mc-kernel` が所有し、player、crop、vehicle、save coordinator の公開境界で
同じ型を使う。`mc-worldgen` は `Chunk`、`ChunkStore`、live block state の所有者である。
`WorldCommitCoordinator` は C4 の world revision と owner state を管理し、C7 の block write を
`ChunkStore` の copy-on-write transaction と同じ commit に束ねる。

## 0.2 Fixed-step API declarations

The fixed-step API appears in these published declaration files:

| declaration | 公開契約の変更 |
| --- | --- |
| `application/game-loop.d.ts` | 固定 tick、substep 2回、pause/resume、`SimulationTick`、補間、overload、typed `TimeOverflow` APIを追加 |
| `domain/fixed-step.d.ts` | 新規。`FixedStepAccumulator` / `FixedStepAdvance` と `advanceFixedStep` 等を公開 |
| `domain/frame-timing.d.ts` | 削除。旧 forwarder は公開しない |
| `index.d.ts` | fixed-step APIを追加し、root の frame-timing 名は kernel から再輸出 |

Import spelling changes in these declarations reflect type ownership; they do not add runtime exports.

### 0.2.1 canonical ItemStack と inventory

`ItemStack` は `mc-kernel` の解決済み型であり、`components` を必ず持つ。mc-sim の inventory、
crafting、drop、save の境界で stack を生成・比較・分割するときは、kernel の `itemStack`、
`itemStackWithCount`、`itemStackEqualsIgnoringCount`、`itemStacksCanMerge` を使う。
`addItemStack(inventory, stack)` は stack の components を維持して空き slot と既存 stack に追加し、
入らなかった数量を `AddOutcome.leftover` に返す。`addItem(item, count)` は components を持たない
通常の item 追加のための convenience API である。

旧 `{ item, count }` を `itemStack` で後付け canonical 化する repair 経路は公開契約に含まれない。
player / container / equipment snapshot の untrusted input は decoder / validator 境界で canonical
shape を検証し、旧 shape は Invalid 系の結果として拒否する。

## 0. Service composition

Application services expose `Context.Service` tags and their Layers. Most services use a named class with a fixed API type. `EntityManager` exports the generic `entityManagerTag<S>` and `EntityManagerLayer<S>` because the host owns its behavior payload type; both use the same stable service key.

### エンダー・シュルカー・統計の接続

host はプレイヤーごとに `enderStorageOwnerRegistration` を登録し、
`encodeEnderStorage` / `decodeEnderStorage` で内容を保存・復元する。
`ContainerStorageService` の `enderSnapshot` と `transferEnderItem` はプレイヤー別の内容を扱う。
`planBreakShulkerAt` / `planPlaceShulkerAt` はブロックの破壊・設置と同じ commit に合成できる。
シュルカーの item 変換には `shulkerItemFromContainer` / `shulkerSlotsFromItem` を使う。

host は同じ `StatisticsService` を `statisticsTickStage`、`statisticsEventPublisher`、
`makeStatisticsTrackedVitalsService` と `statisticsSaveRegistration` に渡す。
それぞれ tick、採掘イベント、死亡遷移と保存を接続する。

## 1. カメラ姿勢 — 最重要

### 1.1 公開するもの

```typescript
// domain/camera-pose.ts
type PlayerPose = {
  readonly feetPosition: Position   // 足元原点。命名で座標規約を運ぶ
  readonly yawRadians: number
  readonly pitchRadians: number
}

const PITCH_MAX_RADIANS: number     // pi/2 - 0.01
const EYE_LEVEL_OFFSET = 1.62
const clampPitch: (pitchRadians: number) => number
const applyLook: (pose: PlayerPose, deltaYaw: number, deltaPitch: number) => PlayerPose
const cameraPoseOf: (pose: PlayerPose, capturedAtSecs: MonotonicTimeSecs) => CameraPoseSnapshot
const forwardVector: (snapshot: CameraPoseSnapshot) => Position
const snapshotAgeSecs: (snapshot: CameraPoseSnapshot, now: MonotonicTimeSecs) => number

// application/player-service.ts
type PlayerServiceApi = {
  readonly pose: Effect.Effect<PlayerPose>
  readonly dimension: Effect.Effect<Dimension>
  readonly look: (deltaYaw: number, deltaPitch: number) => Effect.Effect<PlayerPose>
  readonly moveTo: (feetPosition: Position) => Effect.Effect<void>
  readonly setDimension: (dimension: Dimension) => Effect.Effect<void>
  readonly cameraPose: Effect.Effect<CameraPoseSnapshot, never, ClockPort>   // 唯一の発行口
  readonly restore: (pose: PlayerPose, dimension: Dimension) => Effect.Effect<void>
  readonly reset: Effect.Effect<void>
}
```

### 1.2 参照実装との照合

| 事項 | 参照実装 | 新実装 |
| --- | --- | --- |
| 姿勢の保持 | `packages/entity/application/camera-state.ts`（THREE import 無し。yaw/pitch のみ） | 同じ場所に置く。ただし位置も含める |
| pitch クランプ | `packages/entity/domain/camera-state.ts:12-13` `PITCH_LIMIT = Math.PI / 2 - 0.01` | `PITCH_MAX_RADIANS` として同値を維持 |
| THREE への適用 | `packages/app/application/frame/stages/camera-stage.ts:63-67` `camera.rotation.set(pitch, yaw, 0, 'YXZ')` | mc-render 側。mc-sim は関与しない |
| 視線ベクトル | `camera.getWorldDirection(...)` を 13 箇所が呼ぶ | `forwardVector(snapshot)` で mc-sim 側が答える |
| 目線高さ | `packages/app/.../camera-stage.ts` で描画側が加算 | **mc-sim が加算**（`cameraPoseOf`）。二重実装を作らない |

**`forwardVector` を用意した理由**は、下流に `camera.getWorldDirection()` を呼ぶ動機を残さないため。
参照実装ではこれが 13 箇所に散り、うち `attack-targeting.ts:18,24` /
`interaction-bow-handler.ts:105` / `interaction-melee-handler.ts:142,213` /
`interaction-right-click-handler.ts:73` / `entity-update-stage.ts:182,189` はすべて
**シミュレーション側のロジック**だった。

### 1.3 mc-render に要求すること（契約）

- `CameraPoseSnapshot` を**読むだけ**。書き戻す API は存在しない。
- 攻撃スイングのバンプのような演出は、ミラーした姿勢の**上に**適用し、mc-sim には戻さない。
  参照実装はこれを `packages/app/application/frame/stages/render-stage.ts:41-48,98-100` で
  生カメラを `translateX` / `rotateZ` して `Effect.ensuring` で戻す形にしており、その窓の間
  `.position` と `matrixWorld` が食い違った（`packages/app/application/main/qa-api-visual.ts:17-19`
  が「`.position` は stale になりうる」と警告している）。

## 2. TimeService

```typescript
type TimeServiceApi = {
  readonly advance: (elapsedTicks: NonNegativeTickCount) => Effect.Effect<void, Brand.BrandError>
  readonly advanceCandidate: (elapsedTicks: NonNegativeTickCount) => Effect.Effect<TimeState, Brand.BrandError>
  readonly timeOfDay: Effect.Effect<number>          // [0, 1)。0 = 真夜中。§2-0
  readonly dayLengthSecs: Effect.Effect<FixedDurationSecs>
  readonly moonPhase: Effect.Effect<number>          // 0..7
  readonly isNight: Effect.Effect<boolean>
  readonly setDayLength: (seconds: number) => Effect.Effect<void>
  readonly setTimeOfDay: (fraction: number) => Effect.Effect<void>
  readonly configureDay: (dayLengthSeconds: number, timeOfDayFraction: number) => Effect.Effect<void>
                                                     // ワールド**ブートストラップ**専用。§2-1
  readonly snapshot: Effect.Effect<TimeState>
  readonly restore: (state: TimeState) => Effect.Effect<void>   // ワールド**ロード**。§2-1
}
```

`advance` adds elapsed SM1 simulation ticks at 20 ticks per second. It does not use frame delta time. A fresh world starts with a 1,200-second day at time fraction 0.30, about nine minutes before the night boundary at 0.75.

`domain/time-of-day.ts` 側に純粋な補助が 2 つある。

```typescript
const isValidTimeState: (state: TimeState) => boolean      // 復元前に呼ぶ側の問い合わせ口
const normaliseTimeState: (state: TimeState) => TimeState  // restore が内部で適用する修復
```

### 2-1. `configureDay` はブートストラップ、`restore` はロード

**両方をワールドロードが呼ぶものだと書いていた。後半は誤りだった（SIM-8）。**

`setTimeOfDay` は `ticks = fraction * dayLengthTicks` を書くので、状態を**day 0 に移す**。
ブートストラップはそれでよい。ロードは違う: 4 日目の夜にセーブしたワールドを
`configureDay(同じ引数)` で読み直すと、時刻は合っているのに**月齢が 0 に戻る**。
絶対 tick カウンタを保持している理由がまさに `moonPhase` なので（§2-0）、
これは「保持している意味を、保持しているコードが捨てる」形になる。

ロードは `restore(snapshot)` である。こちらは tick カウンタをそのまま戻す。

### 2-2. `restore` は壊れた `TimeState` を**修復**する（失敗しない）

セーブはバージョン境界を跨いで届く。`dayLengthTicks: 0` は分母なので、
全読み取りが `NaN` になり、そして **`isNight` は `false` を返した** ——
`NaN < 0.25` も `NaN > 0.75` も false だからである。エラーでも `NaN` でもなく、
呼び出し側がそのまま使う**ブール値**として恒久的な昼が返っていた（SIM-1）。
`setTimeOfDay` でも回復できない（`0.5 × 0 = 0`）。

`restore` は `normaliseTimeState` を通す。`setDayLength` と**同じ** [120, 1200] クランプを当て、
**大きさを持たない値**（`NaN` / `null` / `undefined` / 非数）は `DEFAULT_DAY_LENGTH_SECS` に落とす。
`±Infinity` は向きを持つので、指している側の境界にクランプする。
有効な `ticks` は**触らない**（日番号だから）。

- **エラーチャネルは足さない。** 修復可能なフィールド 1 つでワールドロードを失敗させると、
  直せるセーブが開けないセーブになる。知りたい呼び出し側は先に `isValidTimeState` を呼ぶ。
- **修復は `isNight` ではなく境界に置いた。** 理由は §2-0 のとおり、
  mx-gameplay がこの述語を文字単位で再掲しているためである。
- **型が `number` でも足りない。** これはバージョン境界を越えて届く値であり、
  欠落フィールドは `undefined`、`JSON.stringify(NaN)` は `null` を書く。どちらも `number` を名乗る。
  `Number.isNaN(null)` は `false` で `null / 60` は `0` なので、素朴な NaN 判定だけだと
  **最小値 120 s にクランプされて、意図的な値に見えてしまう**。判定は算術より前に置く。
- **`makeTimeService(initial)` / `TimeServiceLayer(initial)` も同じ修復を通す。**
  ロード済みワールドを層の構築時に渡すのは自然な使い方であり、`restore` だけを守ると
  同じ欠陥が別の入口で残る。

### 2-3. 個別 setter も全域である

`restore` は唯一の境界ではない。`clampDayLengthSecs` / `clampFraction` は
`Math.max` / `Math.min` の連鎖で、**`NaN` を伝播する**。したがって

```typescript
setDayLength(Number(''))   // 設定欄を空にした
```

は健全なワールドに `dayLengthTicks: NaN` を書き込み、そこから先は恒久的な昼になっていた。
`time-service.ts` は `setDayLength` 単独呼びを「**セッション中の設定変更**」の口として文書化しており、
まさにその経路である。しかも汚染はセーブを跨ぐ: `null` として保存され、120 s の日として復元され、
`restore` が守るはずだった**月齢がずれる**。

現在は clamp 自体が全域である。大きさを持たない日長は `DEFAULT_DAY_LENGTH_SECS`、
大きさを持たない fraction は `0`（真夜中 —— レンジ下限の入力が既に落ちる場所）になる。

### 2-0. `timeOfDay` の規約 — **0 は真夜中である**

`timeOfDay` は 1 日の中の位置を `[0, 1)` の分数で返す。**その原点は真夜中である。**

| 値 | 意味 |
| --- | --- |
| `0.0` | **真夜中**（`1.0` と同じ瞬間。だから `MAX_TIME_FRACTION = 0.9999` でクランプする） |
| `0.25` | 夜明け（`DAWN`） |
| `0.5` | 正午（`NOON`） |
| `0.75` | 日没（`DUSK`） |

したがって**夜は 0/1 境界を中心とする半日**であり、`isNight` はそのまま
`fraction < 0.25 || fraction > 0.75` である（`domain/time-of-day.ts:257-260`）。

これは参照実装の規約であり、**新規ワールドが `ticks: 7200 / dayLengthTicks: 24000` = 0.30 から始まる理由でもある。**
真夜中（0）から始めると夜の Mob 一式が新規プレイヤーの上にスポーンし、
日光に耐性のある敵対 Mob がリスポーン地点に居座って、ワールド生成直後に回復不能なデスループになる
（`domain/time-of-day.ts:90-105` が参照実装のコメントごと記録している）。0.30 は「朝方」である。

この規約に合わせているのは mc-sim だけではない。`mx-gameplay/domain/day-night.ts` の
`isNight` は本リポジトリの述語を**文字単位で同一に**再掲している。
敵対 Mob のスポーン規則と、それが適用される状態とが別リポジトリにあるため、
夜の境界は 2 か所に書き下し、**両方でテストが固定している**:

- 本リポジトリ `test/time-of-day.test.ts` — `is the half of the day centred on the 0/1 boundary`、
  `a fresh world starts in daylight, not at midnight with hostile mobs`
- mx-gameplay `test/day-night.test.ts` — `is the half of the day centred on the 0/1 boundary, exactly as mc-sim computes it`

> **解消済み**: `domain/time-of-day.ts` の `timeOfDay` の doc コメントは以前
> 「`0 = dawn boundary, 0.5 = dusk boundary`」と書いており、同じファイルの
> `INITIAL_TIME_STATE` のコメント（「in this cycle 0 is MIDNIGHT」）とも、
> 直下の `isNight` の実装とも矛盾していた。挙動は一貫していて、正しいのは本節の表のほうだった。
> 現在のコメントは本節に一致し、旧記述が何と矛盾していたかも併記してある。
>
> **`isNight` の実装には触れないこと。** SIM-1（`dayLengthTicks: 0` で恒久的な昼）は
> ここに `NaN` 分岐を足せば消えるように見えるが、それをすると mx-gameplay のミラーと
> 黙って食い違う。修復は `TimeService.restore` の側に置いてある（§2-2）。

参照実装 `packages/game/application/time-service.ts:16-62` は 7 メソッド
（`advanceTick` / `getTimeOfDay` / `getMoonPhase` / `isNight` / `getDayLength` /
`setDayLength` / `setTimeOfDay`）。差分は 3 点。

1. **`configureDay` を追加。** `setDayLength → setTimeOfDay` の順序制約を「関数が 1 個ある」に
   還元する。参照実装で順序を守っているのは
   `packages/app/application/main/session-bootstrap-world-presentation-time.ts:26-27` だけであり、
   `packages/app/application/frame/stages/input-stage-runtime.ts:17-30` は設定変更時に
   `setDayLength` 単独を呼んで時刻をずらしている（DN-04 参照）。
2. **`snapshot` / `restore` を追加。** 参照実装は `TimeState` を外に出す口が無く、
   セーブは別経路だった。永続化とマルチプレイヤー同期の両方が必要とする。
3. **`getXxx(): Effect<T>` ではなく `xxx: Effect<T>`。** 引数を取らないものを関数にしない。

SM4 uses SM1's fixed tick rate: `TICKS_PER_SECOND = 20`, derived from its 0.05-second tick duration. The day-length bounds remain `[120, 1200]` seconds, while the default increases from 400 to 1,200 seconds. `MAX_TIME_FRACTION` remains `0.9999`, and `INITIAL_TIME_STATE` remains `{ ticks: 7200, dayLengthTicks: 24000 }`.

## 2.4 CropService

作物はセーブを跨ぐ可変なワールド状態なので mc-sim が唯一の正を持つ。位置キーは
`dimension + BlockPosition` であり、同じ座標でも次元が違えば別の作物である。

```typescript
type CropLocation = { readonly dimension: Dimension; readonly position: BlockPosition }
type CropState = CropLocation & {
  readonly crop: 'wheat_crop' | 'potato_crop' | 'nether_wart_crop'
  readonly growthSecs: number
}
type CropSnapshot = { readonly crops: ReadonlyArray<CropState> }

type CropServiceApi = {
  readonly plant: (location: CropLocation, crop?: CropType, soil?: BlockType) => Effect.Effect<boolean>
  readonly cropAt: (location: CropLocation) => Effect.Effect<CropState | null>
  readonly matureYieldsAt: (location: CropLocation) => Effect.Effect<ReadonlyArray<ItemStack> | null>
  readonly remove: (location: CropLocation) => Effect.Effect<CropState | null>
  readonly advance: (delta: DeltaTimeSecs) => Effect.Effect<void>
  readonly snapshot: Effect.Effect<CropSnapshot>
  readonly restore: (snapshot: unknown) => Effect.Effect<void, CropValidationError>
  readonly reset: Effect.Effect<void>
}
```

通常の `sim:physics` tick が `advance` をちょうど一度呼び、各作物は 480 秒で成熟する。
`CROP_REGISTRY` が成熟時間、種、土壌、許可次元、成熟時の保証収穫量を一貫して定義する。
wheat/potato は farmland、nether wart は soul sand を要求し、3 作物とも全次元で栽培できる。
保証収穫量は mx-gameplay の乱数範囲の下限と一致し、wheat は wheat 1 + seeds 1、potato は 2、
nether wart は 2。`matureYieldsAt` は全保証収穫物を返す。
未成熟なら `null`。`plant` は土壌不一致または占有済み位置を上書きせず `false` を返し、
`remove` は破壊前の状態を返す。

snapshot は位置キー順で決定論的に並び、JSON で往復できる。`restore` は未知キー、未知の次元・
作物、非整数座標、非有限または範囲外の成長値、重複位置を拒否し、失敗時は既存状態を変更しない。

## 3. GameLoop

```typescript
type FrameHandler = (dt: DeltaTimeSecs, tick?: SimulationTick) => Effect.Effect<void>

type GameLoopApi = {
  readonly start: (handler: FrameHandler) => Effect.Effect<void>   // 再入可能
  readonly pause: Effect.Effect<void>
  readonly resume: Effect.Effect<void>                             // resume時に余りを破棄
  readonly submitFrame: (at: MonotonicTimeSecs) => Effect.Effect<void>
  readonly stop: Effect.Effect<void>                                // 冪等・非ブロッキング
  readonly isRunning: Effect.Effect<boolean>
  readonly framesProcessed: Effect.Effect<number>    // stop を跨いで読める。§3-1
  readonly framesDropped: Effect.Effect<number>      // dropping queue が拒否した数。§3-1
  readonly secondsLostToClamp: Effect.Effect<number> // clamp が捨てたシミュレーション時間。§3-1
  readonly simulationTick: Effect.Effect<SimulationTick>
  readonly interpolationFraction: Effect.Effect<InterpolationFraction>
  readonly overloaded: Effect.Effect<boolean>
  readonly timeOverflow: Effect.Effect<Option<TimeOverflow>>
  readonly advanceFrame: (delta: DeltaTimeSecs) => Effect.Effect<FixedStepAdvance, FixedStepFailure>
}
```

`submitFrame` の delta は kernel の `frameDeltaBetween` で clamp された後、kernel の
`tickDuration`（0.05 秒）単位で accumulator に加算される。1 tick は
`physicsSubstepDuration`（0.025 秒）の physics substep 2 回として handler に渡される。
1 frame で実行できる固定 tick は 5 回までで、超過分は捨てて `overloaded` を `true` にする。
tick は kernel の `SimulationTick` で管理し、余りから `interpolationFraction` を計算する。pause 中は accumulator
と tick を進めず、resume は残余を 0 に戻して spiral of death を作らない。既定の catch-up
上限 5 は 0.05 秒の tick を 0.25 秒まで処理する値である（physics 呼び出しは最大10回）。

### Tick service and ordered stage execution

`makeTickService` owns a fixed-step accumulator and exposes the same 20 TPS, five-tick cap used by `GameLoop`.
`advanceFrame(delta)` returns `FixedStepAdvance`, including the number of ticks and the interpolation fraction.
Invalid deltas return the existing typed `FixedStepFailure` values and leave the accumulator unchanged.
`pause` holds the current remainder; `resume` clears it.
`makeTickService(initialTick, maxCatchUpTicks)` takes an optional second argument that sets the per-frame catch-up
limit; it is a kernel `NonNegativeTickCount`, so a negative, fractional, or `NaN` value cannot be constructed, and it defaults to
`MAX_CATCH_UP_TICKS` (5). `runStagesForTicks` still rejects counts above `MAX_CATCH_UP_TICKS`, so a limit above 5
cannot be fed to it; lower limits are safe.
Elapsed time accumulates in integer units of 1/60,000,000 second; non-negative deltas are truncated to avoid
crediting time that has not elapsed. The seconds-valued `accumulator` remains available, and callers may omit
the optional `accumulatorUnits` field when constructing legacy accumulator states.

`runStagesForTicks` runs an already ordered `StageRegistration` list once per tick, in list order, using
`DEFAULT_TICK_DURATION` for each call. It returns a typed failure for an invalid count or a count above
`MAX_CATCH_UP_TICKS`. A zero count runs no stages. The kernel `StageRegistration` shape remains unchanged.

```ts
const tickService = yield* makeTickService()
const frame = yield* tickService.advanceFrame(delta)
yield* runStagesForTicks(composed.frameStages, frame.ticks)
render(frame.interpolationFraction)
```

The tick-aware host passes the ordered registrations from composition to this helper, then renders with the
returned fraction. The compose `runFrame` implementation does not change.

### 3-1. 捨てたものは数える

キューを drop すること自体も、巨大な delta を clamp すること自体も**正しい**。
間違っていたのは、どちらも**観測できなかった**ことである（SIM-7 / SIM-5）。

- `Queue.offer` は受理されたか否かを**返す**。それを `Effect.asVoid` で捨てていたので、
  ループも HUD もバグ報告も「フレームを落とした」と言えなかった。
  **引き算では復元できない**: submitted は呼び出し側の数字であり、processed は
  キューに残っている分だけ遅れる。だから offer の位置で数える。
- clamp の上限を超えた時間は世界に届かず、誰も返さない（背景タブ 30 秒で 29.95 秒）。
  kernel の `frameDeltaLossSecs` が量を定義し、ループが世代ごとに合算する。
  **下限側は数えない**。あちらは経過より*多く*時間を渡す側で、1 フレームで頭打ちになり、
  損失として符号付きで足すと本物のギャップと相殺して 0 に見えてしまう。

3 つとも `stop` を跨いで読める（SIM-10）。teardown はセッションレポートを書く瞬間であり、
以前はそこで 0 に戻っていた —— 一番読みたい瞬間が、唯一読めない瞬間だった。
`stop` が世代の最終値を 1 回読んで保持し、次の `start` が 0 に戻す。
「各 `start` が自分の状態を所有する」という規約は破れていない: 凍結した数値は共有可変フィールドではない。

参照実装 `packages/game/application/game-loop.ts:260 行` との差分:

| 事項 | 参照実装 | 新実装 |
| --- | --- | --- |
| フレーム源 | `requestAnimationFrame` を内部で呼ぶ（`buildScheduleFrame`, :135） | `submitFrame(at)` で外から供給。Node でテストできる |
| キュー | `Queue.dropping(QUEUE_CAPACITY)` (:106) | 同じ。容量 60 |
| 世代ごとの状態 | 長寿命の `Ref` を使い回す | **世代ごとに新規作成**。取り残しfiberが新世代を壊せない |
| 再入 | 後付け（:141-148 のコメントが経緯） | 最初から |
| 停止 | `Fiber.interruptFork`（:145, :198-201） | 同じ。加えて interrupt の**前**に detach |
| メンテナンスループ | 別 daemon (:228) | `startAutoSaveDaemon` が `Schedule.spaced` で定期保存し、停止時に fiber を interrupt |

`FrameHandler` の中身（stage の並び）は mc-sim の関心事ではない（[architecture.md](./architecture.md) §4.3）。

## 4. InventoryService

```typescript
type InventoryServiceApi = {
  readonly add: (item: ItemType, count: number) => Effect.Effect<number>     // 戻り値 = 入らなかった数
  readonly remove: (item: ItemType, count: number) => Effect.Effect<number>  // 戻り値 = 実際に取れた数
  readonly removeAt: (
    slotIndex: number,
    expectedItem: ItemType,
    count: number,
  ) => Effect.Effect<RemoveAtResult>
  readonly countOf: (item: ItemType) => Effect.Effect<number>
  readonly snapshot: Effect.Effect<Inventory>
  readonly restore: (inventory: unknown) => Effect.Effect<number, ItemStackFailure | PlayerStorageFailure>  // §4-1
  readonly reset: Effect.Effect<void>
  readonly getSlot: (slotIndex: number) => Effect.Effect<InventoryCarriedSlot>
  readonly getHotbarSlots: Effect.Effect<ReadonlyArray<InventoryCarriedSlot>>

  // --- クラフト（§4.1） ---
  readonly recipes: Effect.Effect<RecipeTable>
  readonly previewCraft: (grid: CraftGrid) => Effect.Effect<RecipeMatch>
  readonly craft: (grid: CraftGrid) => Effect.Effect<CraftResult>
}

type RemoveAtResult =
  | { readonly _tag: 'Removed'; readonly removed: number }
  | { readonly _tag: 'InvalidSlot' }
  | { readonly _tag: 'InvalidCount' }
  | { readonly _tag: 'EmptySlot' }
  | { readonly _tag: 'ItemMismatch'; readonly actualItem: ItemType }
  | { readonly _tag: 'Insufficient'; readonly available: number }
```

参照実装 `packages/inventory/application/inventory-service.ts:22-101` は 14 メソッド:
`getSlot` / `setSlot` / `damageSlot` / `repairMendingItemsWithXP` / `moveStack` / `sortInventory` /
`quickMove` / `addBlock` / `removeBlock` / `getHotbarSlots` / `getAllSlots` / `serialize` /
`clear` / `deserialize`。

現実装は add / remove / 照会 / 直列化 / クリアに加え、スロット操作を公開している。
現時点の実装状況:

- **スロット単位操作**: 選択スロットからの消費に必要な最小の原子的操作として
  `removeAt` は実装済み。`expectedItem` の照合と減算を単一の `Ref.modify` で行うため、
  UI が見た後にスロット内容が変わっても別アイテムを消費しない。失敗時は全スロット不変。
  `getSlot` / `setSlot` / `moveStack` / `quickMove` / `sortInventory` は実装済み。
  `moveStack` は空スロットへの移動、同種スタックの統合、異種スタックの交換を行い、
  `quickMove` はプレイヤーインベントリとホットバー間を移動する。`sortInventory` はアイテム名、
  数量の降順で並べ替える。すべての更新は `Ref.modify` で原子的に行い、耐久値もスタックと同期する。
- **耐久 / メンディング**（`damageSlot` / `repairMendingItemsWithXP`）: XP サービスと結合する。
  「何をしたら耐久が減るか」は mx-gameplay、「減った値を保持する」が mc-sim。
- **`addBlock` の失敗チャネル**: 参照実装は `Effect<void, InventoryError>`。
  新実装は満杯を**エラーにせず leftover として返す**。満杯は正常なゲーム状態であり、
  呼び出し側（mx-gameplay）はそれを地面のドロップアイテムに変換する。エラーにすると
  すべての呼び出し側が握り潰すことになり、握り潰した瞬間にアイテムが消える。
- **`ItemId` はもう無い。** mc-kernel が `ItemType`（閉じたリテラル union）を公開したので、
  暫定エイリアスは*付け替え*ではなく**削除**した（`domain/inventory.ts` のヘッダに理由）。
  署名はすべて `ItemType` を取る。これは公開型の破壊的変更なので、生成される宣言差分と
  （[versioning.md](./versioning.md)）を同じ変更単位で確認する。
- **`add` は採掘の継ぎ目でもある。** kernel の `dropOfBlockId(id, context?)` が返す
  `BlockDrop.item` は `ItemType` なので、`inventory.add(drop.item, drop.count)` が
  アダプタもキャストも無しで通る。**`addDrop(drop)` は足していない** —— 採掘は動詞であり
  mx-gameplay の責務（plan.md §2.3-1）で、ここに置くと mc-sim が `BlockDrop` /
  `HarvestContext` / 道具ゲートを写す羽目になる。

### 4-0. `HotbarService` — 選択状態と9スロット投影

参照実装の `packages/inventory/application/hotbar-service.ts` に対応する状態は、
インベントリ本体へ混ぜず `HotbarService` が所有する。選択値は 0..8 にクランプし、
スクロールは両端で循環する。スロット内容は `InventoryService.getHotbarSlots` を通して
読み、同じインベントリの `HOTBAR_START`（27）から 9 スロットを返す。

```typescript
type HotbarServiceApi = {
  readonly getSelectedSlot: Effect.Effect<number>
  readonly setSelectedSlot: (slot: number) => Effect.Effect<void>
  readonly scroll: (delta: number) => Effect.Effect<void>
  readonly getSelectedItem: Effect.Effect<InventoryCarriedSlot>
  readonly getSlots: Effect.Effect<ReadonlyArray<InventoryCarriedSlot>>
  readonly update: (input: HotbarInput) => Effect.Effect<void>
}
```

`HotbarServiceLayer` は `InventoryService` を要求する。ホストは入力イベントを
`HotbarInput`（直接選択またはホイール差分）へ変換して `update` を呼び、キー割り当てや
ポインタ入力そのものを mc-sim に持ち込まない。

### 4-0-1. `SimulationSave` — セーブされる状態

`SimulationSave` v3 in `domain/save-data.ts` defines the state persisted across world loads. It
stores `player.selectedHotbarSlot` (0..8) and `statistics.counters` / `statistics.unlocked`, but
not the achievement registry or predicates. Player inventory uses canonical resolved `ItemStack`
values (`item` / `count` / `components`) on the wire. `saveSimulation`, `loadSimulation`, and
`listSimulationSaves` use the `mc-save` format. V1 and v2 envelopes and legacy stacks without
components fail with `SaveDecodeError`; loading does not implicitly convert v3 values, add a
default selected slot, or create an empty statistics ledger. The separate
`migrateSimulationSaveV3` API passes a legacy monolithic v3 payload to registered slice restore;
it is not a v1/v2 migration chain.
container snapshot も components 必須の shape に合わせて version 3 とし、version 2 以下は
migration せず typed `Invalid` として拒否する。

### 4-1. `restore` はスロット数を再確立し、入らなかった数を返す

**`restore` は渡されたものをそのまま入れていた（SIM-2）。** スロット数の違うビルドが書いたセーブは
プレイヤーを黙って**リサイズ**する —— 2 スロットのセーブは 36 スロットのプレイヤーを 2 スロットにし、
その後に採掘した 1000 ブロックのうち 872 が地面に落ちる。症状は「なぜか常に満杯」だけである。
スナップショットはバージョン境界を跨いで届き、それはまさにスロット数が変わる瞬間である。

`restore` accepts `unknown` because this is the inventory migration entry point. It applies
`domain/inventory.ts` `normaliseInventory` before installing state and can fail with
`ItemStackFailure` or `PlayerStorageFailure`. `InventorySnapshotSchema` validates the canonical
snapshot shape; it does not replace normalization at this restore boundary.

`normaliseInventory` is the single repair path.

```typescript
type NormaliseOutcome = { readonly inventory: Inventory
                          readonly leftover: number
                          readonly discarded: number }   // ← 語彙付け替えで増えた。下記
const normaliseInventory: (inventory: Inventory) => NormaliseOutcome
```

- 長さは常に `INVENTORY_SLOT_COUNT`。短いセーブは詰め物をし、**長いセーブは末尾を切り捨てず再挿入**する。
- アイテムごとの kernel stack limit 超のスロットは 1 スタックを残して余りを再挿入する。
- 0 / 小数 / `NaN` のスタックは空スロットになる（小数は整数部が残る）。
- **`ItemType` でない名前のスロットは捨て、`discarded` に数える**（新）。
- 再挿入は `addItem` を通るので top-up 規則が効き、**どうしても入らない分は `leftover` として返る**。

**`discarded` は `ItemId = string` を閉じた union に付け替えたことが作った穴を塞ぐためにある。**
以前は `'DIAMOND'` と書いてあるセーブも「妙だが合法」だった。いまは
**値が自分の型と食い違うスロット**になる —— `countOf` は数えるがどのレシピにも一致せず、
`Slot.item` が `ItemType` である以上、下流の誰にも見えない。セーブはバージョン境界を跨いで届き、
`ITEM_TYPES` を増やすのは kernel の MINOR リリースなので、これは仮定の話ではない。
`leftover` に混ぜないのは意味が違うからである: leftover は mx-gameplay が地面に湧かせる数だが、
存在しないアイテムは湧かせようがない。

`restore` の戻り値が `void` ではなく `number` なのは `add` と同じ判断である。満杯は正常なゲーム状態で、
その帰結は地面のドロップアイテムであり、ここで数を握り潰せばアイテムが消える。
**`restore` は `leftover` だけを返し、`discarded` は返さない。**
知りたいホストは `normaliseInventory`（公開・純粋・冪等）を先に自分で呼べばよく、
1 つの `number` に意味の違う 2 つを多重化しないほうがサービスの署名として正しい。
`makeInventoryService(initial)` も同じ修復を通す（`Layer` 経由で 2 スロットの世界が始まらないように）。

**`domain/inventory.ts` は「純粋かつ全域」と書いてある。書いてあるだけだった（SIM-3）。**
`removeItem` は `StackCount(left)` を書き、`StackCount` は `Brand.refined` なので [0, 64] の外で
**throw する**。フレームループの中ではそれが `Cause.Die` になり、`game-loop.ts` がログに出して
**握り潰す** —— 症状は「採掘とクラフトが動かなくなった」だけで、何も失敗しない。
現在はスロットの読みをガードし、派生する書き込みを clamp してあるので、
**この module が作っていない `Inventory` に対しても全域**である。
clamp は余りを失うので、それは sanctioned な道ではない: 精算するのは `normaliseInventory` であり、
`restore` がそれを通す以上、そのようなスロットはもう到達不能である。

## 4.1 レシピとクラフト

plan.md §7 は「クラフト = mc-sim（レシピと状態）+ mx-ui（画面）」、§2.3-1 は状態を基盤層に置く。
レシピ表は**名詞**（何が存在するかの台帳）なので本リポジトリにある。

```typescript
// domain/recipe.ts
type RecipeId = string                      // 'mc-sim:stick'。閉じた union には**しない**（§4.1-7）
type Ingredient = { readonly _tag: 'Exact'; readonly item: ItemType }
type PatternCell = Ingredient | undefined
type RecipePattern = { readonly width: number; readonly height: number
                       readonly cells: ReadonlyArray<PatternCell> }   // 空の外周は trim 済
type ShapedRecipe    = { _tag: 'Shaped';    id; pattern: RecipePattern; output: ItemStack }
type ShapelessRecipe = { _tag: 'Shapeless'; id; ingredients: ReadonlyArray<Ingredient>; output }
type Recipe = ShapedRecipe | ShapelessRecipe
type RecipeTable = ReadonlyArray<Recipe>

type CraftGrid = { readonly width: number; readonly height: number
                   readonly cells: ReadonlyArray<Slot> }
type RecipeMatch =
  | { readonly _tag: 'Match'; readonly recipe: Recipe; readonly output: ItemStack }
  | { readonly _tag: 'NoMatch' }

const exactly:          (item: ItemType) => Ingredient
const ingredientMatches:(ingredient: Ingredient, item: ItemType) => boolean
const shapedRecipe:     (id, rows: ReadonlyArray<string>, key: Record<string, ItemType>, output) => ShapedRecipe
const shapelessRecipe:  (id, items: ReadonlyArray<ItemType>, output) => ShapelessRecipe
const craftGrid:        (width, height, items: ReadonlyArray<ItemType | undefined>) => CraftGrid
const cellAt:           (grid: CraftGrid, x: number, y: number) => Slot
const matchRecipe:      (table: RecipeTable, grid: CraftGrid) => RecipeMatch   // 全域・表順非依存
const conflictsIn:      (table: RecipeTable) => ReadonlyArray<RecipeConflict>
// domain/recipe-data.ts
const STARTER_RECIPES:  RecipeTable                                            // 現行 kernel で表現できる公式データ（§4.1-7）

// domain/crafting.ts
type CraftResult =
  | { _tag: 'Crafted'; recipeId: RecipeId; output: ItemStack }
  | { _tag: 'NoMatch' }
  | { _tag: 'MissingIngredients'; missing: ReadonlyArray<MissingIngredient> }
  | { _tag: 'NoRoom' }
const ingredientCost: (grid: CraftGrid) => ReadonlyMap<ItemType, number>
const craftFromGrid:  (inventory: Inventory, table: RecipeTable, grid: CraftGrid) => CraftOutcome
```

### 4.1-1 mx-ui がこれで何を投影できるようになったか

`mx-ui/domain/inventory-view-model.ts` の `CraftingSnapshot.result` は 3 値
（`Match` / `NoMatch` / **`undefined` = mc-sim が答えていない**）で、
「mc-sim に `Recipe` が無かった」ため実際に常時 `undefined` だった。
クラフト画面の出力枠は毎回 `unknown` を描いていた。mx-ui がレシピを発明しなかったのは
§2.3-1 の通り**正しい**ので、埋めるべき穴はこちら側にあった。

`InventoryService.previewCraft(grid)` が返す `RecipeMatch` は、
mx-ui の `CraftingResultSnapshot` と**同じ 2 ケース・同じタグ名**である。
mx-ui 側は導出ではなく改名でつながる（`Match` の `output` を `MirroredItemStack` に写すだけ）。
`undefined` が残るのは「まだ問い合わせていないフレーム」だけになり、
「無い」と「作れない」の区別は mx-ui が意図した通りに機能する。

### 4.1-2 曖昧性の解決規則

2 つのレシピが同じグリッドに一致することは異常ではなく実在する
（緩い shapeless レシピが、具体的な shaped レシピの隣に追加される）。
本家は登録順で解決するため、答えがロード順に依存する。**本リポジトリはそれを採らない。**

1. **より具体的なほうが勝つ** — shaped > shapeless。shaped の一致集合は、同じ材料の
   shapeless の一致集合の**真部分集合**である（位置を固定するぶんだけ狭い）。
   狭いほうを選ぶのが「より具体的」の通常の意味であり、これは形式の性質であって好みではない。
2. 同順位なら **`RecipeId` の辞書順で小さいほう**。

規則 2 が発動する時点で表自体が誤りである。規則の価値は「誤りが再現可能であること」だけで、
再現可能を**報告可能**にするのが `conflictsIn` である
（`test/recipe.test.ts` が `STARTER_RECIPES` に対して空を固定している）。

一致した全レシピは**グリッドの占有セルをちょうど消費する**（shaped は占有ボックス＝パターン、
shapeless は個数一致）ため、「材料が多いほうが具体的」という第 3 の規則は空振りする。
だから書いていない。

### 4.1-3 shaped の平行移動と鏡像

- **平行移動**: パターンは構築時に空の外周を trim（`RecipePattern` の不変条件）、
  グリッド側は占有セルの**タイトな外接ボックス**を取る。2 つの同サイズ矩形の比較に還元されるので、
  3x3 の中の 2x2 は 4 通りを試すのではなく 1 回で決まる。
  同じ判定が「3x3 レシピはプレイヤーの 2x2 グリッドでは作れない」も兼ねる（別ルール不要）。
- **鏡像**: 左右のみ。本家と同じで、火打石と打ち金は対角なので鏡像も一致する。
  **上下反転は鏡像ではない**（松明は「炭の下に棒」ではない）。受け入れると誰も書いていないレシピが増える。
  この規則を動かしているのは **出荷される表そのもの**（`mc-sim:flint-and-steel`）である。
  一時期は非対称な shaped が表から消えており、規則を動かしていたのは
  `test/recipe.test.ts` のローカル表だけだった（§4.1-7）。

### 4.1-4 材料はインベントリから引く（グリッドは値であって状態ではない）

`CraftGrid` は呼び出し側が渡す**値**で、mc-sim が保持する状態ではない。
グリッドは画面が開いている間しか存在せず、画面は mx-ui（plan.md §3.13）であり、
36 スロットと同期し閉じたら地面に落とす必要のある**第 2 のアイテム置き場**を mc-sim が持つと、
「プレイヤーの持ち物はどこにあるか」の正が 2 つになる。

したがってグリッドは**仕様**として読む（どのレシピか、セルごとに何を消費するか）。
課金先はインベントリで、`Ref.modify` **1 回**である。
代償は正直に書いておく: 画面が開いている間、グリッドに見えているアイテムはまだインベントリにある。
mx-ui は「移動」ではなく「予約」を描くことになる。
グリッドが自分でアイテムを**所有する**設計は繰り延べであり、その時はインベントリ状態として
（閉じたら落とすルールごと）入る。`craftFromGrid` の変更にはならない。

### 4.1-5 なぜ `craft` が CraftingService ではなく InventoryService にあるのか

原子性のため。DN-07 の `Ref.modify` は「1 つの Ref」でしか成立しない。
独自の Ref を持つ CraftingService は、このインベントリを読み → 判断し → 書き戻すしかなく、
読みと書きの間が TOCTOU になる。しかも積荷が悪い: 材料の減算と成果の加算は**2 つの書き込み**で、
どちらを落としてもアイテムが増えるか消えるかする。
サービスを増やさないので公開面も 1 つも増えない（plan.md §8 第 2 リスク）。

失敗は 3 種類とも**結果**であって error channel ではない。満杯を `leftover` で返すのと同じ理由
（§4）。`MissingIngredients` と `NoRoom` を分けてあるのは、材料不足で灰色の枠と
置き場所不足で灰色の枠は、プレイヤーへの指示が違うからである。

**全失敗パスは受け取ったインベントリを参照ごとそのまま返す。** 中途半端に適用されたクラフトは
「起きにくい」のではなく**表現できない**（`craftFromGrid` で変更後を返す行は最終行の 1 か所だけ）。
材料の除去は成果の提示より**先**に行う。除去が成果の置き場を空けることがあり、
先に空きを見ると「満杯だから作れない」と断ることになるが、それはまさにプレイヤーが
場所を空けるためにクラフトする場面である。

### 4.1-6 現在の境界（型が繰り延べを見せる）

| 繰り延べ | 型でどう見えるか |
| --- | --- |
| 材料タグ（「任意の板材」） | `Ingredient` が**メンバ 1 つの tagged union**。消費側は既に `_tag` で分岐しているので、`Tag` の追加は破壊的変更にならない。裸の `ItemType` にしていたら破壊的変更になっていた |
| 1 セル複数個・残留アイテム（ケーキのバケツ） | 表現できない。黙って間違うのではなく**無い** |
| かまど | `domain/smelting.ts` の純粋な遷移として実装済み |
| 醸造 | `domain/brewing.ts` の純粋な遷移として `STARTER_BREWING_RECIPES` の4レシピを実装。現行 `mc-kernel` の `ItemType` 語彙で表現できない公式レシピは依存側の語彙拡張待ち |
| 金床 | `@nerima-games/mc-kernel` の汎用 anvil API を `src/index.ts` から再公開し、`domain/enchantment.ts` が対応するバニラ規則集合を渡す |
| エンチャント | `domain/enchantment-data.ts` に現行 `mc-kernel` の `ItemType` 語彙で表現できる 32 個の規則（最大レベル、適用先、競合）と、エンチャント本 / 同種アイテム別の金床コスト表を定義。`domain/enchantment-table-data.ts` / `domain/enchantment-table.ts` がテーブルのスロット計算・重み付き抽選・競合除去を提供し、語彙外の装備規則は `mc-kernel` の境界に残る |
| shapeless の重なり合う述語 | `matchesShapeless` は既にバックトラッキング割当（ソートして比較ではない）。`Tag` が入った日に貪欲法が誤答する経路を最初から塞いである |
| 複数個まとめてクラフト | `craft` は 1 回分 |

### 4.1-7 表は 7 件 → 5 件 → **7 件**（要求は値段つきで出され、7 個が通った）

`ItemId = string` を kernel の `ItemType`（当時は閉じた 16 リテラル）に付け替えた結果、
表の 7 件のうち 3 件が**存在しないアイテム**を名指していた。名指していたのは
`IRON_INGOT` / `FLINT` / `FLINT_AND_STEEL` / `GUNPOWDER` / `BLAZE_POWDER` / `COAL` /
`FIRE_CHARGE` / `CRAFTING_TABLE` の 8 個である。

**その場では mc-kernel に足させるのではなく、削った。** 理由は 3 つあった。

1. **語彙は所有パッケージから直接読む。** `ITEM_TYPES` と `ItemType` は
   `@nerima-games/mc-kernel` が所有し、mc-sim にローカルミラーやミラー検査コマンドは置かない。
   語彙の追加が必要な場合は、レシピ表から推測せず kernel 側の理由とともに依頼する。
2. **mc-sim の都合で足すべきでもない。** ロスタを 8 個ふくらませるのは、tier-2 のレシピ表を根拠に
   tier-1 の語彙を決めることになる。それは本プロジェクトが 2 回退けてきた
   「推測されたロスタ」と同じ形をしている。**要求は出す。ただし発議は kernel 側の理由で行われる。**
3. **削る代償が均一ではなかった。** 3 件の値段は違う。

| 削った / 替えた | それが動かしていた規則 | 代償 | いま |
| --- | --- | --- | --- |
| `mc-sim:crafting-table` → `mc-sim:glowstone` に**差し替え** | shaped 2x2 対称（平行移動） | **なし。** グロウストーン（ダスト 4 個）は同じ形の本家レシピで、しかも 16 個の中に収まる。出力しか違わない行は、そもそもコンテンツだった | **差し替えたまま。** `crafting_table` は要求から外し、kernel も入れていない |
| `mc-sim:fire-charge` を**削除** | shapeless・**相異なる 3 材料**（順列） | 代替が無い。16 個の中に「相異なる 3 材料の本家 shapeless」は存在しない | **復帰**（火薬 / ブレイズパウダー / 石炭 → 火の玉 3 個） |
| `mc-sim:flint-and-steel` を**削除** | shaped・**非対称**（左右鏡像） | 代替が無い。16 個の中に「非対称な本家 shaped」は存在しない | **復帰**（鉄インゴット / 火打石の対角） |

#### 要求は通った —— ただし kernel 側の理由で

kernel は要求した 8 個のうち **7 個**を `ITEM_TYPES` に入れた（ロスタは 16 → 23）。
入った理由は「mc-sim のレシピ表が要る」ではなく、**それぞれの kernel 側の理由**である:

| 追加 | kernel 側の理由 |
| --- | --- |
| `coal` / `iron_ingot` / `flint` | 鉱石ブロックと砂利の**ドロップ**。`BlockDropRule.item` は `ItemType \| 'self'` なので、どのレシピが名指すより先にここに要る |
| `gunpowder` / `blaze_powder` | mob ドロップ（規則は plan.md §3.11 で mx-gameplay、語彙は kernel） |
| `flint_and_steel` / `fire_charge` | §3.11 が flammable 能力に対して名指す**着火アイテム 2 つ** |

**`crafting_table` は要求したが入らなかった。** 上表の通りその行は同形の本家レシピに
差し替え済みで、リテラルを必要とするものが何も無い。理由の無い語彙を足さないという判断であり、
**この却下は正しい**。mc-kernel の登録表にも不要な語彙を追加していない。

#### 表がいま示すもの

現在の `STARTER_RECIPES` は `domain/recipe-data.ts` が所有する公開データであり、
現行 mc-kernel の `ItemType` 語彙で表現できる公式レシピだけを収録する。
レシピの型・コンストラクタ・一致判定は `domain/recipe.ts`、インベントリへの原子的な適用は
`domain/crafting.ts` が所有する。

shapeless、shaped の平行移動・左右鏡像・穴のあるパターン、3x3 グリッド制約、そして
曖昧性規則（shaped が shapeless に勝つ・表順非依存）は、出荷データを使う
`test/recipe.test.ts` と `test/crafting.test.ts` で検証する。曖昧性のためだけに必要な
`mc-sim:stick-from-loose-planks` はテスト fixture に限定し、公開データには含めない。

`conflictsIn(STARTER_RECIPES)` は空であることをテストで確認している。kernel に存在しない
アイテムを必要とする公式レシピは、この表へ暗黙に追加せず、kernel の語彙拡張とレシピデータの
追加を同じ変更として扱う。

## 4.2 着地衝撃通知

`sim:physics` は mc-physics の積分と衝突解決を順に呼び、その境界でのみ分かる
「空中から接地へ遷移した瞬間」を 1 フレームの値として公開する。落下距離の追跡自体は
mc-physics の `advanceFallTracking` / `FallTrackingState` に委譲しており（旧: `stages/registration.ts`
内のインライン計算）、下記の公開契約（`LandingImpact` の形と `Some`/`None` の遷移条件）は変わっていない。

```typescript
type LandingImpact = {
  readonly fallDistance: number
  readonly impactVelocityY: number
}

type SimFrameState = {
  // 既存フィールドは省略
  readonly accumulatedFallDistance: Ref.Ref<number>
  readonly landingImpact: Ref.Ref<Option.Option<LandingImpact>>
}

const resetLandingImpact: (state: SimFrameState) => Effect.Effect<void>
```

- `fallDistance` は上昇終了後から接地までの**実際の下向き移動量**の合計である。
  `velocity * dt` の推定値ではないため、終端速度に達した後も距離は増え続ける。
  ただし溶岩の中で始まる移動では、その移動量を足した後の合計が半分になる。
- `impactVelocityY` は衝突解決前の積分済み Y 速度であり、通常の着地では負数である。
- `landingImpact` が `Some` になるのは `!wasGrounded && isGrounded` の遷移フレームだけである。
  次の `sim:physics` 開始時に `None` へ戻るため、消費者はこの stage より後で読む。
- 静止接地、段差への乗り上げ、上昇中にはイベントを発行しない。上昇分も落下距離へ含めない。
- `resetLandingImpact` は累積距離と通知を同時に消す。`PlayerService.moveTo` によるテレポートなど、
  通常の物理 stage を経由しない位置変更を行う呼び手は、同じ処理境界でこれを呼ぶ。
  stage 自身は mailbox の位置適用時と物理無効時に自動でリセットする。

`SimPhysicsConfig.resolve`（= `@nerima-games/mc-physics` の `ResolveOptions`、
`src/stages/registration.ts`）は mc-physics が `isBlockSolid` を廃止し、必須の
`blockPropertiesAt` と任意の `blockShapeAt` に置き換えた。`blockShapeAt` を渡すセルはそちらが
全域的に支配し、形状が `null` でも `blockPropertiesAt` へフォールバックしない。ホストの旧
`isBlockSolid` 相当の判定は `blockShapeAt` 側へ移す（`test/stage-registration.test.ts` の
フィクスチャ参照）。

## 4.3 Player movement

With physics configured, `sim:physics` moves the player through mc-physics `applyMovementInput`, `stepBody` and `applyMovementFriction`, once per fixed tick (0.05 s). Horizontal velocity carries over from tick to tick in `SimFrameState.velocity`, which now holds the velocity after friction, so releasing the keys slows the player instead of stopping them.

- `SimPhysicsConfig.walkSpeed` is the steady speed on ordinary ground (`groundAcceleration` is scaled to reach it), and `jumpSpeed` is the jump velocity. Both keep their meaning; a body that has just started walking takes several ticks to reach `walkSpeed`.
- `SimInputPort.setSneakIntent(pressed)` writes `SimFrameState.sneakIntent`. Sneaking walks at 0.3 of the normal speed and turns on mc-physics's edge clamp (`ResolveOptions.sneaking`), which stops the player once their hitbox no longer overlaps ground. `sneaking` on `SimPhysicsConfig.resolve` is overridden by the intent every tick.
- Ice, soul sand, cobwebs and ladders are recognised by block id, read through `blockIdAt` on `SimPhysicsConfig.resolve` (or on its `environment`). `blockIdAt` is optional, and when supplied it must be a function: the physics constructors reject anything else with `SimPhysicsConfigError` (`field: 'resolve'`). Without it they are not recognised by id, and only blocks with the `climbable` capability still count as ladders.
- In water the stage models horizontal movement only, after Java's `travelInWater`: input accelerates like the air (0.02 blocks/tick^2) and horizontal speed is multiplied by 0.8 each tick, with `inFluid` set while the body overlaps water or lava (by id). Vertical speed, buoyancy and gravity are as on land, and a body that overlaps both water and a ladder keeps the ladder's climb limits instead of the water drag.
- In lava the stage follows Java's `travelInLava` horizontally: input accelerates by a flat 0.02 blocks/tick^2 and horizontal speed is multiplied by 0.5 each tick, so a body settles at 0.8 blocks/s. `depth_strider` does not apply, a body that overlaps both fluids moves as in water, and a ladder keeps its climb limits. Jump swims up as in water. Lava's vertical drag (0.8 shallow, 0.5 deep), its reduced gravity, flowing-lava pushes and the hop out of a fluid are not modelled.
- Creative flight follows Java's `LocalPlayer` and `Player`. `SimInputPort.setFlightAllowed(allowed)` stands for the game mode (`abilities.mayfly`); while it is true, a second rising jump edge 2 to 6 ticks after the first toggles `SimFrameState.flight` through mc-physics `toggleCreativeFlight` (a 7-tick window, held keys do not count). Withdrawing permission or touching the ground ends flight. While flying gravity is off, jump rises and sneak descends at 7.5 blocks/s (mc-physics `applyCreativeFlightInput`), horizontal acceleration is the flying speed (about 11 blocks/s at most), sneak has no walking effect, and water, lava, ladders, soul sand, ice and cobwebs are ignored (as Java's `isAffectedByFluids`, `onClimbable` and `getBlockSpeedFactor` are for a flying player). Fall distance is cleared every flying tick, so a landing reports no impact. Sprint flight, spectator mode and swimming (sprint in water) are not modelled.
- A host that reads and writes the frame state itself can hand it to the factories instead of letting them make one. `makeSimStagesWithPhysics(config, state?)` and `makeControllableSimStagesWithPhysics(config, state?)` take it as an optional second argument (omitted, behavior is as before); `makeSimStagesFor(state)` builds the stages without a physics configuration, and `makeSimModuleFor(state)` builds a `simModule` over it (`GameModule.frameStages` cannot fail, so the check happens when the module is built). The state is checked once, at construction: every field must be an Effect `Ref` holding a value of the right shape at that moment (finite numbers, booleans, `Option`s, a valid `physicsConfig`). A bad state fails with `SimPhysicsConfigError` and `field: 'state'`, and is left untouched. Later writes are not checked again: a bad value written afterwards becomes a defect in the tick that reads it, as it would from the input port.
- `SimInputPort.setFeetItem(item)` writes `SimFrameState.feetItem`, the boots the player wears. The stage reads their `minecraft:depth_strider` level (`waterMovementEfficiency`, `src/domain/depth-strider.ts`): the level moves both the water acceleration and the drag from the plain water values toward walking (acceleration of the ground, drag 0.546) by `min(1, level / 3)`, halved when the body is off the ground. Level 3 therefore moves like walking, a level above 3 counts as 3, and without water the enchantment does nothing. The numbers come from Java Edition 26.x (`Enchantments`, `Attributes`, `LivingEntity.travelInWater`).
- Fall distance counts for nothing while the body overlaps water or a ladder: `accumulatedFallDistance` stays 0 and no `LandingImpact` is published, including a landing on the bottom of a pool or on the floor under a ladder. Falling resumes counting from zero in the tick the body leaves them. The test is by block id through `blockIdAt` (water by `fluidKindOfBlockId`, ladders by mc-physics's climbable coefficient), plus the `climbable` capability, and never reads the vertical speed. Lava does not clear the fall: as in Java, each move that starts with the body in lava halves the accumulated distance after adding that tick's drop, the landing move included, so the reported `LandingImpact` is halved too.
- A cobweb the body overlaps cuts the steady walking speed to a quarter and slows vertical speed to a crawl (a falling body settles near 0.026 blocks/s).
- The stage calls `stepBody` rather than `integrateBody` plus `resolveBody`, because only `stepBody` applies the sneak edge clamp. It also runs mc-physics's swept collision check, which the stage did not use before.
- Not handled yet: sprint (no input) and a ladder climbed by pressing forward into the wall. In mc-physics 0.6.0 the last one stalls when the head crosses a block boundary, so climb with the jump key until that is fixed upstream.

## 5. 公開サービスと GameModule

この節は、実装済みのサービスとモジュール境界を一覧化する。未実装の責務を公開 API として約束しない。

| 領域 | 参照実装 | 主な消費者 |
| --- | --- | --- |
| `EntityManager` | `EntityManager` (`src/application/entity-manager.ts`) | mx-gameplay / mx-multiplayer |
| 体力 / 空腹 / XP | `VitalsService` (`src/application/vitals-service.ts`) | mx-gameplay / mx-ui |
| 実績 / 統計 | `StatisticsService` (`src/application/statistics-service.ts`) | mx-gameplay / mx-ui |
| 設定状態 | `SettingsService` (`src/application/settings-service.ts`) | mx-ui / mc-render |
| C4/C7 world transaction | `WorldCommitCoordinator` (`src/application/world-commit-coordinator.ts`) | mc-compose / gameplay ports |
| ~~チャンクダーティ通知~~ | — | **mc-worldgen に移った。下記** |
| ドロップ / 経験値オーブ | mx-gameplay のルール層 | mx-gameplay / mc-render |
| レシピ / craft | `domain/recipe-data.ts`, `domain/recipe.ts`, `domain/crafting.ts`, `InventoryService` | mx-ui / mx-gameplay |
| かまど / チェスト / 装備 | `InventoryService` / `EquipmentService` | mx-ui / mx-gameplay |
| ホッパー転送 | `HopperService` (`src/application/hopper-service.ts`) | mx-redstone / mx-gameplay |
| バケツの fluid write | `BucketService` (`src/application/bucket-service.ts`) | mx-gameplay |
| primed TNT | `TntService` (`src/application/tnt-service.ts`) | mx-gameplay / mc-compose |
| `GameModule` | `src/stages/registration.ts` の `simModule` | mc-compose |

### Settings schema and defaults

`SettingsSchema` validates a complete settings value. `decodeSettings` accepts a partial plain record and fills only omitted fields from `DEFAULT_SETTINGS`. Explicit invalid values, unknown keys, accessors, and non-record inputs return a typed `SchemaError`; supplied numbers are never clamped or replaced with defaults. `normaliseSettings` remains as an alias for `decodeSettings` and now has the same `Result` return type.

| Setting | Valid values | Default |
| --- | --- | --- |
| `difficulty` | `peaceful`, `easy`, `normal`, `hard` | `normal` |
| `fovDegrees` | 30–110 degrees | 75 |
| `renderDistance` | 2–16 chunks, integer | 5 |
| `uiScale` | 0.75–1.5 | 1 |
| `reducedMotion` | `system`, `full`, `reduced` | `system` |
| `colorVisionCorrection` | `off`, `protanopia`, `deuteranopia`, `tritanopia` | `off` |

`SettingsService.candidate` validates without installing the candidate. `update` and `restore` fail with `SchemaError` and leave the current snapshot unchanged when validation fails. The UI is a separate mx-ui responsibility; this service owns the public settings model and validation contract.

`SettingsService.changes` is a `Stream.Stream<Settings>` that emits the current value at subscribe time first, then the full value after each successful mutation (`update`, `rebindKey`, `unbindKey`, `restore`, `reset`). The subscription registration and the current-value read happen atomically, so a subscriber never misses an update that lands between reading `snapshot` and subscribing. A failed mutation emits nothing because the snapshot is left unchanged. Once the permit is acquired, the state write and the publish are `Effect.uninterruptible`: an interrupt either stops the update before it is applied or lands after the notification. The wait for the permit is interruptible. The stream is sliding: publishing never blocks, and a full subscriber drops its oldest entry (settings are absolute values, so only the latest matters).

### C4/C7 world transaction と block read

`WorldCommitCoordinator.commit` は owner candidate と、任意の `WorldWriteBatch` を一つの commit として
処理する。block write は `ChunkStore` の copy-on-write prepare/publish を使い、publish が失敗した場合は
owner state、world revision、dimension revision を更新しない。成功時は world revision を一度だけ進め、
block write がある dimension の revision も一度だけ進める。返す `ReplicatedWorldDelta` は owner の
`changes` に加え、編集セルごとの `dimension`、`position`、`before`、`after` を `blockChanges` に含める。

`commitFromSnapshot(ownerId, schema, buildRequest)` は coordinator gate を保持したまま owner snapshot を読み、
その snapshot から commit request を組み立てて commit する。candidate が現在 state に依存する操作は、別々の
`snapshot` と `commit` の間に更新を挟まずにこの API を使える。

```typescript
const delta = yield* coordinator.commit({
  expectedRevision,
  expectedDimensions: [{ dimension, expectedRevision: expectedDimensionRevision }],
  changes: [{ ownerId, state: nextOwnerState }],
  blockWrite: {
    world,
    expectedWorldRevision: expectedRevision,
    dimension,
    expectedDimensionRevision,
    edits: [{ position, block }],
  },
})

const observed = yield* coordinator.observe(ownerId, ownerSchema, [{ dimension, position }])
```

`observe` は owner state と要求された block reads を同じ coordinator gate 内で読み、同じ world revision を
返す。block read は `Block`、`ChunkNotLoaded`、`OutOfWorld` のいずれかである。別途 `ChunkStore.load` や
`peek` で取得した値は coordinator commit 後に古くなり得るため、必要な呼び手は commit 後に読み直す。
owner-only commit は dimension revision を変えない。block-only commit は owner change が空の delta を返す。

### Hopper、bucket、TNT の transaction port

`HopperService.transfer` は hopper cell を含む `WorldWriteBatch` を受け取り、container storage、必要な
player storage、hopper cooldown、block edits を同じ coordinator commit に渡す。`ContainerStorageCommitOptions`
は `expectedRevision`、任意の `blockWrite` と `additionalChanges` を受け取り、hopper は自身の runtime state を
`additionalChanges` に渡す。player-to-player 転送、
dimension 不一致、hopper cell を含まない batch は `InvalidRequest` になる。`advanceCooldown` は hopper
owner state だけを commit し、revision expectation が stale なら失敗する。

`BucketService.commitUse` は呼び出し側が準備した player storage candidate と fluid-cell edits を同時に commit
する境界である。空の edits は `NoChanges` を返し、player storage を変更しない。この port は bucket の
ゲームプレイルールや fluid 探索を実装しない。

`TntService.advance` は通常の fuse 更新を commit する。起爆時は `ExplosionPlan` と一意な `planRevision` を
`DetonationPlanned` として返し、状態をまだ commit しない。呼び出し側は `{ id, planRevision }` と任意の entity
owner candidates を `commitDetonation` に渡す。service は coordinator gate 内の現在 snapshot から対象 TNT
だけを terminal にした state を作り、関連 entity state と破壊 block を AIR にする write を一つの coordinator
commit に束ねる。plan の revision が古い場合は conflict として commit しない。成功後に同じ explosion effects
を別経路で再適用しない。block reader が throw した場合は `TntServiceFailure` の
`block-reader-failed` として返し、world revision と TNT state は変わらない。

### チャンクダーティ通知は mc-worldgen のものになった

これは長らく本リポジトリの最優先項目として挙がっていた（mc-render の `WorldRenderer` が
着手できない直接の原因だった）。**設計されたが、ここではない。**

plan.md §3.8 の公開 API 文が挙げる「チャンクダーティ通知」は、
§3.7 が mc-worldgen に与える `ChunkManager`（ロード / アンロード / **ダーティフラグ**）と
両立しない。フラグと通知を別リポジトリに置くと、worldgen → sim のエッジが無い（循環になる）以上、
mc-sim 側は毎フレーム全チャンクを走査するしかなくなる。

決着は `ChunkStore`（`@nerima-games/mc-worldgen/ChunkStore`）で、
`subscribeDirty` が「前回見て以降に変わったチャンク」を購読者ごとに返す。
mc-render は plan.md §2.1 に既にある `render → worldgen` エッジで直接購読し、
**mc-sim の公開 API はこの件で 1 つも増えない**（plan.md §8 の第 2 リスクに照らすと、これは利得である）。

詳細と、逆の選択のコストは `mc-worldgen/docs/public-api.md` §6。
本リポジトリ側の判断根拠は [responsibility.md](./responsibility.md) §3.3。

## 6. 公開面と配布物

公開ソースの入口は `src/index.ts` であり、配布物の入口は `package.json` の `exports` が指す
`dist/index.js` と `dist/index.d.ts` である。公開面の変更は、個別のロックファイルではなく
ソース・パッケージ宣言・生成された配布物を同じ変更単位で確認する。

| 確認対象 | 実施内容 |
| --- | --- |
| 公開型 | `pnpm typecheck` で source / test / preview の 3 プロジェクトを型検査する。検査のみで emit はしない |
| 実行時入口 | `pnpm build` が `dist/index.d.ts` と ESM 実行物を生成し、Node 24 から `dist/index.js` を import する |
| Effect service | Verify the public `Context.Service` and `Layer` declarations and their composition |
| 挙動 | `pnpm test` と `pnpm test:coverage` で純粋な遷移・サービス境界・統合シナリオを検査する |
| 依存境界 | `package.json` の直接依存、静的 import、TypeScript の型検査で所有パッケージを確認する |

### 6.1 Effect サービスの公開契約

`PlayerService`, `InventoryService`, `TimeService`, and similar services publish named
`Context.Service` tags and Layers. `EntityManager` publishes a generic `entityManagerTag<S>` and
`EntityManagerLayer<S>` using a stable service key because the host chooses its behavior payload
type. Both forms make the tag identifier and service value type part of the public contract.

### 6.2 宣言と挙動の役割分担

宣言の破綻は `pnpm typecheck` と `pnpm build` が捕捉し、実行時のモジュール解決は Node 24 の
公開入口 import で確認する。境界値、状態遷移、保存復元、サービス合成の回帰はテストが捕捉する。
いずれか一方を公開 API の証拠にしない。

公開面を変える変更では `src/index.ts`、`package.json` の `exports`、生成された
`dist/index.d.ts` / `dist/index.js` の差分と、上表の検査結果を同じ変更単位でレビューする。

## 7. EntityManager —— エンティティ台帳

plan.md §3.8 が責務文の**先頭**に置き、§5 の表が初回コミットから
「着手前に本書へ追記すること」付きで空けていた枠。本節がその追記である。
節番号が §6 の後ろなのは、§5 / §6 が他 5 ファイルから参照されているためで、
順序ではなく参照の安定を採った（`docs/versioning.md` §3-4、`README.md`、
`docs/testing.md`、`docs/architecture.md`、`docs/responsibility.md`）。

```typescript
// domain/entity.ts —— 純粋・全域・クロック無し
type EntityId   = string & Brand.Brand<'EntityId'>     // 'e:0'
type EntityKind = string & Brand.Brand<'EntityKind'>   // 'creeper'（**開いた**型。§7-2）

type EntityState<S> = {
  readonly feetPosition: Position     // 足元原点。命名で座標規約を運ぶ（DN-10）
  readonly healthPoints: number
  readonly behaviour: S               // ルール層の値。mc-sim は中を読まない（§7-1）
}
type Entity<S>      = EntityState<S> & { readonly id: EntityId; readonly kind: EntityKind }
type EntityRoster<S> = { readonly entities: ReadonlyArray<Entity<S>>; readonly nextSerial: number }

type EntityTransition<S> =
  | { readonly _tag: 'Unchanged' }                                  // 同じオブジェクトを再利用
  | { readonly _tag: 'Changed'; readonly state: EntityState<S> }
  | { readonly _tag: 'Despawned' }
type EntityStep<S, A> = { readonly transition: EntityTransition<S>; readonly emit: A | undefined }

const spawnEntity:    <S>(roster, request: SpawnRequest<S>) => SpawnOutcome<S>
const despawnEntity:  <S>(roster, id: EntityId) => DespawnOutcome<S>
const findEntity:     <S>(roster, id: EntityId) => Entity<S> | undefined
const countOfKind:    <S>(roster, kind: EntityKind) => number
const sweepRoster:    <S, A>(roster, step: (e: Entity<S>) => EntityStep<S, A>) => SweepOutcome<S, A>
const normaliseRoster: <S>(roster, repairBehaviour?: BehaviourRepair<S>) => NormaliseRosterOutcome<S>
const mintEntityId / serialOfEntityId / isEntityId / isEntityKind / emptyRoster
const UNCHANGED / DESPAWNED / changed

// application/entity-manager.ts
type EntityManagerApi<S> = {
  readonly spawn:       (request: SpawnRequest<S>) => Effect.Effect<Entity<S>>
  readonly despawn:     (id: EntityId) => Effect.Effect<boolean>
  readonly entities:    Effect.Effect<ReadonlyArray<Entity<S>>>        // ゼロコピー。§7-3
  readonly find:        (id: EntityId) => Effect.Effect<Entity<S> | undefined>
  readonly count:       Effect.Effect<number>
  readonly countOfKind: (kind: EntityKind) => Effect.Effect<number>
  readonly sweep:       <A>(step: (e: Entity<S>) => EntityStep<S, A>) => Effect.Effect<ReadonlyArray<A>>
  readonly snapshot:    Effect.Effect<EntityRoster<S>>
  readonly restore:     (roster: EntityRoster<S>) => Effect.Effect<RosterRepair>   // §7-4
  readonly reset:       Effect.Effect<void>
}
const ENTITY_MANAGER_TAG_KEY = '@nerima-games/mc-sim/EntityManager'
const entityManagerTag:   <S>() => Context.Service<EntityManager, EntityManagerApi<S>>
const makeEntityManager:  <S>(initial?, repairBehaviour?) => Effect.Effect<EntityManagerApi<S>>
const EntityManagerLayer: <S>(initial?, repairBehaviour?) => Layer.Layer<EntityManager>
```

### 7-0 なぜ今これが要るのか —— mx-gameplay が書き残した理由

mx-gameplay の `domain/mob/` には**完成したクリーパーのルールが 4 本**ある
（導火線・爆風・スポーン条件・ドロップ）。`gameplay:entities` stage はその 4 本を
**1 本も呼んでいない**。`mx-gameplay/stages/registration.ts:230-246` が理由を書いている:

> THE CREEPER IS NOT RUN HERE, AND THE REASON IS THE POINT. [...] Running them
> would need something to iterate over: a roster of mobs with positions and
> health, and a way to ask how far each one is from the player. That is state, it
> has to survive a save/load round trip, and by the test in this file's header it
> therefore belongs to mc-sim.
>
> A local `Ref<Map<MobId, CreeperFuse>>` here would run today and would be the
> same mistake as the `timeOfDaySecs` Ref this file used to hold: a second owner
> of a noun, diverging from the one that gets saved.

plan.md §7 の「状態管理は sim、AI/スポーン/ドロップのルールは gameplay」と
[responsibility.md](./responsibility.md) §3.1 の「Mob という存在がいて座標と体力を持つ」が
そのまま本節の範囲である。**Mob の挙動は 1 行も入っていない。**
`domain/entity.ts` に `'creeper'` という文字列は 1 つも無く、`countOfKind` は
呼び出し側が渡した文字列を比較するだけである（DN-11）。

### 7-1 `CreeperFuse` を「知らないまま」運ぶ —— 型引数

mx-gameplay の `CreeperFuse` は明示的に**ホストが保持して返す値**として設計されている
（`creeper-fuse.ts`: 「No `Ref`, no map from entity to fuse [...] the CREEPER is
saved state (mc-sim's)」）。したがって mc-sim は**名指しできない値**を持つ必要がある。
mx-gameplay を import することはできない（逆向きの依存は循環になる）し、
「これはクリーパーだから」と分岐することもできない（DN-11 の境界）。

素直な綴り 2 通りはどちらも同じ方向に間違っている。

| 案 | 何が壊れるか |
| --- | --- |
| `behaviour: Record<string, unknown>` / `unknown` | **型が消える。** mx-gameplay 側の読み出しが全部キャストになり、それは `ItemId = string` が作った「間違いようがないので正しくもなれない型」（`application/inventory-service.ts`）そのもの |
| 挙動の閉じた union を**ここで**宣言 | mc-sim が Mob ロスタの第 2 の所有者になる。mx-gameplay が Mob を 1 種類足すたびに mc-sim の公開面が変わる —— plan.md §8 の第 1 リスクを、意見を持てないリポジトリが駆動する |

採ったのは**型引数**である。`Entity<S>` が `S` を運び、本モジュールのすべての関数が
`S` に対して parametric で、`S` に対して行う操作は「入れる」「そのまま返す」
「ロード時にホスト自身の修復関数へ渡す」の 3 つしかない。
ホストは `S` を 1 度だけ —— 両リポジトリが同時に見える唯一の場所で —— 具体化し、
mx-gameplay はキャストもアダプタも無しで `CreeperFuse` を読み書きする。
`test/entity.test.ts` は無知そのものを固定する: mc-sim が解釈しうるフィールドを 1 つも持たない値が、
spawn / sweep / snapshot / restore を**参照同一性のまま**通り抜ける。

`EntityManager` uses a generic factory instead of a named service class because a class cannot make
its service key generic. `Context.Service<EntityManager, EntityManagerApi<S>>(KEY)` separates the
context identity (`EntityManager`, which has no type parameter and appears in every `R`) from the
service value type (which carries `S`). Effect resolves services by the stable key, so every
instantiation names the same service.

これは依存パッケージの型をローカルで再宣言することによる形の不一致とは**別物**である。
ローカルのミラーを許すと、少ないフィールドの Layer が別の Tag を満たし、
欠けたフィールドが `undefined` になる。こちらはどの具体化もメソッドも引数も同一で、
違うのは **mc-sim が決して読まないフィールドの静的な型だけ**である。
間違った `S` を選んだ消費者が得るのは「自分で誤って説明した値」であり、
それは `unknown` 経由のキャストと同じ帰結で、違いは選択が 1 か所
（ホストの `EntityManagerLayer<S>()`）に書き下されていることである。

### 7-2 ID の設計 —— ブランデッド文字列と、**保存されるカウンタ**

`EntityId` は `Brand.refined` の非空白文字列で、`mc-kernel/domain/identifiers.ts` の
`WorldId` / `StageId` と**同じ形・同じ refinement** である。数値 ID ではなく文字列なのは
永続化境界で 2^53 の問題を持ち込まないためで、ブランドが付いているのは
「無関係な文字列を数種類持っている」唯一のフィールドだからである。

**kernel の語彙ミラーには入れていない。** kernel の `identifiers.ts` に
エンティティ ID は無い。台帳が mc-sim のものである以上、その鍵も mc-sim のものである
—— kernel が kernel 側の理由で公開する日までは（`ItemType` のときと同じ順序）。

**`EntityRoster.nextSerial` はセーブされる状態の一部である。これが「ID がセーブを生き延びる」の実体である。**
毎回 0 から採番する台帳は、ロード直後の新しい Mob に `e:1` を再発行する ——
セーブが既に `e:1` を持っているのに。同じ ID の 2 体は `findEntity` から片方しか見えず、
もう片方は despawn 不能になる。参照実装で最も高くついたシングルトンのバグ
（"Player already exists"、`packages/entity/application/player-service.ts:15-18`）の、
名前を数字に替えた形である。

採番は**乱数ではない**。`Math.random()` が無い理由は `Date.now()` が無い理由と同じで（DN-12）、
plan.md §5.1-3 が参照実装のテストをオラクルとして使う前提に決定性を置いているためである。
カウンタは再現するが UUID は再現しない。

### 7-3 反復はホットパスである —— `entities` はゼロコピー、無風の sweep は無音

`gameplay:entities` は**毎フレーム全 Mob**を走る。plan.md §5.2 は 1 節まるごとが
フレーム毎のアロケーションの話であり、ここは公開面がそれを取り消せる場所である。
契約は実装詳細ではなく**性質**として書いてあり、テストは時間ではなく**参照同一性**を assert する。

- `entities` は台帳が持っている**その配列**を返す。コピーも `Array.from` も投影も無い。
  書き込みを挟まない 2 回の読みは、同じ配列・同じオブジェクトを返す。
- `Unchanged` のエンティティは**同じオブジェクトが結果に入る**。1 体だけ変えた sweep の後、
  他の 999 体は `toBe` で同一である（レンダラとネットワーク差分が参照比較できる）。
- **何も変わらず何も emit しなかった sweep は、引数の roster をそのまま返し、配列を 1 本も作らない。**
  結果配列は最初に実際に変わったエンティティで初めて生成され、変わらなかった前半から作られる。
  無風のフレーム —— 全員 Dormant、プレイヤーは遠く —— のコストは Mob 1 体あたり
  クロージャ呼び出し 1 回だけである。これは mx-gameplay が 1 階層上で DN-GP-1 に対して
  やっていること（「An idle tick stops HERE, without touching the store」）と同じ規律である。

`find` は線形である。Map を併置すれば O(1) になるが**書き込みのたびに第 2 の構造を作る**ことになり、
参照実装が敵対 Mob を 16 体で打ち切っている（`MAX_HOSTILE_COUNT`）台帳に対して、
フレーム上のパスでアロケーションを払ってフレーム外のパスを速くすることになる。
索引は「検討して作らなかった」ものであり、`domain/entity.ts` に再検討の引き金ごと書いてある。

**書き込み口は `sweep` 1 本だけである。** `moveTo` も `damage` も `setBehaviour` も無い。
第 2 の書き込み口は不変条件を守る場所が 2 か所になることであり、しかも爆風の場合は
「半径内の全エンティティにダメージ」＝ 1 パスであって N 回の原子更新ではない。
1 体だけの更新は `sweep` の中で id を見ればよく、触らなかったエンティティのコストはゼロである。

### 7-4 `restore` は全域 —— そして**修復が修復対象を再生産しかけた**

`normaliseInventory` / `normaliseTimeState` と同じ判断である。セーブはバージョン境界を跨いで届き、
それは異常ではなく通常であり、直せるフィールドでワールドロードを失敗させると
**直せるセーブが開けないセーブになる**。エラーチャネルは無く、代わりに何を変えたかが
`RosterRepair` として返る（`InventoryService.restore` が `leftover` を返すのと同じ判断）。

修復は 5 つ。

1. **入れ物。** `entities` が無い / 配列でない → 空。穴や `null` は飛ばす。
2. **kind。** 非空白文字列でなければ**エンティティごと捨てて `discarded` に数える**。
   唯一修復不能なフィールドである —— 既定の kind は「mc-sim が Mob を発明する」ことにしかならない。
3. **座標と体力。** 値に修復する。**捨てない。** 大きさを持たない座標は 0 になる ——
   `domain/time-of-day.ts` の `clampFraction`（「大きさを持たない値は 0 = 真夜中。実在する瞬間であることが効く」）
   と同じ論法である。逆（`NaN` の Mob を捨てる）を採らなかったのは、`NaN` があらゆる距離判定を
   false にするため、起爆範囲からも despawn 半径からも見えない**不死で到達不能な Mob** になるからで、
   原点に立っている Mob は少なくとも**目で見える間違い**である。
4. **ID。** 空白の ID と、同じセーブ内で既に使われた ID は**採番し直して `reidentified` に数える**。
   本モジュールが採番していない ID でも一意なら**触らない** —— 他ビルドの `'creeper-7'` は
   鍵として完璧に機能し、改名はロードが守ろうとしている参照そのものを壊す。
5. **カウンタ。** 保存された値が何であれ、結果の `nextSerial` は存在するどの採番済み serial よりも大きい。

**修復 5 は 2 度読む必要があった。** [testing.md](./testing.md) §3.0.1 が記録している
「修復関数が SIM-1 を再生産していた」には、ここに正確な相似形がある:
修復 4 の採番には serial が要る → 素直な供給源は保存された `nextSerial` →
その `nextSerial` は**いま修復しているファイルのフィールド**である。
信じると、`nextSerial: 0` と書いてある切り詰められたセーブの重複 `e:0` は `e:0` に採番し直され、
**修復が取り除くはずの衝突をそのまま出力しながら `reidentified: 1` と報告する。**
だからカウンタは、何かが採番するより**先に**、実際に存在する ID の上で確定する。
`test/entity.test.ts` は両方を固定する ——「カウンタが嘘のセーブを修復しても衝突しない」と、
「修復済みを修復すると 0 を報告する」（不動点であること。将来の修復が不動点でなければ落ちる）。

**コンストラクタも同じ修復を通る。** `makeInventoryService` がスロット数で塞ぎ、
`makeTimeService` が後から日長で塞いだ穴と同じである（§3.0.1）: `XxxLayer(loadedState)` は
ホストがロード済みワールドを渡す自然な形であり、`restore` だけを守ると別の入口が空く。

### 7-5 ホストがやること —— クリーパーを動かすための呼び出し列

`simModule` には**まだ入れていない**。`stages/registration.ts` が `InventoryService` を
`simModule.layers` に入れている理由（mc-compose の `docs/e2e-triage.md` §4.3 が計測した
「2 リポジトリが共有するサービスを組み立てる場所が 1 つでないと何が起きるか」）は
1 語残らずここにも当てはまるが、`simModule` は `const` であり `S` は**ホストの選択**である。
既定値を出荷することは `BehaviourRepair` の無い `EntityManagerApi<unknown>` を出荷することであり、
その隣に自分の型付き Layer を merge したホストは、モジュール契約に従ったつもりで
§4.3 が計測した 2 インスタンスの欠陥を作る。**どのホストにとっても誤っている既定値は、既定値が無いより悪い。**
`simModule` が型引数を持つかどうかは配線の段の判断であり、公開面の破壊的変更なので、
計測できるホストができてから採るべきである。

The host includes `simModule.layers` and `EntityManagerLayer` in the same `Layer.merge`, then
provides the Effect with that combined Layer.

```typescript
// 1. 世界を組む —— roster は sim の他のサービスと同じ 1 回の provide の中で建てる
const world = Layer.merge(simModule.layers, EntityManagerLayer<CreeperFuse>())

// 2. gameplay:entities の中身（mx-gameplay 側。mc-sim は 1 行も書かない）
const roster = yield* entityManagerTag<CreeperFuse>()
const player = yield* PlayerService
const feet   = (yield* player.pose).feetPosition

const blasts = yield* roster.sweep<Explosion>((entity) => {
  if (entity.kind !== CREEPER_KIND) {
    return { transition: UNCHANGED, emit: undefined }        // 触らない = 無コスト
  }
  const senses = { distanceToTargetBlocks: distance(entity.feetPosition, feet) }
  const step   = stepCreeperFuse(entity.behaviour, senses, dt)   // ← mx-gameplay の既存ルール
  return {
    transition: step.fuse === entity.behaviour
      ? UNCHANGED
      : changed({ ...entity, behaviour: step.fuse }),
    emit: step.explosion,
  }
})

// 3. 爆発の発生条件は mx-gameplay。汎用爆風を計画し、ホストが一括適用する
for (const blast of blasts) { /* planExplosion(...) → applyExplosionPlan(plan, commit) */ }

// 4. スポーン: canHostileSpawnAt(candidate) が Spawn を返し、かつ
//    (yield* roster.countOfKind(CREEPER_KIND)) < MAX_HOSTILE_COUNT のときだけ
yield* roster.spawn({ kind: CREEPER_KIND, feetPosition, healthPoints: 20, behaviour: DORMANT_FUSE })

// 5. ドロップ: rollMobDrops(CREEPER_DROPS, kill, rollsFor) → inventory.add(...)
//    そのあと roster.despawn(id)（あるいは同じ sweep の中で DESPAWNED）
```

`mx-gameplay/domain/mob/` は**この配線で 1 行も変わらない。**
`hostile-spawn.ts` のヘッダが「HOW MANY（`MAX_HOSTILE_COUNT = 16` against a live census）は
mc-sim と一緒に到着する」と書いているものが `countOfKind` であり、
`stages/registration.ts` が「this stage grows a loop」と書いているループが `sweep` である。

### 7-6 いま入れていないもの

| 繰り延べ | いまどう見えるか |
| --- | --- |
| `EntityKind` の閉じたロスタ | **開いた**ブランデッド文字列。kernel が `EntityType` を公開する日に別名 1 本の付け替えになる。ここで発明すれば「推測されたロスタ」を 3 度目にやることになり、しかも plan.md §3.11 が Mob の同一性をルール層に置いている以上、見えないリポジトリの代わりに推測することになる |
| 最大体力 / 当たり判定 / 移動速度 | 無い。kind ごとの定数はルール層のもので、表をミラーすれば mc-sim が「クリーパーとは何か」を知る商売に戻る |
| `find` の索引 | 線形のまま（§7-3） |
| ドロップアイテム / 経験値オーブのエンティティ | §5 の表に残っている。台帳自体は kind を選ばないので、`EntityKind('dropped_item')` として**今日でも入る** —— 入っていないのは「落ちたアイテムがどう振る舞うか」がルールだからである |
| `simModule` への同梱 | §7-5 |

## 8. 爆発計画

**爆発計画 API の破壊的変更。** `domain/explosion.ts` が爆発を計画し、
`domain/primed-tnt.ts` が fuse の進行と爆発計画を組み合わせる。両 API は不正な値を成功値へ
置き換えず、型付き検証失敗を返す。旧 API からの非互換点は次のとおりである。

- **同一 seed の破壊パターンが変わる**(旧 xorshift ハッシュ → `Math.sin` ベースの
  ハッシュ)。保存済み seed をリプレイして同一の破壊結果を期待するホスト・fixture は影響を受ける。
- `planExplosion` / `applyExplosionPlan` のジェネリック `<S>`（`ExplosionRequest<S>` /
  `ExplosionCommit<E, R>` 込み）が消え、非ジェネリックになった。
- `applyExplosionPlan` / `applyPrimedTntPlan` の `commit` は
  `Effect.Effect<void, E, R>` を返す契約から `void` を返す**同期関数**に変わった。
  host はもう `yield*` せず、`Ref.modify` などの中で `commit` を直接呼ぶ。
- `PrimedTntState` の判別フィールドは `_tag: 'Primed' | 'Detonated'` から
  `kind: 'primed' | 'detonated'` に変わった（下記 §8.1）。
- `primeTnt` の `fuseSecs` は必須引数から省略可能引数になった（下記 §8.1）。

`domain/explosion.ts` は、ブロックの読み取り面から破壊対象・エンティティへのダメージ・
ノックバックを計画する。ブロック ID の変換には `explosionBlockOf` を使う。

```typescript
type ExplosionBlock =
  | { readonly kind: 'air' }
  | { readonly kind: 'block'; readonly resistance: number; readonly destructible: boolean }

declare const explosionBlockOf: (
  blockId: BlockId,
  options: { readonly blueSkull: boolean },
) => Result.Result<ExplosionBlock, BlockRegistryResolutionFailure | ExplosionValidationFailure>

type ExplosionPower = number & Brand.Brand<'ExplosionPower'>
declare const ExplosionPower: Brand.Constructor<ExplosionPower>
type ExplosionBlockReach = number & Brand.Brand<'ExplosionBlockReach'>
declare const ExplosionBlockReach: Brand.Constructor<ExplosionBlockReach>
declare const explosionBlockReach: (power: ExplosionPower) => ExplosionBlockReach

type ExplosionBlockReader = (
  position: ExplosionBlockPosition,
) => ExplosionBlock | undefined

type ExplosionLimits = {
  readonly maxVisitedBlocks: number
  readonly maxRaySteps: number
  readonly maxAffectedEntities: number
}

declare const DEFAULT_EXPLOSION_LIMITS: ExplosionLimits

type ExplosionEntity = {
  readonly id: EntityId
  readonly feetPosition: Position
}

type ExplosionRequest = {
  readonly center: Position
  readonly radius: number
  readonly seed: number
  readonly blocks: ExplosionBlockReader
  readonly entities: ReadonlyArray<ExplosionEntity>
  readonly limits?: Partial<ExplosionLimits>
}

type ExplosionValidationFailure = Readonly<{
  readonly _tag: 'ExplosionValidationFailure'
  readonly path: string
  readonly reason: string
}>

declare const MAX_EXPLOSION_RADIUS = 64

declare const validateExplosionRequest: (
  request: ExplosionRequest,
) => Result.Result<void, ExplosionValidationFailure>

declare const planExplosion: (
  request: ExplosionRequest,
) => Result.Result<ExplosionPlan, ExplosionValidationFailure>

type ExplosionCommit = (mutation: ExplosionMutation) => void

declare const applyExplosionPlan: (
  plan: ExplosionPlan,
  commit: ExplosionCommit,
) => void
```

`radius` は爆発の威力であり、有限の 0 以上 `MAX_EXPLOSION_RADIUS` 以下でなければならない。
`explosionBlockReach(ExplosionPower(radius))` はブロック破壊が届く距離を `ExplosionBlockReach` で返す。威力 0 の場合は -0.3 を返す。
ホストは正の威力に対して事前読み取りの範囲に使える。
中心座標と seed は有限値で、seed の絶対値は `Number.MAX_SAFE_INTEGER` 以下である。
中心座標と到達距離は安全なブロック座標の範囲に収まる必要がある。
`validateExplosionRequest` と `planExplosion` は不正な入力を `Failure` として返す。

`explosionBlockOf` は未知の ID を失敗として返す。青いウィザーの頭蓋骨では `blueSkull: true` を渡す。
`blueSkull: true` は水と溶岩を含むブロックの耐性に上限 0.8 を適用する。岩盤と End ポータル、枠、ゲートウェイは破壊しない。
水没したブロックの状態はこの変換では扱わない。

`planExplosion` は同じ seed と入力に同じ結果を返す。光線は空気では耐性を引かず、ブロックでは
`(resistance + 0.3) * 0.3` を引く。reader が `undefined` を返すセルで光線を止める。
空気、未ロード、破壊不可のセルは破壊対象に含めない。

`planExplosion` が `Failure` を返した場合、呼び出し側は `applyExplosionPlan` を呼ばない。

計算量は `maxVisitedBlocks`・`maxRaySteps`・`maxAffectedEntities` で制限できる。
`maxVisitedBlocks` は読んだ異なるセルの数、`maxRaySteps` は光線 1 本あたりのステップ数である。
上限に達した計画は `truncated: true` を返すため、ホストは適用・延期・破棄を明示的に選べる。

計画と適用は分離されている。`applyExplosionPlan` は完成済みの `ExplosionMutation` を
`commit` に **1 回だけ、同期的に**渡し、`ChunkStore` や entity roster を個別には変更しない。
原子性とロールバックは具体的な保存先を所有するホストの責務であり、host は自分の
`Ref.modify` や Effect の中から `commit` を直接呼ぶ（`Effect` の `E` / `R` はもう関与しない）。

**`commit` は throw しない同期関数でなければならない。** この API は失敗を型付き結果として返さず、
部分適用を取り消す機構も持たない。爆発 mutation を不可分に適用できるホストの更新境界だけを渡す。

### 8.1 Primed TNT

`domain/primed-tnt.ts` は host 所有の fuse snapshot を 1 要求あたり最大
`MAX_TNT_FUSE_ADVANCE_SECS`（10）秒だけ進め、起爆時に `domain/explosion.ts` の計画を返す。

```typescript
type PrimedTntState =
  | { readonly kind: 'primed'; readonly remainingFuseSecs: number }
  | { readonly kind: 'detonated' }

declare const DEFAULT_TNT_FUSE_SECS = 4

declare const MAX_TNT_FUSE_ADVANCE_SECS = 10

type PrimedTntRequest = Omit<ExplosionRequest, 'limits'> & {
  readonly state: PrimedTntState
  readonly deltaTimeSecs: number
  readonly limits?: Partial<ExplosionLimits>
}

type PrimedTntValidationFailure = Readonly<{
  readonly _tag: 'PrimedTntValidationFailure'
  readonly path: string
  readonly reason: string
}>

type PrimedTntFailure = PrimedTntValidationFailure | ExplosionValidationFailure

declare const primeTnt: (
  fuseSecs?: number,
) => Result.Result<PrimedTntState, PrimedTntValidationFailure>

declare const planPrimedTnt: (
  request: PrimedTntRequest,
) => Result.Result<PrimedTntPlan, PrimedTntFailure>

type PrimedTntCommit = (mutation: PrimedTntMutation) => void

declare const applyPrimedTntPlan: (
  plan: PrimedTntPlan,
  commit: PrimedTntCommit,
) => void
```

`primeTnt`の`fuseSecs`は省略可能で、省略時は`DEFAULT_TNT_FUSE_SECS`（4秒）。負数または非有限値を
渡すと`PrimedTntValidationFailure`を返す。

`planPrimedTnt`はfuseの残り時間とdeltaが有限かつ非負であることを検査する。中心座標、radius、
seedも進行前に検査する。いずれかが不正なら`PrimedTntFailure`を返し、呼び出し側は状態をcommitしない。
fuseが尽きたときだけ`planExplosion`を呼び、終端状態（`kind: 'detonated'`）への再入力では二度目の爆発を
生成しない。上限を超えた時間は`deferredSecs`として返す。

`applyPrimedTntPlan` は `expected` snapshot、次の fuse 状態、任意の爆発 mutation を
一つの `PrimedTntMutation` に束ね、`commit` を **1 回だけ、同期的に**呼ぶ。`explosion`
フィールドは、その呼び出しで実際に起爆した（`plan.explosion` が存在する）ときだけ含まれる。
host は同じ更新単位（`Ref.modify` など）の中で `expected` を比較してから、
TNT entity の更新または除去と block/entity effects を一括適用する。

この低レベル関数を直接使う host は、§8 と同じく `commit` を throw しない同期関数にし、TNT state と
爆発 mutation を同じ不可分の更新境界で適用できる場合にだけ呼ぶ。シミュレーション coordinator と統合する場合は、上記の
`TntService.commitDetonation` が worldgen block state、owner revisions、entity owner changes を一緒に commit する。

## 9. Projectile

**破壊的変更。** `domain/projectile.ts` は矢専用だった API（`launchArrow` / `stepArrow` /
`Arrow` / `ArrowLaunch`）を撤去し、`@nerima-games/mc-physics` の汎用 projectile エンジンへの
re-export に置き換わった。旧シグネチャは存在しないため、呼び出し側はコンパイルエラーになる。

| 旧（撤去） | 新 |
| --- | --- |
| `launchArrow(launch)` | `launchProjectile(launch)` |
| `stepArrow(state, dt, world)` | `stepProjectile(state, dt, world, ARROW_PROFILE)` |
| `Arrow` | `Projectile` |
| `ArrowLaunch` | `ProjectileLaunch` |
| `ProjectileStep.arrow` | `ProjectileStep.projectile`（フィールド名も変更） |

```typescript
type ProjectileProfile = {
  readonly gravity: number
  readonly airDrag: number
  readonly waterDrag: number
  readonly maxLifetimeSeconds: number
  readonly shooterGraceSeconds: number
}

declare const ARROW_PROFILE: ProjectileProfile
declare const SNOWBALL_PROFILE: ProjectileProfile
declare const EGG_PROFILE: ProjectileProfile
declare const TRIDENT_PROFILE: ProjectileProfile

type ProjectileLaunch = {
  readonly position: Position
  readonly yawRadians: number
  readonly pitchRadians: number
  readonly speed: number
  readonly shooterId?: string
}

type Projectile =
  | { readonly position: Position; readonly velocity: Position; readonly ageSeconds: number; readonly shooterId?: string; readonly state: 'flying' }
  | { /* 同上のフィールド */ readonly state: 'stuck'; readonly hit: ProjectileHit; readonly recoverable: boolean }
  | { /* 同上のフィールド */ readonly state: 'despawned'; readonly reason: 'invalid' | 'lifetime' | 'world' | 'entity-hit' }

type ProjectileStep = { readonly projectile: Projectile; readonly hit?: ProjectileHit }

type ProjectileEntity = { readonly id: string; readonly bounds: AABB }

declare const launchProjectile: (launch: ProjectileLaunch) => Projectile
declare const stepProjectile: (
  state: Projectile,
  dt: number,
  world: ProjectileWorld,
  profile: ProjectileProfile,
) => ProjectileStep
```

`launchProjectile` の運動学はプロファイルに依存しない —— 初速は yaw/pitch/speed だけから決まる。
プロファイル（重力・空気抵抗・水中抵抗・最大寿命・射手の無敵猶予）は `stepProjectile` の呼び出しごとに
渡すので、同じ関数で矢・雪玉・卵・トライデントを表現できる。`ARROW_PROFILE` は
`@nerima-games/mc-kernel` の `ARROW_GRAVITY` / `ARROW_AIR_DRAG` / `ARROW_WATER_DRAG` /
`ARROW_MAX_LIFETIME_SECONDS` / `ARROW_SHOOTER_GRACE_SECONDS` とビット単位で一致することを
`test/projectile.test.ts` が固定する。

`domain/projectile.ts` はこれとは別に、mc-sim 自身が持つ `raycastArrowBlock` を今回の
移行でも変えずに提供する。DDA の詳細を隠して、始点・終点・「このブロックは遮蔽するか」の
述語から最初の遮蔽ボクセルを解決するユーティリティである。

```typescript
type ArrowBlockImpact = { readonly distance: number; readonly point: Position }
type IsArrowBlocker = (x: number, y: number, z: number) => boolean
declare const raycastArrowBlock: (
  from: Position,
  to: Position,
  isBlocking: IsArrowBlocker,
) => Option.Option<ArrowBlockImpact>
```

## 10. Effect result Schemas

The root barrel exports Effect Schemas for public operation results and their declared error unions. Property tests decode both channels with these Schemas. Newly exported result Schemas are listed by owning module. `TimeStateSchema` validates time snapshots; `Time.advance` returns `void` and has no result value to decode. Names ending in `ErrorSchema`, `FailureSchema`, or `ValidationErrorSchema` describe error channels, while success and outcome Schemas describe successful values.

| Module | Exported Schemas |
| --- | --- |
| `application/autosave` | `AutoSaveScheduleSchema`, `AutoSaveDaemonSchema`, `InvalidAutoSaveIntervalSchema` |
| `application/bucket-service` | `BucketServiceErrorSchema`, `BucketUseOutcomeSchema` |
| `application/container-service` | `EnderStorageSnapshotSchema`, `ContainerStorageSnapshotSchema` |
| `application/core` | `CoreTickRunTickSuccessSchema`, `makeCoreTickErrorSchema` |
| `application/crop-service` | `CropServiceAdvanceByBoneMealSuccessSchema`, `CropServiceAdvanceSuccessSchema`, `CropServiceCropAtSuccessSchema`, `CropServiceMatureYieldsErrorSchema`, `CropServiceMatureYieldsSuccessSchema`, `CropServiceNoFailureSchema`, `CropServicePlantSuccessSchema`, `CropServiceRemoveSuccessSchema`, `CropServiceResetSuccessSchema`, `CropServiceRestoreSuccessSchema`, `CropServiceSnapshotSuccessSchema`, `CropServiceValidationErrorSchema` |
| `application/equipment-service` | `EquipmentServiceDamageSuccessSchema`, `EquipmentServiceEquipSuccessSchema`, `EquipmentServiceNoFailureSchema`, `EquipmentServiceResetSuccessSchema`, `EquipmentServiceRestoreSuccessSchema`, `EquipmentServiceSnapshotSuccessSchema`, `EquipmentServiceSwapSuccessSchema`, `EquipmentServiceUnequipSuccessSchema`, `EquipmentServiceValidationErrorSchema` |
| `application/fishing-service` | `FishingServiceBiteSuccessSchema`, `FishingServiceCastSuccessSchema`, `FishingServiceErrorSchema`, `FishingServiceReelSuccessSchema`, `FishingServiceSnapshotSuccessSchema` |
| `application/goal-progress-service` | `GoalProgressSubscriberCapacitySchema` |
| `application/hopper-service` | `HopperCooldownOutcomeSchema`, `HopperCooldownTicksSchema`, `HopperServiceErrorSchema`, `HopperServiceSnapshotSchema`, `HopperTransferOutcomeSchema` |
| `application/intent-queue` | `IntentQueueEnqueueFailureSchema` |
| `application/player-service` | `PlayerServiceLookErrorSchema`, `PlayerServiceLookSuccessSchema` |
| `application/projectile-service` | `EnderPearlImpactSchema`, `ProjectileLaunchOutcomeSchema`, `ProjectileServiceErrorSchema`, `ProjectileServiceFailureSchema`, `ProjectileServiceSnapshotErrorSchema`, `ProjectileServiceSnapshotSuccessSchema`, `ProjectileStepOutcomeSchema` |
| `application/replicated-state` | `ReplicatedBlockChangeSchema`, `WorldBlockPositionSchema`, `WorldBlockReadSchema`, `WorldReadSnapshotSchema`, `replicatedWorldDeltaSchema` |
| `application/save-coordinator` | `SaveCoordinatorRequestSaveSuccessSchema`, `SaveSnapshotConsistencyErrorSchema`, `saveCoordinatorRequestSaveErrorSchema` |
| `application/save-service` | `LoadSimulationSuccessSchema`, `SaveSimulationSuccessSchema`, `SimulationSaveErrorSchema` |
| `application/save-v3-migration` | `SimulationSaveV3MigrationSuccessSchema`, `simulationSaveV3MigrationErrorSchema` |
| `application/statistics-service` | `StatisticsServiceRecordErrorSchema`, `StatisticsServiceRecordSuccessSchema` |
| `application/tnt-service` | `TntAdvanceOutcomeSchema`, `TntDetonationCommitOutcomeSchema`, `TntPrimeOutcomeSchema`, `TntServiceErrorSchema`, `TntServiceFailureSchema`, `TntServiceSnapshotErrorSchema`, `TntServiceSnapshotSuccessSchema` |
| `application/vehicle-service` | `VehicleOperationErrorSchema`, `VehicleServiceDespawnSuccessSchema`, `VehicleServiceDismountSuccessSchema`, `VehicleServiceMountSuccessSchema`, `VehicleServiceNoFailureSchema`, `VehicleServiceOperationErrorSchema`, `VehicleServiceRestoreSuccessSchema`, `VehicleServiceSnapshotSuccessSchema`, `VehicleServiceSpawnSuccessSchema`, `VehicleServiceUpdateStateSuccessSchema`, `VehicleServiceUpdateTransformSuccessSchema`, `VehicleServiceUpdateVelocitySuccessSchema`, `VehicleServiceValidationErrorSchema`, `VehicleServiceVehiclesSuccessSchema`, `VehicleServiceVoidSuccessSchema` |
| `application/vitals-service` | `DamageOutcomeSchema`, `VitalsServiceNoErrorSchema`, `VitalsServiceVoidSchema` |
| `application/world-commit-coordinator` | `ChunkStoreRevisionSchema`, `WorldCommitCoordinatorErrorSchema`, `WorldCommitCoordinatorSnapshotErrorSchema`, `WorldCommitResultSchema`, `WorldWriteStaleActualRevisionSchema` |
| `domain/crop` | `CropLocationSchema`, `CropSnapshotSchema`, `CropStateSchema`, `CropTypeSchema`, `CropValidationErrorSchema` |
| `domain/entity-types` | `EntityHealthPointsSchema`, `EntityRosterRepairCountSchema`, `EntityRosterSchema`, `EntitySchema`, `EntitySerialExhaustedSchema`, `EntitySerialSchema`, `RosterRepairSchema` |
| `domain/equipment` | `DamageEquipmentResultSchema`, `DurabilitySchema`, `EquipmentItemFailureSchema`, `EquipmentItemSchema`, `EquipmentSchema`, `EquipmentSlotsSchema`, `EquipmentValidationErrorSchema` |
| `domain/fishing` | `FishingFailureSchema`, `FishingInvalidLootRollSchema`, `FishingInvalidStateSchema` |
| `domain/fixed-step` | `FixedStepAccumulatorSchema`, `FixedStepAdvanceSchema`, `FixedStepFailureSchema` |
| `domain/goal-progress` | `GoalIdSchema`, `GoalProgressCountSchema`, `GoalProgressEventSchema` |
| `domain/statistics` | `StatisticsRecordFailureSchema`, `StatisticsSchema` |
| `domain/time-of-day` | `TimeStateSchema` (existing public snapshot Schema) |
| `domain/vehicle` | `VehiclePositionSchema`, `VehicleSchema`, `VehicleSnapshotSchema`, `VehicleValidationErrorSchema`, `VehicleVelocitySchema` |
| `domain/vitals` | `FoodTickSignalSchema`, `VitalsSchema`, `VitalsViewSchema` |
| `domain/weather` | `WeatherSchema`, `WeatherStateSchema`, `WeatherValidationFailureSchema` |
| `domain/wither` | `WitherDamageResultSchema`, `WitherStateSchema`, `WitherStepFailureSchema`, `WitherStepSchema` |
| `stages/registration` | `SimPhysicsConfigErrorSchema`, `SimPhysicsStagesSchema` |

Schemas are strict decoders for the represented value. Constructors and snapshot-ingress functions that intentionally migrate older persisted shapes remain separate normalization paths; their retained entry points are listed in `docs/schema-decoder-audit.md`.

Function-valued service objects do not have a useful serializable Schema. Their property tests exercise operations and assert the resulting state, brands, ownership, ordering, and count invariants directly.

## 11. 目標の進捗イベント

`mx-gameplay` が目標（`goal.1` などの ID と定義）を所有する。mc-sim は依存の向きが逆なので ID を
import できず、中立の branded 型で運ぶ。`domain/goal-progress.ts` が値と schema、
`application/goal-progress-service.ts` が publish / subscribe の Effect サービスを公開する。

```typescript
type GoalId = string & Brand.Brand<'GoalId'>                            // 非空。メンバは持たない
type GoalProgressCount = number & Brand.Brand<'GoalProgressCount'>      // 非負の安全整数
type GoalProgressEvent = Readonly<{
  readonly _tag: 'GoalProgress'
  readonly goal: GoalId
  readonly current: GoalProgressCount
  readonly total: GoalProgressCount
}>   // done は current >= total で導出し、保存しない

type GoalProgressServiceApi = {
  readonly publish: (event: GoalProgressEvent) => Effect.Effect<void, Schema.SchemaError>
  readonly events: Stream.Stream<GoalProgressEvent>
}
```

`GoalProgressServiceLayer(capacity)` は `PubSub.bounded({ capacity, replay: 0 })` と
`Stream.fromPubSub` を使い、`publish` は `GoalProgressEventSchema` で検証してから配信する。capacity は
`GoalProgressSubscriberCapacity`（1..65536）の branded 値で、`GoalProgressSubscriberCapacitySchema`
が検証する。PubSub はスコープ終了時に shutdown する。

購読はストリームの実行時に始まり、購読前の履歴は再送しない。登録済みで受信を続ける購読者には、
投入されたイベントを投入順に届ける。配信対象は PubSub への投入時点で決まる。購読者の queue が満杯の
ときは `publish` が空きのできるまで待つ。フレーム処理が `publish` を待つ場合、その処理にも購読の
遅れが及ぶ。`publish` の完了は UI の処理完了を待たない。ホストは最初の発行前に購読を登録し、
終了時に購読を閉じる。これは kernel の閉じた `DomainEvent` とは別の、mc-sim が中立に名付ける
イベント経路である。
