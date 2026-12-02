import { describe, expect, it } from '@effect/vitest'
import { Deferred, Effect, Exit, Fiber, Ref, Scheduler, Stream } from 'effect'
import {
  makeSettingsService,
  SettingsService,
  SettingsServiceLayer,
  type SettingsServiceApi,
} from '../src/application/settings-service.js'
import { DEFAULT_SETTINGS, type Settings } from '../src/domain/settings.js'

const fillChanges = (settings: SettingsServiceApi, count: number) =>
  Effect.forEach(
    Array.from({ length: count }, () => undefined),
    () => settings.update({ captionsEnabled: true }),
    { discard: true },
  )

describe('SettingsService changes subscription', () => {
  it.effect('emits the new Settings value after update, and snapshot agrees', () =>
    Effect.gen(function* () {
      const settings = yield* makeSettingsService()
      const before = yield* settings.snapshot
      const subscriber = yield* Effect.forkChild(settings.changes.pipe(Stream.take(2), Stream.runCollect))
      yield* Effect.yieldNow

      const next = yield* settings.update({ audioEnabled: false })

      expect(yield* Fiber.join(subscriber)).toStrictEqual([before, next])
      expect(yield* settings.snapshot).toEqual(next)
    }),
  )

  it.effect('emits on rebindKey, unbindKey, restore, and reset', () =>
    Effect.gen(function* () {
      const settings = yield* makeSettingsService()
      const current = yield* settings.snapshot
      const subscriber = yield* Effect.forkChild(settings.changes.pipe(Stream.take(5), Stream.runCollect))
      yield* Effect.yieldNow

      yield* settings.rebindKey('jump', 'Space')
      const rebound = yield* settings.snapshot
      yield* settings.unbindKey('jump')
      const unbound = yield* settings.snapshot
      yield* settings.restore({ ...DEFAULT_SETTINGS, uiScale: 1.25 })
      const restored = yield* settings.snapshot
      yield* settings.reset
      const reset = yield* settings.snapshot

      expect(yield* Fiber.join(subscriber)).toStrictEqual([current, rebound, unbound, restored, reset])
      expect(reset).toEqual(DEFAULT_SETTINGS)
    }),
  )

  it.effect('a late subscriber first sees the current value, then later changes', () =>
    Effect.gen(function* () {
      const settings = yield* makeSettingsService()
      yield* settings.update({ audioEnabled: false })
      const current = yield* settings.snapshot

      const subscriber = yield* Effect.forkChild(settings.changes.pipe(Stream.take(2), Stream.runCollect))
      yield* Effect.yieldNow

      const next = yield* settings.update({ audioEnabled: true })

      expect(current.audioEnabled).toBe(false)
      expect(yield* settings.snapshot).toEqual(next)
      expect(yield* Fiber.join(subscriber)).toStrictEqual([current, next])
    }),
  )

  it.effect('publishing never blocks a full subscriber and drops its oldest entries', () =>
    Effect.gen(function* () {
      const settings = yield* makeSettingsService()
      const firstRead = yield* Deferred.make<void>()
      const releaseFirst = yield* Deferred.make<void>()
      const consumer = yield* Effect.forkChild(
        settings.changes.pipe(
          Stream.take(65),
          Stream.tap(() =>
            Deferred.succeed(firstRead, undefined).pipe(Effect.andThen(Deferred.await(releaseFirst))),
          ),
          Stream.runCollect,
        ),
      )

      yield* Effect.yieldNow
      yield* Deferred.await(firstRead)

      // Publish a sentinel, then overflow the queue. Publishing must not suspend.
      yield* settings.update({ uiScale: 0.8 })
      for (let i = 0; i < 65; i++) yield* settings.update({ uiScale: 1.2 })

      yield* Deferred.succeed(releaseFirst, undefined)
      const collected = yield* Fiber.join(consumer)

      expect(collected.length).toBe(65)
      expect(collected[0]?.uiScale).toBe(1)
      // The oldest published entry (the sentinel) was dropped when the queue overflowed.
      expect(collected.map((value) => value.uiScale)).not.toContain(0.8)
      expect(collected[64]?.uiScale).toBe(1.2)
    }),
  )

  it.effect('a slow subscriber stays live and receives the latest value after its queue overflows', () =>
    Effect.gen(function* () {
      const settings = yield* makeSettingsService()
      const firstRead = yield* Deferred.make<void>()
      const releaseFirst = yield* Deferred.make<void>()
      const consumer = yield* Effect.forkChild(
        settings.changes.pipe(
          Stream.take(65),
          Stream.tap(() =>
            Deferred.succeed(firstRead, undefined).pipe(Effect.andThen(Deferred.await(releaseFirst))),
          ),
          Stream.runCollect,
        ),
      )

      yield* Effect.yieldNow
      yield* Deferred.await(firstRead)

      yield* fillChanges(settings, 70)
      yield* settings.update({ captionsEnabled: false })

      yield* Deferred.succeed(releaseFirst, undefined)
      const collected = yield* Fiber.join(consumer)
      const final = yield* settings.snapshot

      expect(collected.length).toBe(65)
      expect(collected[0]?.captionsEnabled).toBe(true)
      expect(collected[64]?.captionsEnabled).toBe(false)
      expect(collected[64]).toEqual(final)
    }),
  )

  it.effect('SettingsServiceLayer exposes changes through the scoped service', () =>
    Effect.gen(function* () {
      const service = yield* SettingsService
      const current = yield* service.snapshot
      const subscriber = yield* Effect.forkChild(service.changes.pipe(Stream.take(1), Stream.runCollect))
      yield* Effect.yieldNow

      expect(yield* Fiber.join(subscriber)).toStrictEqual([current])
    }).pipe(Effect.provide(SettingsServiceLayer())),
  )

  it.effect('concurrent updates on disjoint fields notify in commit order', () =>
    Effect.gen(function* () {
      const settings = yield* makeSettingsService()
      const current = yield* settings.snapshot
      const subscriber = yield* Effect.forkChild(settings.changes.pipe(Stream.take(3), Stream.runCollect))
      yield* Effect.yieldNow

      yield* Effect.all(
        [settings.update({ audioEnabled: false }), settings.update({ captionsEnabled: false })],
        { concurrency: 'unbounded' },
      )

      const collected = yield* Fiber.join(subscriber)
      const final = yield* settings.snapshot

      expect(collected).toHaveLength(3)
      expect(collected[0]).toEqual(current)
      expect(collected[2]).toEqual(final)
      expect(final.audioEnabled).toBe(false)
      expect(final.captionsEnabled).toBe(false)

      // The intermediate state reflects exactly one of the two disjoint commits.
      const intermediate = collected[1]
      const changedAudioOnly = intermediate?.audioEnabled === false && intermediate?.captionsEnabled === true
      const changedCaptionsOnly = intermediate?.audioEnabled === true && intermediate?.captionsEnabled === false
      expect(changedAudioOnly || changedCaptionsOnly).toBe(true)
    }),
  )

  it.effect('interruption never commits a value without notifying subscribers', () =>
    Effect.gen(function* () {
      const settings = yield* makeSettingsService()
      const before = yield* settings.snapshot
      const seen = yield* Ref.make<ReadonlyArray<Settings>>([])
      const subscribed = yield* Deferred.make<void>()
      const settled = yield* Deferred.make<void>()
      yield* Effect.forkChild(
        settings.changes.pipe(
          Stream.tap((value) =>
            Effect.gen(function* () {
              yield* Ref.update(seen, (values) => [...values, value])
              yield* Deferred.succeed(subscribed, undefined)
              if (value.captionsEnabled === false) yield* Deferred.succeed(settled, undefined)
            }),
          ),
          Stream.runDrain,
        ),
      )
      yield* Deferred.await(subscribed)

      const interruptedValue = yield* settings.candidate({ uiScale: 0.8 })
      // Yield the update fiber between operations so the test fiber can step it
      // and interrupt after the state write but before the publish. Three is the
      // smallest budget that still runs an operation per turn.
      const updateFiber = yield* settings.update({ uiScale: 0.8 }).pipe(
        Effect.provideService(Scheduler.MaxOpsBeforeYield, 3),
        Effect.forkChild({ startImmediately: true }),
      )
      // Step until the interrupted value is visible, then interrupt in this turn
      // (before another yield) so the commit cannot finish first.
      let applied = false
      for (let step = 0; step < 10_000 && !applied; step++) {
        applied = (yield* settings.snapshot).uiScale === interruptedValue.uiScale
        if (!applied) yield* Effect.yieldNow
      }
      expect(applied).toBe(true)

      yield* Fiber.interrupt(updateFiber)
      expect(Exit.hasInterrupts(yield* Fiber.await(updateFiber))).toBe(true)

      // Settle on a different field so the interrupted value stays distinguishable
      // from the final change while the subscriber processes every notification.
      const final = yield* settings.update({ captionsEnabled: false })
      yield* Deferred.await(settled)

      const snapshot = yield* settings.snapshot
      const emitted = yield* Ref.get(seen)

      expect(emitted[0]).toEqual(before)
      expect(emitted[emitted.length - 1]).toEqual(snapshot)
      expect(final).toEqual(snapshot)

      if (snapshot.uiScale === interruptedValue.uiScale) {
        // The interrupted update was applied, so its own notification (still
        // carrying the old captions flag) must appear in commit order.
        expect(emitted).toStrictEqual([before, interruptedValue, final])
      } else {
        // It was not applied, so no notification may carry its value.
        expect(emitted).toStrictEqual([before, final])
      }
    }),
  )

  it.effect('a subscriber can update settings from inside its own callback without deadlocking', () =>
    Effect.gen(function* () {
      const settings = yield* makeSettingsService()
      const collected = yield* settings.changes.pipe(
        Stream.take(1),
        Stream.tap((value) =>
          value.audioEnabled === true ? settings.update({ audioEnabled: false }).pipe(Effect.asVoid) : Effect.void,
        ),
        Stream.runCollect,
      )

      const snapshot = yield* settings.snapshot
      expect(collected[0]?.audioEnabled).toBe(true)
      expect(snapshot.audioEnabled).toBe(false)
    }),
  )
})
