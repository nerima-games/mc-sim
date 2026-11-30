import { describe, expect, it } from '@effect/vitest'
import { Cause, Deferred, Effect, Exit, Fiber, Stream } from 'effect'
import {
  makeSettingsService,
  SettingsService,
  SettingsServiceLayer,
  type SettingsServiceApi,
} from '../src/application/settings-service.js'
import { DEFAULT_SETTINGS } from '../src/domain/settings.js'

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
      const subscriber = yield* Effect.forkChild(settings.changes.pipe(Stream.take(1), Stream.runCollect))
      yield* Effect.yieldNow

      const next = yield* settings.update({ audioEnabled: false })

      expect(yield* Fiber.join(subscriber)).toStrictEqual([next])
      expect(yield* settings.snapshot).toEqual(next)
    }),
  )

  it.effect('emits on rebindKey, unbindKey, restore, and reset', () =>
    Effect.gen(function* () {
      const settings = yield* makeSettingsService()
      const subscriber = yield* Effect.forkChild(settings.changes.pipe(Stream.take(4), Stream.runCollect))
      yield* Effect.yieldNow

      yield* settings.rebindKey('jump', 'Space')
      const rebound = yield* settings.snapshot
      yield* settings.unbindKey('jump')
      const unbound = yield* settings.snapshot
      yield* settings.restore({ ...DEFAULT_SETTINGS, uiScale: 1.25 })
      const restored = yield* settings.snapshot
      yield* settings.reset
      const reset = yield* settings.snapshot

      expect(yield* Fiber.join(subscriber)).toStrictEqual([rebound, unbound, restored, reset])
      expect(reset).toEqual(DEFAULT_SETTINGS)
    }),
  )

  it.effect('a late subscriber sees only changes after subscribing, reading snapshot for current state', () =>
    Effect.gen(function* () {
      const settings = yield* makeSettingsService()
      yield* settings.update({ audioEnabled: false })
      const before = yield* settings.snapshot

      const subscriber = yield* Effect.forkChild(settings.changes.pipe(Stream.take(1), Stream.runCollect))
      yield* Effect.yieldNow

      const next = yield* settings.update({ audioEnabled: true })

      expect(before.audioEnabled).toBe(false)
      expect(yield* settings.snapshot).toEqual(next)
      expect(yield* Fiber.join(subscriber)).toStrictEqual([next])
    }),
  )

  it.effect('backpressures a full subscriber and removes an interrupted waiter', () =>
    Effect.gen(function* () {
      const settings = yield* makeSettingsService()
      const firstRead = yield* Deferred.make<void>()
      const releaseFirst = yield* Deferred.make<void>()
      const consumer = yield* Effect.forkChild(
        settings.changes.pipe(
          Stream.take(66),
          Stream.tap((value) =>
            value.captionsEnabled === false
              ? Deferred.succeed(firstRead, undefined).pipe(Effect.andThen(Deferred.await(releaseFirst)))
              : Effect.void,
          ),
          Stream.runCollect,
        ),
      )

      yield* Effect.yieldNow
      yield* settings.update({ captionsEnabled: false })
      yield* Deferred.await(firstRead)
      yield* fillChanges(settings, 64)

      const pending = yield* Effect.forkChild(settings.update({ captionsEnabled: true }))
      yield* Effect.yieldNow
      const waiter = yield* Effect.forkChild(settings.changes.pipe(Stream.take(1), Stream.runCollect))
      yield* Effect.yieldNow
      yield* Fiber.interrupt(waiter)
      const waiterExit = yield* Fiber.await(waiter)
      expect(Exit.isFailure(waiterExit)).toBe(true)
      if (Exit.isFailure(waiterExit)) {
        expect(Cause.hasInterruptsOnly(waiterExit.cause)).toBe(true)
      }

      yield* Deferred.succeed(releaseFirst, undefined)
      yield* Fiber.join(pending)

      const collected = yield* Fiber.join(consumer)
      expect(collected.length).toBe(66)
      expect(collected[0]?.captionsEnabled).toBe(false)
      expect(collected[65]?.captionsEnabled).toBe(true)
    }),
  )

  it.effect('hands the gate to a subscriber waiting behind a blocked publication', () =>
    Effect.gen(function* () {
      const settings = yield* makeSettingsService()
      const firstRead = yield* Deferred.make<void>()
      const releaseFirst = yield* Deferred.make<void>()
      const consumer = yield* Effect.forkChild(
        settings.changes.pipe(
          Stream.take(65),
          Stream.tap((value) =>
            value.captionsEnabled === false
              ? Deferred.succeed(firstRead, undefined).pipe(Effect.andThen(Deferred.await(releaseFirst)))
              : Effect.void,
          ),
          Stream.runCollect,
        ),
      )

      yield* Effect.yieldNow
      yield* settings.update({ captionsEnabled: false })
      yield* Deferred.await(firstRead)
      yield* fillChanges(settings, 64)

      const pending = yield* Effect.forkChild(settings.update({ captionsEnabled: true }))
      yield* Effect.yieldNow
      const late = yield* Effect.forkChild(settings.changes.pipe(Stream.take(1), Stream.runCollect))
      yield* Effect.yieldNow

      yield* Deferred.succeed(releaseFirst, undefined)
      yield* Fiber.join(pending)
      yield* Effect.yieldNow

      const next = yield* settings.update({ audioEnabled: false })
      expect(yield* Fiber.join(late)).toStrictEqual([next])
      yield* Fiber.join(consumer)
    }),
  )

  it.effect('SettingsServiceLayer exposes changes through the scoped service', () =>
    Effect.gen(function* () {
      const service = yield* SettingsService
      const subscriber = yield* Effect.forkChild(service.changes.pipe(Stream.take(1), Stream.runCollect))
      yield* Effect.yieldNow

      const next = yield* service.update({ audioEnabled: false })

      expect(yield* Fiber.join(subscriber)).toStrictEqual([next])
    }).pipe(Effect.provide(SettingsServiceLayer())),
  )
})
