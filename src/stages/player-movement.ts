import { Brand, Result } from 'effect'
import {
  BlocksPerSecond,
  BlockLength,
  BlocksPerSecondSquared,
  FootY,
  PLAYER_HALF_HEIGHT,
  PLAYER_HALF_WIDTH,
  DEFAULT_MOVEMENT_CONFIG,
  PerSecond,
  applyFluidMotion,
  advanceFallTracking,
  applyMovementFriction,
  applyMovementInput,
  applyCreativeFlightInput,
  centreOfFoot,
  footOfCentre,
  integrateBody,
  resolveBody,
  stepBody,
  toggleCreativeFlight,
  entityAABB,
  movementCoefficientsForBlockId,
  sampleBlockHazards,
  type Body,
  type FluidEffects,
  type IntegrationOptions,
  type FluidMotionCoefficients,
  type MovementConfig,
  type MovementContext,
  MovementFactor,
  type MovementInput,
  type ResolveError,
  type ResolveOptions,
  type StepResolution,
  type CreativeFlightState,
  type VelocityVector,
} from '@nerima-games/mc-physics'
import {
  BlockAxis,
  BlockId,
  type DeltaTimeSecs,
  NonNegativeTickCount,
  PositionAxis,
  fluidKindOfBlockId,
  position,
  type FluidKind,
} from '@nerima-games/mc-kernel'
import type { PlayerPose } from '../domain/camera-pose.js'
import { waterMovementEfficiency } from '../domain/depth-strider.js'
import type { EquipmentItem } from '../domain/equipment.js'
import type { MovementIntent, SimPhysicsConfig } from './registration.js'

/**
 * The steady-state walking speed `DEFAULT_MOVEMENT_CONFIG` produces on ordinary
 * ground. mc-physics keeps it as an unexported `WALK_SPEED`, so the coupling is
 * pinned by a test rather than imported.
 */
export const VANILLA_WALK_SPEED = 4.317

/**
 * How far below the feet the supporting block is sampled. Smaller than any
 * block-height step, so a body resting on a short block (soul sand is 0.875 tall)
 * still reads that block rather than the one beneath it.
 */
const SURFACE_PROBE_DEPTH = 0.001

/**
 * `walkSpeed` keeps its meaning as the steady speed on ordinary ground, so the
 * ground acceleration is scaled by the ratio to mc-physics's own default.
 * Air acceleration is not scaled: it does not depend on the walking speed.
 */
export const movementConfigFor = (
  walkSpeed: BlocksPerSecond,
  jumpSpeed: BlocksPerSecond,
): Result.Result<MovementConfig, Brand.BrandError | RangeError> =>
  Result.map(
    BlocksPerSecondSquared.result(
      Number(DEFAULT_MOVEMENT_CONFIG.groundAcceleration) * (Number(walkSpeed) / VANILLA_WALK_SPEED),
    ),
    (groundAcceleration): MovementConfig => ({
      ...DEFAULT_MOVEMENT_CONFIG,
      groundAcceleration,
      jumpVelocity: jumpSpeed,
    }),
  )

/** Integer cells a span overlaps; a face that only touches a cell does not count. */
const cellsOverlapping = (min: number, max: number): ReadonlyArray<number> => {
  const first = Math.floor(min)
  return Array.from({ length: Math.max(0, Math.ceil(max) - first) }, (_, offset) => first + offset)
}

/**
 * What mc-physics needs to know about the world around a body: the block it
 * stands on, the blocks it overlaps, and whether any of them is climbable.
 *
 * Block identity comes from `blockIdAt` (on the resolve options or on the
 * environment). Without it the surface and overlap blocks are unknown, so
 * ice, soul sand and ladders by identity do not apply, while `climbable` still
 * follows block capabilities. `fluid` names the fluid the body overlaps (by id), water
 * winning over lava as in Java's `travelInFluid`, and `inFluid` is true for either. This
 * stage has no fluid levels to ask, so an overlapping body counts as fully submerged.
 */
export type StageMovementContext = MovementContext & Readonly<{ readonly fluid: FluidKind | null }>

export const movementContextAt = (
  options: ResolveOptions,
  body: Body,
  isGrounded: boolean,
): Result.Result<StageMovementContext, ResolveError> => {
  const halfHeight = Number(options.halfHeight)
  const centreY = body.y
  const box = entityAABB(
    PositionAxis(Number(body.x)),
    centreY,
    PositionAxis(Number(body.z)),
    options.halfWidth,
    options.halfHeight,
  )
  return Result.flatMap(box, (aabb) =>
    Result.flatMap(sampleBlockHazards(aabb, options.environment), (hazards) => {
      const blockIdAt = options.blockIdAt ?? options.environment.blockIdAt
      if (blockIdAt === undefined) {
        return Result.succeed<StageMovementContext>({
          isGrounded,
          inFluid: false,
          fluid: null,
          climbable: hazards.climbable,
          surfaceBlockId: null,
          movementBlockIds: [],
        })
      }
      // `null` means the cell is not loaded, which is the same as no block here.
      const idAt = (bx: number, by: number, bz: number) =>
        Result.flatMap(
          Result.all([BlockAxis.result(bx), BlockAxis.result(by), BlockAxis.result(bz)]),
          ([ax, ay, az]) => {
            const id = blockIdAt(ax, ay, az)
            return id === null ? Result.succeed(null) : BlockId.result(id)
          },
        )
      const overlappingCells = cellsOverlapping(Number(aabb.minX), Number(aabb.maxX)).flatMap((bx) =>
        cellsOverlapping(Number(aabb.minY), Number(aabb.maxY)).flatMap((by) =>
          cellsOverlapping(Number(aabb.minZ), Number(aabb.maxZ)).map((bz) => idAt(bx, by, bz)),
        ),
      )

      return Result.flatMap(
        Result.all([
          idAt(
            Math.floor(Number(body.x)),
            Math.floor(Number(centreY) - halfHeight - SURFACE_PROBE_DEPTH),
            Math.floor(Number(body.z)),
          ),
          Result.all(overlappingCells),
        ]),
        ([surfaceBlockId, overlappingIds]) => {
          const movementBlockIds = overlappingIds.flatMap((id) => (id === null ? [] : [id]))
          return Result.map(
            Result.all(movementBlockIds.map((id) => fluidKindOfBlockId(id))),
            (fluids): StageMovementContext => {
              const fluid = fluids.includes('water') ? 'water' : fluids.includes('lava') ? 'lava' : null
              return {
                isGrounded,
                inFluid: fluid !== null,
                fluid,
                climbable: hazards.climbable,
                surfaceBlockId,
                movementBlockIds,
              }
            },
          )
        },
      )
    }),
  )
}

/**
 * Whether the body is on a climbable block: one with the `climbable` capability, or a ladder
 * by id. This is the same notion mc-physics uses to hold the climb speed limits, so the stage
 * can decide with it which friction applies, and a fall on it counts for nothing.
 *
 * Decided from the blocks the body overlaps, not from its vertical speed, so it does not
 * depend on how mc-physics integrates a body on a ladder. Ladders by identity need `blockIdAt`
 * (see `movementContextAt`).
 */
export const isOnClimbable = (context: MovementContext): Result.Result<boolean, ResolveError> =>
  context.climbable
    ? Result.succeed(true)
    : Result.map(
        Result.all(context.movementBlockIds.map((id) => movementCoefficientsForBlockId(id))),
        (coefficients) => coefficients.some((value) => value.climbable),
      )

const TICKS_PER_SECOND = 20

/** Per-tick horizontal multiplier of Java's `travelInWater` before and after the efficiency lerp. */
const WATER_SLOW_DOWN = 0.8
const WATER_WALKER_SLOW_DOWN = 0.54600006

/** The efficiency that applies this tick: Java halves it off the ground. */
const effectiveEfficiency = (efficiency: MovementFactor, isGrounded: boolean): number =>
  Number(efficiency) * (isGrounded ? 1 : 0.5)

/**
 * Input acceleration in water. Java moves with 0.02 (the same as in the air) and lerps it
 * toward the walking speed by the efficiency. Here that is the air acceleration lerped toward
 * the ground acceleration, so full efficiency accelerates like walking.
 */
export const waterMovementConfig = (
  config: MovementConfig,
  efficiency: MovementFactor,
  isGrounded: boolean,
): Result.Result<MovementConfig, Brand.BrandError> => {
  const air = Number(config.airAcceleration)
  const ground = Number(config.groundAcceleration)
  return Result.map(
    BlocksPerSecondSquared.result(air + (ground - air) * effectiveEfficiency(efficiency, isGrounded)),
    (acceleration): MovementConfig => ({
      ...config,
      airAcceleration: acceleration,
      groundAcceleration: acceleration,
    }),
  )
}

/** A body that overlaps water is treated as fully in it: there are no fluid levels to scale by. */
export const FULL_WATER: FluidEffects = { waterVolume: 1, lavaVolume: 0, flow: { x: 0, y: 0, z: 0 } }

const NO_DRAG = PerSecond(0)
const NO_ACCELERATION = BlocksPerSecondSquared(0)
const INERT_FLUID = {
  dragPerSecond: NO_DRAG,
  buoyancyAcceleration: NO_ACCELERATION,
  flowAcceleration: NO_ACCELERATION,
} as const

/** A body that overlaps lava is treated as fully in it, like `FULL_WATER`. */
export const FULL_LAVA: FluidEffects = { waterVolume: 0, lavaVolume: 1, flow: { x: 0, y: 0, z: 0 } }

/** `Fluids.LAVA.getDrag()`: the per-tick horizontal multiplier of Java's `travelInLava`. */
const LAVA_SLOW_DOWN = 0.5

/**
 * Horizontal lava drag for `applyFluidMotion`, converted like the water one. Java applies no
 * movement efficiency in lava, and vertical speed is left alone as in water.
 */
export const lavaMotionCoefficients = (): Result.Result<FluidMotionCoefficients, Brand.BrandError> =>
  Result.map(
    PerSecond.result(-Math.log(LAVA_SLOW_DOWN) * TICKS_PER_SECOND),
    (dragPerSecond): FluidMotionCoefficients => ({
      water: INERT_FLUID,
      lava: { ...INERT_FLUID, dragPerSecond, dragPerSecondY: NO_DRAG },
    }),
  )

/**
 * Horizontal water drag for `applyFluidMotion`. Java multiplies horizontal speed by 0.8 each
 * tick, lerped toward 0.546 (ground friction) by the efficiency; `applyFluidMotion` is
 * continuous, so the per-tick multiplier `m` becomes `-ln(m) * 20` per second. Vertical speed,
 * buoyancy and flow are left alone (`dragPerSecondY` 0): only horizontal water speed is modelled.
 */
export const waterMotionCoefficients = (
  efficiency: MovementFactor,
  isGrounded: boolean,
): Result.Result<FluidMotionCoefficients, Brand.BrandError> => {
  const slowDown =
    WATER_SLOW_DOWN + (WATER_WALKER_SLOW_DOWN - WATER_SLOW_DOWN) * effectiveEfficiency(efficiency, isGrounded)
  return Result.map(
    PerSecond.result(-Math.log(slowDown) * TICKS_PER_SECOND),
    (dragPerSecond): FluidMotionCoefficients => ({
      water: { ...INERT_FLUID, dragPerSecond, dragPerSecondY: NO_DRAG },
      lava: INERT_FLUID,
    }),
  )
}

/**
 * Creative flight, after Java Edition 26.x `LocalPlayer.aiStep`, `Player.aiStep`,
 * `Player.travel` and `Abilities`.
 *
 * Double jump: a rising jump edge starts a 7-tick window (`jumpTriggerTime = 7`); another rising
 * edge while it is still running toggles flight and closes it. Java decrements the window later
 * in the same tick, so a second press counts from the next tick up to the sixth after the first.
 */
export const DOUBLE_JUMP_WINDOW_TICKS: NonNegativeTickCount = NonNegativeTickCount(7)

export type JumpTrigger = Readonly<{
  readonly ticksLeft: NonNegativeTickCount
  readonly wasJumping: boolean
}>

export const INITIAL_JUMP_TRIGGER: JumpTrigger = { ticksLeft: NonNegativeTickCount(0), wasJumping: false }

export type JumpTriggerStep = Readonly<{
  readonly trigger: JumpTrigger
  readonly togglePressed: boolean
}>

/** One tick of Java's double-jump detection; `togglePressed` feeds mc-physics `toggleCreativeFlight`. */
export const advanceJumpTrigger = (
  trigger: JumpTrigger,
  jumpPressed: boolean,
  flightAllowed: boolean,
): JumpTriggerStep => {
  const risingEdge = jumpPressed && !trigger.wasJumping
  const opensWindow = flightAllowed && risingEdge && Number(trigger.ticksLeft) === 0
  const toggles = flightAllowed && risingEdge && Number(trigger.ticksLeft) !== 0
  const afterPress = opensWindow ? Number(DOUBLE_JUMP_WINDOW_TICKS) : toggles ? 0 : Number(trigger.ticksLeft)
  return {
    trigger: { ticksLeft: NonNegativeTickCount(Math.max(0, afterPress - 1)), wasJumping: jumpPressed },
    togglePressed: toggles,
  }
}

/** `Abilities.flyingSpeed`, in blocks per tick squared: the default of 0.05. */
const FLYING_SPEED_PER_TICK = 0.05

/**
 * Input acceleration while flying: Java moves with `flyingSpeed` where it uses 0.02 in the air, so
 * the air acceleration of 8 blocks/s^2 becomes `0.05 * 20 * 20`. Air friction (0.91) then settles
 * horizontal speed near 11 blocks/s.
 */
export const flightMovementConfig = (config: MovementConfig): MovementConfig => ({
  ...config,
  airAcceleration: BlocksPerSecondSquared(FLYING_SPEED_PER_TICK * TICKS_PER_SECOND * TICKS_PER_SECOND),
})

/**
 * Vertical speed while a jump or sneak key is held: Java adds `flyingSpeed * 3` per tick and scales
 * the vertical speed by 0.6 afterwards, so it settles at `0.15 / (1 - 0.6)` blocks per tick, 7.5
 * blocks per second. mc-physics sets it directly instead of building it up.
 */
export const FLIGHT_VERTICAL_SPEED: BlocksPerSecond = BlocksPerSecond(
  ((FLYING_SPEED_PER_TICK * 3) / (1 - 0.6)) * TICKS_PER_SECOND,
)

/**
 * A flying player is not slowed or lifted by what they overlap: Java's `isAffectedByFluids`,
 * `onClimbable` and `getBlockSpeedFactor` all answer "no" while `abilities.flying`. The stage passes
 * this neutral context instead of reading the world, so water, ladders, soul sand, ice and cobwebs
 * do nothing.
 */
export const FLIGHT_CONTEXT: StageMovementContext = {
  isGrounded: false,
  inFluid: false,
  fluid: null,
  climbable: false,
  surfaceBlockId: null,
  movementBlockIds: [],
}

/** Gravity is off while flying. */
export const NO_GRAVITY: IntegrationOptions = { gravityY: BlocksPerSecondSquared(0) }

/**
 * The configuration `applyMovementInput` runs with this tick: flight, water, lava, or the plain
 * one. Flight wins over fluids, as Java's `isAffectedByFluids` is off while flying. Lava takes
 * input like water without any efficiency: a flat 0.02 blocks/tick^2.
 */
export const inputMovementConfig = (
  config: MovementConfig,
  context: StageMovementContext,
  flying: boolean,
  efficiency: MovementFactor,
): Result.Result<MovementConfig, Brand.BrandError> => {
  if (flying) return Result.succeed(flightMovementConfig(config))
  if (context.fluid === null) return Result.succeed(config)
  return waterMovementConfig(
    config,
    context.fluid === 'water' ? efficiency : MovementFactor(0),
    context.isGrounded,
  )
}

export type SettleRequest = Readonly<{
  readonly body: Body
  readonly input: MovementInput
  readonly context: StageMovementContext
  readonly config: MovementConfig
  readonly onClimbable: boolean
  readonly efficiency: MovementFactor
  readonly deltaTime: DeltaTimeSecs
}>

/**
 * The velocity a body keeps after it has moved. In a fluid the horizontal drag of Java's
 * `travelInWater` or `travelInLava` replaces ground and air friction; a climbable block keeps the friction path,
 * which also holds the climb speed limits.
 */
export const settleBody = (request: SettleRequest): Result.Result<Body, Brand.BrandError | RangeError> => {
  const { body, input, context, config, onClimbable, efficiency, deltaTime } = request
  if (context.fluid === null || onClimbable) return applyMovementFriction(body, input, context, config)
  const inWater = context.fluid === 'water'
  return Result.flatMap(
    inWater ? waterMotionCoefficients(efficiency, context.isGrounded) : lavaMotionCoefficients(),
    (coefficients) => applyFluidMotion(body, deltaTime, inWater ? FULL_WATER : FULL_LAVA, coefficients),
  )
}

export type PlayerMovementStep = Readonly<{
  readonly pose: PlayerPose
  readonly velocity: VelocityVector
  readonly grounded: boolean
  readonly movement: MovementIntent
  readonly jump: boolean
  readonly sneak: boolean
  readonly flight: CreativeFlightState
  readonly feetItem: EquipmentItem | null
  readonly config: SimPhysicsConfig
  readonly deltaTime: DeltaTimeSecs
}>

type PreparedPlayerMovementStep = Readonly<{
  priorBody: Body
  contextBefore: StageMovementContext
  input: MovementInput
  movementConfig: MovementConfig
  resolveOptions: ResolveOptions
  flight: CreativeFlightState
  jump: boolean
  sneak: boolean
  deltaTime: DeltaTimeSecs
}>

type CompletedPlayerMovementStep = Readonly<{
  priorBody: Body
  body: Body
  integrated: Body
  resolvedBody: StepResolution
  contextBefore: StageMovementContext
  input: MovementInput
  movementConfig: MovementConfig
  efficiency: MovementFactor
  resolveOptions: ResolveOptions
}>

export const preparePlayerMovementStep = (
  request: Omit<PlayerMovementStep, 'feetItem'>,
): Result.Result<PreparedPlayerMovementStep, unknown> => Result.gen(function* () {
  const { pose, velocity, grounded, movement, jump, sneak, flight, config, deltaTime } = request
  const flying = flight.enabled
  const sneaking = sneak && !flying
  const resolveOptions: ResolveOptions = {
    ...config.resolve,
    halfWidth: PLAYER_HALF_WIDTH,
    halfHeight: PLAYER_HALF_HEIGHT,
    sneaking,
  }
  const movementConfig = yield* Result.flatMap(
    Result.all([BlocksPerSecond.result(config.walkSpeed), BlocksPerSecond.result(config.jumpSpeed)]),
    ([walkSpeed, jumpSpeed]) => movementConfigFor(walkSpeed, jumpSpeed),
  )
  const input: MovementInput = {
    forward: movement.forward,
    strafe: movement.strafe,
    yawRadians: pose.yawRadians,
    sprint: false,
    sneak: sneaking,
    jumpPressed: jump && !flying,
  }
  const footY = yield* FootY.result(pose.feetPosition.y)
  const centreY = yield* centreOfFoot(footY, PLAYER_HALF_HEIGHT)
  const priorBody: Body = {
    kind: 'dynamic', x: pose.feetPosition.x, y: centreY, z: pose.feetPosition.z,
    vx: velocity.x, vy: velocity.y, vz: velocity.z,
  }
  let supportedNow = false
  if (input.jumpPressed && !grounded) {
    const support = yield* resolveBody(
      { ...priorBody, kind: 'kinematic', vx: BlocksPerSecond(0), vz: BlocksPerSecond(0) },
      deltaTime,
      resolveOptions,
    )
    supportedNow = support.isGrounded
  }
  const contextBefore = flying
    ? FLIGHT_CONTEXT
    : yield* movementContextAt(resolveOptions, priorBody, grounded || supportedNow)
  return { priorBody, contextBefore, input, movementConfig, resolveOptions, flight, jump, sneak, deltaTime }
})

export const finishPlayerMovementStep = (
  prepared: PreparedPlayerMovementStep,
  feetItem: EquipmentItem | null,
): Result.Result<CompletedPlayerMovementStep, unknown> => Result.gen(function* () {
  const { priorBody, contextBefore, input, movementConfig, resolveOptions, flight, jump, sneak, deltaTime } = prepared
  const flying = flight.enabled
  const efficiency = yield* waterMovementEfficiency(feetItem)
  const inputConfig = yield* inputMovementConfig(movementConfig, contextBefore, flying, efficiency)
  const moved = yield* applyMovementInput(priorBody, input, contextBefore, inputConfig)
  const body = yield* applyCreativeFlightInput(moved, flight, { ascend: jump, descend: sneak }, FLIGHT_VERTICAL_SPEED)
  const integration = flying ? NO_GRAVITY : {}
  const integrated = yield* integrateBody(body, deltaTime, integration)
  const resolvedBody = yield* stepBody(body, deltaTime, resolveOptions, integration)
  return { priorBody, body, integrated, resolvedBody, contextBefore,
    input, movementConfig, efficiency, resolveOptions }
})

const calculatePlayerMovementStep = (request: PlayerMovementStep) => Result.flatMap(
  preparePlayerMovementStep(request),
  (prepared) => finishPlayerMovementStep(prepared, request.feetItem),
)

/**
 * Terrain callbacks and known-cell answers describe one fixed world snapshot for the whole call.
 * A known-cell answer is true only when every terrain callback at that coordinate can be
 * evaluated entirely from known data, including any cells the callback reads internally.
 */
export type PlayerMovementPredictionRequest = Omit<PlayerMovementStep, 'flight'> & Readonly<{
  readonly flight: CreativeFlightState
  readonly flightAllowed: boolean
  readonly jumpTrigger: JumpTrigger
  readonly accumulatedFallDistance: BlockLength
  readonly resolvedPositionPending: boolean
  readonly physicsEnabled: boolean
  readonly isKnownCell: (x: BlockAxis, y: BlockAxis, z: BlockAxis) => boolean
}>

type MovementRange = Readonly<{ minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }>

const hasFlatSupportPath = (
  request: Pick<PlayerMovementPredictionRequest, 'grounded' | 'sneak' | 'deltaTime'>,
  flight: CreativeFlightState,
  priorBody: Body,
  body: Body,
  integrated: Body,
  resolvedBody: StepResolution,
  resolveOptions: ResolveOptions,
): boolean => {
  const candidate = !flight.enabled && !request.sneak && request.grounded && resolvedBody.isGrounded
    && integrated.y <= priorBody.y && resolvedBody.body.y === priorBody.y
    && Math.abs(integrated.x - priorBody.x) < 2 * PLAYER_HALF_WIDTH
    && Math.abs(integrated.z - priorBody.z) < 2 * PLAYER_HALF_WIDTH
    && Math.abs(integrated.y - priorBody.y) < 2 * PLAYER_HALF_HEIGHT
  if (!candidate) return false
  const withoutStep = stepBody(body, request.deltaTime, { ...resolveOptions, stepHeight: BlockLength(0) })
  return Result.isSuccess(withoutStep) && !withoutStep.success.horizontalCollision
    && withoutStep.success.body.x === resolvedBody.body.x && withoutStep.success.body.y === resolvedBody.body.y
    && withoutStep.success.body.z === resolvedBody.body.z
}

/** Ranges enclose the player's centre and body in world coordinates throughout the step. */
export type PlayerMovementPrediction =
  | Readonly<{ readonly kind: 'unavailable'; readonly reason: 'override' | 'physics-disabled' | 'unknown-terrain' | 'terrain-read-failed' | 'invalid-input' }>
  | Readonly<{
      readonly kind: 'predicted'
      readonly position: ReturnType<typeof position>
      readonly grounded: boolean
      readonly centreRange: MovementRange
      readonly bodyRange: MovementRange
    }>

const checkTerrainRange = (
  range: MovementRange,
  resolve: ResolveOptions,
  isKnown: (x: number, y: number, z: number) => boolean,
): 'known' | 'unknown-terrain' | 'invalid-input' => {
  const x0 = Math.floor(range.minX - PLAYER_HALF_WIDTH)
  const x1 = Math.floor(range.maxX + PLAYER_HALF_WIDTH)
  const y0 = Math.floor(range.minY - PLAYER_HALF_HEIGHT)
  const y1 = Math.floor(range.maxY + PLAYER_HALF_HEIGHT)
  const z0 = Math.floor(range.minZ - PLAYER_HALF_WIDTH)
  const z1 = Math.floor(range.maxZ + PLAYER_HALF_WIDTH)
  if (![x0, x1, y0, y1, z0, z1].every(Number.isSafeInteger)
    || (x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1) > 4096) return 'invalid-input'
  const idAt = resolve.blockIdAt ?? resolve.environment.blockIdAt
  for (let x = x0; x <= x1; x += 1) {
    for (let y = y0; y <= y1; y += 1) {
      for (let z = z0; z <= z1; z += 1) {
        if (!isKnown(x, y, z) || (idAt !== undefined && idAt(BlockAxis(x), BlockAxis(y), BlockAxis(z)) === null)) {
          return 'unknown-terrain'
        }
      }
    }
  }
  return 'known'
}

/** Predicts one simulation step without writing the player or frame state. */
export const predictPlayerMovement = (request: PlayerMovementPredictionRequest): PlayerMovementPrediction => {
  let unknown = false
  let terrainReadFailed = false
  const isKnown = (x: number, y: number, z: number): boolean => {
    const result = Result.try({ try: () => request.isKnownCell(BlockAxis(x), BlockAxis(y), BlockAxis(z)), catch: () => 'terrain-read-failed' })
    if (Result.isFailure(result)) {
      terrainReadFailed = true
      return false
    }
    return result.success === true
  }
  const check = (args: ReadonlyArray<unknown>) => {
    const [x, y, z] = args
    if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number' || !isKnown(x, y, z)) {
      unknown = true
    }
  }
  const watch = <T extends object>(value: T): T => {
    const proxy = new Proxy<T>(Object.create(null), {
      ownKeys: () => Reflect.ownKeys(value),
      getOwnPropertyDescriptor: (_target, key) => {
        const descriptor = Reflect.getOwnPropertyDescriptor(value, key)
        return descriptor === undefined ? undefined : { ...descriptor, configurable: true }
      },
      get(_target, key) {
        const member: unknown = Reflect.get(value, key, value)
        if (typeof member !== 'function') return member
        return function (this: unknown, ...args: ReadonlyArray<unknown>) {
          check(args)
          const attempted = Result.try({ try: (): unknown => Reflect.apply(member, this === proxy ? value : this, args), catch: () => 'terrain-read-failed' })
          if (Result.isFailure(attempted)) {
            terrainReadFailed = true
            if (key === 'blockAt' || key === 'blockPropertiesAt') return Result.succeed(null)
            return key === 'bouncinessAt' ? 0 : null
          }
          const result = attempted.success
          if (Result.isResult(result) && Result.isFailure(result)) terrainReadFailed = true
          if (key === 'blockIdAt' && result === null) unknown = true
          return result
        }
      },
    })
    return proxy
  }
  const attempt = Result.try({ try: (): PlayerMovementPrediction => {
    if (typeof request.resolvedPositionPending !== 'boolean' || typeof request.physicsEnabled !== 'boolean') {
      return { kind: 'unavailable', reason: 'invalid-input' }
    }
    if (request.resolvedPositionPending) return { kind: 'unavailable', reason: 'override' }
    if (!request.physicsEnabled) return { kind: 'unavailable', reason: 'physics-disabled' }
    const resolve = watch({ ...request.config.resolve, environment: watch(request.config.resolve.environment) })
    const jump = advanceJumpTrigger(request.jumpTrigger, request.jump, request.flightAllowed)
    const flight = toggleCreativeFlight(request.flight, request.flightAllowed, jump.togglePressed)
    const calculation = Result.getOrThrow(calculatePlayerMovementStep({ ...request, flight, config: { ...request.config, resolve } }))
    const { priorBody, body, integrated, resolvedBody, resolveOptions, input, movementConfig, efficiency } = calculation
    const accumulatedFallDistance = Result.getOrThrow(BlockLength.result(request.accumulatedFallDistance))
    Result.getOrThrow(advanceFallTracking({ accumulatedFallDistance, isGrounded: request.grounded }, body, integrated, resolvedBody))
    const settlement = Result.gen(function* () {
      const context = flight.enabled ? FLIGHT_CONTEXT : {
        ...(yield* movementContextAt(resolveOptions, resolvedBody.body, resolvedBody.isGrounded)),
        horizontalCollision: resolvedBody.horizontalCollision,
      }
      const onClimbable = yield* isOnClimbable(context)
      return yield* settleBody({ body: resolvedBody.body, input, context, config: movementConfig,
        onClimbable, efficiency, deltaTime: request.deltaTime })
    })
    Result.getOrThrow(settlement)
    if (terrainReadFailed) return { kind: 'unavailable', reason: 'terrain-read-failed' }
    if (unknown) return { kind: 'unavailable', reason: 'unknown-terrain' }
    const feetY = Result.getOrThrow(footOfCentre(resolvedBody.body.y, PLAYER_HALF_HEIGHT))
    const positionY = Result.getOrThrow(PositionAxis.result(feetY))
    const flatSupport = hasFlatSupportPath(request, flight, priorBody, body, integrated, resolvedBody, resolveOptions)
    const maxStep = !flatSupport && (integrated.vy <= 0 || resolvedBody.body.vy <= 0)
      && (integrated.x !== priorBody.x || integrated.z !== priorBody.z)
      ? Number(resolve.stepHeight ?? 0)
      : 0
    const centreRange = {
      minX: Math.min(priorBody.x, integrated.x, resolvedBody.body.x),
      maxX: Math.max(priorBody.x, integrated.x, resolvedBody.body.x),
      minY: flatSupport ? priorBody.y : Math.min(priorBody.y, integrated.y, resolvedBody.body.y - maxStep),
      maxY: Math.max(priorBody.y, integrated.y, resolvedBody.body.y) + maxStep,
      minZ: Math.min(priorBody.z, integrated.z, resolvedBody.body.z),
      maxZ: Math.max(priorBody.z, integrated.z, resolvedBody.body.z),
    }
    const terrain = checkTerrainRange(centreRange, resolve, isKnown)
    if (terrainReadFailed) return { kind: 'unavailable', reason: 'terrain-read-failed' }
    if (unknown) return { kind: 'unavailable', reason: 'unknown-terrain' }
    if (terrain !== 'known') return { kind: 'unavailable', reason: terrain }
    return {
      kind: 'predicted',
      position: position(resolvedBody.body.x, positionY, resolvedBody.body.z),
      grounded: resolvedBody.isGrounded,
      centreRange,
      bodyRange: {
        minX: centreRange.minX - PLAYER_HALF_WIDTH, maxX: centreRange.maxX + PLAYER_HALF_WIDTH,
        minY: centreRange.minY - PLAYER_HALF_HEIGHT, maxY: centreRange.maxY + PLAYER_HALF_HEIGHT,
        minZ: centreRange.minZ - PLAYER_HALF_WIDTH, maxZ: centreRange.maxZ + PLAYER_HALF_WIDTH,
      },
    }
  }, catch: () => 'invalid-input' })
  if (Result.isSuccess(attempt)) return attempt.success
  return { kind: 'unavailable', reason: terrainReadFailed ? 'terrain-read-failed' : unknown ? 'unknown-terrain' : 'invalid-input' }
}
