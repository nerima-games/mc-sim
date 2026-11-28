/**
 * Stage factories over a `SimFrameState` the caller holds.
 *
 * A host that reads and writes the frame state itself must be able to hand it to the factories
 * instead of the factories making their own. The new `state` parameter is optional, so omitting it
 * keeps the old behavior (the rest of the suite); a supplied state is checked at construction and
 * rejected with the existing `SimPhysicsConfigError` shape.
 */
import { describe, expect, it } from '@effect/vitest'
import { PLAYER_HALF_HEIGHT, PLAYER_HALF_WIDTH } from '@nerima-games/mc-physics'
import { Effect, Layer, Option, Ref, Result } from 'effect'
import {
  DeltaTimeSecs,
  EpochMillis,
  FixedClockLayer,
  MonotonicTimeSecs,
} from '@nerima-games/mc-kernel'
import { CropServiceLayer } from '../src/application/crop-service'
import { InventoryServiceLayer } from '../src/application/inventory-service'
import { PlayerService, PlayerServiceLayer } from '../src/application/player-service'
import { TimeServiceLayer } from '../src/application/time-service'
import {
  makeControllableSimStagesWithPhysics,
  makeSimFrameState,
  makeSimModuleFor,
  makeSimStagesFor,
  makeSimStagesWithPhysics,
  simModule,
  type SimFrameState,
  type SimPhysicsConfig,
  type SimPhysicsConfigError,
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
const STATE_REJECTED: SimPhysicsConfigError = { _tag: 'SimPhysicsConfigError', field: 'state' }

const airConfig: SimPhysicsConfig = {
  resolve: {
    halfWidth: PLAYER_HALF_WIDTH,
    halfHeight: PLAYER_HALF_HEIGHT,
    environment: { blockAt: () => Result.succeed(null) },
    blockPropertiesAt: () => Result.succeed(null),
  },
  walkSpeed: 4,
  jumpSpeed: 7,
}

/** The constructors that take a state, each reduced to "build with this state". */
const constructors: ReadonlyArray<
  readonly [string, (state: SimFrameState) => Effect.Effect<unknown, unknown, never>]
> = [
  ['makeSimStagesWithPhysics', (state) => run(makeSimStagesWithPhysics(airConfig, state))],
  ['makeControllableSimStagesWithPhysics', (state) => run(makeControllableSimStagesWithPhysics(airConfig, state))],
  ['makeSimStagesFor', (state) => run(makeSimStagesFor(state))],
  ['makeSimModuleFor', (state) => makeSimModuleFor(state)],
]

describe('a state the caller holds', () => {
  it.effect('is the state the stages run over: the caller writes its refs and reads the result', () =>
    run(
      Effect.gen(function* () {
        const player = yield* PlayerService
        const state = yield* makeSimFrameState
        const built = yield* makeControllableSimStagesWithPhysics(airConfig, state)

        expect(built.state).toBe(state)
        expect(Option.isSome(yield* Ref.get(state.physicsConfig))).toBe(true)

        yield* Ref.set(state.movementIntent, { forward: 0, strafe: 1 })
        const before = (yield* player.pose).feetPosition.x
        yield* built.stages[0]?.run(TICK) ?? Effect.void

        expect((yield* player.pose).feetPosition.x).toBeGreaterThan(before)
        expect((yield* Ref.get(state.velocity)).x).toBeGreaterThan(0)
      }),
    ),
  )

  it.effect('is used by makeSimStagesWithPhysics too', () =>
    run(
      Effect.gen(function* () {
        const player = yield* PlayerService
        const state = yield* makeSimFrameState
        const stages = yield* makeSimStagesWithPhysics(airConfig, state)

        yield* Ref.set(state.movementIntent, { forward: 0, strafe: 1 })
        yield* stages[0]?.run(TICK) ?? Effect.void

        expect((yield* Ref.get(state.velocity)).x).toBeGreaterThan(0)
        expect((yield* player.pose).feetPosition.x).toBeGreaterThan(0)
      }),
    ),
  )

  it.effect('with makeSimStagesFor leaves physics off until the caller sets physicsConfig in it', () =>
    run(
      Effect.gen(function* () {
        const player = yield* PlayerService
        const state = yield* makeSimFrameState
        const stages = yield* makeSimStagesFor(state)
        yield* Ref.set(state.movementIntent, { forward: 0, strafe: 1 })

        const before = (yield* player.pose).feetPosition
        yield* stages[0]?.run(TICK) ?? Effect.void
        expect((yield* player.pose).feetPosition).toStrictEqual(before)

        yield* Ref.set(state.physicsConfig, Option.some(airConfig))
        yield* stages[0]?.run(TICK) ?? Effect.void
        expect((yield* player.pose).feetPosition.x).toBeGreaterThan(before.x)
      }),
    ),
  )

  it.effect('builds a module with the same layers whose stages run over it', () =>
    run(
      Effect.gen(function* () {
        const player = yield* PlayerService
        const state = yield* makeSimFrameState
        yield* Ref.set(state.physicsConfig, Option.some(airConfig))
        yield* Ref.set(state.movementIntent, { forward: 0, strafe: 1 })
        const module = yield* makeSimModuleFor(state)
        const stages = yield* module.frameStages

        yield* stages[0]?.run(TICK) ?? Effect.void

        expect(module.layers).toBe(simModule.layers)
        expect((yield* Ref.get(state.velocity)).x).toBeGreaterThan(0)
        expect((yield* player.pose).feetPosition.x).toBeGreaterThan(0)
      }),
    ),
  )

  it.effect('may already hold values: Some positions, impacts and a configuration, a boots item', () =>
    run(
      Effect.gen(function* () {
        const state = yield* makeSimFrameState
        yield* Ref.set(state.resolvedFeetPosition, Option.some({ x: 1, y: 2, z: 3 } as never))
        yield* Ref.set(state.landingImpact, Option.some({ fallDistance: 3, impactVelocityY: -8 } as never))
        yield* Ref.set(state.physicsConfig, Option.some(airConfig))
        yield* Ref.set(state.feetItem, { item: 'iron_boots', count: 1, durability: null } as never)

        yield* makeSimStagesFor(state)
      }),
    ),
  )
})

describe('a state that is not valid', () => {
  const withField = (state: SimFrameState, key: keyof SimFrameState, value: unknown): SimFrameState =>
    ({ ...state, [key]: Ref.makeUnsafe(value) }) as unknown as SimFrameState

  const hostile: ReadonlyArray<readonly [keyof SimFrameState, unknown]> = [
    ['resolvedFeetPosition', 'x'],
    ['resolvedFeetPosition', Option.some({ x: Number.NaN, y: 0, z: 0 })],
    ['movementIntent', 'x'],
    ['movementIntent', { forward: Number.NaN, strafe: 0 }],
    ['jumpIntent', 1],
    ['sneakIntent', 'yes'],
    ['feetItem', 5],
    ...[-1, '1', 'invalid', Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY].map(
      (level): readonly [keyof SimFrameState, unknown] => [
        'feetItem', { components: { enchantments: { 'minecraft:depth_strider': level } } },
      ],
    ),
    ['flightAllowed', null],
    ['flight', null],
    ['flight', { enabled: 1 }],
    ['jumpTrigger', null],
    ['jumpTrigger', { ticksLeft: 1, wasJumping: 'x' }],
    ['jumpTrigger', { ticksLeft: 1.5, wasJumping: false }],
    ['jumpTrigger', { ticksLeft: -1, wasJumping: false }],
    ['velocity', { x: 0, y: Number.POSITIVE_INFINITY, z: 0 }],
    ['isGrounded', 'no'],
    ['accumulatedFallDistance', -1],
    ['landingImpact', Option.some({ fallDistance: Number.NaN, impactVelocityY: 0 })],
    ['physicsConfig', Option.some({ resolve: null, walkSpeed: 4, jumpSpeed: 7 })],
  ]

  for (const [name, construct] of constructors) {
    it.effect(`is rejected at construction by ${name} with the existing error shape`, () =>
      Effect.gen(function* () {
        const good = yield* makeSimFrameState
        const notRecords: ReadonlyArray<unknown> = [null, 5, [], 'state']
        const unusable: ReadonlyArray<unknown> = [
          ...notRecords,
          { ...good, velocity: { x: 0, y: 0, z: 0 } },
          Object.fromEntries(Object.entries(good).filter(([key]) => key !== 'flight')),
          ...hostile.map(([key, value]) => withField(good, key, value)),
        ]

        for (const state of unusable) {
          const failure: unknown = yield* Effect.flip(construct(state as SimFrameState))
          expect(failure).toStrictEqual(STATE_REJECTED)
        }
      }).pipe(Effect.provide(SimulationLayer)),
    )
  }

  it.effect('is not touched by a constructor that rejects it', () =>
    Effect.gen(function* () {
      const good = yield* makeSimFrameState
      const bad = withField(good, 'velocity', 'fast')
      const physicsConfig = bad.physicsConfig

      yield* Effect.flip(run(makeControllableSimStagesWithPhysics(airConfig, bad)))
      yield* Effect.flip(run(makeSimStagesWithPhysics(airConfig, bad)))

      expect(Option.isNone(yield* Ref.get(physicsConfig))).toBe(true)
    }).pipe(Effect.provide(SimulationLayer)),
  )

  it.effect('does not hide a bad configuration: that is still reported as its own field', () =>
    Effect.gen(function* () {
      const state = yield* makeSimFrameState
      const failure: unknown = yield* Effect.flip(
        run(makeSimStagesWithPhysics({ ...airConfig, walkSpeed: Number.NaN }, state)),
      )

      expect(failure).toStrictEqual({ _tag: 'SimPhysicsConfigError', field: 'walkSpeed' })
    }).pipe(Effect.provide(SimulationLayer)),
  )

  it.effect('is still made fresh for every call that omits it', () =>
    run(
      Effect.gen(function* () {
        const first = yield* makeControllableSimStagesWithPhysics(airConfig)
        const second = yield* makeControllableSimStagesWithPhysics(airConfig)

        expect(first.state).not.toBe(second.state)
      }),
    ),
  )
})
