/**
 * mc-sim's contribution to the frame (plan.md §4.1).
 *
 * ---------------------------------------------------------------------------
 * Why this file exists at all
 * ---------------------------------------------------------------------------
 *
 * `sim:physics` is named in an `after` edge by mx-gameplay, mx-redstone, mx-ui
 * AND mc-render — every cross-repository ordering edge in the roster points at
 * it — and until this file existed nothing registered it. mc-compose's
 * `resolveStageOrder` drops an edge that names an absent stage, so all four were
 * being deleted on the way in and the frame's inter-repository order was coming
 * entirely from mc-compose's skeleton. The skeleton is supposed to be a
 * convenience layered OVER declared constraints (plan.md §2.3-3); it was the
 * only thing there. See `stage-ids.ts` for the four citations.
 *
 * ---------------------------------------------------------------------------
 * One stage, and what it advances
 * ---------------------------------------------------------------------------
 *
 * `stage-ids.ts` argues which of this repository's recurring work is a stage:
 * the game loop is the caller of stages, autosave is a duration-driven daemon,
 * and advancing the world by one simulation tick is the stage. Concretely `sim:physics`
 * does two things, and BOTH are writes through a service that already owns the
 * state rather than into anything this file holds:
 *
 * 1. THE WORLD CLOCK. `TimeService.advance(ticks)`. This is not a liberty taken by
 *    a stage named "physics" — mx-gameplay looked for somewhere to put it and
 *    concluded it was mc-sim's, in writing:
 *
 *      mx-gameplay/stages/registration.ts:276-284
 *        // FIRST CUT, and deliberately empty rather than "advance the clock".
 *        // ADVANCING the clock is mc-sim's: `TimeService.advance(ticks)` over
 *        // `mc-sim/domain/time-of-day.ts`, which owns the absolute tick
 *        // counter, the day-length denominator, the `setDayLength ->
 *        // setTimeOfDay` ordering rule and the value that reaches the save
 *        // file. This stage held a second copy of that state until it was
 *        // deleted.
 *
 *    So the clock has to be advanced by mc-sim, exactly once per simulation tick, and the
 *    only question left is WHICH mc-sim stage. There is one, and putting the
 *    advance in it is also the placement that is correct by construction — see
 *    the next section, which is the real argument and is not a short one.
 *
 * 2. THE PLAYER'S RESOLVED POSE. Written through `PlayerService.moveTo`.
 *    A resolved-position mailbox remains the highest-priority tick override.
 *    When physics is configured, this stage instead samples
 *    the current player pose, steps a body through mc-physics and writes the
 *    resolved feet position back through the owning service. The body position
 *    is intentionally reconstructed every tick rather than copied into this
 *    module's state, so external teleports and restores become the next step's
 *    baseline.
 *
 * ---------------------------------------------------------------------------
 * Why the clock advance is IN `sim:physics` rather than in a second stage
 * ---------------------------------------------------------------------------
 *
 * The obvious alternative is a second registration, and both spellings of it are
 * measurably worse. mc-compose's `domain/stage-order.ts` matches a stage to a
 * phase on the NAME half of its id — the part after the last colon — and its
 * skeleton (`domain/stage-skeleton.ts`) is the only thing that places a stage
 * this repository cannot order with an `after` edge:
 *
 * - `sim:time-weather` lands in the `simulation:time-weather` phase, which
 *   ALREADY CONTAINS `gameplay:time-weather`. mc-compose adds no edge between
 *   two stages of one phase, deliberately — "compose orders phases; a module
 *   orders itself within one" — so the tie-break decides, and the tie-break is
 *   lexicographic: `gameplay:time-weather` < `sim:time-weather`. mx-gameplay's
 *   stage, whose stated job is to apply the CONSEQUENCES of the hour, would read
 *   an hour that this frame had not yet advanced. Every frame. And mc-sim could
 *   not repair it: `StageRegistration` has `after` and no `before`, so the fix
 *   would have to be an `after: [sim:time-weather]` edge in mx-gameplay.
 *
 * - `sim:time`, `sim:clock` or any other name matches NO phase, and
 *   `priorityOf` answers `MAX_SAFE_INTEGER` for a stage in no phase, which sorts
 *   it after every stage that is in one. The world clock would advance after the
 *   HUD had already been drawn from it. That is the same defect this repository
 *   is registering a stage to fix, self-inflicted.
 *
 * Inside `sim:physics` there is no such question. The skeleton puts
 * `simulation:physics` FIRST in simulation, so every stage in the frame that
 * reads the hour — interactions, entities, fluids, redstone, time/weather, the
 * HUD — reads the hour of the frame it is running in. The placement is a
 * consequence of the one id this repository was already obliged to register, not
 * an opinion about the global order.
 *
 * The physics state below contains only integration inputs and results. The
 * authoritative pose and clock remain in `PlayerService` and `TimeService`.
 */
import { Effect, Layer, Option, Ref, Result, Schema } from 'effect'
import {
  BlockLength,
  BlocksPerSecond,
  FootY,
  PLAYER_HALF_HEIGHT,
  PLAYER_HALF_WIDTH,
  advanceFallTracking,
  applyCreativeFlightInput,
  applyMovementInput,
  centreOfFoot,
  createCreativeFlightState,
  footOfCentre,
  integrateBody,
  resolveBody,
  stepBody,
  toggleCreativeFlight,
  type Body,
  type CreativeFlightState,
  type FallTrackingState,
  type MovementInput,
  type ResolveOptions,
  type VelocityVector,
} from '@nerima-games/mc-physics'
import { InventoryService, InventoryServiceLayer } from '../application/inventory-service.js'
import type { ItemStackFailure } from '../domain/inventory.js'
import type { PlayerStorageFailure } from '../domain/player-storage.js'
import type { RecipeFailure } from '../domain/recipe.js'
import { CropService, CropServiceLayer, type CropServiceApi } from '../application/crop-service.js'
import { PlayerService, PlayerServiceLayer, type PlayerServiceApi, type PlayerServiceInputError } from '../application/player-service.js'
import { TimeService, TimeServiceLayer, type TimeServiceApi } from '../application/time-service.js'
import {
  NonNegativeTickCount,
  PositionAxis,
  position,
  type GameModule,
  type Position,
  type StageRegistration,
} from '@nerima-games/mc-kernel'
import { waterMovementEfficiency } from '../domain/depth-strider.js'
import type { EquipmentItem } from '../domain/equipment.js'
import {
  FLIGHT_CONTEXT,
  FLIGHT_VERTICAL_SPEED,
  INITIAL_JUMP_TRIGGER,
  NO_GRAVITY,
  advanceJumpTrigger,
  inputMovementConfig,
  isOnClimbable,
  movementConfigFor,
  movementContextAt,
  settleBody,
  type JumpTrigger,
} from './player-movement.js'
import { SIM_STAGE_IDS } from './stage-ids.js'

export type MovementIntent = {
  readonly forward: number
  readonly strafe: number
}

export type SimPhysicsConfig = {
  readonly resolve: ResolveOptions
  readonly walkSpeed: number
  readonly jumpSpeed: number
}

export type SimPhysicsConfigError = Readonly<{
  readonly _tag: 'SimPhysicsConfigError'
  readonly field: 'config' | 'resolve' | 'walkSpeed' | 'jumpSpeed' | 'state'
}>

export const SimPhysicsConfigErrorSchema: Schema.Schema<SimPhysicsConfigError> = Schema.Struct({
  _tag: Schema.Literal('SimPhysicsConfigError'),
  field: Schema.Literals(['config', 'resolve', 'walkSpeed', 'jumpSpeed', 'state']),
})

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isSimPhysicsStages = (value: unknown): value is ReadonlyArray<StageRegistration> =>
  Array.isArray(value) && value.length === 1 && value.every((stage) => {
    if (!isRecord(stage)) return false
    const keys = Object.keys(stage).sort()
    return stage['id'] === SIM_STAGE_IDS.physics &&
      typeof stage['run'] === 'function' &&
      keys.length === 2 && keys[0] === 'id' && keys[1] === 'run'
  })

export const SimPhysicsStagesSchema: Schema.Schema<ReadonlyArray<StageRegistration>> =
  Schema.declare(isSimPhysicsStages)

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const isNonnegativeFiniteNumber = (value: unknown): value is number =>
  isFiniteNumber(value) && value >= 0

const isOptionalFunction = (value: unknown): boolean =>
  value === undefined || typeof value === 'function'

const hasValidResolveCallbacks = (
  resolve: Readonly<Record<string, unknown>>,
  environment: Readonly<Record<string, unknown>>,
): boolean =>
  typeof environment['blockAt'] === 'function' &&
  typeof resolve['blockPropertiesAt'] === 'function' &&
  isOptionalFunction(environment['blockShapeAt']) &&
  isOptionalFunction(environment['blockIdAt']) &&
  isOptionalFunction(resolve['blockShapeAt']) &&
  isOptionalFunction(resolve['blockIdAt']) &&
  isOptionalFunction(resolve['bouncinessAt'])

const hasValidResolveDimensions = (resolve: Readonly<Record<string, unknown>>): boolean => {
  const halfWidth = resolve['halfWidth']
  const halfHeight = resolve['halfHeight']
  const stepHeight = resolve['stepHeight']
  return isFiniteNumber(halfWidth) &&
    isFiniteNumber(halfHeight) && halfHeight > 0 &&
    (stepHeight === undefined || isFiniteNumber(stepHeight))
}

const hasValidResolveConfig = (value: unknown): boolean => {
  if (!isRecord(value)) return false
  const environment = value['environment']
  if (!isRecord(environment)) return false
  return hasValidResolveCallbacks(value, environment) && hasValidResolveDimensions(value)
}

const invalidSimPhysicsConfig = (config: unknown): SimPhysicsConfigError | undefined => {
  if (!isRecord(config)) return { _tag: 'SimPhysicsConfigError', field: 'config' }

  const walkSpeed = config['walkSpeed']
  const jumpSpeed = config['jumpSpeed']
  if (!isNonnegativeFiniteNumber(walkSpeed))
    return { _tag: 'SimPhysicsConfigError', field: 'walkSpeed' }
  if (!isNonnegativeFiniteNumber(jumpSpeed))
    return { _tag: 'SimPhysicsConfigError', field: 'jumpSpeed' }
  if (!hasValidResolveConfig(config['resolve'])) return { _tag: 'SimPhysicsConfigError', field: 'resolve' }

  return undefined
}

export type LandingImpact = {
  readonly fallDistance: number
  readonly impactVelocityY: number
}

/**
 * Inputs and integration results for mc-sim's tick stage.
 *
 * Note what is NOT here, because the absence is the design: no position, no
 * pose, no tick counter, no accumulated time, no frame count. `PlayerService`
 * owns the pose, `TimeService` owns the clock, and `GameLoop` already counts
 * frames — a copy of any of them here would be a second answer to a question
 * this repository exists to have exactly one answer to, which is the failure
 * mx-gameplay described when it deleted its own copy of the time of day.
 */
export type SimFrameState = {
  /**
   * An override for the resolved feet position at the next simulation tick.
   *
   * `Option`, and taken with `getAndSet(none)` rather than read with `get`,
   * because an override belongs to the tick that consumes it. A plain
   * value would be re-applied on every later tick, so a stalled integrator
   * producer would not read as "no override" but would actively overwrite
   * anything else that had legitimately moved them — a teleport, or a world
   * load's `PlayerService.restore`. Draining it is what makes "the integrator
   * spoke on this frame" distinguishable from "it spoke once, ages ago".
   */
  readonly resolvedFeetPosition: Ref.Ref<Option.Option<Position>>
  readonly movementIntent: Ref.Ref<MovementIntent>
  readonly jumpIntent: Ref.Ref<boolean>
  readonly sneakIntent: Ref.Ref<boolean>
  /** The boots the player wears; the stage reads their depth_strider level for water movement. */
  readonly feetItem: Ref.Ref<EquipmentItem | null>
  /** Whether the game mode lets the player fly (Java's `abilities.mayfly`); a host writes it. */
  readonly flightAllowed: Ref.Ref<boolean>
  /** Creative flight. Toggled by a double jump while allowed, cleared on landing and when not allowed. */
  readonly flight: Ref.Ref<CreativeFlightState>
  /** The double-jump window and the previous tick's jump key. */
  readonly jumpTrigger: Ref.Ref<JumpTrigger>
  readonly velocity: Ref.Ref<VelocityVector>
  readonly isGrounded: Ref.Ref<boolean>
  readonly accumulatedFallDistance: Ref.Ref<number>
  readonly landingImpact: Ref.Ref<Option.Option<LandingImpact>>
  readonly physicsConfig: Ref.Ref<Option.Option<SimPhysicsConfig>>
}

export type SimInputPort = {
  readonly setMovementIntent: (intent: MovementIntent) => Effect.Effect<void>
  readonly setJumpIntent: (pressed: boolean) => Effect.Effect<void>
  readonly setSneakIntent: (pressed: boolean) => Effect.Effect<void>
  readonly setFeetItem: (item: EquipmentItem | null) => Effect.Effect<void>
  readonly setFlightAllowed: (allowed: boolean) => Effect.Effect<void>
}

const boundedIntent = (value: number): number =>
  Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0

export const makeSimInputPort = (state: SimFrameState): SimInputPort => ({
  setMovementIntent: (intent) =>
    Ref.set(state.movementIntent, {
      forward: boundedIntent(intent.forward),
      strafe: boundedIntent(intent.strafe),
    }),
  setJumpIntent: (pressed) => Ref.set(state.jumpIntent, pressed),
  setSneakIntent: (pressed) => Ref.set(state.sneakIntent, pressed),
  setFeetItem: (item) => Ref.set(state.feetItem, item),
  setFlightAllowed: (allowed) => Ref.set(state.flightAllowed, allowed),
})

/**
 * An Effect rather than a constant, so a test, each preview and the game can
 * hold their own.
 *
 * plan.md §3.8 records app-scope singletons as among the reference's worst bug
 * sources: a second world load inherited the first world's fibers and refs and
 * deadlocked. `application/game-loop.ts` is re-entrant from its first commit for
 * the same reason and this file must not undo it.
 */
export const makeSimFrameState: Effect.Effect<SimFrameState> = Effect.gen(function* () {
  const zeroVelocity = yield* Effect.orDie(Effect.fromResult(BlocksPerSecond.result(0)))
  return yield* Effect.all({
    resolvedFeetPosition: Ref.make(Option.none<Position>()),
    movementIntent: Ref.make<MovementIntent>({ forward: 0, strafe: 0 }),
    jumpIntent: Ref.make(false),
    sneakIntent: Ref.make(false),
    feetItem: Ref.make<EquipmentItem | null>(null),
    flightAllowed: Ref.make(false),
    flight: Ref.make<CreativeFlightState>(createCreativeFlightState()),
    jumpTrigger: Ref.make(INITIAL_JUMP_TRIGGER),
    velocity: Ref.make<VelocityVector>({
      x: zeroVelocity,
      y: zeroVelocity,
      z: zeroVelocity,
    }),
    isGrounded: Ref.make(false),
    accumulatedFallDistance: Ref.make(0),
    landingImpact: Ref.make(Option.none<LandingImpact>()),
    physicsConfig: Ref.make(Option.none<SimPhysicsConfig>()),
  })
})

/**
 * Clear fall tracking across an authored discontinuity such as teleport,
 * restore or respawn. This prevents distance from two unrelated poses being
 * combined into one landing event.
 */
export const resetLandingImpact = (state: SimFrameState): Effect.Effect<void> =>
  Effect.all(
    [
      Ref.set(state.accumulatedFallDistance, 0),
      Ref.set(state.landingImpact, Option.none<LandingImpact>()),
    ],
    { discard: true },
  )

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'

const isFiniteRecord = (value: unknown, keys: ReadonlyArray<string>): boolean =>
  isRecord(value) && keys.every((key) => isFiniteNumber(value[key]))

/** `Option.none`, or `Option.some` of a value `valid` accepts. */
const isOptionOf = (value: unknown, valid: (inner: unknown) => boolean): boolean =>
  Option.isOption(value) && (Option.isNone(value) || valid(value.value))

/** An Effect `Ref` carries this type id; there is no public predicate in the installed version. */
const isRef = (value: unknown): value is Ref.Ref<unknown> => isRecord(value) && '~effect/Ref' in value

/**
 * What each field of an externally supplied `SimFrameState` must hold. Typed over the keys of
 * `SimFrameState`, so a new field cannot be added without saying how it is checked.
 */
const frameStateChecks: Readonly<Record<keyof SimFrameState, (value: unknown) => boolean>> = {
  resolvedFeetPosition: (value) => isOptionOf(value, (feet) => isFiniteRecord(feet, ['x', 'y', 'z'])),
  movementIntent: (value) => isFiniteRecord(value, ['forward', 'strafe']),
  jumpIntent: isBoolean,
  sneakIntent: isBoolean,
  feetItem: (value) => value === null || (isRecord(value) && Result.isSuccess(waterMovementEfficiency(value))),
  flightAllowed: isBoolean,
  flight: (value) => isRecord(value) && isBoolean(value['enabled']),
  jumpTrigger: (value) =>
    isRecord(value) &&
    isBoolean(value['wasJumping']) &&
    Number.isSafeInteger(value['ticksLeft']) &&
    Number(value['ticksLeft']) >= 0,
  velocity: (value) => isFiniteRecord(value, ['x', 'y', 'z']),
  isGrounded: isBoolean,
  accumulatedFallDistance: isNonnegativeFiniteNumber,
  landingImpact: (value) => isOptionOf(value, (impact) => isFiniteRecord(impact, ['fallDistance', 'impactVelocityY'])),
  physicsConfig: (value) => isOptionOf(value, (config) => invalidSimPhysicsConfig(config) === undefined),
}

/**
 * Checks a `SimFrameState` a caller built (or kept) itself, at construction: every field must be a
 * `Ref`, and hold a value of the right shape now. Nothing is checked again later, so a host that
 * writes a bad value afterwards gets the same defect in that tick as it would from the input port.
 */
const invalidSimFrameState = (state: unknown): SimPhysicsConfigError | undefined => {
  const rejected: SimPhysicsConfigError = { _tag: 'SimPhysicsConfigError', field: 'state' }
  if (!isRecord(state)) return rejected
  const valid = Object.entries(frameStateChecks).every(([key, check]) => {
    const ref = state[key]
    return isRef(ref) && check(Ref.getUnsafe(ref))
  })
  return valid ? undefined : rejected
}

/**
 * The one stage mc-sim registers.
 *
 * Note what is NOT here: any resolution of a total order, and — uniquely in the
 * roster so far — any `after` at all. `stage-ids.ts` gives the three reasons.
 * The array is a single element and stays an array because that is
 * `GameModule.frameStages`' type, not because a second stage is expected.
 */
export const simStages = (
  state: SimFrameState,
  time: TimeServiceApi,
  player: PlayerServiceApi,
  crops: CropServiceApi,
): ReadonlyArray<StageRegistration> => [
  {
    id: SIM_STAGE_IDS.physics,
    // No `after`, and that is a decision with an argument behind it rather than
    // an omission: see `stage-ids.ts`'s `UPSTREAM_STAGE_IDS`. mc-sim is the
    // bottom of the experience-facing order, it cannot see the one repository
    // whose stage plausibly precedes it (mc-render, which depends on mc-sim),
    // and a build with no input stage at all — a scenario test, a headless
    // server — is still a correct simulation.
    run: (dt) =>
      Effect.gen(function* () {
        // Landing impact is a one-tick signal. Consumers must read it after
        // this stage and before the next tick starts.
        yield* Ref.set(state.landingImpact, Option.none<LandingImpact>())

        // The tick runner invokes this stage once per simulation tick, so the
        // world clock advances by one tick without using the frame delta.
        // `StageRegistration.run` has no typed error channel. Keep the time
        // service's validation failure visible as a defect at this integration
        // boundary; direct callers can still handle the typed BrandError.
        yield* Effect.orDie(time.advance(NonNegativeTickCount(1)))
        yield* crops.advance(dt)

        // Resolved-position overrides win for one tick and skip physics.
        // Draining the mailbox prevents a stale position from being re-applied.
        const resolved = yield* Ref.getAndSet(state.resolvedFeetPosition, Option.none<Position>())
        if (Option.isSome(resolved)) {
          yield* resetLandingImpact(state)
          yield* Effect.orDie(player.moveTo(resolved.value))
          return
        }

        const physicsConfig = yield* Ref.get(state.physicsConfig)
        if (Option.isNone(physicsConfig)) {
          yield* resetLandingImpact(state)
          return
        }

        const config = physicsConfig.value
        const pose = yield* player.pose
        const movementIntent = yield* Ref.get(state.movementIntent)
        const jumpIntent = yield* Ref.get(state.jumpIntent)
        const sneakIntent = yield* Ref.get(state.sneakIntent)
        const velocity = yield* Ref.get(state.velocity)
        const wasGrounded = yield* Ref.get(state.isGrounded)
        // Double jump, then the flight toggle. mc-physics clears flight itself when it is not allowed.
        const flightAllowed = yield* Ref.get(state.flightAllowed)
        const jumpStep = advanceJumpTrigger(yield* Ref.get(state.jumpTrigger), jumpIntent, flightAllowed)
        yield* Ref.set(state.jumpTrigger, jumpStep.trigger)
        const flight = toggleCreativeFlight(
          yield* Ref.get(state.flight),
          flightAllowed,
          jumpStep.togglePressed,
        )
        yield* Ref.set(state.flight, flight)
        // While flying the sneak key means "descend" (Java: no crouching while `abilities.flying`),
        // and the jump key means "ascend", so neither takes its walking meaning.
        const flying = flight.enabled
        const sneaking = sneakIntent && !flying
        // `sneaking` is driven by the sneak intent alone, so a host cannot leave a
        // stale edge clamp in `config.resolve`.
        const resolveOptions: ResolveOptions = {
          ...config.resolve,
          halfWidth: PLAYER_HALF_WIDTH,
          halfHeight: PLAYER_HALF_HEIGHT,
          sneaking,
        }
        const movementConfig = yield* Effect.orDie(
          Effect.fromResult(
            Result.flatMap(
              Result.all([BlocksPerSecond.result(config.walkSpeed), BlocksPerSecond.result(config.jumpSpeed)]),
              ([walkSpeed, jumpSpeed]) => movementConfigFor(walkSpeed, jumpSpeed),
            ),
          ),
        )
        // Sprint has no input yet, so it is always false.
        const movementInput: MovementInput = {
          forward: movementIntent.forward,
          strafe: movementIntent.strafe,
          yawRadians: pose.yawRadians,
          sprint: false,
          sneak: sneaking,
          jumpPressed: jumpIntent && !flying,
        }
        const footY = yield* Effect.orDie(Effect.fromResult(FootY.result(pose.feetPosition.y)))
        const centreY = yield* Effect.orDie(
          Effect.fromResult(centreOfFoot(footY, PLAYER_HALF_HEIGHT)),
        )
        const priorBody: Body = {
          kind: 'dynamic',
          x: pose.feetPosition.x,
          y: centreY,
          z: pose.feetPosition.z,
          vx: velocity.x,
          vy: velocity.y,
          vz: velocity.z,
        }
        let supportedNow = false
        if (movementInput.jumpPressed && !wasGrounded) {
          // A body at rest on a surface it has not yet been marked grounded on
          // (the first tick after a teleport) may still jump.
          const supportResolution = yield* Effect.orDie(
            Effect.fromResult(
              resolveBody(
                { ...priorBody, kind: 'kinematic', vx: BlocksPerSecond(0), vz: BlocksPerSecond(0) },
                dt,
                resolveOptions,
              ),
            ),
          )
          supportedNow = supportResolution.isGrounded
        }
        // A flying body reads nothing from the world: see `FLIGHT_CONTEXT`.
        const contextBefore = flying
          ? FLIGHT_CONTEXT
          : yield* Effect.orDie(
              Effect.fromResult(movementContextAt(resolveOptions, priorBody, wasGrounded || supportedNow)),
            )
        const efficiency = yield* Effect.orDie(
          Effect.fromResult(waterMovementEfficiency(yield* Ref.get(state.feetItem))),
        )
        const inputConfig = yield* Effect.orDie(
          Effect.fromResult(inputMovementConfig(movementConfig, contextBefore, flying, efficiency)),
        )
        const moved = yield* Effect.orDie(
          Effect.fromResult(applyMovementInput(priorBody, movementInput, contextBefore, inputConfig)),
        )
        // Sets the vertical speed from the keys while flying and leaves the body alone otherwise.
        const body = yield* Effect.orDie(
          Effect.fromResult(
            applyCreativeFlightInput(
              moved,
              flight,
              { ascend: jumpIntent, descend: sneakIntent },
              FLIGHT_VERTICAL_SPEED,
            ),
          ),
        )
        const integration = flying ? NO_GRAVITY : {}
        // `stepBody` is the only mc-physics entry that applies the sneak edge clamp
        // (`resolveBody` alone has no previous position to clamp against). Fall
        // tracking still needs the integrated body, and `integrateBody` is the same
        // pure step `stepBody` performs first.
        const integrated = yield* Effect.orDie(Effect.fromResult(integrateBody(body, dt, integration)))
        const resolvedBody = yield* Effect.orDie(
          Effect.fromResult(stepBody(body, dt, resolveOptions, integration)),
        )
        const priorAccumulatedFallDistance = yield* Ref.get(state.accumulatedFallDistance)
        const accumulatedFallDistance = yield* Effect.orDie(
          Effect.fromResult(BlockLength.result(priorAccumulatedFallDistance)),
        )
        const fallTrackingBefore: FallTrackingState = {
          accumulatedFallDistance,
          isGrounded: wasGrounded,
        }
        const fallTracking = yield* Effect.orDie(
          Effect.fromResult(advanceFallTracking(fallTrackingBefore, body, integrated, resolvedBody)),
        )
        // Java scales the fall distance after adding the tick's drop, landing tick included, by the
        // fluid the move started in.
        const fallScale = contextBefore.fluid === 'lava' ? 0.5 : 1

        // The context at the resolved position serves two readers: fall tracking, which
        // forgets the fall while the body is in water or on a ladder, and friction or fluid drag, which
        // slows a body that just stepped onto ice or off a ladder by where it ended up.
        const contextAfter = flying
          ? FLIGHT_CONTEXT
          : {
              ...(yield* Effect.orDie(
                Effect.fromResult(movementContextAt(resolveOptions, resolvedBody.body, resolvedBody.isGrounded)),
              )),
              horizontalCollision: resolvedBody.horizontalCollision,
            }
        const onClimbable = yield* Effect.orDie(Effect.fromResult(isOnClimbable(contextAfter)))
        // Vanilla clears the fall distance every tick the body is flying, in water or on a ladder.
        if (flying || contextAfter.fluid === 'water' || onClimbable) {
          // `landingImpact` was already cleared at the start of the tick.
          yield* Ref.set(state.accumulatedFallDistance, 0)
        } else {
          if (fallTracking.landingImpact !== null) {
            yield* Ref.set(
              state.landingImpact,
              Option.some({
                ...fallTracking.landingImpact,
                fallDistance: BlockLength(fallTracking.landingImpact.fallDistance * fallScale),
              }),
            )
          }
          yield* Ref.set(
            state.accumulatedFallDistance,
            BlockLength(fallTracking.state.accumulatedFallDistance * fallScale),
          )
        }
        const settled = yield* Effect.orDie(
          Effect.fromResult(
            settleBody({
              body: resolvedBody.body,
              input: movementInput,
              context: contextAfter,
              config: movementConfig,
              onClimbable,
              efficiency,
              deltaTime: dt,
            }),
          ),
        )
        yield* Ref.set(
          state.velocity,
          {
            x: settled.vx,
            y: settled.vy,
            z: settled.vz,
          },
        )
        yield* Ref.set(state.isGrounded, resolvedBody.isGrounded)
        // Touching the ground ends flight (Java: `onGround() && abilities.flying` after the move).
        if (flying && resolvedBody.isGrounded) yield* Ref.set(state.flight, createCreativeFlightState())
        const feetY = yield* Effect.orDie(
          Effect.fromResult(footOfCentre(resolvedBody.body.y, PLAYER_HALF_HEIGHT)),
        )
        const positionY = yield* Effect.orDie(Effect.fromResult(PositionAxis.result(feetY)))
        yield* Effect.orDie(player.moveTo(
          position(
            resolvedBody.body.x,
            positionY,
            resolvedBody.body.z,
          ),
        ))
      }),
  },
]

/**
 * Build the module's state and its stages together, acquiring the services the
 * stage writes through.
 *
 * This is exactly `GameModule.frameStages` — see `simModule` below. The services
 * are acquired HERE, at registration time, which is the whole reason kernel made
 * `frameStages` an Effect: with a plain array there is no context in which to
 * acquire anything, so every service any stage touched would have had to live in
 * `FrameServices`, and kernel — tier 1 — would have had to name mc-sim's
 * services to declare it. See `mc-kernel/domain/frame.ts`.
 */
export const makeSimStages: Effect.Effect<
  ReadonlyArray<StageRegistration>,
  never,
  TimeService | PlayerService | CropService
> = Effect.gen(function* () {
  const time = yield* TimeService
  const player = yield* PlayerService
  const crops = yield* CropService
  const state = yield* makeSimFrameState
  return simStages(state, time, player, crops)
})

const SIM_STAGE_SERVICES = Effect.all({
  time: TimeService,
  player: PlayerService,
  crops: CropService,
})

/** The stages over a state the caller already holds (validated by the caller). */
const stagesOver = (
  state: SimFrameState,
): Effect.Effect<ReadonlyArray<StageRegistration>, never, TimeService | PlayerService | CropService> =>
  Effect.map(SIM_STAGE_SERVICES, ({ time, player, crops }) => simStages(state, time, player, crops))

/**
 * `state` is optional: omitted, a fresh state is made as before. Supplied, the stages run over it,
 * so a host that reads and writes the state itself keeps one copy. It is checked at construction;
 * a state that is not a record of `Ref`s holding valid values fails with `field: 'state'`.
 */
export const makeSimStagesWithPhysics = (
  config: SimPhysicsConfig,
  state?: SimFrameState,
): Effect.Effect<ReadonlyArray<StageRegistration>, SimPhysicsConfigError, TimeService | PlayerService | CropService> => {
  const error = invalidSimPhysicsConfig(config) ?? (state === undefined ? undefined : invalidSimFrameState(state))
  if (error !== undefined) return Effect.fail(error)
  return Effect.gen(function* () {
    const frameState = state ?? (yield* makeSimFrameState)
    yield* Ref.set(frameState.physicsConfig, Option.some(config))
    return yield* stagesOver(frameState)
  })
}

/**
 * The stages over a state the caller holds, with no physics configuration of their own: the caller
 * may set `physicsConfig` in the state itself. Checked like the optional `state` above.
 */
export const makeSimStagesFor = (
  state: SimFrameState,
): Effect.Effect<ReadonlyArray<StageRegistration>, SimPhysicsConfigError, TimeService | PlayerService | CropService> => {
  const error = invalidSimFrameState(state)
  return error === undefined ? stagesOver(state) : Effect.fail(error)
}

export const simModule: GameModule<
  InventoryService | PlayerService | TimeService | CropService,
  ItemStackFailure | PlayerServiceInputError | RecipeFailure | PlayerStorageFailure,
  never,
  PlayerService | TimeService | CropService
> = {
  layers: Layer.mergeAll(
    InventoryServiceLayer(),
    PlayerServiceLayer(),
    TimeServiceLayer(),
    CropServiceLayer,
  ),
  frameStages: makeSimStages,
}

/**
 * The module's stages together with the state they close over.
 *
 * `makeSimStages` deliberately does not expose the state: a consumer that could
 * reach into it could write the player's position without going through
 * `PlayerService`, which is the ownership inversion `domain/camera-pose.ts`
 * exists to prevent, wearing a different hat. Previews and tests need it, so
 * they get it here, explicitly, and the name says what it is for.
 *
 * Like `makeSimStages` it runs IN a context and cannot bring its own — see
 * mc-render's note on why a standalone Layer constant is a trap, which applies
 * verbatim: the stateful service layers are `Layer.effect`, so
 * providing one twice is two services, and a stage closes over the instance it
 * was handed.
 */
/** The type of `simModule`, so a module built over a caller's state has the same shape. */
export type SimGameModule = typeof simModule

/**
 * `simModule` over a state the caller holds, for a host that reads and writes the state itself.
 * `GameModule.frameStages` cannot fail, so the state is checked here, at construction, and a bad one
 * fails with `field: 'state'` instead of becoming a defect when the stages are built.
 */
export const makeSimModuleFor = (
  state: SimFrameState,
): Effect.Effect<SimGameModule, SimPhysicsConfigError> => {
  const error = invalidSimFrameState(state)
  return error === undefined
    ? Effect.succeed({ ...simModule, frameStages: stagesOver(state) })
    : Effect.fail(error)
}

export const makeSimStagesForPreview: Effect.Effect<
  { readonly state: SimFrameState; readonly stages: ReadonlyArray<StageRegistration> },
  never,
  TimeService | PlayerService | CropService
> = Effect.gen(function* () {
  const time = yield* TimeService
  const player = yield* PlayerService
  const crops = yield* CropService
  const state = yield* makeSimFrameState
  return { state, stages: simStages(state, time, player, crops) }
})

/**
 * Physics-enabled stages together with the input state a production host owns.
 * The host writes movement and jump intent; player position remains owned by
 * `PlayerService` and is sampled afresh by the stage on every tick.
 */
export const makeControllableSimStagesWithPhysics = (
  config: SimPhysicsConfig,
  state?: SimFrameState,
): Effect.Effect<
  {
    readonly state: SimFrameState
    readonly stages: ReadonlyArray<StageRegistration>
    readonly input: SimInputPort
  },
  SimPhysicsConfigError,
  TimeService | PlayerService | CropService
> => {
  const error = invalidSimPhysicsConfig(config) ?? (state === undefined ? undefined : invalidSimFrameState(state))
  if (error !== undefined) return Effect.fail(error)
  return Effect.gen(function* () {
    const frameState = state ?? (yield* makeSimFrameState)
    yield* Ref.set(frameState.physicsConfig, Option.some(config))
    return { state: frameState, stages: yield* stagesOver(frameState), input: makeSimInputPort(frameState) }
  })
}
