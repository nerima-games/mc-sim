import { describe, expect, it } from '@effect/vitest'
import { Deferred, Effect, Exit, Fiber, Result, Schema, Stream } from 'effect'
import type { GoalProgressEvent } from '../src/domain/goal-progress'
import {
  GoalId,
  GoalProgressCount,
  GoalProgressEventSchema,
} from '../src/domain/goal-progress'
import {
  GoalProgressService,
  GoalProgressServiceLayer,
  GoalProgressSubscriberCapacitySchema,
} from '../src/application/goal-progress-service'

const decodeEvent = Schema.decodeUnknownEffect(GoalProgressEventSchema)

const rawEvent = (goal: string, current: number, total: number): unknown => ({
  _tag: 'GoalProgress',
  goal,
  current,
  total,
})

const decodeEvents = () =>
  Effect.all({
    start: decodeEvent(rawEvent('goal.1.1', 0, 3)),
    one: decodeEvent(rawEvent('goal.1.1', 1, 3)),
    two: decodeEvent(rawEvent('goal.1.1', 2, 3)),
    done: decodeEvent(rawEvent('goal.1.1', 3, 3)),
    other: decodeEvent(rawEvent('goal.2.1', 0, 3)),
  })

describe('GoalProgress schemas', () => {
  it('rejects malformed goal progress events and invalid brands', () => {
    const invalidInputs: ReadonlyArray<unknown> = [
      rawEvent('goal.1.1', -1, 3),
      rawEvent('goal.1.1', 0.5, 3),
      rawEvent('goal.1.1', 4, 3.5),
      rawEvent('', 0, 3),
      { _tag: 'NotGoalProgress', goal: 'goal.1.1', current: 0, total: 3 },
      { _tag: 'GoalProgress', goal: 'goal.1.1', current: 0 },
      { _tag: 'GoalProgress', goal: 1, current: 0, total: 3 },
      { _tag: 'GoalProgress', goal: 'goal.1.1', current: '0', total: 3 },
    ]

    for (const input of invalidInputs) {
      expect(Result.isFailure(Schema.decodeUnknownResult(GoalProgressEventSchema)(input))).toBe(true)
    }

    expect(Result.isFailure(Schema.decodeUnknownResult(GoalProgressSubscriberCapacitySchema)(0))).toBe(true)
    expect(Result.isFailure(Schema.decodeUnknownResult(GoalProgressSubscriberCapacitySchema)(65_537))).toBe(true)
    expect(Result.isSuccess(Schema.decodeUnknownResult(GoalProgressSubscriberCapacitySchema)(64))).toBe(true)
    expect(Result.isSuccess(Schema.decodeUnknownResult(GoalProgressSubscriberCapacitySchema)(65_536))).toBe(true)
  })

  it('validates the GoalId and GoalProgressCount constructors across their predicate branches', () => {
    expect(Result.isSuccess(GoalId.result('goal.1'))).toBe(true)
    expect(Result.isFailure(GoalId.result(''))).toBe(true)
    expect(Result.isFailure(GoalId.result(42 as never))).toBe(true)

    expect(Result.isSuccess(GoalProgressCount.result(3))).toBe(true)
    expect(Result.isFailure(GoalProgressCount.result(-1))).toBe(true)
    expect(Result.isFailure(GoalProgressCount.result(0.5))).toBe(true)
  })
})

describe('GoalProgressService', () => {
  it.effect('rejects a zero subscriber capacity during layer construction', () =>
    Effect.gen(function* () {
      const initialized = yield* Effect.result(
        Effect.gen(function* () {
          return yield* GoalProgressService
        }).pipe(Effect.provide(GoalProgressServiceLayer(0 as never))),
      )
      expect(Result.isFailure(initialized)).toBe(true)
      if (Result.isFailure(initialized)) expect(initialized.failure._tag).toBe('SchemaError')
    }),
  )

  it.effect('rejects subscriber capacities that exceed the bounded buffer limit', () =>
    Effect.gen(function* () {
      const initialized = yield* Effect.result(
        Effect.gen(function* () {
          return yield* GoalProgressService
        }).pipe(Effect.provide(GoalProgressServiceLayer(65_537 as never))),
      )
      expect(Result.isFailure(initialized)).toBe(true)
      if (Result.isFailure(initialized)) expect(initialized.failure._tag).toBe('SchemaError')
    }),
  )

  it.effect('publishes events to every active subscriber in order', () =>
    Effect.gen(function* () {
      const capacity = yield* Schema.decodeUnknownEffect(GoalProgressSubscriberCapacitySchema)(64)
      const events = yield* decodeEvents()
      const ordered: ReadonlyArray<GoalProgressEvent> = [
        events.start,
        events.one,
        events.two,
        events.done,
        events.other,
      ]

      yield* Effect.gen(function* () {
        const bus = yield* GoalProgressService
        const collectAll = bus.events.pipe(Stream.take(5), Stream.runCollect)
        const first = yield* Effect.forkChild(collectAll)
        const second = yield* Effect.forkChild(collectAll)
        yield* Effect.yieldNow

        yield* Effect.forEach(ordered, (event) => bus.publish(event), { discard: true })

        const [firstEvents, secondEvents] = yield* Effect.all([
          Fiber.join(first),
          Fiber.join(second),
        ])
        expect(firstEvents).toStrictEqual(ordered)
        expect(secondEvents).toStrictEqual(ordered)
        expect(firstEvents.map((event) => event.current)).toStrictEqual([0, 1, 2, 3, 0])
      }).pipe(Effect.provide(GoalProgressServiceLayer(capacity)))
    }),
  )

  it.effect('rejects malformed events without delivering them to subscribers', () =>
    Effect.gen(function* () {
      const capacity = yield* Schema.decodeUnknownEffect(GoalProgressSubscriberCapacitySchema)(8)
      const events = yield* decodeEvents()

      yield* Effect.gen(function* () {
        const bus = yield* GoalProgressService
        const subscriber = yield* Effect.forkChild(bus.events.pipe(Stream.take(1), Stream.runCollect))
        yield* Effect.yieldNow

        const rejected = yield* Effect.result(bus.publish(rawEvent('goal.1.1', -1, 3) as never))
        expect(Result.isFailure(rejected)).toBe(true)
        if (Result.isFailure(rejected)) expect(rejected.failure._tag).toBe('SchemaError')

        yield* bus.publish(events.start)
        expect(yield* Fiber.join(subscriber)).toStrictEqual([events.start])
      }).pipe(Effect.provide(GoalProgressServiceLayer(capacity)))
    }),
  )

  it.effect('subscribes during stream execution, drops without subscribers, and closes on completion or interruption', () =>
    Effect.gen(function* () {
      const capacity = yield* Schema.decodeUnknownEffect(GoalProgressSubscriberCapacitySchema)(1)
      const events = yield* decodeEvents()

      yield* Effect.gen(function* () {
        const bus = yield* GoalProgressService

        yield* bus.publish(events.start)
        const completedSubscriber = yield* Effect.forkChild(
          bus.events.pipe(Stream.take(1), Stream.runCollect),
        )
        yield* Effect.yieldNow
        yield* bus.publish(events.one)
        expect(yield* Fiber.join(completedSubscriber)).toStrictEqual([events.one])

        yield* bus.publish(events.two)
        yield* bus.publish(events.done)

        const interruptedSubscriber = yield* Effect.forkChild(
          bus.events.pipe(Stream.take(1), Stream.runCollect),
        )
        yield* Effect.yieldNow
        yield* Fiber.interrupt(interruptedSubscriber)
        yield* bus.publish(events.two)
        yield* bus.publish(events.done)

        const nextSubscriber = yield* Effect.forkChild(
          bus.events.pipe(Stream.take(1), Stream.runCollect),
        )
        yield* Effect.yieldNow
        yield* bus.publish(events.other)
        expect(yield* Fiber.join(nextSubscriber)).toStrictEqual([events.other])
      }).pipe(Effect.provide(GoalProgressServiceLayer(capacity)))
    }),
  )

  it.effect('suspends publishing while the subscriber queue is full and resumes in order', () =>
    Effect.gen(function* () {
      const capacity = yield* Schema.decodeUnknownEffect(GoalProgressSubscriberCapacitySchema)(1)
      const events = yield* decodeEvents()

      yield* Effect.gen(function* () {
        const bus = yield* GoalProgressService
        const firstRead = yield* Deferred.make<void>()
        const releaseFirst = yield* Deferred.make<void>()
        const consumer = yield* Effect.forkChild(
          bus.events.pipe(
            Stream.take(3),
            Stream.tap((event) =>
              event.goal === events.start.goal && event.current === events.start.current
                ? Deferred.succeed(firstRead, undefined).pipe(Effect.andThen(Deferred.await(releaseFirst)))
                : Effect.void,
            ),
            Stream.runCollect,
          ),
        )

        yield* Effect.yieldNow
        yield* bus.publish(events.start)
        yield* Deferred.await(firstRead)

        // The consumer took the first event and is stopped, so the single slot is free.
        yield* bus.publish(events.done)
        // The slot is now full: publishing the next event has to wait.
        const publishingStarted = yield* Deferred.make<void>()
        const pendingPublish = yield* Effect.forkChild(
          Deferred.succeed(publishingStarted, undefined).pipe(Effect.andThen(bus.publish(events.other))),
        )
        yield* Deferred.await(publishingStarted)
        yield* Effect.yieldNow
        expect(pendingPublish.pollUnsafe()).toBeUndefined()

        yield* Deferred.succeed(releaseFirst, undefined)
        const publishExit = yield* Fiber.await(pendingPublish)
        expect(Exit.isSuccess(publishExit)).toBe(true)
        expect(yield* Fiber.join(consumer)).toStrictEqual([events.start, events.done, events.other])
      }).pipe(Effect.provide(GoalProgressServiceLayer(capacity)))
    }),
  )

  it.effect('releases a pending publish when a subscriber with a full queue is interrupted', () =>
    Effect.gen(function* () {
      const capacity = yield* Schema.decodeUnknownEffect(GoalProgressSubscriberCapacitySchema)(1)
      const events = yield* decodeEvents()

      yield* Effect.gen(function* () {
        const bus = yield* GoalProgressService
        const firstRead = yield* Deferred.make<void>()
        const releaseFirst = yield* Deferred.make<void>()
        const consumer = yield* Effect.forkChild(
          bus.events.pipe(
            Stream.take(2),
            Stream.tap((event) =>
              event.goal === events.start.goal && event.current === events.start.current
                ? Deferred.succeed(firstRead, undefined).pipe(Effect.andThen(Deferred.await(releaseFirst)))
                : Effect.void,
            ),
            Stream.runCollect,
          ),
        )

        yield* Effect.yieldNow
        yield* bus.publish(events.start)
        yield* Deferred.await(firstRead)
        // The consumer is stopped and the single slot is now full.
        yield* bus.publish(events.one)

        const publishingStarted = yield* Deferred.make<void>()
        const pendingPublish = yield* Effect.forkChild(
          Deferred.succeed(publishingStarted, undefined).pipe(Effect.andThen(bus.publish(events.two))),
        )
        yield* Deferred.await(publishingStarted)
        yield* Effect.yieldNow
        expect(pendingPublish.pollUnsafe()).toBeUndefined()

        yield* Fiber.interrupt(consumer)
        const publishExit = yield* Fiber.await(pendingPublish)
        expect(Exit.isSuccess(publishExit)).toBe(true)
      }).pipe(Effect.provide(GoalProgressServiceLayer(capacity)))
    }),
  )
})
