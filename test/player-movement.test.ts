/**
 * Player movement through mc-physics `applyMovementInput` / `applyMovementFriction`.
 *
 * Every expected number is derived from the movement model rather than read
 * back from the code: ground friction is slipperiness 0.6 * 0.91, ice 0.98 * 0.91,
 * and the input acceleration is scaled so that `walkSpeed` is the steady speed
 * on ordinary ground (see `VANILLA_WALK_SPEED`).
 */
import { describe, expect, it } from '@effect/vitest'
import {
  BlocksPerSecond,
  FULL_BLOCK_SHAPE,
  blockEnvironmentFromKernel,
  PLAYER_HALF_HEIGHT,
  PLAYER_HALF_WIDTH,
  DEFAULT_MOVEMENT_CONFIG,
} from '@nerima-games/mc-physics'
import { enchantmentsComponent } from '@nerima-games/mc-kernel/domain/item-enchantments'
import { Effect, Layer, Option, Ref, Result } from 'effect'
import {
  DeltaTimeSecs,
  EpochMillis,
  FixedClockLayer,
  MonotonicTimeSecs,
  PositionAxis,
  position as kernelPosition,
} from '@nerima-games/mc-kernel'
import { CropServiceLayer } from '../src/application/crop-service'
import { InventoryServiceLayer } from '../src/application/inventory-service'
import { PlayerService, PlayerServiceLayer } from '../src/application/player-service'
import { TimeServiceLayer } from '../src/application/time-service'
import { DEPTH_STRIDER_ENCHANTMENT_ID } from '../src/domain/depth-strider'
import type { EquipmentItem } from '../src/domain/equipment'
import { itemStack } from '../src/domain/inventory'
import { VANILLA_WALK_SPEED } from '../src/stages/player-movement'
import {
  makeControllableSimStagesWithPhysics,
  type LandingImpact,
  type MovementIntent,
  type SimPhysicsConfig,
} from '../src/stages/registration'

const SimulationLayer = Layer.mergeAll(
  InventoryServiceLayer(),
  PlayerServiceLayer(),
  TimeServiceLayer(),
  CropServiceLayer,
)
const FrozenClockLayer = FixedClockLayer({
  monotonicSecs: MonotonicTimeSecs(1_000),
  wallClockEpochMillis: EpochMillis(1_700_000_000_000),
})

const TICK = DeltaTimeSecs(0.05)
const WALK_SPEED = 4
const JUMP_SPEED = 7
const PLAIN_BLOCK = 1
const LADDER = 18
const WATER = 6
const LAVA = 11
const COBWEB = 19
const SOUL_SAND = 47
const ICE = 48

const GROUND_FRICTION = 0.6 * 0.91
const ICE_FRICTION = 0.98 * 0.91

const forward: MovementIntent = { forward: 1, strafe: 0 }
const diagonal: MovementIntent = { forward: 1, strafe: 1 }
const idle: MovementIntent = { forward: 0, strafe: 0 }

type Cell = (bx: number, by: number, bz: number) => boolean
type BlockIds = (bx: number, by: number, bz: number) => number | null

/** Solid cells are full cubes; `blockIdAt` names every cell so ice, soul sand and ladders are reachable. */
const makeConfig = (solid: Cell, blockIdAt: BlockIds): SimPhysicsConfig => ({
  resolve: {
    halfWidth: PLAYER_HALF_WIDTH,
    halfHeight: PLAYER_HALF_HEIGHT,
    environment: { blockAt: () => Result.succeed(null) },
    blockPropertiesAt: () => Result.succeed(null),
    blockShapeAt: (bx, by, bz) => (solid(bx, by, bz) ? FULL_BLOCK_SHAPE : null),
    blockIdAt,
  },
  walkSpeed: WALK_SPEED,
  jumpSpeed: JUMP_SPEED,
})

const floorOf = (id: number): SimPhysicsConfig =>
  makeConfig((_bx, by) => by === -1, (_bx, by) => (by === -1 ? id : 0))

type Sample = { readonly x: number; readonly y: number; readonly z: number; readonly speed: number; readonly vy: number }

/** Runs one tick per intent and records the feet position and horizontal speed after each. */
const walk = (
  config: SimPhysicsConfig,
  intents: ReadonlyArray<MovementIntent>,
  options: {
    readonly sneak?: boolean
    readonly jump?: boolean
    readonly boots?: EquipmentItem | null
    readonly start?: readonly [number, number, number]
  } = {},
) =>
  Effect.gen(function* () {
    const player = yield* PlayerService
    const { state, stages, input } = yield* makeControllableSimStagesWithPhysics(config)
    const [x, y, z] = options.start ?? [0.5, 0, 0.5]
    yield* player.moveTo(kernelPosition(PositionAxis(x), PositionAxis(y), PositionAxis(z)))
    yield* input.setSneakIntent(options.sneak ?? false)
    yield* input.setJumpIntent(options.jump ?? false)
    yield* input.setFeetItem(options.boots ?? null)
    const samples: Array<Sample> = []
    for (const intent of intents) {
      yield* input.setMovementIntent(intent)
      yield* stages[0]?.run(TICK) ?? Effect.void
      const feet = (yield* player.pose).feetPosition
      const velocity = yield* Ref.get(state.velocity)
      samples.push({
        x: feet.x,
        y: feet.y,
        z: feet.z,
        speed: Math.hypot(velocity.x, velocity.z),
        vy: velocity.y,
      })
    }
    return samples
  })

const repeat = (intent: MovementIntent, ticks: number): ReadonlyArray<MovementIntent> =>
  Array.from({ length: ticks }, () => intent)

/** Distance covered in the last tick, which is the speed once acceleration and friction balance. */
const lastStep = (samples: ReadonlyArray<Sample>): number => {
  const [before, after] = samples.slice(-2)
  if (before === undefined || after === undefined) throw new Error('need two samples')
  return Math.hypot(after.x - before.x, after.z - before.z)
}

const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer))

describe('walking on level ground', () => {
  it.effect('accelerates to walkSpeed instead of starting at it', () =>
    run(
      Effect.gen(function* () {
        const samples = yield* walk(floorOf(PLAIN_BLOCK), repeat(forward, 80))
        const first = Math.hypot((samples[0]?.x ?? 0) - 0.5, (samples[0]?.z ?? 0) - 0.5)

        expect(first).toBeLessThan(WALK_SPEED * 0.05 * 0.6)
        expect(lastStep(samples)).toBeCloseTo(WALK_SPEED * 0.05, 3)
      }),
    ),
  )

  it.effect('does not exceed walkSpeed on a diagonal', () =>
    run(
      Effect.gen(function* () {
        const samples = yield* walk(floorOf(PLAIN_BLOCK), repeat(diagonal, 80))

        expect(lastStep(samples)).toBeCloseTo(WALK_SPEED * 0.05, 3)
      }),
    ),
  )

  it('keeps walkSpeed tied to the mc-physics default acceleration', () => {
    // Guards VANILLA_WALK_SPEED: with the default ground acceleration the steady
    // speed must still be 4.317, or the scaling in movementConfigFor is wrong.
    const steady = Number(DEFAULT_MOVEMENT_CONFIG.groundAcceleration) / 20 / (1 - GROUND_FRICTION)

    expect(steady).toBeCloseTo(VANILLA_WALK_SPEED, 2)
  })

  it.effect('slows by ground friction when the key is released', () =>
    run(
      Effect.gen(function* () {
        const samples = yield* walk(floorOf(PLAIN_BLOCK), [...repeat(forward, 80), idle])
        const [moving, released] = samples.slice(-2)

        expect((released?.speed ?? 0) / (moving?.speed ?? 1)).toBeCloseTo(GROUND_FRICTION, 3)
      }),
    ),
  )
})

describe('sneaking', () => {
  it.effect('walks at 0.3 of the normal speed', () =>
    run(
      Effect.gen(function* () {
        const sneaking = yield* walk(floorOf(PLAIN_BLOCK), repeat(forward, 80), { sneak: true })
        const walking = yield* walk(floorOf(PLAIN_BLOCK), repeat(forward, 80))

        expect(lastStep(sneaking) / lastStep(walking)).toBeCloseTo(DEFAULT_MOVEMENT_CONFIG.sneakMultiplier, 3)
      }),
    ),
  )

  // Ground exists only where x < 0. Strafing +x with yaw 0 walks toward the edge.
  const ledge = makeConfig((bx, by) => by === -1 && bx < 0, (bx, by) => (by === -1 && bx < 0 ? PLAIN_BLOCK : 0))
  const towardEdge = repeat({ forward: 0, strafe: 1 }, 120)

  it.effect('walks off the edge when not sneaking', () =>
    run(
      Effect.gen(function* () {
        const samples = yield* walk(ledge, towardEdge, { start: [-0.5, 0, 0.5] })

        expect(samples.at(-1)?.y ?? 0).toBeLessThan(-1)
      }),
    ),
  )

  it.effect('stops at the edge and stays on the ground', () =>
    run(
      Effect.gen(function* () {
        const samples = yield* walk(ledge, towardEdge, { start: [-0.5, 0, 0.5], sneak: true })
        const end = samples.at(-1)

        expect(end?.y).toBeCloseTo(0)
        // Like vanilla, the body may hang over the edge until its hitbox no longer touches the
        // ground, so its centre stops less than one half width past the edge at x = 0.
        expect(end?.x ?? 1).toBeLessThan(Number(PLAYER_HALF_WIDTH))
        expect(end?.x ?? 0).toBeGreaterThan(0)
      }),
    ),
  )
})

describe('cells whose block id is not loaded', () => {
  it.effect('behave like air: the body still stands on a known floor and walks at walkSpeed', () =>
    run(
      Effect.gen(function* () {
        // `blockIdAt` answers null everywhere except the floor, as it does for an unloaded chunk.
        const config = makeConfig((_bx, by) => by === -1, (_bx, by) => (by === -1 ? PLAIN_BLOCK : null))
        const samples = yield* walk(config, repeat(forward, 80))

        expect(lastStep(samples)).toBeCloseTo(WALK_SPEED * 0.05, 3)
      }),
    ),
  )

  it.effect('leave a falling body falling when nothing below is loaded', () =>
    run(
      Effect.gen(function* () {
        const config = makeConfig(() => false, () => null)
        const samples = yield* walk(config, repeat(idle, 10), { start: [0.5, 5, 0.5] })

        expect(samples.at(-1)?.y ?? 5).toBeLessThan(5)
      }),
    ),
  )
})

describe('block surfaces', () => {
  it.effect('keeps momentum on ice: speed decays by 0.98 * 0.91, not by ground friction', () =>
    run(
      Effect.gen(function* () {
        const samples = yield* walk(floorOf(ICE), [...repeat(forward, 300), idle])
        const [moving, released] = samples.slice(-2)

        expect((released?.speed ?? 0) / (moving?.speed ?? 1)).toBeCloseTo(ICE_FRICTION, 3)
        expect(ICE_FRICTION).toBeGreaterThan(GROUND_FRICTION)
      }),
    ),
  )

  it.effect('walks slower on soul sand by 2.508 / 4.317', () =>
    run(
      Effect.gen(function* () {
        const soulSand = yield* walk(floorOf(SOUL_SAND), repeat(forward, 80))
        const plain = yield* walk(floorOf(PLAIN_BLOCK), repeat(forward, 80))

        expect(lastStep(soulSand) / lastStep(plain)).toBeCloseTo(2.508 / VANILLA_WALK_SPEED, 3)
      }),
    ),
  )
})

/** Iron boots carrying depth_strider at `level`, or plain boots when `level` is undefined. */
const bootsWith = (level?: number): EquipmentItem => {
  const plain = Result.getOrThrow(itemStack('iron_boots', 1))
  if (level === undefined) return { ...plain, durability: null }
  const enchantments = Result.getOrThrow(enchantmentsComponent({ [DEPTH_STRIDER_ENCHANTMENT_ID]: level }))
  const enchanted = Result.getOrThrow(itemStack('iron_boots', 1, { components: { ...plain.components, enchantments } }))
  return { ...enchanted, durability: null }
}

describe('walking in water', () => {
  // Water fills y = 0..30 over the floor. Starting on the floor the body is grounded; starting
  // high up it stays off the ground for the whole run.
  const pool = makeConfig((_bx, by) => by === -1, (_bx, by) => (by >= 0 && by < 30 ? WATER : by === -1 ? PLAIN_BLOCK : 0))
  const GROUND_ACCELERATION_PER_TICK = WALK_SPEED * (1 - GROUND_FRICTION)
  const AIR_ACCELERATION_PER_TICK = 8 / 20

  /** Steady distance per tick from Java's `travelInWater`: speed = a / (1 - m) with both lerped by the efficiency. */
  const waterStep = (level: number, grounded: boolean): number => {
    const efficiency = Math.min(1, level / 3) * (grounded ? 1 : 0.5)
    const slowDown = 0.8 + (0.546 - 0.8) * efficiency
    const acceleration = AIR_ACCELERATION_PER_TICK + (GROUND_ACCELERATION_PER_TICK - AIR_ACCELERATION_PER_TICK) * efficiency
    return (acceleration / (1 - slowDown)) * 0.05
  }
  // Off the ground the run is short enough that the body is still sinking when it ends: 30 ticks
  // from y = 28 is about 11 blocks of a 28-block fall, and the drag has converged by then.
  const stepIn = (level: number | undefined, grounded: boolean) =>
    Effect.map(
      grounded
        ? walk(pool, repeat(forward, 80), { boots: bootsWith(level) })
        : walk(pool, repeat(forward, 30), { boots: bootsWith(level), start: [0.5, 28, 0.5] }),
      lastStep,
    )

  it.effect('without depth_strider moves at 0.1 blocks per tick, 2 blocks per second', () =>
    run(
      Effect.gen(function* () {
        // a = 0.4 blocks/s per tick and a drag of 0.8: 0.4 / 0.2 = 2 blocks/s.
        expect(yield* stepIn(undefined, true)).toBeCloseTo(0.1, 3)
        expect(waterStep(0, true)).toBeCloseTo(0.1, 6)
      }),
    ),
  )

  it.effect('speeds up with each depth_strider level on the bottom', () =>
    run(
      Effect.gen(function* () {
        const steps = [yield* stepIn(undefined, true)]
        for (const level of [1, 2, 3]) {
          const step = yield* stepIn(level, true)
          expect(step).toBeCloseTo(waterStep(level, true), 2)
          steps.push(step)
        }

        expect(steps[1] ?? 0).toBeGreaterThan(steps[0] ?? 1)
        expect(steps[2] ?? 0).toBeGreaterThan(steps[1] ?? 1)
        expect(steps[3] ?? 0).toBeGreaterThan(steps[2] ?? 1)
      }),
    ),
  )

  it.effect('reaches walking speed at level 3', () =>
    run(
      Effect.gen(function* () {
        const onLand = lastStep(yield* walk(floorOf(PLAIN_BLOCK), repeat(forward, 80)))

        expect(yield* stepIn(3, true)).toBeCloseTo(onLand, 2)
      }),
    ),
  )

  it.effect('treats levels above 3 as level 3', () =>
    run(
      Effect.gen(function* () {
        const three = yield* stepIn(3, true)

        expect(yield* stepIn(4, true)).toBeCloseTo(three, 8)
        expect(yield* stepIn(10, true)).toBeCloseTo(three, 8)
      }),
    ),
  )

  it.effect('gets only half the effect off the ground', () =>
    run(
      Effect.gen(function* () {
        expect(yield* stepIn(undefined, false)).toBeCloseTo(0.1, 3)
        expect(yield* stepIn(3, false)).toBeCloseTo(waterStep(3, false), 2)
        expect(waterStep(3, false)).toBeLessThan(waterStep(3, true))
      }),
    ),
  )

  it.effect('has no effect out of water', () =>
    run(
      Effect.gen(function* () {
        const plain = lastStep(yield* walk(floorOf(PLAIN_BLOCK), repeat(forward, 80), { boots: bootsWith() }))
        const strider = lastStep(yield* walk(floorOf(PLAIN_BLOCK), repeat(forward, 80), { boots: bootsWith(3) }))

        expect(strider).toBeCloseTo(plain, 8)
      }),
    ),
  )

  it.effect('keeps the ladder climb limits for a body that is in water and on a ladder', () =>
    run(
      Effect.gen(function* () {
        // Water in cells y = 0..1 and a ladder above it; the body, standing at y = 1.2, overlaps both.
        const mixed = makeConfig(
          (_bx, by) => by === -1,
          (_bx, by) => (by >= 0 && by < 2 ? WATER : by >= 2 && by < 8 ? LADDER : by === -1 ? PLAIN_BLOCK : 0),
        )
        const samples = yield* walk(mixed, repeat(idle, 3), { jump: true, start: [0.5, 1.2, 0.5] })

        expect(samples[0]?.vy ?? 0).toBeCloseTo(Number(DEFAULT_MOVEMENT_CONFIG.climbSpeed), 3)
      }),
    ),
  )
})

describe('walking in lava', () => {
  const filled = (id: number) => (_bx: number, by: number) => (by >= 0 && by < 30 ? id : by === -1 ? PLAIN_BLOCK : 0)
  const lava = makeConfig((_bx, by) => by === -1, filled(LAVA))
  const water = makeConfig((_bx, by) => by === -1, filled(WATER))
  // Java's `travelInLava`: 0.02 blocks/tick^2 and a drag of 0.5, so 0.02 / 0.5 blocks per tick.
  const LAVA_STEP = 0.04

  it.effect('is slower than walking on land and than walking in water', () =>
    run(
      Effect.gen(function* () {
        const inLava = lastStep(yield* walk(lava, repeat(forward, 80)))
        const inWater = lastStep(yield* walk(water, repeat(forward, 80)))
        const onLand = lastStep(yield* walk(floorOf(PLAIN_BLOCK), repeat(forward, 80)))

        expect(inLava).toBeCloseTo(LAVA_STEP, 3)
        expect(inLava).toBeLessThan(inWater)
        expect(inWater).toBeLessThan(onLand)
      }),
    ),
  )

  it.effect('moves at the same speed off the bottom', () =>
    run(
      Effect.gen(function* () {
        expect(lastStep(yield* walk(lava, repeat(forward, 30), { start: [0.5, 28, 0.5] }))).toBeCloseTo(LAVA_STEP, 3)
      }),
    ),
  )

  it.effect('is not sped up by depth_strider', () =>
    run(
      Effect.gen(function* () {
        const strider = yield* walk(lava, repeat(forward, 80), { boots: bootsWith(3) })

        expect(lastStep(strider)).toBeCloseTo(LAVA_STEP, 3)
      }),
    ),
  )

  it.effect('moves as in water for a body that overlaps both', () =>
    run(
      Effect.gen(function* () {
        // Standing on the floor the 1.8 tall body reaches cell y = 1.
        const mixed = makeConfig(
          (_bx, by) => by === -1,
          (_bx, by) => (by === 0 ? LAVA : by === 1 ? WATER : by === -1 ? PLAIN_BLOCK : 0),
        )

        expect(lastStep(yield* walk(mixed, repeat(forward, 80)))).toBeCloseTo(0.1, 3)
      }),
    ),
  )

  it.effect('keeps the ladder speed limits for a body that is in lava and on a ladder', () =>
    run(
      Effect.gen(function* () {
        // Standing on the floor the body overlaps cells y = 0 and y = 1. Strafing does not climb.
        const feetIn = (id: number) =>
          makeConfig(
            (_bx, by) => by === -1,
            (_bx, by) => (by === 0 ? id : by === 1 ? LADDER : by === -1 ? PLAIN_BLOCK : 0),
          )
        const sideways = repeat({ forward: 0, strafe: 1 }, 40)

        expect(lastStep(yield* walk(feetIn(LAVA), sideways))).toBeCloseTo(lastStep(yield* walk(feetIn(0), sideways)), 8)
      }),
    ),
  )

  it.effect('swims up while jump is held off the bottom', () =>
    run(
      Effect.gen(function* () {
        const rising = yield* walk(lava, repeat(idle, 10), { jump: true, start: [0.5, 10, 0.5] })
        const inWater = yield* walk(water, repeat(idle, 10), { jump: true, start: [0.5, 10, 0.5] })

        expect(rising.at(-1)?.y).toBeCloseTo(inWater.at(-1)?.y ?? Number.NaN, 8)
      }),
    ),
  )
})

describe('cobwebs', () => {
  const inWeb = (by: number): boolean => by >= 0 && by < 10

  it.effect('cut the steady walking speed to a quarter', () =>
    run(
      Effect.gen(function* () {
        const web = makeConfig((_bx, by) => by === -1, (_bx, by) => (inWeb(by) ? COBWEB : by === -1 ? PLAIN_BLOCK : 0))
        const inside = yield* walk(web, repeat(forward, 120))
        const outside = yield* walk(floorOf(PLAIN_BLOCK), repeat(forward, 120))

        expect(lastStep(inside) / lastStep(outside)).toBeCloseTo(0.25, 3)
      }),
    ),
  )

  it.effect('make a falling body settle at gravity * dt * 0.05 / 0.95 instead of accelerating', () =>
    run(
      Effect.gen(function* () {
        // Each tick vy becomes (vy - g * dt) * 0.05 (vertical momentum multiplier of a cobweb).
        const web = makeConfig(() => false, (_bx, by) => (inWeb(by) ? COBWEB : 0))
        const samples = yield* walk(web, repeat(idle, 10), { start: [0.5, 5, 0.5] })
        const settled = -(9.82 * 0.05 * 0.05) / (1 - 0.05)

        expect(samples.at(-1)?.vy ?? 0).toBeCloseTo(settled, 4)
      }),
    ),
  )
})

type FallSample = {
  readonly y: number
  readonly vy: number
  readonly distance: number
  readonly impact: LandingImpact | undefined
}

/** Runs idle ticks from a start pose and records the fall distance and landing signal after each. */
const fall = (
  config: SimPhysicsConfig,
  ticks: number,
  options: { readonly start: readonly [number, number, number]; readonly vy?: number },
) =>
  Effect.gen(function* () {
    const player = yield* PlayerService
    const { state, stages } = yield* makeControllableSimStagesWithPhysics(config)
    const [x, y, z] = options.start
    yield* player.moveTo(kernelPosition(PositionAxis(x), PositionAxis(y), PositionAxis(z)))
    if (options.vy !== undefined) {
      yield* Ref.update(state.velocity, (velocity) => ({ ...velocity, y: BlocksPerSecond(options.vy ?? 0) }))
    }
    const samples: Array<FallSample> = []
    for (let tick = 0; tick < ticks; tick += 1) {
      yield* stages[0]?.run(TICK) ?? Effect.void
      const velocity = yield* Ref.get(state.velocity)
      const impact = yield* Ref.get(state.landingImpact)
      samples.push({
        y: (yield* player.pose).feetPosition.y,
        vy: velocity.y,
        distance: yield* Ref.get(state.accumulatedFallDistance),
        impact: Option.getOrUndefined(impact),
      })
    }
    return samples
  })

describe('fall distance', () => {
  const floor = (by: number): boolean => by === -1
  const column = (id: number, from: number, to: number) =>
    makeConfig(
      (_bx, by) => floor(by),
      (_bx, by) => (by >= from && by < to ? id : floor(by) ? PLAIN_BLOCK : 0),
    )

  it.effect('counts a fall that touches neither water nor a ladder and reports the landing', () =>
    run(
      Effect.gen(function* () {
        const samples = yield* fall(floorOf(PLAIN_BLOCK), 80, { start: [0.5, 6, 0.5] })
        const landing = samples.find(({ impact }) => impact !== undefined)

        expect(landing?.impact?.fallDistance ?? 0).toBeGreaterThan(5.9)
        expect(landing?.impact?.fallDistance ?? 99).toBeLessThan(6.1)
      }),
    ),
  )

  it.effect('restarts from zero in the tick a body enters water, and a landing in the water deals nothing', () =>
    run(
      Effect.gen(function* () {
        // A pool four blocks deep: its top is y = 4, and the body overlaps it once its feet are below 4.
        const samples = yield* fall(column(WATER, 0, 4), 120, { start: [0.5, 12, 0.5] })
        const entered = samples.findIndex(({ y }) => y < 4)

        expect(entered).toBeGreaterThan(0)
        expect(Math.max(...samples.slice(0, entered).map(({ distance }) => distance))).toBeGreaterThan(7)
        expect(samples.slice(entered).every(({ distance }) => distance === 0)).toBe(true)
        expect(samples.every(({ impact }) => impact === undefined)).toBe(true)
        expect(samples.at(-1)?.y).toBeCloseTo(0)
      }),
    ),
  )

  it.effect('halves the fall distance, with the drop of the tick, after each move that starts in lava', () =>
    run(
      Effect.gen(function* () {
        const samples = yield* fall(column(LAVA, 0, 20), 60, { start: [0.5, 40, 0.5] })
        const inLava = samples.flatMap((sample, index) => {
          const previous = samples[index - 1]
          return previous !== undefined && previous.y < 20 && previous.y > 0 ? [{ previous, sample }] : []
        })
        const landing = inLava.find(({ sample }) => sample.impact !== undefined)

        expect(inLava.length).toBeGreaterThan(3)
        for (const { previous, sample } of inLava.filter((step) => step.sample.y > 0)) {
          expect(sample.distance).toBeCloseTo((previous.distance + previous.y - sample.y) * 0.5, 8)
        }
        expect(landing).toBeDefined()
        expect(landing?.sample.impact?.fallDistance).toBeCloseTo(
          ((landing?.previous.distance ?? Number.NaN) + (landing?.previous.y ?? Number.NaN)) * 0.5,
          8,
        )
      }),
    ),
  )

  it.effect('counts a fall again after leaving water, and clears it on re-entry', () =>
    run(
      Effect.gen(function* () {
        // One block of water over the floor; the body starts inside it moving up fast, leaves it,
        // peaks, and falls back in.
        const samples = yield* fall(column(WATER, 0, 1), 60, { start: [0.5, 0.5, 0.5], vy: 8 })
        const inWater = (sample: FallSample): boolean => sample.y < 1
        const airDescent = samples.filter((sample) => !inWater(sample) && sample.vy < 0)

        expect(samples.filter(inWater).every(({ distance }) => distance === 0)).toBe(true)
        expect(airDescent.length).toBeGreaterThan(3)
        expect(Math.max(...airDescent.map(({ distance }) => distance))).toBeGreaterThan(1)
        expect(samples.every(({ impact }) => impact === undefined)).toBe(true)
      }),
    ),
  )

  it.effect('restarts from zero in the tick a body grabs a ladder, and a landing on it deals nothing', () =>
    run(
      Effect.gen(function* () {
        // A ladder column from y = 0 to 5 over the floor; the body overlaps it once its feet are below 5.
        const samples = yield* fall(column(LADDER, 0, 5), 120, { start: [0.5, 12, 0.5] })
        const grabbed = samples.findIndex(({ y }) => y < 5)

        expect(grabbed).toBeGreaterThan(0)
        expect(Math.max(...samples.slice(0, grabbed).map(({ distance }) => distance))).toBeGreaterThan(6)
        expect(samples.slice(grabbed).every(({ distance }) => distance === 0)).toBe(true)
        expect(samples.every(({ impact }) => impact === undefined)).toBe(true)
        expect(samples.at(-1)?.y).toBeCloseTo(0)
      }),
    ),
  )

  it.effect('treats a block with the climbable capability as a ladder even without blockIdAt', () =>
    run(
      Effect.gen(function* () {
        // The environment answers from the kernel registry (a real ladder sample) but offers no
        // `blockIdAt`, so only the capability can say the body is on a ladder.
        const kernel = blockEnvironmentFromKernel((_bx, by) => (by >= 0 && by < 5 ? LADDER : floor(by) ? PLAIN_BLOCK : 0))
        const config: SimPhysicsConfig = {
          resolve: {
            halfWidth: PLAYER_HALF_WIDTH,
            halfHeight: PLAYER_HALF_HEIGHT,
            environment: { blockAt: kernel.blockAt },
            blockPropertiesAt: () => Result.succeed(null),
            blockShapeAt: (_bx, by) => (floor(by) ? FULL_BLOCK_SHAPE : null),
          },
          walkSpeed: WALK_SPEED,
          jumpSpeed: JUMP_SPEED,
        }
        const samples = yield* fall(config, 120, { start: [0.5, 12, 0.5] })
        const grabbed = samples.findIndex(({ y }) => y < 5)

        expect(grabbed).toBeGreaterThan(0)
        expect(samples.slice(grabbed).every(({ distance }) => distance === 0)).toBe(true)
        expect(samples.every(({ impact }) => impact === undefined)).toBe(true)
      }),
    ),
  )

  it.effect('counts only the drop after leaving a ladder, not the slide down it', () =>
    run(
      Effect.gen(function* () {
        // A ladder from y = 10 to 12 floating above the floor. The body (1.8 tall) stops overlapping
        // it once its feet reach 10 - 1.8 = 8.2, and then falls the remaining 8.2 blocks.
        const samples = yield* fall(column(LADDER, 10, 12), 200, { start: [0.5, 11, 0.5] })
        const landing = samples.find(({ impact }) => impact !== undefined)

        expect(landing?.impact?.fallDistance ?? 0).toBeGreaterThan(7.9)
        expect(landing?.impact?.fallDistance ?? 99).toBeLessThan(8.4)
      }),
    ),
  )
})

describe('ladders', () => {
  // A ladder column at x = 0, z = 0 from y = 0 up to y = 10; the floor is plain stone.
  const inColumn = (bx: number, by: number, bz: number): boolean => bx === 0 && bz === 0 && by >= 0 && by < 10
  const ladder = makeConfig(
    (_bx, by) => by === -1,
    (bx, by, bz) => (inColumn(bx, by, bz) ? LADDER : by === -1 ? PLAIN_BLOCK : 0),
  )
  const start = { start: [0.5, 2, 0.5] } as const

  it.effect('climbs while jump is held', () =>
    run(
      Effect.gen(function* () {
        const ticks = 20
        const samples = yield* walk(ladder, repeat(idle, ticks), { ...start, jump: true })
        const climbed = (samples.at(-1)?.y ?? 0) - 2
        const climbSpeed = Number(DEFAULT_MOVEMENT_CONFIG.climbSpeed)

        // mc-physics adds one tick of gravity before the move, so the climb is slower than
        // climbSpeed; it is still far above what a body without a ladder does (fall).
        expect(climbed).toBeGreaterThan(0.7 * climbSpeed * ticks * 0.05)
        expect(samples.at(-1)?.vy ?? 0).toBeCloseTo(climbSpeed, 3)
      }),
    ),
  )

  // Yaw 0 walks towards -Z, so `forward` presses the body into the wall behind the rungs.
  const RUNGS = 5
  const onWall = (by: number, bz: number): boolean => bz < 0 && by >= 0 && by < RUNGS
  const wallLadder = makeConfig(
    (_bx, by, bz) => by === -1 || onWall(by, bz),
    (_bx, by, bz) =>
      by === -1 || onWall(by, bz) ? PLAIN_BLOCK : bz === 0 && by >= 0 && by < RUNGS ? LADDER : 0,
  )

  it.effect.each([
    { name: 'walking', sneak: false },
    { name: 'sneaking', sneak: true },
  ])('climbs five rungs onto the wall while pressed into it, $name', ({ sneak }) =>
    run(
      Effect.gen(function* () {
        const samples = yield* walk(wallLadder, repeat(forward, 200), { start: [0.5, 0, 0.5], sneak })

        expect(samples.some(({ y, z }) => y >= RUNGS && z < -Number(PLAYER_HALF_WIDTH))).toBe(true)
      }),
    ),
  )

  it.effect('does not climb by walking where no wall stops the player', () =>
    run(
      Effect.gen(function* () {
        // Ladders in a row along -Z with nothing behind them.
        const row = makeConfig(
          (_bx, by) => by === -1,
          (_bx, by) => (by === -1 ? PLAIN_BLOCK : by < RUNGS ? LADDER : 0),
        )
        const samples = yield* walk(row, repeat(forward, 40), { start: [0.5, 0, 0.5] })

        expect(samples.at(-1)?.z ?? 0).toBeLessThan(-1)
        expect(Math.max(...samples.map(({ y }) => y))).toBeCloseTo(0, 9)
      }),
    ),
  )

  it.effect('keeps a sneaking player on a block that carries a ladder', () =>
    run(
      Effect.gen(function* () {
        const onBlock = (bx: number, bz: number): boolean => bx === 0 && bz === 0
        const post = makeConfig(
          (bx, by, bz) => by === -1 && onBlock(bx, bz),
          (bx, by, bz) => (!onBlock(bx, bz) ? 0 : by === -1 ? PLAIN_BLOCK : by === 0 ? LADDER : 0),
        )
        const samples = yield* walk(post, repeat(forward, 120), { start: [0.5, 0, 0.5], sneak: true })

        expect(Math.min(...samples.map(({ y }) => y))).toBeGreaterThanOrEqual(0)
        expect(samples.at(-1)?.z ?? 1).toBeLessThan(0)
      }),
    ),
  )

  it.effect('slides down no faster than the descent cap with no input', () =>
    run(
      Effect.gen(function* () {
        const samples = yield* walk(ladder, repeat(idle, 40), start)
        const fastest = Math.min(...samples.map(({ vy }) => vy))

        expect(samples.at(-1)?.y ?? 2).toBeLessThan(2)
        expect(fastest).toBeGreaterThanOrEqual(-Number(DEFAULT_MOVEMENT_CONFIG.climbDescentMaxSpeed))
      }),
    ),
  )

  it.effect('falls freely when the same column is not a ladder', () =>
    run(
      Effect.gen(function* () {
        const plainColumn = makeConfig(
          (_bx, by) => by === -1,
          (_bx, by) => (by === -1 ? PLAIN_BLOCK : 0),
        )
        const samples = yield* walk(plainColumn, repeat(idle, 40), start)

        expect(Math.min(...samples.map(({ vy }) => vy))).toBeLessThan(-Number(DEFAULT_MOVEMENT_CONFIG.climbDescentMaxSpeed))
      }),
    ),
  )
})
