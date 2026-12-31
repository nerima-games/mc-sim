/**
 * Named regression tests for mc-sim's contribution to the frame.
 *
 * Two things are being pinned, and neither is visible to `tsc` or to
 * import-based dependency checks, because both are expressed with STRINGS rather
 * than with imports:
 *
 *   - plan.md §2.3-1 / §2.3-3 — WHAT is declared: one id, and no `after` edge at
 *     all. `stages/stage-ids.ts` argues why the empty edge set is a decision.
 *   - the stage does its per-tick work THROUGH `TimeService` and
 *     `PlayerService` rather than keeping a copy of what they own. That is the
 *     failure mx-gameplay described when it deleted its own time-of-day state
 *     (`mx-gameplay/stages/registration.ts:276-284`), and a stage is the easiest
 *     place in the repository to reintroduce it: nothing stops a registration
 *     allocating a `Ref` and calling it the clock.
 */
import { describe, expect, it } from '@effect/vitest'
import {
  BlocksPerSecond,
  BlockLength,
  FULL_BLOCK_SHAPE,
  PLAYER_HALF_HEIGHT,
  PLAYER_HALF_WIDTH,
  SLAB_SHAPE,
  TERMINAL_VELOCITY_Y,
  type VelocityVector,
} from '@nerima-games/mc-physics'
import { Effect, Layer, Option, Ref, Result } from 'effect'
import { CropService, CropServiceLayer } from '../src/application/crop-service'
import {
  InventoryService,
  InventoryServiceLayer,
} from '../src/application/inventory-service'
import { itemStack, type ItemStackFailure } from '../src/domain/inventory'
import type { PlayerStorageFailure } from '../src/domain/player-storage'
import type { RecipeFailure } from '../src/domain/recipe'
import { PlayerService, PlayerServiceLayer, type PlayerServiceInputError } from '../src/application/player-service'
import { TimeService, TimeServiceLayer } from '../src/application/time-service'
import { DEFAULT_TICK_DURATION } from '../src/domain/fixed-step'
import type { CropLocation } from '../src/domain/crop'
import { runStagesForTicks } from '../src/stages/tick-registration'
import { BlockAxis, blockPosition } from '@nerima-games/mc-kernel/domain/coordinates'
import {
  DeltaTimeSecs,
  EpochMillis,
  FixedClockLayer,
  MonotonicTimeSecs,
  NonNegativeTickCount,
  PositionAxis,
  position as kernelPosition,
  StageId,
  type GameModule,
  type StageRegistration,
} from '@nerima-games/mc-kernel'
import * as Time from '../src/domain/time-of-day'
import {
  makeControllableSimStagesWithPhysics,
  makeSimFrameState,
  makeSimStages,
  makeSimStagesForPreview,
  makeSimStagesWithPhysics,
  resetLandingImpact,
  simModule,
  simStages,
  type LandingImpact,
  type MovementIntent,
  type SimPhysicsConfig,
  type SimPhysicsConfigError,
} from '../src/stages/registration'
import * as PublicApi from '../src/index'
import { INITIAL_JUMP_TRIGGER, predictPlayerMovement } from '../src/stages/player-movement'
import type {
  LandingImpact as PublicLandingImpact,
  MovementIntent as PublicMovementIntent,
  SimPhysicsConfig as PublicSimPhysicsConfig,
  SimPhysicsConfigError as PublicSimPhysicsConfigError,
} from '../src/index'
import {
  EXPERIENCE_MODULE_STAGE_PREFIXES,
  OWN_STAGE_PREFIX,
  SIM_STAGE_IDS,
  UPSTREAM_STAGE_IDS,
} from '../src/stages/stage-ids'

const SimulationLayer = Layer.mergeAll(
  InventoryServiceLayer(),
  PlayerServiceLayer(),
  TimeServiceLayer(),
  CropServiceLayer,
)

const velocity = (x: number, y: number, z: number): VelocityVector => ({
  x: BlocksPerSecond(x),
  y: BlocksPerSecond(y),
  z: BlocksPerSecond(z),
})

const position = (x: number, y: number, z: number) =>
  kernelPosition(PositionAxis(x), PositionAxis(y), PositionAxis(z))

/**
 * `FrameServices` is `ClockPort` (the alias imported directly from mc-kernel),
 * so running a stage means discharging a clock even when the stage
 * does not read one. Frozen rather than moving: nothing below measures a
 * duration, and a clock that advanced by itself would make it impossible to
 * tell "the stage read the clock" from "the stage did not".
 */
const FrozenClockLayer = FixedClockLayer({
  monotonicSecs: MonotonicTimeSecs(1_000),
  wallClockEpochMillis: EpochMillis(1_700_000_000_000),
})

// mc-physics 0.2.0 dropped `ResolveOptions.isBlockSolid` for `blockPropertiesAt`, and a
// `blockShapeAt` no longer falls through to it when a cell's shape is `null` (it used to,
// via `??`; see mc-physics CHANGELOG.md 0.2.0 patch notes). `blockPropertiesAt` is therefore
// unreachable whenever `blockShapeAt` is supplied, so the fixture expresses solidity as a
// full-cube shape and leaves `blockPropertiesAt` a dead stub for the type.
const makePhysicsConfig = (
  isBlockSolid: (bx: number, by: number, bz: number) => boolean,
): SimPhysicsConfig => ({
  resolve: {
    halfWidth: PLAYER_HALF_WIDTH,
    halfHeight: PLAYER_HALF_HEIGHT,
    environment: { blockAt: () => Result.succeed(null) },
    blockPropertiesAt: () => Result.succeed(null),
    blockShapeAt: (bx, by, bz) => (isBlockSolid(bx, by, bz) ? FULL_BLOCK_SHAPE : null),
  },
  walkSpeed: 4,
  jumpSpeed: 7,
})

const AirPhysicsConfig = makePhysicsConfig(() => false)
const FloorPhysicsConfig = makePhysicsConfig((_bx, by) => by === -1)

describe('player movement prediction', () => {
  it('accepts a frozen terrain snapshot', () => {
    const config: SimPhysicsConfig = { ...AirPhysicsConfig, resolve: { ...AirPhysicsConfig.resolve,
      environment: Object.freeze({ ...AirPhysicsConfig.resolve.environment }),
    } }
    const result = predictPlayerMovement({
      pose: { feetPosition: position(0.5, 1, 0.5), yawRadians: 0, pitchRadians: 0 },
      velocity: velocity(0, 0, 0), grounded: false, movement: { forward: 1, strafe: 0 },
      jump: false, sneak: false, flight: { enabled: false }, flightAllowed: false,
      jumpTrigger: INITIAL_JUMP_TRIGGER, feetItem: null, config, deltaTime: DeltaTimeSecs(0.05),
      accumulatedFallDistance: BlockLength(0), resolvedPositionPending: false, physicsEnabled: true, isKnownCell: () => true,
    })
    expect(result.kind).toBe('predicted')
  })

  it('fails closed for overrides, disabled physics, and missing terrain', () => {
    const config: SimPhysicsConfig = { ...AirPhysicsConfig, resolve: { ...AirPhysicsConfig.resolve, blockIdAt: () => 0 } }
    const request = {
      pose: { feetPosition: position(0.5, 1, 0.5), yawRadians: 0, pitchRadians: 0 },
      velocity: velocity(0, 0, 0), grounded: false, movement: { forward: 1, strafe: 0 },
      jump: false, sneak: false, flight: { enabled: false }, flightAllowed: false,
      jumpTrigger: INITIAL_JUMP_TRIGGER, feetItem: null, config, deltaTime: DeltaTimeSecs(0.05),
      accumulatedFallDistance: BlockLength(0), resolvedPositionPending: false, physicsEnabled: true, isKnownCell: () => true,
    }
    expect(predictPlayerMovement({ ...request, resolvedPositionPending: true })).toStrictEqual({ kind: 'unavailable', reason: 'override' })
    expect(predictPlayerMovement({ ...request, physicsEnabled: false })).toStrictEqual({ kind: 'unavailable', reason: 'physics-disabled' })
    expect(predictPlayerMovement({ ...request, config: AirPhysicsConfig }).kind).toBe('predicted')
    expect(predictPlayerMovement({ ...request, isKnownCell: () => false })).toStrictEqual({ kind: 'unavailable', reason: 'unknown-terrain' })
    expect(Reflect.apply(predictPlayerMovement, undefined, [{ ...request, isKnownCell: () => 'unknown' }]))
      .toStrictEqual({ kind: 'unavailable', reason: 'unknown-terrain' })
    expect(predictPlayerMovement({ ...request, isKnownCell: () => false, movement: { forward: Number.NaN, strafe: 0 } }))
      .toStrictEqual({ kind: 'unavailable', reason: 'unknown-terrain' })
    expect(predictPlayerMovement({ ...request,
      config: { ...config, resolve: { ...config.resolve, stepHeight: BlockLength(0.6) } },
      isKnownCell: (_x, y) => y !== 3,
    })).toStrictEqual({ kind: 'unavailable', reason: 'unknown-terrain' })
    let upperCellReads = 0
    expect(predictPlayerMovement({ ...request,
      config: { ...config, resolve: { ...config.resolve, stepHeight: BlockLength(0.6) } },
      isKnownCell: (_x, y) => y !== 3 || ++upperCellReads === 1,
    })).toStrictEqual({ kind: 'unavailable', reason: 'unknown-terrain' })
    expect(Reflect.apply(predictPlayerMovement, undefined, [{ ...request, physicsEnabled: undefined }]))
      .toStrictEqual({ kind: 'unavailable', reason: 'invalid-input' })
    expect(Reflect.apply(predictPlayerMovement, undefined, [{ ...request, resolvedPositionPending: undefined }]))
      .toStrictEqual({ kind: 'unavailable', reason: 'invalid-input' })
    expect(predictPlayerMovement({ ...request, config: { ...config, resolve: { ...config.resolve, blockIdAt: () => null } } }))
      .toStrictEqual({ kind: 'unavailable', reason: 'unknown-terrain' })
    expect(predictPlayerMovement({ ...request, isKnownCell: () => { throw new Error('terrain read failed') } }))
      .toStrictEqual({ kind: 'unavailable', reason: 'terrain-read-failed' })
    expect(predictPlayerMovement({ ...request, config: { ...config, resolve: { ...config.resolve,
      blockIdAt: () => { throw new Error('terrain read failed') },
    } } })).toStrictEqual({ kind: 'unavailable', reason: 'terrain-read-failed' })
    expect(predictPlayerMovement({ ...request, config: { ...config, resolve: { ...config.resolve,
      environment: { blockAt: () => { throw new Error('terrain read failed') } },
    } } })).toStrictEqual({ kind: 'unavailable', reason: 'terrain-read-failed' })
    expect(predictPlayerMovement({ ...request, config: { ...config, resolve: {
      halfWidth: PLAYER_HALF_WIDTH, halfHeight: PLAYER_HALF_HEIGHT,
      environment: { blockAt: () => Result.succeed(null) },
      blockPropertiesAt: () => { throw new Error('terrain read failed') },
    } } })).toStrictEqual({ kind: 'unavailable', reason: 'terrain-read-failed' })
    expect(predictPlayerMovement({ ...request,
      config: { ...config, resolve: { ...config.resolve, stepHeight: BlockLength(0.6) } },
      isKnownCell: (_x, y) => { if (y === 3) throw new Error('terrain read failed'); return true },
    })).toStrictEqual({ kind: 'unavailable', reason: 'terrain-read-failed' })
    const lookupFailure = Result.getOrThrow(Result.flip(BlockAxis.result(Number.NaN)))
    expect(predictPlayerMovement({ ...request, config: { ...config, resolve: { ...config.resolve,
      environment: { blockAt: () => Result.fail(lookupFailure) },
    } } })).toStrictEqual({ kind: 'unavailable', reason: 'terrain-read-failed' })
    expect(predictPlayerMovement({ ...request, pose: { ...request.pose, feetPosition: position(0.5, 0.2, 0.5) },
      velocity: velocity(0, -5, 0), config: { ...FloorPhysicsConfig, resolve: { ...FloorPhysicsConfig.resolve,
        blockIdAt: () => 0, bouncinessAt: () => { throw new Error('terrain read failed') },
      } },
    })).toStrictEqual({ kind: 'unavailable', reason: 'terrain-read-failed' })
    expect(predictPlayerMovement({ ...request, config: { ...config, walkSpeed: Number.NaN } }))
      .toStrictEqual({ kind: 'unavailable', reason: 'invalid-input' })
    expect(predictPlayerMovement({ ...request, config: { ...config, resolve: { ...config.resolve, stepHeight: BlockLength(5000) } } }))
      .toStrictEqual({ kind: 'unavailable', reason: 'invalid-input' })
    const environmentIds = { ...config, resolve: { ...AirPhysicsConfig.resolve,
      environment: { ...AirPhysicsConfig.resolve.environment, blockIdAt: () => 0 } } }
    expect(predictPlayerMovement({ ...request, config: environmentIds }).kind).toBe('predicted')
    const sparseEnvironment = new Proxy(config.resolve.environment, {
      ownKeys: (target) => [...Reflect.ownKeys(target), 'missing'],
    })
    expect(predictPlayerMovement({ ...request,
      config: { ...config, resolve: { ...config.resolve, environment: sparseEnvironment } },
    }).kind).toBe('predicted')
    expect(predictPlayerMovement({ ...request, flight: { enabled: true }, flightAllowed: true }).kind).toBe('predicted')
  })

  it.effect('matches an independently advanced stage across terrain and fluid transitions', () =>
    Effect.gen(function* () {
      const player = yield* PlayerService
      const terrain = (solid: (x: number, y: number, z: number) => boolean,
        blockIdAt: (x: number, y: number, z: number) => number): SimPhysicsConfig => {
        const config = makePhysicsConfig(solid)
        return { ...config, resolve: { ...config.resolve, blockIdAt } }
      }
      const floor = (_x: number, y: number) => y === -1
      const ladder = terrain(floor, (x, y, z) => x === 0 && z === 0 && y >= 0 && y < 10 ? 18 : y === -1 ? 1 : 0)
      const diagonal = terrain((x, y, z) => y === -1 || (x === 1 && z === 1 && y >= 0), (_x, y) => y === -1 ? 1 : 0)
      const water = terrain(floor, (_x, y) => y === 0 ? 6 : y === -1 ? 1 : 0)
      const stepBase = terrain(floor, (_x, y) => y === -1 ? 1 : 0)
      const frozenFloor: SimPhysicsConfig = { ...stepBase, resolve: { ...stepBase.resolve,
        environment: Object.freeze({ ...stepBase.resolve.environment }),
      } }
      const receiverSensitive: SimPhysicsConfig = { ...stepBase, resolve: { ...stepBase.resolve,
        blockShapeAt: function (this: unknown, x, y) {
          return this === undefined && (y === -1 || (x === 1 && y === 0)) ? FULL_BLOCK_SHAPE : null
        },
      } }
      const step: SimPhysicsConfig = { ...stepBase, resolve: { ...stepBase.resolve,
        stepHeight: BlockLength(0.6),
        blockShapeAt: (x, y) => x === 1 && y === 0 ? SLAB_SHAPE : y === -1 ? FULL_BLOCK_SHAPE : null,
      } }
      const cases = [
        { config: stepBase, start: position(0.5, 0, 0.5), motion: velocity(0, 0, 0), grounded: true, input: { forward: 1, strafe: 0 }, flat: true },
        { config: { ...stepBase, resolve: { ...stepBase.resolve, stepHeight: BlockLength(0.6) } }, start: position(0.5, 0, 0.5), motion: velocity(0, 0, 0), grounded: true, input: { forward: 1, strafe: 0 }, flat: true },
        { config: frozenFloor, start: position(0.5, 0, 0.5), motion: velocity(0, 0, 0), grounded: true, input: { forward: 1, strafe: 0 }, flat: true },
        { config: receiverSensitive, start: position(0.65, 0, 0.5), motion: velocity(2, 0, 0), grounded: true, input: { forward: 0, strafe: 1 } },
        { config: ladder, start: position(0.5, 3, 0.5), motion: velocity(0, 0, 0), grounded: false, input: { forward: 1, strafe: 0 } },
        { config: step, start: position(0.85, 0, 0), motion: velocity(0, 0, 0), grounded: true, input: { forward: 0, strafe: 1 } },
        { config: diagonal, start: position(0.65, 0, 0.65), motion: velocity(2, 0, 2), grounded: true, input: { forward: 1, strafe: 1 } },
        { config: water, start: position(0.5, 1.2, 0.5), motion: velocity(0, -5, 0), grounded: false, input: { forward: 1, strafe: 0 } },
        { config: water, start: position(0.5, 0.9, 0.5), motion: velocity(0, 5, 0), grounded: false, input: { forward: 1, strafe: 0 } },
      ]
      for (const scenario of cases) {
        const { state, stages } = yield* makeControllableSimStagesWithPhysics(scenario.config)
        yield* player.moveTo(scenario.start)
        yield* Ref.set(state.velocity, scenario.motion)
        yield* Ref.set(state.isGrounded, scenario.grounded)
        yield* Ref.set(state.movementIntent, scenario.input)
        const result = predictPlayerMovement({
          pose: yield* player.pose, velocity: scenario.motion, grounded: scenario.grounded,
          movement: scenario.input, jump: false, sneak: false, flight: { enabled: false },
          flightAllowed: false, jumpTrigger: INITIAL_JUMP_TRIGGER, feetItem: null,
          config: scenario.config, deltaTime: DeltaTimeSecs(0.05), resolvedPositionPending: false,
          accumulatedFallDistance: BlockLength(0), physicsEnabled: true, isKnownCell: () => true,
        })
        expect(result.kind).toBe('predicted')
        if (result.kind !== 'predicted') continue
        expect((yield* player.pose).feetPosition).toStrictEqual(scenario.start)
        expect(yield* Ref.get(state.velocity)).toStrictEqual(scenario.motion)
        expect(yield* Ref.get(state.isGrounded)).toBe(scenario.grounded)
        yield* stages[0]?.run(DeltaTimeSecs(0.05)) ?? Effect.void
        expect((yield* player.pose).feetPosition).toStrictEqual(result.position)
        expect(yield* Ref.get(state.isGrounded)).toBe(result.grounded)
        expect(result.bodyRange.minX).toBeLessThanOrEqual(result.position.x - PLAYER_HALF_WIDTH)
        expect(result.bodyRange.maxX).toBeGreaterThanOrEqual(result.position.x + PLAYER_HALF_WIDTH)
        expect(result.bodyRange.minY).toBeLessThanOrEqual(result.position.y)
        if ('flat' in scenario) expect(result.bodyRange.minY).toBeGreaterThanOrEqual(0)
        expect(result.bodyRange.maxY + 1e-9).toBeGreaterThanOrEqual(result.position.y + 2 * PLAYER_HALF_HEIGHT)
        expect(result.bodyRange.minZ).toBeLessThanOrEqual(result.position.z - PLAYER_HALF_WIDTH)
        expect(result.bodyRange.maxZ).toBeGreaterThanOrEqual(result.position.z + PLAYER_HALF_WIDTH)
      }
    }).pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer)),
  )

  it.effect('predicts a flight toggle from the jump trigger without changing it', () =>
    Effect.gen(function* () {
      const player = yield* PlayerService
      const config: SimPhysicsConfig = { ...AirPhysicsConfig, resolve: { ...AirPhysicsConfig.resolve, blockIdAt: () => 0 } }
      const { state, stages } = yield* makeControllableSimStagesWithPhysics(config)
      const trigger = { ticksLeft: NonNegativeTickCount(2), wasJumping: false }
      yield* Ref.set(state.flightAllowed, true)
      yield* Ref.set(state.jumpTrigger, trigger)
      yield* Ref.set(state.jumpIntent, true)
      const result = predictPlayerMovement({
        pose: yield* player.pose, velocity: yield* Ref.get(state.velocity), grounded: false,
        movement: { forward: 0, strafe: 0 }, jump: true, sneak: false,
        flight: { enabled: false }, flightAllowed: true, jumpTrigger: trigger, feetItem: null,
        config, deltaTime: DeltaTimeSecs(0.05), resolvedPositionPending: false,
        accumulatedFallDistance: BlockLength(0), physicsEnabled: true, isKnownCell: () => true,
      })
      expect(result.kind).toBe('predicted')
      expect(yield* Ref.get(state.jumpTrigger)).toStrictEqual(trigger)
      yield* stages[0]?.run(DeltaTimeSecs(0.05)) ?? Effect.void
      if (result.kind === 'predicted') {
        expect((yield* player.pose).feetPosition).toStrictEqual(result.position)
        expect(yield* Ref.get(state.isGrounded)).toBe(result.grounded)
      }
    }).pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer)),
  )
})

const allAfterEdges = (stages: ReadonlyArray<StageRegistration>): ReadonlyArray<string> =>
  stages.flatMap((stage) => [...(stage.after ?? [])])

describe('§2.3-1 zero edges between experience modules', () => {
  it.effect('REGRESSION: no `after` edge names an experience module — mc-sim is their parent', () =>
    Effect.gen(function* () {
      const stages = yield* makeSimStages
      // mc-sim is a foundation module, so unlike the mx-* repositories NONE of
      // the four prefixes is its own: every one of them is a child, and an edge
      // to a child would invert the dependency while evading import-based checks,
      // which cannot see a string.
      const foreign = allAfterEdges(stages).filter((edge) =>
        EXPERIENCE_MODULE_STAGE_PREFIXES.some((prefix) => edge.startsWith(prefix)),
      )

      expect(foreign).toStrictEqual([])
      expect(EXPERIENCE_MODULE_STAGE_PREFIXES).not.toContain(OWN_STAGE_PREFIX)
    }).pipe(Effect.provide(SimulationLayer)),
  )

  it.effect('REGRESSION: every declared upstream stage belongs to a foundation repository', () =>
    Effect.sync(() => {
      for (const id of Object.values(UPSTREAM_STAGE_IDS)) {
        const isExperienceModule = EXPERIENCE_MODULE_STAGE_PREFIXES.some((prefix) =>
          String(id).startsWith(prefix),
        )
        expect(isExperienceModule).toBe(false)
      }
    }),
  )
})

describe('physics configuration validation', () => {
  it.effect('returns typed failures for non-finite speeds before building a stage', () =>
    Effect.gen(function* () {
      const walkFailure: SimPhysicsConfigError = yield* Effect.flip(
        makeControllableSimStagesWithPhysics({ ...AirPhysicsConfig, walkSpeed: Number.NaN }),
      )
      const jumpFailure: SimPhysicsConfigError = yield* Effect.flip(
        makeSimStagesWithPhysics({ ...AirPhysicsConfig, jumpSpeed: Number.POSITIVE_INFINITY }),
      )
      const resolveFailure: SimPhysicsConfigError = yield* Effect.flip(
        makeSimStagesWithPhysics({ ...AirPhysicsConfig, resolve: null as never }),
      )

      expect(walkFailure).toStrictEqual({ _tag: 'SimPhysicsConfigError', field: 'walkSpeed' })
      expect(jumpFailure).toStrictEqual({ _tag: 'SimPhysicsConfigError', field: 'jumpSpeed' })
      expect(resolveFailure).toStrictEqual({ _tag: 'SimPhysicsConfigError', field: 'resolve' })
    }).pipe(Effect.provide(SimulationLayer)),
  )

  it.effect('rejects a resolver with a null environment', () =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(
        makeSimStagesWithPhysics({ ...AirPhysicsConfig, resolve: { ...AirPhysicsConfig.resolve, environment: null as never } }),
      )
      expect(failure).toStrictEqual({ _tag: 'SimPhysicsConfigError', field: 'resolve' })
    }).pipe(Effect.provide(SimulationLayer)),
  )

  it.effect('rejects a blockIdAt that is not a function at construction, on resolve and on the environment', () =>
    Effect.gen(function* () {
      const onResolve: SimPhysicsConfigError = yield* Effect.flip(
        makeControllableSimStagesWithPhysics({
          ...AirPhysicsConfig,
          resolve: { ...AirPhysicsConfig.resolve, blockIdAt: 1 as never },
        }),
      )
      const onEnvironment: SimPhysicsConfigError = yield* Effect.flip(
        makeSimStagesWithPhysics({
          ...AirPhysicsConfig,
          resolve: {
            ...AirPhysicsConfig.resolve,
            environment: { ...AirPhysicsConfig.resolve.environment, blockIdAt: 'ladder' as never },
          },
        }),
      )

      expect(onResolve).toStrictEqual({ _tag: 'SimPhysicsConfigError', field: 'resolve' })
      expect(onEnvironment).toStrictEqual({ _tag: 'SimPhysicsConfigError', field: 'resolve' })
    }).pipe(Effect.provide(SimulationLayer)),
  )

  it.effect('accepts a blockIdAt function on resolve or on the environment', () =>
    Effect.gen(function* () {
      const blockIdAt = () => null
      yield* makeControllableSimStagesWithPhysics({
        ...AirPhysicsConfig,
        resolve: { ...AirPhysicsConfig.resolve, blockIdAt },
      })
      yield* makeSimStagesWithPhysics({
        ...AirPhysicsConfig,
        resolve: {
          ...AirPhysicsConfig.resolve,
          environment: { ...AirPhysicsConfig.resolve.environment, blockIdAt },
        },
      })
    }).pipe(Effect.provide(SimulationLayer)),
  )
})

describe('§2.3-3 the total order belongs to mc-compose', () => {
  it.effect('registers exactly `sim:physics`, the id four repositories already name', () =>
    Effect.gen(function* () {
      const stages = yield* makeSimStages

      expect(stages.map((stage) => stage.id)).toStrictEqual([StageId('sim:physics')])
      expect(SIM_STAGE_IDS.physics).toBe('sim:physics')
    }).pipe(Effect.provide(SimulationLayer)),
  )

  it.effect('REGRESSION: declares NO ordering edge, and the absence is asserted rather than assumed', () =>
    Effect.gen(function* () {
      const stages = yield* makeSimStages

      // `exactOptionalPropertyTypes` is on, so an absent `after` and an
      // `after: undefined` are different values — and mc-compose's roster
      // manifest transcribes the distinction. Assert the property is ABSENT.
      for (const stage of stages) {
        expect(Object.keys(stage).sort()).toStrictEqual(['id', 'run'])
        expect('after' in stage).toBe(false)
      }
      expect(Object.keys(UPSTREAM_STAGE_IDS)).toStrictEqual([])
    }).pipe(Effect.provide(SimulationLayer)),
  )

  it.effect('REGRESSION: a registration carries constraints and nothing else — no priority, no index', () =>
    Effect.gen(function* () {
      const stages = yield* makeSimStages
      for (const stage of stages) {
        // Anything beyond these three would be this repository stating an
        // absolute position, which §2.3-3 reserves to mc-compose.
        for (const key of Object.keys(stage)) {
          expect(['id', 'after', 'run']).toContain(key)
        }
      }
    }).pipe(Effect.provide(SimulationLayer)),
  )

  it.effect('StageId rejects a blank id', () =>
    Effect.sync(() => {
      expect(() => StageId('  ')).toThrow()
      expect(StageId('sim:physics')).toBe('sim:physics')
    }),
  )
})

describe('the stage works through the services, and keeps no copy of what they own', () => {
  it.effect('advances crop growth by one fixed duration for each tick in a frame', () =>
    Effect.gen(function* () {
      const crops = yield* CropService
      const cropLocation: CropLocation = {
        dimension: 'overworld',
        position: blockPosition(BlockAxis(0), BlockAxis(64), BlockAxis(0)),
      }
      expect(yield* crops.plant(cropLocation, 'potato_crop', 'farmland')).toBe(true)
      const before = yield* crops.cropAt(cropLocation)
      const stages = yield* makeSimStages

      yield* runStagesForTicks(stages, NonNegativeTickCount(3))

      const after = yield* crops.cropAt(cropLocation)
      expect(before?.growthSecs).toBe(0)
      expect(after?.growthSecs).toBeCloseTo(3 * Number(DEFAULT_TICK_DURATION))
    }).pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer)),
  )

  it.effect('REGRESSION: SM1 tick counts advance the world clock through TimeService', () =>
    Effect.gen(function* () {
      const time = yield* TimeService
      const stages = yield* makeSimStages

      const before = yield* time.snapshot
      yield* runStagesForTicks(stages, NonNegativeTickCount(3))
      const after = yield* time.snapshot

      expect(after).toStrictEqual(Result.getOrThrow(Time.advance(before, NonNegativeTickCount(3))))
      expect(after.ticks).toBe(before.ticks + 3)
    }).pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer)),
  )

  it.effect('REGRESSION: two registrations over ONE TimeService advance ONE clock', () =>
    Effect.gen(function* () {
      // This is the assertion that a private accumulator cannot pass. Two
      // independent `makeSimStages` share nothing of their own, so if the tick
      // count after running both is the sum of both tick advances, the state they moved
      // is the service's and not theirs.
      const time = yield* TimeService
      const first = yield* makeSimStages
      const second = yield* makeSimStages

      const before = yield* time.snapshot
      yield* first[0]?.run(DeltaTimeSecs(0.25)) ?? Effect.void
      yield* second[0]?.run(DeltaTimeSecs(0.25)) ?? Effect.void
      const after = yield* time.snapshot

      expect(after).toStrictEqual(Result.getOrThrow(Time.advance(before, NonNegativeTickCount(2))))
    }).pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer)),
  )

  it.effect('REGRESSION: frame state has only mailbox, intent and physical continuity refs', () =>
    Effect.gen(function* () {
      const { state } = yield* makeSimStagesForPreview

      expect(Object.keys(state)).toStrictEqual([
        'resolvedFeetPosition',
        'movementIntent',
        'jumpIntent',
        'sneakIntent',
        'feetItem',
        'flightAllowed',
        'flight',
        'jumpTrigger',
        'velocity',
        'isGrounded',
        'accumulatedFallDistance',
        'landingImpact',
        'physicsConfig',
      ])
      expect(yield* Ref.get(state.resolvedFeetPosition)).toStrictEqual(Option.none())
      expect(yield* Ref.get(state.movementIntent)).toStrictEqual({ forward: 0, strafe: 0 })
      expect(yield* Ref.get(state.jumpIntent)).toBe(false)
      expect(yield* Ref.get(state.sneakIntent)).toBe(false)
      expect(yield* Ref.get(state.feetItem)).toBeNull()
      expect(yield* Ref.get(state.flightAllowed)).toBe(false)
      expect(yield* Ref.get(state.flight)).toStrictEqual({ enabled: false })
      expect(yield* Ref.get(state.velocity)).toStrictEqual(velocity(0, 0, 0))
      expect(yield* Ref.get(state.isGrounded)).toBe(false)
      expect(yield* Ref.get(state.accumulatedFallDistance)).toBe(0)
      expect(yield* Ref.get(state.landingImpact)).toStrictEqual(Option.none())
      expect(yield* Ref.get(state.physicsConfig)).toStrictEqual(Option.none())
    }).pipe(Effect.provide(SimulationLayer)),
  )

  it.effect('writes the resolved position through PlayerService, never around it', () =>
    Effect.gen(function* () {
      const player = yield* PlayerService
      const { state, stages } = yield* makeSimStagesForPreview

      yield* Ref.set(state.resolvedFeetPosition, Option.some(position(3, 64, -7)))
      yield* stages[0]?.run(DeltaTimeSecs(0.016)) ?? Effect.void

      expect((yield* player.pose).feetPosition).toStrictEqual(position(3, 64, -7))
    }).pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer)),
  )

  it.effect('REGRESSION: a resolved position is DRAINED, so a stalled integrator cannot overwrite a teleport', () =>
    Effect.gen(function* () {
      const player = yield* PlayerService
      const { state, stages } = yield* makeSimStagesForPreview
      const physics = stages[0]

      yield* Ref.set(state.resolvedFeetPosition, Option.some(position(3, 64, -7)))
      yield* physics?.run(DeltaTimeSecs(0.016)) ?? Effect.void

      // Something else legitimately moves the player: a world load's `restore`,
      // a debug teleport, a spawn reset.
      yield* player.moveTo(position(100, 70, 100))

      // A frame on which the integrator produced nothing must write nothing. If
      // the stage merely READ the Ref, this frame would drag the player back to
      // (3, 64, -7) and the teleport would look like a rubber-band bug.
      yield* physics?.run(DeltaTimeSecs(0.016)) ?? Effect.void

      expect((yield* player.pose).feetPosition).toStrictEqual(position(100, 70, 100))
      expect(yield* Ref.get(state.resolvedFeetPosition)).toStrictEqual(Option.none())
    }).pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer)),
  )

  it.effect('the frame dt does not affect the one simulation tick this stage represents', () =>
    Effect.gen(function* () {
      const time = yield* TimeService
      const stages = yield* makeSimStages

      const before = yield* time.snapshot
      yield* stages[0]?.run(DeltaTimeSecs(0)) ?? Effect.void

      expect(yield* time.snapshot).toStrictEqual(
        Result.getOrThrow(Time.advance(before, NonNegativeTickCount(1))),
      )
    }).pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer)),
  )

  it.effect('each call to makeSimFrameState yields independent state (re-entrant initialisation)', () =>
    Effect.gen(function* () {
      // plan.md §3.8: app-scope singletons were among the reference's worst bug
      // sources, and `application/game-loop.ts` is re-entrant from its first
      // commit for that reason. A stage that shared frame state between two
      // worlds would undo it one directory over.
      const first = yield* makeSimFrameState
      const second = yield* makeSimFrameState

      yield* Ref.set(first.resolvedFeetPosition, Option.some(position(1, 2, 3)))
      yield* Ref.set(first.movementIntent, { forward: 1, strafe: -1 })
      yield* Ref.set(first.jumpIntent, true)
      yield* Ref.set(first.velocity, velocity(4, 5, 6))
      yield* Ref.set(first.isGrounded, true)
      yield* Ref.set(first.accumulatedFallDistance, 7)
      yield* Ref.set(
        first.landingImpact,
        Option.some({ fallDistance: 7, impactVelocityY: -8 }),
      )
      yield* Ref.set(first.physicsConfig, Option.some(AirPhysicsConfig))

      expect(yield* Ref.get(second.resolvedFeetPosition)).toStrictEqual(Option.none())
      expect(yield* Ref.get(second.movementIntent)).toStrictEqual({ forward: 0, strafe: 0 })
      expect(yield* Ref.get(second.jumpIntent)).toBe(false)
      expect(yield* Ref.get(second.velocity)).toStrictEqual(velocity(0, 0, 0))
      expect(yield* Ref.get(second.isGrounded)).toBe(false)
      expect(yield* Ref.get(second.accumulatedFallDistance)).toBe(0)
      expect(yield* Ref.get(second.landingImpact)).toStrictEqual(Option.none())
      expect(yield* Ref.get(second.physicsConfig)).toStrictEqual(Option.none())
    }),
  )
})

describe('the physical simulation path is opt-in and player pose remains authoritative', () => {
  it.effect('exposes bounded movement and jump writes for the host input port', () =>
    Effect.gen(function* () {
      const { state, input } = yield* makeControllableSimStagesWithPhysics(AirPhysicsConfig)

      yield* input.setMovementIntent({ forward: 4, strafe: Number.NaN })
      yield* input.setJumpIntent(true)
      yield* input.setSneakIntent(true)
      const boots = { ...Result.getOrThrow(itemStack('iron_boots', 1)), durability: null }
      yield* input.setFeetItem(boots)
      yield* input.setFlightAllowed(true)

      expect(yield* Ref.get(state.feetItem)).toBe(boots)
      expect(yield* Ref.get(state.flightAllowed)).toBe(true)
      expect(yield* Ref.get(state.movementIntent)).toStrictEqual({ forward: 1, strafe: 0 })
      expect(yield* Ref.get(state.jumpIntent)).toBe(true)
      expect(yield* Ref.get(state.sneakIntent)).toBe(true)
    }).pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer)),
  )

  it.effect('default mode with physicsConfig none leaves the player pose unchanged', () =>
    Effect.gen(function* () {
      const player = yield* PlayerService
      const { stages } = yield* makeSimStagesForPreview
      const before = yield* player.pose

      yield* stages[0]?.run(DeltaTimeSecs(0.05)) ?? Effect.void

      expect(yield* player.pose).toStrictEqual(before)
    }).pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer)),
  )

  it.effect('mailbox position wins and skips every physics state update for that frame', () =>
    Effect.gen(function* () {
      const player = yield* PlayerService
      const { state, stages } = yield* makeControllableSimStagesWithPhysics(AirPhysicsConfig)
      const target = position(3, 64, -7)

      yield* Ref.set(state.resolvedFeetPosition, Option.some(target))
      yield* Ref.set(state.movementIntent, { forward: 1, strafe: 1 })
      yield* Ref.set(state.jumpIntent, true)
      yield* Ref.set(state.velocity, velocity(1, 2, 3))
      yield* Ref.set(state.isGrounded, true)
      yield* stages[0]?.run(DeltaTimeSecs(0.25)) ?? Effect.void

      expect((yield* player.pose).feetPosition).toStrictEqual(target)
      expect(yield* Ref.get(state.resolvedFeetPosition)).toStrictEqual(Option.none())
      expect(yield* Ref.get(state.velocity)).toStrictEqual(velocity(1, 2, 3))
      expect(yield* Ref.get(state.isGrounded)).toBe(true)
    }).pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer)),
  )

  it.effect('converts forward and strafe intent through current player yaw', () =>
    Effect.gen(function* () {
      const player = yield* PlayerService
      const { state, stages } = yield* makeControllableSimStagesWithPhysics(AirPhysicsConfig)
      yield* player.look(Math.PI / 2, 0)
      yield* Ref.set(state.movementIntent, { forward: 0.5, strafe: -0.25 })

      yield* stages[0]?.run(DeltaTimeSecs(0.05)) ?? Effect.void

      // One tick only accelerates the body, so the direction is what is fixed:
      // forward 0.5 and strafe -0.25 at yaw pi/2 point along (-2, 1).
      const actualVelocity = yield* Ref.get(state.velocity)
      const pose = yield* player.pose
      expect(actualVelocity.x).toBeLessThan(0)
      expect(actualVelocity.z).toBeGreaterThan(0)
      expect(actualVelocity.x / actualVelocity.z).toBeCloseTo(-2)
      expect(pose.feetPosition.x / pose.feetPosition.z).toBeCloseTo(-2)
    }).pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer)),
  )

  it.effect('scales acceleration with the input length instead of normalising a partial input to 1', () =>
    Effect.gen(function* () {
      const player = yield* PlayerService
      const { state, stages } = yield* makeControllableSimStagesWithPhysics(AirPhysicsConfig)
      const start = (yield* player.pose).feetPosition
      const speedAfterOneTick = (intent: MovementIntent) =>
        Effect.gen(function* () {
          yield* player.moveTo(start)
          yield* Ref.set(state.velocity, velocity(0, 0, 0))
          yield* Ref.set(state.movementIntent, intent)
          yield* stages[0]?.run(DeltaTimeSecs(0.05)) ?? Effect.void
          const { x, z } = yield* Ref.get(state.velocity)
          return Math.hypot(x, z)
        })

      const partial = yield* speedAfterOneTick({ forward: 0.5, strafe: -0.25 })
      const full = yield* speedAfterOneTick({ forward: 1, strafe: -0.5 })

      // Same direction, so the speeds differ only by the input length: hypot(0.5, 0.25) against 1.
      expect(partial / full).toBeCloseTo(Math.hypot(0.5, 0.25), 6)
    }).pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer)),
  )

  it.effect('does not apply jumpSpeed while airborne', () =>
    Effect.gen(function* () {
      const { state, stages } = yield* makeControllableSimStagesWithPhysics(AirPhysicsConfig)
      yield* Ref.set(state.jumpIntent, true)
      yield* Ref.set(state.velocity, velocity(0, -1, 0))

      yield* stages[0]?.run(DeltaTimeSecs(0.1)) ?? Effect.void

      expect((yield* Ref.get(state.velocity)).y).toBeLessThan(-1)
      expect(yield* Ref.get(state.isGrounded)).toBe(false)
    }).pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer)),
  )

  it.effect('applies jumpSpeed only after the body is grounded', () =>
    Effect.gen(function* () {
      const { state, stages } = yield* makeControllableSimStagesWithPhysics(FloorPhysicsConfig)
      const physics = stages[0]

      yield* physics?.run(DeltaTimeSecs(0.016)) ?? Effect.void
      expect(yield* Ref.get(state.isGrounded)).toBe(true)

      yield* Ref.set(state.jumpIntent, true)
      yield* physics?.run(DeltaTimeSecs(0.1)) ?? Effect.void

      const actualVelocity = yield* Ref.get(state.velocity)
      expect(actualVelocity.y).toBeGreaterThan(0)
      expect(actualVelocity.y).toBeLessThan(FloorPhysicsConfig.jumpSpeed)
      expect(yield* Ref.get(state.isGrounded)).toBe(false)
    }).pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer)),
  )

  it.effect('responds to the first jump intent when the initial pose is supported', () =>
    Effect.gen(function* () {
      const { state, stages } = yield* makeControllableSimStagesWithPhysics(FloorPhysicsConfig)
      yield* Ref.set(state.jumpIntent, true)

      yield* stages[0]?.run(DeltaTimeSecs(0.1)) ?? Effect.void

      const actualVelocity = yield* Ref.get(state.velocity)
      expect(actualVelocity.y).toBeGreaterThan(0)
      expect(actualVelocity.y).toBeLessThan(FloorPhysicsConfig.jumpSpeed)
      expect(yield* Ref.get(state.isGrounded)).toBe(false)
    }).pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer)),
  )

  it.effect('lands on a floor and converts centre Y back to exact feet Y', () =>
    Effect.gen(function* () {
      const player = yield* PlayerService
      const { state, stages } = yield* makeControllableSimStagesWithPhysics(FloorPhysicsConfig)
      yield* player.moveTo(position(0, 0.2, 0))
      yield* Ref.set(state.velocity, velocity(0, -5, 0))

      yield* stages[0]?.run(DeltaTimeSecs(0.05)) ?? Effect.void

      expect((yield* player.pose).feetPosition.y).toBeCloseTo(0)
      expect((yield* Ref.get(state.velocity)).y).toBe(0)
      expect(yield* Ref.get(state.isGrounded)).toBe(true)
      const impact = Option.getOrThrow(yield* Ref.get(state.landingImpact))
      expect(impact.fallDistance).toBeCloseTo(0.2)
      expect(impact.impactVelocityY).toBeCloseTo(-5.491)

      yield* stages[0]?.run(DeltaTimeSecs(0.05)) ?? Effect.void
      expect(yield* Ref.get(state.landingImpact)).toStrictEqual(Option.none())
    }).pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer)),
  )

  it.effect('keeps accumulating actual descent after terminal velocity is reached', () =>
    Effect.gen(function* () {
      const deepFloor = makePhysicsConfig((_bx, by) => by === -101)
      const { state, stages } = yield* makeControllableSimStagesWithPhysics(deepFloor)
      const physics = stages[0]

      for (let frame = 0; frame < 80; frame += 1) {
        yield* physics?.run(DeltaTimeSecs(0.05)) ?? Effect.void
        if ((yield* Ref.get(state.velocity)).y === TERMINAL_VELOCITY_Y) break
      }

      expect((yield* Ref.get(state.velocity)).y).toBe(TERMINAL_VELOCITY_Y)
      const before = yield* Ref.get(state.accumulatedFallDistance)
      yield* physics?.run(DeltaTimeSecs(0.05)) ?? Effect.void
      expect(yield* Ref.get(state.accumulatedFallDistance)).toBeGreaterThan(before)

      for (let frame = 0; frame < 100 && !(yield* Ref.get(state.isGrounded)); frame += 1) {
        yield* physics?.run(DeltaTimeSecs(0.05)) ?? Effect.void
      }

      const impact = Option.getOrThrow(yield* Ref.get(state.landingImpact))
      expect(impact.fallDistance).toBeCloseTo(100)
      expect(impact.impactVelocityY).toBe(TERMINAL_VELOCITY_Y)
    }).pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer)),
  )

  it.effect('does not count upward movement as fall distance', () =>
    Effect.gen(function* () {
      const { state, stages } = yield* makeControllableSimStagesWithPhysics(AirPhysicsConfig)
      yield* Ref.set(state.velocity, velocity(0, 3, 0))

      yield* stages[0]?.run(DeltaTimeSecs(0.1)) ?? Effect.void

      expect((yield* Ref.get(state.velocity)).y).toBeGreaterThan(0)
      expect(yield* Ref.get(state.accumulatedFallDistance)).toBe(0)
      expect(yield* Ref.get(state.landingImpact)).toStrictEqual(Option.none())
    }).pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer)),
  )

  it.effect('does not report stationary contact or a step-up as a landing', () =>
    Effect.gen(function* () {
      const stationary = yield* makeControllableSimStagesWithPhysics(FloorPhysicsConfig)
      yield* stationary.stages[0]?.run(DeltaTimeSecs(0.05)) ?? Effect.void
      expect(yield* Ref.get(stationary.state.landingImpact)).toStrictEqual(Option.none())

      const isSlab = (bx: number, by: number): boolean => bx === 1 && by === 0
      // `blockShapeAt` fully governs a cell once supplied (mc-physics 0.2.0 no longer
      // falls through to `blockPropertiesAt` on a `null` shape), so the floor at
      // `by === -1` has to be restated here rather than inherited from the spread.
      const stepConfig: SimPhysicsConfig = {
        ...makePhysicsConfig((_bx, by) => by === -1),
        resolve: {
          ...makePhysicsConfig((_bx, by) => by === -1).resolve,
          blockShapeAt: (bx, by) => {
            if (isSlab(bx, by)) return SLAB_SHAPE
            if (by === -1) return FULL_BLOCK_SHAPE
            return null
          },
          stepHeight: BlockLength(0.6),
        },
      }
      const stepped = yield* makeControllableSimStagesWithPhysics(stepConfig)
      const player = yield* PlayerService
      yield* player.moveTo(position(0.85, 0, 0))
      yield* Ref.set(stepped.state.isGrounded, true)
      yield* Ref.set(stepped.state.movementIntent, { forward: 0, strafe: 1 })

      yield* stepped.stages[0]?.run(DeltaTimeSecs(0.05)) ?? Effect.void

      expect((yield* player.pose).feetPosition.y).toBeCloseTo(0.5)
      expect(yield* Ref.get(stepped.state.landingImpact)).toStrictEqual(Option.none())
    }).pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer)),
  )

  it.effect('explicitly resets accumulated fall state and the landing signal', () =>
    Effect.gen(function* () {
      const state = yield* makeSimFrameState
      yield* Ref.set(state.accumulatedFallDistance, 12)
      yield* Ref.set(
        state.landingImpact,
        Option.some({ fallDistance: 12, impactVelocityY: TERMINAL_VELOCITY_Y }),
      )

      yield* resetLandingImpact(state)

      expect(yield* Ref.get(state.accumulatedFallDistance)).toBe(0)
      expect(yield* Ref.get(state.landingImpact)).toStrictEqual(Option.none())
    }),
  )

  it.effect('carries vertical velocity from one frame into the next', () =>
    Effect.gen(function* () {
      const { state, stages } = yield* makeControllableSimStagesWithPhysics(AirPhysicsConfig)
      const physics = stages[0]
      yield* Ref.set(state.velocity, velocity(0, 3, 0))

      yield* physics?.run(DeltaTimeSecs(0.1)) ?? Effect.void
      const first = yield* Ref.get(state.velocity)
      yield* physics?.run(DeltaTimeSecs(0.1)) ?? Effect.void
      const second = yield* Ref.get(state.velocity)

      expect(first.y).toBeGreaterThan(0)
      expect(second.y).toBeGreaterThan(0)
      expect(second.y).toBeLessThan(first.y)
    }).pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer)),
  )

  it.effect('uses an external teleport as the next frame baseline instead of a cached body position', () =>
    Effect.gen(function* () {
      const player = yield* PlayerService
      const { state, stages } = yield* makeControllableSimStagesWithPhysics(AirPhysicsConfig)
      yield* Ref.set(state.movementIntent, { forward: 1, strafe: 0 })
      yield* player.moveTo(position(100, 50, 100))

      yield* stages[0]?.run(DeltaTimeSecs(0.05)) ?? Effect.void

      const feet = (yield* player.pose).feetPosition
      expect(feet.x).toBeCloseTo(100)
      // The first airborne tick adds airAcceleration (8 blocks/s^2) for one tick, so the body
      // moves 8 * 0.05 * 0.05 = 0.02 blocks from the teleported position.
      expect(feet.z).toBeCloseTo(99.98)
    }).pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer)),
  )
})

describe('mc-sim is a real GameModule', () => {
  it.effect('its frameStages IS the registration Effect this file already exported, and is re-entrant', () =>
    Effect.gen(function* () {
      expect(simModule.frameStages).toBe(makeSimStages)

      const first = yield* simModule.frameStages
      const second = yield* simModule.frameStages
      expect(first).not.toBe(second)
    }).pipe(Effect.provide(SimulationLayer)),
  )

  it.effect('its layers build the four services mc-sim provides, in one place', () =>
    Effect.gen(function* () {
      // The point of a `GameModule` is that a host provides `layers` ONCE and
      // takes `frameStages` from inside that same provide. `InventoryService` is
      // in `ROut` even though no stage touches it, because mc-compose's
      // docs/e2e-triage.md §4.3 measured what goes wrong when the writer
      // (mx-gameplay) and the reader (mx-ui) end up with two instances.
      const module: GameModule<
        InventoryService | PlayerService | TimeService | CropService,
        ItemStackFailure | PlayerServiceInputError | RecipeFailure | PlayerStorageFailure,
        never,
        PlayerService | TimeService | CropService
      > = simModule

      const seen = yield* Effect.all({
        inventory: InventoryService,
        player: PlayerService,
        time: TimeService,
        crops: CropService,
        stages: module.frameStages,
      }).pipe(Effect.provide(module.layers))

      expect(seen.inventory).toBeDefined()
      expect(seen.player).toBeDefined()
      expect(seen.time).toBeDefined()
      expect(seen.crops).toBeDefined()
      expect(seen.stages.map((stage) => stage.id)).toStrictEqual([SIM_STAGE_IDS.physics])
    }),
  )

  it.effect('REGRESSION: registration needs PlayerService and TimeService, and says so in RRegister', () =>
    Effect.gen(function* () {
      // Both are services mc-sim PROVIDES. If this ever compiles with `never`
      // the stage has stopped acquiring them — i.e. it has started keeping its
      // own state — and the test above would be the next one to fail.
      const needsBoth: Effect.Effect<
        ReadonlyArray<StageRegistration>,
        never,
        PlayerService | TimeService | CropService
      > = simModule.frameStages
      const physicsNeedsBoth: Effect.Effect<
        ReadonlyArray<StageRegistration>,
        SimPhysicsConfigError,
        PlayerService | TimeService | CropService
      > = makeSimStagesWithPhysics(AirPhysicsConfig)
      const controllableNeedsBoth: Effect.Effect<
        { readonly state: unknown; readonly stages: ReadonlyArray<StageRegistration> },
        SimPhysicsConfigError,
        PlayerService | TimeService | CropService
      > = makeControllableSimStagesWithPhysics(AirPhysicsConfig)

      const stages = yield* needsBoth.pipe(Effect.provide(SimulationLayer))
      expect(stages).toHaveLength(1)
      expect(yield* physicsNeedsBoth.pipe(Effect.provide(SimulationLayer))).toHaveLength(1)
      expect((yield* controllableNeedsBoth.pipe(Effect.provide(SimulationLayer))).stages).toHaveLength(1)
    }),
  )

  it('exports physical factories and their config types from the package root', () => {
    const intent: PublicMovementIntent = { forward: 1, strafe: 0 }
    const config: PublicSimPhysicsConfig = AirPhysicsConfig
    const configError: PublicSimPhysicsConfigError = { _tag: 'SimPhysicsConfigError', field: 'walkSpeed' }
    const registrationIntent: MovementIntent = intent
    const impact: PublicLandingImpact = { fallDistance: 3, impactVelocityY: -4 }
    const registrationImpact: LandingImpact = impact

    expect(PublicApi.makeSimStagesWithPhysics).toBe(makeSimStagesWithPhysics)
    expect(PublicApi.makeControllableSimStagesWithPhysics).toBe(
      makeControllableSimStagesWithPhysics,
    )
    expect(PublicApi.resetLandingImpact).toBe(resetLandingImpact)
    expect(config).toBe(AirPhysicsConfig)
    expect(configError.field).toBe('walkSpeed')
    expect(registrationIntent).toStrictEqual(intent)
    expect(registrationImpact).toStrictEqual(impact)
  })

  it.effect('simStages is callable directly with service handles, for a preview that owns them', () =>
    Effect.gen(function* () {
      const time = yield* TimeService
      const player = yield* PlayerService
      const crops = yield* CropService
      const state = yield* makeSimFrameState

      expect(simStages(state, time, player, crops).map((stage) => stage.id)).toStrictEqual([
        SIM_STAGE_IDS.physics,
      ])
    }).pipe(Effect.provide(SimulationLayer)),
  )
})
