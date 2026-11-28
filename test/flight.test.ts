/**
 * Creative flight: double jump, hovering, vertical keys, and what flight ignores.
 *
 * Expected numbers come from Java Edition 26.x (`LocalPlayer.aiStep`, `Player.aiStep`,
 * `Player.travel`, `Abilities`): a 7-tick double-jump window, `flyingSpeed` 0.05 giving a vertical
 * speed of 0.15 / (1 - 0.6) = 0.375 blocks per tick (7.5 blocks per second) and a horizontal speed of
 * 0.05 / (1 - 0.91) blocks per tick of acceleration over friction.
 */
import { describe, expect, it } from '@effect/vitest'
import { FULL_BLOCK_SHAPE, PLAYER_HALF_HEIGHT, PLAYER_HALF_WIDTH } from '@nerima-games/mc-physics'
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
import {
  DOUBLE_JUMP_WINDOW_TICKS,
  INITIAL_JUMP_TRIGGER,
  advanceJumpTrigger,
  type JumpTrigger,
} from '../src/stages/player-movement'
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
const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provide(SimulationLayer), Effect.provide(FrozenClockLayer))

const TICK = DeltaTimeSecs(0.05)
const PLAIN_BLOCK = 1
const WATER = 6
const LADDER = 18

const makeConfig = (blockIdAt: (bx: number, by: number, bz: number) => number | null): SimPhysicsConfig => ({
  resolve: {
    halfWidth: PLAYER_HALF_WIDTH,
    halfHeight: PLAYER_HALF_HEIGHT,
    environment: { blockAt: () => Result.succeed(null) },
    blockPropertiesAt: () => Result.succeed(null),
    blockShapeAt: (_bx, by) => (by === -1 ? FULL_BLOCK_SHAPE : null),
    blockIdAt,
  },
  walkSpeed: 4,
  jumpSpeed: 7,
})
const open = makeConfig((_bx, by) => (by === -1 ? PLAIN_BLOCK : 0))

/** One character per tick: `J` jump held, `S` sneak held, `F` forward held, `.` nothing. */
type Script = string

type Sample = {
  readonly y: number
  readonly vy: number
  readonly flying: boolean
  readonly distance: number
  readonly impact: LandingImpact | undefined
  readonly x: number
  readonly z: number
}

const fly = (
  config: SimPhysicsConfig,
  script: Script,
  options: { readonly allowed?: boolean; readonly start?: readonly [number, number, number] } = {},
) =>
  Effect.gen(function* () {
    const player = yield* PlayerService
    const { state, stages, input } = yield* makeControllableSimStagesWithPhysics(config)
    const [x, y, z] = options.start ?? [0.5, 12, 0.5]
    yield* player.moveTo(kernelPosition(PositionAxis(x), PositionAxis(y), PositionAxis(z)))
    yield* input.setFlightAllowed(options.allowed ?? true)
    const samples: Array<Sample> = []
    for (const key of script) {
      yield* input.setJumpIntent(key === 'J')
      yield* input.setSneakIntent(key === 'S')
      const intent: MovementIntent = key === 'F' ? { forward: 1, strafe: 0 } : { forward: 0, strafe: 0 }
      yield* input.setMovementIntent(intent)
      yield* stages[0]?.run(TICK) ?? Effect.void
      const feet = (yield* player.pose).feetPosition
      samples.push({
        x: feet.x,
        y: feet.y,
        z: feet.z,
        vy: (yield* Ref.get(state.velocity)).y,
        flying: (yield* Ref.get(state.flight)).enabled,
        distance: yield* Ref.get(state.accumulatedFallDistance),
        impact: Option.getOrUndefined(yield* Ref.get(state.landingImpact)),
      })
    }
    return samples
  })

/** Double jump with the second press `gap` ticks after the first. */
const doubleJump = (gap: number): Script => `J${'.'.repeat(gap - 1)}J`

describe('double jump', () => {
  const press = (steps: ReadonlyArray<boolean>, allowed = true): ReadonlyArray<boolean> => {
    let trigger: JumpTrigger = INITIAL_JUMP_TRIGGER
    return steps.map((jump) => {
      const step = advanceJumpTrigger(trigger, jump, allowed)
      trigger = step.trigger
      return step.togglePressed
    })
  }
  const keys = (script: string): ReadonlyArray<boolean> => [...script].map((key) => key === 'J')

  it('toggles on a second press 2 to 6 ticks after the first', () => {
    for (const gap of [2, 3, 6]) {
      expect(press(keys(doubleJump(gap))).at(-1)).toBe(true)
    }
  })

  it('does not toggle once the 7-tick window has run out, and the late press opens a new window', () => {
    expect(Number(DOUBLE_JUMP_WINDOW_TICKS)).toBe(7)
    expect(press(keys(doubleJump(7))).at(-1)).toBe(false)
    // The press at tick 7 starts a new window, so a press 2 ticks later toggles.
    expect(press(keys(`${doubleJump(7)}..J`)).at(-1)).toBe(true)
  })

  it('needs a fresh press: holding the key does not toggle', () => {
    expect(press(keys('JJJJJJ')).some(Boolean)).toBe(false)
  })

  it('never toggles when flight is not allowed, and the window does not open', () => {
    expect(press(keys(doubleJump(3)), false).some(Boolean)).toBe(false)
    const closed = advanceJumpTrigger(INITIAL_JUMP_TRIGGER, true, false)
    expect(Number(closed.trigger.ticksLeft)).toBe(0)
    expect(closed.trigger.wasJumping).toBe(true)
  })

  it('a toggle closes the window, so a third quick press opens a new one instead of toggling back', () => {
    expect(press(keys('J.J.J')).filter(Boolean)).toHaveLength(1)
  })
})

describe('flying', () => {
  const FLY_STEP = 0.375

  it.effect('starts with a double jump while allowed and hovers with gravity off', () =>
    run(
      Effect.gen(function* () {
        const samples = yield* fly(open, `${doubleJump(2)}${'.'.repeat(30)}`)
        const hover = samples.slice(5)

        expect(samples[2]?.flying).toBe(true)
        expect(samples[1]?.flying).toBe(false)
        expect(Math.max(...hover.map(({ y }) => y)) - Math.min(...hover.map(({ y }) => y))).toBeLessThan(1e-9)
        expect(hover.every(({ vy }) => vy === 0)).toBe(true)
      }),
    ),
  )

  it.effect('does not start without permission, and falls', () =>
    run(
      Effect.gen(function* () {
        const samples = yield* fly(open, `${doubleJump(2)}${'.'.repeat(10)}`, { allowed: false })

        expect(samples.some(({ flying }) => flying)).toBe(false)
        expect(samples.at(-1)?.y ?? 12).toBeLessThan(12 - 1)
      }),
    ),
  )

  it.effect('ends when permission is withdrawn', () =>
    run(
      Effect.gen(function* () {
        const player = yield* PlayerService
        const { state, stages, input } = yield* makeControllableSimStagesWithPhysics(open)
        yield* player.moveTo(kernelPosition(PositionAxis(0.5), PositionAxis(12), PositionAxis(0.5)))
        yield* input.setFlightAllowed(true)
        for (const key of doubleJump(2)) {
          yield* input.setJumpIntent(key === 'J')
          yield* stages[0]?.run(TICK) ?? Effect.void
        }
        expect((yield* Ref.get(state.flight)).enabled).toBe(true)

        yield* input.setFlightAllowed(false)
        yield* stages[0]?.run(TICK) ?? Effect.void

        expect((yield* Ref.get(state.flight)).enabled).toBe(false)
      }),
    ),
  )

  it.effect('rises at 0.375 blocks per tick while jump is held and sinks at the same rate while sneaking', () =>
    run(
      Effect.gen(function* () {
        const up = yield* fly(open, `${doubleJump(2)}JJJJJJ`)
        const down = yield* fly(open, `${doubleJump(2)}SSSSSS`)
        const rise = (up.at(-1)?.y ?? 0) - (up.at(-2)?.y ?? 0)
        const sink = (down.at(-2)?.y ?? 0) - (down.at(-1)?.y ?? 0)

        expect(rise).toBeCloseTo(FLY_STEP, 6)
        expect(sink).toBeCloseTo(FLY_STEP, 6)
      }),
    ),
  )

  it.effect('flies horizontally at the flying speed, sneaking or not, in the air above anything', () =>
    run(
      Effect.gen(function* () {
        // Acceleration 0.05 * 20 = 1 block/s per tick over friction 0.91: 1 / 0.09 blocks/s.
        const expected = (1 / (1 - 0.91)) * 0.05
        const samples = yield* fly(open, `${doubleJump(2)}${'F'.repeat(150)}`)
        const [before, after] = samples.slice(-2)

        expect(Math.hypot((after?.x ?? 0) - (before?.x ?? 0), (after?.z ?? 0) - (before?.z ?? 0))).toBeCloseTo(expected, 3)
      }),
    ),
  )

  it.effect('ends on touching the ground, with no landing impact', () =>
    run(
      Effect.gen(function* () {
        const samples = yield* fly(open, `${doubleJump(2)}${'S'.repeat(60)}`, { start: [0.5, 6, 0.5] })
        const landed = samples.findIndex(({ y }) => y === 0)

        expect(landed).toBeGreaterThan(0)
        expect(samples[landed]?.flying).toBe(false)
        expect(samples.every(({ impact }) => impact === undefined)).toBe(true)
        // The two ticks before the toggle are a plain fall; from the toggle on nothing is counted.
        const started = samples.findIndex(({ flying }) => flying)
        expect(started).toBeGreaterThan(0)
        expect(samples.slice(started).every(({ distance }) => distance === 0)).toBe(true)
      }),
    ),
  )

  it.effect('counts a fall from where flight ended, not from before it started', () =>
    run(
      Effect.gen(function* () {
        // Fall a little, fly (the fall is forgotten), double jump again to stop flying, then fall.
        const samples = yield* fly(open, `${doubleJump(2)}.....J.J${'.'.repeat(120)}`, { start: [0.5, 30, 0.5] })
        const stopped = samples.findIndex((sample, index) => index > 3 && !sample.flying)
        const landing = samples.find(({ impact }) => impact !== undefined)

        expect(stopped).toBeGreaterThan(3)
        expect(landing?.impact?.fallDistance ?? 0).toBeGreaterThan((samples[stopped]?.y ?? 0) - 0.5)
        expect(landing?.impact?.fallDistance ?? 99).toBeLessThan((samples[stopped]?.y ?? 0) + 0.5)
      }),
    ),
  )

  it.effect('ignores a ladder: the climb speed limits do not apply', () =>
    run(
      Effect.gen(function* () {
        const ladder = makeConfig((_bx, by) => (by >= 0 && by < 40 ? LADDER : by === -1 ? PLAIN_BLOCK : 0))
        const samples = yield* fly(ladder, `${doubleJump(2)}JJJJJJ`, { start: [0.5, 5, 0.5] })

        expect(samples.at(-1)?.vy ?? 0).toBeCloseTo(7.5, 6)
      }),
    ),
  )

  it.effect('ignores water: no drag on the way across', () =>
    run(
      Effect.gen(function* () {
        const pool = makeConfig((_bx, by) => (by >= 0 && by < 40 ? WATER : by === -1 ? PLAIN_BLOCK : 0))
        const expected = (1 / (1 - 0.91)) * 0.05
        const samples = yield* fly(pool, `${doubleJump(2)}${'F'.repeat(150)}`, { start: [0.5, 10, 0.5] })
        const [before, after] = samples.slice(-2)

        expect(Math.hypot((after?.x ?? 0) - (before?.x ?? 0), (after?.z ?? 0) - (before?.z ?? 0))).toBeCloseTo(expected, 3)
      }),
    ),
  )
})
